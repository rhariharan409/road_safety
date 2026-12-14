import {
  SEEDED_PARKING_BAYS,
  distanceAheadMeters,
  getSegmentById,
  haversineMeters,
} from './highway';
import {
  Direction,
  LaybyRecommendation,
  NearestBaySuggestion,
  ParkingBay,
  RoadsideStopRecord,
  StopHotspot,
} from './types';

export const NIGHT_STOP_WEIGHT = 2.5;
export const DAY_STOP_WEIGHT = 1.0;
export const LAYBY_GAP_THRESHOLD_M = 1200;
export const LAYBY_MIN_WEIGHTED_SCORE = 5.0;

/**
 * Finds the nearest parking bay ahead of a vehicle along its direction of travel.
 */
export function suggestNearestParkingBayAhead(
  direction: Direction,
  kmMarker: number,
  bays: ParkingBay[] = SEEDED_PARKING_BAYS
): NearestBaySuggestion | null {
  let best: NearestBaySuggestion | null = null;

  for (const bay of bays) {
    if (bay.direction !== direction) continue;
    const distM = distanceAheadMeters(direction, kmMarker, bay.kmMarker);
    if (distM <= 50) continue; // already at or past this bay

    if (!best || distM < best.distanceMeters) {
      // Assume ~65 km/h (~18.05 m/s) realistic heavy-vehicle highway cruise
      const etaMinutes = Math.max(1, Math.round(distM / 18.05 / 60));
      best = {
        bay,
        distanceMeters: Math.round(distM),
        etaMinutes,
      };
    }
  }

  return best;
}

/**
 * Computes distance to the nearest existing parking bay in the same direction (ahead or behind).
 */
export function distanceToNearestSameDirectionBay(
  direction: Direction,
  lat: number,
  lng: number,
  bays: ParkingBay[] = SEEDED_PARKING_BAYS
): { bayName: string | null; distanceM: number } {
  let bestName: string | null = null;
  let bestDist = Infinity;

  for (const bay of bays) {
    if (bay.direction !== direction) continue;
    const dist = haversineMeters(lat, lng, bay.lat, bay.lng);
    if (dist < bestDist) {
      bestDist = dist;
      bestName = bay.name;
    }
  }

  return {
    bayName: bestName,
    distanceM: Number.isFinite(bestDist) ? Math.round(bestDist) : 99_999,
  };
}

/**
 * Ranks repeated roadside stops by weighted score, weighting night stops higher.
 */
export function rankStopHotspots(
  stops: RoadsideStopRecord[],
  bays: ParkingBay[] = SEEDED_PARKING_BAYS
): StopHotspot[] {
  const groups = new Map<string, RoadsideStopRecord[]>();

  for (const stop of stops) {
    const key = stop.segmentId;
    const list = groups.get(key) ?? [];
    list.push(stop);
    groups.set(key, list);
  }

  const hotspots: StopHotspot[] = [];

  for (const [segmentId, group] of Array.from(groups.entries())) {
    const seg = getSegmentById(segmentId);
    const ref = group[0];
    const lat = seg?.midLat ?? ref.lat;
    const lng = seg?.midLng ?? ref.lng;
    const kmMarker = seg?.midKm ?? ref.kmMarker;
    const direction = seg?.direction ?? ref.direction;

    let nightStops = 0;
    let dayStops = 0;
    let weightedScore = 0;

    for (const s of group) {
      if (s.isNight) {
        nightStops += 1;
        weightedScore += NIGHT_STOP_WEIGHT;
      } else {
        dayStops += 1;
        weightedScore += DAY_STOP_WEIGHT;
      }
      // Slight extra weight for prolonged truck stops (> 20 mins)
      if (s.vehicleType === 'truck' && s.durationSec >= 1200) {
        weightedScore += 0.5;
      }
    }

    const nearest = distanceToNearestSameDirectionBay(direction, lat, lng, bays);
    const needsNewLayby =
      weightedScore >= LAYBY_MIN_WEIGHTED_SCORE &&
      nearest.distanceM >= LAYBY_GAP_THRESHOLD_M;

    hotspots.push({
      segmentId,
      direction,
      kmMarker,
      lat,
      lng,
      totalStops: group.length,
      nightStops,
      dayStops,
      weightedScore: Number(weightedScore.toFixed(1)),
      nearestBayName: nearest.bayName,
      nearestBayDistanceM: nearest.distanceM,
      needsNewLayby,
    });
  }

  return hotspots.sort((a, b) => b.weightedScore - a.weightedScore);
}

/**
 * Lists ranked locations where new truck lay-bys are most needed,
 * deduplicating recommendations within 500 m in the same direction.
 */
export function recommendNewLaybys(
  stops: RoadsideStopRecord[],
  bays: ParkingBay[] = SEEDED_PARKING_BAYS
): LaybyRecommendation[] {
  const ranked = rankStopHotspots(stops, bays).filter((h) => h.needsNewLayby);
  const selected: StopHotspot[] = [];

  for (const candidate of ranked) {
    const tooClose = selected.some(
      (s) =>
        s.direction === candidate.direction &&
        Math.abs(s.kmMarker - candidate.kmMarker) < 0.5
    );
    if (!tooClose) {
      selected.push(candidate);
    }
  }

  return selected.map((h, idx) => {
    const urgency: 'High' | 'Medium' =
      h.weightedScore >= 8 || h.nightStops >= 3 ? 'High' : 'Medium';
    return {
      rank: idx + 1,
      segmentId: h.segmentId,
      direction: h.direction,
      kmMarker: h.kmMarker,
      lat: h.lat,
      lng: h.lng,
      weightedScore: h.weightedScore,
      nightStops: h.nightStops,
      totalStops: h.totalStops,
      nearestBayDistanceM: h.nearestBayDistanceM,
      urgency,
      reason: `${h.nightStops} night / ${h.totalStops} total stops; ${(
        h.nearestBayDistanceM / 1000
      ).toFixed(1)} km from nearest bay`,
    };
  });
}
