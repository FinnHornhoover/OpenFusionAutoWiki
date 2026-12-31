import { buildPopulation } from './population.js';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import AdmZip from 'adm-zip';
import type { Gender, ModelPreview, OutfitCatalog, PreviewMeta, PreviewType, PreviewVariant } from '../../../shared/objects.js';
import { chunkOf, writeChunks } from '../chunk.js';
import { downloadAll, downloadOne, fetchRelease, type DownloadedAsset, type Release } from '../download.js';
import { slugForZip } from '../manifest.js';
import { DATA_OUT, FFINFO_CACHE } from '../paths.js';
import { OBJECTS_CACHE, POOL_DIR, UPLOAD_INDEX } from './paths.js';
import { PreviewCache } from './cache.js';
import { objectCatalog, objectAsset } from './catalog.js';
import { log } from '../log.js';
import { Pack } from './pack.js';
import { AssetPool } from './pool.js';
import { Recipes, type Xdt } from './recipes.js';
import { animationChoices } from '../../../shared/animations.js';
import { composeOutfit } from '../../../shared/outfits.js';
import { WeaponEffects } from './weapon-effects.js';
import { AreaCompiler } from './areas.js';
import { AudioCompiler } from './audio.js';
import { sharePreviews } from './share.js';

function keyOf(type: PreviewType, row: ModelPreview): number {
  if (type === 'item-sets') return 0;
  if (type === 'items') {
    const [kind, id] = String(row.id).split('-').map(Number);
    return chunkOf(kind * 10000 + id);
  }
  return chunkOf(Number(row.id));
}

function setRecipes(slug: string, items: ModelPreview[], defaults: PreviewVariant[]): ModelPreview[] {
  const path = join(DATA_OUT, slug, 'item-sets', '0.json');
  if (!existsSync(path)) return [];
  const sets = JSON.parse(readFileSync(path, 'utf8')) as Record<string, { id: string; items: { id: string }[] }>;
  const byId = new Map(items.map((row) => [String(row.id), row]));
  return Object.values(sets).flatMap((set) => {
    const selected = set.items.map((item) => item.id).filter((id) => byId.has(id));
    const byGender: Partial<Record<Gender, string[]>> = {};
    const composed = defaults.map((base) => {
      const slots = new Set<string>();
      const equipped: string[] = [];
      const worn = selected.flatMap((id) => {
        const variant = byId.get(id)?.variants.find((v) => v.gender === base.gender);
        if (!variant?.outfitSlot || slots.has(variant.outfitSlot)) return [];
        slots.add(variant.outfitSlot);
        equipped.push(id);
        return [variant];
      });
      if (base.gender) byGender[base.gender] = equipped;
      return composeOutfit(base, worn);
    });
    const equipped = composed.filter((variant) => byGender[variant.gender!]?.length);
    const variants = equipped.length ? equipped : composed;
    return variants.length ? [{ id: set.id, variants, outfit: { selected: byGender[variants[0].gender ?? 'm'] ?? [], byGender } }] : [];
  });
}

