import { addRosterCharacter, readCharacterRoster, writeCharacterRoster } from './characterRoster';
import { addPlannerCharacter, plannerStorageKey, readInventoryWorkspace, selectPlannerCharacter } from './inventoryCharacters';
import { reconcileInventoryRoster } from './inventoryRoster';
import { emptyPlan, plannerContainers, type PlannerState } from './inventoryPlanner';
import { findWorkspacePlayer, playerStorageKey, readPlayerWorkspace, setPortableName, type PlayerWorkspace } from './playerWorkspace';
import { emptyMissionEdits } from './playerEditor';

export function copySharedCharacter(build: string, sourceId: string, live: { inventory?: PlannerState; player?: PlayerWorkspace }) {
  const roster = readCharacterRoster(build), source = roster.characters.find(character => character.id === sourceId);
  if (!source) throw new Error('The source character no longer exists.');
  const nextRoster = addRosterCharacter(roster), character = nextRoster.characters.at(-1)!;
  const containers = plannerContainers(build);
  const inventory = reconcileInventoryRoster(live.inventory ?? readInventoryWorkspace(build) ?? emptyPlan(containers), roster, containers);
  let nextInventory = addPlannerCharacter(inventory, containers, { character, copyFrom: sourceId });
  if (!live.inventory) nextInventory = selectPlannerCharacter(nextInventory, inventory.activeCharacterId!);

  const workspace = live.player ?? readPlayerWorkspace(build);
  const originalPlayer = workspace && findWorkspacePlayer(workspace.players, source);
  const playerCopy = originalPlayer && setPortableName(structuredClone(originalPlayer), character.name);
  if (playerCopy?.missions) playerCopy.missionEdits = { ...emptyMissionEdits(), resetAll: true };
  const nextPlayer = workspace && { ...workspace, selected: live.player ? character.id : workspace.selected,
    players: { ...workspace.players, ...(playerCopy ? { [character.id]: playerCopy } : {}) } };

  const keys = [plannerStorageKey(build), playerStorageKey(build)];
  const previous = keys.map(key => localStorage.getItem(key));
  try {
    localStorage.setItem(keys[0], JSON.stringify(nextInventory));
    if (nextPlayer) localStorage.setItem(keys[1], JSON.stringify(nextPlayer));
    writeCharacterRoster(build, nextRoster, { requirePersistence: true });
  } catch {
    keys.forEach((key, index) => { try { if (previous[index] === null) localStorage.removeItem(key); else localStorage.setItem(key, previous[index]!); } catch { /* Storage may remain unavailable. */ } });
    throw new Error('Could not save the character copy. Check available browser storage.');
  }
  return { roster: nextRoster, character, inventory: nextInventory, player: nextPlayer };
}
