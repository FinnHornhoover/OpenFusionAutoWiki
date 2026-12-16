import { plannerStorageTargets, type PlannerContainer, type PlannerState } from './inventoryPlanner';

export type SortBlock = 'armor' | 'weapons' | 'accessories' | 'vehicles' | 'other';
export type SortOrientation = 'horizontal' | 'vertical';
export type SortKey = 'level' | 'rarity' | 'name' | 'id';
export interface SortRule { key: SortKey; direction: 'ascending' | 'descending' }
export interface InventorySortOptions {
  blocks: { id: SortBlock; orientation: SortOrientation }[];
  primary: SortRule;
  secondary: SortRule;
}
export interface SortItem { id: string; name: string; typeId: number; requiredLevel: number; rarity: string }
export interface SortSet { id: number; items: readonly { id: string | number }[] }

export const sortBlockNames: Record<SortBlock, string> = {
  armor: 'Armor', weapons: 'Weapons', accessories: 'Accessories', vehicles: 'Vehicles', other: 'Other',
};
const blockIds = Object.keys(sortBlockNames) as SortBlock[];
const keys: SortKey[] = ['level', 'rarity', 'name', 'id'];

export function restoreSortOptions(value: unknown): InventorySortOptions {
  const saved = value && typeof value === 'object' ? value as Partial<InventorySortOptions> : {};
  const blocks: InventorySortOptions['blocks'] = [];
  if (Array.isArray(saved.blocks)) for (const block of saved.blocks) {
    if (block && blockIds.includes(block.id) && !blocks.some((entry) => entry.id === block.id)) {
      blocks.push({ id: block.id, orientation: block.orientation === 'vertical' ? 'vertical' : 'horizontal' });
    }
  }
  blockIds.forEach((id) => { if (!blocks.some((block) => block.id === id)) blocks.push({ id, orientation: 'horizontal' }); });
  const rule = (input: SortRule | undefined, fallback: SortKey): SortRule => ({
    key: input && keys.includes(input.key) ? input.key : fallback,
    direction: input?.direction === 'descending' ? 'descending' : 'ascending',
  });
  return { blocks, primary: rule(saved.primary, 'level'), secondary: rule(saved.secondary, 'rarity') };
}

type Member = { id: string; position: number };
type Unit = { members: Member[]; span: number; fixed: boolean; loose: boolean; weaponFive: boolean; phase: number };
type Family = { id: number; armor: boolean; weapons: string[] };
const rarityOrder = new Map(['Common', 'Uncommon', 'Rare', 'Ultra Rare', 'Amazing!'].map((name, index) => [name, index]));

function blockFor(type: number): SortBlock {
  if (type >= 1 && type <= 3) return 'armor';
  if (type === 0) return 'weapons';
  if (type >= 4 && type <= 6) return 'accessories';
  return type === 10 ? 'vehicles' : 'other';
}

