import { useEffect, useMemo, useState } from 'react';
import type { ItemIndexEntry } from './types';
import { chunkFor, loadChunk } from './useEntity';

/** Older search indexes omit tradeability; resolve it from the existing cached item chunks. */
export async function loadItemTradeability(build: string, items: readonly ItemIndexEntry[]): Promise<Map<string, boolean>> {
  const tradeability = new Map<string, boolean>(), chunks = new Map<number, ItemIndexEntry[]>();
  for (const item of items) {
    if (typeof item.tradeable === 'boolean') { tradeability.set(item.id, item.tradeable); continue; }
    const chunk = chunkFor('items', item.id), values = chunks.get(chunk) ?? [];
    values.push(item); chunks.set(chunk, values);
  }
  await Promise.all([...chunks].map(async ([chunk, values]) => {
    const records = await loadChunk(build, 'items', chunk);
    for (const item of values) {
      const record = records[item.id] as { tradeable?: boolean } | undefined;
      if (typeof record?.tradeable !== 'boolean') throw new Error('Could not load item tradeability.');
      tradeability.set(item.id, record.tradeable);
    }
  }));
  return tradeability;
}

const emptyTradeability: ReadonlyMap<string, boolean> = new Map();

/** Resolve only requested legacy rows, retaining known flags as a planner's contents change. */
export function useItemTradeability(build: string, items: readonly ItemIndexEntry[], enabled = true) {
  const [loaded, setLoaded] = useState<{ build: string; values: ReadonlyMap<string, boolean> }>(() => ({ build, values: emptyTradeability }));
  const [failure, setFailure] = useState<{ build: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const resolved = loaded.build === build ? loaded.values : emptyTradeability;
  const missing = useMemo(() => items.filter(item => typeof item.tradeable !== 'boolean' && !resolved.has(item.id)), [items, resolved]);
  const values = useMemo(() => new Map(items.flatMap(item => {
    const value = typeof item.tradeable === 'boolean' ? item.tradeable : resolved.get(item.id);
    return value === undefined ? [] : [[item.id, value] as const];
  })), [items, resolved]);
  useEffect(() => {
    if (!enabled || !missing.length) return;
    let active = true; setFailure(null);
    loadItemTradeability(build, missing).then(values => {
      if (active) setLoaded(previous => ({ build, values: new Map([...(previous.build === build ? previous.values : emptyTradeability), ...values]) }));
    }).catch(() => {
      if (active) setFailure({ build, message: 'Could not load item tradeability.' });
    });
    return () => { active = false; };
  }, [build, enabled, missing, attempt]);
  const error = enabled && missing.length > 0 && failure?.build === build ? failure.message : null;
  return { values, loading: enabled && missing.length > 0 && !error, error, retry: () => { setFailure(null); setAttempt(value => value + 1); } };
}
