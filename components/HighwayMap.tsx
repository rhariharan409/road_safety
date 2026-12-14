'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GeoJSONSource,
  Map as MapLibreMap,
  MapLayerMouseEvent,
  MapMouseEvent,
  NavigationControl,
} from 'maplibre-gl';
import {
  CORRIDOR_CENTER,
  HIGHWAY_SEGMENTS,
  SEEDED_PARKING_BAYS,
  matchPointToSegment,
} from '@/lib/highway';
import {
  Direction,
  Incident,
  ParkingBay,
  SimHazard,
  SimVehicle,
  StopHotspot,
} from '@/lib/types';

interface HighwayMapProps {
  incidents: Incident[];
  bays?: ParkingBay[];
  hazards?: SimHazard[];
  vehicles?: SimVehicle[];
  hotspots?: StopHotspot[];
  selectedIncidentId?: string | null;
  onSelectIncident?: (incidentId: string) => void;
  onMapClickSegment?: (direction: Direction, kmMarker: number) => void;
  dark?: boolean;
  driverPosition?: { lat: number; lng: number; heading?: number } | null;
  className?: string;
}

const LIGHT_STYLE =
  'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const DARK_STYLE =
  'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

function buildSegmentsGeoJson(incidents: Incident[]) {
  const activeBySeg = new Map<string, Incident>();
  for (const inc of incidents) {
    if (inc.status === 'Active' || inc.status === 'Dispatched') {
      activeBySeg.set(inc.segmentId, inc);
    }
  }

  return {
    type: 'FeatureCollection' as const,
    features: HIGHWAY_SEGMENTS.map((seg) => {
      const inc = activeBySeg.get(seg.id);
      const state = inc
        ? inc.confidence === 'Confirmed'
          ? 'confirmed'
          : 'possible'
        : 'normal';
      return {
        type: 'Feature' as const,
        properties: {
          id: seg.id,
          direction: seg.direction,
          midKm: seg.midKm,
          state,
        },
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [seg.startLng, seg.startLat],
            [seg.endLng, seg.endLat],
          ],
        },
      };
    }),
  };
}

function buildBaysGeoJson(bays: ParkingBay[]) {
  return {
    type: 'FeatureCollection' as const,
    features: bays.map((b) => ({
      type: 'Feature' as const,
      properties: {
        id: b.id,
        name: b.name,
        direction: b.direction,
        kmMarker: b.kmMarker,
        capacityTrucks: b.capacityTrucks,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [b.lng, b.lat],
      },
    })),
  };
}

function buildIncidentsGeoJson(
  incidents: Incident[],
  selectedId?: string | null
) {
  return {
    type: 'FeatureCollection' as const,
    features: incidents
      .filter((i) => i.status === 'Active' || i.status === 'Dispatched')
      .map((i) => ({
        type: 'Feature' as const,
        properties: {
          id: i.id,
          confidence: i.confidence,
          classification: i.classification,
          status: i.status,
          direction: i.direction,
          kmMarker: i.kmMarker,
          selected: i.id === selectedId ? 1 : 0,
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [i.lng, i.lat],
        },
      })),
  };
}

function buildHazardsGeoJson(hazards: SimHazard[]) {
  return {
    type: 'FeatureCollection' as const,
    features: hazards.map((h) => ({
      type: 'Feature' as const,
      properties: {
        id: h.id,
        kind: h.kind,
        direction: h.direction,
        kmMarker: h.kmMarker,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [h.lng, h.lat],
      },
    })),
  };
}

function buildVehiclesGeoJson(vehicles: SimVehicle[]) {
  return {
    type: 'FeatureCollection' as const,
    features: vehicles.map((v) => ({
      type: 'Feature' as const,
      properties: {
        id: v.id,
        hasApp: v.hasApp ? 1 : 0,
        warned: v.warned ? 1 : 0,
        hadHazardReaction: v.hadHazardReaction ? 1 : 0,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [v.lng, v.lat],
      },
    })),
  };
}

