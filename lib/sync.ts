'use client';

import { SEEDED_DEMO_STOPS } from './highway';
import { getSupabaseClient, isSupabaseConfigured } from './supabase';
import { Incident, RoadsideStopRecord, SimSnapshot } from './types';

export type SyncStatus =
  | 'connecting'
  | 'supabase-realtime'
  | 'local-channel'
  | 'offline'
  | 'error';

export interface ClearwaySyncState {
  status: SyncStatus;
  errorMessage: string | null;
  incidents: Incident[];
  stops: RoadsideStopRecord[];
  simSnapshot: SimSnapshot | null;
}

type SyncListener = (state: ClearwaySyncState) => void;

const LOCAL_INCIDENTS_KEY = 'clearway_incidents_v1';
const LOCAL_STOPS_KEY = 'clearway_stops_v1';
const LOCAL_SIM_KEY = 'clearway_sim_snapshot_v1';
const BROADCAST_CHANNEL_NAME = 'clearway-realtime-sync';

interface IncidentRow {
  id: string;
  segment_id: string;
  direction: 'NB' | 'SB';
  km_marker: number;
  lat: number;
  lng: number;
  confidence: Incident['confidence'];
  classification: Incident['classification'];
  status: Incident['status'];
  abnormal_vehicle_ids: string[];
  abnormal_events: Incident['abnormalEvents'];
  clear_pass_vehicle_ids: string[];
  first_seen_at: number;
  confirmed_at: number | null;
  last_abnormal_at: number;
  cleared_at: number | null;
  segment_baseline_rate: number;
  observed_abnormal_rate: number;
  note: string | null;
  is_demo_data: boolean;
}

interface StopRow {
  id: string;
  vehicle_id: string;
  lat: number;
  lng: number;
  segment_id: string;
  direction: 'NB' | 'SB';
  km_marker: number;
  started_at: number;
  duration_sec: number;
  is_night: boolean;
  vehicle_type: 'truck' | 'car';
  reason: 'breakdown' | 'rest' | 'unknown';
  is_demo_data: boolean;
}

function rowToIncident(r: IncidentRow): Incident {
  return {
    id: r.id,
    segmentId: r.segment_id,
    direction: r.direction,
    kmMarker: r.km_marker,
    lat: r.lat,
    lng: r.lng,
    confidence: r.confidence,
    classification: r.classification,
    status: r.status,
    abnormalVehicleIds: Array.isArray(r.abnormal_vehicle_ids)
      ? r.abnormal_vehicle_ids
      : [],
    abnormalEvents: Array.isArray(r.abnormal_events) ? r.abnormal_events : [],
    clearPassVehicleIds: Array.isArray(r.clear_pass_vehicle_ids)
      ? r.clear_pass_vehicle_ids
      : [],
    firstSeenAt: Number(r.first_seen_at),
    confirmedAt: r.confirmed_at !== null ? Number(r.confirmed_at) : null,
    lastAbnormalAt: Number(r.last_abnormal_at),
    clearedAt: r.cleared_at !== null ? Number(r.cleared_at) : null,
    segmentBaselineRate: r.segment_baseline_rate,
    observedAbnormalRate: r.observed_abnormal_rate,
    note: r.note ?? undefined,
    isDemoData: r.is_demo_data,
  };
}

function incidentToRow(i: Incident): IncidentRow {
  return {
    id: i.id,
    segment_id: i.segmentId,
    direction: i.direction,
    km_marker: i.kmMarker,
    lat: i.lat,
    lng: i.lng,
    confidence: i.confidence,
    classification: i.classification,
    status: i.status,
    abnormal_vehicle_ids: i.abnormalVehicleIds,
    abnormal_events: i.abnormalEvents.slice(-10),
    clear_pass_vehicle_ids: i.clearPassVehicleIds,
    first_seen_at: Math.round(i.firstSeenAt),
    confirmed_at: i.confirmedAt !== null ? Math.round(i.confirmedAt) : null,
    last_abnormal_at: Math.round(i.lastAbnormalAt),
    cleared_at: i.clearedAt !== null ? Math.round(i.clearedAt) : null,
    segment_baseline_rate: i.segmentBaselineRate,
    observed_abnormal_rate: i.observedAbnormalRate,
    note: i.note ?? null,
    is_demo_data: Boolean(i.isDemoData),
  };
}

function rowToStop(r: StopRow): RoadsideStopRecord {
  return {
    id: r.id,
    vehicleId: r.vehicle_id,
    lat: r.lat,
    lng: r.lng,
    segmentId: r.segment_id,
    direction: r.direction,
    kmMarker: r.km_marker,
    startedAt: Number(r.started_at),
    durationSec: r.duration_sec,
    isNight: r.is_night,
    vehicleType: r.vehicle_type,
    reason: r.reason,
    isDemoData: r.is_demo_data,
  };
}

function stopToRow(s: RoadsideStopRecord): StopRow {
  return {
    id: s.id,
    vehicle_id: s.vehicleId,
    lat: s.lat,
    lng: s.lng,
    segment_id: s.segmentId,
    direction: s.direction,
    km_marker: s.kmMarker,
    started_at: Math.round(s.startedAt),
    duration_sec: Math.round(s.durationSec),
    is_night: s.isNight,
    vehicle_type: s.vehicleType,
    reason: s.reason,
    is_demo_data: Boolean(s.isDemoData),
  };
}

