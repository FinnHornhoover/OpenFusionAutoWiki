import type { PlannerTimeLimit } from './inventoryItemMetadata';
import { databaseProtocolForBuild } from './inventoryDatabase';
import type { PlannerState } from './inventoryPlanner';
export const profileFields = ['FirstName', 'LastName', 'AccountID', 'Slot', 'Level', 'FusionMatter', 'Taros', 'BatteryW', 'BatteryN', 'Mentor', 'PayZoneFlag', 'XCoordinate', 'YCoordinate', 'ZCoordinate', 'Nano1', 'Nano2', 'Nano3', 'WarpLocationFlag', 'BankOwnership'] as const;
export type ProfileField = typeof profileFields[number];
export const appearanceFields = ['Gender', 'Body', 'Height', 'EyeColor', 'FaceStyle', 'HairColor', 'HairStyle', 'SkinColor'] as const;
export type AppearanceField = typeof appearanceFields[number];
export interface EditorNano {
  id: number;
  skill: number;
  stamina: number;
}
export interface EditorTask {
  key: string;
  task: number;
  counters: number[];
}
export interface EditorBooster {
  slot: number;
  id: number;
  opt: number;
  time: PlannerTimeLimit;
}
export interface EditorRace {
  key: string;
  course: number;
  score: number;
  rings: number;
  time: string;
  timestamp: string;
}
export interface MissionEdits {
  completionIds: number[];
  activeIds: number[];
  removedTaskIds: number[];
  resetAll: boolean;
}
export interface EditorPlayer {
  id: number;
  profile: Record<ProfileField, number | string>;
  appearance: Record<AppearanceField, number> | null;
  missions: number[] | null;
  skyways: number[] | null;
  hints: number[] | null;
  nanos: EditorNano[];
  tasks: EditorTask[];
  missionEdits?: MissionEdits;
  boosters: EditorBooster[];
  friends: number[];
  blocks: number[];
  races: EditorRace[];
  codes: string[];
}
export interface EditorAccount {
  id: number;
  label: string;
  selected: number;
  permission: number;
}
export interface EditorSnapshot {
  protocol: number;
  accounts: EditorAccount[];
  players: EditorPlayer[];
}
export interface EditorMission {
  icon?: string;
  kind?: 'nano' | 'guide' | 'world';
  origin?: 'academy' | 'future' | 'general';
  id: number;
  name: string;
  task: number;
  tasks: number[];
  counters: number[];
  nano: boolean;
  level: number;
  requiredMissions?: number[];
}
export interface EditorCatalog {
  /** Quest item IDs touched by each raw task, including start/end/failure items. */
  taskQuestItems?: Record<number, number[]>;
  courses?: {
    id: number;
    name: string;
  }[];
  appearance?: {
    faces: {
      id: number;
      name: string;
      gender: number;
    }[];
    hairstyles: {
      id: number;
      name: string;
      gender: number;
    }[];
  };
  missions: EditorMission[];
  nanos: {
    id: number;
    databaseId?: number;
    skills: number[];
    level: number;
    mandatory: boolean;
    available?: boolean;
    missions: number[];
  }[];
}
export interface EditorExport {
  players: EditorPlayer[];
  accounts: EditorAccount[];
  /** Account/slot changes can include characters whose player data is untouched. */
  placements?: { player: number; account: number; slot: number }[];
  deletedAccounts?: number[];
  inventories: {
    player: number;
    plan: PlannerState;
  }[];
  catalog: EditorCatalog;
}
export const playerName = (p: EditorPlayer): string => `${p.profile.FirstName} ${p.profile.LastName}`.trim();
export const supportsBoosters = (build: string): boolean => ![104, 20200109].includes(databaseProtocolForBuild(build));
export function maskBit(bytes: number[] | null, index: number): boolean {
  return Boolean(bytes && index >= 0 && index < bytes.length * 8 && bytes[index >> 3] & 1 << index % 8);
}
export function setMaskBit(bytes: number[], index: number, value: boolean): number[] {
  if (!Number.isInteger(index) || index < 0 || index >= bytes.length * 8) throw new Error('Flag is outside the supported range.');
  const next = [...bytes];
  next[index >> 3] = value ? next[index >> 3] | 1 << index % 8 : next[index >> 3] & ~(1 << index % 8);
  return next;
}
export function emptyMissionEdits(): MissionEdits {
  return { completionIds: [], activeIds: [], removedTaskIds: [], resetAll: false };
}
export function markMissionEdits(player: EditorPlayer, changes: Partial<MissionEdits>): EditorPlayer {
  const current = player.missionEdits ?? emptyMissionEdits();
  const merge = (key: 'completionIds' | 'activeIds' | 'removedTaskIds') => [...new Set([...current[key], ...(changes[key] ?? [])])].sort((a, b) => a - b);
  return { ...player, missionEdits: { completionIds: merge('completionIds'), activeIds: merge('activeIds'), removedTaskIds: merge('removedTaskIds'), resetAll: current.resetAll || changes.resetAll === true } };
}
export function newEditorPlayer(id: number, account: number, slot: number, position: {
  x: number;
  y: number;
  z: number;
}): EditorPlayer {
  return {
    id,
    profile: {
      FirstName: 'New',
      LastName: 'Character',
      AccountID: account,
      Slot: slot,
      Level: 1,
      FusionMatter: 0,
      Taros: 0,
      BatteryW: 0,
      BatteryN: 0,
      Mentor: 5,
      PayZoneFlag: 1,
      XCoordinate: position.x,
      YCoordinate: position.y,
      ZCoordinate: position.z,
      Nano1: 0,
      Nano2: 0,
      Nano3: 0,
      WarpLocationFlag: '0',
      BankOwnership: 0
    },
    appearance: {
      Gender: 1,
      Body: 0,
      Height: 0,
      EyeColor: 1,
      FaceStyle: 1,
      HairColor: 1,
      HairStyle: 1,
      SkinColor: 1
    },
    missions: Array(128).fill(0),
    skyways: Array(16).fill(0),
    hints: Array(16).fill(0),
    nanos: [],
    tasks: [],
    boosters: [],
    friends: [],
    blocks: [],
    races: [],
    codes: []
  };
}
export function applyNanoLevelRules(player: EditorPlayer, catalog: EditorCatalog): EditorPlayer {
  const level = Number(player.profile.Level);
  const nanos = player.nanos.filter(n => {
    const spec = catalog.nanos.find(v => v.id === n.id);
    return !spec || spec.level <= level;
  });
  for (const spec of catalog.nanos) if (spec.mandatory && spec.level <= level && !nanos.some(n => n.id === spec.id)) nanos.push({
    id: spec.id,
    skill: spec.skills[0] ?? 0,
    stamina: 150
  });
  const profile = {
    ...player.profile
  };
  for (const field of ['Nano1', 'Nano2', 'Nano3'] as const) if (Number(profile[field]) && !nanos.some(n => n.id === Number(profile[field]))) profile[field] = 0;
  return {
    ...player,
    profile,
    nanos
  };
}

