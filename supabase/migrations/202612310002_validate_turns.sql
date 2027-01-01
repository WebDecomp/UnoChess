-- Tighten server-side turn validation and prevent room members from setting
-- a turn owner outside the two seats in the match.
create or replace function public.submit_game_turn(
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
 if p_next_turn is distinct from v_room.host_id and p_next_turn is distinct from v_room.guest_id then
   raise exception 'Next turn must belong to a player in this room';
 end if;
 if p_status not in ('active','finished') then raise exception 'Invalid match status'; end if;
 if p_status='finished' and coalesce(p_game_data->>'winner','')='' then
   raise exception 'A finished game must have a winner';
 end if;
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
revoke execute on function public.submit_game_turn(uuid,integer,jsonb,uuid,jsonb,integer,text) from public,anon;
grant execute on function public.submit_game_turn(uuid,integer,jsonb,uuid,jsonb,integer,text) to authenticated;
