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
  rarity: string | null;
  items: string[];
}

const rarityNames: Record<string, string> = {
  Common: 'Commons', Uncommon: 'Uncommons', Rare: 'Rares', 'Ultra Rare': 'Ultra Rares',
};

export function plannerDropChoices(sources: PlannerDropSource[], items: ReadonlyMap<string, ItemIndexEntry>): PlannerDropChoice[] {
  return sources.flatMap((source) => {
    const ids = [...new Set(source.items)].filter((id) => items.has(id));
    if (!ids.length) return [];
    const rarities = new Map<string, string[]>();
    ids.forEach((id) => {
      const rarity = items.get(id)!.rarity;
      const group = rarities.get(rarity) ?? [];
      group.push(id); rarities.set(rarity, group);
    });
    const choice = (rarity: string | null, name: string, group: string[]): PlannerDropChoice => ({
      id: `drops:${source.id}:${rarity ?? 'all'}`, name: `${source.name} ${name}`, icon: source.icon, kind: 'drops', source, rarity, items: group,
    });
    return [choice(null, 'Drops', ids), ...[...rarities].map(([rarity, group]) => choice(rarity, rarityNames[rarity] ?? rarity, group))];
  });
}

export function describePlannerDrops(choice: PlannerDropChoice): string {
  return `${choice.source.kind === 'monster' ? 'Monster' : 'Racing'} drops${choice.source.level === undefined ? '' : ` Lv ${choice.source.level}`} ${choice.items.length} items`;
}

export function matchesPlannerDropRarity(choice: PlannerDropChoice, query: string): boolean {
  // A request for Rares should not also select Ultra Rares (or Commons, Uncommons).
  const rarity = query.toLowerCase().match(/\bultra\s+rares?\b|\buncommons?\b|\bcommons?\b|\brares?\b|\bamazing!?\b/)?.[0];
  return !rarity || choice.rarity?.toLowerCase().replace(/!$/, '') === rarity.replace(/s$/, '').replace(/\s+/g, ' ');
}