/** Apply a settings edit in progression order: registration, level, Nanos, rewards. */
export function applyNanoProgression(before: EditorPlayer, player: EditorPlayer, catalog: EditorCatalog): EditorPlayer {
  const added = player.nanos.filter(n => !before.nanos.some(old => old.id === n.id));
  const level = added.reduce((level, nano) => {
    const spec = catalog.nanos.find(n => n.id === nano.id && n.available !== false);
    return Math.max(level, spec?.level ?? level);
  }, Number(player.profile.Level));
  const levelChanged = level !== Number(before.profile.Level);
  const ownershipChanged = added.length > 0 || before.nanos.some(n => !player.nanos.some(next => next.id === n.id));
  if (!levelChanged && !ownershipChanged) return player;
  const next = applyNanoLevelRules({ ...player, profile: { ...player.profile, Level: level } }, catalog);
  const granted = levelChanged && catalog.nanos.some(n => n.mandatory) ? next.nanos.map(n => n.id)
    : next.nanos.filter(n => !before.nanos.some(old => old.id === n.id)).map(n => n.id);
  const removed = catalog.nanos.filter(n => n.mandatory && n.level > level && n.level <= Number(before.profile.Level)).map(n => n.id);
  if (next.missions?.length !== 128 && catalog.nanos.some(n => (granted.includes(n.id) || removed.includes(n.id)) && n.missions.length)) {
    throw new Error('The mission completion data has an unsupported format; Nano reward completion cannot be synchronized.');
  }
  return uncompleteNanoRewards(completeNanoRewards(next, granted, catalog), removed, catalog);
}

