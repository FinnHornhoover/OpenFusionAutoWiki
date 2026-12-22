import { plannerAppearanceId, reorderPlannerItems, type PlannerContainer, type PlannerState } from '../data/inventoryPlanner';
import type { InventorySortOptions, SortItem, SortRule } from '../data/inventorySort';
import type { InventoryGroups } from '../data/inventorySortGroups';
import { prepareObjectiveUnits, type ObjectiveUnit } from './inventorySortObjectiveUnits';

export const objectiveLabels = {
  compactness: 'Unnecessary gaps', setAdjacency: 'Set separation', familyAdjacency: 'Family separation',
  orientation: 'Orientation', structure: 'Type / tuple priority', primaryOrder: 'Primary order', secondaryOrder: 'Secondary order',
};
export type ObjectiveTerm = keyof typeof objectiveLabels;
export type ObjectiveWeights = Record<ObjectiveTerm, number>;
export const defaultObjectiveWeights: ObjectiveWeights = {
  compactness: 12, setAdjacency: 40, familyAdjacency: 24, orientation: 24, structure: 80, primaryOrder: 3, secondaryOrder: 1,
};
export interface ObjectiveScore {
  total: number; costs: ObjectiveWeights; weighted: ObjectiveWeights; missingLost: number; reserved: number;
}
export interface ObjectiveResult { state: PlannerState; score: ObjectiveScore; evaluated: number; improvements: number; units: number }
type Layout = { values: (string | null)[]; positions: number[][] };
type Genome = { order: number[]; modes: number[] };
const terms = Object.keys(objectiveLabels) as ObjectiveTerm[];
const rarity = ['Common', 'Uncommon', 'Rare', 'Ultra Rare', 'Amazing!'];
const subtypes = ['thrown', 'pistol', 'rifle', 'shattergun', 'rocket', 'melee'];
const emptyCosts = (): ObjectiveWeights => Object.fromEntries(terms.map(key => [key, 0])) as ObjectiveWeights;
const better = (a: ObjectiveScore, b: ObjectiveScore) => a.missingLost - b.missingLost || a.total - b.total;

