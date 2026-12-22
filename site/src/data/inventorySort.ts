import { plannerAppearanceId, plannerStorageTargets, reorderPlannerItems, type PlannerContainer, type PlannerState } from './inventoryPlanner';
import type { InventoryGroup, InventoryGroups } from './inventorySortGroups';
import { orderTogether } from './inventoryTogetherness';
import { chooseInventoryGroups, compareSortScores, inventoryTailGroup, searchInventoryLayouts, type InventoryLayout, type LayoutAttempt, type LayoutBranch } from './inventorySortSearch';

export type SortBlock = 'armor' | 'weapons' | 'accessories' | 'vehicles' | 'other';
export type SortOrientation = 'horizontal' | 'vertical';
export type SortKey = 'level' | 'rarity' | 'name' | 'id';
export interface SortRule { key: SortKey; direction: 'ascending' | 'descending' }
export interface InventorySortOptions {
  blocks: { id: SortBlock; orientation: SortOrientation }[];
  primary: SortRule;
  secondary: SortRule;
  leaveSpaceForMissing: boolean;
}
export interface SortItem { id: string; name: string; typeId: number; requiredLevel: number; rarity: string; weaponType?: string; displayType?: string }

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
  return { blocks, primary: rule(saved.primary, 'level'), secondary: rule(saved.secondary, 'rarity'), leaveSpaceForMissing: saved.leaveSpaceForMissing === true };
}

type Member = { id: string; position: number };
type Kind = 'armorTuple' | 'armorOther' | 'weapon' | 'other' | 'loose';
type Unit = { members: Member[]; span: number; loose: boolean; kind: Kind; setId: number; phase: number; collections?: readonly number[]; model?: string; order?: number };
const rarityOrder = new Map(['Common', 'Uncommon', 'Rare', 'Ultra Rare', 'Amazing!'].map((name, index) => [name, index]));
const typeOrder = [4, 5, 6, 10, 9, 7];
const typeRank = (type: number) => typeOrder.includes(type) ? typeOrder.indexOf(type) : typeOrder.length + type;
const weaponSubtypeOrder = ['thrown', 'pistol', 'rifle', 'shattergun', 'rocket', 'melee'];

function blockFor(type: number): SortBlock {
  if (type >= 1 && type <= 3) return 'armor';
  if (type === 0) return 'weapons';
  if (type >= 4 && type <= 6) return 'accessories';
  return type === 10 ? 'vehicles' : 'other';
}

