-- Store the draw pile in a table with RLS enabled and no client read policy.
create table if not exists public.game_decks (
 room_id uuid primary key references public.game_rooms(id) on delete cascade,
 deck jsonb not null default '[]'::jsonb,
 updated_at timestamptz not null default now()
);
alter table public.game_decks enable row level security;

drop function if exists public.create_game_room(text,jsonb,jsonb);
create function public.create_game_room(p_invite_code text,p_game_data jsonb,p_hand jsonb,p_deck jsonb)
returns setof public.game_rooms language plpgsql security definer set search_path=public
as $$
declare v_room public.game_rooms;
begin
 insert into public.game_rooms(invite_code,host_id,game_state,game_data,turn_user_id,status)
 values(upper(trim(p_invite_code)),auth.uid(),coalesce(p_game_data->>'fen',''),p_game_data,auth.uid(),'waiting')
 returning * into v_room;
 insert into public.game_hands(room_id,player_id,hand) values(v_room.id,auth.uid(),coalesce(p_hand,'[]'::jsonb));
 insert into public.game_decks(room_id,deck) values(v_room.id,coalesce(p_deck,'[]'::jsonb));
 return next v_room;
end;
$$;

drop function if exists public.join_game_room(text);
create function public.join_game_room(p_invite_code text)
returns setof public.game_rooms language plpgsql security definer set search_path=public
as $$
declare v_room public.game_rooms; v_deck jsonb; v_hand jsonb:='[]'::jsonb; v_card jsonb;
begin
 select * into v_room from public.game_rooms where invite_code=upper(trim(p_invite_code))
 and status='waiting' and guest_id is null and host_id<>auth.uid() for update;
 if not found then return; end if;
 select deck into v_deck from public.game_decks where room_id=v_room.id for update;
 for i in 1..7 loop
   if coalesce(jsonb_array_length(v_deck),0)=0 then exit; end if;
   v_card:=v_deck->(jsonb_array_length(v_deck)-1);
   v_hand:=v_hand||jsonb_build_array(v_card);
   v_deck:=v_deck-(jsonb_array_length(v_deck)-1);
 end loop;
 update public.game_decks set deck=coalesce(v_deck,'[]'::jsonb),updated_at=now() where room_id=v_room.id;
 update public.game_rooms set guest_id=auth.uid(),status='active',updated_at=now(),version=version+1
 where id=v_room.id returning * into v_room;
 insert into public.game_hands(room_id,player_id,hand) values(v_room.id,auth.uid(),v_hand);
 return next v_room;
end;
$$;

drop function if exists public.submit_game_turn(uuid,integer,jsonb,uuid,jsonb,integer,boolean,text);
create function public.submit_game_turn(
 p_room_id uuid,p_expected_version integer,p_game_data jsonb,p_next_turn uuid,
 p_my_hand jsonb,p_opponent_draw_count integer default 0,p_draw_self boolean default false,
 p_status text default 'active'
) returns setof public.game_rooms language plpgsql security definer set search_path=public
as $$
declare
 v_room public.game_rooms; v_opponent uuid; v_deck jsonb; v_card jsonb;
 v_opponent_hand jsonb; v_my_hand jsonb; v_discard jsonb; v_top jsonb;
 v_draw_total integer; v_opponent_count integer;
begin
 select * into v_room from public.game_rooms where id=p_room_id for update;
 if not found or v_room.version<>p_expected_version or v_room.turn_user_id<>auth.uid()
 or (v_room.host_id<>auth.uid() and v_room.guest_id<>auth.uid()) or v_room.status<>'active'
 then raise exception 'Turn expired or it is not your turn. Refresh the game.'; end if;
 if p_next_turn is distinct from v_room.host_id and p_next_turn is distinct from v_room.guest_id then
   raise exception 'Next turn must belong to a player in this room';
 end if;
 if p_status not in ('active','finished') then raise exception 'Invalid match status'; end if;
 if p_status='finished' and coalesce(p_game_data->>'winner','')='' then
   raise exception 'A finished game must have a winner';
 end if;
 v_opponent:=case when auth.uid()=v_room.host_id then v_room.guest_id else v_room.host_id end;
 select deck into v_deck from public.game_decks where room_id=p_room_id for update;
 select hand into v_opponent_hand from public.game_hands where room_id=p_room_id and player_id=v_opponent for update;
 v_my_hand:=coalesce(p_my_hand,'[]'::jsonb);
 v_opponent_count:=greatest(0,least(coalesce(p_opponent_draw_count,0),4));
 v_draw_total:=v_opponent_count + case when p_draw_self then 1 else 0 end;
 for i in 1..v_draw_total loop
   if coalesce(jsonb_array_length(v_deck),0)=0 then
     v_discard:=coalesce(p_game_data->'discard','[]'::jsonb);
     if jsonb_array_length(v_discard)>1 then
       v_top:=v_discard->(jsonb_array_length(v_discard)-1);
       select coalesce(jsonb_agg(card order by random()),'[]'::jsonb) into v_deck
       from jsonb_array_elements(v_discard) with ordinality as d(card,ord)
       where ord < jsonb_array_length(v_discard);
       p_game_data:=jsonb_set(p_game_data,'{discard}',jsonb_build_array(v_top),true);
     end if;
   end if;
   if coalesce(jsonb_array_length(v_deck),0)=0 then exit; end if;
   v_card:=v_deck->(jsonb_array_length(v_deck)-1);
   v_deck:=v_deck-(jsonb_array_length(v_deck)-1);
   if i<=v_opponent_count then
     v_opponent_hand:=coalesce(v_opponent_hand,'[]'::jsonb)||jsonb_build_array(v_card);
   else
     v_my_hand:=v_my_hand||jsonb_build_array(v_card);
   end if;
 end loop;
 update public.game_hands set hand=v_my_hand,updated_at=now() where room_id=p_room_id and player_id=auth.uid();
 if v_opponent is not null then
   update public.game_hands set hand=coalesce(v_opponent_hand,'[]'::jsonb),updated_at=now()
   where room_id=p_room_id and player_id=v_opponent;
 end if;
 update public.game_decks set deck=coalesce(v_deck,'[]'::jsonb),updated_at=now() where room_id=p_room_id;
 update public.game_rooms set game_data=p_game_data,game_state=coalesce(p_game_data->>'fen',game_state),
 turn_user_id=p_next_turn,status=p_status,version=version+1,updated_at=now()
 where id=p_room_id returning * into v_room;
 return next v_room;
end;
$$;
revoke execute on function public.create_game_room(text,jsonb,jsonb,jsonb) from public,anon;
revoke execute on function public.join_game_room(text) from public,anon;
revoke execute on function public.submit_game_turn(uuid,integer,jsonb,uuid,jsonb,integer,boolean,text) from public,anon;
grant execute on function public.create_game_room(text,jsonb,jsonb,jsonb) to authenticated;
grant execute on function public.join_game_room(text) to authenticated;
grant execute on function public.submit_game_turn(uuid,integer,jsonb,uuid,jsonb,integer,boolean,text) to authenticated;