/** Set-aware packing. Worn items and staging are deliberately outside the sortable storage. */
export function sortInventoryPlan(state: PlannerState, containers: readonly PlannerContainer[], items: ReadonlyMap<string, SortItem>, sets: readonly SortSet[], preferences: InventorySortOptions, area: string | 'all'): PlannerState {
  const options = restoreSortOptions(preferences);
  const targets = plannerStorageTargets(containers, area);
  if (!targets.length) throw new Error('Unknown sorting container.');
  const ids = targets.flatMap((container) => state.slots[container.id].filter((id): id is string => id !== null));
  if (!ids.length) return state;
  const type = (id: string) => items.get(id)?.typeId ?? Number(id.split('-')[0]);
  const compareId = (a: string, b: string) => {
    const [at, ai] = a.split('-').map(Number), [bt, bi] = b.split('-').map(Number);
    return at - bt || ai - bi || a.localeCompare(b);
  };
  const compareRule = (a: string, b: string, rule: SortRule) => {
    const first = items.get(a), second = items.get(b);
    let difference = 0;
    if (rule.key === 'level') difference = (first?.requiredLevel ?? Number.MAX_SAFE_INTEGER) - (second?.requiredLevel ?? Number.MAX_SAFE_INTEGER);
    else if (rule.key === 'rarity') difference = (rarityOrder.get(first?.rarity ?? '') ?? 99) - (rarityOrder.get(second?.rarity ?? '') ?? 99);
    else if (rule.key === 'name') difference = (first?.name ?? a).localeCompare(second?.name ?? b);
    else difference = compareId(a, b);
    return rule.direction === 'descending' ? -difference : difference;
  };
  const compare = (a: string, b: string) => compareRule(a, b, options.primary) || compareRule(a, b, options.secondary) || compareId(a, b);
  const families = new Map<string, Family>();
  for (const set of [...sets].sort((a, b) => a.id - b.id)) {
    const members = [...new Set(set.items.map((item) => String(item.id)))];
    const types = new Set(members.map(type));
    const family: Family = { id: set.id, armor: [1, 2, 3].every((id) => types.has(id)), weapons: members.filter((id) => type(id) === 0).sort(compare) };
    members.forEach((id) => { if (!families.has(id)) families.set(id, family); });
  }
  const grouped = new Map<SortBlock, string[]>(blockIds.map((id) => [id, []]));
  ids.forEach((id) => grouped.get(blockFor(type(id)))!.push(id));
  const sequence = (values: string[], length: number, phase = 0, loose = true): Unit[] => {
    const units: Unit[] = [];
    for (let start = 0; start < values.length; start += length) {
      const members = values.slice(start, start + length).map((id, position) => ({ id, position }));
      units.push({ members, span: members.length, fixed: false, loose, weaponFive: false, phase });
    }
    return units;
  };
  const makeUnits = (block: SortBlock, orientation: SortOrientation): Unit[] => {
    const values = grouped.get(block)!;
    if (block !== 'armor' && block !== 'weapons') {
      const ranks = new Map([4, 5, 6, 10, 9, 7].map((id, index) => [id, index]));
      const types = [...new Set(values.map(type))].sort((a, b) => (ranks.get(a) ?? 100 + a) - (ranks.get(b) ?? 100 + b));
      return types.flatMap((id, phase) => {
        const sameType = values.filter((value) => type(value) === id).sort(compare);
        const length = orientation === 'horizontal' ? 1
          : Math.min(Math.ceil(sameType.length / Math.max(...targets.map((target) => target.columns))), ...targets.map((target) => Math.floor(target.size / target.columns)));
        return sequence(sameType, Math.max(1, length), phase);
      });
    }
    const byFamily = new Map<number, string[]>();
    values.forEach((id) => {
      const family = families.get(id)?.id ?? Infinity;
      byFamily.set(family, [...(byFamily.get(family) ?? []), id]);
    });
    const priority = (values: string[]) => {
      const family = families.get(values[0]);
      return !family ? 2 : block === 'armor' ? (family.armor ? 0 : 1) : (family.weapons.length === 5 ? 0 : 1);
    };
    // A set's level is the requirement for its highest-level piece; use its highest rarity too.
    // These keys do not change with direction, so increasing/decreasing are consistent reversals.
    const familyRank = (values: string[]) => ({
      level: Math.max(...values.map((id) => items.get(id)?.requiredLevel ?? Number.MAX_SAFE_INTEGER)),
      rarity: Math.max(...values.map((id) => rarityOrder.get(items.get(id)?.rarity ?? '') ?? 99)),
      name: values.map((id) => items.get(id)?.name ?? id).sort((a, b) => a.localeCompare(b))[0],
      id: values.reduce((first, value) => compareId(value, first) < 0 ? value : first),
    });
    const compareFamily = (a: ReturnType<typeof familyRank>, b: ReturnType<typeof familyRank>, rule: SortRule) => {
      const difference = rule.key === 'level' || rule.key === 'rarity' ? a[rule.key] - b[rule.key]
        : rule.key === 'name' ? a.name.localeCompare(b.name) : compareId(a.id, b.id);
      return rule.direction === 'descending' ? -difference : difference;
    };
    const orderedFamilies = [...byFamily].map(([id, values]) => ({ id, values, rank: familyRank(values) }))
      .sort((a, b) => priority(a.values) - priority(b.values)
        || compareFamily(a.rank, b.rank, options.primary) || compareFamily(a.rank, b.rank, options.secondary) || a.id - b.id);
    const units = orderedFamilies.flatMap(({ values }) => {
      const family = families.get(values[0]);
      if (block === 'armor' && family?.armor) {
        const queues = [1, 2, 3].map((t) => values.filter((id) => type(id) === t).sort(compare));
        return Array.from({ length: Math.max(...queues.map((queue) => queue.length)) }, (_, index): Unit => ({
          members: queues.flatMap((queue, position) => queue[index] ? [{ id: queue[index], position }] : []), span: 3, fixed: true, loose: false, weaponFive: false, phase: 0,
        }));
      }
      if (block === 'weapons' && family?.weapons.length === 5) {
        const counts = new Map<string, number>();
        values.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
        return Array.from({ length: Math.max(...counts.values()) }, (_, index): Unit => ({
          members: family.weapons.flatMap((id, position) => (counts.get(id) ?? 0) > index ? [{ id, position }] : []), span: 5, fixed: true, loose: false, weaponFive: true, phase: 0,
        }));
      }
      const ordered = values.sort((a, b) => block === 'armor' ? type(a) - type(b) || compare(a, b) : compare(a, b));
      return sequence(ordered, block === 'armor' ? 3 : 5, family ? 1 : 2, !family);
    });
    if (block !== 'armor') return units;
    const complete = (unit: Unit) => unit.fixed && unit.members.length === 3;
    // Rank actual complete triplets, not the set definition or its spare pieces.
    // Even a family with a full triplet can also produce incomplete duplicate units.
    const triplets = units.filter(complete).map((unit) => ({
      unit, rank: familyRank(unit.members.map((member) => member.id)), family: families.get(unit.members[0].id)!.id,
    })).sort((a, b) => compareFamily(a.rank, b.rank, options.primary)
      || compareFamily(a.rank, b.rank, options.secondary) || a.family - b.family);
    return [...triplets.map(({ unit }) => unit), ...units.filter((unit) => !complete(unit))];
  };

  const blocks = options.blocks.map((block) => ({ ...block, units: makeUnits(block.id, block.orientation) }));
  let capacity = 0;
  const ranges = targets.map((container) => {
    const start = capacity;
    capacity += container.size;
    return { start, end: capacity, columns: container.columns };
  });
  type Range = typeof ranges[number];
  const cloneUnits = (units: Unit[]): Unit[] => units.map((unit) => ({ ...unit, members: unit.members.map((member) => ({ ...member })) }));
  const rangeAt = (index: number) => ranges.findIndex((range) => index < range.end);
  const candidate = (values: (string | null)[], reserved: ReadonlySet<number>, range: Range, span: number,
    orientation: SortOrientation, floor: number, limit = capacity): number[] | null => {
    for (let start = Math.max(floor, range.start); start < Math.min(range.end, limit); start++) {
      if (orientation === 'horizontal' && (start - range.start) % range.columns + span > range.columns) continue;
      const cells = Array.from({ length: span }, (_, i) => start + i * (orientation === 'horizontal' ? 1 : range.columns));
      if (cells.every((index) => index < range.end && index < limit && values[index] === null && !reserved.has(index))) return cells;
    }
    return null;
  };
  const preferred = (values: (string | null)[], reserved: ReadonlySet<number>, range: Range, unit: Unit,
    orientation: SortOrientation, floor: number, limit = capacity) => {
    let cells = candidate(values, reserved, range, unit.span, orientation, floor, limit);
    if (unit.weaponFive && orientation === 'horizontal') {
      const vertical = candidate(values, reserved, range, unit.span, 'vertical', floor, limit);
      if (vertical && (!cells || Math.floor((vertical[vertical.length - 1] - range.start) / range.columns)
        < Math.floor((cells[0] - range.start) / range.columns))) cells = vertical;
    }
    return cells;
  };
  const result = (values: (string | null)[]): PlannerState => {
    const slots = { ...state.slots };
    targets.forEach((container, index) => { slots[container.id] = values.slice(ranges[index].start, ranges[index].end); });
    return { ...state, slots };
  };

  const arrange = (allowBackfill: boolean): PlannerState | null => {
    const values = Array<string | null>(capacity).fill(null), reserved = new Set<number>();
    let frontier = 0;
    for (const block of blocks) {
      const units = cloneUnits(block.units);
      if (!units.length) continue;
      const blockStart = frontier, loosePositions = new Map<number, string>();
      let protectedEnd = blockStart, floor = blockStart, phase = units[0].phase, containerIndex = rangeAt(blockStart);
      reserved.clear();
      const put = (index: number, id: string, loose: boolean) => {
        values[index] = id; reserved.delete(index); frontier = Math.max(frontier, index + 1);
        if (loose) loosePositions.set(index, id);
        else protectedEnd = Math.max(protectedEnd, index + 1);
      };
      const backfill = (limit: number) => {
        for (let index = blockStart; index < limit; index++) {
          if (values[index] !== null) continue;
          let loose = units.length - 1;
          while (loose >= 0 && !units[loose].loose) loose--;
          if (loose < 0) return;
          const unit = units[loose], member = unit.members.pop()!;
          if (!unit.members.length) units.splice(loose, 1);
          else unit.span = unit.members.length;
          put(index, member.id, true);
        }
      };
      while (units.length) {
        if (containerIndex < 0 || containerIndex >= ranges.length) return null;
        if (units[0].phase !== phase) {
          if (allowBackfill) backfill(frontier);
          if (!units.length) break;
          phase = units[0].phase; floor = frontier;
        }
        const range = ranges[containerIndex], unit = units[0];
        let cells = preferred(values, reserved, range, unit, block.orientation, floor);
        let count = unit.members.length;
        // Loose sequences may continue across a short row or bank boundary in their normal order.
        if (!cells && unit.loose) {
          for (let span = unit.span - 1; span > 0 && !cells; span--) {
            cells = candidate(values, reserved, range, span, block.orientation, floor);
            if (cells) count = span;
          }
        }
        if (cells) {
          if (unit.fixed) {
            cells.forEach((index) => reserved.add(index));
            unit.members.forEach(({ id, position }) => put(cells![position], id, false));
            protectedEnd = Math.max(protectedEnd, cells[cells.length - 1] + 1);
            frontier = Math.max(frontier, protectedEnd);
            units.shift();
          } else {
            unit.members.slice(0, count).forEach(({ id }, index) => put(cells![index], id, unit.loose));
            unit.members.splice(0, count);
            if (!unit.members.length) units.shift();
            else { unit.span = unit.members.length; unit.members.forEach((member, index) => { member.position = index; }); }
            if (block.orientation === 'horizontal') floor = frontier;
          }
        } else {
          if (allowBackfill) backfill(range.end);
          if (!units.length) break;
          containerIndex++;
          if (containerIndex >= ranges.length) return null;
          floor = Math.max(floor, ranges[containerIndex].start);
          frontier = Math.max(frontier, ranges[containerIndex].start);
        }
      }
      if (allowBackfill && loosePositions.size) {
        // Reclaim only this supertype's loose tail. Earlier supertypes and grouped pieces are never touched.
        let tail = frontier - 1;
        for (let hole = blockStart; hole < tail; hole++) {
          if (values[hole] !== null) continue;
          while (tail > hole && !loosePositions.has(tail)) tail--;
          if (tail <= hole) break;
          values[hole] = loosePositions.get(tail)!; values[tail] = null;
          loosePositions.delete(tail); loosePositions.set(hole, values[hole]!); reserved.delete(hole); tail--;
        }
        frontier = Math.max(protectedEnd, blockStart, ...[...loosePositions.keys()].map((index) => index + 1));
      }
    }
    return result(values);
  };

  // Try every available bank before using any loose fillers, including fillers from the same supertype.
  const spacious = arrange(false);
  if (spacious) return spacious;
  const backfilled = arrange(true);
  if (backfilled) return backfilled;

  // If even same-supertype loose fillers cannot recover enough room, compact each block in its own
  // contiguous region. Keep whole tuple shapes if the entire block fits; otherwise retain head order.
  const values = Array<string | null>(capacity).fill(null), empty = new Set<number>();
  let start = 0;
  for (const block of blocks) {
    const count = block.units.reduce((total, unit) => total + unit.members.length, 0), end = start + count;
    if (end > capacity) throw new Error('Sorting capacity exceeded.');
    for (const original of block.units) {
      const unit = { ...original, span: original.members.length, members: original.members.map((member, position) => ({ ...member, position })) };
      let cells: number[] | null = null;
      for (const range of ranges) {
        if (range.end <= start || range.start >= end) continue;
        cells = preferred(values, empty, range, unit, block.orientation, start, end);
        if (cells) break;
      }
      if (cells) unit.members.forEach(({ id }, index) => { values[cells![index]] = id; });
      else {
        block.units.flatMap((entry) => entry.members).forEach((member, index) => { values[start + index] = member.id; });
        break;
      }
    }
    start = end;
  }
  return result(values);
}
