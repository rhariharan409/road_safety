import { describe, expect, it } from 'vitest';
import { ObstacleDetector, flagTelemetryEvent } from '../detector';
import {
  SEEDED_DEMO_STOPS,
  SEEDED_PARKING_BAYS,
  getSegmentAtKm,
  matchPointToSegment,
  pointAlongHighway,
} from '../highway';
import { HighwaySimulator, runBatchEvaluation } from '../simulator';
import {
  rankStopHotspots,
  recommendNewLaybys,
  suggestNearestParkingBayAhead,
} from '../stops';
import { RoadsideStopRecord, TelemetryEvent } from '../types';

function makeEvent(
  vehicleId: string,
  direction: 'NB' | 'SB',
  kmMarker: number,
  timestamp: number,
  overrides: Partial<TelemetryEvent> = {}
): TelemetryEvent {
  const pt = pointAlongHighway(direction, kmMarker);
  return {
    vehicleId,
    lat: pt.lat,
    lng: pt.lng,
    heading: pt.heading,
    speed: 22,
    longitudinalAccel: 0,
    yawRate: 0,
    timestamp,
    ...overrides,
  };
}

describe('Core Logic 1: Event flagging thresholds', () => {
  it('flags hard braking and swerving when moving at highway speed', () => {
    const brake = flagTelemetryEvent(
      makeEvent('v1', 'NB', 2.0, 1000, { longitudinalAccel: -4.2 })
    );
    expect(brake.hardBraking).toBe(true);
    expect(brake.swerving).toBe(false);
    expect(brake.isAbnormal).toBe(true);

    const swerve = flagTelemetryEvent(
      makeEvent('v2', 'NB', 2.0, 1000, { yawRate: -15.5 })
    );
    expect(swerve.hardBraking).toBe(false);
    expect(swerve.swerving).toBe(true);
    expect(swerve.isAbnormal).toBe(true);

    const normal = flagTelemetryEvent(
      makeEvent('v3', 'NB', 2.0, 1000, { longitudinalAccel: -1.2, yawRate: 3 })
    );
    expect(normal.isAbnormal).toBe(false);
  });

  it('ignores maneuvers below minimum speed floor', () => {
    const slow = flagTelemetryEvent(
      makeEvent('v4', 'NB', 2.0, 1000, {
        speed: 2.0,
        longitudinalAccel: -5.0,
        yawRate: 20,
      })
    );
    expect(slow.isAbnormal).toBe(false);
  });
});

describe('Core Logic 2: 100 m directional segments and baseline learning', () => {
  it('separates NB and SB directions at the same chainage into distinct segments', () => {
    const nbPt = pointAlongHighway('NB', 3.45);
    const sbPt = pointAlongHighway('SB', 3.45);
    const nbMatch = matchPointToSegment(nbPt.lat, nbPt.lng, nbPt.heading);
    const sbMatch = matchPointToSegment(sbPt.lat, sbPt.lng, sbPt.heading);

    expect(nbMatch?.direction).toBe('NB');
    expect(sbMatch?.direction).toBe('SB');
    expect(nbMatch?.id).not.toBe(sbMatch?.id);
    expect(nbMatch?.index).toBe(sbMatch?.index);
  });

  it('learns high normal rate on a segment and suppresses isolated normal curve braking', () => {
    const detector = new ObstacleDetector();
    let t = 100_000;

    // Feed 20 passes on segment km 2.5 where ~40% normally brake/swerve lightly above threshold
    // Wait: space passes out so they don't cluster into a 2-vehicle burst within 120s!
    for (let i = 0; i < 20; i++) {
      t += 300_000; // 5 minutes apart -> builds baseline without confirming a cluster
      const abnormal = i % 2 === 0;
      detector.ingestEvent(
        makeEvent(`base-${i}`, 'NB', 2.55, t, {
          longitudinalAccel: abnormal ? -3.7 : 0,
        })
      );
      // Clear any single-vehicle Possible with 5 normal vehicles in between if needed,
      // or check baseline directly:
    }

    const seg = getSegmentAtKm('NB', 2.55);
    const baseline = detector.getBaseline(seg.id)!;
    expect(baseline.sampleCount).toBe(20);
    expect(baseline.normalAbnormalRate).toBeGreaterThan(0.25);

    // Clear any open Possible incident first with 5 normal passes
    for (let c = 0; c < 5; c++) {
      t += 5000;
      detector.ingestEvent(makeEvent(`clr-${c}`, 'NB', 2.55, t));
      detector.ingestEvent(makeEvent(`clr-${c}`, 'NB', 2.65, t + 4000));
    }
    expect(detector.getIncidents(false)).toHaveLength(0);

    // Now a single normal-rate abnormal event on that chronically high-baseline segment
    // when recent rate is low should NOT trigger an alarm
    for (let k = 0; k < 4; k++) {
      t += 5000;
      detector.ingestEvent(makeEvent(`norm-${k}`, 'NB', 2.55, t));
    }
    t += 5000;
    const res = detector.ingestEvent(
      makeEvent('single-high-base', 'NB', 2.55, t, {
        longitudinalAccel: -3.8,
      })
    );
    expect(res.incident).toBeNull();
  });
});

