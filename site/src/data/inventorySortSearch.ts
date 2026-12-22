/** Smaller scores win. Earlier rules cannot be traded away for later improvements. */
export function compareSortScores(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

interface GroupSearch<Model, Unit> {
  models: readonly Model[];
  counts: Map<string, number>;
  modelItems: (model: Model) => readonly string[];
  makeUnit: (model: Model) => Unit | null;
  unitItems: (unit: Unit) => readonly string[];
  compareUnits: (a: Unit, b: Unit) => number;
  comparePlans: (a: readonly Unit[], b: readonly Unit[]) => number;
}

/** Resource-independent components use memoized search; large components keep the greedy baseline. */
export function chooseInventoryGroups<Model, Unit>(search: GroupSearch<Model, Unit>): Unit[] {
  const { counts, modelItems, makeUnit, unitItems, compareUnits, comparePlans } = search;
  const models = search.models.filter((model) => makeUnit(model));
  const parents = models.map((_, index) => index), owner = new Map<string, number>();
  const root = (index: number): number => parents[index] === index ? index : parents[index] = root(parents[index]);
  models.forEach((model, index) => modelItems(model).forEach((id) => {
    if (!counts.get(id)) return;
    const other = owner.get(id);
    if (other !== undefined) parents[root(index)] = root(other);
    else owner.set(id, index);
  }));
  const components = new Map<number, Model[]>();
  models.forEach((model, index) => { const key = root(index), values = components.get(key) ?? []; values.push(model); components.set(key, values); });
  const change = (unit: Unit, delta: number) => unitItems(unit).forEach((id) => counts.set(id, counts.get(id)! + delta));
  const result: Unit[] = [];
  for (const component of components.values()) {
    const available = () => component.flatMap((model) => { const unit = makeUnit(model); return unit ? [unit] : []; }).sort(compareUnits);
    const greedy = (): Unit[] => {
      const units: Unit[] = [];
      for (;;) { const unit = available()[0]; if (!unit) break; units.push(unit); change(unit, -1); }
      units.forEach((unit) => change(unit, 1)); return units;
    };
    const ids = [...new Set(component.flatMap((model) => modelItems(model)).filter((id) => counts.get(id)))].sort();
    const memo = new Map<string, Unit[]>();
    let remaining = component.length > 1 && component.length <= 8 ? 2048 : 0;
    const visit = (depth: number): Unit[] => {
      if (remaining <= 0 || depth >= 128) return greedy();
      const key = ids.map((id) => counts.get(id) ?? 0).join(',');
      const cached = memo.get(key); if (cached) return cached;
      remaining--;
      let best: Unit[] | null = null;
      for (const unit of available()) {
        change(unit, -1); const candidate = [unit, ...visit(depth + 1)]; change(unit, 1);
        if (!best || comparePlans(candidate, best) < 0) best = candidate;
        if (remaining <= 0) break;
      }
      const units = best ?? []; memo.set(key, units); return units;
    };
    const baseline = greedy(), candidate = visit(0);
    const chosen = comparePlans(candidate, baseline) < 0 ? candidate : baseline;
    chosen.forEach((unit) => change(unit, -1)); result.push(...chosen);
  }
  return result;
}

export type InventoryLayoutScore = [relaxationTier: number, filledMissingSlots: number, placementDeviations: number,
  familySplits: number, orderingViolations: number, lastOccupiedSlot: number, gaps: number];
export interface InventoryLayout { values: (string | null)[]; score: InventoryLayoutScore }
export interface LayoutBranch { choices: number[]; priority: number; minimumScore: number[] }
export interface LayoutAttempt { layout: InventoryLayout | null; branches: LayoutBranch[] }

/** Bounded best-first repair: replay only a small number of alternative legal placements. */
export function searchInventoryLayouts(baseline: InventoryLayout, arrange: (choices: readonly number[]) => LayoutAttempt, attempts = 24): InventoryLayout {
  let best = baseline;
  const pending: { branch: LayoutBranch; score: readonly number[]; serial: number }[] = [];
  const seen = new Set<string>(['']);
  let choices: readonly number[] = [], serial = 0;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const trial = arrange(choices);
    if (trial.layout && compareSortScores(trial.layout.score, best.score) < 0) best = trial.layout;
    for (const branch of trial.branches) {
      if (compareSortScores(branch.minimumScore, best.score) > 0) continue;
      const decisions = [...branch.choices]; while (decisions[decisions.length - 1] === 0) decisions.pop();
      const key = decisions.join(','); if (seen.has(key)) continue;
      seen.add(key); pending.push({ branch: { ...branch, choices: decisions }, score: trial.layout?.score ?? baseline.score, serial: serial++ });
    }
    pending.sort((a, b) => a.branch.priority - b.branch.priority || compareSortScores(a.score, b.score) || b.branch.choices.length - a.branch.choices.length || a.serial - b.serial);
    pending.length = Math.min(pending.length, 128);
    let next = pending.shift();
    while (next && compareSortScores(next.branch.minimumScore, best.score) > 0) next = pending.shift();
    if (!next) break;
    choices = next.branch.choices;
  }
  return best;
}

/** Exact 0/1 knapsack for a partially filled bank; ties retain the preferred group order. */
export function inventoryTailGroup(candidates: readonly { index: number; span: number }[], capacity: number): number | null {
  const states: (number[] | undefined)[] = Array(capacity + 1); states[0] = [];
  const earlier = (a: number[], b: number[]) => {
    for (let index = 0; index < Math.min(a.length, b.length); index++) if (a[index] !== b[index]) return a[index] < b[index];
    return a.length < b.length;
  };
  for (const candidate of candidates) {
    for (let size = capacity; size >= candidate.span; size--) {
      const previous = states[size - candidate.span]; if (!previous) continue;
      const next = [...previous, candidate.index], current = states[size];
      if (!current || earlier(next, current)) states[size] = next;
    }
  }
  for (let size = capacity; size > 0; size--) if (states[size]?.length) return states[size]![0];
  return null;
}
