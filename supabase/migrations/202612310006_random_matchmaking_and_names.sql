-- Random matchmaking and public player display names for UnoChess.
create or replace function public.queue_random_match(
  p_invite_code text,
  p_game_data jsonb,
  p_hand jsonb,
  p_deck jsonb,
  p_display_name text
)
returns setof public.game_rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_room public.game_rooms;
  v_deck jsonb;
  v_card jsonb;
  v_hand jsonb := '[]'::jsonb;
  v_state jsonb;
  v_name text := left(trim(coalesce(p_display_name, 'Player')), 20);
begin
  if v_user is null then raise exception 'Sign in is required to find a random match.'; end if;
  if v_name = '' then v_name := 'Player'; end if;

  select * into v_room
  from public.game_rooms
  where host_id = v_user and guest_id is null and status = 'waiting'
    and coalesce(game_data->>'matchmaking', '') = 'random'
  order by created_at desc limit 1 for update;

  if not found then
    select * into v_room
    from public.game_rooms
    where guest_id is null and host_id <> v_user and status = 'waiting'
      and coalesce(game_data->>'matchmaking', '') = 'random'
    order by created_at asc limit 1 for update skip locked;

    if found then
      select deck into v_deck from public.game_decks where room_id = v_room.id for update;
      if coalesce(jsonb_array_length(v_deck), 0) > 0 then
        v_card := v_deck->(jsonb_array_length(v_deck)-1);
        v_hand := jsonb_build_array(v_card);
        v_deck := v_deck-(jsonb_array_length(v_deck)-1);
      end if;
      update public.game_decks set deck=coalesce(v_deck, '[]'::jsonb), updated_at=now()
      where room_id=v_room.id;

      v_state := jsonb_set(coalesce(v_room.game_data, '{}'::jsonb), '{blackPlayerId}', to_jsonb(v_user::text), true);
      v_state := jsonb_set(v_state, '{blackName}', to_jsonb(v_name), true);
      update public.game_rooms
      set guest_id=v_user, status='active', game_data=v_state, updated_at=now(), version=version+1
      where id=v_room.id returning * into v_room;
      insert into public.game_hands(room_id, player_id, hand) values(v_room.id, v_user, v_hand);
    else
      v_state := jsonb_set(coalesce(p_game_data, '{}'::jsonb), '{matchmaking}', '"random"'::jsonb, true);
      v_state := jsonb_set(v_state, '{whiteName}', to_jsonb(v_name), true);
      insert into public.game_rooms(invite_code, host_id, game_state, game_data, turn_user_id, status)
      values(upper(trim(p_invite_code)), v_user, coalesce(v_state->>'fen', ''), v_state, v_user, 'waiting')
      returning * into v_room;
      insert into public.game_hands(room_id, player_id, hand) values(v_room.id, v_user, coalesce(p_hand, '[]'::jsonb));
      insert into public.game_decks(room_id, deck) values(v_room.id, coalesce(p_deck, '[]'::jsonb));
    end if;
  end if;
  return next v_room;
end;
$$;

create or replace function public.set_game_display_name(p_room_id uuid, p_display_name text)
returns setof public.game_rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.game_rooms;
  v_name text := left(trim(coalesce(p_display_name, 'Player')), 20);
  v_field text;
  v_state jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in is required.'; end if;
  if v_name = '' then v_name := 'Player'; end if;
  select * into v_room from public.game_rooms
  where id=p_room_id and (host_id=auth.uid() or guest_id=auth.uid()) for update;
  if not found then raise exception 'You are not a player in this room.'; end if;
  v_field := case when v_room.host_id=auth.uid() then 'whiteName' else 'blackName' end;
  v_state := jsonb_set(coalesce(v_room.game_data, '{}'::jsonb), array[v_field], to_jsonb(v_name), true);
  update public.game_rooms set game_data=v_state, updated_at=now() where id=p_room_id returning * into v_room;
  return next v_room;
end;
$$;

create or replace function public.cancel_random_match()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Sign in is required.'; end if;
  delete from public.game_rooms
  where host_id=auth.uid() and guest_id is null and status='waiting'
    and coalesce(game_data->>'matchmaking', '')='random';
  return found;
end;
$$;

revoke execute on function public.queue_random_match(text,jsonb,jsonb,jsonb,text) from public, anon;
revoke execute on function public.set_game_display_name(uuid,text) from public, anon;
revoke execute on function public.cancel_random_match() from public, anon;
grant execute on function public.queue_random_match(text,jsonb,jsonb,jsonb,text) to authenticated;
grant execute on function public.set_game_display_name(uuid,text) to authenticated;
grant execute on function public.cancel_random_match() to authenticated;
