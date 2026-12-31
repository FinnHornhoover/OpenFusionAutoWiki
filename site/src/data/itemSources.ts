import { useEffect, useMemo, useState } from 'react';
import type { Code, Item, ItemIndexEntry, Npc } from './types';
import { chunkFor, loadChunk } from './useEntity';

type SourceKind = NonNullable<ItemIndexEntry['sourceKinds']>[number];

export const ITEM_SOURCE_CATEGORIES: readonly { id: string; label: string; kinds: readonly SourceKind[] }[] = [
  { id: 'vendor', label: 'Vendor', kinds: ['vendor'] },
  { id: 'monster', label: 'Monster', kinds: ['mob'] },
  { id: 'mission', label: 'Mission', kinds: ['mission'] },
  { id: 'egg', label: 'Egg', kinds: ['egg'] },
  { id: 'racing', label: 'Racing', kinds: ['racing'] },
  { id: 'code', label: 'Code', kinds: ['code'] },
  { id: 'crafting', label: 'Crafting', kinds: ['crafting'] },
  { id: 'event', label: 'Event', kinds: ['event'] },
  { id: 'character-creation', label: 'Starter', kinds: ['character-creation'] },
];

// Older hints include crate contents as vendor/code rewards. Check those against the direct lists.
function indexSourceKinds(item: ItemIndexEntry): readonly SourceKind[] | undefined {
  return item.sourceKinds?.some(kind => kind === 'vendor' || kind === 'code') ? undefined : item.sourceKinds;
}

/** Older indexes omit source kinds; reuse the same cached chunks as item details. */
export async function loadItemSources(build: string, items: readonly ItemIndexEntry[]): Promise<Map<string, readonly SourceKind[]>> {
  const sources = new Map<string, readonly SourceKind[]>(), chunks = new Map<number, ItemIndexEntry[]>();
  const recordsById = new Map<string, Pick<Item, 'sources'>>();
  for (const item of items) {
    const kinds = indexSourceKinds(item);
    if (kinds) { sources.set(item.id, kinds); continue; }
    const chunk = chunkFor('items', item.id), values = chunks.get(chunk) ?? [];
    values.push(item); chunks.set(chunk, values);
  }
  await Promise.all([...chunks].map(async ([chunk, values]) => {
    const records = await loadChunk(build, 'items', chunk);
    for (const item of values) {
      const record = records[item.id] as Pick<Item, 'sources'> | undefined;
      if (!Array.isArray(record?.sources)) throw new Error('Could not load item sources.');
      recordsById.set(item.id, record);
    }
  }));
  const vendorIds = new Set([...recordsById.values()].flatMap(item => item.sources.flatMap(source => source.kind === 'vendor' ? [String(source.npc.id)] : [])));
  const vendorChunks = new Set([...vendorIds].map(id => chunkFor('npcs', id)));
  const hasCodes = [...recordsById.values()].some(item => item.sources.some(source => source.kind === 'code'));
  const [npcs, codes] = await Promise.all([
    Promise.all([...vendorChunks].map(chunk => loadChunk(build, 'npcs', chunk))),
    hasCodes ? loadChunk(build, 'codes', 0) : Promise.resolve({}),
  ]);
  const npcRecords = Object.assign({}, ...npcs) as Record<string, Pick<Npc, 'vendorItems'> | undefined>;
  const vendorItems = new Map<string, Set<string>>();
  for (const id of vendorIds) {
    const npc = npcRecords[id];
    if (!Array.isArray(npc?.vendorItems)) throw new Error('Could not load vendor items.');
    vendorItems.set(id, new Set(npc.vendorItems.map(item => String(item.ref.id))));
  }
  const codeItems = new Map(Object.entries(codes).map(([code, record]) => [code, new Set((record as Code).items.map(item => String(item.ref.id)))]));
  for (const [id, item] of recordsById) {
    sources.set(id, [...new Set(item.sources.filter(source =>
      (source.kind !== 'vendor' || vendorItems.get(String(source.npc.id))?.has(id))
      && (source.kind !== 'code' || codeItems.get(String(source.ref.id))?.has(id)),
    ).map(source => source.kind))]);
  }
  return sources;
}

const emptySources: ReadonlyMap<string, readonly SourceKind[]> = new Map();

export function useItemSources(build: string, items: readonly ItemIndexEntry[]) {
  const [loaded, setLoaded] = useState<{ build: string; values: ReadonlyMap<string, readonly SourceKind[]> }>(() => ({ build, values: emptySources }));
  const [failure, setFailure] = useState<{ build: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const resolved = loaded.build === build ? loaded.values : emptySources;
  const missing = useMemo(() => items.filter(item => !indexSourceKinds(item) && !resolved.has(item.id)), [items, resolved]);
  const values = useMemo(() => new Map(items.flatMap(item => {
    const value = resolved.get(item.id) ?? indexSourceKinds(item);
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
