import type { ItemIndexEntry } from './types';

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

export { loadItemTradeability as loadPlannerTradeability } from './itemTradeability';
