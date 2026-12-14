'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  StepForward,
  Sun,
  Trash2,
} from 'lucide-react';
import { HighwayMap } from '@/components/HighwayMap';
import { CORRIDOR_NAME, SEEDED_PARKING_BAYS } from '@/lib/highway';
import { HighwaySimulator } from '@/lib/simulator';
import { clearwaySync } from '@/lib/sync';
import { Direction, SimSnapshot, TelemetryEvent } from '@/lib/types';

export default function SimulatorPage() {
  const simRef = useRef<HighwaySimulator | null>(null);
  if (!simRef.current) {
    const initial = new HighwaySimulator({
      trafficVolumeVph: 1200,
      adoptionPct: 35,
      isNight: false,
      simDay: 0,
      seed: 42,
    });
    // Pre-warm 60 seconds so traffic is already on the corridor when opened
    for (let i = 0; i < 60; i++) initial.step(1);
    simRef.current = initial;
  }

  const [snapshot, setSnapshot] = useState<SimSnapshot>(() =>
    simRef.current!.getSnapshot()
  );
  const [running, setRunning] = useState(true);
  const [speedMult, setSpeedMult] = useState<1 | 2 | 5>(2);
  const [placeDir, setPlaceDir] = useState<Direction>('NB');
  const [placeKm, setPlaceKm] = useState<number>(3.8);
  const [recentEvents, setRecentEvents] = useState<TelemetryEvent[]>([]);
  const tickCountRef = useRef(0);

  const syncFromSim = useCallback((publish = true) => {
    const sim = simRef.current!;
    const snap = sim.getSnapshot();
    setSnapshot(snap);
    const evs = sim.getRecentTelemetry().filter(
      (e) => e.longitudinalAccel <= -3.5 || Math.abs(e.yawRate) >= 12
    );
    if (evs.length > 0) {
      setRecentEvents((prev) => [...evs, ...prev].slice(0, 12));
    }
    if (publish) {
      void clearwaySync.publishSimSnapshot(snap);
    }
  }, []);

  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => {
      const sim = simRef.current!;
      for (let i = 0; i < speedMult; i++) {
        sim.step(1);
      }
      tickCountRef.current += 1;
      // Publish live snapshot to Realtime every tick
      syncFromSim(true);
    }, 500);

    return () => clearInterval(interval);
  }, [running, speedMult, syncFromSim]);

  const handleConfigChange = (patch: {
    trafficVolumeVph?: number;
    adoptionPct?: number;
    isNight?: boolean;
    simDay?: number;
  }) => {
    simRef.current!.updateConfig(patch);
    syncFromSim(false);
  };

  const handlePlaceTruck = () => {
    simRef.current!.placeHazard('stopped_truck', placeDir, placeKm);
    syncFromSim(true);
  };

  const handlePlacePothole = () => {
    simRef.current!.placeHazard('pothole', placeDir, placeKm);
    syncFromSim(true);
  };

  const handleRemoveHazard = (id: string) => {
    simRef.current!.removeHazard(id);
    syncFromSim(true);
  };

  const handleReset = () => {
    const fresh = new HighwaySimulator({
      ...snapshot.config,
      seed: snapshot.config.seed + 1,
    });
    for (let i = 0; i < 60; i++) fresh.step(1);
    simRef.current = fresh;
    setRecentEvents([]);
    void clearwaySync.clearSimulatorIncidents();
    syncFromSim(true);
  };

  const handleStep10 = () => {
    for (let i = 0; i < 10; i++) {
      simRef.current!.step(1);
    }
    syncFromSim(true);
  };

  const { config, hazards, vehicles, incidents, metrics } = snapshot;
  const activeIncidents = incidents.filter(
    (i) => i.status === 'Active' || i.status === 'Dispatched'
  );

  return (
    <main className="mx-auto max-w-[1600px] px-4 py-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#D8DCE2] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold text-[#111315]">
              Live Highway Simulator
            </h1>
            <span className="rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#525866]">
              {CORRIDOR_NAME}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-[#525866]">
            Blind detector ingests telemetry exclusively from app-equipped
            vehicles ({config.adoptionPct}% adoption). Ground-truth obstacles are
            hidden from detection logic.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setRunning((r) => !r)}
            className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-medium ${
              running
                ? 'border border-[#D8DCE2] bg-white text-[#111315] hover:bg-[#F6F7F8]'
                : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
            }`}
          >
            {running ? (
              <>
                <Pause className="h-3.5 w-3.5" /> Pause
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" /> Run
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleStep10}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#D8DCE2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111315] hover:bg-[#F6F7F8]"
          >
            <StepForward className="h-3.5 w-3.5" /> +10s
          </button>

          <div className="flex overflow-hidden rounded-[4px] border border-[#D8DCE2] bg-white text-xs tabular-nums">
            {([1, 2, 5] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setSpeedMult(m)}
                className={`px-2 py-1.5 font-medium ${
                  speedMult === m
                    ? 'bg-[#111315] text-white'
                    : 'text-[#525866] hover:bg-[#F6F7F8]'
                }`}
              >
                {m}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#D8DCE2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111315] hover:bg-[#F6F7F8]"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset
          </button>
        </div>
      </div>

      {/* Metrics Strip */}
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2">
          <div className="text-[11px] font-medium text-[#525866]">
            Time to Possible
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-[#111315]">
            {metrics.timeToFirstPossibleMs !== null
              ? `${(metrics.timeToFirstPossibleMs / 1000).toFixed(1)}s`
              : hazards.length > 0
                ? 'Pending'
                : '—'}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2">
          <div className="text-[11px] font-medium text-[#525866]">
            Time to Confirmed
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-[#111315]">
            {metrics.timeToConfirmedMs !== null
              ? `${(metrics.timeToConfirmedMs / 1000).toFixed(1)}s`
              : hazards.length > 0
                ? 'Pending'
                : '—'}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2">
          <div className="text-[11px] font-medium text-[#525866]">
            Vehicles Warned
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-[#2563EB]">
            {metrics.vehiclesWarned}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2">
          <div className="text-[11px] font-medium text-[#525866]">
            Vehicles Unwarned
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-[#111315]">
            {metrics.vehiclesUnwarned}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2">
          <div className="text-[11px] font-medium text-[#525866]">
            False Alarms
          </div>
          <div
            className={`mt-0.5 text-lg font-semibold tabular-nums ${
              metrics.falseAlarms > 0 ? 'text-[#D97706]' : 'text-[#111315]'
            }`}
          >
            {metrics.falseAlarms}
          </div>
        </div>

        <div className="rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2">
          <div className="text-[11px] font-medium text-[#525866]">
            Sim Clock / Active
          </div>
          <div className="mt-0.5 text-lg font-semibold tabular-nums text-[#111315]">
            {Math.floor(metrics.simTimeMs / 1000)}s · {vehicles.length} veh
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Controls */}
        <section className="space-y-4 lg:col-span-4">
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#525866]">
              1. Place Ground-Truth Hazard
            </h2>
            <p className="mt-1 text-xs text-[#525866]">
              Click on the highway map or pick a chainage below.
            </p>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-[#525866]">
                  Direction
                </label>
                <div className="mt-1 grid grid-cols-2 overflow-hidden rounded-[4px] border border-[#D8DCE2] text-xs font-medium">
                  {(['NB', 'SB'] as const).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setPlaceDir(dir)}
                      className={`py-1.5 ${
                        placeDir === dir
                          ? 'bg-[#111315] text-white'
                          : 'bg-white text-[#525866] hover:bg-[#F6F7F8]'
                      }`}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[#525866]">
                  Chainage (km 0.5–7.5)
                </label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="range"
                    min={0.5}
                    max={7.5}
                    step={0.1}
                    value={placeKm}
                    onChange={(e) => setPlaceKm(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                  <span className="w-11 text-right text-xs font-semibold tabular-nums">
                    {placeKm.toFixed(1)}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handlePlaceTruck}
                className="inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[#2563EB] px-3 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8]"
              >
                <Plus className="h-3.5 w-3.5" /> Stopped Truck
              </button>
              <button
                type="button"
                onClick={handlePlacePothole}
                className="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2 text-xs font-medium text-[#111315] hover:bg-[#F6F7F8]"
              >
                <Plus className="h-3.5 w-3.5" /> Add Pothole
              </button>
            </div>

            <div className="mt-4 border-t border-[#D8DCE2] pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#525866]">
                Active Ground-Truth Obstacles ({hazards.length})
              </div>
              {hazards.length === 0 ? (
                <p className="mt-2 text-xs text-[#525866]">
                  No obstacles on carriageway. Traffic flowing normally.
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {hazards.map((h) => (
                    <li
                      key={h.id}
                      className="flex items-center justify-between rounded-[4px] border border-[#D8DCE2] bg-[#F6F7F8] px-2.5 py-1.5 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-[#111315]">
                          {h.kind === 'stopped_truck'
                            ? 'Stopped Truck'
                            : 'Pothole'}
                        </span>
                        <span className="ml-2 tabular-nums text-[#525866]">
                          {h.direction} · km {h.kmMarker.toFixed(2)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveHazard(h.id)}
                        className="inline-flex items-center gap-1 rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1 text-[11px] font-medium text-[#111315] hover:bg-[#FEE2E2] hover:text-[#DC2626]"
                      >
                        <Trash2 className="h-3 w-3" /> Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Traffic & Adoption Parameters */}
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#525866]">
              2. Traffic &amp; Fleet Parameters
            </h2>

            <div className="mt-3 space-y-3">
              <div>
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-[#111315]">
                    Traffic Volume
                  </span>
                  <span className="font-semibold tabular-nums text-[#111315]">
                    {config.trafficVolumeVph} veh/hr
                  </span>
                </div>
                <input
                  type="range"
                  min={200}
                  max={2400}
                  step={100}
                  value={config.trafficVolumeVph}
                  onChange={(e) =>
                    handleConfigChange({
                      trafficVolumeVph: Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full accent-[#2563EB]"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs">
                  <span className="font-medium text-[#111315]">
                    Clearway App Adoption
                  </span>
                  <span className="font-semibold tabular-nums text-[#2563EB]">
                    {config.adoptionPct}%
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={config.adoptionPct}
                  onChange={(e) =>
                    handleConfigChange({ adoptionPct: Number(e.target.value) })
                  }
                  className="mt-1 w-full accent-[#2563EB]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <span className="block text-[11px] font-medium text-[#525866]">
                    Lighting
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      handleConfigChange({ isNight: !config.isNight })
                    }
                    className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-1.5 text-xs font-medium text-[#111315] hover:bg-[#F6F7F8]"
                  >
                    {config.isNight ? (
                      <>
                        <Moon className="h-3.5 w-3.5" /> Night (95m sight)
                      </>
                    ) : (
                      <>
                        <Sun className="h-3.5 w-3.5" /> Day (140m sight)
                      </>
                    )}
                  </button>
                </div>

                <div>
                  <span className="block text-[11px] font-medium text-[#525866]">
                    Simulated Day
                  </span>
                  <select
                    value={config.simDay}
                    onChange={(e) =>
                      handleConfigChange({ simDay: Number(e.target.value) })
                    }
                    className="mt-1 w-full rounded-[4px] border border-[#D8DCE2] bg-white px-2.5 py-1.5 text-xs font-medium text-[#111315]"
                  >
                    <option value={0}>Day 0 (Initial)</option>
                    <option value={1}>Day 1 (+24h)</option>
                    <option value={2}>Day 2 (+48h)</option>
                    <option value={3}>Day 3 (+72h)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Blind Detector Feed */}
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white p-4">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#525866]">
              3. App-User Telemetry Seen by Detector
            </h2>
            {recentEvents.length === 0 ? (
              <p className="mt-2 text-xs text-[#525866]">
                Waiting for abnormal braking or swerving from app vehicles...
              </p>
            ) : (
              <div className="mt-2 max-h-44 overflow-auto divide-y divide-[#D8DCE2] text-[11px] tabular-nums">
                {recentEvents.map((ev, idx) => (
                  <div
                    key={`${ev.vehicleId}-${ev.timestamp}-${idx}`}
                    className="flex items-center justify-between py-1.5"
                  >
                    <span className="font-medium text-[#111315]">
                      {ev.vehicleId}
                    </span>
                    <span className="text-[#525866]">
                      {(ev.speed * 3.6).toFixed(0)} km/h
                    </span>
                    <span
                      className={
                        ev.longitudinalAccel <= -3.5
                          ? 'font-semibold text-[#DC2626]'
                          : 'text-[#525866]'
                      }
                    >
                      {ev.longitudinalAccel.toFixed(1)} m/s²
                    </span>
                    <span
                      className={
                        Math.abs(ev.yawRate) >= 12
                          ? 'font-semibold text-[#D97706]'
                          : 'text-[#525866]'
                      }
                    >
                      {Math.abs(ev.yawRate).toFixed(1)}°/s
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right Map & Detector Incidents */}
        <section className="space-y-4 lg:col-span-8">
          <HighwayMap
            incidents={incidents}
            bays={SEEDED_PARKING_BAYS}
            hazards={hazards}
            vehicles={vehicles}
            dark={config.isNight}
            onMapClickSegment={(dir, km) => {
              setPlaceDir(dir);
              setPlaceKm(Number(km.toFixed(1)));
            }}
            className="h-[440px]"
          />

          <div className="rounded-[4px] border border-[#D8DCE2] bg-white">
            <div className="flex items-center justify-between border-b border-[#D8DCE2] bg-[#F6F7F8] px-4 py-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#525866]">
                Detector Output ({activeIncidents.length} active ·{' '}
                {incidents.length} total)
              </span>
              <span className="text-[11px] text-[#525866]">
                Synced live to /control &amp; /drive
              </span>
            </div>

            {incidents.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#525866]">
                No incidents detected yet. Place a stopped truck or pothole to
                observe crowdsourced detection.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#D8DCE2] bg-[#F6F7F8] text-[11px] text-[#525866]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Segment</th>
                      <th className="px-3 py-2 font-medium">Confidence</th>
                      <th className="px-3 py-2 font-medium">Classification</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                      <th className="px-3 py-2 font-medium">Abnormal Veh</th>
                      <th className="px-3 py-2 font-medium">Clear Passes</th>
                      <th className="px-3 py-2 font-medium">Baseline Rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D8DCE2] tabular-nums">
                    {incidents.map((inc) => (
                      <tr key={inc.id} className="hover:bg-[#F6F7F8]">
                        <td className="px-3 py-2 font-medium text-[#111315]">
                          {inc.direction} · km {inc.kmMarker.toFixed(2)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] font-semibold ${
                              inc.confidence === 'Confirmed'
                                ? 'bg-[#DC2626]/10 text-[#DC2626]'
                                : 'bg-[#D97706]/15 text-[#B45309]'
                            }`}
                          >
                            <AlertTriangle className="h-3 w-3" />
                            {inc.confidence}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-[#111315]">
                          {inc.classification}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium ${
                              inc.status === 'Cleared' ||
                              inc.status === 'Resolved'
                                ? 'border-[#D8DCE2] bg-[#F6F7F8] text-[#525866]'
                                : 'border-[#262A30] bg-[#111315] text-white'
                            }`}
                          >
                            {inc.status}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {inc.abnormalVehicleIds.length}
                        </td>
                        <td className="px-3 py-2">
                          {inc.clearPassVehicleIds.length} / 5
                        </td>
                        <td className="px-3 py-2 text-[#525866]">
                          {(inc.segmentBaselineRate * 100).toFixed(1)}% →{' '}
                          {(inc.observedAbnormalRate * 100).toFixed(0)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
