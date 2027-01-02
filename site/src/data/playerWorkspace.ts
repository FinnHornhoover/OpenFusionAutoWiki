import { ignKey } from './inventoryCharacters';
import type { CharacterRoster } from './characterRoster';
import { applyNanoLevelRules, completeNanoMissionPrerequisites, completeNanoRewards, emptyMissionEdits, newEditorPlayer, playerName, uncompleteNanoRewards, type EditorPlayer, type EditorSnapshot } from './playerEditor';
import { editorSpawn, type PlayerEditorData } from './playerEditorCatalog';
import { prepareMissionExport } from './playerMissionEdits';
import { characterCreationDefaults } from './playerCreation';
import { validatePortablePlayer } from './playerValidation';

export type PortablePlayer = Omit<EditorPlayer, 'id' | 'profile' | 'friends' | 'blocks'> & {
  profile: Omit<EditorPlayer['profile'], 'AccountID' | 'Slot'>;
  friends: string[];
  blocks: string[];
};
export interface PlayerWorkspace { selected: string; players: Record<string, PortablePlayer> }
export const playerStorageKey = (build: string): string => `player-editor:v1:${build}`;

export function readPlayerWorkspace(build: string): PlayerWorkspace | undefined {
  const saved = localStorage.getItem(playerStorageKey(build));
  if (!saved) return;
  const workspace = JSON.parse(saved) as PlayerWorkspace | null;
  if (workspace === null) return;
  if (typeof workspace.selected !== 'string' || !workspace.players || typeof workspace.players !== 'object') throw new Error('Could not read saved player settings.');
  for (const player of Object.values(workspace.players)) validatePortablePlayer(player);
  return workspace;
}

export function findWorkspacePlayer(players: PlayerWorkspace['players'], character: CharacterRoster['characters'][number]): PortablePlayer | undefined {
  return players[character.id] ?? Object.values(players).find(player => ignKey(String(player.profile.FirstName) + ' ' + String(player.profile.LastName)) === ignKey(character.name));
}
export function portablePlayer(player: EditorPlayer, names: ReadonlyMap<number, string>): PortablePlayer {
  const { id: _id, profile, friends, blocks, ...values } = structuredClone(player);
  const { AccountID: _account, Slot: _slot, ...fields } = profile;
  return { ...values, missionEdits: values.missionEdits ?? emptyMissionEdits(), profile: { ...fields, PayZoneFlag: 1 }, friends: friends.flatMap(id => names.has(id) ? [names.get(id)!] : []), blocks: blocks.flatMap(id => names.has(id) ? [names.get(id)!] : []) };
}
export function setPortableName(player: PortablePlayer, name: string): PortablePlayer {
  if (playerName({ profile: player.profile } as EditorPlayer) === name) return player;
  const [FirstName, ...rest] = name.split(' ');
  return { ...player, profile: { ...player.profile, FirstName, LastName: rest.join(' ') } };
}
export function defaultPortablePlayer(name: string, data: PlayerEditorData, build: string): PortablePlayer {
  const position = editorSpawn(data, build);
  if (!position) throw new Error('No known spawn point is available for this build.');
  let player = newEditorPlayer(0, 0, 0, position);
  player = completeNanoRewards(applyNanoLevelRules(player, data.catalog), data.catalog.nanos.filter(n => n.mandatory && n.level <= 1).map(n => n.id), data.catalog);
  const defaults = characterCreationDefaults(build);
  for (const id of defaults.completedMissions) player.missions![(id - 1) >> 3] |= 1 << ((id - 1) & 7);
  player.profile.Nano1 = player.nanos.find(n => n.id === defaults.equippedNano)?.id ?? 0;
  return setPortableName(portablePlayer(player, new Map()), name);
}
export function reconcilePlayerWorkspace(workspace: PlayerWorkspace, roster: CharacterRoster, data: PlayerEditorData, build: string): PlayerWorkspace {
  const players = { ...workspace.players };
  for (const c of roster.characters) {
    // Retain private documents when a name is removed from the other editor.
    const old = findWorkspacePlayer(players, c);
    players[c.id] = old ? setPortableName(old, c.name) : defaultPortablePlayer(c.name, data, build);
  }
  return { players, selected: roster.characters.some(c => c.id === workspace.selected) ? workspace.selected : roster.characters[0].id };
}
export function workspacePlayer(player: PortablePlayer, id: number, references: readonly string[]): EditorPlayer {
  return { ...player, id, profile: { ...player.profile, AccountID: 0, Slot: 0, PayZoneFlag: 1 }, friends: player.friends.map(n => references.findIndex(v => ignKey(v) === ignKey(n)) + 1).filter(Boolean), blocks: player.blocks.map(n => references.findIndex(v => ignKey(v) === ignKey(n)) + 1).filter(Boolean) };
}
export function databasePlayerDocument(player: EditorPlayer, snapshot: EditorSnapshot): PortablePlayer {
  return portablePlayer(player, new Map(snapshot.players.map(p => [p.id, playerName(p)])));
}

