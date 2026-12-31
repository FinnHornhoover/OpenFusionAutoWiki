import { characterName } from './characterName';
import { ignKey } from './inventoryCharacters';
import { appearanceColors } from './playerAppearance';
import { emptyMissionEdits, maskBit, supportsBoosters, type MissionEdits } from './playerEditor';
import type { PlayerEditorData } from './playerEditorCatalog';
import { jsonInt64, jsonInteger, validatePlayerJsonValues } from './playerJsonValidation';
import { validatePortablePlayer } from './playerValidation';
import { setPortableName, type PortablePlayer } from './playerWorkspace';
import { MIN_ITEM_INTEGER, type PlannerTimeLimit } from './inventoryItemMetadata';

const GUIDES = { edd: 1, dexter: 2, mojoJojo: 3, ben: 4, computress: 5 } as const;
const BODIES = ['heavy', 'medium', 'light'] as const;
const HEIGHTS = ['shortest', 'short', 'medium', 'tall', 'tallest'] as const;
const BANKS = { gold: 8, emerald: 2, ruby: 1, sapphire: 4 } as const;
const BOOSTERS = ['quester', 'fusionHunter', 'infectedZoneRacer'] as const;
type Guide = keyof typeof GUIDES;
type Bank = keyof typeof BANKS;
type IndexedStyle = { id: number; name?: string };
type PaletteColor = { id: number; hex?: string };
type Expiration = { mode: 'absolute'; at: string } | { mode: 'afterExport'; seconds: number };
type RecordedAt = string | { epochSeconds: string };