describe('Core Logic 3, 4, 5: Possible/Confirmed, Classification, and Clear rules', () => {
  it('flags 1 abnormal vehicle as Possible and 2 different vehicles as Confirmed', () => {
    const detector = new ObstacleDetector();
    const t0 = 1_000_000;

    // First abnormal vehicle -> Possible
    const r1 = detector.ingestEvent(
      makeEvent('car-1', 'NB', 4.15, t0, { longitudinalAccel: -4.5 })
    );
    expect(r1.incident?.confidence).toBe('Possible');
    expect(r1.incident?.classification).toBe('New obstacle');

    // Same vehicle again does NOT confirm
    const r1b = detector.ingestEvent(
      makeEvent('car-1', 'NB', 4.16, t0 + 1000, { yawRate: 15 })
    );
    expect(r1b.incident?.confidence).toBe('Possible');

    // Second DIFFERENT vehicle within window -> Confirmed
    const r2 = detector.ingestEvent(
      makeEvent('car-2', 'NB', 4.15, t0 + 15_000, { yawRate: 16 })
    );
    expect(r2.incident?.confidence).toBe('Confirmed');
    expect(r2.incident?.abnormalVehicleIds).toEqual(['car-1', 'car-2']);
  });

  it('classifies persistent multi-day anomalies as Road damage', () => {
    const detector = new ObstacleDetector();
    // Day 0 anomaly
    detector.ingestEvent(
      makeEvent('d0-1', 'SB', 5.05, 10_000, { yawRate: 15 }),
      0
    );
    detector.ingestEvent(
      makeEvent('d0-2', 'SB', 5.05, 20_000, { yawRate: 15 }),
      0
    );
    // Clear on Day 0
    for (let i = 0; i < 5; i++) {
      detector.ingestEvent(makeEvent(`d0-c-${i}`, 'SB', 5.05, 30_000 + i * 2000), 0);
    }

    // Day 2 anomaly on same segment -> Road damage
    const rDay2 = detector.ingestEvent(
      makeEvent('d2-1', 'SB', 5.05, 172_800_000, { yawRate: 14 }),
      2
    );
    expect(rDay2.incident?.classification).toBe('Road damage');
  });

  it('never clears on silence/no-traffic, but clears after 5 normal vehicles pass through', () => {
    const detector = new ObstacleDetector();
    const t0 = 500_000;

    detector.ingestEvent(
      makeEvent('a1', 'NB', 1.25, t0, { longitudinalAccel: -5.0 })
    );
    detector.ingestEvent(
      makeEvent('a2', 'NB', 1.25, t0 + 5_000, { yawRate: 14 })
    );
    expect(detector.getIncidents(false)).toHaveLength(1);

    // Advance simulated days with zero traffic -> MUST remain active!
    detector.advanceSimulatedDay(1);
    detector.advanceSimulatedDay(2);
    expect(detector.getIncidents(false)).toHaveLength(1);

    // 4 clean passes (each enters km 1.25 and exits downstream at km 1.35) -> still active
    for (let i = 1; i <= 4; i++) {
      const enterTime = t0 + 10_000 + i * 2000;
      detector.ingestEvent(makeEvent(`clean-${i}`, 'NB', 1.25, enterTime));
      const exitRes = detector.ingestEvent(
        makeEvent(`clean-${i}`, 'NB', 1.35, enterTime + 4000)
      );
      expect(exitRes.clearedIncident).toBeNull();
    }
    expect(detector.getIncidents(false)).toHaveLength(1);

    // 5th clean pass -> clears!
    detector.ingestEvent(makeEvent('clean-5', 'NB', 1.25, t0 + 22_000));
    const finalPass = detector.ingestEvent(
      makeEvent('clean-5', 'NB', 1.35, t0 + 26_000)
    );
    expect(finalPass.clearedIncident).not.toBeNull();
    expect(finalPass.clearedIncident?.status).toBe('Cleared');
    expect(detector.getIncidents(false)).toHaveLength(0);
  });
});

