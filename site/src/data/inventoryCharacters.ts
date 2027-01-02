import { requireCharacterName } from './characterName';
import { csvRows, emptyPlan, importPlanCsv, planCsv, plannerContainers, restorePlan, type PlannerCharacter, type PlannerContainer, type PlannerState } from './inventoryPlanner';

export interface ImportedPlannerCharacter { name?: string; plan: PlannerState }
export const normalizeIgn = (name: string): string => name.trim().replace(/\s+/g, ' ');
export const ignKey = (name: string): string => normalizeIgn(name).toLowerCase();
export const plannerStorageKey = (build: string): string => `inventory-planner:v2:${build}`;

export function readInventoryWorkspace(build: string, items?: ReadonlyMap<string, unknown>): PlannerState | undefined {
  const saved = localStorage.getItem(plannerStorageKey(build)) ?? localStorage.getItem(`inventory-planner:v1:${build}`);
  if (!saved) return;
  return restorePlannerCharacters(JSON.parse(saved), plannerContainers(build), items, build);
}

/** The active character's live slots are authoritative; inactive slots remain untouched. */
export function plannerCharacters(state: PlannerState): PlannerCharacter[] {
  const characters = state.characters?.length ? state.characters : [{ id: 'character-1', name: 'Avatar 1', slots: state.slots, slotMetadata: state.slotMetadata }];
  const active = state.activeCharacterId ?? characters[0].id;
  return characters.map(character => character.id === active ? { ...character, slots: state.slots, slotMetadata: state.slotMetadata } : character);
}

function withCharacters(state: PlannerState, characters: PlannerCharacter[], activeId: string): PlannerState {
  const active = characters.find(character => character.id === activeId) ?? characters[0];
  return { ...state, characters, activeCharacterId: active.id, slots: active.slots, slotMetadata: active.slotMetadata };
}

function nextNumber(state: PlannerState): number {
  return Math.max(state.nextCharacterNumber ?? 1, ...plannerCharacters(state).map(character => Number(/^Avatar (\d+)$/.exec(character.name)?.[1] ?? 0) + 1));
}

export function restorePlannerCharacters(value: unknown, containers: PlannerContainer[], items: ReadonlyMap<string, unknown> | undefined, build: string): PlannerState {
  const base = restorePlan(value, containers, items, build);
  const saved = value && typeof value === 'object' ? value as Partial<PlannerState> : {};
  const characters: PlannerCharacter[] = [], ids = new Set<string>(), names = new Set<string>();
  for (const entry of Array.isArray(saved.characters) ? saved.characters : []) {
    if (!entry || typeof entry.id !== 'string' || !entry.id || ids.has(entry.id) || typeof entry.name !== 'string') continue;
    const name = normalizeIgn(entry.name);
    if (!name || names.has(ignKey(name))) continue;
    const plan = restorePlan({ ...entry, staging: [] }, containers, items, build);
    // The previous active character may have unsynchronized cached slots.
    const live = entry.id === saved.activeCharacterId ? base : plan;
    characters.push({ id: entry.id, name, slots: live.slots, slotMetadata: live.slotMetadata });
    ids.add(entry.id); names.add(ignKey(name));
  }
  const restored = withCharacters(base, characters.length ? characters : plannerCharacters(base), saved.activeCharacterId ?? characters[0]?.id ?? 'character-1');
  restored.archivedCharacters = (Array.isArray(saved.archivedCharacters) ? saved.archivedCharacters : []).filter(c => c && typeof c.id === 'string' && typeof c.name === 'string').map(c => { const plan = restorePlan({ ...c, staging: [] }, containers, items, build); return { id: c.id, name: c.name, slots: plan.slots, slotMetadata: plan.slotMetadata }; });
  restored.nextCharacterNumber = Number.isSafeInteger(saved.nextCharacterNumber) && saved.nextCharacterNumber! > 0 ? saved.nextCharacterNumber : nextNumber(restored);
  return restored;
}

export function selectPlannerCharacter(state: PlannerState, id: string): PlannerState {
  const characters = plannerCharacters(state);
  return characters.some(character => character.id === id) ? withCharacters(state, characters, id) : state;
}

export function addPlannerCharacter(state: PlannerState, containers: PlannerContainer[], options?: { character: Pick<PlannerCharacter, 'id' | 'name'>; copyFrom: string }): PlannerState {
  const number = nextNumber(state), source = options && plannerCharacters(state).find(character => character.id === options.copyFrom);
  const plan = source ? structuredClone({ slots: source.slots, slotMetadata: source.slotMetadata }) : emptyPlan(containers);
  const character: PlannerCharacter = { id: options?.character.id ?? crypto.randomUUID(), name: options?.character.name ?? `Avatar ${number}`, slots: plan.slots, slotMetadata: plan.slotMetadata };
  return { ...withCharacters(state, [...plannerCharacters(state), character], character.id), nextCharacterNumber: number + 1 };
}

export function renamePlannerCharacter(state: PlannerState, id: string, input: string): PlannerState {
  const name = requireCharacterName(input), characters = plannerCharacters(state);
  if (characters.some(character => character.id !== id && ignKey(character.name) === ignKey(name))) throw new Error('Another character already uses this IGN.');
  return withCharacters(state, characters.map(character => character.id === id ? { ...character, name } : character), state.activeCharacterId ?? characters[0].id);
}