export function completeNanoRewards(player: EditorPlayer, nanoIds: number[], catalog: EditorCatalog): EditorPlayer {
  return setMissionCompletion(player, catalog.nanos.filter(n => nanoIds.includes(n.id)).flatMap(n => n.missions), true, catalog);
}

export function uncompleteNanoRewards(player: EditorPlayer, nanoIds: number[], catalog: EditorCatalog): EditorPlayer {
  return setMissionCompletion(player, catalog.nanos.filter(n => nanoIds.includes(n.id)).flatMap(n => n.missions), false, catalog);
}

/** Repair owned Nano prerequisites when explicitly starting a dependent mission. */
export function completeNanoMissionPrerequisites(player: EditorPlayer, startedIds: number[], catalog: EditorCatalog): EditorPlayer {
  if (!startedIds.length) return player;
  const required = new Set<number>(), visited = new Set<number>();
  const byId = new Map(catalog.missions.map(m => [m.id, m]));
  const pending = [...startedIds];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    for (const prerequisite of byId.get(id)?.requiredMissions ?? []) {
      required.add(prerequisite);
      pending.push(prerequisite);
    }
  }
  const owned = new Set(player.nanos.map(n => n.id));
  const rewards = catalog.nanos.filter(n => owned.has(n.id)).flatMap(n => n.missions);
  return setMissionCompletion(player, rewards.filter(id => required.has(id) && !startedIds.includes(id)), true, catalog);
}

function setMissionCompletion(player: EditorPlayer, ids: number[], complete: boolean, catalog: EditorCatalog): EditorPlayer {
  let missions = player.missions;
  const affected = new Set(ids.filter(id => id > 0 && id <= 1024));
  if (!affected.size || missions?.length !== 128) return player;
  for (const id of affected) missions = setMaskBit(missions, id - 1, complete);
  const tasks = complete ? player.tasks.filter(t => !catalog.missions.some(m => affected.has(m.id) && m.tasks.includes(t.task))) : player.tasks;
  // Completion and export intent must travel together, including defaults and
  // cross-build conversions that do not pass through the page's change handler.
  return markMissionEdits({
    ...player,
    missions,
    tasks
  }, { completionIds: [...affected], activeIds: complete ? [...affected].filter(id => catalog.missions.some(m => m.id === id)) : [] });
}

export function unlockEligibleNanos(player: EditorPlayer, catalog: EditorCatalog): EditorPlayer {
  const owned = new Set(player.nanos.map(n => n.id));
  const added = catalog.nanos.filter(n => n.available !== false && n.level <= Number(player.profile.Level) && !owned.has(n.id));
  if (!added.length) return player;
  return { ...player, nanos: [...player.nanos, ...added.map(n => ({ id: n.id, skill: n.skills[0] ?? 0, stamina: 150 }))] };
}

export function completeAllMissions(player: EditorPlayer, catalog: EditorCatalog): EditorPlayer {
  if (player.missions?.length !== 128) return player;
  let missions = player.missions;
  const tasks = new Set<number>();
  for (const mission of catalog.missions) {
    if (mission.id < 1 || mission.id > 1024) continue;
    if (!maskBit(missions, mission.id - 1)) missions = setMaskBit(missions, mission.id - 1, true);
    for (const task of mission.tasks) tasks.add(task);
  }
  const remaining = player.tasks.filter(task => !tasks.has(task.task));
  const ids = catalog.missions.filter(mission => mission.id >= 1 && mission.id <= 1024).map(mission => mission.id);
  const edits = player.missionEdits ?? emptyMissionEdits();
  const completionIds = new Set(edits.completionIds), activeIds = new Set(edits.activeIds);
  if (missions === player.missions && remaining.length === player.tasks.length && ids.every(id => completionIds.has(id) && activeIds.has(id))) return player;
  return markMissionEdits({ ...player, missions, tasks: remaining }, { completionIds: ids, activeIds: ids });
}

export function resetAllMissions(player: EditorPlayer): EditorPlayer {
  if (player.missions?.length !== 128 || player.missionEdits?.resetAll && !player.tasks.length && player.missions.every(byte => byte === 0)) return player;
  return markMissionEdits({ ...player, missions: Array(128).fill(0), tasks: [] }, { resetAll: true });
}
