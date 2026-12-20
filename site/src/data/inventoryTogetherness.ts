import type { InventoryCollection } from './inventorySortGroups';

/** Order compatible tuples as families without merging their members or placement spans. */
export function orderTogether<T>(units: readonly T[], collections: readonly InventoryCollection[],
  memberships: (unit: T) => readonly number[], identity: (unit: T) => string,
  compare: (a: readonly T[], b: readonly T[]) => number): T[] {
  if (units.length < 2 || !collections.length) return [...units];
  const byId = new Map(collections.map((collection) => [collection.setId, collection]));
  const ancestors = new Map<number, Set<number>>();
  const parents = (id: number): Set<number> => {
    const cached = ancestors.get(id);
    if (cached) return cached;
    const result = new Set<number>();
    ancestors.set(id, result);
    for (const parent of byId.get(id)?.parents ?? []) {
      result.add(parent); parents(parent).forEach((ancestor) => result.add(ancestor));
    }
    return result;
  };
  const membershipSets = new Map(units.map((unit) => [unit, new Set(memberships(unit))]));
  const arrange = (values: readonly T[], allowed: readonly InventoryCollection[]): T[] => {
    let remaining = [...values];
    const nodes: { values: T[]; key: string }[] = [];
    for (;;) {
      let best: { collection: InventoryCollection; values: T[]; count: number } | null = null;
      for (const collection of allowed) {
        const members = remaining.filter((unit) => membershipSets.get(unit)!.has(collection.setId));
        // Extra copies of one outfit must not outweigh several different outfits.
        const count = new Set(members.map(identity)).size;
        if (count < 2) continue;
        if (!best || count > best.count || count === best.count && (collection.size < best.collection.size
          || collection.size === best.collection.size && collection.setId < best.collection.setId)) {
          best = { collection, values: members, count };
        }
      }
      if (!best) break;
      const selected = new Set(best.values), id = best.collection.setId;
      // Only real descendants can become subfamilies. Unrelated overlapping collections
      // cannot link two branches transitively into an accidental universal collection.
      const children = allowed.filter((collection) => parents(collection.setId).has(id));
      nodes.push({ values: arrange(best.values, children), key: `collection:${id}` });
      remaining = remaining.filter((unit) => !selected.has(unit));
    }
    if (!nodes.length) return [...values];
    remaining.forEach((unit) => nodes.push({ values: [unit], key: `unit:${identity(unit)}` }));
    nodes.sort((a, b) => compare(a.values, b.values) || a.key.localeCompare(b.key, undefined, { numeric: true }));
    return nodes.flatMap((node) => node.values);
  };
  return arrange(units, collections);
}
