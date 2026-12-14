'use client';

import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Navigation,
  ShieldAlert,
} from 'lucide-react';
import {
  CORRIDOR_LENGTH_KM,
  CORRIDOR_NAME,
  SEEDED_PARKING_BAYS,
} from '@/lib/highway';
import { recommendNewLaybys } from '@/lib/stops';
import { useClearwaySync } from '@/lib/useClearwaySync';

export default function HomePage() {
  const { incidents, stops, status, ready } = useClearwaySync();
  const activeIncidents = incidents.filter(
    (i) => i.status === 'Active' || i.status === 'Dispatched'
  );
  const laybyRecs = recommendNewLaybys(stops, SEEDED_PARKING_BAYS);

  return (
    <main className="mx-auto max-w-[1280px] px-4 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#D8DCE2] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold tracking-tight text-[#111315]">
              Clearway Highway Operations
            </h1>
            <span className="rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#525866]">
              DEMO DATA
            </span>
          </div>
          <p className="mt-1 text-xs text-[#525866]">
            {CORRIDOR_NAME} · {CORRIDOR_LENGTH_KM.toFixed(1)} km dual carriageway ·
            160 directional 100 m segments · {SEEDED_PARKING_BAYS.length} seeded
            parking bays
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs tabular-nums">
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-1.5">
            <span className="text-[#525866]">Active incidents: </span>
            <span className="font-semibold text-[#111315]">
              {ready ? activeIncidents.length : '—'}
            </span>
          </div>
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-1.5">
            <span className="text-[#525866]">Recorded stops: </span>
            <span className="font-semibold text-[#111315]">
              {ready ? stops.length : '—'}
            </span>
          </div>
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-1.5">
            <span className="text-[#525866]">Sync: </span>
            <span className="font-semibold text-[#111315]">{status}</span>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-[4px] border border-[#D8DCE2] bg-white">
        <div className="border-b border-[#D8DCE2] bg-[#F6F7F8] px-4 py-2 text-[11px] font-semibold uppercase tracking-wider text-[#525866]">
          Operational Workspaces
        </div>
        <div className="divide-y divide-[#D8DCE2]">
          <Link
            href="/sim"
            className="flex items-center justify-between px-4 py-3.5 transition-colors hover:bg-[#F6F7F8]"
          >
            <div className="flex items-start gap-3">
              <Activity className="mt-0.5 h-4 w-4 text-[#2563EB]" />
              <div>
                <div className="text-sm font-semibold text-[#111315]">
                  /sim — Live Highway Simulator
                </div>
                <p className="mt-0.5 text-xs text-[#525866]">
                  Place stopped trucks or potholes, vary traffic volume, app
                  adoption (5–100%), and day/night. Blind detector ingests only
                  app-user kinematics.
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#525866]" />
          </Link>

          <Link
            href="/control"
            className="flex items-center justify-between px-4 py-3.5 transition-colors hover:bg-[#F6F7F8]"
          >
            <div className="flex items-start gap-3">
              <ShieldAlert className="mt-0.5 h-4 w-4 text-[#2563EB]" />
              <div>
                <div className="text-sm font-semibold text-[#111315]">
                  /control — Control-Room Dashboard
                </div>
                <p className="mt-0.5 text-xs text-[#525866]">
                  Map-first view with CARTO tiles, live incident confidence &amp;
                  evidence, patrol dispatch/resolve controls, and stop-hotspot /
                  lay-by rankings ({laybyRecs.length} lay-by gaps flagged).
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#525866]" />
          </Link>

          <Link
            href="/drive"
            className="flex items-center justify-between px-4 py-3.5 transition-colors hover:bg-[#F6F7F8]"
          >
            <div className="flex items-start gap-3">
              <Navigation className="mt-0.5 h-4 w-4 text-[#2563EB]" />
              <div>
                <div className="text-sm font-semibold text-[#111315]">
                  /drive — Driver Phone View
                </div>
                <p className="mt-0.5 text-xs text-[#525866]">
                  At-a-glance speed &amp; distance alerts (spoken + visual), real
                  GPS/motion sensor telemetry or demo replay, breakdown
                  reporting, 1033 call, and nearest parking bay ahead.
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#525866]" />
          </Link>

          <Link
            href="/results"
            className="flex items-center justify-between px-4 py-3.5 transition-colors hover:bg-[#F6F7F8]"
          >
            <div className="flex items-start gap-3">
              <BarChart3 className="mt-0.5 h-4 w-4 text-[#2563EB]" />
              <div>
                <div className="text-sm font-semibold text-[#111315]">
                  /results — Batch Simulation &amp; Detection Curves
                </div>
                <p className="mt-0.5 text-xs text-[#525866]">
                  Execute multi-seed simulation sweeps across adoption rates and
                  inspect detection rate, warning latency, false alarms, and
                  failure cases.
                </p>
              </div>
            </div>
            <ArrowRight className="h-4 w-4 shrink-0 text-[#525866]" />
          </Link>
        </div>
      </div>
    </main>
  );
}
