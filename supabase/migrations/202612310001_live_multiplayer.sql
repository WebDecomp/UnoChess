-- Full realtime multiplayer and private-hand schema for UnoChess.
alter table public.game_rooms
  add column if not exists game_data jsonb not null default '{}'::jsonb,
  add column if not exists turn_user_id uuid,
  add column if not exists version integer not null default 0;
update public.game_rooms set turn_user_id=host_id where turn_user_id is null;

create table if not exists public.game_hands (
  room_id uuid not null references public.game_rooms(id) on delete cascade,
  player_id uuid not null references auth.users(id) on delete cascade,
  hand jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key(room_id,player_id)
);
alter table public.game_hands enable row level security;
drop policy if exists "Players can read own hand" on public.game_hands;
create policy "Players can read own hand" on public.game_hands
for select to authenticated using(auth.uid()=player_id);
drop policy if exists "Players can view their rooms" on public.game_rooms;
create policy "Players can view their rooms" on public.game_rooms
for select to authenticated using(auth.uid()=host_id or auth.uid()=guest_id);
drop policy if exists "Players can update their rooms" on public.game_rooms;

create or replace function public.create_game_room(p_invite_code text,p_game_data jsonb,p_hand jsonb)
returns setof public.game_rooms language plpgsql security definer set search_path=public
as $$
declare v_room public.game_rooms;
begin
 insert into public.game_rooms(invite_code,host_id,game_state,game_data,turn_user_id,status)
 values(upper(trim(p_invite_code)),auth.uid(),coalesce(p_game_data->>'fen',''),p_game_data,auth.uid(),'waiting')
 returning * into v_room;
 insert into public.game_hands(room_id,player_id,hand) values(v_room.id,auth.uid(),coalesce(p_hand,'[]'::jsonb));
 return next v_room;
end;
$$;

drop function if exists public.join_game_room(text);
create function public.join_game_room(p_invite_code text)
returns setof public.game_rooms language plpgsql security definer set search_path=public
as $$
declare v_room public.game_rooms; v_deck jsonb; v_hand jsonb:='[]'::jsonb; v_card jsonb; v_state jsonb;
begin
 select * into v_room from public.game_rooms where invite_code=upper(trim(p_invite_code))
 and status='waiting' and guest_id is null and host_id<>auth.uid() for update;
 if not found then return; end if;
 v_state:=v_room.game_data; v_deck:=coalesce(v_state->'deck','[]'::jsonb);
 for i in 1..7 loop
   if jsonb_array_length(v_deck)=0 then exit; end if;
   v_card:=v_deck->(jsonb_array_length(v_deck)-1);
   v_hand:=v_hand||jsonb_build_array(v_card);
   v_deck:=v_deck-(jsonb_array_length(v_deck)-1);
 end loop;
 v_state:=jsonb_set(v_state,'{deck}',v_deck,true);
 update public.game_rooms set guest_id=auth.uid(),status='active',game_data=v_state,
 updated_at=now(),version=version+1 where id=v_room.id returning * into v_room;
 insert into public.game_hands(room_id,player_id,hand) values(v_room.id,auth.uid(),v_hand);
 return next v_room;
end;
$$;

drop function if exists public.submit_game_turn(uuid,integer,jsonb,uuid,text);
create function public.submit_game_turn(
 p_room_id uuid,p_expected_version integer,p_game_data jsonb,p_next_turn uuid,
 p_my_hand jsonb,p_opponent_draw_count integer default 0,p_status text default 'active'
) returns setof public.game_rooms language plpgsql security definer set search_path=public
as $$
declare v_room public.game_rooms; v_opponent uuid; v_deck jsonb; v_card jsonb; v_opponent_hand jsonb;
begin
 select * into v_room from public.game_rooms where id=p_room_id for update;
 if not found or v_room.version<>p_expected_version or v_room.turn_user_id<>auth.uid()
 or (v_room.host_id<>auth.uid() and v_room.guest_id<>auth.uid()) or v_room.status<>'active'
 then raise exception 'Turn expired or it is not your turn. Refresh the game.'; end if;
 v_opponent:=case when auth.uid()=v_room.host_id then v_room.guest_id else v_room.host_id end;
 v_deck:=coalesce(p_game_data->'deck','[]'::jsonb);
 select hand into v_opponent_hand from public.game_hands
 where room_id=p_room_id and player_id=v_opponent for update;
 for i in 1..greatest(0,least(p_opponent_draw_count,4)) loop
   if jsonb_array_length(v_deck)=0 then exit; end if;
   v_card:=v_deck->(jsonb_array_length(v_deck)-1);
   v_opponent_hand:=coalesce(v_opponent_hand,'[]'::jsonb)||jsonb_build_array(v_card);
   v_deck:=v_deck-(jsonb_array_length(v_deck)-1);
 end loop;
 update public.game_hands set hand=coalesce(p_my_hand,'[]'::jsonb),updated_at=now()
 where room_id=p_room_id and player_id=auth.uid();
 if v_opponent is not null then
   update public.game_hands set hand=coalesce(v_opponent_hand,'[]'::jsonb),updated_at=now()
   where room_id=p_room_id and player_id=v_opponent;
 end if;
 p_game_data:=jsonb_set(p_game_data,'{deck}',v_deck,true);
 update public.game_rooms set game_data=p_game_data,game_state=coalesce(p_game_data->>'fen',game_state),
 turn_user_id=p_next_turn,status=p_status,version=version+1,updated_at=now()
 where id=p_room_id returning * into v_room;
 return next v_room;
end;
$$;

revoke execute on function public.create_game_room(text,jsonb,jsonb) from public,anon;
revoke execute on function public.join_game_room(text) from public,anon;
revoke execute on function public.submit_game_turn(uuid,integer,jsonb,uuid,jsonb,integer,text) from public,anon;
grant execute on function public.create_game_room(text,jsonb,jsonb) to authenticated;
grant execute on function public.join_game_room(text) to authenticated;
grant execute on function public.submit_game_turn(uuid,integer,jsonb,uuid,jsonb,integer,text) to authenticated;

do $$ begin
 alter publication supabase_realtime add table public.game_rooms;
exception when duplicate_object then null; end $$;
do $$ begin
 alter publication supabase_realtime add table public.game_hands;
exception when duplicate_object then null; end $$;
