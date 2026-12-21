import type { ItemIndexEntry } from './types';
import { chunkFor, loadChunk } from './useEntity';

export interface PlannerDropSource {
  id: string;
  kind: 'monster' | 'racing';
  name: string;
  icon: string;
  level?: number;
  items: string[];
}

export interface PlannerDropChoice {
  id: string;
  name: string;
  icon: string;
  kind: 'drops';
  source: PlannerDropSource;
  items: string[];
}

export function plannerDropChoices(sources: PlannerDropSource[], items: ReadonlyMap<string, ItemIndexEntry>): PlannerDropChoice[] {
  return sources.flatMap((source) => {
    const ids = [...new Set(source.items)].filter((id) => items.has(id));
    return ids.length ? [{ id: `drops:${source.id}`, name: `${source.name} Drops`, icon: source.icon, kind: 'drops' as const, source, items: ids }] : [];
  });
}

export function describePlannerDrops(choice: PlannerDropChoice): string {
  return `${choice.source.kind === 'monster' ? 'Monster' : 'Racing'} drops${choice.source.level === undefined ? '' : ` Lv ${choice.source.level}`} ${choice.items.length} items`;
}

export interface PlannerItemFilters { levels: number[]; rarity: string; gender: string; tradeability: 'any' | 'tradeable' | 'untradeable' }
export const anyPlannerItemFilters: PlannerItemFilters = { levels: [], rarity: 'any', gender: 'any', tradeability: 'any' };

export function filterPlannerItems(items: readonly ItemIndexEntry[], filters: PlannerItemFilters, tradeability: ReadonlyMap<string, boolean> = new Map()): ItemIndexEntry[] {
  return items.filter((item) => (filters.levels.length === 0 || filters.levels.includes(item.requiredLevel))
    && (filters.rarity === 'any' || item.rarity === filters.rarity)
    && (filters.gender === 'any' || item.gender === (filters.gender === 'ungendered' ? 'Any' : filters.gender))
    && (filters.tradeability === 'any' || (tradeability.get(item.id) ?? item.tradeable) === (filters.tradeability === 'tradeable')));
}

/** Older search indexes omit tradeability; resolve it from the existing cached item chunks. */
export async function loadPlannerTradeability(build: string, items: readonly ItemIndexEntry[]): Promise<Map<string, boolean>> {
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
