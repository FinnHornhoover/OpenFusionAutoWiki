import type { RouteMap } from '../../src/data/routeMap';
import { sectionsForBuild, type PageProse, type ProseDocument } from '../../src/content/document';
import { proseReadToken, publishedProseCatalog } from './published-prose';
import { catalogTopic, isProsePageType, newTopic, requireTopicBody, segment, topicTitle, type CatalogTopic, type ProseCatalog } from './prose-topics';
import { canonicalProseType } from '../../src/content/proseTopics';

export { segment } from './prose-topics';

export interface ProseEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
  PROSE_REPOSITORY?: string;
  PROSE_READ_TOKEN?: string;
}

export interface PageMapping {
  title?: string;
  proseOnly?: boolean;
  entityId?: string;
  general?: string;
  specific?: string;
  wikiImages?: PageProse['wikiImages'];
}

export function validRepository(value?: string): value is string {
  return !!value && /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(value);
}

async function mappingAsset<T>(env: ProseEnv, url: URL, path: string) {
  const response = await env.ASSETS.fetch(new Request(new URL(path, url)));
  if (response.status === 404 || (response.ok && response.headers.get('Content-Type')?.includes('text/html'))) return undefined;
  if (!response.ok) throw new Error('Content mapping read failed');
  return await response.json() as T;
}

export async function proseBuilds(env: ProseEnv, url: URL) {
  const manifest = await mappingAsset<unknown>(env, url, '/builds.json');
  if (!Array.isArray(manifest) || manifest.some((entry) => typeof entry?.slug !== 'string' || !segment.test(entry.slug))) {
    throw new Error('Invalid build manifest');
  }
  return new Set<string>(manifest.map(({ slug }) => slug));
}

export function prosePageAddress(url: URL) {
  const build = url.searchParams.get('build') ?? '';
  const type = canonicalProseType(url.searchParams.get('type') ?? '');
  const suppliedRoute = url.searchParams.get('route') ?? '';
  const route = type === 'listings' && suppliedRoute === 'other-information' ? 'topics' : suppliedRoute;
  if (!segment.test(build) || !isProsePageType(type) || !route || route.length > 250) return undefined;
  return { build, type, route };
}

type PageAddress = NonNullable<ReturnType<typeof prosePageAddress>>;
type PageTarget = PageAddress & { mapping: PageMapping; builds: Set<string> } & (
  | { kind: 'generated' | 'missing' }
  | { kind: 'catalog'; entry: CatalogTopic }
);

function own<T>(entries: Record<string, T> | undefined, route: string) {
  return entries && Object.hasOwn(entries, route) ? entries[route] : undefined;
}

