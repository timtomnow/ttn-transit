// Anonymous usage queue + bookkeeping (Phase 10B). Only lib/analytics.ts and
// a few hooks use this; components go through those.

import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './schema';
import { MAX_COUNT, type UsageEvent } from '@/data/usageEvents';
import { usageKey } from '@/lib/usage/events';
import type { UsageQueued, UsageState } from '@/types';

export async function getUsageState(): Promise<UsageState> {
  return (await db.usageState.get('state')) ?? { id: 'state' };
}

export async function updateUsageState(patch: Partial<Omit<UsageState, 'id'>>): Promise<void> {
  await db.transaction('rw', db.usageState, async () => {
    await db.usageState.put({ ...(await getUsageState()), ...patch, id: 'state' });
  });
}

/** Reactive: has the admin logged in on this device? */
export function useAdminDevice(): boolean {
  return useLiveQuery(async () => (await getUsageState()).adminDevice === true, []) ?? false;
}

/** Add events to the queue, merging repeats (same key) into one count. */
export async function enqueueUsage(events: UsageEvent[]): Promise<void> {
  if (!events.length) return;
  await db.transaction('rw', db.usageQueue, async () => {
    for (const ev of events) {
      const key = usageKey(ev);
      const cur = await db.usageQueue.get(key);
      await db.usageQueue.put({ ...ev, key, n: Math.min(MAX_COUNT, (cur?.n ?? 0) + ev.n) });
    }
  });
}

export async function peekUsage(limit: number): Promise<UsageQueued[]> {
  return db.usageQueue.limit(limit).toArray();
}

export async function usageQueueSize(): Promise<number> {
  return db.usageQueue.count();
}

/**
 * Remove events after they were sent. If more of the same event were
 * counted meanwhile, only the sent amount is taken off.
 */
export async function ackUsage(sent: UsageQueued[]): Promise<void> {
  await db.transaction('rw', db.usageQueue, async () => {
    for (const s of sent) {
      const cur = await db.usageQueue.get(s.key);
      if (!cur) continue;
      if (cur.n <= s.n) await db.usageQueue.delete(s.key);
      else await db.usageQueue.put({ ...cur, n: cur.n - s.n });
    }
  });
}

export async function dropUsage(keys: string[]): Promise<void> {
  await db.usageQueue.bulkDelete(keys);
}

export async function clearUsageQueue(): Promise<void> {
  await db.usageQueue.clear();
}
