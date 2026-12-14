import { ObstacleDetector } from './detector';
import {
  CORRIDOR_LENGTH_KM,
  distanceAheadMeters,
  getSegmentAtKm,
  haversineMeters,
  pointAlongHighway,
} from './highway';
import {
  BatchFailureCase,
  BatchResultPoint,
  BatchRunConfig,
  BatchSuiteResult,
  Direction,
  HazardKind,
  Incident,
  SimConfig,
  SimHazard,
  SimMetrics,
  SimSnapshot,
  SimVehicle,
  TelemetryEvent,
} from './types';

export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class HighwaySimulator {
  public config: SimConfig;
  public hazards: SimHazard[] = [];
  public vehicles: SimVehicle[] = [];
  public readonly detector: ObstacleDetector;

  private rng: () => number;
  private simTimeMs = 0;
  private vehicleSeq = 0;
  private hazardSeq = 0;
  private spawnAccumNB = 0;
  private spawnAccumSB = 0;

  private totalVehiclesSpawned = 0;
  private appVehiclesSpawned = 0;
  private timeToFirstPossibleMs: number | null = null;
  private timeToConfirmedMs: number | null = null;
  private vehiclesWarned = 0;
  private vehiclesUnwarned = 0;
  private falseAlarmIncidentIds = new Set<string>();
  private confirmedIncidentIds = new Set<string>();
  private recentTelemetry: TelemetryEvent[] = [];

  constructor(initialConfig?: Partial<SimConfig>, detector?: ObstacleDetector) {
    this.config = {
      trafficVolumeVph: 900,
      adoptionPct: 35,
      isNight: false,
      simDay: 0,
      seed: 42,
      ...initialConfig,
    };
    this.rng = createSeededRng(this.config.seed);
    this.detector = detector ?? new ObstacleDetector();
  }

  public updateConfig(partial: Partial<SimConfig>): void {
    const prevDay = this.config.simDay;
    this.config = { ...this.config, ...partial };
    if (this.config.simDay > prevDay) {
      for (const h of this.hazards) {
        h.persistedDays += this.config.simDay - prevDay;
      }
      this.detector.advanceSimulatedDay(this.config.simDay);
    }
  }

  public placeHazard(
    kind: HazardKind,
    direction: Direction,
    kmMarker: number
  ): SimHazard {
    const clampedKm = Math.max(0.5, Math.min(CORRIDOR_LENGTH_KM - 0.5, kmMarker));
    const pt = pointAlongHighway(direction, clampedKm);
    const hazard: SimHazard = {
      id: `haz-${++this.hazardSeq}`,
      kind,
      direction,
      kmMarker: Number(clampedKm.toFixed(2)),
      segmentId: pt.segment.id,
      lat: pt.lat,
      lng: pt.lng,
      placedAtMs: this.simTimeMs,
      persistedDays: kind === 'pothole' ? this.config.simDay : 0,
    };
    this.hazards.push(hazard);
    return hazard;
  }

  public removeHazard(hazardId: string): boolean {
    const before = this.hazards.length;
    this.hazards = this.hazards.filter((h) => h.id !== hazardId);
    return this.hazards.length < before;
  }

  public clearAllHazards(): void {
    this.hazards = [];
  }

  public getRecentTelemetry(): TelemetryEvent[] {
    return this.recentTelemetry;
  }

  /**
   * Advances simulation by `dtSec` seconds (typically 0.5s or 1.0s steps).
   */
  public step(dtSec = 1): SimSnapshot {
    const subSteps = Math.max(1, Math.round(dtSec / 0.5));
    const subDt = dtSec / subSteps;

    for (let s = 0; s < subSteps; s++) {
      this.stepSub(subDt);
    }

    return this.getSnapshot();
  }

  private stepSub(dtSec: number): void {
    this.simTimeMs += dtSec * 1000;
    this.recentTelemetry = [];

    // 1. Spawn vehicles on both NB and SB carriageways
    const perDirPerSec = this.config.trafficVolumeVph / 2 / 3600;
    this.spawnAccumNB += perDirPerSec * dtSec;
    this.spawnAccumSB += perDirPerSec * dtSec;

    while (this.spawnAccumNB >= 1) {
      this.spawnAccumNB -= 1;
      this.spawnVehicle('NB');
    }
    while (this.spawnAccumSB >= 1) {
      this.spawnAccumSB -= 1;
      this.spawnVehicle('SB');
    }

    const activeIncidents = this.detector.getIncidents(false);
    const sightRangeM = this.config.isNight ? 95 : 140;

    // 2. Move vehicles and simulate physical reactions to hazards
    const surviving: SimVehicle[] = [];
    for (const v of this.vehicles) {
      const prevSpeed = v.speedMps;

      // Check if an active detector warning exists ahead for app users
      const activeWarningAhead = v.hasApp
        ? activeIncidents.find((inc) => {
            if (inc.direction !== v.direction) return false;
            const d = distanceAheadMeters(v.direction, v.kmMarker, inc.kmMarker);
            return d > 40 && d <= 1500;
          })
        : undefined;

      if (activeWarningAhead && !v.warned) {
        v.warned = true;
        v.warnedAtKm = v.kmMarker;
      }
      const isConfirmedWarned =
        v.warned && activeWarningAhead?.confidence === 'Confirmed';

      // Check ground-truth hazard ahead (physics world only!)
      let nearestHazardAhead: { hazard: SimHazard; distM: number } | null = null;
      for (const h of this.hazards) {
        if (h.direction !== v.direction) continue;
        const distM = distanceAheadMeters(v.direction, v.kmMarker, h.kmMarker);
        if (distM >= -25 && distM <= 160) {
          if (!nearestHazardAhead || distM < nearestHazardAhead.distM) {
            nearestHazardAhead = { hazard: h, distM };
          }
        }
      }

      let desiredSpeed = v.targetSpeedMps;
      let yawRate = 0;

      const curSeg = getSegmentAtKm(v.direction, v.kmMarker);
      if (curSeg.curvature > 3) {
        // Gentle normal lateral motion on curved highway segments
        yawRate = (curSeg.curvature * 0.9) * (this.rng() > 0.5 ? 1 : -1);
      }

      if (nearestHazardAhead) {
        const { hazard, distM } = nearestHazardAhead;

        if (!v.passedHazardIds.includes(hazard.id) && distM <= 150) {
          v.passedHazardIds.push(hazard.id);
          if (v.warned) {
            this.vehiclesWarned += 1;
          } else {
            this.vehiclesUnwarned += 1;
          }
        }

        if (isConfirmedWarned) {
          // Confirmed strong warning: drivers slow down well ahead and edge past in open lane
          desiredSpeed = Math.max(11, Math.min(13.5, v.targetSpeedMps * 0.52));
          if (distM > 0 && distM < 120) {
            yawRate = 5.0; // smooth lane change, below swerve threshold
          }
        } else if (v.warned && distM <= sightRangeM && distM >= -10) {
          // Possible soft warning: driver is alert (no panic slam) but still executes a firm dodge around the physical hazard
          desiredSpeed = Math.max(10, v.targetSpeedMps * 0.48);
          yawRate = distM < 70 ? (this.rng() > 0.5 ? 13.5 : -13.5) : 5.0;
        } else if (distM <= sightRangeM && distM >= -10) {
          // Unwarned drivers see hazard late and brake hard / swerve
          v.hadHazardReaction = true;
          if (hazard.kind === 'stopped_truck') {
            desiredSpeed = Math.max(6, v.targetSpeedMps * 0.25);
            yawRate = distM < 75 ? (this.rng() > 0.5 ? 16.5 : -16.5) : 6;
          } else {
            // Pothole: sudden swerve or sharp tap of brakes
            desiredSpeed = Math.max(11, v.targetSpeedMps * 0.55);
            yawRate = distM < 60 ? (this.rng() > 0.5 ? 15.5 : -15.5) : 4;
          }
        }
      } else {
        // Rare isolated spontaneous braking/swerving noise (~0.25% chance per tick)
        // Only outside hazards so realistic false-alarm rate can be studied
        if (this.rng() < 0.0025) {
          desiredSpeed = Math.max(8, v.targetSpeedMps * 0.45);
          yawRate = (this.rng() > 0.5 ? 1 : -1) * (10 + this.rng() * 5);
        }
      }

      // Apply longitudinal dynamics
      const rawAccel = (desiredSpeed - v.speedMps) / Math.max(0.5, dtSec);
      const maxBrake = v.warned ? -2.2 : -6.8;
      const maxAccel = 1.8;
      const longitudinalAccel = Math.max(maxBrake, Math.min(maxAccel, rawAccel));

      v.speedMps = Math.max(4, prevSpeed + longitudinalAccel * dtSec);
      v.longitudinalAccel = Number(longitudinalAccel.toFixed(2));
      v.yawRate = Number(yawRate.toFixed(2));

      const distKm = (v.speedMps * dtSec) / 1000;
      v.kmMarker += v.direction === 'NB' ? distKm : -distKm;

      if (v.kmMarker < 0 || v.kmMarker >= CORRIDOR_LENGTH_KM) {
        continue; // exited corridor
      }

      const pt = pointAlongHighway(v.direction, v.kmMarker);
      v.lat = pt.lat;
      v.lng = pt.lng;
      v.heading = pt.heading;

      surviving.push(v);

      // CRITICAL: ONLY app users transmit telemetry to the detector!
      if (v.hasApp) {
        const telemetry: TelemetryEvent = {
          vehicleId: v.id,
          lat: v.lat,
          lng: v.lng,
          heading: v.heading,
          speed: Number(v.speedMps.toFixed(2)),
          longitudinalAccel: v.longitudinalAccel,
          yawRate: v.yawRate,
          timestamp: this.simTimeMs,
        };
        this.recentTelemetry.push(telemetry);
        const result = this.detector.ingestEvent(telemetry, this.config.simDay);
        if (result.incident) {
          this.evaluateIncidentTruth(result.incident);
        }
      }
    }

    this.vehicles = surviving;
  }

  private spawnVehicle(direction: Direction): void {
    this.vehicleSeq += 1;
    this.totalVehiclesSpawned += 1;
    const hasApp = this.rng() * 100 < this.config.adoptionPct;
    if (hasApp) this.appVehiclesSpawned += 1;

    const isTruck = this.rng() < 0.28;
    const nightFactor = this.config.isNight ? 0.92 : 1.0;
    const baseSpeed = isTruck ? 20.5 : 26.5;
    const speedMps = baseSpeed * nightFactor * (0.92 + this.rng() * 0.16);
    const startKm = direction === 'NB' ? 0.02 : CORRIDOR_LENGTH_KM - 0.02;
    const pt = pointAlongHighway(direction, startKm);

    this.vehicles.push({
      id: `veh-${this.vehicleSeq}`,
      hasApp,
      direction,
      kmMarker: startKm,
      speedMps,
      targetSpeedMps: speedMps,
      lat: pt.lat,
      lng: pt.lng,
      heading: pt.heading,
      longitudinalAccel: 0,
      yawRate: 0,
      isTruck,
      warned: false,
      warnedAtKm: null,
      passedHazardIds: [],
      hadHazardReaction: false,
    });
  }

  private evaluateIncidentTruth(inc: Incident): void {
    const matchingHazard = this.hazards.find(
      (h) =>
        h.direction === inc.direction &&
        haversineMeters(h.lat, h.lng, inc.lat, inc.lng) <= 350
    );

    if (matchingHazard) {
      const elapsed = Math.max(0, inc.firstSeenAt - matchingHazard.placedAtMs);
      if (this.timeToFirstPossibleMs === null) {
        this.timeToFirstPossibleMs = elapsed;
      }
      if (
        inc.confidence === 'Confirmed' &&
        inc.confirmedAt !== null &&
        this.timeToConfirmedMs === null
      ) {
        this.timeToConfirmedMs = Math.max(
          0,
          inc.confirmedAt - matchingHazard.placedAtMs
        );
      }
      if (inc.confidence === 'Confirmed') {
        this.confirmedIncidentIds.add(inc.id);
      }
    } else if (
      inc.confidence === 'Confirmed' &&
      !this.falseAlarmIncidentIds.has(inc.id)
    ) {
      this.falseAlarmIncidentIds.add(inc.id);
    }
  }

  public getMetrics(): SimMetrics {
    return {
      simTimeMs: this.simTimeMs,
      totalVehiclesSpawned: this.totalVehiclesSpawned,
      appVehiclesSpawned: this.appVehiclesSpawned,
      timeToFirstPossibleMs: this.timeToFirstPossibleMs,
      timeToConfirmedMs: this.timeToConfirmedMs,
      vehiclesWarned: this.vehiclesWarned,
      vehiclesUnwarned: this.vehiclesUnwarned,
      falseAlarms: this.falseAlarmIncidentIds.size,
      activeIncidentCount: this.detector.getIncidents(false).length,
    };
  }

  public getSnapshot(): SimSnapshot {
    return {
      config: { ...this.config },
      hazards: this.hazards.map((h) => ({ ...h })),
      vehicles: this.vehicles.map((v) => ({ ...v })),
      incidents: this.detector.getAllIncidents().map((i) => ({ ...i })),
      metrics: this.getMetrics(),
    };
  }
}

