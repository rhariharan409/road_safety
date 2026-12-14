export type Direction = 'NB' | 'SB';

export interface TelemetryEvent {
  vehicleId: string;
  lat: number;
  lng: number;
  heading: number; // degrees, 0 = North, 90 = East
  speed: number; // m/s
  longitudinalAccel: number; // m/s^2 (negative = braking)
  yawRate: number; // deg/s (signed or unsigned; magnitude checked)
  timestamp: number; // epoch ms or simulation clock ms
}

export interface DetectionThresholds {
  hardBrakeAccelThreshold: number; // e.g. -3.5 m/s^2
  swerveYawRateThreshold: number; // e.g. 12 deg/s
  minSpeedForAnomalyMps: number; // e.g. 5 m/s (~18 km/h)
  confirmationWindowMs: number; // e.g. 120_000 ms
  clearPassCount: number; // e.g. 5 consecutive normal vehicles passing through
  baselineEwmaAlpha: number; // e.g. 0.02
  baselineElevationMultiplier: number; // e.g. 2.5x normal segment rate
  minBaselineSamplesForSuppression: number; // e.g. 15 passes before baseline suppresses noise
  roadDamageMinDays: number; // e.g. 2 simulated days of persistence
  normalBaselineSuppressionFloor: number; // e.g. 0.25 abnormal rate considered chronically rough/curvy
}

export interface FlaggedBehavior {
  hardBraking: boolean;
  swerving: boolean;
  isAbnormal: boolean;
  expectedYawRate: number;
  residualYawRate: number;
}

export interface FlaggedEvent extends TelemetryEvent, FlaggedBehavior {
  segmentId: string;
  direction: Direction;
  kmMarker: number;
}

export interface HighwaySegment {
  id: string;
  index: number; // 0 .. N-1 (each 100m along corridor)
  direction: Direction;
  startKm: number;
  endKm: number;
  midKm: number;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  midLat: number;
  midLng: number;
  headingDeg: number;
  curvature: number; // abs deg heading delta across 100m segment
  signedCurvatureDeg: number; // signed deg heading delta along travel direction (+ = right/CW, - = left/CCW)
}

export interface SegmentBaseline {
  segmentId: string;
  direction: Direction;
  normalAbnormalRate: number; // learned EWMA rate [0..1] of passes that brake/swerve normally
  sampleCount: number;
  abnormalCount: number;
  elevatedDayIndices: number[]; // simulated day indices where elevated behavior occurred
}

export type IncidentConfidence = 'Possible' | 'Confirmed';
export type IncidentClassification = 'New obstacle' | 'Road damage' | 'Breakdown';
export type IncidentStatus = 'Active' | 'Dispatched' | 'Resolved' | 'Cleared';

export interface Incident {
  id: string;
  segmentId: string;
  direction: Direction;
  kmMarker: number;
  lat: number;
  lng: number;
  confidence: IncidentConfidence;
  classification: IncidentClassification;
  status: IncidentStatus;
  abnormalVehicleIds: string[];
  abnormalEvents: FlaggedEvent[];
  clearPassVehicleIds: string[];
  firstSeenAt: number;
  confirmedAt: number | null;
  lastAbnormalAt: number;
  clearedAt: number | null;
  segmentBaselineRate: number;
  observedAbnormalRate: number;
  note?: string;
  isDemoData?: boolean;
}

export interface ParkingBay {
  id: string;
  name: string;
  direction: Direction;
  kmMarker: number;
  lat: number;
  lng: number;
  capacityTrucks: number;
  hasLighting: boolean;
  isDemoData: true;
}

export interface NearestBaySuggestion {
  bay: ParkingBay;
  distanceMeters: number;
  etaMinutes: number;
}

export interface RoadsideStopRecord {
  id: string;
  vehicleId: string;
  lat: number;
  lng: number;
  segmentId: string;
  direction: Direction;
  kmMarker: number;
  startedAt: number;
  durationSec: number;
  isNight: boolean;
  vehicleType: 'truck' | 'car';
  reason: 'breakdown' | 'rest' | 'unknown';
  isDemoData?: boolean;
}

export interface StopHotspot {
  segmentId: string;
  direction: Direction;
  kmMarker: number;
  lat: number;
  lng: number;
  totalStops: number;
  nightStops: number;
  dayStops: number;
  weightedScore: number;
  nearestBayName: string | null;
  nearestBayDistanceM: number;
  needsNewLayby: boolean;
}

export interface LaybyRecommendation {
  rank: number;
  segmentId: string;
  direction: Direction;
  kmMarker: number;
  lat: number;
  lng: number;
  weightedScore: number;
  nightStops: number;
  totalStops: number;
  nearestBayDistanceM: number;
  urgency: 'High' | 'Medium';
  reason: string;
}

export type HazardKind = 'stopped_truck' | 'pothole';

export interface SimHazard {
  id: string;
  kind: HazardKind;
  direction: Direction;
  kmMarker: number;
  segmentId: string;
  lat: number;
  lng: number;
  placedAtMs: number;
  persistedDays: number;
}

export interface SimVehicle {
  id: string;
  hasApp: boolean;
  direction: Direction;
  kmMarker: number;
  speedMps: number;
  targetSpeedMps: number;
  lat: number;
  lng: number;
  heading: number;
  longitudinalAccel: number;
  yawRate: number;
  isTruck: boolean;
  warned: boolean;
  warnedAtKm: number | null;
  passedHazardIds: string[];
  hadHazardReaction: boolean;
}

export interface SimConfig {
  trafficVolumeVph: number; // vehicles per hour total across both directions (e.g. 200 - 2400)
  adoptionPct: number; // 5 - 100
  isNight: boolean;
  simDay: number; // simulated day index (0, 1, 2...)
  seed: number;
}

export interface SimMetrics {
  simTimeMs: number;
  totalVehiclesSpawned: number;
  appVehiclesSpawned: number;
  timeToFirstPossibleMs: number | null;
  timeToConfirmedMs: number | null;
  vehiclesWarned: number;
  vehiclesUnwarned: number;
  falseAlarms: number;
  activeIncidentCount: number;
}

export interface SimSnapshot {
  config: SimConfig;
  hazards: SimHazard[];
  vehicles: SimVehicle[];
  incidents: Incident[];
  metrics: SimMetrics;
}

export interface BatchRunConfig {
  adoptionRates: number[];
  trialsPerRate: number;
  trafficVolumeVph: number;
  isNight: boolean;
  durationSec: number;
  hazardKind: HazardKind;
  baseSeed: number;
}

export interface BatchFailureCase {
  adoptionPct: number;
  trialIndex: number;
  seed: number;
  failureType: 'Missed detection' | 'Slow detection (>60s)' | 'False alarm';
  timeToDetectMs: number | null;
  falseAlarms: number;
  vehiclesWarned: number;
  vehiclesUnwarned: number;
  detail: string;
}

export interface BatchResultPoint {
  adoptionPct: number;
  trials: number;
  detectionRatePct: number;
  avgTimeToDetectSec: number | null;
  p90TimeToDetectSec: number | null;
  falseAlarmRatePct: number;
  totalFalseAlarms: number;
  avgWarnedSharePct: number;
}

export interface BatchSuiteResult {
  points: BatchResultPoint[];
  failures: BatchFailureCase[];
  totalRuns: number;
  completedAt: number;
}