/** Pack prepared sequences. Staging and worn items remain outside sortable storage. */
export function sortInventoryPlan(state: PlannerState, containers: readonly PlannerContainer[], items: ReadonlyMap<string, SortItem>, groups: InventoryGroups, preferences: InventorySortOptions, area: string | 'all'): PlannerState {
  const options = restoreSortOptions(preferences);
  const targets = plannerStorageTargets(containers, area);
  if (!targets.length) throw new Error('Unknown sorting container.');
  const ids = targets.flatMap((container) => state.slots[container.id]
    .map((_, index) => plannerAppearanceId(state, container.id, index)).filter((id): id is string => id !== null));
  if (!ids.length) return state;
  const type = (id: string) => items.get(id)?.typeId ?? Number(id.split('-')[0]);
  const subtypeCache = new Map<string, string>();
  const subtype = (id: string) => {
    const cached = subtypeCache.get(id);
    if (cached !== undefined) return cached;
    const item = items.get(id);
    const label = [item?.weaponType, item?.displayType].map((value) => value?.trim().toLowerCase())
      .find((value) => value && value !== 'none' && value !== 'weapon') ?? '';
    subtypeCache.set(id, label); return label;
  };
  const compareSubtype = (a: string, b: string) => {
    const first = subtype(a), second = subtype(b);
    const rank = (label: string) => weaponSubtypeOrder.includes(label) ? weaponSubtypeOrder.indexOf(label) : weaponSubtypeOrder.length;
    return rank(first) - rank(second) || first.localeCompare(second);
  };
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
  // Rank only present members: an absent high-level variant cannot move a partial group.
  const rank = (unit: Unit) => {
    const members = unit.members.map((member) => member.id);
    return {
      level: Math.max(...members.map((id) => items.get(id)?.requiredLevel ?? Number.MAX_SAFE_INTEGER)),
      rarity: Math.max(...members.map((id) => rarityOrder.get(items.get(id)?.rarity ?? '') ?? 99)),
      name: members.map((id) => items.get(id)?.name ?? id).sort((a, b) => a.localeCompare(b))[0],
      id: members.reduce((first, id) => compareId(id, first) < 0 ? id : first),
    };
  };
  const compareRank = (a: ReturnType<typeof rank>, b: ReturnType<typeof rank>, rule: SortRule) => {
    const difference = rule.key === 'level' || rule.key === 'rarity' ? a[rule.key] - b[rule.key]
      : rule.key === 'name' ? a.name.localeCompare(b.name) : compareId(a.id, b.id);
    return rule.direction === 'descending' ? -difference : difference;
  };
  const priority = (unit: Unit, block: SortBlock) => {
    if (block === 'armor') return unit.kind === 'armorTuple' ? 3 - unit.span : 2;
    if (block === 'weapons') return unit.span === 6 ? 0 : unit.span === 5 ? 1 : 2;
    if (unit.loose) return 100;
    return 0;
  };
  const compareStructure = (a: Unit, b: Unit, block: SortBlock) => a.phase - b.phase || priority(a, block) - priority(b, block)
    || (block !== 'armor' && !(block === 'weapons' && priority(a, block) === 2) ? b.span - a.span : 0);
  const compareRemainderType = (a: Unit, b: Unit, block: SortBlock) => {
    if (block === 'armor' && a.kind !== 'armorTuple' && b.kind !== 'armorTuple') return type(a.members[0].id) - type(b.members[0].id);
    if (block === 'weapons' && a.span !== 5 && a.span !== 6 && b.span !== 5 && b.span !== 6) return compareSubtype(a.members[0].id, b.members[0].id);
    return 0;
  };
  const compareRemainderShape = (a: Unit, b: Unit, block: SortBlock) => (block === 'armor' || block === 'weapons') && priority(a, block) === 2
    ? Number(a.loose) - Number(b.loose) || (block === 'weapons' ? b.span - a.span : 0) : 0;
  const compareUnits = (a: Unit, b: Unit, block: SortBlock) => compareStructure(a, b, block)
    || compareRemainderType(a, b, block)
    || compareRemainderShape(a, b, block)
    || compareRank(rank(a), rank(b), options.primary) || compareRank(rank(a), rank(b), options.secondary) || a.setId - b.setId
    || compareId(rank(a).id, rank(b).id);

  const makeUnits = (block: SortBlock): Unit[] => {
    const values = ids.filter((id) => blockFor(type(id)) === block), counts = new Map<string, number>();
    values.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
    const definitions: { group: InventoryGroup; kind: Kind }[] = block === 'armor'
      ? [...groups.armorTriples.map((group) => ({ group, kind: 'armorTuple' as const })), ...groups.armorPairs.map((group) => ({ group, kind: 'armorTuple' as const })), ...groups.armorOther.map((group) => ({ group, kind: 'armorOther' as const }))]
      : block === 'weapons' ? [...groups.weaponSixes, ...groups.weaponFives, ...groups.weaponOther].map((group) => ({ group, kind: 'weapon' as const }))
        : groups.other.filter((group) => blockFor(type(group.items[0])) === block).map((group) => ({ group, kind: 'other' as const }));
    const prepared = definitions.map(({ group, kind }) => ({ group, kind, ordered: kind === 'armorTuple' ? group.items : [...group.items].sort(compare),
      typed: kind === 'weapon' ? [...group.items].sort((a, b) => compareSubtype(a, b) || compare(a, b)) : group.items }));
    const unitFor = ({ group, kind, ordered, typed }: typeof prepared[number]): Unit | null => {
      let present = ordered.flatMap((id, position) => (counts.get(id) ?? 0) > 0 ? [{ id, position }] : []);
      if (!present.length) return null;
      if (present.length === 1 && !options.leaveSpaceForMissing) return null;
      const span = options.leaveSpaceForMissing ? ordered.length : present.length;
      if (kind === 'weapon' && span !== 5 && span !== 6) {
        present = typed.flatMap((id, position) => (counts.get(id) ?? 0) > 0 ? [{ id, position }] : []);
      }
      const loose = span === 1;
      return { members: options.leaveSpaceForMissing ? present : present.map((member, position) => ({ ...member, position })),
        span, kind: loose ? 'loose' : kind, loose, setId: group.setId, collections: group.collections, model: group.items.join(','),
        phase: block === 'armor' || block === 'weapons' ? 0 : typeRank(type(present[0].id)) };
    };
    const maxGroupSpan = Math.max(2, ...prepared.map((entry) => entry.ordered.length));
    const groupingScore = (units: readonly Unit[]): number[] => {
      const full = (span: number) => units.filter((unit) => unit.span === span && unit.members.length === span
        && (block !== 'armor' || unit.kind === 'armorTuple')).length;
      const familyModels = new Map<number, Set<string>>();
      for (const unit of units) for (const id of unit.collections ?? []) {
        const models = familyModels.get(id) ?? new Set<string>(); models.add(unit.model!); familyModels.set(id, models);
      }
      const families = [...familyModels.values()].reduce((sum, models) => sum + models.size * (models.size - 1) / 2, 0);
      const missing = units.reduce((sum, unit) => sum + unit.span - unit.members.length, 0);
      const coverage = units.reduce((sum, unit) => sum + unit.members.length, 0);
      const structure = block === 'armor' ? [-full(3), -full(2)] : block === 'weapons' ? [-full(6), -full(5)]
        : Array.from({ length: maxGroupSpan - 1 }, (_, index) => -units.filter((unit) => unit.span === maxGroupSpan - index).length);
      return [...structure, missing, -coverage, -families];
    };
    const comparePlans = (a: readonly Unit[], b: readonly Unit[]) => {
      const score = compareSortScores(groupingScore(a), groupingScore(b)); if (score) return score;
      const first = [...a].sort((a, b) => compareUnits(a, b, block)), second = [...b].sort((a, b) => compareUnits(a, b, block));
      for (let index = 0; index < Math.min(first.length, second.length); index++) {
        const difference = compareUnits(first[index], second[index], block); if (difference) return difference;
      }
      return first.length - second.length;
    };
    const units = chooseInventoryGroups({ models: prepared, counts, modelItems: (entry) => entry.group.items, makeUnit: unitFor,
      unitItems: (unit) => unit.members.map((member) => member.id), compareUnits: (a, b) => compareUnits(a, b, block), comparePlans });
    for (const [id, count] of counts) for (let i = 0; i < count; i++) units.push({
      members: [{ id, position: 0 }], span: 1, kind: 'loose', loose: true, setId: Infinity,
      phase: block === 'armor' || block === 'weapons' ? 0 : typeRank(type(id)),
    });
    units.sort((a, b) => compareUnits(a, b, block));
    const ordered: Unit[] = [];
    for (let start = 0; start < units.length;) {
      let end = start + 1;
      while (end < units.length && compareStructure(units[start], units[end], block) === 0) end++;
      ordered.push(...orderTogether(units.slice(start, end), groups.collections ?? [], (unit) => unit.collections ?? [],
        // Each child is already ordered recursively. Its leading tuple is the next
        // available alternative under the selected directions, including rarity ties.
        (unit) => unit.model ?? unit.members[0].id, (a, b) => compareUnits(a[0], b[0], block)));
      start = end;
    }
    return ordered;
  };
  const blocks = options.blocks.map((block) => ({ ...block, units: makeUnits(block.id).map((unit, order) => ({ ...unit, order })) }));
  let capacity = 0;
  const ranges = targets.map((container) => {
    const start = capacity; capacity += container.size;
    return { start, end: capacity, columns: container.columns };
  });
  type Range = typeof ranges[number];
  const cloneUnits = (units: Unit[]) => units.map((unit) => ({ ...unit, members: unit.members.map((member) => ({ ...member })) }));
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
  // Rectangular prefixes stay connected, including oversized lines such as Ace jackets or
  // six weapons in a five-column inventory. Never cross a container boundary.
  const adjacent = (values: (string | null)[], reserved: ReadonlySet<number>, range: Range, span: number,
    orientation: SortOrientation, floor: number, limit: number): number[] | null => {
    const widths = Array.from({ length: range.columns }, (_, i) => orientation === 'horizontal' ? range.columns - i : i + 1);
    for (let start = Math.max(floor, range.start); start < Math.min(range.end, limit); start++) for (const width of widths) {
      if ((start - range.start) % range.columns + width > range.columns) continue;
      const cells = Array.from({ length: span }, (_, i) => start + Math.floor(i / width) * range.columns + i % width);
      if (cells.every((index) => index < range.end && index < limit && values[index] === null && !reserved.has(index))) return cells;
    }
    return null;
  };
  const preferred = (values: (string | null)[], reserved: ReadonlySet<number>, range: Range, unit: Unit,
    orientation: SortOrientation, floor: number, limit = capacity, weaponBandRows = 5) => {
    const itemBlock = blockFor(type(unit.members[0].id));
    if (itemBlock !== 'armor' && itemBlock !== 'weapons') {
      // Keep ordinary groups consecutive, wrapping rows instead of extending a thin line.
      // Vertical mode changes member order within that compact footprint.
      const cells: number[] = [];
      for (let index = Math.max(floor, range.start); index < Math.min(range.end, limit) && cells.length < unit.span; index++) {
        if (values[index] === null && !reserved.has(index)) cells.push(index);
      }
      if (cells.length !== unit.span) return null;
      return orientation === 'horizontal' ? cells : cells.sort((a, b) => (a - range.start) % range.columns - (b - range.start) % range.columns || a - b);
    }
    if (unit.loose && orientation === 'vertical' && (itemBlock === 'armor' || itemBlock === 'weapons')) {
      // Loose items continue down bands beside the placed groups, skipping reserved members.
      const bandRows = itemBlock === 'armor' ? 3 : weaponBandRows;
      const first = Math.max(floor, range.start), end = Math.min(range.end, limit);
      const firstRow = Math.floor((first - range.start) / range.columns), rows = Math.ceil((end - range.start) / range.columns);
      for (let row = firstRow; row < rows; row += bandRows) for (let column = 0; column < range.columns; column++) for (let offset = 0; offset < bandRows; offset++) {
        const index = range.start + (row + offset) * range.columns + column;
        if (index >= first && index < end && values[index] === null && !reserved.has(index)) return [index];
      }
      return null;
    }
    if (unit.kind === 'weapon' && orientation === 'horizontal' && unit.span > range.columns) {
      return adjacent(values, reserved, range, unit.span, orientation, floor, limit);
    }
    let cells = candidate(values, reserved, range, unit.span, orientation, floor, limit);
    const alternate = orientation === 'horizontal' && (unit.kind === 'weapon' || unit.kind === 'armorTuple' && range.columns === 5);
    if (alternate) {
      const vertical = candidate(values, reserved, range, unit.span, 'vertical', floor, limit);
      if (vertical && (!cells || Math.floor((vertical[vertical.length - 1] - range.start) / range.columns)
        < Math.floor((cells[0] - range.start) / range.columns))) cells = vertical;
    }
    if (!cells && unit.kind === 'armorOther') {
      cells = adjacent(values, reserved, range, unit.span, orientation, floor, limit);
    }
    return cells;
  };
  const result = (values: (string | null)[]): PlannerState => {
    const slots = { ...state.slots };
    targets.forEach((container, index) => { slots[container.id] = values.slice(ranges[index].start, ranges[index].end); });
    return reorderPlannerItems(state, slots, targets.map((container) => container.id));
  };

  type Placement = { block: SortBlock; unit: Unit; cells: number[] };
  const layout = (values: (string | null)[], placements: Placement[], missing: ReadonlySet<number>, tier: number, shapePenalty: number): InventoryLayout => {
    const buckets = new Map<string, Placement[]>();
    for (const placed of placements) {
      if (placed.unit.loose) continue;
      const { block, unit } = placed;
      const span = block !== 'armor' && !(block === 'weapons' && priority(unit, block) === 2) ? unit.span : 0;
      const key = `${block}:${unit.phase}:${priority(unit, block)}:${span}`, bucket = buckets.get(key) ?? [];
      bucket.push(placed); buckets.set(key, bucket);
    }
    let familyBreaks = 0, orderPenalty = 0;
    for (const bucket of buckets.values()) {
      const families = new Map<number, { models: Set<string>; runs: number; last: number }>();
      bucket.forEach(({ unit, cells }, index) => {
        for (const id of unit.collections ?? []) {
          const family = families.get(id) ?? { models: new Set<string>(), runs: 0, last: -2 };
          if (family.last !== index - 1) family.runs++;
          family.models.add(unit.model!); family.last = index; families.set(id, family);
        }
        for (let previous = 0; previous < index; previous++) {
          if (bucket[previous].unit.order! > unit.order!) orderPenalty++;
          const other = bucket[previous].cells, stride = cells[1] - cells[0];
          if (stride > 0 && other.length === cells.length && other.every((cell, i) => !i || cell - other[i - 1] === stride)
            && cells.every((cell, i) => !i || cell - cells[i - 1] === stride) && other[0] > cells[0]) orderPenalty++;
        }
      });
      families.forEach((family) => { if (family.models.size > 1) familyBreaks += family.runs - 1; });
    }
    let last = values.length;
    while (last && values[last - 1] === null) last--;
    const brokenSpaces = [...missing].filter((index) => values[index] !== null).length;
    const gaps = values.slice(0, last).filter((id, index) => id === null && !missing.has(index)).length;
    return { values, score: [tier, brokenSpaces, shapePenalty, familyBreaks, orderPenalty, last, gaps] };
  };

  const arrange = (allowBackfill: boolean, choices: readonly number[] = [], explore = false): LayoutAttempt => {
    const branches: LayoutBranch[] = [], path: number[] = [], placements: Placement[] = [], missing = new Set<number>();
    let shapePenalty = 0;
    const fail = (): LayoutAttempt => ({ layout: null, branches });
    const values = Array<string | null>(capacity).fill(null), reserved = new Set<number>();
    let frontier = 0;
    for (const block of blocks) {
      const units = cloneUnits(block.units);
      if (!units.length) continue;
      const blockStart = frontier, loosePositions = new Map<number, string>();
      const continueWithinBlock = block.id === 'weapons' || block.id === 'armor' && block.orientation === 'vertical';
      const placedWeaponRows = new Map<number, number>(), looseWeaponRows = new Map<number, number>();
      let protectedEnd = blockStart, floor = blockStart, phase = units[0].phase, containerIndex = rangeAt(blockStart), looseStarted = false;
      reserved.clear();
      const put = (index: number, id: string, loose: boolean) => {
        values[index] = id; reserved.delete(index); frontier = Math.max(frontier, index + 1);
        if (loose) loosePositions.set(index, id);
        else protectedEnd = Math.max(protectedEnd, index + 1);
      };
      const backfill = (limit: number) => {
        for (let index = floor; index < limit; index++) {
          if (values[index] !== null) continue;
          let loose = units.length - 1;
          while (loose >= 0 && (!units[loose].loose || units[loose].phase !== phase)) loose--;
          if (loose < 0) return;
          const unit = units.splice(loose, 1)[0]; put(index, unit.members[0].id, true);
        }
      };
      while (units.length) {
        if (containerIndex < 0 || containerIndex >= ranges.length) return fail();
        if (units[0].phase !== phase) {
          if (allowBackfill) backfill(frontier);
          if (!units.length) break;
          phase = units[0].phase; floor = frontier; looseStarted = false;
        }
        const range = ranges[containerIndex];
        // Inventory's five columns favor complete five-tuples over adjacent six-tuples.
        if (block.id === 'weapons' && block.orientation === 'horizontal' && range.columns === 5) {
          const five = units.findIndex((unit) => unit.span === 5);
          if (five > 0) units.unshift(units.splice(five, 1)[0]);
        }
        if (units[0].loose && !looseStarted) {
          if (allowBackfill) backfill(frontier);
          if (!units.length) break;
          if (units[0].phase !== phase) continue;
          looseStarted = true;
          if (!continueWithinBlock) floor = frontier;
        }
        let selected = 0, unit = units[0];
        if (unit.loose && block.id === 'weapons' && block.orientation === 'vertical' && !looseWeaponRows.has(range.start)) {
          // Freeze the height at the first loose item so later subtype groups cannot change its traversal order.
          looseWeaponRows.set(range.start, placedWeaponRows.get(range.start) ?? 5);
        }
        const weaponBandRows = looseWeaponRows.get(range.start) ?? placedWeaponRows.get(range.start) ?? 5;
        let cells = preferred(values, reserved, range, unit, block.orientation, floor, capacity, weaponBandRows);
        const blocked = !cells;
        const fits: { selected: number; unit: Unit; cells: number[]; penalty: number }[] = [];
        if (cells) fits.push({ selected, unit, cells, penalty: 0 });
        // Fit remaining smaller groups into earlier holes before opening another row/bank.
        // Vertical five-tuples can reclaim the holes left alongside six-tuples.
        const tried = new Set([`${unit.kind}:${unit.span}`]);
        for (let i = 1; i < units.length && !unit.loose; i++) {
          const next = units[i];
          if (next.phase !== phase || next.loose) continue;
          const shape = `${next.kind}:${next.span}`;
          if (tried.has(shape)) continue;
          tried.add(shape);
          if (cells && block.id === 'armor' && priority(next, block.id) > priority(unit, block.id)) continue;
          const fit = preferred(values, reserved, range, next, block.orientation, floor, capacity, weaponBandRows);
          if (fit) fits.push({ selected: i, unit: next, cells: fit, penalty: 0 });
          if (fit && (!cells || Math.floor((Math.max(...fit) - range.start) / range.columns)
            < Math.floor((Math.min(...cells) - range.start) / range.columns))) { selected = i; unit = next; cells = fit; }
        }
        if (cells && explore && !unit.loose) {
          if (blocked && unit.kind === 'other') {
            let free = 0;
            for (let index = Math.max(floor, range.start); index < range.end; index++) if (values[index] === null && !reserved.has(index)) free++;
            const index = inventoryTailGroup(units.flatMap((entry, index) => entry.phase === phase && entry.kind === 'other' ? [{ index, span: entry.span }] : []), free);
            if (index !== null) {
              const packed = preferred(values, reserved, range, units[index], block.orientation, floor);
              if (packed) { selected = index; unit = units[index]; cells = packed; }
            }
          }
          const moves = [{ selected, unit, cells, penalty: 0 }];
          const offer = (next: typeof moves[number]) => {
            if (!moves.some((move) => move.selected === next.selected && move.cells.join(',') === next.cells.join(','))) moves.push(next);
          };
          fits.forEach((fit) => {
            if (!blocked && compareStructure(fit.unit, unit, block.id) > 0
              && Math.floor((Math.max(...fit.cells) - range.start) / range.columns) >= Math.floor((Math.min(...cells!) - range.start) / range.columns)) return;
            offer(fit);
          });
          if (unit.kind !== 'other') {
            const orientations: SortOrientation[] = [block.orientation];
            if (block.orientation === 'horizontal' && (unit.kind === 'weapon' || unit.kind === 'armorTuple' && range.columns === 5)) orientations.push('vertical');
            for (const orientation of orientations) {
              const first = candidate(values, reserved, range, unit.span, orientation, floor);
              if (first) {
                const penalty = first.join(',') !== cells.join(',') ? 1 : 0;
                offer({ selected, unit, cells: first, penalty });
                const second = candidate(values, reserved, range, unit.span, orientation, Math.min(...first) + 1);
                if (second) offer({ selected, unit, cells: second, penalty: 1 });
              }
            }
            if (unit.kind === 'armorOther' || unit.kind === 'weapon' && unit.span > range.columns) {
              const compact = adjacent(values, reserved, range, unit.span, block.orientation, floor + 1, capacity);
              if (compact) offer({ selected, unit, cells: compact, penalty: 1 });
            }
          }
          moves.length = Math.min(moves.length, 8);
          if (moves.length > 1) {
            const decision = choices[path.length] ?? 0;
            if (decision >= moves.length) return fail();
            const priority = blocked ? 0 : range.end - frontier < range.columns * 6 ? 1 : 2;
            moves.forEach((move, index) => { if (index !== decision) branches.push({ choices: [...path, index], priority,
              minimumScore: [allowBackfill ? 1 : 0, 0, shapePenalty + move.penalty] }); });
            path.push(decision);
            const move = moves[decision]; selected = move.selected; unit = move.unit; cells = move.cells; shapePenalty += move.penalty;
          }
        }
        if (cells) {
          placements.push({ block: block.id, unit, cells });
          const present = new Set(unit.members.map((member) => member.position));
          cells.forEach((index, position) => { if (!present.has(position)) missing.add(index); });
          cells.forEach((index) => reserved.add(index));
          unit.members.forEach(({ id, position }) => put(cells![position], id, unit.loose));
          if (!unit.loose) {
            protectedEnd = Math.max(protectedEnd, Math.max(...cells) + 1); frontier = Math.max(frontier, protectedEnd); looseStarted = false;
            if (block.id === 'weapons' && block.orientation === 'vertical') placedWeaponRows.set(range.start, Math.max(placedWeaponRows.get(range.start) ?? 0, unit.span));
          }
          units.splice(selected, 1);
          if (unit.loose && !continueWithinBlock) floor = frontier;
        } else {
          if (allowBackfill) backfill(range.end);
          if (!units.length) break;
          containerIndex++;
          if (containerIndex >= ranges.length) return fail();
          floor = Math.max(floor, ranges[containerIndex].start);
          frontier = Math.max(frontier, ranges[containerIndex].start);
        }
      }
      if (allowBackfill && loosePositions.size && (block.id === 'armor' || block.id === 'weapons')) {
        // Armor and weapons each have a single phase. Other types are filled per phase above.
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
    return { layout: layout(values, placements, missing, allowBackfill ? 1 : 0, shapePenalty), branches };
  };

  // A failed greedy pass is not proof that preserving group shapes is impossible.
  const spacious = arrange(false).layout;
  const backfilled = spacious ?? arrange(true).layout;
  const improve = (baseline: InventoryLayout) => {
    let best = searchInventoryLayouts(baseline, (choices) => arrange(false, choices, true));
    if (best.score[0] !== 0) best = searchInventoryLayouts(best, (choices) => arrange(true, choices, true), 12);
    return result(best.values);
  };
  if (backfilled) return improve(backfilled);

  // At capacity, present items take precedence over reserved holes. Keep block/type order;
  // try compacted group shapes before resorting to a dense sequence for the entire block.
  const values = Array<string | null>(capacity).fill(null), empty = new Set<number>();
  let start = 0;
  for (const block of blocks) {
    const phases = [...new Set(block.units.map((unit) => unit.phase))];
    for (const phase of phases) {
      const originals = block.units.filter((unit) => unit.phase === phase);
      const weaponBandRows = Math.max(0, ...originals.filter(unit => unit.kind === 'weapon').map(unit => unit.members.length)) || 5;
      const count = originals.reduce((total, unit) => total + unit.members.length, 0), end = start + count;
      if (end > capacity) throw new Error('Sorting capacity exceeded.');
      const units = cloneUnits(originals);
      if (block.id === 'weapons' && block.orientation === 'horizontal' && targets.length === 1 && targets[0].columns === 5) {
        units.sort((a, b) => Number(b.span === 5) - Number(a.span === 5));
      }
      for (const original of units) {
        const unit = { ...original, span: original.members.length, members: original.members.map((member, position) => ({ ...member, position })) };
        let cells: number[] | null = null;
        for (const range of ranges) {
          if (range.end <= start || range.start >= end) continue;
          cells = preferred(values, empty, range, unit, block.orientation, start, end, weaponBandRows);
          if (cells) break;
        }
        if (cells) unit.members.forEach(({ id }, index) => { values[cells![index]] = id; });
        else {
          units.flatMap((entry) => entry.members).forEach((member, index) => { values[start + index] = member.id; });
          break;
        }
      }
      start = end;
    }
  }
  return improve({ values, score: [2, 0, 0, 0, 0, capacity, 0] });
}