export async function prosePageTarget(env: ProseEnv, url: URL, address: PageAddress, loadCatalog: () => Promise<ProseCatalog>) {
  address = { ...address, type: canonicalProseType(address.type), route: address.type === 'listings' && address.route === 'other-information' ? 'topics' : address.route };
  const { build, type, route } = address;
  if (!segment.test(build) || !isProsePageType(type) || !route || route.length > 250) return undefined;
  const builds = await proseBuilds(env, url);
  if (!builds.has(build)) return undefined;
  const loadMappings = (slug: string) => mappingAsset<Record<string, PageMapping>>(env, url, `/data/${slug}/prose/${type}.json`);
  const entries = type === 'topics' ? undefined : await loadMappings(build);
  const mapped = (mapping: PageMapping): PageTarget => ({ ...address, mapping, kind: 'generated', builds });
  const direct = own(entries, route);
  if (direct) return mapped(direct);
  if (type === 'listings' && route === 'topics') return mapped({ general: route });

  let gameRouteExists = false;
  if (type !== 'topics' && type !== 'listings') {
    const routes = await mappingAsset<RouteMap>(env, url, `/data/${build}/routes/${type}.json`);
    const target = own(routes, route);
    if (target) {
      const canonical = own(entries, target.canonical);
      if (canonical) return mapped(canonical);
      const topics = await mappingAsset<Record<string, PageMapping>>(env, url, `/prose-topics/${type}.json`);
      for (const [topic, mapping] of Object.entries(topics ?? {})) {
        if (target.canonical !== topic && !target.canonical.startsWith(topic + '-')) continue;
        const family = own(routes, topic);
        if (target.canonical === topic || (family?.kind === 'ambiguity' && family.matches.some((match) => match.routeId === target.canonical))) {
          return mapped({ ...mapping, entityId: target.kind === 'entity' ? String(target.id) : undefined });
        }
      }
      gameRouteExists = true;
    }
  }

  if (!segment.test(route)) return undefined;
  const catalog = await loadCatalog();
  const entry = catalogTopic(catalog, type, route);
  if (entry) {
    if (entry.availability !== 'all-builds') return undefined;
    return { ...address, kind: 'catalog', entry, builds, mapping: { general: entry.general, title: entry.title, proseOnly: true, wikiImages: entry.wikiImages } } satisfies PageTarget;
  }
  if (gameRouteExists || type === 'listings' || Object.values(catalog.topics).some((topic) => topic.type === type && topic.general === route)) return undefined;
  if (type !== 'topics') {
    // The deterministic standalone filename must be free of generated mappings in every build.
    const usesRoute = async (slug: string, mappings?: Record<string, PageMapping>) => {
      if (mappings !== undefined) {
        if (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)) throw new Error('Invalid generated prose map');
        return !!own(mappings, route) || Object.values(mappings).some((mapping) => mapping.general === route);
      }
      const meta = await mappingAsset<{ builtTypes?: unknown }>(env, url, `/data/${slug}/meta.json`);
      const builtTypes = meta?.builtTypes;
      if (!Array.isArray(builtTypes) || builtTypes.some((entry) => typeof entry !== 'string' || !segment.test(entry))) {
        throw new Error('Invalid build metadata');
      }
      if (builtTypes.includes(type)) throw new Error('Expected generated prose map is unavailable');
      return false;
    };
    if (await usesRoute(build, entries)) return undefined;
    const otherBuilds = [...builds].filter((slug) => slug !== build);
    for (let offset = 0; offset < otherBuilds.length; offset += 5) {
      const reserved = await Promise.all(otherBuilds.slice(offset, offset + 5).map(async (slug) => usesRoute(slug, await loadMappings(slug))));
      if (reserved.some(Boolean)) return undefined;
    }
  }
  return { ...address, kind: 'missing', builds, mapping: { general: route } } satisfies PageTarget;
}

export async function pageMapping(env: ProseEnv, url: URL, build: string, type: string, route: string) {
  const page = await prosePageTarget(env, url, { build, type, route }, async () => {
    const repository = env.PROSE_REPOSITORY;
    return validRepository(repository)
      ? publishedProseCatalog(repository, await proseReadToken(env, repository))
      : { version: 1, topics: {} };
  });
  return page?.kind === 'missing' ? undefined : page?.mapping;
}

export function missingProsePage(page: PageTarget): PageProse {
  return { missing: true, creatable: true, proseOnly: true, title: topicTitle(page.route, undefined), scopes: ['general'] };
}

export function hasPublishedTopicSections(page: PageTarget, document?: ProseDocument) {
  if (!document) return false;
  for (const build of page.builds) {
    if (sectionsForBuild(document.sections, build).length) return true;
  }
  return false;
}

export function generalProsePath(page: PageTarget | undefined) {
  const key = page?.mapping.general;
  return page && key && segment.test(key) ? `pages/${proseDocumentType(page)}/general/${key}.json` : undefined;
}

export function proseDocumentType(page: PageTarget) {
  return page.kind === 'catalog' ? page.entry.type : page.type;
}

export function editorProseSnapshot(page: PageTarget, path: string, current: { revision: string | null; document: ProseDocument }, hint: string | null) {
  return {
    ...current,
    path,
    wikiImages: page.mapping.wikiImages ?? current.document.page?.wikiImages,
    creating: page.kind !== 'generated' && current.revision === null,
    title: page.mapping.title ?? current.document.page?.title ?? topicTitle(page.route, hint),
  };
}

export function topicProseDocument(page: PageTarget, document: ProseDocument, revision: string | null, title: unknown) {
  if (page.kind === 'generated' || document.page || (page.kind === 'catalog' && revision !== null)) return document;
  requireTopicBody(document, page.builds);
  if (page.kind === 'catalog') {
    const { general: _general, ...metadata } = page.entry;
    return { ...document, page: metadata };
  }
  return { ...document, page: newTopic(page.type, page.route, title) };
}
