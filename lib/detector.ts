import {
  HIGHWAY_SEGMENTS,
  SEGMENT_LENGTH_M,
  matchPointToSegment,
} from './highway';
import {
  DetectionThresholds,
  Direction,
  FlaggedBehavior,
  FlaggedEvent,
  HighwaySegment,
  Incident,
  SegmentBaseline,
  TelemetryEvent,
} from './types';

export const DEFAULT_THRESHOLDS: DetectionThresholds = {
  hardBrakeAccelThreshold: -3.5, // m/s^2
  swerveYawRateThreshold: 12, // deg/s excess over road curvature
  minSpeedForAnomalyMps: 4.0, // ~14.4 km/h
  confirmationWindowMs: 120_000, // 2 minutes
  clearPassCount: 5, // 5 clean vehicles passing straight through
  baselineEwmaAlpha: 0.03,
  baselineElevationMultiplier: 2.2,
  minBaselineSamplesForSuppression: 15,
  roadDamageMinDays: 2,
  normalBaselineSuppressionFloor: 0.25,
};

export function computeExpectedYawRate(
  segment: Pick<HighwaySegment, 'signedCurvatureDeg'>,
  speedMps: number
): number {
  return (segment.signedCurvatureDeg / SEGMENT_LENGTH_M) * speedMps;
}

export function flagTelemetryEvent(
  event: TelemetryEvent,
  thresholds: DetectionThresholds = DEFAULT_THRESHOLDS,
  segment?: Pick<HighwaySegment, 'signedCurvatureDeg'>
): FlaggedBehavior {
  const movingFastEnough = event.speed >= thresholds.minSpeedForAnomalyMps;
  const hardBraking =
    movingFastEnough &&
    event.longitudinalAccel <= thresholds.hardBrakeAccelThreshold;
  const expectedYawRate = segment
    ? computeExpectedYawRate(segment, event.speed)
    : 0;
  const residualYawRate = event.yawRate - expectedYawRate;
  const swerving =
    movingFastEnough &&
    Math.abs(residualYawRate) >= thresholds.swerveYawRateThreshold;
  return {
    hardBraking,
    swerving,
    isAbnormal: hardBraking || swerving,
    expectedYawRate: Number(expectedYawRate.toFixed(2)),
    residualYawRate: Number(residualYawRate.toFixed(2)),
  };
}

interface VehicleSegmentPass {
  vehicleId: string;
  firstTimestamp: number;
  lastTimestamp: number;
  hadAbnormal: boolean;
}

interface SegmentRecentWindow {
  passes: Array<{ timestamp: number; isAbnormal: boolean }>;
}

const PASS_DEDUP_WINDOW_MS = 20_000;
const RECENT_RATE_WINDOW_MS = 180_000;

export class ObstacleDetector {
  public readonly thresholds: DetectionThresholds;
  private baselines: Map<string, SegmentBaseline> = new Map();
  private incidents: Map<string, Incident> = new Map();
  private activePasses: Map<string, Map<string, VehicleSegmentPass>> = new Map();
  private recentWindows: Map<string, SegmentRecentWindow> = new Map();
  private incidentSeq = 0;
  private warmupMode = false;

  constructor(
    thresholds: Partial<DetectionThresholds> = {},
    initialBaselines?: SegmentBaseline[],
    initialIncidents?: Incident[]
  ) {
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...thresholds };

    for (const seg of HIGHWAY_SEGMENTS) {
      // Slightly higher natural prior baseline on sharper curves
      const curvePrior = seg.curvature > 3 ? 0.04 : 0.01;
      this.baselines.set(seg.id, {
        segmentId: seg.id,
        direction: seg.direction,
        normalAbnormalRate: curvePrior,
        sampleCount: 0,
        abnormalCount: 0,
        elevatedDayIndices: [],
      });
    }

    if (initialBaselines) {
      for (const b of initialBaselines) {
        this.baselines.set(b.segmentId, {
          ...b,
          elevatedDayIndices: [...b.elevatedDayIndices],
        });
      }
    }