/**
 * Runs a real multi-trial batch simulation across adoption rates.
 * Zero hardcoded numbers: every metric comes directly from HighwaySimulator.
 */
export function runBatchEvaluation(config: BatchRunConfig): BatchSuiteResult {
  const points: BatchResultPoint[] = [];
  const failures: BatchFailureCase[] = [];
  let totalRuns = 0;

  for (let rIdx = 0; rIdx < config.adoptionRates.length; rIdx++) {
    const adoptionPct = config.adoptionRates[rIdx];
    let detectedCount = 0;
    let falseAlarmTrials = 0;
    const detectTimesSec: number[] = [];
    const warnedShares: number[] = [];

    for (let t = 0; t < config.trialsPerRate; t++) {
      totalRuns += 1;
      const seed = config.baseSeed + rIdx * 1000 + t * 17 + 1;
      const sim = new HighwaySimulator({
        trafficVolumeVph: config.trafficVolumeVph,
        adoptionPct,
        isNight: config.isNight,
        simDay: config.hazardKind === 'pothole' ? 2 : 0,
        seed,
      });

      // Pre-warm traffic onto the corridor for 180s before placing hazard
      for (let s = 0; s < 180; s++) {
        sim.step(1);
      }

      sim.placeHazard(config.hazardKind, 'NB', 3.8);

      for (let s = 0; s < config.durationSec; s++) {
        sim.step(1);
      }

      const metrics = sim.getMetrics();
      const confirmedTime = metrics.timeToConfirmedMs;

      if (confirmedTime !== null) {
        detectedCount += 1;
        const sec = Number((confirmedTime / 1000).toFixed(1));
        detectTimesSec.push(sec);
        if (sec > 60) {
          failures.push({
            adoptionPct,
            trialIndex: t + 1,
            seed,
            failureType: 'Slow detection (>60s)',
            timeToDetectMs: confirmedTime,
            falseAlarms: metrics.falseAlarms,
            vehiclesWarned: metrics.vehiclesWarned,
            vehiclesUnwarned: metrics.vehiclesUnwarned,
            detail: `Confirmed after ${sec}s (${metrics.vehiclesUnwarned} unwarned passed first)`,
          });
        }
      } else {
        failures.push({
          adoptionPct,
          trialIndex: t + 1,
          seed,
          failureType: 'Missed detection',
          timeToDetectMs: null,
          falseAlarms: metrics.falseAlarms,
          vehiclesWarned: metrics.vehiclesWarned,
          vehiclesUnwarned: metrics.vehiclesUnwarned,
          detail: `No 2-vehicle confirmation within ${config.durationSec}s at ${adoptionPct}% adoption`,
        });
      }

      if (metrics.falseAlarms > 0) {
        falseAlarmTrials += 1;
        failures.push({
          adoptionPct,
          trialIndex: t + 1,
          seed,
          failureType: 'False alarm',
          timeToDetectMs: confirmedTime,
          falseAlarms: metrics.falseAlarms,
          vehiclesWarned: metrics.vehiclesWarned,
          vehiclesUnwarned: metrics.vehiclesUnwarned,
          detail: `${metrics.falseAlarms} confirmed incident(s) outside hazard zone`,
        });
      }

      const totalPass = metrics.vehiclesWarned + metrics.vehiclesUnwarned;
      warnedShares.push(totalPass > 0 ? (metrics.vehiclesWarned / totalPass) * 100 : 0);
    }

    detectTimesSec.sort((a, b) => a - b);
    const avgDetect =
      detectTimesSec.length > 0
        ? Number(
            (
              detectTimesSec.reduce((sum, x) => sum + x, 0) /
              detectTimesSec.length
            ).toFixed(1)
          )
        : null;
    const p90Idx =
      detectTimesSec.length > 0
        ? Math.min(
            detectTimesSec.length - 1,
            Math.floor(detectTimesSec.length * 0.9)
          )
        : -1;

    points.push({
      adoptionPct,
      trials: config.trialsPerRate,
      detectionRatePct: Number(
        ((detectedCount / config.trialsPerRate) * 100).toFixed(1)
      ),
      avgTimeToDetectSec: avgDetect,
      p90TimeToDetectSec: p90Idx >= 0 ? detectTimesSec[p90Idx] : null,
      falseAlarmRatePct: Number(
        ((falseAlarmTrials / config.trialsPerRate) * 100).toFixed(1)
      ),
      avgWarnedSharePct: Number(
        (
          warnedShares.reduce((sum, x) => sum + x, 0) /
          Math.max(1, warnedShares.length)
        ).toFixed(1)
      ),
    });
  }

  return {
    points,
    failures,
    totalRuns,
    completedAt: Date.now(),
  };
}
