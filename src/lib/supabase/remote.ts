// SyncRemote over Supabase tables `saved_trips` / `user_settings`
// (supabase/migrations/0001_accounts.sql). Maps app shapes ↔ snake_case rows.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { RemotePrefs, SyncRemote } from '@/db/sync';
import type { Departure, PollSeconds, SavedTrip, TripLeg, TripView } from '@/types';

type TripRow = {
  user_id: string;
  id: string;
  name: string;
  legs: TripLeg[];
  departure: Departure;
  default_view: TripView;
  sort_order: number;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  server_updated_at?: string;
};

type SettingsRow = {
  user_id: string;
  accent_color: string;
  poll_seconds: PollSeconds;
  favourite_route_ids: string[];
  updated_at: number;
};

const PAGE = 500;
/**
 * Re-read a few seconds before the cursor: a write that started just before
 * our last pull may commit just after it. Re-reading a row is harmless
 * (newest edit wins).
 */
const OVERLAP_MS = 5000;

/** Postgres timestamps carry microseconds; trim to ms so every browser parses them. */
export function parseTs(ts: string): number {
  return Date.parse(ts.replace(/(\.\d{3})\d+/, '$1'));
}

export function tripToRow(t: SavedTrip, userId: string): TripRow {
  return {
    user_id: userId,
    id: t.id,
    name: t.name,
    legs: t.legs,
    departure: t.departure,
    default_view: t.defaultView,
    sort_order: t.sortOrder,
    created_at: t.createdAt,
    updated_at: t.updatedAt,
    deleted_at: t.deletedAt ?? null,
  };
}

export function rowToTrip(r: TripRow): SavedTrip {
  const t: SavedTrip = {
    id: r.id,
    name: r.name,
    legs: r.legs,
    departure: r.departure,
    defaultView: r.default_view,
    sortOrder: Number(r.sort_order),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
  if (r.deleted_at != null) t.deletedAt = Number(r.deleted_at);
  return t;
}

export function supabaseRemote(sb: SupabaseClient, userId: string): SyncRemote {
  return {
    async pullTrips(cursor) {
      const trips: SavedTrip[] = [];
      let next = cursor ? new Date(parseTs(cursor) - OVERLAP_MS).toISOString() : undefined;
      for (;;) {
        let q = sb.from('saved_trips').select('*').eq('user_id', userId);
        if (next) q = q.gt('server_updated_at', next);
        const { data, error } = await q.order('server_updated_at').limit(PAGE);
        if (error) throw new Error(error.message);
        const rows = (data ?? []) as TripRow[];
        trips.push(...rows.map(rowToTrip));
        if (rows.length) next = rows[rows.length - 1].server_updated_at;
        if (rows.length < PAGE) break;
      }
      // Never move the cursor backwards (the overlap re-reads older rows).
      const newest = next && (!cursor || parseTs(next) > parseTs(cursor)) ? next : cursor;
      return { trips, cursor: newest };
    },

    async pushTrips(trips) {
      const { error } = await sb
        .from('saved_trips')
        .upsert(trips.map((t) => tripToRow(t, userId)), { onConflict: 'user_id,id' });
      if (error) throw new Error(error.message);
    },

    async pullPrefs() {
      const { data, error } = await sb.from('user_settings').select('*').eq('user_id', userId).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const r = data as SettingsRow;
      return {
        accentColor: r.accent_color,
        pollSeconds: r.poll_seconds,
        favouriteRouteIds: r.favourite_route_ids ?? [],
        updatedAt: Number(r.updated_at),
      };
    },

    async pushPrefs(p: RemotePrefs) {
      const row: SettingsRow = {
        user_id: userId,
        accent_color: p.accentColor,
        poll_seconds: p.pollSeconds,
        favourite_route_ids: p.favouriteRouteIds,
        updated_at: p.updatedAt,
      };
      const { error } = await sb.from('user_settings').upsert(row, { onConflict: 'user_id' });
      if (error) throw new Error(error.message);
    },
  };
}
