import { useEffect, useState } from 'react';
import { requireCharacterName } from './characterName';
import { ignKey, normalizeIgn } from './inventoryCharacters';

export interface CharacterName { id: string; name: string }
export interface CharacterRoster { characters: CharacterName[]; nextCharacterNumber: number }
const eventName = 'planner-character-roster';
const memory = new Map<string, CharacterRoster>();
const key = (build: string) => `planner-character-roster:v1:${build}`;
export function readCharacterRoster(build: string): CharacterRoster {
  let saved: Partial<CharacterRoster> | null = memory.get(build) ?? null;
  try { saved = JSON.parse(localStorage.getItem(key(build)) ?? 'null') ?? saved;
    if (!saved) saved = JSON.parse(localStorage.getItem(`inventory-planner:v2:${build}`) ?? 'null');
  } catch { /* Memory remains usable without browser storage. */ }
  const characters: CharacterName[] = [];
  for (const c of Array.isArray(saved?.characters) ? saved.characters : []) if (c && typeof c.id === 'string' && c.id && typeof c.name === 'string' && normalizeIgn(c.name) && !characters.some(v => v.id === c.id || ignKey(v.name) === ignKey(c.name))) characters.push({ id: c.id, name: normalizeIgn(c.name) });
  if (!characters.length) characters.push({ id: 'character-1', name: 'Avatar 1' });
  const result = { characters, nextCharacterNumber: Math.max(Number.isSafeInteger(saved?.nextCharacterNumber) && saved!.nextCharacterNumber! > 0 ? saved!.nextCharacterNumber! : 1, ...characters.map(c => Number(/^Avatar (\d+)$/.exec(c.name)?.[1] ?? 0) + 1)) };
  memory.set(build, result);
  return result;
}
export function writeCharacterRoster(build: string, roster: CharacterRoster, options?: { requirePersistence: boolean }): void {
  try { localStorage.setItem(key(build), JSON.stringify(roster)); } catch (error) { if (options?.requirePersistence) throw error; }
  memory.set(build, roster);
  window.dispatchEvent(new CustomEvent(eventName, { detail: build }));
}
export function useCharacterRoster(build: string) {
  const [roster, setRoster] = useState(() => readCharacterRoster(build));
  useEffect(() => {
    const refresh = () => setRoster(readCharacterRoster(build));
    const local = (event: Event) => { if ((event as CustomEvent).detail === build) refresh(); };
    const storage = (event: StorageEvent) => { if (event.key === key(build) || event.key === null) refresh(); };
    window.addEventListener(eventName, local); window.addEventListener('storage', storage); refresh();
    return () => { window.removeEventListener(eventName, local); window.removeEventListener('storage', storage); };
  }, [build]);
  return roster;
}
export function addRosterCharacter(roster: CharacterRoster): CharacterRoster {
  const number = roster.nextCharacterNumber;
  return { characters: [...roster.characters, { id: crypto.randomUUID(), name: `Avatar ${number}` }], nextCharacterNumber: number + 1 };
}
export function renameRosterCharacter(roster: CharacterRoster, id: string, input: string): CharacterRoster {
  const name = requireCharacterName(input);
  if (roster.characters.some(c => c.id !== id && ignKey(c.name) === ignKey(name))) throw new Error('Another character already uses this IGN.');
  return { ...roster, characters: roster.characters.map(c => c.id === id ? { ...c, name } : c) };
}
export function deleteRosterCharacter(roster: CharacterRoster, id: string): CharacterRoster {
  const characters = roster.characters.filter(c => c.id !== id);
  return characters.length ? { ...roster, characters } : { characters: [{ id: crypto.randomUUID(), name: 'Avatar 1' }], nextCharacterNumber: 2 };
}
export function mergeRosterNames(roster: CharacterRoster, names: string[]): CharacterRoster {
  let result = roster;
  for (const name of names) if (!result.characters.some(c => ignKey(c.name) === ignKey(name))) result = { ...result, characters: [...result.characters, { id: crypto.randomUUID(), name: normalizeIgn(name) }] };
  return { ...result, nextCharacterNumber: Math.max(result.nextCharacterNumber, ...result.characters.map(c => Number(/^Avatar (\d+)$/.exec(c.name)?.[1] ?? 0) + 1)) };
}