export async function buildPreviews(release: Release, downloaded: DownloadedAsset[]): Promise<void> {
  const local = process.env.FFWIKI_OBJECT_PACKS;
  const baseUrl = process.env.FFWIKI_OBJECTS_URL?.replace(/\/$/, '') ?? (local ? '/objects' : '');
  if (!baseUrl) return;
  if (!/^https:\/\//.test(baseUrl) && baseUrl !== '/objects') throw new Error('FFWIKI_OBJECTS_URL must be HTTPS or /objects for local previews');

  const selected = process.env.FFWIKI_BUILDS?.split(',').map((s) => s.trim()).filter(Boolean);
  const objects = local ? undefined : await objectCatalog(release.tagName);
  const packDirectory = join(OBJECTS_CACHE, release.tagName);
  mkdirSync(packDirectory, { recursive: true });
  const allAssets = new AssetPool(POOL_DIR);
  const cache = new PreviewCache(baseUrl);
  await cache.initialize();
  const completed = new Set<string>();
  const groups = new Map<string, DownloadedAsset[]>();
  for (const info of downloaded) {
    const slug = slugForZip(info.asset.name);
    if (selected && !selected.includes(slug)) continue;
    const source = slug.replace(/-fixed$/, '');
    groups.set(source, [...groups.get(source) ?? [], info]);
  }

  for (const [source, builds] of groups) {
    const canonical = downloaded.find((d) => slugForZip(d.asset.name) === source);
    const revision = Number(/_r(\d+)/.exec(canonical?.asset.name ?? builds[0].asset.name)?.[1]);
    const record = objects?.index?.builds[source];
    if (record?.revision !== undefined && record.revision !== revision) throw new Error(`${source}: ObjectPacks catalog revision does not match FFInfoPacks`);
    const archiveName = canonical?.asset.name ?? builds[0].asset.name.replace(/-fixed(?=_r)/, '');
    const asset = objects && objectAsset(objects.release, archiveName);
    const identity = JSON.stringify([objects?.index?.format_version, record?.fingerprint ?? asset?.digest ?? asset?.url]);
    const pool = new AssetPool(POOL_DIR);
    let loaded: { pack: Pack; weapons: WeaponEffects; location: string } | undefined;

    for (const info of builds) {
      const slug = slugForZip(info.asset.name);
      const zip = new AdmZip(info.path);
      const key = cache.key(slug, identity, zip);
      const restored = !local && cache.restore(slug, key, release.tagName);
      if (restored) {
        for (const row of restored) allAssets.entries.set(row.key, row);
        completed.add(slug);
        continue;
      }

      if (!loaded) {
        const location = local ? join(resolve(local), source) : (await downloadOne(asset!, packDirectory)).path;
        if (!existsSync(location)) { log.warn(`${source}: no local object pack; skipped`); break; }
        const pack = new Pack(location);
        if (pack.manifest.build !== source || (!local && (
          (asset?.name === archiveName && pack.manifest.revision !== revision)
          || (objects?.index && pack.manifest.format_version !== objects.index.format_version)
          || (record && pack.manifest.source_fingerprint !== record.fingerprint)))) {
          throw new Error(`${source}: ObjectPacks identity does not match its catalog or FFInfoPacks`);
        }
        loaded = { pack, weapons: new WeaponEffects(pack, pool), location };
      }
      const { pack, weapons: weaponEffects } = loaded;
      log.step(`${slug}: compiling 3D previews (cache miss)`);
      const xdtEntry = zip.getEntries().find((e) => /(^|\/)xdt.json$/.test(e.entryName));
      if (!xdtEntry) throw new Error(`${slug}: missing xdt.json`);
      const xdt = JSON.parse(xdtEntry.getData().toString('utf8')) as Xdt;
      const recipes = new Recipes(pack, xdt);
      const audio = new AudioCompiler(pack, pool);
      const entities = recipes.entities();
      const weapons = new Map((xdt.m_pWeaponItemTable?.m_pItemData ?? []).map((row) => [Number(row.m_iItemNumber), row]));
      for (const item of entities.items) {
        if (!String(item.id).startsWith('0-')) continue;
        const row = weapons.get(Number(String(item.id).slice(2)));
        if (!row) continue;
        const shots = await weaponEffects.shots(row);
        const trail = weaponEffects.melee(row, xdt.m_pWeaponItemTable.m_pItemStringData[Number(row.m_iItemName)]?.m_strComment2);
        for (const variant of item.variants) {
          variant.weaponTrail = trail;
          if (shots.length) { variant.weaponShots = shots; audio.weapon(variant, row, xdt); }
        }
      }
      const vehicles = new Map((xdt.m_pVehicleItemTable?.m_pItemData ?? []).map((row) => [Number(row.m_iItemNumber), row]));
      for (const item of entities.items) {
        if (!String(item.id).startsWith('10-')) continue;
        const row = vehicles.get(Number(String(item.id).slice(3)));
        const name = row && xdt.m_pVehicleItemTable.m_pItemMeshData[Number(row.m_iMesh)]?.m_pstrMMeshModelString;
        if (typeof name !== 'string') continue;
        for (const variant of item.variants) {
          const part = variant.parts?.find((part) => part.slot === 'vehicle');
          if (part) variant.vehicleEffects = await weaponEffects.vehicle(name.toLowerCase(), part.model);
        }
      }
      for (const gap of weaponEffects.missing) recipes.missing.add(gap);
      const itemIndex = JSON.parse(readFileSync(join(DATA_OUT, slug, 'index', 'items.json'), 'utf8')) as { id: string; name: string; icon: string; contentLevel: number; rarity: string; gender: string; type: string; displayType?: string; obtainable: boolean }[];
      const itemInfo = new Map(itemIndex.map((item) => [String(item.id), item]));
      entities.items = entities.items.filter((item) => itemInfo.has(String(item.id)));
      const defaults = recipes.avatars();
      entities['item-sets'] = setRecipes(slug, entities.items, defaults);
      const directory = join(DATA_OUT, slug, 'previews');
      rmSync(directory, { recursive: true, force: true });
      mkdirSync(directory, { recursive: true });
      const types: PreviewType[] = [];
      const stage = (variant: PreviewVariant): void => {
        const shaderNames = Object.assign({}, ...[variant.model, ...variant.parts ?? []].map((part) => pack.shaderNames(part.model))) as Record<string, string>;
        if (Object.keys(shaderNames).length) variant.shaderNames = shaderNames;
        const context = variant.animationContext ?? { kind: variant.gender ? 'avatar' : 'creature' };
        variant.animations = animationChoices(pack.animationClips(variant.model.model), context);
        if (variant.weaponShots?.length) {
          const names = new Set(pack.animationClips(variant.model.model).map((clip) => clip.name));
          const prefix = ['stick', 'pistol', 'rifle', 'rocket', 'bomb'].includes(context.weapon ?? '') ? context.weapon : '';
          const find = (suffix: string): string | undefined => [`${prefix}${suffix}`, suffix].find((name) => names.has(name));
          variant.weaponAttack = { full: find('attack1'), upper: find('attack1upper'), ready: find('ready') };
        }
        for (const part of [variant.model, ...variant.parts ?? []]) {
          pool.add(pack, part.model);
          if (part === variant.model) {
            const names = variant.animations.map((clip) => clip.name);
            names.push(...Object.values(variant.weaponAttack ?? {}).filter((name): name is string => !!name));
            if (variant.height !== undefined) names.push('height', 'height_Add');
            if (variant.shape !== undefined) names.push('shape', 'shape_Add');
            pool.stageAnimations(pack, part.model, names);
          } else if (part.mode === 'attached') {
            pool.stageAttachmentAnimation(pack, part);
          }
          if (part.primary) pool.add(pack, part.primary);
          if (part.secondary) pool.add(pack, part.secondary);
        }
        audio.variant(variant);
      };
      defaults.forEach(stage);
      const appearance = recipes.appearances();
      const appearanceShaders: Record<string, string> = {};
      for (const choice of [...appearance.hair, ...appearance.faces]) {
        for (const part of Object.values(choice.cuts)) {
          pool.add(pack, part.model);
          if (part.primary) pool.add(pack, part.primary);
          if (part.secondary) pool.add(pack, part.secondary);
          Object.assign(appearanceShaders, pack.shaderNames(part.model));
        }
        for (const texture of Object.values(choice.eyes ?? {})) pool.add(pack, texture);
      }
      if (Object.keys(appearanceShaders).length) appearance.shaderNames = appearanceShaders;
      writeFileSync(join(directory, 'appearance.json'), JSON.stringify(appearance));
      const catalog: OutfitCatalog = {
        defaults,
        items: entities.items.map((item) => {
          const info = itemInfo.get(String(item.id))!;
          return { id: String(item.id), name: info.name, slot: item.variants[0].outfitSlot!, genders: item.variants.map((v) => v.gender!), icon: info.icon, level: info.contentLevel, rarity: info.rarity, gender: info.gender, type: info.displayType ?? info.type, obtainable: info.obtainable };
        })
          .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }) || a.id.localeCompare(b.id)),
      };
      writeFileSync(join(directory, 'outfits.json'), JSON.stringify(catalog));
      for (const type of Object.keys(entities) as PreviewType[]) {
        const index = JSON.parse(readFileSync(join(DATA_OUT, slug, 'index', `${type}.json`), 'utf8')) as { id: number | string; members?: { id: number }[] }[];
        const ids = new Set(index.flatMap((row) => [String(row.id), ...row.members?.map((member) => String(member.id)) ?? []]));
        entities[type] = entities[type].filter((row) => ids.has(String(row.id)));
        if (!entities[type].length) continue;
        for (const recipe of entities[type]) recipe.variants.forEach(stage);
        types.push(type);
        await writeChunks(slug, `previews/${type}`, entities[type], (row) => ({ url: row.id, chunk: keyOf(type, row) }));
      }
      const areaPool = new AssetPool(POOL_DIR);
      const areaCompiler = new AreaCompiler(pack, areaPool);
      const areaKey = cache.terrainKey(identity, AreaCompiler.bounds(slug));
      const terrain = !local && cache.restoreTerrain(slug, areaKey);
      if (terrain) {
        areaCompiler.restore(terrain.tiles);
        for (const row of terrain.assets) areaPool.entries.set(row.key, row);
      }
      const areaCount = await areaCompiler.build(slug);
      if (!local && !terrain) cache.saveTerrain(slug, areaKey, await areaCompiler.snapshot(), [...areaPool.entries.values()]);
      buildPopulation(slug, zip, xdt, recipes, pack, stage);
      const meta: PreviewMeta = { baseUrl: `${baseUrl}/v4`, types, release: release.tagName, format: pack.manifest.format_version, audio: audio.save(), areas: areaCount > 0 };
      writeFileSync(join(directory, 'meta.json'), JSON.stringify(meta));
      writeFileSync(join(directory, 'coverage.json'), JSON.stringify({ counts: Object.fromEntries(types.map((type) => [type, entities[type].length])), unresolved: [...recipes.missing].sort(), audio: [...audio.missing].sort() }));
      const assets = new Map([...pool.entries, ...areaPool.entries]);
      if (!local) cache.save(slug, key, [...assets.values()]);
      for (const row of assets.values()) allAssets.entries.set(row.key, row);
      completed.add(slug);
      log.done(`${slug}: ${types.map((t) => `${t}=${entities[t].length}`).join(' ')}; unresolved aliases=${recipes.missing.size}`);
    }
    // Keep only one ObjectPacks ZIP on the runner at a time. Fixed variants
    // share the loaded pack but derive recipes from their own table data.
    if (!local && loaded) rmSync(loaded.location);
  }

  sharePreviews(DATA_OUT, completed);
  allAssets.save(UPLOAD_INDEX);
  const bytes = [...allAssets.entries.values()].reduce((sum, row) => sum + row.bytes, 0);
  log.done(`3D assets: ${allAssets.entries.size.toLocaleString()} unique files, ${(bytes / 1e9).toFixed(3)} GB, ${completed.size} builds`);
}

async function main(): Promise<void> {
  if (process.env.FFWIKI_OBJECT_PACKS && process.env.FFWIKI_RELEASE) {
    const directory = join(FFINFO_CACHE, process.env.FFWIKI_RELEASE);
    const downloaded = readdirSync(directory).filter((name) => name.endsWith('.zip')).map((name) => ({
      asset: { name, size: statSync(join(directory, name)).size, url: '' }, path: join(directory, name),
    }));
    await buildPreviews({ tagName: process.env.FFWIKI_RELEASE, name: '', assets: downloaded.map((d) => d.asset) }, downloaded);
  } else {
    const release = await fetchRelease();
    await buildPreviews(release, await downloadAll(release));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}
