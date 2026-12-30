import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { DATA_OUT, REPO_ROOT } from '../paths.js';
import { log } from '../log.js';
import { OBJECTS_CACHE, POOL_DIR } from './paths.js';
import type { PoolEntry } from './pool.js';
import type { Tile } from './areas.js';
import { publishedEntry } from './compress.js';
import { hasR2Credentials, inventoryAssets, publicationClient } from './r2.js';

const DIRECTORY = join(OBJECTS_CACHE, 'compiled-v2');

interface Snapshot {
  key: string;
  assets: PoolEntry[];
  tiles?: [string, Tile][];
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function compilerHash(terrain = false): string {
  const folder = 'build/dist/objects';
  const files = readdirSync(join(REPO_ROOT, folder)).filter((name) => name.endsWith('.js')
    && !/^(cache|catalog|compress|paths|r2|upload)\.js$/.test(name)
    && (!terrain || !/^(audio|build|population|recipes|share|weapon-effects)\.js$/.test(name)))
    .map((name) => `${folder}/${name}`);
  files.push('shared/shaders.js', 'package-lock.json');
  if (!terrain) files.push('shared/animations.js', 'shared/outfits.js', 'build/dist/chunk.js');
  const digest = createHash('sha256');
  for (const file of files.sort()) digest.update(file).update('\0').update(readFileSync(join(REPO_ROOT, file)));
  return digest.update(process.versions.node.split('.')[0]).update(process.platform).update(process.arch).digest('hex');
}

export class PreviewCache {
  private terrain?: Snapshot;
  private compiler = compilerHash();
  private terrainCompiler = compilerHash(true);
  private inventory?: Map<string, number>;

  constructor(private baseUrl: string) {}

  async initialize(): Promise<void> {
    if (this.baseUrl !== '/objects' && hasR2Credentials()) {
      const { client, bucket } = publicationClient();
      try { this.inventory = await inventoryAssets(client, bucket, false); }
      finally { client.destroy(); }
    }
  }

  key(slug: string, payload: string, zip: AdmZip): string {
    const inputs: unknown[] = [this.compiler, payload, slug];
    for (const entry of zip.getEntries().filter((entry) => /(^|\/)xdt\.json$|info\/(npc|mob|egg)_info\.json$/.test(entry.entryName)).sort((a, b) => a.entryName.localeCompare(b.entryName))) {
      inputs.push(entry.entryName.split('/').pop(), JSON.parse(entry.getData().toString('utf8')));
    }
    const read = <T>(path: string): T | null => existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as T : null;
    const root = join(DATA_OUT, slug);
    for (const type of ['items', 'item-sets', 'monsters', 'npcs', 'nanos']) {
      const index = read<Record<string, unknown>[]>(join(root, 'index', `${type}.json`));
      inputs.push(type, index?.map((row) => type === 'items'
        ? Object.fromEntries(['id', 'name', 'icon', 'contentLevel', 'rarity', 'gender', 'type', 'displayType', 'obtainable'].map((key) => [key, row[key]]))
        : { id: row.id, members: row.members }) ?? null);
    }
    const sets = read<Record<string, { id: string; items: { id: string }[] }>>(join(root, 'item-sets/0.json'));
    inputs.push(sets && Object.values(sets).map((row) => ({ id: row.id, items: row.items.map((item) => ({ id: item.id })) })));
    const areas = read<Record<string, Record<string, unknown>>>(join(root, 'areas/0.json'));
    inputs.push(areas && Object.values(areas).map((row) => Object.fromEntries(['id', 'name', 'fullName', 'x', 'y', 'width', 'height'].map((key) => [key, row[key]]))));
    return hash(inputs);
  }

  private load(slot: string, key: string): Snapshot | undefined {
    if (process.env.FFWIKI_REBUILD_PREVIEWS === 'true') return undefined;
    const path = join(DIRECTORY, slot, 'metadata.json');
    if (!existsSync(path)) return undefined;
    let cached: Snapshot;
    try { cached = JSON.parse(readFileSync(path, 'utf8')) as Snapshot; }
    catch { return undefined; }
    if (cached.key !== key) return undefined;

    const missing = this.inventory
      ? cached.assets.some((row) => !publishedEntry(row, this.inventory!.get(row.key)))
      : cached.assets.some((row) => !existsSync(join(POOL_DIR, row.key)) || statSync(join(POOL_DIR, row.key)).size !== row.bytes);
    if (missing) {
      log.info(`${slot}: cached assets missing; recompiling this build`);
      return undefined;
    }
    return cached;
  }

  terrainKey(payload: string, bounds: number[][]): string {
    return hash([this.terrainCompiler, payload, bounds]);
  }

  restoreTerrain(slug: string, key: string): { tiles: [string, Tile][]; assets: PoolEntry[] } | undefined {
    const cached = this.terrain?.key === key ? this.terrain : this.load(`terrain/${slug}`, key);
    if (!cached?.tiles) return undefined;
    this.saveTerrain(slug, key, cached.tiles, cached.assets);
    log.info(`${slug}: reused compiled terrain`);
    return { tiles: cached.tiles, assets: cached.assets };
  }

  saveTerrain(slug: string, key: string, tiles: [string, Tile][], assets: PoolEntry[]): void {
    const cached = { key, tiles, assets };
    this.terrain = cached;
    this.write(`terrain/${slug}`, cached);
  }

  restore(slug: string, key: string, release: string): PoolEntry[] | undefined {
    const slot = `builds/${slug}`;
    const cached = this.load(slot, key);
    const files = join(DIRECTORY, slot, 'files');
    if (!cached || !existsSync(join(files, 'meta.json'))) return undefined;
    const directory = join(DATA_OUT, slug, 'previews');
    rmSync(directory, { recursive: true, force: true });
    cpSync(files, directory, { recursive: true });
    const path = join(directory, 'meta.json');
    const meta = JSON.parse(readFileSync(path, 'utf8'));
    meta.release = release;
    meta.baseUrl = `${this.baseUrl}/v4`;
    writeFileSync(path, JSON.stringify(meta));
    log.done(`${slug}: reused compiled 3D previews; no ObjectPacks download`);
    return cached.assets;
  }

  save(slug: string, key: string, assets: PoolEntry[]): void {
    const slot = `builds/${slug}`;
    rmSync(join(DIRECTORY, slot), { recursive: true, force: true });
    cpSync(join(DATA_OUT, slug, 'previews'), join(DIRECTORY, slot, 'files'), { recursive: true });
    this.write(slot, { key, assets });
  }

  private write(slot: string, cached: Snapshot): void {
    const directory = join(DIRECTORY, slot);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, 'metadata.json'), JSON.stringify(cached));
  }
}
