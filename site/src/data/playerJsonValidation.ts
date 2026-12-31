import { appearanceColors } from './playerAppearance';
import { emptyMissionEdits, maskBit, supportsBoosters } from './playerEditor';
import type { PlayerEditorData } from './playerEditorCatalog';
import { activeMissionSlots, missionSlotGroups } from './playerMissionSlots';
import { availableGuides, TAROS_CAP } from './playerProfileRules';
import type { PortablePlayer } from './playerWorkspace';
import { MAX_ITEM_INTEGER, MIN_ITEM_INTEGER, resolveTimeLimit } from './inventoryItemMetadata';

export function jsonInteger(value: unknown, label: string, min = 0, max = MAX_ITEM_INTEGER): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Error(`${label} must be an integer between ${min} and ${max}.`);
  return value;
}

export function jsonInt64(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(value) || BigInt(value) > 0x7fffffffffffffffn) throw new Error(`${label} must be a decimal string between 0 and 9223372036854775807.`);
  return value;
}

/** Validate the editable values against this build before changing the workspace. */
export function validatePlayerJsonValues(player: PortablePlayer, build: string, data: PlayerEditorData): void {
  const profile = player.profile;
  const level = jsonInteger(profile.Level, 'Level', 1, 36);
  const cap = data.playerStats.find(row => row.level === level)?.fmLimit;
  if (cap === undefined) throw new Error('Player stats are unavailable for this level. Reload the page before importing.');
  jsonInteger(profile.FusionMatter, 'Fusion Matter', 0, cap);
  jsonInteger(profile.Taros, 'Taros', 0, TAROS_CAP);
  jsonInteger(profile.BatteryW, 'Weapon Boost', 0, 9999);
  jsonInteger(profile.BatteryN, 'Nano Potion', 0, 9999);
  if (!availableGuides(level).includes(Number(profile.Mentor))) throw new Error('The selected guide is unavailable at this level.');
  for (const axis of ['XCoordinate', 'YCoordinate', 'ZCoordinate'] as const) jsonInteger(profile[axis], axis, MIN_ITEM_INTEGER);
  if (!(typeof profile.WarpLocationFlag === 'string' && /^\d+$/.test(profile.WarpLocationFlag) || typeof profile.WarpLocationFlag === 'number' && Number.isInteger(profile.WarpLocationFlag)) || BigInt(profile.WarpLocationFlag) < 0n || BigInt(profile.WarpLocationFlag) > 0xffffffffn) throw new Error('Invalid transport registration flags.');
  jsonInteger(profile.BankOwnership, 'Bank ownership', 0, build === 'retrobution' ? 15 : 0);

  const appearance = player.appearance;
  if (appearance) {
    const palettes = appearanceColors(build);
    jsonInteger(appearance.Gender, 'Gender', 1, 2);
    jsonInteger(appearance.Body, 'Build', 0, 2);
    jsonInteger(appearance.Height, 'Height', 0, 4);
    for (const key of ['EyeColor', 'HairColor', 'SkinColor'] as const) jsonInteger(appearance[key], key, 1, palettes[key].length);
    for (const [key, styles] of [['HairStyle', data.catalog.appearance?.hairstyles], ['FaceStyle', data.catalog.appearance?.faces]] as const) {
      jsonInteger(appearance[key], key, 1);
      const valid = styles ? styles.some(style => style.id === appearance[key] && style.gender === appearance.Gender)
        : key === 'HairStyle' ? appearance.Gender === 1 ? appearance[key] <= 23 : appearance[key] >= 25 && appearance[key] <= 45
          : appearance.Gender === 1 ? appearance[key] <= 5 || build === 'retrobution' && [11, 13].includes(appearance[key]) : appearance[key] >= 6 && appearance[key] <= 10 || build === 'retrobution' && [12, 14].includes(appearance[key]);
      if (!valid) throw new Error(`${key} is unavailable for this build and gender.`);
    }
  }

  const owned = new Set(player.nanos.map(nano => nano.id));
  for (const nano of player.nanos) {
    jsonInteger(nano.id, 'Nano ID', 1);
    jsonInteger(nano.skill, 'Nano power ID');
    const spec = data.catalog.nanos.find(spec => spec.id === nano.id);
    if (!spec || spec.available === false || spec.level > level) throw new Error(`Nano ${nano.id} is unavailable at this level/build.`);
    if (!spec.skills.includes(nano.skill)) throw new Error(`Power ${nano.skill} does not belong to Nano ${nano.id}.`);
  }
  for (const nano of data.catalog.nanos) if (nano.mandatory && nano.level <= level && !owned.has(nano.id)) throw new Error(`Nano ${nano.id} is mandatory at this level.`);
  const equipped = (['Nano1', 'Nano2', 'Nano3'] as const).map(key => jsonInteger(profile[key], key));
  if (equipped.some(id => id !== 0 && !owned.has(id))) throw new Error('Equipped Nanos must be owned.');
  if (new Set(equipped.filter(Boolean)).size !== equipped.filter(Boolean).length) throw new Error('A Nano cannot occupy more than one equipped slot.');

  const edits = player.missionEdits ?? emptyMissionEdits();
  if ((edits.resetAll || edits.completionIds.length) && player.missions?.length !== 128) throw new Error('Mission completion edits require loaded completion data.');
  if (edits.activeIds.some(id => !data.catalog.missions.some(mission => mission.id === id))) throw new Error('Unknown edited mission ID.');
  const missions = new Set<number>();
  for (const task of player.tasks) {
    jsonInteger(task.task, 'Active mission task ID', 1);
    task.counters.forEach(value => jsonInteger(value, 'Active mission counter', MIN_ITEM_INTEGER));
    const mission = data.catalog.missions.find(mission => mission.tasks.includes(task.task));
    if (!mission) {
      if (task.key.startsWith('new:') || edits.resetAll) throw new Error(`Unknown active mission task ${task.task}.`);
      continue; // An untouched imported task is only a display snapshot.
    }
    if (missions.has(mission.id)) throw new Error('A mission cannot occupy more than one active slot.');
    missions.add(mission.id);
    if ((edits.resetAll || edits.activeIds.includes(mission.id) || edits.completionIds.includes(mission.id)) && maskBit(player.missions, mission.id - 1)) throw new Error(`${mission.name} cannot be both completed and active.`);
    if (task.key.startsWith('new:') && !edits.resetAll && !edits.activeIds.includes(mission.id)) throw new Error(`${mission.name} must be marked edited to restart it.`);
    if (task.key.startsWith('new:') && (task.task !== mission.task || JSON.stringify(task.counters) !== JSON.stringify(mission.counters))) throw new Error(`${mission.name} must restart at its initial task and counters.`);
  }
  const slots = activeMissionSlots(player.tasks, data.catalog);
  for (const group of missionSlotGroups) if ((edits.resetAll || edits.activeIds.length) && slots[group.kind].length > group.capacity) throw new Error(`${group.label} allows ${group.capacity} active ${group.capacity === 1 ? 'mission' : 'missions'}.`);

  if (!supportsBoosters(build) && player.boosters.length) throw new Error('Boosters are unavailable in this build.');
  for (const booster of player.boosters) {
    if (![9, 10, 11].includes(booster.slot) || booster.id !== [155, 153, 154][booster.slot - 9] || booster.opt !== 1) throw new Error('Invalid booster registration.');
    if (resolveTimeLimit(booster.time) <= 0) throw new Error('Booster expiration must be a positive timestamp.');
  }
  for (const race of player.races) {
    jsonInteger(race.course, 'Racing Infected Zone ID', 1);
    if (!data.racingCourses.some(course => course.id === race.course)) throw new Error(`Unknown racing Infected Zone ${race.course}.`);
    jsonInteger(race.score, 'Racing score');
    jsonInteger(race.rings, 'Racing pods');
    // Historical values are retained even when current course limits have changed.
    jsonInt64(race.time, 'Racing elapsed seconds');
    jsonInt64(race.timestamp, 'Racing timestamp');
  }
}