describe('Core Logic 6: Stop prevention, hotspot ranking, and lay-by recommendations', () => {
  it('weights night stops higher than day stops', () => {
    const segNight = getSegmentAtKm('NB', 2.2);
    const segDay = getSegmentAtKm('NB', 2.8);

    const stops: RoadsideStopRecord[] = [
      {
        id: 'n1',
        vehicleId: 't1',
        lat: segNight.midLat,
        lng: segNight.midLng,
        segmentId: segNight.id,
        direction: 'NB',
        kmMarker: segNight.midKm,
        startedAt: 1000,
        durationSec: 1500,
        isNight: true,
        vehicleType: 'truck',
        reason: 'rest',
      },
      {
        id: 'n2',
        vehicleId: 't2',
        lat: segNight.midLat,
        lng: segNight.midLng,
        segmentId: segNight.id,
        direction: 'NB',
        kmMarker: segNight.midKm,
        startedAt: 2000,
        durationSec: 1500,
        isNight: true,
        vehicleType: 'truck',
        reason: 'rest',
      },
      {
        id: 'd1',
        vehicleId: 'c1',
        lat: segDay.midLat,
        lng: segDay.midLng,
        segmentId: segDay.id,
        direction: 'NB',
        kmMarker: segDay.midKm,
        startedAt: 3000,
        durationSec: 600,
        isNight: false,
        vehicleType: 'car',
        reason: 'rest',
      },
      {
        id: 'd2',
        vehicleId: 'c2',
        lat: segDay.midLat,
        lng: segDay.midLng,
        segmentId: segDay.id,
        direction: 'NB',
        kmMarker: segDay.midKm,
        startedAt: 4000,
        durationSec: 600,
        isNight: false,
        vehicleType: 'car',
        reason: 'rest',
      },
    ];

    const ranked = rankStopHotspots(stops, SEEDED_PARKING_BAYS);
    expect(ranked[0].segmentId).toBe(segNight.id);
    expect(ranked[0].weightedScore).toBeGreaterThan(ranked[1].weightedScore);
  });

  it('suggests the nearest parking bay ahead in the same direction', () => {
    const suggestionNB = suggestNearestParkingBayAhead('NB', 2.0, SEEDED_PARKING_BAYS);
    expect(suggestionNB?.bay.id).toBe('bay-nb-2'); // km 4.9 ahead of km 2.0
    expect(suggestionNB?.distanceMeters).toBe(2900);

    const suggestionSB = suggestNearestParkingBayAhead('SB', 5.5, SEEDED_PARKING_BAYS);
    expect(suggestionSB?.bay.id).toBe('bay-sb-2'); // km 3.2 ahead when heading SB
    expect(suggestionSB?.distanceMeters).toBe(2300);
  });

  it('recommends new lay-bys only for high-score hotspots far from existing bays', () => {
    const recs = recommendNewLaybys(SEEDED_DEMO_STOPS, SEEDED_PARKING_BAYS);
    expect(recs.length).toBeGreaterThanOrEqual(2);
    // Hotspot near NB km 1.45 is right next to Khalapur Truck Bay NB (1.4 km), so excluded
    const nearExisting = recs.find(
      (r) => r.direction === 'NB' && Math.abs(r.kmMarker - 1.45) < 0.3
    );
    expect(nearExisting).toBeUndefined();
  });
});

describe('HighwaySimulator blind-detector invariant & batch runner', () => {
  it('never detects a hazard when app adoption is 0%', () => {
    const sim = new HighwaySimulator({
      trafficVolumeVph: 1200,
      adoptionPct: 0,
      seed: 101,
    });
    sim.placeHazard('stopped_truck', 'NB', 3.5);
    for (let i = 0; i < 180; i++) {
      sim.step(1);
    }
    const snap = sim.getSnapshot();
    expect(snap.metrics.appVehiclesSpawned).toBe(0);
    expect(snap.incidents).toHaveLength(0);
    expect(snap.metrics.vehiclesUnwarned).toBeGreaterThan(0);
  });

  it('detects stopped truck from app users, warns drivers behind, and clears after removal', () => {
    const sim = new HighwaySimulator({
      trafficVolumeVph: 1500,
      adoptionPct: 60,
      seed: 7,
    });
    // Pre-warm vehicles
    for (let i = 0; i < 120; i++) sim.step(1);

    const hazard = sim.placeHazard('stopped_truck', 'NB', 4.0);
    for (let i = 0; i < 180; i++) sim.step(1);

    const mid = sim.getSnapshot();
    expect(mid.metrics.timeToFirstPossibleMs).not.toBeNull();
    expect(mid.metrics.timeToConfirmedMs).not.toBeNull();
    expect(mid.metrics.vehiclesWarned).toBeGreaterThan(0);
    expect(mid.incidents.some((i) => i.status === 'Active' && i.confidence === 'Confirmed')).toBe(true);

    // Remove the obstacle and let vehicles pass straight through
    sim.removeHazard(hazard.id);
    for (let i = 0; i < 120; i++) sim.step(1);

    const afterClear = sim.getSnapshot();
    const activeAtHazard = afterClear.incidents.filter(
      (i) => i.direction === 'NB' && Math.abs(i.kmMarker - 4.0) < 0.3 && i.status === 'Active'
    );
    expect(activeAtHazard).toHaveLength(0);
  });

  it('runs batch evaluation producing real non-hardcoded curves', () => {
    const res = runBatchEvaluation({
      adoptionRates: [10, 80],
      trialsPerRate: 3,
      trafficVolumeVph: 1200,
      isNight: false,
      durationSec: 120,
      hazardKind: 'stopped_truck',
      baseSeed: 500,
    });
    expect(res.totalRuns).toBe(6);
    expect(res.points).toHaveLength(2);
    expect(res.points[1].detectionRatePct).toBeGreaterThanOrEqual(
      res.points[0].detectionRatePct
    );
  });
});