class ClearwaySyncManager {
  private state: ClearwaySyncState = {
    status: 'connecting',
    errorMessage: null,
    incidents: [],
    stops: [...SEEDED_DEMO_STOPS],
    simSnapshot: null,
  };
  private listeners = new Set<SyncListener>();
  private initialized = false;
  private bc: BroadcastChannel | null = null;
  private supabaseChannel: ReturnType<
    NonNullable<ReturnType<typeof getSupabaseClient>>['channel']
  > | null = null;

  public subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    if (!this.initialized && typeof window !== 'undefined') {
      this.init();
    }
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getState(): ClearwaySyncState {
    return this.state;
  }

  private emit() {
    for (const l of Array.from(this.listeners)) {
      l({ ...this.state });
    }
  }

  private loadLocalCache() {
    try {
      const rawInc = localStorage.getItem(LOCAL_INCIDENTS_KEY);
      if (rawInc) {
        this.state.incidents = JSON.parse(rawInc);
      }
      const rawStops = localStorage.getItem(LOCAL_STOPS_KEY);
      if (rawStops) {
        const parsed: RoadsideStopRecord[] = JSON.parse(rawStops);
        if (parsed.length > 0) this.state.stops = parsed;
      }
      const rawSim = localStorage.getItem(LOCAL_SIM_KEY);
      if (rawSim) {
        this.state.simSnapshot = JSON.parse(rawSim);
      }
    } catch {
      // Ignore storage parse failures
    }
  }

  private saveLocalCache() {
    try {
      localStorage.setItem(
        LOCAL_INCIDENTS_KEY,
        JSON.stringify(this.state.incidents)
      );
      localStorage.setItem(LOCAL_STOPS_KEY, JSON.stringify(this.state.stops));
      if (this.state.simSnapshot) {
        localStorage.setItem(
          LOCAL_SIM_KEY,
          JSON.stringify(this.state.simSnapshot)
        );
      }
    } catch {
      // Ignore quota errors
    }
  }

