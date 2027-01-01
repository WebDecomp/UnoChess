-- UnoChess starter schema.
-- Run this in the Supabase SQL editor after enabling Anonymous Sign-ins in Auth.
create table if not exists public.game_rooms (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique,
  host_id uuid not null references auth.users(id) on delete cascade,
  guest_id uuid references auth.users(id) on delete set null,
  game_state text not null default 'start',
  status text not null default 'waiting' check (status in ('waiting', 'active', 'finished')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.game_rooms enable row level security;

drop policy if exists "Hosts can create rooms" on public.game_rooms;
create policy "Hosts can create rooms"
  on public.game_rooms for insert to authenticated
  with check (auth.uid() = host_id);

drop policy if exists "Players can view their rooms" on public.game_rooms;
create policy "Players can view their rooms"
  on public.game_rooms for select to authenticated
  using (auth.uid() = host_id or auth.uid() = guest_id);

drop policy if exists "Players can update their rooms" on public.game_rooms;
create policy "Players can update their rooms"
  on public.game_rooms for update to authenticated
  using (auth.uid() = host_id or auth.uid() = guest_id)
  with check (auth.uid() = host_id or auth.uid() = guest_id);

create index if not exists game_rooms_invite_code_idx on public.game_rooms (invite_code);
create index if not exists game_rooms_host_id_idx on public.game_rooms (host_id);

-- Realtime can be enabled for game_rooms from Database > Replication in Supabase
-- once the multiplayer turn-sync rules are finalized.