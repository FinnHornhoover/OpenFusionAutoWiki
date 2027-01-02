import type { EditorCatalog, EditorPlayer } from './playerEditor';

function nanoIds(catalog: EditorCatalog) {
  const toDatabase = new Map<number, number>(), toEditor = new Map<number, number>();
  for (const nano of catalog.nanos) {
    const id = nano.databaseId;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || toDatabase.has(nano.id) || toEditor.has(id)) throw new Error('Nano database mappings are missing or invalid for this build. Regenerate the site data.');
    toDatabase.set(nano.id, id);
    toEditor.set(id, nano.id);
  }
  return { toDatabase, toEditor };
}

// The editor uses m_iNanoNumber; DB rows and equipped slots use the XDT row index.
function translate(player: EditorPlayer, catalog: EditorCatalog, fromDatabase: boolean): EditorPlayer {
  const { toDatabase, toEditor } = nanoIds(catalog);
  const ids = fromDatabase ? toEditor : toDatabase;
  const convert = (id: number) => {
    const mapped = ids.get(id);
    if (mapped !== undefined) return mapped;
    if (fromDatabase && toDatabase.has(id)) throw new Error(`Unknown Nano database ID ${id} conflicts with this build's editor IDs.`);
    return id;
  };
  return {
    ...player,
    profile: { ...player.profile, Nano1: convert(Number(player.profile.Nano1)), Nano2: convert(Number(player.profile.Nano2)), Nano3: convert(Number(player.profile.Nano3)) },
    nanos: player.nanos.map(nano => ({ ...nano, id: convert(nano.id) }))
  };
}

export const decodePlayerNanos = (player: EditorPlayer, catalog: EditorCatalog): EditorPlayer => translate(player, catalog, true);
export const encodePlayerNanos = (player: EditorPlayer, catalog: EditorCatalog): EditorPlayer => translate(player, catalog, false);

export function databaseNanoCatalog(catalog: EditorCatalog): EditorCatalog {
  const { toDatabase } = nanoIds(catalog);
  return { ...catalog, nanos: catalog.nanos.map(nano => ({ ...nano, id: toDatabase.get(nano.id)! })) };
}