function buildHotspotsGeoJson(hotspots: StopHotspot[]) {
  return {
    type: 'FeatureCollection' as const,
    features: hotspots.slice(0, 12).map((h) => ({
      type: 'Feature' as const,
      properties: {
        segmentId: h.segmentId,
        weightedScore: h.weightedScore,
        needsNewLayby: h.needsNewLayby ? 1 : 0,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [h.lng, h.lat],
      },
    })),
  };
}

export function HighwayMap({
  incidents,
  bays = SEEDED_PARKING_BAYS,
  hazards = [],
  vehicles = [],
  hotspots = [],
  selectedIncidentId = null,
  onSelectIncident,
  onMapClickSegment,
  dark = false,
  driverPosition = null,
  className = 'h-[480px]',
}: HighwayMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [tileOffline, setTileOffline] = useState(false);

  const onSelectRef = useRef(onSelectIncident);
  onSelectRef.current = onSelectIncident;
  const onClickSegRef = useRef(onMapClickSegment);
  onClickSegRef.current = onMapClickSegment;

  // Initialize MapLibre GL once
  useEffect(() => {
    if (!containerRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setTileOffline(true);
    }

    const map = new MapLibreMap({
      container: containerRef.current,
      style: dark ? DARK_STYLE : LIGHT_STYLE,
      center: CORRIDOR_CENTER,
      zoom: 12.2,
      attributionControl: { compact: true },
    });

    map.addControl(new NavigationControl({ showCompass: true }), 'top-right');

    map.on('error', () => {
      setTileOffline(true);
    });

    map.on('load', () => {
      map.addSource('segments', {
        type: 'geojson',
        data: buildSegmentsGeoJson([]),
      });
      map.addSource('bays', {
        type: 'geojson',
        data: buildBaysGeoJson(bays),
      });
      map.addSource('hotspots', {
        type: 'geojson',
        data: buildHotspotsGeoJson([]),
      });
      map.addSource('hazards', {
        type: 'geojson',
        data: buildHazardsGeoJson([]),
      });
      map.addSource('vehicles', {
        type: 'geojson',
        data: buildVehiclesGeoJson([]),
      });
      map.addSource('incidents', {
        type: 'geojson',
        data: buildIncidentsGeoJson([], null),
      });
      map.addSource('driver', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      map.addLayer({
        id: 'segments-line',
        type: 'line',
        source: 'segments',
        paint: {
          'line-width': [
            'match',
            ['get', 'state'],
            'confirmed',
            6,
            'possible',
            5,
            3,
          ],
          'line-color': [
            'match',
            ['get', 'state'],
            'confirmed',
            '#DC2626',
            'possible',
            '#D97706',
            dark ? '#64748B' : '#475569',
          ],
          'line-opacity': 0.9,
        },
      });

      map.addLayer({
        id: 'hotspots-circle',
        type: 'circle',
        source: 'hotspots',
        paint: {
          'circle-radius': ['min', 16, ['+', 5, ['*', ['get', 'weightedScore'], 0.8]]],
          'circle-color': [
            'case',
            ['==', ['get', 'needsNewLayby'], 1],
            '#D97706',
            '#64748B',
          ],
          'circle-opacity': 0.3,
          'circle-stroke-width': 1.5,
          'circle-stroke-color': [
            'case',
            ['==', ['get', 'needsNewLayby'], 1],
            '#D97706',
            '#64748B',
          ],
        },
      });

      map.addLayer({
        id: 'bays-circle',
        type: 'circle',
        source: 'bays',
        paint: {
          'circle-radius': 6,
          'circle-color': '#2563EB',
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#FFFFFF',
        },
      });

      map.addLayer({
        id: 'vehicles-circle',
        type: 'circle',
        source: 'vehicles',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'hasApp'], 1], 4.5, 3.5],
          'circle-color': [
            'case',
            ['==', ['get', 'warned'], 1],
            '#2563EB',
            ['==', ['get', 'hadHazardReaction'], 1],
            '#D97706',
            ['==', ['get', 'hasApp'], 1],
            '#10B981',
            '#9CA3AF',
          ],
          'circle-stroke-width': 1,
          'circle-stroke-color': '#111315',
        },
      });

      map.addLayer({
        id: 'hazards-circle',
        type: 'circle',
        source: 'hazards',
        paint: {
          'circle-radius': 8,
          'circle-color': '#111315',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#F59E0B',
        },
      });

      map.addLayer({
        id: 'incidents-circle',
        type: 'circle',
        source: 'incidents',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 11, 8.5],
          'circle-color': [
            'match',
            ['get', 'confidence'],
            'Confirmed',
            '#DC2626',
            '#D97706',
          ],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#FFFFFF',
        },
      });

      map.addLayer({
        id: 'driver-circle',
        type: 'circle',
        source: 'driver',
        paint: {
          'circle-radius': 7,
          'circle-color': '#2563EB',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#FFFFFF',
        },
      });

      map.on('click', 'incidents-circle', (e: MapLayerMouseEvent) => {
        const feat = e.features?.[0];
        const id = feat?.properties?.id;
        if (id && onSelectRef.current) {
          onSelectRef.current(String(id));
        }
      });

      map.on('click', (e: MapMouseEvent) => {
        const incFeatures = map.queryRenderedFeatures(e.point, {
          layers: ['incidents-circle'],
        });
        if (incFeatures.length > 0) return;

        if (onClickSegRef.current) {
          const seg = matchPointToSegment(
            e.lngLat.lat,
            e.lngLat.lng,
            undefined,
            1200
          );
          if (seg) {
            onClickSegRef.current(seg.direction, seg.midKm);
          }
        }
      });

      map.on('mouseenter', 'incidents-circle', () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', 'incidents-circle', () => {
        map.getCanvas().style.cursor = '';
      });

      setMapReady(true);
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  // Update GeoJSON sources reactively
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    (map.getSource('segments') as GeoJSONSource | undefined)?.setData(
      buildSegmentsGeoJson(incidents)
    );
    (map.getSource('incidents') as GeoJSONSource | undefined)?.setData(
      buildIncidentsGeoJson(incidents, selectedIncidentId)
    );
    (map.getSource('bays') as GeoJSONSource | undefined)?.setData(
      buildBaysGeoJson(bays)
    );
    (map.getSource('hazards') as GeoJSONSource | undefined)?.setData(
      buildHazardsGeoJson(hazards)
    );
    (map.getSource('vehicles') as GeoJSONSource | undefined)?.setData(
      buildVehiclesGeoJson(vehicles)
    );
    (map.getSource('hotspots') as GeoJSONSource | undefined)?.setData(
      buildHotspotsGeoJson(hotspots)
    );
    (map.getSource('driver') as GeoJSONSource | undefined)?.setData(
      driverPosition
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'Point',
                  coordinates: [driverPosition.lng, driverPosition.lat],
                },
              },
            ],
          }
        : { type: 'FeatureCollection', features: [] }
    );
  }, [
    mapReady,
    incidents,
    selectedIncidentId,
    bays,
    hazards,
    vehicles,
    hotspots,
    driverPosition,
  ]);

  // SVG vector fallback coordinates when offline / basemap unavailable
  const svgBounds = useMemo(() => {
    let minLat = Infinity,
      maxLat = -Infinity,
      minLng = Infinity,
      maxLng = -Infinity;
    for (const s of HIGHWAY_SEGMENTS) {
      minLat = Math.min(minLat, s.startLat, s.endLat);
      maxLat = Math.max(maxLat, s.startLat, s.endLat);
      minLng = Math.min(minLng, s.startLng, s.endLng);
      maxLng = Math.max(maxLng, s.startLng, s.endLng);
    }
    const padLat = (maxLat - minLat) * 0.12;
    const padLng = (maxLng - minLng) * 0.25;
    return {
      minLat: minLat - padLat,
      maxLat: maxLat + padLat,
      minLng: minLng - padLng,
      maxLng: maxLng + padLng,
    };
  }, []);

  const project = (lat: number, lng: number) => {
    const x =
      ((lng - svgBounds.minLng) / (svgBounds.maxLng - svgBounds.minLng)) * 400;
    const y =
      ((svgBounds.maxLat - lat) / (svgBounds.maxLat - svgBounds.minLat)) * 500;
    return { x, y };
  };

  return (
    <div
      className={`relative w-full overflow-hidden rounded-[4px] border ${
        dark
          ? 'border-[#262A30] bg-[#14171B]'
          : 'border-[#D8DCE2] bg-[#EAEEF3]'
      } ${className}`}
    >
      <div ref={containerRef} className="h-full w-full" />

      {!mapReady && !tileOffline && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#14171B]/80 text-xs text-[#D1D5DB]">
          Loading CARTO corridor basemap...
        </div>
      )}

      {tileOffline && (
        <div className="absolute inset-0 bg-[#14171B]">
          <div className="absolute left-3 top-3 z-10 rounded-[4px] border border-[#262A30] bg-[#111315] px-2 py-1 text-[11px] font-medium text-[#D1D5DB]">
            Offline Vector Corridor Fallback (CARTO tiles unavailable)
          </div>
          <svg
            viewBox="0 0 400 500"
            className="h-full w-full"
            preserveAspectRatio="xMidYMid meet"
          >
            {HIGHWAY_SEGMENTS.map((seg) => {
              const p1 = project(seg.startLat, seg.startLng);
              const p2 = project(seg.endLat, seg.endLng);
              const active = incidents.find(
                (i) =>
                  i.segmentId === seg.id &&
                  (i.status === 'Active' || i.status === 'Dispatched')
              );
              const stroke = active
                ? active.confidence === 'Confirmed'
                  ? '#DC2626'
                  : '#D97706'
                : '#4B5563';
              return (
                <line
                  key={seg.id}
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={stroke}
                  strokeWidth={active ? 4 : 2}
                />
              );
            })}
            {bays.map((b) => {
              const p = project(b.lat, b.lng);
              return (
                <circle
                  key={b.id}
                  cx={p.x}
                  cy={p.y}
                  r={4.5}
                  fill="#2563EB"
                  stroke="#FFFFFF"
                  strokeWidth={1}
                />
              );
            })}
            {vehicles.map((v) => {
              const p = project(v.lat, v.lng);
              return (
                <circle
                  key={v.id}
                  cx={p.x}
                  cy={p.y}
                  r={2.8}
                  fill={v.warned ? '#2563EB' : v.hasApp ? '#10B981' : '#9CA3AF'}
                />
              );
            })}
            {hazards.map((h) => {
              const p = project(h.lat, h.lng);
              return (
                <circle
                  key={h.id}
                  cx={p.x}
                  cy={p.y}
                  r={6}
                  fill="#111315"
                  stroke="#F59E0B"
                  strokeWidth={2}
                />
              );
            })}
            {incidents
              .filter((i) => i.status === 'Active' || i.status === 'Dispatched')
              .map((inc) => {
                const p = project(inc.lat, inc.lng);
                return (
                  <circle
                    key={inc.id}
                    cx={p.x}
                    cy={p.y}
                    r={6.5}
                    fill={
                      inc.confidence === 'Confirmed' ? '#DC2626' : '#D97706'
                    }
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                    className="cursor-pointer"
                    onClick={() => onSelectIncident?.(inc.id)}
                  />
                );
              })}
          </svg>
        </div>
      )}

      {/* Compact legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-[4px] border border-[#262A30] bg-[#111315]/95 px-2.5 py-1.5 text-[11px] text-[#E5E7EB]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#DC2626]" />
          Confirmed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#D97706]" />
          Possible
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-[#2563EB]" />
          Parking Bay
        </span>
        {hazards.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full border-2 border-[#F59E0B] bg-[#111315]" />
            Sim Truth
          </span>
        )}
      </div>
    </div>
  );
}
