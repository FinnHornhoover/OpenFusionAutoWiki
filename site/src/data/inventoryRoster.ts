import { plannerCharacters } from './inventoryCharacters';
import { emptyPlan, type PlannerContainer, type PlannerState } from './inventoryPlanner';
import type { CharacterRoster } from './characterRoster';

/** Only names are shared. Removed names retain this editor's contents in a private archive. */
export function reconcileInventoryRoster(state: PlannerState, roster: CharacterRoster, containers: PlannerContainer[]): PlannerState {
  const live = plannerCharacters(state), pool = [...live, ...(state.archivedCharacters ?? [])];
  const used = new Set<string>();
  const characters = roster.characters.map(c => {
    const previous = pool.find(p => p.id === c.id) ?? pool.find(p => p.name.toLowerCase() === c.name.toLowerCase());
    if (previous) used.add(previous.id);
    return { ...(previous ?? { slots: emptyPlan(containers).slots, slotMetadata: undefined }), ...c };
  });
  const active = characters.find(c => c.id === state.activeCharacterId) ?? characters[0];
  return { ...state, characters, archivedCharacters: pool.filter(c => !used.has(c.id)), activeCharacterId: active.id, slots: active.slots, slotMetadata: active.slotMetadata, nextCharacterNumber: roster.nextCharacterNumber };
}
