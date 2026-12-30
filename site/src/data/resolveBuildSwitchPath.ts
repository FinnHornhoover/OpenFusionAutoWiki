import { loadRouteMap } from './routeMap';
import { chunkFor } from './useEntity';
import type { BuildMeta } from './types';
import { sectionsForBuild, type PageProse } from '../content/document';
import { canonicalProseType } from '../content/proseTopics';

const metaCache = new Map<string, Promise<BuildMeta>>();
const existenceCache = new Map<string, Promise<boolean>>();

async function loadMeta(build: string): Promise<BuildMeta> {
  let pending = metaCache.get(build);
  if (!pending) {
    pending = fetch(`/data/${build}/meta.json`)
      .then((response) => response.ok ? response.json() as Promise<BuildMeta> : { builtTypes: [] })
      .catch(() => ({ builtTypes: [] }));
    metaCache.set(build, pending);
  }
  return pending;
}

async function legacyEntityExists(build: string, type: string, id: string): Promise<boolean> {
  const chunk = chunkFor(type, id);
  if (chunk < 0) return false;
  const key = `${build}::${type}::${id}`;
  let pending = existenceCache.get(key);
  if (!pending) {
    pending = fetch(`/data/${build}/${type}/${chunk}.json`)
      .then(async (response) => {
        if (!response.ok) return false;
        const bucket = await response.json() as Record<string, unknown>;
        return Boolean(bucket[id]);
      })
      .catch(() => false);
    existenceCache.set(key, pending);
  }
  return pending;
}

async function resolveEntitySuffix(build: string, type: string, id: string): Promise<string[] | null> {
  try {
    const routes = await loadRouteMap(build, type);
    const target = routes[id];
    if (target) return [type, target.canonical];
  } catch {
    // Older generated data can still be checked through legacy chunks.
  }
  return (await legacyEntityExists(build, type, id)) ? [type, id] : null;
}

async function resolveSuffix(build: string, suffix: string[]): Promise<string[] | null> {
  if (suffix.length === 0) return [];
  if (suffix[0] === 'topics' && suffix.length === 1) return suffix;
  if (suffix[0] === 'map' || suffix[0] === 'outfits' || suffix[0] === 'inventory-planner' || suffix[0] === 'player-editor') return suffix.length === 1 ? suffix : null;

  const meta = await loadMeta(build);
  const type = suffix[0];
  if (suffix.length === 2) {
    const entity = meta.builtTypes.includes(type) ? await resolveEntitySuffix(build, type, suffix[1]) : null;
    if (entity) return entity;
    try {
      const response = await fetch('/api/prose?' + new URLSearchParams({ build, type, route: suffix[1] }));
      if (response.ok && response.headers.get('content-type')?.includes('application/json')) {
        const prose: PageProse = await response.json();
        if (prose.proseOnly && prose.general && sectionsForBuild(prose.general.sections, build).length) return suffix;
      }
    } catch { /* Preserve the existing listing/home fallback when prose cannot load. */ }
    return null;
  }
  if (!meta.builtTypes.includes(type)) return null;
  if (suffix.length === 1) return suffix;
  return null;
}

export async function resolveBuildSwitchPath(build: string, pathname: string): Promise<string> {
  const segments = pathname.split('/').filter(Boolean);
  const suffix = segments.slice(1);
  if (suffix[0]) suffix[0] = canonicalProseType(suffix[0]);
  for (let length = suffix.length; length >= 0; length -= 1) {
    const candidate = suffix.slice(0, length);
    const resolved = await resolveSuffix(build, candidate);
    if (resolved) {
      return `/${[build, ...resolved].join('/')}`;
    }
  }
  return `/${build}`;
}