  private init() {
    this.initialized = true;
    this.loadLocalCache();

    const updateOnlineStatus = () => {
      if (!navigator.onLine) {
        this.state.status = 'offline';
        this.emit();
      } else {
        this.state.status = isSupabaseConfigured
          ? 'supabase-realtime'
          : 'local-channel';
        this.emit();
      }
    };

    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);

    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
      this.bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'incidents') {
          this.state.incidents = msg.payload;
          this.saveLocalCache();
          this.emit();
        } else if (msg.type === 'stops') {
          this.state.stops = msg.payload;
          this.saveLocalCache();
          this.emit();
        } else if (msg.type === 'sim_snapshot') {
          this.state.simSnapshot = msg.payload;
          if (msg.payload?.incidents) {
            this.mergeSimulatorIncidents(msg.payload.incidents);
          }
          this.saveLocalCache();
          this.emit();
        }
      };
    }

    const supabase = getSupabaseClient();
    if (!supabase) {
      this.state.status = navigator.onLine ? 'local-channel' : 'offline';
      this.emit();
      return;
    }

    // Hydrate from Supabase Postgres and subscribe to Realtime
    void this.connectSupabase(supabase);
  }

  private async connectSupabase(
    supabase: NonNullable<ReturnType<typeof getSupabaseClient>>
  ) {
    try {
      const [{ data: incRows, error: incErr }, { data: stopRows, error: stopErr }] =
        await Promise.all([
          supabase
            .from('clearway_incidents')
            .select('*')
            .order('last_abnormal_at', { ascending: false })
            .limit(100),
          supabase
            .from('clearway_stops')
            .select('*')
            .order('started_at', { ascending: false })
            .limit(200),
        ]);

      if (incErr || stopErr) {
        this.state.status = 'error';
        this.state.errorMessage =
          incErr?.message ?? stopErr?.message ?? 'Supabase query failed';
        this.emit();
      } else {
        if (incRows && incRows.length > 0) {
          this.state.incidents = (incRows as IncidentRow[]).map(rowToIncident);
        }
        if (stopRows && stopRows.length > 0) {
          this.state.stops = (stopRows as StopRow[]).map(rowToStop);
        } else {
          // Seed demo stops into Postgres if table is empty
          await supabase
            .from('clearway_stops')
            .upsert(SEEDED_DEMO_STOPS.map(stopToRow));
        }
        this.state.status = navigator.onLine ? 'supabase-realtime' : 'offline';
        this.state.errorMessage = null;
        this.saveLocalCache();
        this.emit();
      }

      const channel = supabase
        .channel('clearway-live')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'clearway_incidents' },
          (payload) => {
            if (payload.eventType === 'DELETE') {
              const oldId = (payload.old as { id?: string })?.id;
              if (oldId) {
                this.state.incidents = this.state.incidents.filter(
                  (i) => i.id !== oldId
                );
              }
            } else {
              const inc = rowToIncident(payload.new as IncidentRow);
              this.upsertLocalIncident(inc);
            }
            this.saveLocalCache();
            this.emit();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'clearway_stops' },
          (payload) => {
            if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
              const stop = rowToStop(payload.new as StopRow);
              const idx = this.state.stops.findIndex((s) => s.id === stop.id);
              if (idx >= 0) {
                this.state.stops[idx] = stop;
              } else {
                this.state.stops = [stop, ...this.state.stops];
              }
              this.saveLocalCache();
              this.emit();
            }
          }
        )
        .on('broadcast', { event: 'sim_snapshot' }, ({ payload }) => {
          const snap = payload as SimSnapshot;
          this.state.simSnapshot = snap;
          if (snap?.incidents) {
            this.mergeSimulatorIncidents(snap.incidents);
          }
          this.saveLocalCache();
          this.emit();
        })
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            this.state.status = navigator.onLine ? 'supabase-realtime' : 'offline';
            this.emit();
          }
        });

      this.supabaseChannel = channel;
    } catch (err) {
      this.state.status = 'error';
      this.state.errorMessage =
        err instanceof Error ? err.message : 'Realtime connection error';
      this.emit();
    }
  }

  private upsertLocalIncident(inc: Incident) {
    const idx = this.state.incidents.findIndex((x) => x.id === inc.id);
    if (idx >= 0) {
      const next = [...this.state.incidents];
      // Preserve manual operator Dispatched/Resolved status if local is newer
      next[idx] = inc;
      this.state.incidents = next;
    } else {
      this.state.incidents = [inc, ...this.state.incidents];
    }
  }

  private mergeSimulatorIncidents(simIncidents: Incident[]) {
    // Keep non-sim incidents (e.g., driver breakdowns) and replace/merge sim incidents
    const external = this.state.incidents.filter(
      (i) => i.classification === 'Breakdown'
    );
    const mergedMap = new Map<string, Incident>();
    for (const i of simIncidents) {
      const existing = this.state.incidents.find((x) => x.id === i.id);
      if (
        existing &&
        (existing.status === 'Dispatched' || existing.status === 'Resolved')
      ) {
        mergedMap.set(i.id, { ...i, status: existing.status });
      } else {
        mergedMap.set(i.id, i);
      }
    }
    for (const ext of external) {
      if (!mergedMap.has(ext.id)) mergedMap.set(ext.id, ext);
    }
    this.state.incidents = Array.from(mergedMap.values());
  }

  public async publishSimSnapshot(snapshot: SimSnapshot): Promise<void> {
    this.state.simSnapshot = snapshot;
    this.mergeSimulatorIncidents(snapshot.incidents);
    this.saveLocalCache();
    this.emit();

    this.bc?.postMessage({ type: 'sim_snapshot', payload: snapshot });

    const supabase = getSupabaseClient();
    if (supabase && navigator.onLine) {
      void this.supabaseChannel?.send({
        type: 'broadcast',
        event: 'sim_snapshot',
        payload: snapshot,
      });

      if (snapshot.incidents.length > 0) {
        const rows = snapshot.incidents.map(incidentToRow);
        await supabase.from('clearway_incidents').upsert(rows);
      }
    }
  }

  public async upsertIncident(incident: Incident): Promise<void> {
    this.upsertLocalIncident(incident);
    this.saveLocalCache();
    this.emit();

    this.bc?.postMessage({
      type: 'incidents',
      payload: this.state.incidents,
    });

    const supabase = getSupabaseClient();
    if (supabase && navigator.onLine) {
      await supabase
        .from('clearway_incidents')
        .upsert([incidentToRow(incident)]);
    }
  }

  public async updateIncidentStatus(
    incidentId: string,
    status: Incident['status']
  ): Promise<void> {
    const target = this.state.incidents.find((i) => i.id === incidentId);
    if (!target) return;
    const updated: Incident = {
      ...target,
      status,
      clearedAt:
        status === 'Resolved' || status === 'Cleared'
          ? Date.now()
          : target.clearedAt,
    };
    await this.upsertIncident(updated);
  }

  public async recordStop(stop: RoadsideStopRecord): Promise<void> {
    this.state.stops = [stop, ...this.state.stops];
    this.saveLocalCache();
    this.emit();

    this.bc?.postMessage({ type: 'stops', payload: this.state.stops });

    const supabase = getSupabaseClient();
    if (supabase && navigator.onLine) {
      await supabase.from('clearway_stops').upsert([stopToRow(stop)]);
    }
  }

  public async clearSimulatorIncidents(): Promise<void> {
    this.state.incidents = this.state.incidents.filter(
      (i) => i.classification === 'Breakdown'
    );
    this.state.simSnapshot = null;
    this.saveLocalCache();
    this.emit();

    this.bc?.postMessage({
      type: 'incidents',
      payload: this.state.incidents,
    });

    const supabase = getSupabaseClient();
    if (supabase && navigator.onLine) {
      await supabase
        .from('clearway_incidents')
        .delete()
        .neq('classification', 'Breakdown');
    }
  }
}

export const clearwaySync = new ClearwaySyncManager();
