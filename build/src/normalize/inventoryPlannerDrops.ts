import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chunkOf, writeIndex } from '../chunk.js';
import { DATA_OUT } from '../paths.js';
import type { DropChance, InfectedZone, InfectedZoneIndexEntry, ItemIndexEntry, Mob, MobIndexEntry } from './types.js';

interface DropSource {
  id: string;
  kind: 'monster' | 'racing';
  name: string;
  icon: string;
  level?: number;
  items: string[];
}

/** Only the planner needs drop membership; keep it out of the general list indexes. */
export async function writeInventoryPlannerDropsIndex(slug: string): Promise<void> {
  const root = join(DATA_OUT, slug);
  async function index<T>(type: string): Promise<T[]> {
    try { return JSON.parse(await readFile(join(root, 'index', `${type}.json`), 'utf8')) as T[]; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }
  const [items, monsters, zones] = await Promise.all([
    index<ItemIndexEntry>('items'), index<MobIndexEntry>('monsters'), index<InfectedZoneIndexEntry>('infected-zones'),
  ]);
  const itemIds = new Set(items.map((item) => item.id));
  const chunks = new Map<string, Promise<Record<string, unknown>>>();
  async function entity<T>(type: string, id: number, chunk: number): Promise<T> {
    const path = join(root, type, `${chunk}.json`);
    let pending = chunks.get(path);
    if (!pending) {
      pending = readFile(path, 'utf8').then((data) => JSON.parse(data) as Record<string, unknown>);
      chunks.set(path, pending);
    }
    const row = (await pending)[String(id)] as T | undefined;
    if (!row) throw new Error(`Missing ${type} ${id} in ${slug}`);
    return row;
  }
  const possible = (chance: DropChance): boolean => chance.boyProbability > 0 || chance.girlProbability > 0;
  const rows: DropSource[] = await Promise.all([
    ...monsters.filter((monster) => monster.inGame).map(async (monster) => {
      const full = await entity<Mob>('monsters', monster.id, chunkOf(monster.id));
      // Monster drops already include the contents of their reward crates.
      return { id: `monster:${monster.id}`, kind: 'monster' as const, name: monster.name, icon: monster.icon, level: monster.level,
        items: full.drops.filter(possible).map((drop) => String(drop.item.id)) };
    }),
    ...zones.filter((zone) => zone.inGame).map(async (zone) => {
      const full = await entity<InfectedZone>('infected-zones', zone.id, 0);
      return { id: `racing:${zone.id}`, kind: 'racing' as const, name: zone.name, icon: zone.icon,
        items: full.rankRewards.flatMap((reward) => [
          ...(reward.item ? [String(reward.item.id)] : []),
          ...reward.crateDrops.filter(possible).map((drop) => String(drop.ref.id)),
        ]) };
    }),
  ]);
  // Spawn variants can share a name. Offer one source containing all their drops.
  const sources = new Map<string, DropSource>();
  for (const row of rows) {
    const key = `${row.kind}:${row.name.toLowerCase()}`;
    const existing = sources.get(key);
    if (!existing) sources.set(key, row);
    else {
      existing.items.push(...row.items);
      if (existing.level !== row.level) existing.level = undefined;
    }
  }
  await writeIndex(slug, 'inventory-planner-drops', [...sources.values()].map((row) => ({
    ...row, items: [...new Set(row.items)].filter((id) => itemIds.has(id)),
  })).filter((row) => row.items.length));
}
