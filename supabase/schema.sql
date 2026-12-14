-- Clearway Supabase Postgres + Realtime Schema
-- Run in your Supabase SQL Editor

create table if not exists public.clearway_incidents (
  id text primary key,
  segment_id text not null,
  direction text not null check (direction in ('NB', 'SB')),
  km_marker double precision not null,
  lat double precision not null,
  lng double precision not null,
  confidence text not null check (confidence in ('Possible', 'Confirmed')),
  classification text not null check (classification in ('New obstacle', 'Road damage', 'Breakdown')),
  status text not null check (status in ('Active', 'Dispatched', 'Resolved', 'Cleared')),
  abnormal_vehicle_ids jsonb not null default '[]'::jsonb,
  abnormal_events jsonb not null default '[]'::jsonb,
  clear_pass_vehicle_ids jsonb not null default '[]'::jsonb,
  first_seen_at bigint not null,
  confirmed_at bigint,
  last_abnormal_at bigint not null,
  cleared_at bigint,
  segment_baseline_rate double precision not null default 0.01,
  observed_abnormal_rate double precision not null default 0,
  note text,
  is_demo_data boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.clearway_stops (
  id text primary key,
  vehicle_id text not null,
  lat double precision not null,
  lng double precision not null,
  segment_id text not null,
  direction text not null check (direction in ('NB', 'SB')),
  km_marker double precision not null,
  started_at bigint not null,
  duration_sec integer not null default 600,
  is_night boolean not null default false,
  vehicle_type text not null check (vehicle_type in ('truck', 'car')),
  reason text not null check (reason in ('breakdown', 'rest', 'unknown')),
  is_demo_data boolean not null default false,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security with prototype demo policies
alter table public.clearway_incidents enable row level security;
alter table public.clearway_stops enable row level security;

drop policy if exists "clearway_incidents_rw" on public.clearway_incidents;
create policy "clearway_incidents_rw" on public.clearway_incidents
  for all using (true) with check (true);

drop policy if exists "clearway_stops_rw" on public.clearway_stops;
create policy "clearway_stops_rw" on public.clearway_stops
  for all using (true) with check (true);

-- Enable Supabase Realtime replication
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'clearway_incidents'
  ) then
    alter publication supabase_realtime add table public.clearway_incidents;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'clearway_stops'
  ) then
    alter publication supabase_realtime add table public.clearway_stops;
  end if;
end $$;
