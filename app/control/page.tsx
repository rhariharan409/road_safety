'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Moon,
  ShieldCheck,
  Sun,
  Truck,
  WifiOff,
} from 'lucide-react';
import { HighwayMap } from '@/components/HighwayMap';
import { CORRIDOR_NAME, SEEDED_PARKING_BAYS } from '@/lib/highway';
import { rankStopHotspots, recommendNewLaybys } from '@/lib/stops';
import { clearwaySync } from '@/lib/sync';
import { useClearwaySync } from '@/lib/useClearwaySync';

type IncidentFilter = 'open' | 'all';
type RightTab = 'incidents' | 'hotspots';

export default function ControlRoomPage() {
  const { incidents, stops, status, errorMessage, ready } = useClearwaySync();
  const [filter, setFilter] = useState<IncidentFilter>('open');
  const [rightTab, setRightTab] = useState<RightTab>('incidents');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [darkMap, setDarkMap] = useState(true);

  const visibleIncidents = useMemo(() => {
    const list =
      filter === 'open'
        ? incidents.filter(
            (i) => i.status === 'Active' || i.status === 'Dispatched'
          )
        : incidents;
    return [...list].sort((a, b) => {
      if (a.confidence !== b.confidence) {
        return a.confidence === 'Confirmed' ? -1 : 1;
      }
      return b.lastAbnormalAt - a.lastAbnormalAt;
    });
  }, [incidents, filter]);

  const selectedIncident = useMemo(() => {
    if (selectedId) {
      const found = incidents.find((i) => i.id === selectedId);
      if (found) return found;
    }
    return visibleIncidents[0] ?? null;
  }, [incidents, visibleIncidents, selectedId]);

  const hotspots = useMemo(
    () => rankStopHotspots(stops, SEEDED_PARKING_BAYS),
    [stops]
  );
  const laybyRecs = useMemo(
    () => recommendNewLaybys(stops, SEEDED_PARKING_BAYS),
    [stops]
  );

  const confirmedCount = incidents.filter(
    (i) =>
      i.confidence === 'Confirmed' &&
      (i.status === 'Active' || i.status === 'Dispatched')
  ).length;
  const possibleCount = incidents.filter(
    (i) =>
      i.confidence === 'Possible' &&
      (i.status === 'Active' || i.status === 'Dispatched')
  ).length;
  const dispatchedCount = incidents.filter(
    (i) => i.status === 'Dispatched'
  ).length;

  return (
    <main className="mx-auto max-w-[1600px] px-4 py-3">
      {/* Dense Control Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#D8DCE2] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-sm font-semibold text-[#111315]">
            Control Room Operations
          </h1>
          <span className="rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-0.5 text-[11px] font-medium text-[#525866]">
            {CORRIDOR_NAME}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
          <span className="rounded-[4px] border border-[#DC2626]/30 bg-[#DC2626]/10 px-2 py-1 font-semibold text-[#DC2626]">
            {confirmedCount} Confirmed
          </span>
          <span className="rounded-[4px] border border-[#D97706]/30 bg-[#D97706]/10 px-2 py-1 font-semibold text-[#B45309]">
            {possibleCount} Possible
          </span>
          <span className="rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1 font-medium text-[#111315]">
            {dispatchedCount} Dispatched
          </span>
          <span className="rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1 font-medium text-[#525866]">
            {laybyRecs.length} Lay-by Gaps
          </span>
          <button
            type="button"
            onClick={() => setDarkMap((d) => !d)}
            className="inline-flex items-center gap-1 rounded-[4px] border border-[#D8DCE2] bg-white px-2.5 py-1 text-xs font-medium text-[#111315] hover:bg-[#F6F7F8]"
          >
            {darkMap ? (
              <>
                <Sun className="h-3.5 w-3.5" /> Light Map
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5" /> Dark Map
              </>
            )}
          </button>
        </div>
      </div>

      {status === 'offline' && (
        <div className="mb-3 flex items-center gap-2 rounded-[4px] border border-[#D97706]/40 bg-[#D97706]/10 px-3 py-2 text-xs text-[#92400E]">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>
            Offline mode active. Showing cached incidents and stops; live
            updates will resume when connectivity returns.
          </span>
        </div>
      )}

      {status === 'error' && errorMessage && (
        <div className="mb-3 flex items-center gap-2 rounded-[4px] border border-[#DC2626]/40 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#991B1B]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>Realtime sync error: {errorMessage}</span>
        </div>
      )}

      {/* Map-first 12-column dense workspace */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
        {/* Map Column */}
        <section className="space-y-3 lg:col-span-7 xl:col-span-8">
          <HighwayMap
            incidents={incidents}
            bays={SEEDED_PARKING_BAYS}
            hotspots={hotspots}
            selectedIncidentId={selectedIncident?.id ?? null}
            onSelectIncident={(id) => {
              setSelectedId(id);
              setRightTab('incidents');
            }}
            dark={darkMap}
            className="h-[500px] lg:h-[580px]"
          />

          {/* Compact Lay-by Infrastructure Strip beneath Map */}
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white">
            <div className="flex items-center justify-between border-b border-[#D8DCE2] bg-[#F6F7F8] px-3 py-2">
              <div className="flex items-center gap-2">
                <Truck className="h-3.5 w-3.5 text-[#2563EB]" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#525866]">
                  Recommended New Truck Lay-bys (Demo Stop History)
                </span>
              </div>
              <span className="text-[11px] text-[#525866]">
                Night weight 2.5x · Day weight 1.0x · Gap &ge; 1.2 km
              </span>
            </div>

            {laybyRecs.length === 0 ? (
              <div className="px-3 py-4 text-xs text-[#525866]">
                All high-frequency stop clusters are within 1.2 km of existing
                parking bays.
              </div>
            ) : (
              <div className="divide-y divide-[#D8DCE2] text-xs tabular-nums">
                {laybyRecs.map((rec) => (
                  <div
                    key={rec.segmentId}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="flex items-center gap-2">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] bg-[#111315] text-[11px] font-semibold text-white">
                        {rec.rank}
                      </span>
                      <span className="font-semibold text-[#111315]">
                        {rec.direction} · km {rec.kmMarker.toFixed(2)}
                      </span>
                      <span
                        className={`rounded-[4px] px-1.5 py-0.5 text-[11px] font-semibold ${
                          rec.urgency === 'High'
                            ? 'bg-[#DC2626]/10 text-[#DC2626]'
                            : 'bg-[#D97706]/15 text-[#B45309]'
                        }`}
                      >
                        {rec.urgency} Priority
                      </span>
                    </div>
                    <div className="text-[#525866]">{rec.reason}</div>
                    <div className="font-semibold text-[#111315]">
                      Score {rec.weightedScore}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right Dense Operations Panel */}
        <section className="flex flex-col gap-3 lg:col-span-5 xl:col-span-4">
          <div className="flex items-center justify-between rounded-[4px] border border-[#D8DCE2] bg-white p-1">
            <div className="grid w-full grid-cols-2 gap-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setRightTab('incidents')}
                className={`rounded-[4px] py-1.5 ${
                  rightTab === 'incidents'
                    ? 'bg-[#111315] text-white'
                    : 'text-[#525866] hover:bg-[#F6F7F8]'
                }`}
              >
                Incidents ({visibleIncidents.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('hotspots')}
                className={`rounded-[4px] py-1.5 ${
                  rightTab === 'hotspots'
                    ? 'bg-[#111315] text-white'
                    : 'text-[#525866] hover:bg-[#F6F7F8]'
                }`}
              >
                Stop Hotspots ({hotspots.length})
              </button>
            </div>
          </div>

          {rightTab === 'incidents' ? (
            <>
              {/* Live Incident List */}
              <div className="rounded-[4px] border border-[#D8DCE2] bg-white">
                <div className="flex items-center justify-between border-b border-[#D8DCE2] bg-[#F6F7F8] px-3 py-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#525866]">
                    Live Incident Feed
                  </span>
                  <div className="flex gap-1 text-[11px]">
                    {(['open', 'all'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setFilter(f)}
                        className={`rounded-[4px] px-2 py-0.5 font-medium ${
                          filter === f
                            ? 'bg-[#2563EB] text-white'
                            : 'text-[#525866] hover:bg-white'
                        }`}
                      >
                        {f === 'open' ? 'Open' : 'All'}
                      </button>
                    ))}
                  </div>
                </div>

                {!ready ? (
                  <div className="p-4 text-xs text-[#525866]">
                    Loading live incidents...
                  </div>
                ) : visibleIncidents.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-[#525866]">
                    <p className="font-medium text-[#111315]">
                      No open corridor incidents
                    </p>
                    <p className="mt-1">
                      Trigger an obstacle in{' '}
                      <Link href="/sim" className="text-[#2563EB] underline">
                        /sim
                      </Link>{' '}
                      or report a breakdown in{' '}
                      <Link href="/drive" className="text-[#2563EB] underline">
                        /drive
                      </Link>
                      .
                    </p>
                  </div>
                ) : (
                  <div className="max-h-[260px] divide-y divide-[#D8DCE2] overflow-y-auto">
                    {visibleIncidents.map((inc) => {
                      const isSel = selectedIncident?.id === inc.id;
                      return (
                        <button
                          key={inc.id}
                          type="button"
                          onClick={() => setSelectedId(inc.id)}
                          className={`flex w-full items-start justify-between px-3 py-2.5 text-left transition-colors ${
                            isSel ? 'bg-[#EFF6FF]' : 'hover:bg-[#F6F7F8]'
                          }`}
                        >
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`inline-block h-2 w-2 rounded-full ${
                                  inc.confidence === 'Confirmed'
                                    ? 'bg-[#DC2626]'
                                    : 'bg-[#D97706]'
                                }`}
                              />
                              <span className="text-xs font-semibold tabular-nums text-[#111315]">
                                {inc.direction} · km {inc.kmMarker.toFixed(2)}
                              </span>
                              <span className="rounded-[4px] border border-[#D8DCE2] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#525866]">
                                {inc.classification}
                              </span>
                            </div>
                            <div className="mt-1 text-[11px] tabular-nums text-[#525866]">
                              {inc.confidence} · {inc.abnormalVehicleIds.length}{' '}
                              veh · Clear {inc.clearPassVehicleIds.length}/5
                            </div>
                          </div>
                          <span
                            className={`rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold ${
                              inc.status === 'Dispatched'
                                ? 'bg-[#2563EB]/10 text-[#2563EB]'
                                : inc.status === 'Active'
                                  ? 'bg-[#111315] text-white'
                                  : 'bg-[#E5E7EB] text-[#525866]'
                            }`}
                          >
                            {inc.status}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Selected Incident Evidence & Dispatch Panel */}
              {selectedIncident && (
                <div className="rounded-[4px] border border-[#D8DCE2] bg-white p-3">
                  <div className="flex items-start justify-between gap-2 border-b border-[#D8DCE2] pb-2.5">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`rounded-[4px] px-1.5 py-0.5 text-[11px] font-semibold ${
                            selectedIncident.confidence === 'Confirmed'
                              ? 'bg-[#DC2626]/10 text-[#DC2626]'
                              : 'bg-[#D97706]/15 text-[#B45309]'
                          }`}
                        >
                          {selectedIncident.confidence}
                        </span>
                        <span className="text-xs font-semibold text-[#111315]">
                          {selectedIncident.classification}
                        </span>
                      </div>
                      <div className="mt-1 text-xs tabular-nums text-[#525866]">
                        {selectedIncident.segmentId} · km{' '}
                        {selectedIncident.kmMarker.toFixed(2)} ·{' '}
                        {selectedIncident.lat.toFixed(4)},{' '}
                        {selectedIncident.lng.toFixed(4)}
                      </div>
                    </div>

                    <span className="rounded-[4px] border border-[#D8DCE2] bg-[#F6F7F8] px-2 py-0.5 text-[11px] font-medium text-[#111315]">
                      {selectedIncident.status}
                    </span>
                  </div>

                  {/* Evidence Metrics */}
                  <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs tabular-nums">
                    <div className="rounded-[4px] border border-[#D8DCE2] bg-[#F6F7F8] p-2">
                      <div className="text-[10px] text-[#525866]">
                        Distinct Veh
                      </div>
                      <div className="font-semibold text-[#111315]">
                        {selectedIncident.abnormalVehicleIds.length}
                      </div>
                    </div>
                    <div className="rounded-[4px] border border-[#D8DCE2] bg-[#F6F7F8] p-2">
                      <div className="text-[10px] text-[#525866]">
                        Seg Rate
                      </div>
                      <div className="font-semibold text-[#111315]">
                        {(selectedIncident.segmentBaselineRate * 100).toFixed(1)}
                        % →{' '}
                        {(selectedIncident.observedAbnormalRate * 100).toFixed(
                          0
                        )}
                        %
                      </div>
                    </div>
                    <div className="rounded-[4px] border border-[#D8DCE2] bg-[#F6F7F8] p-2">
                      <div className="text-[10px] text-[#525866]">
                        Clear Passes
                      </div>
                      <div className="font-semibold text-[#111315]">
                        {selectedIncident.clearPassVehicleIds.length} / 5
                      </div>
                    </div>
                  </div>

                  {selectedIncident.note && (
                    <div className="mt-2 rounded-[4px] border border-[#D8DCE2] bg-[#F6F7F8] px-2.5 py-1.5 text-xs text-[#111315]">
                      {selectedIncident.note}
                    </div>
                  )}

                  {/* Evidence Events Table */}
                  <div className="mt-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#525866]">
                      Telemetry Evidence ({selectedIncident.abnormalEvents.length})
                    </div>
                    {selectedIncident.abnormalEvents.length === 0 ? (
                      <p className="mt-1 text-xs text-[#525866]">
                        Direct driver-submitted breakdown alert (no prior
                        kinematic events required).
                      </p>
                    ) : (
                      <div className="mt-1.5 max-h-36 overflow-y-auto rounded-[4px] border border-[#D8DCE2]">
                        <table className="w-full text-left text-[11px] tabular-nums">
                          <thead className="border-b border-[#D8DCE2] bg-[#F6F7F8] text-[#525866]">
                            <tr>
                              <th className="px-2 py-1 font-medium">Vehicle</th>
                              <th className="px-2 py-1 font-medium">Speed</th>
                              <th className="px-2 py-1 font-medium">Accel</th>
                              <th className="px-2 py-1 font-medium">Yaw</th>
                              <th className="px-2 py-1 font-medium">Trigger</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#D8DCE2]">
                            {selectedIncident.abnormalEvents
                              .slice(-8)
                              .reverse()
                              .map((ev, idx) => (
                                <tr key={`${ev.vehicleId}-${idx}`}>
                                  <td className="px-2 py-1 font-medium">
                                    {ev.vehicleId}
                                  </td>
                                  <td className="px-2 py-1">
                                    {(ev.speed * 3.6).toFixed(0)} km/h
                                  </td>
                                  <td className="px-2 py-1 text-[#DC2626]">
                                    {ev.longitudinalAccel.toFixed(1)}
                                  </td>
                                  <td className="px-2 py-1 text-[#D97706]">
                                    {Math.abs(ev.yawRate).toFixed(1)}°/s
                                  </td>
                                  <td className="px-2 py-1 text-[#525866]">
                                    {[
                                      ev.hardBraking ? 'Brake' : null,
                                      ev.swerving ? 'Swerve' : null,
                                    ]
                                      .filter(Boolean)
                                      .join('+')}
                                  </td>
                                </tr>
                              ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Operator Actions */}
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={
                        selectedIncident.status === 'Dispatched' ||
                        selectedIncident.status === 'Resolved' ||
                        selectedIncident.status === 'Cleared'
                      }
                      onClick={() =>
                        void clearwaySync.updateIncidentStatus(
                          selectedIncident.id,
                          'Dispatched'
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 rounded-[4px] bg-[#2563EB] px-3 py-2 text-xs font-medium text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {selectedIncident.status === 'Dispatched'
                        ? 'Patrol Dispatched'
                        : 'Dispatch Patrol'}
                    </button>

                    <button
                      type="button"
                      disabled={
                        selectedIncident.status === 'Resolved' ||
                        selectedIncident.status === 'Cleared'
                      }
                      onClick={() =>
                        void clearwaySync.updateIncidentStatus(
                          selectedIncident.id,
                          'Resolved'
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 rounded-[4px] border border-[#D8DCE2] bg-white px-3 py-2 text-xs font-medium text-[#111315] hover:bg-[#F6F7F8] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Resolve Incident
                    </button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Stop Hotspot Ranking Tab */
            <div className="rounded-[4px] border border-[#D8DCE2] bg-white">
              <div className="flex items-center justify-between border-b border-[#D8DCE2] bg-[#F6F7F8] px-3 py-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#525866]">
                  Roadside Stop Hotspots (Demo Data)
                </span>
                <span className="text-[11px] text-[#525866]">
                  {stops.length} stops
                </span>
              </div>

              <div className="max-h-[540px] divide-y divide-[#D8DCE2] overflow-y-auto text-xs tabular-nums">
                {hotspots.map((h, i) => (
                  <div key={h.segmentId} className="px-3 py-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="h-3.5 w-3.5 text-[#525866]" />
                        <span className="font-semibold text-[#111315]">
                          #{i + 1} · {h.direction} · km {h.kmMarker.toFixed(2)}
                        </span>
                      </div>
                      <span className="font-semibold text-[#111315]">
                        Score {h.weightedScore}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-[#525866]">
                      <span>
                        Night: {h.nightStops} · Day: {h.dayStops} (Total{' '}
                        {h.totalStops})
                      </span>
                      <span>
                        Nearest bay: {(h.nearestBayDistanceM / 1000).toFixed(1)}{' '}
                        km
                      </span>
                    </div>
                    {h.needsNewLayby && (
                      <div className="mt-1.5 inline-block rounded-[4px] bg-[#D97706]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#B45309]">
                        Lay-by recommended
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
