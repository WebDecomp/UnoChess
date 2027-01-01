-- UnoChess draws exactly one required random card for the joining player.
-- The host starts with one card; the guest receives one card when joining.
create or replace function public.join_game_room(p_invite_code text)
returns setof public.game_rooms
language plpgsql
security definer
set search_path=public
as $$
declare
  v_room public.game_rooms;
  v_deck jsonb;
  v_hand jsonb := '[]'::jsonb;
  v_card jsonb;
  v_game_data jsonb;
begin
  select * into v_room
  from public.game_rooms
  where invite_code=upper(trim(p_invite_code))
    and status='waiting'
    and guest_id is null
    and host_id<>auth.uid()
  for update;

  if not found then return; end if;

  select deck into v_deck
  from public.game_decks
  where room_id=v_room.id
  for update;

  if coalesce(jsonb_array_length(v_deck),0)>0 then
    v_card:=v_deck->(jsonb_array_length(v_deck)-1);
    v_hand:=jsonb_build_array(v_card);
    v_deck:=v_deck-(jsonb_array_length(v_deck)-1);
  end if;

  update public.game_decks
  set deck=coalesce(v_deck,'[]'::jsonb),updated_at=now()
  where room_id=v_room.id;

  v_game_data:=jsonb_set(
    coalesce(v_room.game_data,'{}'::jsonb),
    '{blackPlayerId}',
    to_jsonb(auth.uid()::text),
    true
  );

  update public.game_rooms
  set guest_id=auth.uid(),
      status='active',
      game_data=v_game_data,
      updated_at=now(),
      version=version+1
  where id=v_room.id
  returning * into v_room;

  insert into public.game_hands(room_id,player_id,hand)
  values(v_room.id,auth.uid(),v_hand);

  return next v_room;
end;
$$;
