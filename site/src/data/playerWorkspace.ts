import { ignKey } from './inventoryCharacters';
import type { CharacterRoster } from './characterRoster';
import { applyNanoLevelRules, completeNanoRewards, newEditorPlayer, playerName, type EditorPlayer, type EditorSnapshot } from './playerEditor';
import { editorSpawn, type PlayerEditorData } from './playerEditorCatalog';

export type PortablePlayer = Omit<EditorPlayer, 'id' | 'profile' | 'friends' | 'blocks'> & {
  profile: Omit<EditorPlayer['profile'], 'AccountID' | 'Slot'>;
  friends: string[];
  blocks: string[];
};
export interface PlayerWorkspace { selected: string; players: Record<string, PortablePlayer> }
export function portablePlayer(player: EditorPlayer, names: ReadonlyMap<number, string>): PortablePlayer {
  const { id: _id, profile, friends, blocks, ...values } = structuredClone(player);
  const { AccountID: _account, Slot: _slot, ...fields } = profile;
  return { ...values, profile: { ...fields, PayZoneFlag: 1 }, friends: friends.flatMap(id => names.has(id) ? [names.get(id)!] : []), blocks: blocks.flatMap(id => names.has(id) ? [names.get(id)!] : []) };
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
  if (data.catalog.nanos.some(n => n.mandatory)) {
    player.missions![0] |= 3;
    player.profile.Nano1 = player.nanos.find(n => n.id === 1)?.id ?? 0;
  }
  return setPortableName(portablePlayer(player, new Map()), name);
}
export function reconcilePlayerWorkspace(workspace: PlayerWorkspace, roster: CharacterRoster, data: PlayerEditorData, build: string): PlayerWorkspace {
  const players = { ...workspace.players };
  for (const c of roster.characters) {
    // Retain private documents when a name is removed from the other editor.
    const old = players[c.id] ?? Object.values(players).find(p => ignKey(String(p.profile.FirstName) + ' ' + String(p.profile.LastName)) === ignKey(c.name));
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

/** Resolve names and rebase record keys against the destination database. */
export function preparePlayerExport(document: PortablePlayer, target: EditorPlayer, snapshot: EditorSnapshot, data: PlayerEditorData): { player: EditorPlayer; warnings: string[] } {
  const warnings: string[] = [];
  const resolve = (name: string): number[] => {
    const matches = snapshot.players.filter(p => ignKey(playerName(p)) === ignKey(name));
    if (matches.length !== 1) { warnings.push(`${name}: related character not uniquely found; excluded.`); return []; }
    return [matches[0].id];
  };
  const usedRaces = new Set<string>();
  const player: EditorPlayer = { ...structuredClone(document), id: target.id, hints: target.hints,
    profile: { ...document.profile, PayZoneFlag: 1, FirstName: target.profile.FirstName, LastName: target.profile.LastName, AccountID: target.profile.AccountID, Slot: target.profile.Slot },
    friends: document.friends.flatMap(resolve), blocks: document.blocks.flatMap(resolve),
    nanos: document.nanos.map(n => ({ id: n.id, skill: n.skill, stamina: target.nanos.find(v => v.id === n.id)?.stamina ?? 150 })),
    tasks: document.tasks.flatMap((task, index) => {
      // A mission explicitly started in the editor is a restart, even if its counters
      // happen to match the database. Keep that distinction for quest-item cleanup.
      const existing = task.key.startsWith('new:') ? undefined : target.tasks.find(t => t.task === task.task && JSON.stringify(t.counters) === JSON.stringify(task.counters));
      if (existing) return [existing];
      const mission = data.catalog.missions.find(m => m.tasks.includes(task.task));
      if (!mission?.task) { warnings.push(`Task ${task.task}: unknown mission; excluded.`); return []; }
      if (mission.task !== task.task || JSON.stringify(mission.counters) !== JSON.stringify(task.counters)) warnings.push(`${mission.name}: active mission restarted at its start task.`);
      return [{ key: `new-task-${index}`, task: mission.task, counters: [...mission.counters] }];
    }),
    races: document.races.map((race, index) => {
      const { key: _key, ...fields } = race;
      const existing = target.races.find(r => !usedRaces.has(r.key) && (['course', 'score', 'rings', 'time', 'timestamp'] as const).every(f => r[f] === fields[f]));
      if (existing) { usedRaces.add(existing.key); return existing; }
      return { key: `new-race-${index}`, ...fields };
    })
  };
  return { player, warnings };
}
