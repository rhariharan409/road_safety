'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Compass,
  Moon,
  ParkingCircle,
  PhoneCall,
  Play,
  Radio,
  RotateCcw,
  Square,
  Sun,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { ObstacleDetector } from '@/lib/detector';
import {
  CORRIDOR_LENGTH_KM,
  SEEDED_PARKING_BAYS,
  distanceAheadMeters,
  matchPointToSegment,
  pointAlongHighway,
} from '@/lib/highway';
import { suggestNearestParkingBayAhead } from '@/lib/stops';
import { clearwaySync } from '@/lib/sync';
import { Direction, Incident } from '@/lib/types';
import { useClearwaySync } from '@/lib/useClearwaySync';

type DriveMode = 'replay' | 'sensors';
type SensorPermissionState = 'idle' | 'requesting' | 'granted' | 'denied' | 'unsupported';

export default function DriverViewPage() {
  const { incidents, status, ready } = useClearwaySync();

  const [nightTheme, setNightTheme] = useState(true);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [mode, setMode] = useState<DriveMode>('replay');
  const [direction, setDirection] = useState<Direction>('NB');

  // Replay vehicle state (starts at km 2.0 heading NB toward km 4.9 bay)
  const [replayRunning, setReplayRunning] = useState(true);
  const [currentKm, setCurrentKm] = useState(2.1);
  const [speedKmh, setSpeedKmh] = useState(82);

  // Real sensor state
  const [sensorPerm, setSensorPerm] = useState<SensorPermissionState>('idle');
  const [sensorError, setSensorError] = useState<string | null>(null);
  const [gpsCoords, setGpsCoords] = useState<{
    lat: number;
    lng: number;
    heading: number | null;
    accuracyM: number | null;
  } | null>(null);
  const [liveAccel, setLiveAccel] = useState(0);
  const [liveYaw, setLiveYaw] = useState(0);
  const [offCorridor, setOffCorridor] = useState(false);

  // Breakdown state
  const [breakdownSentId, setBreakdownSentId] = useState<string | null>(null);

  const localDetectorRef = useRef<ObstacleDetector | null>(null);
  if (!localDetectorRef.current) {
    localDetectorRef.current = new ObstacleDetector();
  }
  const lastSpokenRef = useRef<string>('');
  const watchIdRef = useRef<number | null>(null);
  const motionHandlerRef = useRef<((ev: DeviceMotionEvent) => void) | null>(
    null
  );

  const speakAlert = useCallback(
    (text: string) => {
      if (!audioEnabled || typeof window === 'undefined') return;
      if (!('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = 1.05;
        utter.pitch = 1.0;
        window.speechSynthesis.speak(utter);
      } catch {
        // Speech synthesis optional
      }
    },
    [audioEnabled]
  );

  // Replay loop
  useEffect(() => {
    if (mode !== 'replay' || !replayRunning) return;
    const timer = setInterval(() => {
      setCurrentKm((prevKm) => {
        const stepKm = (speedKmh / 3600) * 1.0; // 1s step
        const nextKm =
          direction === 'NB' ? prevKm + stepKm : prevKm - stepKm;
        if (nextKm >= CORRIDOR_LENGTH_KM - 0.3) return 1.8;
        if (nextKm <= 0.3) return 6.4;
        return Number(nextKm.toFixed(3));
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [mode, replayRunning, speedKmh, direction]);

  // Cleanup sensors on unmount or mode switch
  const stopSensors = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined') {
      navigator.geolocation?.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (motionHandlerRef.current && typeof window !== 'undefined') {
      window.removeEventListener('devicemotion', motionHandlerRef.current);
      motionHandlerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopSensors();
  }, [stopSensors]);

  const requestSensorPermissions = async () => {
    setMode('sensors');
    setSensorPerm('requesting');
    setSensorError(null);

    if (typeof window === 'undefined' || !('geolocation' in navigator)) {
      setSensorPerm('unsupported');
      setSensorError('Geolocation is unavailable on this browser.');
      return;
    }

    // Request iOS DeviceMotion permission on user tap if present
    const DM = window.DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (DM && typeof DM.requestPermission === 'function') {
      try {
        const res = await DM.requestPermission();
        if (res !== 'granted') {
          setSensorPerm('denied');
          setSensorError(
            'Motion sensor permission denied. You can continue using Demo Replay Mode.'
          );
          return;
        }
      } catch {
        setSensorPerm('denied');
        setSensorError(
          'Motion sensor permission could not be granted on this device.'
        );
        return;
      }
    }

    let latestAccel = 0;
    let latestYaw = 0;

    const onMotion = (ev: DeviceMotionEvent) => {
      const ay = ev.acceleration?.y ?? 0;
      const alpha = ev.rotationRate?.alpha ?? 0;
      latestAccel = Number(ay.toFixed(2));
      latestYaw = Number(alpha.toFixed(2));
      setLiveAccel(latestAccel);
      setLiveYaw(latestYaw);
    };

    window.addEventListener('devicemotion', onMotion);
    motionHandlerRef.current = onMotion;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        setSensorPerm('granted');
        const { latitude, longitude, speed, heading, accuracy } = pos.coords;
        const speedMps = speed !== null && speed >= 0 ? speed : 0;
        const hdg = heading !== null && !Number.isNaN(heading) ? heading : 0;

        setGpsCoords({
          lat: latitude,
          lng: longitude,
          heading: heading ?? null,
          accuracyM: accuracy ?? null,
        });
        setSpeedKmh(Math.round(speedMps * 3.6));

        const seg = matchPointToSegment(latitude, longitude, hdg, 500);
        if (seg) {
          setOffCorridor(false);
          setDirection(seg.direction);
          setCurrentKm(seg.midKm);

          const res = localDetectorRef.current!.ingestEvent({
            vehicleId: 'driver-device',
            lat: latitude,
            lng: longitude,
            heading: seg.headingDeg,
            speed: speedMps,
            longitudinalAccel: latestAccel,
            yawRate: latestYaw,
            timestamp: Date.now(),
          });
          if (res.incident) {
            void clearwaySync.upsertIncident(res.incident);
          }
        } else {
          setOffCorridor(true);
        }
      },
      (err) => {
        stopSensors();
        setSensorPerm('denied');
        setSensorError(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission denied. Enable location access or switch to Demo Replay.'
            : `GPS unavailable (${err.message}).`
        );
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 10000 }
    );
  };

  // Find nearest active hazard ahead along driver's direction
  const hazardAhead: { incident: Incident; distanceM: number } | null =
    useMemo(() => {
      let best: { incident: Incident; distanceM: number } | null = null;
      for (const inc of incidents) {
        if (inc.status !== 'Active' && inc.status !== 'Dispatched') continue;
        if (inc.direction !== direction) continue;
        const dist = distanceAheadMeters(direction, currentKm, inc.kmMarker);
        if (dist > -50 && dist <= 2500) {
          if (!best || dist < best.distanceM) {
            best = { incident: inc, distanceM: Math.round(dist) };
          }
        }
      }
      return best;
    }, [incidents, direction, currentKm]);

  // Trigger spoken warning when a hazard enters range or escalates
  useEffect(() => {
    if (!hazardAhead) {
      lastSpokenRef.current = '';
      return;
    }
    const { incident, distanceM } = hazardAhead;
    const bucket = distanceM <= 400 ? 'close' : 'far';
    const key = `${incident.id}-${incident.confidence}-${bucket}`;
    if (lastSpokenRef.current !== key) {
      lastSpokenRef.current = key;
      const distLabel =
        distanceM <= 0
          ? 'right ahead'
          : `${Math.max(50, Math.round(distanceM / 50) * 50)} meters ahead`;
      if (incident.confidence === 'Confirmed') {
        speakAlert(
          `Warning. Confirmed ${incident.classification.toLowerCase()} ${distLabel}. Slow down.`
        );
      } else {
        speakAlert(
          `Caution. Possible hazard ${distLabel}.`
        );
      }
    }
  }, [hazardAhead, speakAlert]);

  const nearestBay = useMemo(
    () =>
      suggestNearestParkingBayAhead(direction, currentKm, SEEDED_PARKING_BAYS),
    [direction, currentKm]
  );

  // Slow replay vehicle smoothly when approaching confirmed hazard
  useEffect(() => {
    if (mode !== 'replay' || !replayRunning) return;
    if (hazardAhead && hazardAhead.distanceM < 600) {
      setSpeedKmh((s) => Math.max(45, s - 6));
    } else {
      setSpeedKmh((s) => (s < 80 ? Math.min(82, s + 4) : s));
    }
  }, [mode, replayRunning, hazardAhead]);

  const handleBreakdown = async () => {
    const pt = pointAlongHighway(direction, currentKm);
    const lat = gpsCoords && !offCorridor ? gpsCoords.lat : pt.lat;
    const lng = gpsCoords && !offCorridor ? gpsCoords.lng : pt.lng;
    const now = Date.now();
    const id = `inc-drv-${now}`;

    const breakdownInc: Incident = {
      id,
      segmentId: pt.segment.id,
      direction,
      kmMarker: Number(currentKm.toFixed(2)),
      lat,
      lng,
      confidence: 'Confirmed',
      classification: 'Breakdown',
      status: 'Active',
      abnormalVehicleIds: ['driver-app'],
      abnormalEvents: [],
      clearPassVehicleIds: [],
      firstSeenAt: now,
      confirmedAt: now,
      lastAbnormalAt: now,
      clearedAt: null,
      segmentBaselineRate: 0.01,
      observedAbnormalRate: 1,
      note: 'Reported via Driver View "I\'ve broken down" button',
    };

    await clearwaySync.upsertIncident(breakdownInc);
    await clearwaySync.recordStop({
      id: `stop-drv-${now}`,
      vehicleId: 'driver-app',
      lat,
      lng,
      segmentId: pt.segment.id,
      direction,
      kmMarker: Number(currentKm.toFixed(2)),
      startedAt: now,
      durationSec: 600,
      isNight: nightTheme,
      vehicleType: 'truck',
      reason: 'breakdown',
    });

    setBreakdownSentId(id);
    setReplayRunning(false);
    setSpeedKmh(0);
    speakAlert(
      'Breakdown reported to control room. Pull onto shoulder and call 1033 if needed.'
    );
  };

  const handleClearBreakdown = async () => {
    if (!breakdownSentId) return;
    await clearwaySync.updateIncidentStatus(breakdownSentId, 'Resolved');
    setBreakdownSentId(null);
    setReplayRunning(true);
    setSpeedKmh(75);
  };

  const bgMain = nightTheme
    ? 'bg-[#111315] text-[#F6F7F8]'
    : 'bg-[#F6F7F8] text-[#111315]';
  const cardCls = nightTheme
    ? 'border-[#262A30] bg-[#1A1D21] text-[#F6F7F8]'
    : 'border-[#D8DCE2] bg-white text-[#111315]';
  const mutedText = nightTheme ? 'text-[#9CA3AF]' : 'text-[#525866]';

  return (
    <main className={`min-h-[calc(100vh-48px)] px-4 py-4 ${bgMain}`}>
      <div className="mx-auto max-w-lg space-y-3">
        {/* Mode & Utility Bar (56px+ touch targets) */}
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => {
              stopSensors();
              setMode('replay');
              setReplayRunning(true);
            }}
            className={`flex min-h-[56px] items-center justify-center gap-1.5 rounded-[6px] border px-2 text-xs font-semibold ${
              mode === 'replay'
                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                : `${cardCls}`
            }`}
          >
            <Play className="h-4 w-4" />
            Demo Replay
          </button>

          <button
            type="button"
            onClick={() => void requestSensorPermissions()}
            className={`flex min-h-[56px] items-center justify-center gap-1.5 rounded-[6px] border px-2 text-xs font-semibold ${
              mode === 'sensors'
                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                : `${cardCls}`
            }`}
          >
            <Compass className="h-4 w-4" />
            Live GPS
          </button>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => setAudioEnabled((a) => !a)}
              aria-label={audioEnabled ? 'Mute voice alerts' : 'Enable voice alerts'}
              className={`flex min-h-[56px] items-center justify-center rounded-[6px] border ${cardCls}`}
            >
              {audioEnabled ? (
                <Volume2 className="h-5 w-5 text-[#2563EB]" />
              ) : (
                <VolumeX className={`h-5 w-5 ${mutedText}`} />
              )}
            </button>
            <button
              type="button"
              onClick={() => setNightTheme((n) => !n)}
              aria-label="Toggle day or night theme"
              className={`flex min-h-[56px] items-center justify-center rounded-[6px] border ${cardCls}`}
            >
              {nightTheme ? (
                <Sun className="h-5 w-5" />
              ) : (
                <Moon className="h-5 w-5" />
              )}
            </button>
          </div>
        </div>

        {/* Offline / Permission-Denied / Loading States */}
        {status === 'offline' && (
          <div className="flex items-center gap-2 rounded-[6px] border border-[#D97706] bg-[#D97706]/15 px-3 py-2.5 text-xs font-medium text-[#FCD34D]">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              Offline: showing cached alerts and nearest bay distances.
            </span>
          </div>
        )}

        {mode === 'sensors' && sensorPerm === 'denied' && (
          <div className="rounded-[6px] border border-[#DC2626] bg-[#DC2626]/15 p-3 text-xs">
            <div className="font-semibold text-[#FCA5A5]">
              Sensor Permission Denied
            </div>
            <p className="mt-1 opacity-90">{sensorError}</p>
            <button
              type="button"
              onClick={() => {
                setMode('replay');
                setReplayRunning(true);
              }}
              className="mt-2 min-h-[56px] w-full rounded-[6px] bg-[#2563EB] px-4 text-xs font-semibold text-white"
            >
              Switch to Demo Replay Mode
            </button>
          </div>
        )}

        {mode === 'sensors' && sensorPerm === 'granted' && offCorridor && (
          <div className={`rounded-[6px] border p-3 text-xs ${cardCls}`}>
            GPS active ({gpsCoords?.lat.toFixed(4)}, {gpsCoords?.lng.toFixed(4)}
            ) — outside the NH-48 demo corridor. Showing nearest corridor
            telemetry reference.
          </div>
        )}

        {/* Primary Hazard Alert Banner */}
        {!ready ? (
          <div className={`rounded-[6px] border p-4 text-sm ${cardCls}`}>
            Connecting to corridor alert stream...
          </div>
        ) : hazardAhead ? (
          <div
            className={`rounded-[6px] border p-4 text-white ${
              hazardAhead.incident.confidence === 'Confirmed'
                ? 'border-[#DC2626] bg-[#DC2626]'
                : 'border-[#D97706] bg-[#D97706]'
            }`}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider">
                {hazardAhead.incident.confidence === 'Confirmed' ? (
                  <AlertOctagon className="h-5 w-5" />
                ) : (
                  <AlertTriangle className="h-5 w-5" />
                )}
                <span>
                  {hazardAhead.incident.confidence} ·{' '}
                  {hazardAhead.incident.classification}
                </span>
              </div>
              <span className="rounded-[4px] bg-black/25 px-2 py-0.5 text-xs font-semibold tabular-nums">
                km {hazardAhead.incident.kmMarker.toFixed(2)}
              </span>
            </div>

            <div className="mt-2 flex items-baseline justify-between">
              <div className="text-4xl font-bold tabular-nums tracking-tight">
                {hazardAhead.distanceM <= 0
                  ? 'AT HAZARD'
                  : hazardAhead.distanceM >= 1000
                    ? `${(hazardAhead.distanceM / 1000).toFixed(2)} km`
                    : `${hazardAhead.distanceM} m`}
              </div>
              <div className="text-xs font-semibold uppercase">
                {hazardAhead.incident.confidence === 'Confirmed'
                  ? 'Slow down & move right'
                  : 'Proceed with caution'}
              </div>
            </div>
          </div>
        ) : (
          <div className={`rounded-[6px] border p-4 ${cardCls}`}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <CheckCircle2 className="h-5 w-5 text-[#10B981]" />
                <span>Road Clear Ahead (Next 2.5 km)</span>
              </div>
              <span className={`text-xs font-medium tabular-nums ${mutedText}`}>
                {direction} · km {currentKm.toFixed(2)}
              </span>
            </div>
          </div>
        )}

        {/* Large Speed & Position Readout */}
        <div className={`grid grid-cols-2 gap-3 rounded-[6px] border p-4 ${cardCls}`}>
          <div>
            <div className={`text-xs font-medium uppercase ${mutedText}`}>
              Speed
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-6xl font-bold tabular-nums leading-none tracking-tight">
                {speedKmh}
              </span>
              <span className={`text-sm font-medium ${mutedText}`}>km/h</span>
            </div>
          </div>

          <div className="border-l border-[#262A30]/40 pl-4">
            <div className={`text-xs font-medium uppercase ${mutedText}`}>
              {hazardAhead ? 'Hazard Dist' : 'Corridor Pos'}
            </div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-4xl font-bold tabular-nums leading-none tracking-tight">
                {hazardAhead
                  ? hazardAhead.distanceM >= 1000
                    ? (hazardAhead.distanceM / 1000).toFixed(1)
                    : hazardAhead.distanceM
                  : currentKm.toFixed(1)}
              </span>
              <span className={`text-sm font-medium ${mutedText}`}>
                {hazardAhead
                  ? hazardAhead.distanceM >= 1000
                    ? 'km'
                    : 'm'
                  : 'km'}
              </span>
            </div>
            <div className={`mt-2 text-[11px] tabular-nums ${mutedText}`}>
              {mode === 'sensors'
                ? `Accel ${liveAccel.toFixed(1)} m/s² · Yaw ${Math.abs(liveYaw).toFixed(1)}°/s`
                : `Heading ${direction} · ${replayRunning ? 'Replay running' : 'Paused'}`}
            </div>
          </div>
        </div>

        {/* Nearest Parking Bay Ahead */}
        <div className={`rounded-[6px] border p-4 ${cardCls}`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ParkingCircle className="h-5 w-5 text-[#2563EB]" />
              <span className={`text-xs font-semibold uppercase tracking-wider ${mutedText}`}>
                Nearest Safe Parking Bay Ahead
              </span>
            </div>
            <span className={`text-[11px] ${mutedText}`}>Demo Data</span>
          </div>

          {nearestBay ? (
            <div className="mt-2 flex items-baseline justify-between">
              <div>
                <div className="text-base font-semibold">
                  {nearestBay.bay.name}
                </div>
                <div className={`mt-0.5 text-xs ${mutedText}`}>
                  {nearestBay.bay.capacityTrucks} truck bays ·{' '}
                  {nearestBay.bay.hasLighting ? 'Lit' : 'Unlit'} · km{' '}
                  {nearestBay.bay.kmMarker.toFixed(1)}
                </div>
              </div>
              <div className="text-right tabular-nums">
                <div className="text-2xl font-bold text-[#2563EB]">
                  {(nearestBay.distanceMeters / 1000).toFixed(1)} km
                </div>
                <div className={`text-xs ${mutedText}`}>
                  ~{nearestBay.etaMinutes} min
                </div>
              </div>
            </div>
          ) : (
            <div className={`mt-2 text-xs ${mutedText}`}>
              No further parking bays ahead on this demo corridor segment.
            </div>
          )}
        </div>

        {/* Primary Driver Actions (>= 56px touch targets) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {breakdownSentId ? (
            <button
              type="button"
              onClick={() => void handleClearBreakdown()}
              className="flex min-h-[64px] items-center justify-center gap-2 rounded-[6px] border border-[#10B981] bg-[#10B981] px-4 text-sm font-bold text-[#111315]"
            >
              <CheckCircle2 className="h-5 w-5" />
              Breakdown Active · Mark Moving
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleBreakdown()}
              className="flex min-h-[64px] items-center justify-center gap-2 rounded-[6px] border border-[#D97706] bg-[#D97706] px-4 text-sm font-bold text-[#111315]"
            >
              <AlertTriangle className="h-5 w-5" />
              I&apos;ve Broken Down
            </button>
          )}

          <a
            href="tel:1033"
            className="flex min-h-[64px] items-center justify-center gap-2 rounded-[6px] bg-[#DC2626] px-4 text-sm font-bold text-white"
          >
            <PhoneCall className="h-5 w-5" />
            Call 1033 Helpline
          </a>
        </div>

        {/* Replay Controls */}
        {mode === 'replay' && (
          <div className={`grid grid-cols-3 gap-2 rounded-[6px] border p-2 ${cardCls}`}>
            <button
              type="button"
              onClick={() => setReplayRunning((r) => !r)}
              className="flex min-h-[56px] items-center justify-center gap-1.5 rounded-[4px] border border-[#262A30]/40 text-xs font-semibold"
            >
              {replayRunning ? (
                <>
                  <Square className="h-4 w-4" /> Pause
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" /> Resume
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                setDirection((d) => {
                  const next = d === 'NB' ? 'SB' : 'NB';
                  setCurrentKm(next === 'NB' ? 2.0 : 6.0);
                  return next;
                })
              }
              className="flex min-h-[56px] items-center justify-center gap-1.5 rounded-[4px] border border-[#262A30]/40 text-xs font-semibold"
            >
              <Radio className="h-4 w-4" /> Dir: {direction}
            </button>
            <button
              type="button"
              onClick={() => {
                setCurrentKm(direction === 'NB' ? 2.0 : 6.0);
                setSpeedKmh(82);
                setReplayRunning(true);
              }}
              className="flex min-h-[56px] items-center justify-center gap-1.5 rounded-[4px] border border-[#262A30]/40 text-xs font-semibold"
            >
              <RotateCcw className="h-4 w-4" /> Restart
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
