import { deletePlannerCharacter, plannerCharacters } from './inventoryCharacters';
import { samePlannerState, type PlannerCharacter, type PlannerState } from './inventoryPlanner';

type CharacterContents = Pick<PlannerCharacter, 'slots' | 'slotMetadata'>;
export interface PlannerContents {
  staging: string[];
  stagingOffsets?: number[];
  characters: Record<string, CharacterContents>;
}
export interface PlannerHistory { past: PlannerContents[]; present: PlannerState; future: PlannerContents[] }
type ItemMap = ReadonlyMap<string, { typeId: number }>;

/** Add new character contents to existing snapshots without creating a history entry. */
export function keepAddedCharacters(history: PlannerHistory, present: PlannerState): PlannerHistory {
  const existing = new Set(plannerCharacters(history.present).map(character => character.id));
  const added = Object.fromEntries(plannerCharacters(present).filter(character => !existing.has(character.id)).map(character => [character.id, { slots: character.slots, slotMetadata: character.slotMetadata }]));
  const extend = (snapshot: PlannerContents) => ({ ...snapshot, characters: { ...snapshot.characters, ...added } });
  return { present, past: history.past.map(extend), future: history.future.map(extend) };
}

/** History holds item contents only. Names, character membership and selection stay live. */
export function plannerContents(state: PlannerState): PlannerContents {
  return { staging: state.staging, stagingOffsets: state.stagingOffsets,
    characters: Object.fromEntries(plannerCharacters(state).map(character => [character.id, { slots: character.slots, slotMetadata: character.slotMetadata }])) };
}

function sameCharacter(a: CharacterContents | undefined, b: CharacterContents | undefined, items: ItemMap): boolean {
  if (!a || !b) return Object.values((a ?? b)?.slots ?? {}).every(slots => slots.every(id => id === null));
  return samePlannerState({ ...a, staging: [] }, { ...b, staging: [] }, items);
}

export function samePlannerContents(a: PlannerContents, b: PlannerContents, items: ItemMap): boolean {
  return samePlannerState({ staging: a.staging, stagingOffsets: a.stagingOffsets, slots: {} },
    { staging: b.staging, stagingOffsets: b.stagingOffsets, slots: {} }, items)
    && [...new Set([...Object.keys(a.characters), ...Object.keys(b.characters)])].every(id => sameCharacter(a.characters[id], b.characters[id], items));
}

function restoreContents(current: PlannerState, saved: PlannerContents): PlannerState {
  const characters = plannerCharacters(current).map(character => ({ ...character,
    ...(saved.characters[character.id] ?? { slots: Object.fromEntries(Object.entries(character.slots).map(([area, slots]) => [area, slots.map(() => null)])), slotMetadata: undefined }),
  }));
  const active = characters.find(character => character.id === current.activeCharacterId) ?? characters[0];
  return { ...current, characters, activeCharacterId: active.id, slots: active.slots, slotMetadata: active.slotMetadata,
    staging: saved.staging, stagingOffsets: saved.stagingOffsets };
}

export function recordPlannerChange(history: PlannerHistory, next: PlannerState, items: ItemMap): PlannerHistory {
  if (next === history.present) return history;
  const before = plannerContents(history.present);
  if (samePlannerContents(before, plannerContents(next), items)) return { ...history, present: next };
  return { past: [...history.past.slice(-49), before], present: next, future: [] };
}

export function undoPlannerChange(history: PlannerHistory, items: ItemMap): PlannerHistory {
  const current = plannerContents(history.present);
  let index = history.past.length - 1;
  while (index >= 0 && samePlannerContents(history.past[index], current, items)) index--;
  return index < 0 ? history : { past: history.past.slice(0, index), present: restoreContents(history.present, history.past[index]), future: [current, ...history.future] };
}

export function redoPlannerChange(history: PlannerHistory, items: ItemMap): PlannerHistory {
  const current = plannerContents(history.present);
  let index = 0;
  while (index < history.future.length && samePlannerContents(history.future[index], current, items)) index++;
  return index >= history.future.length ? history : { past: [...history.past, current], present: restoreContents(history.present, history.future[index]), future: history.future.slice(index + 1) };
}

/** Stop history at transfers involving the removed character; keep later independent item edits. */
export function deleteCharacterFromHistory(history: PlannerHistory, id: string, items: ItemMap): PlannerHistory {
  const present = deletePlannerCharacter(history.present, id);
  if (present === history.present) return history;
  const current = plannerContents(history.present);
  let past = history.past, after = current;
  for (let index = past.length - 1; index >= 0; index--) {
    if (!sameCharacter(past[index].characters[id], after.characters[id], items)) { past = past.slice(index + 1); break; }
    after = past[index];
  }
  let future = history.future, before = current;
  for (let index = 0; index < future.length; index++) {
    if (!sameCharacter(before.characters[id], future[index].characters[id], items)) { future = future.slice(0, index); break; }
    before = future[index];
  }
  const forget = (snapshot: PlannerContents): PlannerContents => ({ ...snapshot,
    characters: Object.fromEntries(Object.entries(snapshot.characters).filter(([character]) => character !== id)) });
  return { past: past.map(forget), present, future: future.map(forget) };
}
