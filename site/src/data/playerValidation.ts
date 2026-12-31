import { appearanceFields, profileFields } from './playerEditor';
import { validTimeLimit } from './inventoryItemMetadata';
import type { PortablePlayer } from './playerWorkspace';

const fields = profileFields.filter(f => f !== 'AccountID' && f !== 'Slot');
const arrays = ['nanos', 'tasks', 'boosters', 'friends', 'blocks', 'races', 'codes'] as const;
const int = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v);
const object = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
export function validatePortablePlayer(value: unknown): asserts value is PortablePlayer {
  if (!object(value) || !object(value.profile)) throw new Error('Character data is missing profile fields.');
  const profile = value.profile;
  if (fields.some(f => !(f in profile))) throw new Error('Character data is missing profile fields.');
  for (const field of fields) {
    const v = profile[field];
    if (field === 'FirstName' || field === 'LastName') { if (typeof v !== 'string' || v.includes('\0')) throw new Error('Invalid character name.'); }
    else if (field === 'WarpLocationFlag') { if (!/^\d+$/.test(String(v)) || BigInt(String(v)) > 0xffffffffn) throw new Error('Invalid transport mask.'); }
    else if (!int(v)) throw new Error(`Invalid ${field}.`);
  }
  if (Number(profile.Level) < 1 || Number(profile.Level) > 36) throw new Error('Level must be between 1 and 36.');
  if (value.missionEdits !== undefined) {
    const edits = value.missionEdits;
    if (!object(edits) || typeof edits.resetAll !== 'boolean') throw new Error('Invalid mission edit flags.');
    for (const [key, max] of [['completionIds', 1024], ['activeIds', 1024], ['removedTaskIds', 2147483647]] as const) {
      const ids = edits[key];
      if (!Array.isArray(ids) || ids.some(id => !int(id) || id < 1 || id > max) || new Set(ids).size !== ids.length) throw new Error(`Invalid mission edits ${key}.`);
    }
  }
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
  for (const r of rows('races')) if (!object(r) || ![r.course, r.score, r.rings].every(int) || typeof r.time !== 'string' || typeof r.timestamp !== 'string' || !/^\d+$/.test(r.time) || !/^\d+$/.test(r.timestamp)) throw new Error('Invalid race result.');
}
