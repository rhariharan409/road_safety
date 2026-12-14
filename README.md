# Clearway

Highway stopped-vehicle detection, early driver warning, and roadside stop-prevention operations prototype.

Clearway infers stopped vehicles and road damage from how passing app-equipped vehicles brake and swerve across 100 m directional highway segments, warns approaching drivers behind the hazard, and ranks roadside stop hotspots to guide truck lay-by placement.

---

## Architecture & Core Logic (`/lib`)

All detection, segmentation, stop analytics, and simulation logic lives in pure TypeScript modules shared by every screen:

- [`lib/highway.ts`](lib/highway.ts): Models an 8.0 km dual carriageway (`NH-48 Khalapur–Lonavala Corridor (Demo Data)`) split into 160 directional 100 m segments (`80 NB`, `80 SB`), plus seeded parking bays and historical roadside stops (clearly labelled as demo data).
- [`lib/detector.ts`](lib/detector.ts):
  - Flags hard braking (`longitudinalAccel <= -3.5 m/s²`) and swerving (`|yawRate| >= 12 deg/s`) above minimum highway speed (`4.0 m/s`).
  - Learns per-segment EWMA normal braking/swerve baselines so naturally curved segments suppress isolated normal maneuvers.
  - Escalates `1` abnormal vehicle -> **`Possible`** (soft warning), and `2+` distinct abnormal vehicles within `120 s` -> **`Confirmed`** (strong warning).
  - Classifies sudden clusters as **`New obstacle`** and multi-day persistent patterns (`>= 2` simulated days) as **`Road damage`**.
  - Clears an obstacle only after **`5` consecutive vehicles cruise straight through cleanly** (`speed >= 15 m/s`, `longitudinalAccel > -1.5 m/s²`, `|yawRate| < 3.5 deg/s`). Absence of traffic never clears an active incident.
- [`lib/stops.ts`](lib/stops.ts): Ranks roadside stop hotspots (weighting night stops `2.5x` vs day stops `1.0x`), computes the nearest parking bay ahead in the driver's direction of travel, and recommends new truck lay-bys where high-risk hotspots sit `>= 1.2 km` from existing bays.
- [`lib/simulator.ts`](lib/simulator.ts): Deterministic seeded traffic simulator (`HighwaySimulator`) and batch evaluator (`runBatchEvaluation`). Enforces the blind-detector rule: **`ObstacleDetector` receives telemetry exclusively from vehicles with `hasApp === true` and never reads ground-truth hazards.**

---

## Setup

### 1. Install and Test Locally

```bash
npm install
npm test
npm run dev
```

Open `http://localhost:3000`.

### 2. Connect Supabase (Postgres + Realtime)

Without environment variables, Clearway syncs live across browser tabs using `BroadcastChannel` and `localStorage` (`Local Sync (Demo)` mode). For multi-device live sync:

1. Create a Supabase project.
2. Open the **SQL Editor** and run the SQL below (also saved in [`supabase/schema.sql`](supabase/schema.sql)).
3. Copy `.env.example` to `.env.local` and fill in:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=...
   NEXT_PUBLIC_SUPABASE_ANON_KEY=...
   ```
4. Restart `npm run dev` (or add the same environment variables in Vercel Project Settings).

### 3. Deploy to Vercel

1. Push this repository to GitHub/GitLab/Bitbucket.
2. Import the project into Vercel (Framework Preset: **Next.js**).
3. Add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Environment Variables.
4. Deploy. The app includes `public/manifest.webmanifest` and `public/sw.js` so `/drive` is installable as a PWA on mobile devices.

---

## Supabase SQL Schema

```sql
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

alter table public.clearway_incidents enable row level security;
alter table public.clearway_stops enable row level security;

drop policy if exists "clearway_incidents_rw" on public.clearway_incidents;
create policy "clearway_incidents_rw" on public.clearway_incidents
  for all using (true) with check (true);

