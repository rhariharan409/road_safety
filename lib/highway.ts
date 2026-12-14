import {
  Direction,
  HighwaySegment,
  ParkingBay,
  RoadsideStopRecord,
} from './types';

export const CORRIDOR_NAME = 'NH-48 Khalapur–Lonavala Corridor (Demo Data)';
export const SEGMENT_LENGTH_M = 100;
export const CORRIDOR_SEGMENTS_COUNT = 80; // 8.0 km per direction
export const CORRIDOR_LENGTH_KM = (CORRIDOR_SEGMENTS_COUNT * SEGMENT_LENGTH_M) / 1000;

/**
 * Control waypoints defining a realistic curved 8+ km highway corridor
 * near Khalapur / Pune-Mumbai Expressway (used strictly for demo geometry).
 */
const CONTROL_WAYPOINTS: Array<[number, number]> = [
  [18.7980, 73.2865],
  [18.8055, 73.2830],
  [18.8135, 73.2810],
  [18.8210, 73.2835], // gentle S-bend
  [18.8285, 73.2805],
  [18.8365, 73.2755],
  [18.8445, 73.2725],
  [18.8520, 73.2740], // second gentle curve
  [18.8605, 73.2705],
  [18.8690, 73.2665],
];

const EARTH_RADIUS_M = 6_371_000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export function bearingDeg(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function angularDiffDeg(a: number, b: number): number {
  return Math.abs(signedHeadingDeltaDeg(a, b));
}

export function signedHeadingDeltaDeg(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function offsetLatLngLateral(
  lat: number,
  lng: number,
  headingDeg: number,
  rightOffsetMeters: number
): [number, number] {
  const perpRad = toRad((headingDeg + 90) % 360);
  const dNorth = Math.cos(perpRad) * rightOffsetMeters;
  const dEast = Math.sin(perpRad) * rightOffsetMeters;
  const newLat = lat + toDeg(dNorth / EARTH_RADIUS_M);
  const newLng = lng + toDeg(dEast / (EARTH_RADIUS_M * Math.cos(toRad(lat))));
  return [newLat, newLng];
}

interface CenterlinePoint {
  lat: number;
  lng: number;
  distM: number;
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function buildResampledCenterline(): CenterlinePoint[] {
  // First densify control waypoints via Catmull-Rom spline for smooth highway curves
  const denseCoords: Array<[number, number]> = [];
  const subPerSpan = 16;
  for (let i = 0; i < CONTROL_WAYPOINTS.length - 1; i++) {
    const p0 = CONTROL_WAYPOINTS[Math.max(0, i - 1)];
    const p1 = CONTROL_WAYPOINTS[i];
    const p2 = CONTROL_WAYPOINTS[i + 1];
    const p3 = CONTROL_WAYPOINTS[Math.min(CONTROL_WAYPOINTS.length - 1, i + 2)];
    for (let s = 0; s < subPerSpan; s++) {
      const t = s / subPerSpan;
      denseCoords.push([
        catmullRom(p0[0], p1[0], p2[0], p3[0], t),
        catmullRom(p0[1], p1[1], p2[1], p3[1], t),
      ]);
    }
  }
  denseCoords.push(CONTROL_WAYPOINTS[CONTROL_WAYPOINTS.length - 1]);

  const raw: CenterlinePoint[] = [];
  let accum = 0;
  for (let i = 0; i < denseCoords.length; i++) {
    const [lat, lng] = denseCoords[i];
    if (i > 0) {
      accum += haversineMeters(
        denseCoords[i - 1][0],
        denseCoords[i - 1][1],
        lat,
        lng
      );
    }
    raw.push({ lat, lng, distM: accum });
  }

  const points: CenterlinePoint[] = [];
  const totalNeededM = CORRIDOR_SEGMENTS_COUNT * SEGMENT_LENGTH_M;

  for (let i = 0; i <= CORRIDOR_SEGMENTS_COUNT; i++) {
    const targetM = (i * totalNeededM) / CORRIDOR_SEGMENTS_COUNT;
    let segIdx = 0;
    while (segIdx < raw.length - 2 && raw[segIdx + 1].distM < targetM) {
      segIdx++;
    }
    const p0 = raw[segIdx];
    const p1 = raw[segIdx + 1];
    const span = Math.max(1e-6, p1.distM - p0.distM);
    const t = Math.min(1, Math.max(0, (targetM - p0.distM) / span));
    points.push({
      lat: p0.lat + (p1.lat - p0.lat) * t,
      lng: p0.lng + (p1.lng - p0.lng) * t,
      distM: targetM,
    });
  }

  return points;
}

const CENTERLINE = buildResampledCenterline();

export function makeSegmentId(direction: Direction, index: number): string {
  return `seg-${direction}-${String(index).padStart(2, '0')}`;
}

function buildSegments(): HighwaySegment[] {
  const segments: HighwaySegment[] = [];
  const baseHeadings: number[] = [];

  for (let i = 0; i < CORRIDOR_SEGMENTS_COUNT; i++) {
    const a = CENTERLINE[i];
    const b = CENTERLINE[i + 1];
    baseHeadings.push(bearingDeg(a.lat, a.lng, b.lat, b.lng));
  }

  for (let i = 0; i < CORRIDOR_SEGMENTS_COUNT; i++) {
    const a = CENTERLINE[i];
    const b = CENTERLINE[i + 1];
    const h = baseHeadings[i];
    const prevNbH = i > 0 ? baseHeadings[i - 1] : h;
    const nbSignedCurv = signedHeadingDeltaDeg(prevNbH, h);
    const startKm = Number(((i * SEGMENT_LENGTH_M) / 1000).toFixed(2));
    const endKm = Number((((i + 1) * SEGMENT_LENGTH_M) / 1000).toFixed(2));
    const midKm = Number((((i + 0.5) * SEGMENT_LENGTH_M) / 1000).toFixed(2));

    // Northbound carriageway (travels index 0 -> 79, offset 7m left of centerline)
    const [nbStartLat, nbStartLng] = offsetLatLngLateral(a.lat, a.lng, h, -7);
    const [nbEndLat, nbEndLng] = offsetLatLngLateral(b.lat, b.lng, h, -7);
    segments.push({
      id: makeSegmentId('NB', i),
      index: i,
      direction: 'NB',
      startKm,
      endKm,
      midKm,
      startLat: nbStartLat,
      startLng: nbStartLng,
      endLat: nbEndLat,
      endLng: nbEndLng,
      midLat: (nbStartLat + nbEndLat) / 2,
      midLng: (nbStartLng + nbEndLng) / 2,
      headingDeg: h,
      curvature: Math.abs(nbSignedCurv),
      signedCurvatureDeg: nbSignedCurv,
    });

    // Southbound carriageway (travels index 79 -> 0, offset 7m right of NB centerline)
    const sbHeading = (h + 180) % 360;
    const prevSbHeading =
      i < CORRIDOR_SEGMENTS_COUNT - 1
        ? (baseHeadings[i + 1] + 180) % 360
        : sbHeading;
    const sbSignedCurv = signedHeadingDeltaDeg(prevSbHeading, sbHeading);
    const [sbStartLat, sbStartLng] = offsetLatLngLateral(b.lat, b.lng, h, 7);
    const [sbEndLat, sbEndLng] = offsetLatLngLateral(a.lat, a.lng, h, 7);
    segments.push({
      id: makeSegmentId('SB', i),
      index: i,
      direction: 'SB',
      startKm,
      endKm,
      midKm,
      startLat: sbStartLat,
      startLng: sbStartLng,
      endLat: sbEndLat,
      endLng: sbEndLng,
      midLat: (sbStartLat + sbEndLat) / 2,
      midLng: (sbStartLng + sbEndLng) / 2,
      headingDeg: sbHeading,
      curvature: Math.abs(sbSignedCurv),
      signedCurvatureDeg: sbSignedCurv,
    });
  }

  return segments;
}

export const HIGHWAY_SEGMENTS: HighwaySegment[] = buildSegments();

const SEGMENT_MAP = new Map<string, HighwaySegment>(
  HIGHWAY_SEGMENTS.map((s) => [s.id, s])
);

export function getSegmentById(segmentId: string): HighwaySegment | undefined {
  return SEGMENT_MAP.get(segmentId);
}

export function getSegmentsByDirection(direction: Direction): HighwaySegment[] {
  return HIGHWAY_SEGMENTS.filter((s) => s.direction === direction);
}

export function kmToSegmentIndex(kmMarker: number): number {
  const clamped = Math.max(0, Math.min(CORRIDOR_LENGTH_KM - 0.001, kmMarker));
  return Math.floor((clamped * 1000) / SEGMENT_LENGTH_M);
}

export function getSegmentAtKm(
  direction: Direction,
  kmMarker: number
): HighwaySegment {
  const index = kmToSegmentIndex(kmMarker);
  return SEGMENT_MAP.get(makeSegmentId(direction, index))!;
}

/**
 * Computes exact lat/lng/heading for a position along a directional carriageway.
 */
export function pointAlongHighway(
  direction: Direction,
  kmMarker: number
): { lat: number; lng: number; heading: number; segment: HighwaySegment } {
  const clampedKm = Math.max(0, Math.min(CORRIDOR_LENGTH_KM - 0.0001, kmMarker));
  const seg = getSegmentAtKm(direction, clampedKm);
  const localT = (clampedKm - seg.startKm) / (SEGMENT_LENGTH_M / 1000);
  // For NB, startLat -> endLat goes from startKm -> endKm.
  // For SB, startLat is at endKm and endLat is at startKm, so invert t relative to startKm.
  const t =
    direction === 'NB'
      ? Math.max(0, Math.min(1, localT))
      : Math.max(0, Math.min(1, 1 - localT));
  return {
    lat: seg.startLat + (seg.endLat - seg.startLat) * t,
    lng: seg.startLng + (seg.endLng - seg.startLng) * t,
    heading: seg.headingDeg,
    segment: seg,
  };
}

/**
 * Snaps a GPS + heading point to the nearest 100 m directional highway segment.
 * Returns null if the point is more than `maxDistanceMeters` off the corridor.
 */
export function matchPointToSegment(
  lat: number,
  lng: number,
  heading?: number,
  maxDistanceMeters = 500
): HighwaySegment | null {
  let best: HighwaySegment | null = null;
  let bestScore = Infinity;

  for (const seg of HIGHWAY_SEGMENTS) {
    const dist = haversineMeters(lat, lng, seg.midLat, seg.midLng);
    if (dist > maxDistanceMeters) continue;

    let headingPenalty = 0;
    if (typeof heading === 'number' && !Number.isNaN(heading)) {
      const diff = angularDiffDeg(heading, seg.headingDeg);
      // Strongly prefer matching direction of travel
      if (diff > 90) {
        headingPenalty = 1000 + diff;
      } else {
        headingPenalty = diff * 0.5;
      }
    }

    const score = dist + headingPenalty;
    if (score < bestScore) {
      bestScore = score;
      best = seg;
    }
  }

  return best;
}

/**
 * Signed distance ahead from a driver's current kmMarker along their direction of travel.
 * Positive = ahead of the driver, negative = already passed behind the driver.
 */
export function distanceAheadMeters(
  direction: Direction,
  driverKm: number,
  targetKm: number
): number {
  const deltaKm = direction === 'NB' ? targetKm - driverKm : driverKm - targetKm;
  return deltaKm * 1000;
}

function makeBay(
  id: string,
  name: string,
  direction: Direction,
  kmMarker: number,
  capacityTrucks: number,
  hasLighting: boolean
): ParkingBay {
  const pt = pointAlongHighway(direction, kmMarker);
  return {
    id,
    name,
    direction,
    kmMarker,
    lat: pt.lat,
    lng: pt.lng,
    capacityTrucks,
    hasLighting,
    isDemoData: true,
  };
}

/**
 * Seeded parking bays / truck lay-bys along the demo corridor.
 * Deliberate coverage gaps around km 2.2-4.2 (NB) and km 4.5-6.2 (SB)
 * let stop-prevention analytics surface realistic lay-by recommendations.
 */
export const SEEDED_PARKING_BAYS: ParkingBay[] = [
  makeBay('bay-nb-1', 'Khalapur Truck Bay NB (Demo)', 'NB', 1.4, 18, true),
  makeBay('bay-nb-2', 'Toll Plaza Lay-by NB (Demo)', 'NB', 4.9, 24, true),
  makeBay('bay-nb-3', 'Ghat Base Rest Bay NB (Demo)', 'NB', 7.3, 14, false),
  makeBay('bay-sb-1', 'Ghat Descent Bay SB (Demo)', 'SB', 6.8, 16, true),
  makeBay('bay-sb-2', 'Service Area Lay-by SB (Demo)', 'SB', 3.2, 22, true),
  makeBay('bay-sb-3', 'Expressway Exit Bay SB (Demo)', 'SB', 0.8, 12, false),
];

function makeSeedStop(
  id: string,
  direction: Direction,
  kmMarker: number,
  hoursAgo: number,
  durationSec: number,
  isNight: boolean,
  vehicleType: 'truck' | 'car',
  reason: 'breakdown' | 'rest' | 'unknown'
): RoadsideStopRecord {
  const pt = pointAlongHighway(direction, kmMarker);
  const baseNow = 1_765_720_000_000;
  return {
    id,
    vehicleId: `demo-${id}`,
    lat: pt.lat,
    lng: pt.lng,
    segmentId: pt.segment.id,
    direction,
    kmMarker,
    startedAt: baseNow - hoursAgo * 3_600_000,
    durationSec,
    isNight,
    vehicleType,
    reason,
    isDemoData: true,
  };
}

/**
 * Seeded roadside stops (Demo Data) showing night-heavy truck stops
 * in dark stretches far from existing parking bays.
 */
export const SEEDED_DEMO_STOPS: RoadsideStopRecord[] = [
  // Hotspot 1: NB km 3.1 (1.7 km past bay-nb-1, 1.8 km before bay-nb-2)
  makeSeedStop('stop-1', 'NB', 3.12, 3, 2400, true, 'truck', 'rest'),
  makeSeedStop('stop-2', 'NB', 3.15, 11, 1800, true, 'truck', 'rest'),
  makeSeedStop('stop-3', 'NB', 3.11, 26, 3100, true, 'truck', 'unknown'),
  makeSeedStop('stop-4', 'NB', 3.14, 38, 1200, false, 'truck', 'breakdown'),
  makeSeedStop('stop-5', 'NB', 3.16, 51, 2700, true, 'truck', 'rest'),
  // Hotspot 2: SB km 5.2 (1.6 km past bay-sb-1, 2.0 km before bay-sb-2)
  makeSeedStop('stop-6', 'SB', 5.22, 5, 1900, true, 'truck', 'rest'),
  makeSeedStop('stop-7', 'SB', 5.24, 15, 2200, true, 'truck', 'unknown'),
  makeSeedStop('stop-8', 'SB', 5.21, 29, 950, false, 'car', 'breakdown'),
  makeSeedStop('stop-9', 'SB', 5.25, 42, 2600, true, 'truck', 'rest'),
  // Minor cluster near NB km 6.1 (already closer to bay-nb-2 / bay-nb-3)
  makeSeedStop('stop-10', 'NB', 6.12, 8, 900, false, 'car', 'breakdown'),
  makeSeedStop('stop-11', 'NB', 6.15, 20, 1400, true, 'truck', 'rest'),
  // Cluster close to existing bay-nb-1 (well-served, should NOT trigger new lay-by)
  makeSeedStop('stop-12', 'NB', 1.45, 7, 1500, false, 'truck', 'rest'),
  makeSeedStop('stop-13', 'NB', 1.44, 18, 1800, true, 'truck', 'rest'),
];

export const CORRIDOR_CENTER: [number, number] = [
  (CONTROL_WAYPOINTS[0][1] + CONTROL_WAYPOINTS[CONTROL_WAYPOINTS.length - 1][1]) / 2,
  (CONTROL_WAYPOINTS[0][0] + CONTROL_WAYPOINTS[CONTROL_WAYPOINTS.length - 1][0]) / 2,
];
