import type { ItemSet, ItemSetItem } from './types.js';

export interface InventoryGroup { setId: number; items: string[]; collections?: number[] }
export interface InventoryCollection { setId: number; size: number; parents: number[] }
export interface InventoryGroups {
  version: 1;
  armorTriples: InventoryGroup[];
  armorPairs: InventoryGroup[];
  armorOther: InventoryGroup[];
  weaponSixes: InventoryGroup[];
  weaponFives: InventoryGroup[];
  weaponOther: InventoryGroup[];
  other: InventoryGroup[];
  collections?: InventoryCollection[];
}
export interface ArmorConflict {
  setId: number;
  name: string;
  kind: 'triple' | 'pair';
  candidates: { items: string[]; levels: number[]; rarities: string[] }[];
  selected: string[];
  reason: string;
}

const type = (item: ItemSetItem) => Number(String(item.id).split('-')[0]);
const idOrder = (a: ItemSetItem, b: ItemSetItem) => String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
const explicitCollection = (name: string) => /\b(?:code items?|(?:hard )?gold exclusives)\b/i.test(name);
const pluralCollection = (name: string) => /\bsets\b/i.test(name);

/** Build definitions from membership, never from item-name prefixes or catalog display order. */
export function prepareInventoryGroups(sets: readonly ItemSet[]) {
  const groups: InventoryGroups = { version: 1, armorTriples: [], armorPairs: [], armorOther: [], weaponSixes: [], weaponFives: [], weaponOther: [], other: [] };
  const conflicts: ArmorConflict[] = [];
  const excluded: { setId: number; name: string; reason: string }[] = [];
  const keys = ['armorTriples', 'armorPairs', 'armorOther', 'weaponSixes', 'weaponFives', 'weaponOther', 'other'] as const;
  const add = (key: typeof keys[number], set: ItemSet, items: ItemSetItem[]) => {
    if (items.length >= 2) groups[key].push({ setId: set.id, items: items.map((item) => String(item.id)) });
  };
  for (const set of [...sets].sort((a, b) => a.id - b.id)) {
    const items = [...new Map(set.items.map((item) => [String(item.id), item])).values()].sort(idOrder);
    const armor = [1, 2, 3].map((t) => items.filter((item) => type(item) === t));
    const multiple = armor.every((queue) => queue.length >= 2);
    const excludedReason = explicitCollection(set.name) ? 'Explicit collection'
      : /\bguide rewards\b/i.test(set.name) ? 'Guide Rewards collection'
      : /^fashionable set$/i.test(set.name) ? 'Fashionable collection'
      : pluralCollection(set.name) ? 'Plural Sets name' : multiple ? 'Multiple disjoint armor triples' : '';
    if (excludedReason) excluded.push({ setId: set.id, name: set.name, reason: excludedReason });
    if (!excludedReason) {
      const present = armor.filter((queue) => queue.length > 0);
      if (present.length >= 2) {
        const candidates = present.reduce<ItemSetItem[][]>((combinations, queue) => combinations.flatMap((prefix) => queue.map((item) => [...prefix, item])), [[]]);
        const triple = present.length === 3;
        const linear = candidates.filter(([a, b, c]) => !triple || a.requiredLevel - b.requiredLevel === b.requiredLevel - c.requiredLevel);
        let choices = candidates.length === 1 ? candidates : triple ? linear : candidates;
        // Pairs have no slope to compare: minimize the absolute level difference.
        if (!triple) {
          const distance = Math.min(...choices.map(([a, b]) => Math.abs(a.requiredLevel - b.requiredLevel)));
          choices = choices.filter(([a, b]) => Math.abs(a.requiredLevel - b.requiredLevel) === distance);
        }
        const uniform = choices.filter((candidate) => candidate.every((item) => item.rarity === candidate[0].rarity));
        if (choices.length > 1 && uniform.length) choices = uniform;
        const selected = choices[0] ?? [];
        add(triple ? 'armorTriples' : 'armorPairs', set, selected);
        if (candidates.length > 1) conflicts.push({
          setId: set.id, name: set.name, kind: triple ? 'triple' : 'pair',
          candidates: candidates.map((candidate) => ({ items: candidate.map((item) => String(item.id)), levels: candidate.map((item) => item.requiredLevel), rarities: candidate.map((item) => item.rarity) })),
          selected: selected.map((item) => String(item.id)),
          reason: !selected.length ? 'No linear triple; leave these armor pieces as fillers'
            : `${triple ? 'Linear levels' : 'Closest levels'}${uniform.length ? ', matching rarity' : ''}${choices.length > 1 ? ', numeric item ID tie-break' : ''}`,
        });
      } else if (present.length === 1) add('armorOther', set, present[0]);
      const weapons = items.filter((item) => type(item) === 0)
        .sort((a, b) => a.requiredLevel - b.requiredLevel || idOrder(a, b));
      add(weapons.length === 6 ? 'weaponSixes' : weapons.length === 5 ? 'weaponFives' : 'weaponOther', set, weapons);
    }
    // Same-type non-armor groups can deliberately come from plural collections.
    if (!explicitCollection(set.name)) for (const t of new Set(items.map(type))) {
      if (t !== 0 && (t < 1 || t > 3)) add('other', set, items.filter((item) => type(item) === t));
    }
  }
  // Identical memberships need only one definition; the lowest set ID is the stable tie-break.
  for (const key of keys) {
    const seen = new Set<string>();
    groups[key] = groups[key].filter((group) => {
      const signature = [...group.items].sort().join(',');
      if (seen.has(signature)) return false;
      seen.add(signature); return true;
    });
  }
  // Collections order existing models; they never become larger armor/weapon models.
  // Keep genuine families, including nested Guide Rewards, but not administrative lists.
  const collections: { setId: number; items: Set<string> }[] = [];
  const seenCollections = new Set<string>();
  const source = new Map(sets.map((set) => [set.id, set]));
  for (const entry of excluded) {
    if (entry.reason === 'Explicit collection' || entry.reason === 'Fashionable collection') continue;
    const items = new Set(source.get(entry.setId)!.items.map((item) => String(item.id)));
    const signature = [...items].sort().join(',');
    if (seenCollections.has(signature)) continue;
    seenCollections.add(signature); collections.push({ setId: entry.setId, items });
  }
  const contains = (parent: Set<string>, child: Set<string>) => parent.size > child.size && [...child].every((id) => parent.has(id));
  groups.collections = collections.map((collection) => {
    const supersets = collections.filter((parent) => contains(parent.items, collection.items));
    return { setId: collection.setId, size: collection.items.size,
      parents: supersets.filter((parent) => !supersets.some((middle) => contains(parent.items, middle.items))).map((parent) => parent.setId) };
  });
  for (const key of keys) for (const group of groups[key]) {
    const memberships = collections.filter((collection) => group.items.every((id) => collection.items.has(id))).map((collection) => collection.setId);
    if (memberships.length) group.collections = memberships;
  }
  return { groups, conflicts, excluded };
}