drop policy if exists "clearway_stops_rw" on public.clearway_stops;
create policy "clearway_stops_rw" on public.clearway_stops
  for all using (true) with check (true);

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
```

---

## 3-Minute Demo Script

Open three browser windows/tabs side-by-side (or desktop + phone via Supabase Realtime): **`/sim`**, **`/control`**, and **`/drive`**.

1. **0:00 – 0:50 | Blind Crowdsourced Detection (`/sim`)**
   - Set Traffic Volume to `1,200 veh/hr`, Adoption to `35%`, and Day lighting.
   - Click **Stopped Truck** at `NB km 3.8`.
   - Point out that the black/amber `Sim Truth` marker is invisible to the detector; only green/blue app-user vehicles send kinematics.
   - Watch the first app vehicle brake hard/swerve -> **`Possible`** (amber), then the second distinct app vehicle -> **`Confirmed`** (red). Subsequent app vehicles turn blue (`warned`) and slow early, incrementing **Vehicles Warned**.

2. **0:50 – 1:35 | Live Control Room & Stop Prevention (`/control`)**
   - Switch to `/control`. The confirmed incident appears live on the MapLibre CARTO map and incident queue.
   - Click the incident to inspect its telemetry evidence (individual vehicle speeds, longitudinal deceleration, yaw rates, segment baseline vs observed rate) and click **Dispatch Patrol**.
   - Switch to the **Stop Hotspots** tab and point out the bottom **Recommended New Truck Lay-bys** table: night-heavy truck stops far from seeded parking bays are ranked at the top (`NB km 3.15` and `SB km 5.25`).

3. **1:35 – 2:20 | Driver Experience & Self-Clearing (`/drive` + `/sim`)**
   - On `/drive` (Demo Replay mode, Night theme), watch the driver approach `km 3.8`: the alert banner turns red with spoken audio warning and distance countdown, while **Nearest Safe Parking Bay Ahead** guides drivers to `Toll Plaza Lay-by NB (Demo)` at `km 4.9`.
   - Tap **I've Broken Down** (`>= 56px` touch target) — a `Confirmed Breakdown` immediately appears in `/control`, and **Call 1033 Helpline** is one tap away.
   - Return to `/sim` and click **Remove** on the stopped truck. As 5 vehicles cruise straight through cleanly, the incident transitions to **`Cleared`**.

4. **2:20 – 3:00 | Batch Evaluation (`/results`)**
   - Open `/results` and click **Run Batch Sweep** (e.g. `1,000 veh/hr`, `4 trials/rate`).
   - Walk through the Recharts curves showing how detection rate rises and confirmation time drops as adoption grows from `5%` to `100%`, and highlight the **Failure Cases** table showing missed and slow detections at low adoption.

---

## Known Limitations

- **Single-Corridor Demo Geometry**: Segment snapping (`matchPointToSegment`) is bound to the seeded 8.0 km NH-48 demo corridor. Real GPS outside this corridor triggers an explicit off-corridor state rather than dynamic OpenStreetMap road matching.
- **Phone Mount Orientation**: Real `DeviceMotionEvent` axes (`acceleration.y`, `rotationRate.alpha`) assume a standard upright dashboard mount; uncalibrated pocketed phones can introduce cross-axis noise.
- **Low Adoption + Low Volume Blind Spots**: As shown on `/results`, below ~10–15% adoption during sparse night traffic, confirmation (`2+` distinct app vehicles) can exceed 60 seconds or miss short-lived hazards.
- **Cleared-vs-Congestion Ambiguity**: If traffic slows to a standstill in congestion without anyone cruising cleanly at `>= 15 m/s`, an obstacle remains open until free-flowing vehicles pass through or an operator resolves it in `/control`.
- **Prototype RLS Policy**: The provided `supabase/schema.sql` uses permissive anon read/write policies for ease of demoing; production deployments should enforce authenticated driver/operator JWT claims.