/** Rebase record keys while preserving destination-only data. */
export function preparePlayerExport(document: PortablePlayer, target: EditorPlayer, data: PlayerEditorData): { player: EditorPlayer; warnings: string[] } {
  const warnings: string[] = [];
  const usedRaces = new Set<string>();
  // A clean snapshot can still grant Nanos/change level in this destination.
  // Synchronize those rewards before applying explicit mission edits, so a
  // later deliberate reset/uncompletion remains authoritative.
  const levelChanged = Number(document.profile.Level) !== Number(target.profile.Level) && data.catalog.nanos.some(n => n.mandatory);
  const granted = document.nanos.filter(n => levelChanged || !target.nanos.some(owned => owned.id === n.id)).map(n => n.id);
  const removed = data.catalog.nanos.filter(n => n.mandatory && n.level > Number(document.profile.Level) && n.level <= Number(target.profile.Level)).map(n => n.id);
  const edits = document.missionEdits;
  const startedIds = data.catalog.missions.filter(mission => (edits?.resetAll || edits?.activeIds.includes(mission.id)) && document.tasks.some(task => mission.tasks.includes(task.task))).map(mission => mission.id);
  const prerequisiteState = completeNanoMissionPrerequisites({ ...target, nanos: document.nanos }, startedIds, data.catalog);
  const synchronized = uncompleteNanoRewards(completeNanoRewards(prerequisiteState, granted, data.catalog), removed, data.catalog);
  if (target.missions?.length !== 128 && data.catalog.nanos.some(n => (granted.includes(n.id) || removed.includes(n.id)) && n.missions.length)) warnings.push('Nano reward mission changes skipped: the destination completion data is unavailable.');
  const missionState = prepareMissionExport(document, synchronized, data.catalog);
  warnings.push(...missionState.warnings);
  // Readable unlock lists cover only controls exposed by the editor. Preserve
  // destination registration bits outside those controls; null means preserve.
  const routes = data.transport.filter(route => route.id > 0 && route.id <= (route.kind === 'skyway' ? 127 : 31));
  const warpMask = routes.filter(route => route.kind !== 'skyway').reduce((mask, route) => mask | 1n << BigInt(route.id - 1), 0n);
  const warp = BigInt(document.profile.WarpLocationFlag) & warpMask | BigInt(target.profile.WarpLocationFlag) & (0xffffffffn ^ warpMask);
  const skyways = document.skyways === null ? target.skyways : Array.from({ length: 16 }, (_, index) => {
    const mask = routes.filter(route => route.kind === 'skyway' && ((route.id - 1) >> 3) === index).reduce((mask, route) => mask | 1 << (route.id - 1 & 7), 0);
    return document.skyways![index] & mask | (target.skyways?.[index] ?? 0) & (255 ^ mask);
  });
  const player: EditorPlayer = { ...structuredClone(document), id: target.id, hints: target.hints,
    appearance: document.appearance ?? target.appearance, missions: missionState.missions, tasks: missionState.tasks, skyways,
    profile: { ...document.profile, WarpLocationFlag: String(warp), BankOwnership: Number(document.profile.BankOwnership) & 15 | Number(target.profile.BankOwnership) & ~15,
      PayZoneFlag: 1, FirstName: target.profile.FirstName, LastName: target.profile.LastName, AccountID: target.profile.AccountID, Slot: target.profile.Slot },
    friends: [...target.friends], blocks: [...target.blocks],
    nanos: document.nanos.map(n => ({ id: n.id, skill: n.skill, stamina: target.nanos.find(v => v.id === n.id)?.stamina ?? 150 })),
    races: document.races.map((race, index) => {
      const { key: _key, ...fields } = race;
      const existing = target.races.find(r => !usedRaces.has(r.key) && (['course', 'score', 'rings', 'time', 'timestamp'] as const).every(f => r[f] === fields[f]));
      if (existing) { usedRaces.add(existing.key); return existing; }
      return { key: `new-race-${index}`, ...fields };
    })
  };
  return { player, warnings };
}

/** Rebase a full snapshot for a new database record. */
export function prepareNewPlayerExport(document: PortablePlayer, id: number, account: number, slot: number, data: PlayerEditorData, build: string): { player: EditorPlayer; warnings: string[] } {
  const target = newEditorPlayer(id, account, slot, { x: Number(document.profile.XCoordinate), y: Number(document.profile.YCoordinate), z: Number(document.profile.ZCoordinate) });
  target.profile.FirstName = document.profile.FirstName;
  target.profile.LastName = document.profile.LastName;
  const source = structuredClone(document);
  source.appearance ??= target.appearance;
  source.missions ??= target.missions;
  source.skyways ??= target.skyways;
  // Apply tutorial completions unless explicitly edited.
  if (!source.missionEdits?.resetAll) for (const mission of characterCreationDefaults(build).completedMissions) {
    if (!source.missionEdits?.completionIds.includes(mission)) source.missions![(mission - 1) >> 3] |= 1 << ((mission - 1) & 7);
  }
  // resetAll copies completion flags and restarts active missions at their initial tasks.
  source.missionEdits = { ...emptyMissionEdits(), resetAll: true };
  return preparePlayerExport(source, target, data);
}