export interface PlayerJsonCharacter {
  profile: { firstName: string; lastName: string; level: number; fusionMatter: number; taros: number; weaponBoost: number; nanoPotion: number; guide: Guide };
  position: { x: number; y: number; z: number };
  equippedNanos: (number | null)[];
  appearance: null | {
    gender: 'boy' | 'girl'; body: typeof BODIES[number]; height: typeof HEIGHTS[number];
    hairStyle: IndexedStyle; faceStyle: IndexedStyle; hairColor: PaletteColor; eyeColor: PaletteColor; skinColor: PaletteColor;
  };
  completedMissionIds: number[] | null;
  unlocks: { scamperIds: number[]; wooshIds?: number[]; skywayIds: number[] | null; banks?: Bank[] };
  nanos: { id: number; powerId: number }[];
  activeMissions: { taskId: number; counters: number[]; restart?: boolean }[];
  missionEdits: MissionEdits;
  boosters?: { type: typeof BOOSTERS[number]; expiration: Expiration }[];
  racingHistory: { infectedZoneId: number; score: number; pods: number; elapsedSeconds: string; recordedAt: RecordedAt }[];
  redeemedCodes: string[];
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function list(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array.`);
  return value;
}
function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || /[\x00-\x1f]/.test(value)) throw new Error(`${label} must be text without control characters.`);
  return value;
}
function choice<T extends string>(value: unknown, choices: readonly T[], label: string): T {
  if (!choices.includes(value as T)) throw new Error(`${label} must be one of: ${choices.join(', ')}.`);
  return value as T;
}
function unique<T>(values: T[], label: string): T[] {
  if (new Set(values).size !== values.length) throw new Error(`${label} contains duplicate entries.`);
  return values;
}
function maskIds(bytes: number[] | null): number[] | null {
  return bytes === null ? null : Array.from({ length: bytes.length * 8 }, (_, index) => index + 1).filter(id => maskBit(bytes, id - 1));
}
function idMask(value: unknown, size: number, label: string): number[] | null {
  if (value === null) return null;
  const ids = unique(list(value, label).map(id => jsonInteger(id, `${label} ID`, 1, size * 8)), label);
  const bytes = Array<number>(size).fill(0);
  for (const id of ids) bytes[id - 1 >> 3] |= 1 << (id - 1 & 7);
  return bytes;
}
function registrations(data: PlayerEditorData, kind: 'scamper' | 'woosh' | 'skyway') {
  return data.transport.filter(route => route.kind === kind && route.id > 0 && route.id <= (kind === 'skyway' ? 127 : 31));
}
function transportIds(value: unknown, data: PlayerEditorData, kind: 'scamper' | 'woosh' | 'skyway'): number[] {
  const ids = unique(list(value, `${kind} IDs`).map(id => jsonInteger(id, `${kind} ID`, 1, kind === 'skyway' ? 127 : 31)), `${kind} IDs`);
  if (ids.some(id => !registrations(data, kind).some(route => route.id === id))) throw new Error(`Unknown ${kind} registration ID for this build.`);
  return ids;
}

/** UTC dates retain whole seconds; raw epochs cover values outside four-digit calendar years. */
function dateText(value: string): RecordedAt {
  const seconds = BigInt(jsonInt64(value, 'Timestamp'));
  if (seconds > 253402300799n) return { epochSeconds: value };
  return new Date(Number(seconds) * 1000).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}
function dateSeconds(value: unknown, label: string): string {
  const date = text(value, label);
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC$/.test(date)) throw new Error(`${label} must use YYYY-MM-DD HH:mm:ss UTC.`);
  const milliseconds = Date.parse(date.replace(' ', 'T').replace(' UTC', 'Z'));
  if (!Number.isFinite(milliseconds) || milliseconds < 0 || dateText(String(milliseconds / 1000)) !== date) throw new Error(`Invalid ${label}.`);
  return String(milliseconds / 1000);
}
function expiration(value: unknown): PlannerTimeLimit {
  const entry = record(value, 'Booster expiration');
  const mode = choice(entry.mode, ['absolute', 'afterExport'], 'Expiration mode');
  return mode === 'absolute' ? jsonInteger(Number(dateSeconds(entry.at, 'Booster expiration date')), 'Booster expiration', 1)
    : { afterExportSeconds: jsonInteger(entry.seconds, 'Seconds after export', 1) };
}
function expirationDate(value: number): string {
  const date = dateText(String(jsonInteger(value, 'Booster expiration', 1)));
  if (typeof date !== 'string') throw new Error('Booster expiration cannot be represented as a date.');
  return date;
}
function indexedStyle(value: unknown, label: string): number {
  const entry = record(value, label);
  if (entry.name !== undefined) text(entry.name, `${label} name`); // Informational; the ID is authoritative.
  return jsonInteger(entry.id, `${label} ID`, 1);
}
function paletteColor(value: unknown, palette: string[], label: string): number {
  const entry = record(value, label), id = jsonInteger(entry.id, `${label} ID`, 1, palette.length);
  if (entry.hex !== undefined && (typeof entry.hex !== 'string' || entry.hex.toUpperCase() !== palette[id - 1].toUpperCase())) throw new Error(`${label} hex must match palette ID ${id}; change the ID or remove the hex label.`);
  return id;
}

function encodePlayer(document: PortablePlayer, name: string, build: string, data: PlayerEditorData): PlayerJsonCharacter {
  const player = setPortableName(document, name), p = player.profile, a = player.appearance;
  const guide = (Object.keys(GUIDES) as Guide[]).find(key => GUIDES[key] === p.Mentor);
  if (!guide) throw new Error(`${name}: unknown guide ${p.Mentor}.`);
  if (a) {
    jsonInteger(a.Gender, 'Gender', 1, 2);
    jsonInteger(a.Body, 'Build', 0, 2);
    jsonInteger(a.Height, 'Height', 0, 4);
  }
  const palettes = appearanceColors(build);
  const style = (id: number, styles: { id: number; name: string }[] | undefined) => {
    const name = styles?.find(style => style.id === id)?.name;
    return { id, ...(name ? { name } : {}) };
  };
  const color = (id: number, palette: string[]) => ({ id, ...(palette[id - 1] ? { hex: palette[id - 1] } : {}) });
  const warp = BigInt(p.WarpLocationFlag);
  const registered = (kind: 'scamper' | 'woosh') => [...new Set(registrations(data, kind).filter(route => Boolean(warp & 1n << BigInt(route.id - 1))).map(route => route.id))].sort((a, b) => a - b);
  return {
    profile: { firstName: String(p.FirstName), lastName: String(p.LastName), level: Number(p.Level), fusionMatter: Number(p.FusionMatter), taros: Number(p.Taros), weaponBoost: Number(p.BatteryW), nanoPotion: Number(p.BatteryN), guide },
    position: { x: Number(p.XCoordinate), y: Number(p.YCoordinate), z: Number(p.ZCoordinate) },
    equippedNanos: [p.Nano1, p.Nano2, p.Nano3].map(id => Number(id) || null),
    appearance: a ? {
      gender: a.Gender === 1 ? 'boy' : 'girl', body: BODIES[a.Body], height: HEIGHTS[a.Height],
      hairStyle: style(a.HairStyle, data.catalog.appearance?.hairstyles), faceStyle: style(a.FaceStyle, data.catalog.appearance?.faces),
      hairColor: color(a.HairColor, palettes.HairColor), eyeColor: color(a.EyeColor, palettes.EyeColor), skinColor: color(a.SkinColor, palettes.SkinColor),
    } : null,
    completedMissionIds: maskIds(player.missions),
    unlocks: {
      scamperIds: registered('scamper'), ...(build === 'retrobution' ? { wooshIds: registered('woosh') } : {}),
      skywayIds: player.skyways === null ? null : [...new Set(registrations(data, 'skyway').filter(route => maskBit(player.skyways, route.id - 1)).map(route => route.id))].sort((a, b) => a - b),
      ...(build === 'retrobution' ? { banks: (Object.keys(BANKS) as Bank[]).filter(bank => Number(p.BankOwnership) & BANKS[bank]) } : {}),
    },
    nanos: [...player.nanos].sort((a, b) => a.id - b.id).map(nano => ({ id: nano.id, powerId: nano.skill })),
    activeMissions: player.tasks.map(task => ({ taskId: task.task, counters: [...task.counters], ...(task.key.startsWith('new:') ? { restart: true } : {}) })),
    missionEdits: structuredClone(player.missionEdits ?? emptyMissionEdits()),
    ...(supportsBoosters(build) ? { boosters: [...player.boosters].sort((a, b) => a.slot - b.slot).map(booster => ({
      type: BOOSTERS[booster.slot - 9], expiration: typeof booster.time === 'number' ? { mode: 'absolute' as const, at: expirationDate(booster.time) } : { mode: 'afterExport' as const, seconds: booster.time.afterExportSeconds },
    })) } : {}),
    racingHistory: [...player.races].sort((a, b) => a.course - b.course || (BigInt(a.timestamp) < BigInt(b.timestamp) ? -1 : BigInt(a.timestamp) > BigInt(b.timestamp) ? 1 : 0)).map(race => ({ infectedZoneId: race.course, score: race.score, pods: race.rings, elapsedSeconds: race.time, recordedAt: dateText(race.timestamp) })),
    redeemedCodes: [...player.codes].sort((a, b) => a.localeCompare(b)),
  };
}

function decodePlayer(value: unknown, build: string, data: PlayerEditorData): PortablePlayer {
  const entry = record(value, 'Character'), p = record(entry.profile, 'Profile'), position = record(entry.position, 'Position'), unlocks = record(entry.unlocks, 'Unlocks');
  const edits = record(entry.missionEdits, 'Mission edits');
  if (typeof edits.resetAll !== 'boolean') throw new Error('Mission resetAll must be a boolean.');
  const editedIds = (key: string, max: number) => unique(list(edits[key], `Mission edits ${key}`).map(id => jsonInteger(id, `Mission edits ${key} ID`, 1, max)), `Mission edits ${key}`);
  const firstName = text(p.firstName, 'First name'), lastName = text(p.lastName, 'Last name');
  characterName(firstName, lastName);
  const slots = list(entry.equippedNanos, 'Equipped Nanos');
  if (slots.length !== 3) throw new Error('Equipped Nanos must contain exactly three slots. Use null for empty slots.');
  const equipped = slots.map(id => id === null ? 0 : jsonInteger(id, 'Equipped Nano ID', 1));
  const scamper = transportIds(unlocks.scamperIds, data, 'scamper');
  const woosh = build === 'retrobution' ? transportIds(unlocks.wooshIds, data, 'woosh') : [];
  if (build !== 'retrobution' && (unlocks.wooshIds !== undefined || unlocks.banks !== undefined)) throw new Error('WOOSH and colored banks are only available in Retrobution.');
  const skyway = unlocks.skywayIds === null ? null : transportIds(unlocks.skywayIds, data, 'skyway');
  const banks = build === 'retrobution' ? unique(list(unlocks.banks, 'Unlocked banks').map(bank => choice(bank, Object.keys(BANKS) as Bank[], 'Bank')), 'Unlocked banks') : [];
  const palettes = appearanceColors(build), a = entry.appearance === null ? null : record(entry.appearance, 'Appearance');
  const appearance = a ? {
    Gender: choice(a.gender, ['boy', 'girl'], 'Gender') === 'boy' ? 1 : 2,
    Body: BODIES.indexOf(choice(a.body, BODIES, 'Build')), Height: HEIGHTS.indexOf(choice(a.height, HEIGHTS, 'Height')),
    HairStyle: indexedStyle(a.hairStyle, 'Hairstyle'), FaceStyle: indexedStyle(a.faceStyle, 'Face style'),
    HairColor: paletteColor(a.hairColor, palettes.HairColor, 'Hair color'), EyeColor: paletteColor(a.eyeColor, palettes.EyeColor, 'Eye color'), SkinColor: paletteColor(a.skinColor, palettes.SkinColor, 'Skin color'),
  } : null;
  if (!supportsBoosters(build) && entry.boosters !== undefined) throw new Error('Boosters are unavailable in this build.');
  const player: PortablePlayer = {
    profile: {
      FirstName: firstName, LastName: lastName, Level: jsonInteger(p.level, 'Level', 1, 36), FusionMatter: jsonInteger(p.fusionMatter, 'Fusion Matter'), Taros: jsonInteger(p.taros, 'Taros'),
      BatteryW: jsonInteger(p.weaponBoost, 'Weapon Boost'), BatteryN: jsonInteger(p.nanoPotion, 'Nano Potion'), Mentor: GUIDES[choice(p.guide, Object.keys(GUIDES) as Guide[], 'Guide')], PayZoneFlag: 1,
      XCoordinate: jsonInteger(position.x, 'Position X', MIN_ITEM_INTEGER), YCoordinate: jsonInteger(position.y, 'Position Y', MIN_ITEM_INTEGER), ZCoordinate: jsonInteger(position.z, 'Position Z', MIN_ITEM_INTEGER),
      Nano1: equipped[0], Nano2: equipped[1], Nano3: equipped[2], WarpLocationFlag: String([...scamper, ...woosh].reduce((mask, id) => mask | 1n << BigInt(id - 1), 0n)),
      BankOwnership: banks.reduce((mask, bank) => mask | BANKS[bank], 0),
    },
    appearance, missions: idMask(entry.completedMissionIds, 128, 'Completed missions'), skyways: skyway === null ? null : idMask(skyway, 16, 'Skyways'), hints: null, friends: [], blocks: [],
    missionEdits: { completionIds: editedIds('completionIds', 1024), activeIds: editedIds('activeIds', 1024), removedTaskIds: editedIds('removedTaskIds', 2147483647), resetAll: edits.resetAll },
    nanos: list(entry.nanos, 'Nanos').map(value => { const nano = record(value, 'Nano'); return { id: jsonInteger(nano.id, 'Nano ID', 1), skill: jsonInteger(nano.powerId, 'Nano power ID'), stamina: 150 }; }),
    tasks: list(entry.activeMissions, 'Active missions').map((value, index) => {
      const task = record(value, 'Active mission');
      if (task.restart !== undefined && typeof task.restart !== 'boolean') throw new Error('Mission restart must be a boolean.');
      const counters = list(task.counters, 'Active mission counters').map(counter => jsonInteger(counter, 'Active mission counter', MIN_ITEM_INTEGER));
      if (counters.length !== 3) throw new Error('Active missions must contain exactly three counters.');
      return { key: task.restart === true ? `new:json-task-${index}` : `json-task-${index}`, task: jsonInteger(task.taskId, 'Active mission task ID', 1), counters };
    }),
    boosters: supportsBoosters(build) ? list(entry.boosters, 'Boosters').map(value => {
      const booster = record(value, 'Booster'), index = BOOSTERS.indexOf(choice(booster.type, BOOSTERS, 'Booster type'));
      return { slot: index + 9, id: [155, 153, 154][index], opt: 1, time: expiration(booster.expiration) };
    }) : [],
    races: list(entry.racingHistory, 'Racing history').map((value, index) => {
      const race = record(value, 'Race result');
      const timestamp = typeof race.recordedAt === 'string' ? dateSeconds(race.recordedAt, 'Racing date') : jsonInt64(record(race.recordedAt, 'Raw racing date').epochSeconds, 'Racing timestamp');
      return { key: `json-race-${index}`, course: jsonInteger(race.infectedZoneId, 'Racing Infected Zone ID', 1), score: jsonInteger(race.score, 'Racing score'), rings: jsonInteger(race.pods, 'Racing pods'), time: jsonInt64(race.elapsedSeconds, 'Racing elapsed seconds'), timestamp };
    }),
    codes: list(entry.redeemedCodes, 'Redeemed codes').map(code => text(code, 'Redeemed code')),
  };
  return player;
}

export function playerJson(build: string, characters: { name: string; player: PortablePlayer }[], data: PlayerEditorData): string {
  const players = [...characters].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })).map(({ name, player }) => encodePlayer(player, name, build, data));
  return JSON.stringify({ build, characters: players }, null, 2) + '\n';
}

export function importPlayerJson(source: string, build: string, data: PlayerEditorData): { name: string; player: PortablePlayer }[] {
  let value: unknown;
  try { value = JSON.parse(source); } catch { throw new Error('Choose a valid Player Editor JSON file.'); }
  const file = record(value, 'Player Editor JSON');
  if (file.build !== build) throw new Error(`JSON belongs to ${String(file.build)}. Switch to that build before importing.`);
  const characters = list(file.characters, 'Characters').map(value => decodePlayer(value, build, data));
  if (!characters.length) throw new Error('JSON contains no characters.');
  const names = new Set<string>();
  return characters.map(player => {
    validatePortablePlayer(player);
    validatePlayerJsonValues(player, build, data);
    const name = characterName(String(player.profile.FirstName), String(player.profile.LastName));
    if (names.has(ignKey(name))) throw new Error(`Duplicate character IGN: ${name}.`);
    names.add(ignKey(name));
    return { name, player };
  });
}