    if (initialIncidents) {
      for (const inc of initialIncidents) {
        this.incidents.set(inc.id, {
          ...inc,
          abnormalVehicleIds: [...inc.abnormalVehicleIds],
          abnormalEvents: [...inc.abnormalEvents],
          clearPassVehicleIds: [...inc.clearPassVehicleIds],
        });
      }
    }
  }

  public beginWarmup(): void {
    this.warmupMode = true;
  }

  public endWarmup(): void {
    this.warmupMode = false;
    this.activePasses.clear();
    this.recentWindows.clear();
    this.incidents.clear();
    this.incidentSeq = 0;
  }

  public isWarmupMode(): boolean {
    return this.warmupMode;
  }

  public getBaseline(segmentId: string): SegmentBaseline | undefined {
    return this.baselines.get(segmentId);
  }

  public getAllBaselines(): SegmentBaseline[] {
    return Array.from(this.baselines.values());
  }

  public getIncidents(includeCleared = false): Incident[] {
    const list = Array.from(this.incidents.values());
    if (includeCleared) return list;
    return list.filter(
      (i) => i.status !== 'Cleared' && i.status !== 'Resolved'
    );
  }

  public getAllIncidents(): Incident[] {
    return Array.from(this.incidents.values());
  }

  /**
   * Seeds an external incident (e.g. a driver pressing "I've broken down").
   */
  public addManualBreakdown(params: {
    id?: string;
    vehicleId: string;
    lat: number;
    lng: number;
    heading?: number;
    timestamp: number;
    note?: string;
  }): Incident | null {
    const seg = matchPointToSegment(params.lat, params.lng, params.heading, 1000);
    if (!seg) return null;

    const existing = this.findOpenIncidentForSegment(seg.id);
    if (existing) {
      existing.confidence = 'Confirmed';
      existing.classification = 'Breakdown';
      existing.confirmedAt = existing.confirmedAt ?? params.timestamp;
      if (params.note) existing.note = params.note;
      return existing;
    }

    const id = params.id ?? `inc-brk-${++this.incidentSeq}`;
    const baseline = this.baselines.get(seg.id);
    const incident: Incident = {
      id,
      segmentId: seg.id,
      direction: seg.direction,
      kmMarker: seg.midKm,
      lat: params.lat,
      lng: params.lng,
      confidence: 'Confirmed',
      classification: 'Breakdown',
      status: 'Active',
      abnormalVehicleIds: [params.vehicleId],
      abnormalEvents: [],
      clearPassVehicleIds: [],
      firstSeenAt: params.timestamp,
      confirmedAt: params.timestamp,
      lastAbnormalAt: params.timestamp,
      clearedAt: null,
      segmentBaselineRate: baseline?.normalAbnormalRate ?? 0.01,
      observedAbnormalRate: 1,
      note: params.note ?? 'Driver-reported roadside breakdown',
    };
    this.incidents.set(id, incident);
    return incident;
  }

  public updateIncidentStatus(
    incidentId: string,
    status: Incident['status'],
    timestamp = Date.now()
  ): Incident | null {
    const inc = this.incidents.get(incidentId);
    if (!inc) return null;
    inc.status = status;
    if (status === 'Cleared' || status === 'Resolved') {
      inc.clearedAt = timestamp;
    }
    return inc;
  }

  /**
   * Processes one telemetry event from an app-equipped vehicle.
   * Note: The detector ONLY sees telemetry events, never ground-truth obstacles.
   */
  public ingestEvent(
    event: TelemetryEvent,
    simDay = 0
  ): {
    flagged: FlaggedEvent | null;
    incident: Incident | null;
    clearedIncident: Incident | null;
  } {
    const seg = matchPointToSegment(event.lat, event.lng, event.heading, 400);
    if (!seg) {
      return { flagged: null, incident: null, clearedIncident: null };
    }

    const behavior = flagTelemetryEvent(event, this.thresholds, seg);
    const flagged: FlaggedEvent = {
      ...event,
      ...behavior,
      segmentId: seg.id,
      direction: seg.direction,
      kmMarker: seg.midKm,
    };

    const baseline = this.baselines.get(seg.id)!;
    const { isNewPass, newlyAbnormalPass } = this.recordPassAndUpdateBaseline(
      seg.id,
      event.vehicleId,
      event.timestamp,
      behavior.isAbnormal,
      baseline
    );

    const recentRate = this.updateRecentWindow(
      seg.id,
      event.timestamp,
      isNewPass,
      behavior.isAbnormal
    );

    // During hazard-free warm-up, only learn segment baselines (never emit incidents)
    if (this.warmupMode) {
      return { flagged, incident: null, clearedIncident: null };
    }

    // Check if an existing open incident on this segment should be updated or cleared
    const openIncident = this.findOpenIncidentForSegment(seg.id);
    let clearedIncident: Incident | null = null;

    if (behavior.isAbnormal) {
      // Count each vehicle once per segment pass, not once per telemetry sample
      if (!newlyAbnormalPass) {
        return { flagged, incident: openIncident ?? null, clearedIncident: null };
      }

      // Check if learned segment baseline suppresses isolated events on chronically curvy/rough segments
      const isChronicallyHighBaseline =
        baseline.sampleCount >= this.thresholds.minBaselineSamplesForSuppression &&
        baseline.normalAbnormalRate >=
          this.thresholds.normalBaselineSuppressionFloor;

      const exceedsLearnedNormal =
        !isChronicallyHighBaseline ||
        recentRate >=
          baseline.normalAbnormalRate *
            this.thresholds.baselineElevationMultiplier;

      if (!exceedsLearnedNormal && !openIncident) {
        // Normal behavior for this known curvy/rough segment; do not raise false alarm
        return { flagged, incident: null, clearedIncident: null };
      }

      if (!baseline.elevatedDayIndices.includes(simDay)) {
        baseline.elevatedDayIndices.push(simDay);
      }

      const incident = this.upsertIncidentFromAbnormalEvent(
        flagged,
        baseline,
        recentRate
      );
      return { flagged, incident, clearedIncident: null };
    }

    // Normal non-abnormal event: check if this vehicle just exited the incident segment cleanly
    // (observed in the next downstream segment after passing through openIncident.segmentId cleanly)
    const incidentToCheck = openIncident ?? this.findUpstreamOpenIncident(seg);
    if (
      incidentToCheck &&
      incidentToCheck.segmentId !== seg.id &&
      !behavior.isAbnormal
    ) {
      const upstreamMap = this.activePasses.get(incidentToCheck.segmentId);
      const upstreamPass = upstreamMap?.get(event.vehicleId);
      const alreadyAbnormal = incidentToCheck.abnormalVehicleIds.includes(
        event.vehicleId
      );
      const alreadyCountedClear = incidentToCheck.clearPassVehicleIds.includes(
        event.vehicleId
      );
      const isCruisingStraight =
        event.speed >= 15 &&
        event.longitudinalAccel > -1.5 &&
        Math.abs(behavior.residualYawRate) < 3.5;

      if (
        upstreamPass &&
        !upstreamPass.hadAbnormal &&
        !alreadyAbnormal &&
        !alreadyCountedClear &&
        isCruisingStraight &&
        upstreamPass.lastTimestamp > incidentToCheck.lastAbnormalAt
      ) {
        incidentToCheck.clearPassVehicleIds.push(event.vehicleId);
        if (
          incidentToCheck.clearPassVehicleIds.length >=
          this.thresholds.clearPassCount
        ) {
          incidentToCheck.status = 'Cleared';
          incidentToCheck.clearedAt = event.timestamp;
          clearedIncident = incidentToCheck;
        }
      }
    }

    return {
      flagged,
      incident: openIncident ?? null,
      clearedIncident,
    };
  }

  private findUpstreamOpenIncident(
    currentSeg: { direction: Direction; index: number }
  ): Incident | undefined {
    const prevIndex =
      currentSeg.direction === 'NB'
        ? currentSeg.index - 1
        : currentSeg.index + 1;
    if (prevIndex < 0) return undefined;
    const prevId = `seg-${currentSeg.direction}-${String(prevIndex).padStart(2, '0')}`;
    return this.findOpenIncidentForSegment(prevId);
  }

  /**
   * Advances simulated day persistence check for open incidents.
   * Notice: advancing time / days with NO traffic NEVER clears an incident.
   */
  public advanceSimulatedDay(simDay: number): void {
    for (const inc of Array.from(this.incidents.values())) {
      if (inc.status === 'Cleared' || inc.status === 'Resolved') continue;
      const baseline = this.baselines.get(inc.segmentId);
      if (baseline && !baseline.elevatedDayIndices.includes(simDay)) {
        // Still active on a new day
        const daysElapsed = Math.floor(
          (Date.now() - inc.firstSeenAt) / 86_400_000
        );
        if (
          baseline.elevatedDayIndices.length + daysElapsed >=
          this.thresholds.roadDamageMinDays
        ) {
          inc.classification = 'Road damage';
        }
      }
    }
  }

  private recordPassAndUpdateBaseline(
    segmentId: string,
    vehicleId: string,
    timestamp: number,
    isAbnormal: boolean,
    baseline: SegmentBaseline
  ): { isNewPass: boolean; newlyAbnormalPass: boolean } {
    let segMap = this.activePasses.get(segmentId);
    if (!segMap) {
      segMap = new Map();
      this.activePasses.set(segmentId, segMap);
    }

    const prev = segMap.get(vehicleId);
    if (!prev || timestamp - prev.lastTimestamp > PASS_DEDUP_WINDOW_MS) {
      segMap.set(vehicleId, {
        vehicleId,
        firstTimestamp: timestamp,
        lastTimestamp: timestamp,
        hadAbnormal: isAbnormal,
      });

      baseline.sampleCount += 1;
      if (isAbnormal) baseline.abnormalCount += 1;
      const alpha = Math.max(
        this.thresholds.baselineEwmaAlpha,
        1 / Math.max(1, baseline.sampleCount)
      );
      baseline.normalAbnormalRate =
        (1 - alpha) * baseline.normalAbnormalRate + alpha * (isAbnormal ? 1 : 0);

      return { isNewPass: true, newlyAbnormalPass: isAbnormal };
    }

    prev.lastTimestamp = timestamp;
    if (isAbnormal && !prev.hadAbnormal) {
      prev.hadAbnormal = true;
      baseline.abnormalCount += 1;
      const alpha = Math.max(
        this.thresholds.baselineEwmaAlpha,
        1 / Math.max(1, baseline.sampleCount)
      );
      baseline.normalAbnormalRate =
        (1 - alpha) * baseline.normalAbnormalRate + alpha * 1;
      return { isNewPass: false, newlyAbnormalPass: true };
    }
    return { isNewPass: false, newlyAbnormalPass: false };
  }

  private updateRecentWindow(
    segmentId: string,
    timestamp: number,
    isNewPass: boolean,
    isAbnormal: boolean
  ): number {
    let win = this.recentWindows.get(segmentId);
    if (!win) {
      win = { passes: [] };
      this.recentWindows.set(segmentId, win);
    }

    if (isNewPass) {
      win.passes.push({ timestamp, isAbnormal });
    } else if (isAbnormal && win.passes.length > 0) {
      win.passes[win.passes.length - 1].isAbnormal = true;
    }

    const cutoff = timestamp - RECENT_RATE_WINDOW_MS;
    win.passes = win.passes.filter((p) => p.timestamp >= cutoff);

    if (win.passes.length === 0) return isAbnormal ? 1 : 0;
    const abnormalPasses = win.passes.filter((p) => p.isAbnormal).length;
    return abnormalPasses / win.passes.length;
  }

  private findOpenIncidentForSegment(segmentId: string): Incident | undefined {
    for (const inc of Array.from(this.incidents.values())) {
      if (
        inc.segmentId === segmentId &&
        (inc.status === 'Active' || inc.status === 'Dispatched')
      ) {
        return inc;
      }
    }
    return undefined;
  }

  private upsertIncidentFromAbnormalEvent(
    flagged: FlaggedEvent,
    baseline: SegmentBaseline,
    observedRate: number
  ): Incident {
    const existing = this.findOpenIncidentForSegment(flagged.segmentId);

    const isPersistentRoadDamage =
      baseline.elevatedDayIndices.length >= this.thresholds.roadDamageMinDays;

    if (existing) {
      // Check if previous single-vehicle "Possible" event expired outside confirmationWindowMs
      if (
        existing.confidence === 'Possible' &&
        flagged.timestamp - existing.lastAbnormalAt >
          this.thresholds.confirmationWindowMs
      ) {
        existing.abnormalVehicleIds = [flagged.vehicleId];
        existing.abnormalEvents = [flagged];
        existing.clearPassVehicleIds = [];
        existing.firstSeenAt = flagged.timestamp;
        existing.lastAbnormalAt = flagged.timestamp;
        existing.observedAbnormalRate = observedRate;
        return existing;
      }

      if (!existing.abnormalVehicleIds.includes(flagged.vehicleId)) {
        existing.abnormalVehicleIds.push(flagged.vehicleId);
      }
      // Keep last 25 evidence events for compact storage
      existing.abnormalEvents.push(flagged);
      if (existing.abnormalEvents.length > 25) {
        existing.abnormalEvents.shift();
      }
      // Reset clear-pass streak whenever new abnormal behavior occurs
      existing.clearPassVehicleIds = [];
      existing.lastAbnormalAt = flagged.timestamp;
      existing.observedAbnormalRate = Math.max(
        existing.observedAbnormalRate,
        observedRate
      );

      if (existing.abnormalVehicleIds.length >= 2) {
        existing.confidence = 'Confirmed';
        existing.confirmedAt = existing.confirmedAt ?? flagged.timestamp;
      }

      if (isPersistentRoadDamage && existing.classification !== 'Breakdown') {
        existing.classification = 'Road damage';
      }

      return existing;
    }

    const id = `inc-${++this.incidentSeq}`;
    const incident: Incident = {
      id,
      segmentId: flagged.segmentId,
      direction: flagged.direction,
      kmMarker: flagged.kmMarker,
      lat: flagged.lat,
      lng: flagged.lng,
      confidence: 'Possible',
      classification: isPersistentRoadDamage ? 'Road damage' : 'New obstacle',
      status: 'Active',
      abnormalVehicleIds: [flagged.vehicleId],
      abnormalEvents: [flagged],
      clearPassVehicleIds: [],
      firstSeenAt: flagged.timestamp,
      confirmedAt: null,
      lastAbnormalAt: flagged.timestamp,
      clearedAt: null,
      segmentBaselineRate: baseline.normalAbnormalRate,
      observedAbnormalRate: observedRate,
    };

    this.incidents.set(id, incident);
    return incident;
  }
}