export function deletePlannerCharacter(state: PlannerState, id: string): PlannerState {
  const characters = plannerCharacters(state);
  const index = characters.findIndex(character => character.id === id);
  if (index < 0) return state;
  const remaining = characters.filter(character => character.id !== id);
  if (!remaining.length) {
    const character: PlannerCharacter = { id: crypto.randomUUID(), name: 'Avatar 1',
      slots: Object.fromEntries(Object.entries(state.slots).map(([area, slots]) => [area, slots.map(() => null)])) };
    return { ...withCharacters(state, [character], character.id), nextCharacterNumber: 2 };
  }
  return withCharacters(state, remaining, state.activeCharacterId === id ? remaining[Math.max(0, index - 1)].id : state.activeCharacterId ?? remaining[0].id);
}

/** Merge named imports, create unnamed legacy characters, and select the first imported character. */
export function importPlannerCharacters(state: PlannerState, imported: readonly ImportedPlannerCharacter[], containers: PlannerContainer[], staging?: Pick<PlannerState, 'staging' | 'stagingOffsets'>): PlannerState {
  let next = state;
  let active: string | undefined;
  for (const entry of imported) {
    let characters = plannerCharacters(next);
    let character = entry.name ? characters.find(character => ignKey(character.name) === ignKey(entry.name!)) : undefined;
    if (!character) {
      if (entry.name) {
        character = { id: crypto.randomUUID(), name: normalizeIgn(entry.name), slots: entry.plan.slots, slotMetadata: entry.plan.slotMetadata };
        characters = [...characters, character];
      } else {
        next = addPlannerCharacter(next, containers); characters = plannerCharacters(next);
        character = characters.find(character => character.id === next.activeCharacterId)!;
      }
    }
    characters = characters.map(candidate => candidate.id === character!.id ? { ...candidate, slots: entry.plan.slots, slotMetadata: entry.plan.slotMetadata } : candidate);
    next = withCharacters(next, characters, character.id);
    active ??= character.id;
  }
  if (active) next = selectPlannerCharacter(next, active);
  return staging ? { ...next, staging: staging.staging, stagingOffsets: staging.stagingOffsets } : next;
}

const encodeRows = (rows: readonly (readonly string[])[]): string => rows.map(row => row.map(cell => `"${cell.replaceAll('"', '""')}"`).join(',')).join('\r\n');

export function characterPlanCsv(state: PlannerState, containers: PlannerContainer[], build: string, items: ReadonlyMap<string, { name: string }>): string {
  const [header, ...shared] = csvRows(planCsv({ ...state, slots: emptyPlan(containers).slots }, containers, build, items));
  const rows = shared.filter(row => row[1] === 'Staging').map(row => [row[0], '', ...row.slice(1)]);
  for (const character of plannerCharacters(state).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))) {
    const [, ...entries] = csvRows(planCsv({ ...character, staging: [] }, containers, build, items));
    // Prefix formula-like names using the same spreadsheet protection as item names.
    const name = character.name.replace(/^[=+@\-\t\r]/, "'$&");
    rows.push(...entries.map(row => [row[0], name, ...row.slice(1)]));
  }
  return encodeRows([[header[0], 'IGN', ...header.slice(1)], ...rows]) + '\r\n';
}

export function importCharacterPlanCsv(text: string, state: PlannerState, containers: PlannerContainer[], build: string, items: ReadonlyMap<string, unknown>): PlannerState {
  const [header, ...rows] = csvRows(text);
  if (!header) throw new Error('CSV is empty.');
  const ign = header.findIndex(name => name.trim().toLowerCase() === 'ign');
  if (ign < 0) {
    const plan = importPlanCsv(text, containers, build, items);
    return importPlannerCharacters(state, [{ plan }], containers, plan);
  }
  const container = header.findIndex(name => name.trim().toLowerCase() === 'container');
  if (container < 0) throw new Error('CSV requires a Container column.');
  const groups = new Map<string, { name: string; rows: string[][] }>(), shared: string[][] = [];
  for (const row of rows) {
    if (row.length !== header.length) throw new Error('Incorrect number of CSV columns.');
    if (row[container].trim().toLowerCase() === 'staging') { shared.push(row); continue; }
    const name = normalizeIgn(row[ign].replace(/^'(?=[=+@\-\t\r])/, ''));
    if (!name) throw new Error('Every inventory, worn and bank row requires an IGN.');
    const key = ignKey(name), group = groups.get(key) ?? { name, rows: [] };
    group.rows.push(row); groups.set(key, group);
  }
  if (!groups.size && !shared.length) throw new Error('CSV contains no inventory rows.');
  const imported = [...groups.values()].map(group => ({ name: group.name, plan: importPlanCsv(encodeRows([header, ...group.rows]), containers, build, items) }));
  const staging = shared.length ? importPlanCsv(encodeRows([header, ...shared]), containers, build, items) : emptyPlan(containers);
  return importPlannerCharacters(state, imported, containers, staging);
}
