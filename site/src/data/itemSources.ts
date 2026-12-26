import { useEffect, useMemo, useState } from 'react';
import type { Item, ItemIndexEntry } from './types';
import { chunkFor, loadChunk } from './useEntity';

type SourceKind = NonNullable<ItemIndexEntry['sourceKinds']>[number];

export const ITEM_SOURCE_CATEGORIES: readonly { id: string; label: string; kinds: readonly SourceKind[] }[] = [
  { id: 'vendor', label: 'Vendor', kinds: ['vendor'] },
  { id: 'monster', label: 'Monster', kinds: ['mob'] },
  { id: 'mission', label: 'Mission', kinds: ['mission'] },
  { id: 'egg', label: 'Egg', kinds: ['egg'] },
  { id: 'racing', label: 'Racing', kinds: ['racing'] },
  { id: 'code', label: 'Code', kinds: ['code'] },
  { id: 'event', label: 'Event', kinds: ['event'] },
  { id: 'character-creation', label: 'Starter', kinds: ['character-creation'] },
];

/** Older indexes omit source kinds; reuse the same cached chunks as item details. */
export async function loadItemSources(build: string, items: readonly ItemIndexEntry[]): Promise<Map<string, readonly SourceKind[]>> {
  const sources = new Map<string, readonly SourceKind[]>(), chunks = new Map<number, ItemIndexEntry[]>();
  for (const item of items) {
    if (item.sourceKinds) { sources.set(item.id, item.sourceKinds); continue; }
    const chunk = chunkFor('items', item.id), values = chunks.get(chunk) ?? [];
    values.push(item); chunks.set(chunk, values);
  }
  await Promise.all([...chunks].map(async ([chunk, values]) => {
    const records = await loadChunk(build, 'items', chunk);
    for (const item of values) {
      const record = records[item.id] as Pick<Item, 'sources'> | undefined;
      if (!Array.isArray(record?.sources)) throw new Error('Could not load item sources.');
      sources.set(item.id, [...new Set(record.sources.map(source => source.kind))]);
    }
  }));
  return sources;
}

const emptySources: ReadonlyMap<string, readonly SourceKind[]> = new Map();

export function useItemSources(build: string, items: readonly ItemIndexEntry[]) {
  const [loaded, setLoaded] = useState<{ build: string; values: ReadonlyMap<string, readonly SourceKind[]> }>(() => ({ build, values: emptySources }));
  const [failure, setFailure] = useState<{ build: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const resolved = loaded.build === build ? loaded.values : emptySources;
  const missing = useMemo(() => items.filter(item => !item.sourceKinds && !resolved.has(item.id)), [items, resolved]);
  const values = useMemo(() => new Map(items.flatMap(item => {
    const value = item.sourceKinds ?? resolved.get(item.id);
    return value === undefined ? [] : [[item.id, value] as const];
  })), [items, resolved]);
  useEffect(() => {
    if (!missing.length) return;
    let active = true; setFailure(null);
    loadItemSources(build, missing).then(values => {
      if (active) setLoaded(previous => ({ build, values: new Map([...(previous.build === build ? previous.values : emptySources), ...values]) }));
    }).catch(() => {
      if (active) setFailure({ build, message: 'Could not load item sources.' });
    });
    return () => { active = false; };
  }, [build, missing, attempt]);
  const error = missing.length > 0 && failure?.build === build ? failure.message : null;
  return { values, loading: missing.length > 0 && !error, error, retry: () => { setFailure(null); setAttempt(value => value + 1); } };
}
