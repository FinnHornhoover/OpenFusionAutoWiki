import { csvRows } from './inventoryPlanner';
import { ignKey, normalizeIgn } from './inventoryCharacters';
import { appearanceFields, profileFields } from './playerEditor';
import { validTimeLimit } from './inventoryItemMetadata';
import type { PortablePlayer } from './playerWorkspace';
const fields = profileFields.filter(f => f !== 'AccountID' && f !== 'Slot');
const encode = (value: string) => `"${value.replaceAll('"', '""')}"`;
const safe = (value: string) => value.replace(/^[=+@\-\t\r]/, "'$&");
const unsafe = (value: string) => value.replace(/^'(?=[=+@\-\t\r])/, '');
const arrays = ['nanos', 'tasks', 'boosters', 'friends', 'blocks', 'races', 'codes'] as const;
const masks = ['missions', 'skyways', 'hints'] as const;
export function playerCsv(build: string, characters: { name: string; player: PortablePlayer }[]): string {
  const rows: string[][] = [['Build', 'IGN', 'Section', 'Key', 'Value']];
  for (const { name, player } of [...characters].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))) {
    const add = (section: string, key: string, value: unknown) => rows.push([build, safe(name), section, key, JSON.stringify(value)]);
    for (const f of fields) add('profile', f, f === 'PayZoneFlag' ? 1 : player.profile[f]);
    if (player.appearance) for (const f of appearanceFields) add('appearance', f, player.appearance[f]);
    else add('appearance', 'value', null);
    for (const field of masks) add(field, 'value', player[field]);
    for (const section of arrays) {
      if (section === 'friends' || section === 'blocks') continue;
      if (!player[section].length) add(section, 'empty', []);
      player[section].forEach((value, index) => {
        if (section === 'tasks' || section === 'races') { const { key: _key, ...rest } = value as { key: string }; add(section, String(index + 1), rest); }
        else add(section, String(index + 1), value);
      });
    }
  }
  return rows.map(row => row.map(encode).join(',')).join('\r\n') + '\r\n';
}
const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v);
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
export function validatePortablePlayer(value: unknown): asserts value is PortablePlayer {
  if (!object(value) || !object(value.profile)) throw new Error('CSV is missing profile fields.');
  const profile = value.profile;
  if (fields.some(f => !(f in profile))) throw new Error('CSV is missing profile fields.');
  for (const field of fields) {
    const v = profile[field];
    if (field === 'FirstName' || field === 'LastName') { if (typeof v !== 'string' || v.includes('\0')) throw new Error('Invalid character name.'); }
    else if (field === 'WarpLocationFlag') { if (!/^\d+$/.test(String(v)) || BigInt(String(v)) > 0xffffffffn) throw new Error('Invalid transport mask.'); }
    else if (!int(v)) throw new Error(`Invalid ${field}.`);
  }
  if (Number(profile.Level) < 1 || Number(profile.Level) > 36) throw new Error('Level must be between 1 and 36.');
  if (value.appearance !== null && (!object(value.appearance) || appearanceFields.some(f => !int((value.appearance as Record<string, unknown>)[f])))) throw new Error('Invalid appearance.');
  for (const [field, size] of [['missions', 128], ['skyways', 16], ['hints', 16]] as const) {
    const bytes = value[field];
    if (bytes !== null && (!Array.isArray(bytes) || bytes.length !== size || bytes.some(b => !int(b) || b < 0 || b > 255))) throw new Error(`Invalid ${field} flags.`);
  }
  for (const field of arrays) if (!Array.isArray(value[field])) throw new Error(`Missing ${field} data.`);
  const rows = (field: typeof arrays[number]) => value[field] as unknown[];
  for (const field of ['friends', 'blocks', 'codes'] as const) if (rows(field).some(v => typeof v !== 'string' || !v || v.includes('\0')) || new Set(rows(field)).size !== rows(field).length) throw new Error(`Invalid ${field}.`);
  for (const [field, key] of [['nanos', 'id'], ['tasks', 'task'], ['boosters', 'slot']] as const) if (new Set(rows(field).map(v => object(v) ? v[key] : undefined)).size !== rows(field).length) throw new Error(`Duplicate ${field} entry.`);
  for (const n of rows('nanos')) if (!object(n) || ![n.id, n.skill, n.stamina].every(int)) throw new Error('Invalid Nano.');
  for (const t of rows('tasks')) if (!object(t) || !int(t.task) || !Array.isArray(t.counters) || t.counters.length !== 3 || !t.counters.every(int)) throw new Error('Invalid active mission.');
  if (rows('tasks').length > 6) throw new Error('Choose at most six active missions.');
  for (const b of rows('boosters')) if (!object(b) || ![b.slot, b.id, b.opt].every(int) || !validTimeLimit(b.time)) throw new Error('Invalid booster.');
  for (const r of rows('races')) if (!object(r) || ![r.course, r.score, r.rings].every(int) || !/^\d+$/.test(String(r.time)) || !/^\d+$/.test(String(r.timestamp))) throw new Error('Invalid race result.');
}
export function importPlayerCsv(text: string, build: string): { name?: string; player: PortablePlayer }[] {
  const [header, ...rows] = csvRows(text);
  if (!header) throw new Error('CSV is empty.');
  const column = (name: string) => header.findIndex(h => h.trim().toLowerCase() === name.toLowerCase());
  const b = column('Build'), ign = column('IGN'), s = column('Section'), k = column('Key'), v = column('Value');
  if ([b, s, k, v].some(index => index < 0)) throw new Error('Player CSV requires Build, Section, Key and Value columns.');
  const groups = new Map<string, { name?: string; sections: Map<string, Map<string, unknown>> }>();
  for (const row of rows) {
    if (row.length !== header.length) throw new Error('Incorrect number of CSV columns.');
    if (row[b] !== build) throw new Error(`CSV belongs to ${row[b]}. Switch to that build before importing.`);
    const name = ign < 0 ? undefined : normalizeIgn(unsafe(row[ign]));
    if (ign >= 0 && !name) throw new Error('Every row requires an IGN.');
    const key = name ? ignKey(name) : '';
    const group = groups.get(key) ?? { name, sections: new Map<string, Map<string, unknown>>() };
    const section = row[s];
    if (!['profile', 'appearance', ...masks, ...arrays].includes(section)) throw new Error(`Unknown CSV section ${section}.`);
    if (section === 'profile' && !fields.includes(row[k] as typeof fields[number])) throw new Error(`Unsupported profile field ${row[k]}.`);
    if (section === 'appearance' && row[k] !== 'value' && !appearanceFields.includes(row[k] as typeof appearanceFields[number])) throw new Error('Invalid appearance field.');
    const entries = group.sections.get(section) ?? new Map<string, unknown>();
    if (entries.has(row[k])) throw new Error(`Duplicate ${section} entry for ${name ?? 'character'}.`);
    try { entries.set(row[k], JSON.parse(row[v])); } catch { throw new Error(`Invalid ${section} value.`); }
    group.sections.set(section, entries); groups.set(key, group);
  }
  if (!groups.size) throw new Error('CSV contains no characters.');
  return [...groups.values()].map(({ name, sections }) => {
    const player: Record<string, unknown> = { profile: Object.fromEntries(sections.get('profile') ?? []) };
    const appearance = sections.get('appearance');
    player.appearance = appearance?.has('value') ? appearance.get('value') : Object.fromEntries(appearance ?? []);
    for (const mask of masks) player[mask] = sections.get(mask)?.get('value');
    for (const array of arrays) {
      const entries = sections.get(array);
      // Older CSVs may contain relationships; new exports omit this read-only data.
      if (!entries && (array === 'friends' || array === 'blocks')) { player[array] = []; continue; }
      if (!entries) throw new Error(`Missing ${array} data.`);
      if (entries.has('empty') && (entries.size !== 1 || JSON.stringify(entries.get('empty')) !== '[]')) throw new Error(`Invalid empty ${array}.`);
      player[array] = [...entries].filter(([key]) => key !== 'empty').sort((a, b) => Number(a[0]) - Number(b[0])).map(([key, value]) => {
        if (!/^\d+$/.test(key)) throw new Error(`Invalid ${array} row number.`);
        return (array === 'tasks' || array === 'races') && object(value) ? { ...value, key: `${array}-${key}` } : value;
      });
    }
    (player.profile as Record<string, unknown>).PayZoneFlag = 1;
    validatePortablePlayer(player);
    return { name, player };
  });
}
