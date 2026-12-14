'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { runBatchEvaluation } from '@/lib/simulator';
import { BatchSuiteResult, HazardKind } from '@/lib/types';

const ADOPTION_SWEEP = [5, 10, 20, 35, 50, 75, 100];

export default function ResultsPage() {
  const [trafficVolumeVph, setTrafficVolumeVph] = useState(1000);
  const [trialsPerRate, setTrialsPerRate] = useState(4);
  const [durationSec, setDurationSec] = useState(150);
  const [hazardKind, setHazardKind] = useState<HazardKind>('stopped_truck');
  const [isNight, setIsNight] = useState(false);
  const [baseSeed, setBaseSeed] = useState(100);

  const [running, setRunning] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [result, setResult] = useState<BatchSuiteResult | null>(null);

  const executeSweep = useCallback(() => {
    setRunning(true);
    setProgressLabel(
      `Simulating ${ADOPTION_SWEEP.length * trialsPerRate} trials across 5–100% adoption...`
    );

    // Yield to browser paint before synchronous batch computation
    setTimeout(() => {
      const suite = runBatchEvaluation({
        adoptionRates: ADOPTION_SWEEP,
        trialsPerRate,
        trafficVolumeVph,
        isNight,
        durationSec,
        hazardKind,
        baseSeed,
      });
      setResult(suite);
      setRunning(false);
      setProgressLabel(null);
    }, 30);
  }, [
    trialsPerRate,
    trafficVolumeVph,
    isNight,
    durationSec,
    hazardKind,
    baseSeed,
  ]);

  // Run initial live simulation on mount so zero numbers are hardcoded
  useEffect(() => {
    executeSweep();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <main className="mx-auto max-w-[1440px] px-4 py-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#D8DCE2] pb-3">
        <div>
          <h1 className="text-base font-semibold text-[#111315]">
            Batch Simulation &amp; Adoption Evaluation
          </h1>
          <p className="mt-0.5 text-xs text-[#525866]">
            All metrics below are computed directly by running{' '}
            <code className="rounded bg-[#EAEEF3] px-1 py-0.5">
              HighwaySimulator
            </code>{' '}
            and{' '}
            <code className="rounded bg-[#EAEEF3] px-1 py-0.5">
              ObstacleDetector
            </code>{' '}
            across multi-seed trials.
          </p>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={executeSweep}
          className="inline-flex items-center gap-1.5 rounded-[4px] bg-[#2563EB] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:opacity-50"
        >
          {running ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Running Batch...
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" /> Run Batch Sweep
            </>
          )}
        </button>
      </div>

      {/* Controls */}
      <div className="mb-4 grid grid-cols-2 gap-3 rounded-[4px] border border-[#D8DCE2] bg-white p-3 sm:grid-cols-3 lg:grid-cols-6">
        <div>
          <label className="block text-[11px] font-medium text-[#525866]">
            Traffic Volume
          </label>
          <select
            value={trafficVolumeVph}
            onChange={(e) => setTrafficVolumeVph(Number(e.target.value))}
            className="mt-1 w-full rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1.5 text-xs font-medium"
          >
            <option value={600}>600 veh/hr (Light)</option>
            <option value={1000}>1,000 veh/hr (Medium)</option>
            <option value={1500}>1,500 veh/hr (Heavy)</option>
            <option value={2000}>2,000 veh/hr (Peak)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#525866]">
            Trials per Rate
          </label>
          <select
            value={trialsPerRate}
            onChange={(e) => setTrialsPerRate(Number(e.target.value))}
            className="mt-1 w-full rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1.5 text-xs font-medium"
          >
            <option value={3}>3 trials (21 runs)</option>
            <option value={4}>4 trials (28 runs)</option>
            <option value={6}>6 trials (42 runs)</option>
            <option value={10}>10 trials (70 runs)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#525866]">
            Observation Window
          </label>
          <select
            value={durationSec}
            onChange={(e) => setDurationSec(Number(e.target.value))}
            className="mt-1 w-full rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1.5 text-xs font-medium"
          >
            <option value={120}>120 s</option>
            <option value={150}>150 s</option>
            <option value={240}>240 s</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#525866]">
            Hazard Type
          </label>
          <select
            value={hazardKind}
            onChange={(e) => setHazardKind(e.target.value as HazardKind)}
            className="mt-1 w-full rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1.5 text-xs font-medium"
          >
            <option value="stopped_truck">Stopped Truck</option>
            <option value="pothole">Road Damage / Pothole</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#525866]">
            Conditions
          </label>
          <select
            value={isNight ? 'night' : 'day'}
            onChange={(e) => setIsNight(e.target.value === 'night')}
            className="mt-1 w-full rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1.5 text-xs font-medium"
          >
            <option value="day">Daylight (140m sight)</option>
            <option value="night">Night (95m sight)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-[#525866]">
            Base Seed
          </label>
          <input
            type="number"
            value={baseSeed}
            onChange={(e) => setBaseSeed(Number(e.target.value) || 1)}
            className="mt-1 w-full rounded-[4px] border border-[#D8DCE2] bg-white px-2 py-1.5 text-xs font-medium tabular-nums"
          />
        </div>
      </div>

      {running && progressLabel && (
        <div className="mb-4 rounded-[4px] border border-[#2563EB]/30 bg-[#EFF6FF] px-3 py-2 text-xs font-medium text-[#1D4ED8]">
          {progressLabel}
        </div>
      )}

      {!result ? (
        <div className="rounded-[4px] border border-[#D8DCE2] bg-white p-8 text-center text-xs text-[#525866]">
          Running initial simulation sweep...
        </div>
      ) : (
        <div className="space-y-4">
          {/* Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-[4px] border border-[#D8DCE2] bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#525866]">
                  Detection Rate &amp; False Alarm Rate vs Adoption %
                </h2>
                <span className="text-[11px] tabular-nums text-[#525866]">
                  {result.totalRuns} total runs
                </span>
              </div>
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={result.points}
                    margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="adoptionPct"
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: '#525866' }}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: '#525866' }}
                    />
                    <Tooltip
                      contentStyle={{
                        fontSize: '12px',
                        borderRadius: '4px',
                        borderColor: '#D8DCE2',
                      }}
                      formatter={(val: number, name: string) => [
                        `${val}%`,
                        name,
                      ]}
                      labelFormatter={(l) => `App Adoption: ${l}%`}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line
                      type="monotone"
                      dataKey="detectionRatePct"
                      name="Detection Rate (%)"
                      stroke="#2563EB"
                      strokeWidth={2.5}
                      dot={{ r: 3.5 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="falseAlarmRatePct"
                      name="False Alarm Rate (%)"
                      stroke="#D97706"
                      strokeWidth={2}
                      dot={{ r: 3 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-[4px] border border-[#D8DCE2] bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#525866]">
                  Time to Confirm (Seconds) vs Adoption %
                </h2>
                <span className="text-[11px] text-[#525866]">
                  2+ distinct app vehicles
                </span>
              </div>
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={result.points}
                    margin={{ top: 8, right: 16, left: 0, bottom: 8 }}
                  >
                    <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" />
                    <XAxis
                      dataKey="adoptionPct"
                      tickFormatter={(v) => `${v}%`}
                      tick={{ fontSize: 11, fill: '#525866' }}
                    />
                    <YAxis
                      tickFormatter={(v) => `${v}s`}
                      tick={{ fontSize: 11, fill: '#525866' }}
                    />
                    <Tooltip
                      contentStyle={{
                        fontSize: '12px',
                        borderRadius: '4px',
                        borderColor: '#D8DCE2',
                      }}
                      formatter={(val: number, name: string) => [
                        `${val}s`,
                        name,
                      ]}
                      labelFormatter={(l) => `App Adoption: ${l}%`}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line
                      type="monotone"
                      dataKey="avgTimeToDetectSec"
                      name="Mean Detect Time (s)"
                      stroke="#111315"
                      strokeWidth={2.5}
                      dot={{ r: 3.5 }}
                      connectNulls
                    />
                    <Line
                      type="monotone"
                      dataKey="p90TimeToDetectSec"
                      name="P90 Detect Time (s)"
                      stroke="#64748B"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                      dot={{ r: 3 }}
                      connectNulls
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Summary Metrics Table */}
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white">
            <div className="border-b border-[#D8DCE2] bg-[#F6F7F8] px-4 py-2 text-xs font-semibold uppercase tracking-wider text-[#525866]">
              Sweep Summary by App Adoption Rate
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs tabular-nums">
                <thead className="border-b border-[#D8DCE2] bg-[#F6F7F8] text-[11px] text-[#525866]">
                  <tr>
                    <th className="px-3 py-2 font-medium">Adoption %</th>
                    <th className="px-3 py-2 font-medium">Trials</th>
                    <th className="px-3 py-2 font-medium">Detection Rate</th>
                    <th className="px-3 py-2 font-medium">Mean Time</th>
                    <th className="px-3 py-2 font-medium">P90 Time</th>
                    <th className="px-3 py-2 font-medium">False Alarm Rate</th>
                    <th className="px-3 py-2 font-medium">Warned Share</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8DCE2]">
                  {result.points.map((pt) => (
                    <tr key={pt.adoptionPct} className="hover:bg-[#F6F7F8]">
                      <td className="px-3 py-2 font-semibold text-[#111315]">
                        {pt.adoptionPct}%
                      </td>
                      <td className="px-3 py-2">{pt.trials}</td>
                      <td className="px-3 py-2 font-semibold text-[#2563EB]">
                        {pt.detectionRatePct}%
                      </td>
                      <td className="px-3 py-2">
                        {pt.avgTimeToDetectSec !== null
                          ? `${pt.avgTimeToDetectSec} s`
                          : '—'}
                      </td>
                      <td className="px-3 py-2">
                        {pt.p90TimeToDetectSec !== null
                          ? `${pt.p90TimeToDetectSec} s`
                          : '—'}
                      </td>
                      <td
                        className={`px-3 py-2 ${
                          pt.falseAlarmRatePct > 0
                            ? 'font-semibold text-[#D97706]'
                            : ''
                        }`}
                      >
                        {pt.falseAlarmRatePct}%
                      </td>
                      <td className="px-3 py-2">{pt.avgWarnedSharePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Failure Cases Table */}
          <div className="rounded-[4px] border border-[#D8DCE2] bg-white">
            <div className="flex items-center justify-between border-b border-[#D8DCE2] bg-[#F6F7F8] px-4 py-2">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#525866]">
                <AlertTriangle className="h-3.5 w-3.5 text-[#D97706]" />
                <span>
                  Failure Cases &amp; Missed / Slow Detections (
                  {result.failures.length})
                </span>
              </div>
              <span className="text-[11px] text-[#525866]">
                Includes missed hazards, &gt;60s confirmation, and false alarms
              </span>
            </div>

            {result.failures.length === 0 ? (
              <div className="flex items-center gap-2 px-4 py-5 text-xs text-[#525866]">
                <CheckCircle2 className="h-4 w-4 text-[#10B981]" />
                <span>
                  Zero failures in this sweep. Lower traffic volume (e.g., 600
                  veh/hr) or observation window (120 s) to stress-test low
                  adoption rates.
                </span>
              </div>
            ) : (
              <div className="max-h-[320px] overflow-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="border-b border-[#D8DCE2] bg-[#F6F7F8] text-[11px] text-[#525866]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Adoption</th>
                      <th className="px-3 py-2 font-medium">Trial / Seed</th>
                      <th className="px-3 py-2 font-medium">Failure Type</th>
                      <th className="px-3 py-2 font-medium">Detect Time</th>
                      <th className="px-3 py-2 font-medium">Warned / Unwarned</th>
                      <th className="px-3 py-2 font-medium">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#D8DCE2]">
                    {result.failures.map((f, idx) => (
                      <tr
                        key={`${f.seed}-${f.failureType}-${idx}`}
                        className="hover:bg-[#F6F7F8]"
                      >
                        <td className="px-3 py-2 font-semibold">
                          {f.adoptionPct}%
                        </td>
                        <td className="px-3 py-2 text-[#525866]">
                          #{f.trialIndex} (seed {f.seed})
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-[4px] px-1.5 py-0.5 text-[11px] font-semibold ${
                              f.failureType === 'Missed detection'
                                ? 'bg-[#DC2626]/10 text-[#DC2626]'
                                : 'bg-[#D97706]/15 text-[#B45309]'
                            }`}
                          >
                            {f.failureType}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          {f.timeToDetectMs !== null
                            ? `${(f.timeToDetectMs / 1000).toFixed(1)} s`
                            : 'Never'}
                        </td>
                        <td className="px-3 py-2">
                          {f.vehiclesWarned} / {f.vehiclesUnwarned}
                        </td>
                        <td className="px-3 py-2 text-[#525866]">{f.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