/** Whole-layout objective; the search has no penalty for departing from a greedy placement. */
export function createInventoryObjective(state: PlannerState, containers: readonly PlannerContainer[], items: ReadonlyMap<string, SortItem>,
  groups: InventoryGroups, preferences: InventorySortOptions, area: string) {
  const { blocks, options, targets } = prepareObjectiveUnits(state, containers, items, groups, preferences, area);
  let capacity = 0;
  const ranges = targets.map(container => { const start = capacity; capacity += container.size; return { ...container, start, end: capacity }; });
  const coordinates = ranges.flatMap((range, container) => Array.from({ length: range.size }, (_, index) => ({
    container, row: Math.floor(index / range.columns), column: index % range.columns, columns: range.columns,
  })));
  const units = blocks.flatMap((block, blockIndex) => block.units.map(unit => ({ ...unit, block: block.id, blockIndex, orientation: block.orientation })));
  const count = units.length, requiredMissing = units.reduce((sum, unit) => sum + unit.span - unit.members.length, 0);
  const itemCount = units.reduce((sum, unit) => sum + unit.members.length, 0);
  const distance = (a: number, b: number) => {
    const first = coordinates[a], second = coordinates[b];
    return first.container === second.container ? Math.abs(first.row - second.row) + Math.abs(first.column - second.column)
      : 12 + Math.abs(first.container - second.container) * 6 + Math.abs(first.row - second.row) + Math.abs(first.column - second.column);
  };
  const nearestCells = new Map<number, Uint32Array>();
  const nearestTo = (center: number): Uint32Array => {
    const cached = nearestCells.get(center); if (cached) return cached;
    const distances = new Uint32Array(capacity); let maximum = 0;
    for (let cell = 0; cell < capacity; cell++) { distances[cell] = distance(center, cell); maximum = Math.max(maximum, distances[cell]); }
    const offsets = new Uint32Array(maximum + 1);
    for (const value of distances) offsets[value]++;
    let total = 0;
    for (let i = 0; i < offsets.length; i++) { const count = offsets[i]; offsets[i] = total; total += count; }
    const cells = new Uint32Array(capacity);
    // Stable counting sort preserves the original lowest-slot tie-break for equal distances.
    for (let cell = 0; cell < capacity; cell++) cells[offsets[distances[cell]]++] = cell;
    nearestCells.set(center, cells); return cells;
  };
  const numericId = (a: string, b: string) => {
    const [at, ai] = a.split('-').map(Number), [bt, bi] = b.split('-').map(Number);
    return at - bt || ai - bi || a.localeCompare(b);
  };
  const ranks = units.map(unit => {
    const ids = unit.members.map(member => member.id);
    return { level: Math.max(...ids.map(id => items.get(id)?.requiredLevel ?? 999)),
      rarity: Math.max(...ids.map(id => { const rank = rarity.indexOf(items.get(id)?.rarity ?? ''); return rank < 0 ? 99 : rank; })),
      name: ids.map(id => items.get(id)?.name ?? id).sort((a, b) => a.localeCompare(b))[0],
      id: [...ids].sort(numericId)[0] };
  });
  const compareRule = (a: number, b: number, rule: SortRule) => {
    const first = ranks[a], second = ranks[b];
    const difference = rule.key === 'id' ? numericId(first.id, second.id)
      : rule.key === 'name' ? first.name.localeCompare(second.name) : first[rule.key] - second[rule.key];
    return rule.direction === 'ascending' ? difference : -difference;
  };
  const type = (unit: ObjectiveUnit) => items.get(unit.members[0].id)?.typeId ?? Number(unit.members[0].id.split('-')[0]);
  const remainderType = (unit: typeof units[number]) => {
    if (unit.kind === 'armorTuple' || unit.kind === 'weapon' && (unit.span === 5 || unit.span === 6)) return '';
    if (unit.block === 'weapons') {
      const item = items.get(unit.members[0].id), label = [item?.weaponType, item?.displayType].map(value => value?.toLowerCase()).find(value => value && value !== 'weapon' && value !== 'none') ?? '';
      const index = subtypes.indexOf(label); return `${index < 0 ? 99 : index}:${label}`;
    }
    return String(type(unit));
  };
  const structure = (index: number, cell?: number) => {
    const unit = units[index];
    if (unit.block === 'armor') return unit.kind === 'armorTuple' ? 3 - unit.span : 2;
    if (unit.block === 'weapons') {
      const inventoryHorizontal = unit.orientation === 'horizontal' && (cell === undefined ? ranges.every(range => range.columns === 5) : coordinates[cell]?.columns === 5);
      return unit.span === 6 ? inventoryHorizontal ? 1 : 0 : unit.span === 5 ? inventoryHorizontal ? 0 : 1 : 2 + Number(unit.loose);
    }
    return unit.loose ? 1000 : 100 - unit.span;
  };
  const phaseKey = (index: number) => `${units[index].blockIndex}:${units[index].phase}`;
  const phases = new Map<string, number[]>();
  units.forEach((_, index) => { const key = phaseKey(index), values = phases.get(key) ?? []; values.push(index); phases.set(key, values); });
  const phaseLists = [...phases.values()];
  const orderingBuckets = new Map<string, number[]>();
  units.forEach((unit, index) => {
    const key = `${phaseKey(index)}:${structure(index)}:${unit.span}:${remainderType(unit)}`;
    const bucket = orderingBuckets.get(key) ?? []; bucket.push(index); orderingBuckets.set(key, bucket);
  });
  const orderRanks = new Map<number, number>(), secondaryRanks = new Map<number, number>(), secondaryBuckets: number[][] = [];
  for (const bucket of orderingBuckets.values()) {
    const sorted = [...bucket].sort((a, b) => compareRule(a, b, options.primary));
    let ordinal = 0;
    sorted.forEach((index, i) => { if (i && compareRule(sorted[i - 1], index, options.primary)) ordinal++; orderRanks.set(index, ordinal); });
    for (let start = 0; start < sorted.length;) {
      let end = start + 1; while (end < sorted.length && !compareRule(sorted[start], sorted[end], options.primary)) end++;
      const tied = sorted.slice(start, end).sort((a, b) => compareRule(a, b, options.secondary));
      let rank = 0; tied.forEach((index, i) => { if (i && compareRule(tied[i - 1], index, options.secondary)) rank++; secondaryRanks.set(index, rank); });
      if (tied.length > 1) secondaryBuckets.push(tied); start = end;
    }
  }
  const collections = new Map((groups.collections ?? []).map(collection => [collection.setId, collection]));
  const itemFamilies = new Map<string, Set<number>>();
  for (const group of [...groups.armorTriples, ...groups.armorPairs, ...groups.armorOther, ...groups.weaponSixes, ...groups.weaponFives, ...groups.weaponOther, ...groups.other]) {
    for (const id of group.items) { const values = itemFamilies.get(id) ?? new Set<number>(); for (const family of group.collections ?? []) values.add(family); itemFamilies.set(id, values); }
  }
  const memberships = units.map(unit => {
    const shared = [...(itemFamilies.get(unit.members[0].id) ?? [])].filter(family => unit.members.every(member => itemFamilies.get(member.id)?.has(family)));
    const result = new Set([...(unit.collections ?? []), ...shared]), pending = [...result];
    while (pending.length) for (const parent of collections.get(pending.pop()!)?.parents ?? []) if (!result.has(parent)) { result.add(parent); pending.push(parent); }
    return result;
  });
  const families: { members: number[]; peers: number[]; weight: number }[] = [];
  for (const peers of phaseLists) for (const collection of collections.values()) {
    const members = peers.filter(index => memberships[index].has(collection.setId));
    if (new Set(members.map(index => units[index].model ?? units[index].members[0].id)).size < 2) continue;
    // A containing collection contributes less than a small child; ancestors remain separate costs.
    families.push({ members, peers, weight: 1 / (1 + Math.log2(Math.max(1, collection.size / 6))) });
  }
  const allUnits = units.map((_, index) => index), blockUnits = blocks.map((_, block) => allUnits.filter(index => units[index].blockIndex === block));
  const phaseRemainders = phaseLists.map(peers => {
    const members = peers.filter(index => units[index].block === 'armor' ? units[index].kind !== 'armorTuple'
      : units[index].block === 'weapons' && units[index].span !== 5 && units[index].span !== 6);
    const labels = [...new Set(members.map(index => remainderType(units[index])))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const ranks = new Map(members.map(index => [index, labels.indexOf(remainderType(units[index]))]));
    return { members, ranks };
  });
  const inversions = (values: readonly number[], rank: (index: number) => number) => {
    if (values.length < 2) return 0;
    const labels = values.map(rank); let minimum = labels[0], maximum = labels[0], ordered = true;
    for (let i = 1; i < labels.length; i++) { minimum = Math.min(minimum, labels[i]); maximum = Math.max(maximum, labels[i]); if (labels[i] < labels[i - 1]) ordered = false; }
    if (ordered) return 0;
    let result = 0;
    if (labels.length <= 32) {
      for (let i = 1; i < labels.length; i++) for (let j = 0; j < i; j++) if (labels[j] > labels[i]) result++;
    } else {
      // All ranks are small integers; gaps do not change inversion counts, so coordinate compression is unnecessary.
      const tree = new Int32Array(maximum - minimum + 2);
      labels.forEach((value, index) => {
        const ordinal = value - minimum + 1; let prefix = 0;
        for (let i = ordinal; i > 0; i -= i & -i) prefix += tree[i];
        result += index - prefix;
        for (let i = ordinal; i < tree.length; i += i & -i) tree[i]++;
      });
    }
    return result / (values.length - 1);
  };
  const weaponBandRows = units.some(unit => unit.block === 'weapons' && unit.span === 6) ? 6 : 5;
  const bandRows = (index: number) => units[index].block === 'armor' ? 3 : weaponBandRows;
  const verticalLoose = units.map(unit => unit.loose && unit.orientation === 'vertical' && (unit.block === 'armor' || unit.block === 'weapons'));
  const isVerticalLoose = (index: number) => verticalLoose[index];
  const bandCache = new Map<string, number[]>();
  const bandCells = (container: number, floor: number, rows: number): number[] => {
    const key = `${container}:${floor}:${rows}`, cached = bandCache.get(key); if (cached) return cached;
    const range = ranges[container], firstRow = Math.floor((Math.max(range.start, floor) - range.start) / range.columns), result: number[] = [];
    for (let row = firstRow; range.start + row * range.columns < range.end; row += rows) for (let column = 0; column < range.columns; column++) for (let offset = 0; offset < rows; offset++) {
      const cell = range.start + (row + offset) * range.columns + column; if (cell >= floor && cell < range.end) result.push(cell);
    }
    bandCache.set(key, result); return result;
  };
  const anchor = (positions: readonly number[]) => Math.min(...positions.filter(cell => cell >= 0));
  const memberPositions = units.map(unit => new Set(unit.members.map(member => member.position)));
  const unitCosts = units.map(() => new Map<string, { set: number; orientation: number }>());
  const evaluate = (layout: Layout, weights: ObjectiveWeights): ObjectiveScore => {
    // Canonical matching makes the score a function of the visible layout, including duplicate items.
    layout = fromValues(layout.values);
    const costs = emptyCosts(), anchors = layout.positions.map(anchor);
    const sorted = (indices: readonly number[]) => [...indices].sort((a, b) => anchors[a] - anchors[b] || a - b);
    const reserved = new Set<number>();
    let last = 0;
    layout.positions.forEach((positions, index) => {
      const unit = units[index], cells = positions.filter(cell => cell >= 0);
      positions.forEach((cell, position) => { if (cell >= 0) { last = Math.max(last, cell + 1); if (!memberPositions[index].has(position)) reserved.add(cell); } });
      if (cells.length > 1) {
        const key = positions.join(','), cached = unitCosts[index].get(key);
        if (cached) { costs.setAdjacency += cached.set; costs.orientation += cached.orientation; return; }
        const beforeSet = costs.setAdjacency, beforeOrientation = costs.orientation;
        // Manhattan minimum spanning tree: zero for any connected set footprint, including wrapped groups.
        const nearest = Array(cells.length).fill(Infinity) as number[], visited = new Uint8Array(cells.length); nearest[0] = 0;
        for (let step = 0; step < cells.length; step++) {
          let next = -1;
          for (let i = 0; i < cells.length; i++) if (!visited[i] && (next < 0 || nearest[i] < nearest[next])) next = i;
          visited[next] = 1; if (step) costs.setAdjacency += Math.max(0, nearest[next] - 1);
          for (let i = 0; i < cells.length; i++) if (!visited[i]) nearest[i] = Math.min(nearest[i], distance(cells[next], cells[i]));
        }
        if (unit.kind === 'armorTuple' || unit.kind === 'weapon' || unit.kind === 'armorOther') {
          for (let i = 1; i < cells.length; i++) {
            const a = coordinates[cells[i - 1]], b = coordinates[cells[i]];
            if (a.container !== b.container || (unit.orientation === 'horizontal' ? a.row !== b.row || b.column !== a.column + 1 : a.column !== b.column || b.row !== a.row + 1)) costs.orientation++;
          }
        } else {
          // Ordinary sets may wrap. Only their member traversal, not a single-line shape, is preferred.
          for (let i = 1; i < cells.length; i++) {
            const a = coordinates[cells[i - 1]], b = coordinates[cells[i]];
            if (a.container > b.container || a.container === b.container && (unit.orientation === 'horizontal'
              ? a.row > b.row || a.row === b.row && a.column > b.column : a.column > b.column || a.column === b.column && a.row > b.row)) costs.orientation++;
          }
        }
        if (unitCosts[index].size >= 128) unitCosts[index].clear();
        unitCosts[index].set(key, { set: costs.setAdjacency - beforeSet, orientation: costs.orientation - beforeOrientation });
      }
    });
    for (let index = 0; index < last; index++) if (layout.values[index] === null && !reserved.has(index)) costs.compactness++;
    costs.structure += inversions(sorted(allUnits), index => units[index].blockIndex);
    for (let block = 0; block < blocks.length; block++) costs.structure += inversions(sorted(blockUnits[block]), index => units[index].phase);
    for (let phase = 0; phase < phaseLists.length; phase++) {
      const peers = phaseLists[phase], remainder = phaseRemainders[phase];
      costs.structure += inversions(sorted(peers), index => structure(index, anchors[index]));
      costs.structure += inversions(sorted(remainder.members), index => remainder.ranks.get(index)!);
    }
    const pairDistances = new Map<number, number>();
    const groupDistance = (a: number, b: number) => {
      const key = Math.min(a, b) * count + Math.max(a, b), cached = pairDistances.get(key); if (cached !== undefined) return cached;
      let minimum = Infinity;
      for (const first of layout.positions[a]) if (first >= 0) for (const second of layout.positions[b]) if (second >= 0) minimum = Math.min(minimum, distance(first, second));
      pairDistances.set(key, minimum); return minimum;
    };
    for (const family of families) {
      // Connect the actual footprints in two dimensions. Adjacent columns/rows need not be consecutive in a reading order.
      const nearest = Array<number>(family.members.length).fill(Infinity), visited = new Uint8Array(family.members.length); nearest[0] = 0;
      let separation = 0;
      for (let step = 0; step < family.members.length; step++) {
        let next = -1;
        for (let i = 0; i < nearest.length; i++) if (!visited[i] && (next < 0 || nearest[i] < nearest[next])) next = i;
        visited[next] = 1; if (step) separation += Math.max(0, nearest[next] - 1);
        for (let i = 0; i < nearest.length; i++) if (!visited[i]) nearest[i] = Math.min(nearest[i], groupDistance(family.members[next], family.members[i]));
      }
      costs.familyAdjacency += family.weight * separation / (family.members.length - 1);
    }
    const traversal = new Map<number, number>();
    for (const peers of phaseLists) {
      const loose = peers.filter(isVerticalLoose); if (!loose.length) continue;
      const selected = new Set(loose), blocked = new Set(layout.positions.flatMap((positions, index) => selected.has(index) ? [] : positions.filter(cell => cell >= 0)));
      for (let container = 0; container < ranges.length; container++) {
        const present = loose.filter(index => coordinates[anchors[index]].container === container); if (!present.length) continue;
        const floor = Math.min(...peers.flatMap(index => layout.positions[index].filter(cell => cell >= 0 && coordinates[cell].container === container)));
        const path = bandCells(container, floor, bandRows(present[0])).filter(cell => !blocked.has(cell)), ideal = new Set(path.slice(0, present.length));
        costs.orientation += present.filter(index => !ideal.has(anchors[index])).length;
        const ranks = new Map(path.map((cell, rank) => [cell, rank]));
        for (const index of present) traversal.set(index, container * (capacity + 100) + ranks.get(anchors[index])!);
      }
    }
    const ordered = (bucket: readonly number[]) => bucket.every(isVerticalLoose) ? [...bucket].sort((a, b) => traversal.get(a)! - traversal.get(b)! || a - b) : sorted(bucket);
    for (const bucket of orderingBuckets.values()) costs.primaryOrder += inversions(ordered(bucket), index => orderRanks.get(index)!);
    for (const bucket of secondaryBuckets) costs.secondaryOrder += inversions(ordered(bucket), index => secondaryRanks.get(index)!);
    const weighted = emptyCosts(); let total = 0;
    for (const term of terms) { weighted[term] = costs[term] * Math.max(0, Number.isFinite(weights[term]) ? weights[term] : defaultObjectiveWeights[term]); total += weighted[term]; }
    return { total, costs, weighted, missingLost: requiredMissing - reserved.size, reserved: reserved.size };
  };
  const fromValues = (values: (string | null)[]): Layout => {
    const queues = new Map<string, number[]>(); values.forEach((id, index) => { if (id) { const queue = queues.get(id) ?? []; queue.push(index); queues.set(id, queue); } });
    const used = new Uint8Array(capacity); let free = capacity - itemCount;
    const positions = units.map(unit => {
      const cells = Array<number>(unit.span).fill(-1);
      unit.members.forEach(member => { const cell = queues.get(member.id)?.shift(); if (cell === undefined) throw new Error('Comparison layout has different items.'); cells[member.position] = cell; used[cell] = 1; });
      return cells;
    });
    if ([...queues.values()].some(queue => queue.length)) throw new Error('Comparison layout has extra items.');
    // Recover deliberate missing-piece reservations for scoring old layouts too.
    units.forEach((unit, index) => {
      if (unit.members.length === unit.span || !free) return;
      const cells = positions[index], present = unit.members[0];
      for (const orientation of [unit.orientation, unit.orientation === 'horizontal' ? 'vertical' : 'horizontal'] as const) {
        const first = cells[present.position], range = ranges[coordinates[first].container], stride = orientation === 'horizontal' ? 1 : range.columns;
        const start = first - present.position * stride, proposed = cells.map((_, position) => start + position * stride);
        if (proposed.every((cell, position) => cell >= range.start && cell < range.end
          && (orientation === 'vertical' || coordinates[cell].row === coordinates[start]?.row)
          && (cells[position] >= 0 ? cells[position] === cell : values[cell] === null && !used[cell]))) {
          proposed.forEach((cell, position) => { if (cells[position] < 0) { cells[position] = cell; used[cell] = 1; free--; } }); break;
        }
      }
      cells.forEach((cell, position) => {
        if (cell >= 0 || !free) return;
        for (const candidate of nearestTo(cells[present.position])) if (!used[candidate]) {
          cells[position] = candidate; used[candidate] = 1; free--; break;
        }
      });
    });
    return { values, positions };
  };
  const fromState = (plan: PlannerState): Layout => ({ values: targets.flatMap(container => plan.slots[container.id].map((_, index) => plannerAppearanceId(plan, container.id, index))), positions: [] });
  const toState = (layout: Layout) => {
    const slots = { ...state.slots }; targets.forEach((container, index) => { slots[container.id] = layout.values.slice(ranges[index].start, ranges[index].end); });
    return reorderPlannerItems(state, slots, targets.map(container => container.id));
  };
  const effectiveSlots = units.map(unit => Array.from({ length: unit.span }, (_, position) => position));
  let excess = Math.max(0, itemCount + requiredMissing - capacity);
  for (let index = units.length - 1; index >= 0 && excess; index--) {
    const present = new Set(units[index].members.map(member => member.position));
    effectiveSlots[index] = effectiveSlots[index].filter(position => { if (excess && !present.has(position)) { excess--; return false; } return true; });
  }
  const effectiveMembers = units.map((unit, index) => unit.members.map(member => ({ id: member.id, slot: effectiveSlots[index].indexOf(member.position) })));
  const pack = (genome: Genome): Layout => {
    const occupied = new Uint8Array(capacity), values = Array<string | null>(capacity).fill(null), bandCursors = new Map<readonly number[], number>();
    let floor = 0, frontier = 0, firstFree = 0, phase = '';
    const line = (span: number, orientation: string) => {
      for (let start = firstFree; start < capacity; start++) {
        if (occupied[start]) continue;
        const a = coordinates[start], range = ranges[a.container], stride = orientation === 'horizontal' ? 1 : range.columns;
        if (orientation === 'horizontal' && a.column + span > range.columns) continue;
        if (start + (span - 1) * stride >= range.end) continue;
        let fits = true;
        for (let i = 0; i < span; i++) if (occupied[start + i * stride]) { fits = false; break; }
        if (fits) return Array.from({ length: span }, (_, i) => start + i * stride);
      }
      return null;
    };
    const compact = (span: number, narrow = false) => {
      for (let start = firstFree; start < capacity; start++) {
        if (occupied[start]) continue;
        const a = coordinates[start], range = ranges[a.container];
        for (let width = Math.min(span, range.columns - a.column, narrow ? Math.ceil(Math.sqrt(span)) : span); width > 0; width--) {
          if (start + Math.floor((span - 1) / width) * range.columns + (span - 1) % width >= range.end) continue;
          let fits = true;
          for (let i = 0; i < span; i++) if (occupied[start + Math.floor(i / width) * range.columns + i % width]) { fits = false; break; }
          if (fits) return Array.from({ length: span }, (_, i) => start + Math.floor(i / width) * range.columns + i % width);
        }
      }
      return null;
    };
    for (const index of genome.order) {
      const unit = units[index], key = phaseKey(index), effective = effectiveSlots[index];
      if (phase !== key) { floor = frontier; firstFree = floor; phase = key; }
      const mode = genome.modes[index], alternate = unit.orientation === 'horizontal' ? 'vertical' : 'horizontal';
      const ordinary = unit.kind === 'other';
      let preferredLoose: number[] | null = null;
      if (mode === 0 && isVerticalLoose(index)) {
        for (let container = 0; container < ranges.length; container++) {
          if (ranges[container].end <= floor) continue;
          const path = bandCells(container, Math.max(floor, ranges[container].start), bandRows(index));
          let cursor = bandCursors.get(path) ?? 0;
          while (cursor < path.length && occupied[path[cursor]]) cursor++;
          bandCursors.set(path, cursor);
          if (cursor < path.length) { preferredLoose = [path[cursor]]; break; }
        }
      }
      let cells = preferredLoose ?? (mode === 3 ? null : mode === 1 ? line(effective.length, alternate)
        : mode === 2 || mode === 4 || ordinary ? compact(effective.length, mode === 4) : line(effective.length, unit.orientation));
      if (!cells && mode !== 3) cells = compact(effective.length);
      if (!cells) {
        cells = [];
        for (let cell = firstFree; cell < capacity && cells.length < effective.length; cell++) if (!occupied[cell]) cells.push(cell);
      }
      if (cells.length !== effective.length) throw new Error('Experimental packing exceeded capacity.');
      if ((ordinary || mode >= 2) && unit.orientation === 'vertical') cells.sort((a, b) => coordinates[a].container - coordinates[b].container
        || coordinates[a].column - coordinates[b].column || coordinates[a].row - coordinates[b].row);
      for (const cell of cells) { occupied[cell] = 1; frontier = Math.max(frontier, cell + 1); }
      for (const member of effectiveMembers[index]) {
        if (member.slot < 0) throw new Error('An item was lost during packing.');
        values[cells[member.slot]] = member.id;
      }
      while (firstFree < capacity && occupied[firstFree]) firstFree++;
    }
    // Scoring reconstructs a canonical instance assignment, so the packer need not construct another one.
    return { values, positions: [] };
  };
  // A late phase cannot use earlier shape holes. Dense fallback always preserves all real items.
  const safePack = (genome: Genome): Layout | null => { try { return pack(genome); } catch { return null; } };
  const scoreState = (plan: PlannerState, weights = defaultObjectiveWeights) => evaluate(fromState(plan), weights);
  const optimize = (weights = defaultObjectiveWeights, iterations = 1200, seed = 1, baselines: readonly PlannerState[] = [state]): ObjectiveResult => {
    if (!count) return { state, score: scoreState(state, weights), evaluated: 1, improvements: 0, units: 0 };
    unitCosts.forEach(cache => cache.clear());
    let randomState = seed >>> 0;
    const random = () => { randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0; return randomState / 4294967296; };
    const pick = (length: number) => Math.floor(random() * length);
    const clone = (genome: Genome): Genome => ({ order: [...genome.order], modes: [...genome.modes] });
    const layoutScores = new Map<string, ObjectiveScore>();
    const scoreLayout = (layout: Layout): ObjectiveScore => {
      const key = layout.values.join(','), cached = layoutScores.get(key); if (cached) return cached;
      const score = evaluate(layout, weights);
      if (layoutScores.size >= 512) layoutScores.clear();
      layoutScores.set(key, score); return score;
    };
    let best = fromState(baselines[0] ?? state), bestScore = scoreLayout(best), evaluated = 1, improvements = 0;
    const minimumMissing = Math.max(0, requiredMissing - (capacity - itemCount));
    const minimumReached = () => bestScore.total === 0 && bestScore.missingLost === minimumMissing;
    const result = (): ObjectiveResult => ({ state: toState(best), score: bestScore, evaluated, improvements, units: count });
    for (const baseline of baselines.slice(1)) { const layout = fromState(baseline), score = scoreLayout(layout); evaluated++; if (better(score, bestScore) < -1e-9) { best = layout; bestScore = score; } }
    if (minimumReached()) return result();
    const initial: Genome = { order: units.map((_, index) => index), modes: units.map(() => 0) };
    let currentGenome = initial, currentLayout = safePack(initial);
    if (!currentLayout) { currentGenome = { ...initial, modes: units.map(() => 3) }; currentLayout = pack(currentGenome); }
    let currentScore = scoreLayout(currentLayout), bestGenome = clone(currentGenome), bestGenerated = currentScore;
    const remember = (layout: Layout, score: ObjectiveScore, genome: Genome) => {
      if (better(score, bestScore) < -1e-9) { best = layout; bestScore = score; improvements++; }
      if (better(score, bestGenerated) < -1e-9) { bestGenerated = score; bestGenome = clone(genome); }
    };
    remember(currentLayout, currentScore, currentGenome); evaluated++;
    if (minimumReached()) return result();
    for (const mode of [1, 2, 3, 4]) {
      const genome = { ...initial, modes: units.map(() => mode) }, layout = safePack(genome); if (!layout) continue;
      const score = scoreLayout(layout); evaluated++; remember(layout, score, genome);
      if (minimumReached()) return result();
      if (better(score, currentScore) < 0) { currentGenome = genome; currentScore = score; }
    }
    const cache = new Map<string, ObjectiveScore>(), budget = Math.max(0, Math.min(10000, Math.floor(iterations))), movable = phaseLists.filter(list => list.length > 1);
    for (let attempt = 0; attempt < budget && !minimumReached(); attempt++) {
      if (attempt && attempt % 300 === 0) { currentGenome = clone(bestGenome); currentScore = bestGenerated; }
      const genome = clone(currentGenome), move = pick(6);
      if (move === 0 || !movable.length) genome.modes[pick(count)] = pick(5);
      else if (move === 1 && families.length) {
        const family = families[pick(families.length)], members = new Set(family.members), slots = genome.order.flatMap((index, position) => family.peers.includes(index) ? [position] : []);
        const order = slots.map(position => genome.order[position]), selected = order.filter(index => members.has(index)), rest = order.filter(index => !members.has(index));
        rest.splice(pick(rest.length + 1), 0, ...selected); slots.forEach((position, index) => { genome.order[position] = rest[index]; });
        if (random() < .3) { const mode = pick(5); selected.forEach(index => { genome.modes[index] = mode; }); }
      } else {
        const peers = movable[pick(movable.length)], selected = new Set(peers), slots = genome.order.flatMap((index, position) => selected.has(index) ? [position] : []), order = slots.map(position => genome.order[position]);
        let a = pick(order.length), b = pick(order.length);
        if (move === 2) [order[a], order[b]] = [order[b], order[a]];
        else if (move === 3) order.splice(b, 0, order.splice(a, 1)[0]);
        else if (move === 4) { if (a > b) [a, b] = [b, a]; order.splice(a, b - a + 1, ...order.slice(a, b + 1).reverse()); }
        else { const mode = pick(5); for (const index of peers) if (random() < .5) genome.modes[index] = mode; }
        slots.forEach((position, index) => { genome.order[position] = order[index]; });
      }
      const key = genome.order.join(',') + '/' + genome.modes.join('');
      let score = cache.get(key);
      if (!score) {
        const layout = safePack(genome); if (!layout) continue;
        score = scoreLayout(layout); evaluated++; cache.set(key, score); remember(layout, score, genome);
      }
      // Cached neutral layouts remain traversable: forbidding revisits can disconnect the useful neighborhood.
      const temperature = Math.max(.05, Math.max(1, weights.setAdjacency / 2) * Math.pow(1 - attempt % 300 / 300, 2));
      const delta = score.total - currentScore.total;
      if (score.missingLost < currentScore.missingLost || score.missingLost === currentScore.missingLost && (delta <= 0 || random() < Math.exp(-delta / temperature))) {
        currentGenome = genome; currentScore = score;
      }
    }
    return result();
  };
  return { scoreState, optimize, units: count };
}
