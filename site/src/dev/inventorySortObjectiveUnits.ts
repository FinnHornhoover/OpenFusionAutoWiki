// Local experiment: the existing grouping policy, separated from its greedy placement.
import { plannerAppearanceId, plannerStorageTargets, type PlannerContainer, type PlannerState } from '../data/inventoryPlanner';
import type { InventoryGroup, InventoryGroups } from '../data/inventorySortGroups';
import { orderTogether } from '../data/inventoryTogetherness';
import { chooseInventoryGroups, compareSortScores } from '../data/inventorySortSearch';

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
export function prepareObjectiveUnits(state: PlannerState, containers: readonly PlannerContainer[], items: ReadonlyMap<string, SortItem>, groups: InventoryGroups, preferences: InventorySortOptions, area: string | 'all') {
  const options = restoreSortOptions(preferences);
  const targets = plannerStorageTargets(containers, area);
  if (!targets.length) throw new Error('Unknown sorting container.');
  const ids = targets.flatMap((container) => state.slots[container.id]
    .map((_, index) => plannerAppearanceId(state, container.id, index)).filter((id): id is string => id !== null));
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
  return { blocks, options, targets };
}

export type ObjectiveUnit = ReturnType<typeof prepareObjectiveUnits>['blocks'][number]['units'][number];
