import type { PageProse, ProseDocument } from '../../../src/content/document';

import { proseReadToken, publishedProseCatalog, publishedProseIndex, type PublishedProseEnv } from '../../_shared/published-prose';
import { hasPublishedTopicSections, missingProsePage, proseDocumentType, prosePageAddress, prosePageTarget, segment, validRepository } from '../../_shared/prose';

async function readDocument(repository: string, path: string | undefined, token?: string) {
  if (!path) return undefined;
  const response = await fetch(
    `https://api.github.com/repos/${repository}/contents/${path}?ref=dev`,
    {
      headers: {
        Accept: 'application/vnd.github.raw+json',
        'User-Agent': 'OpenFusionAutoWiki',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      redirect: 'manual',
    },
  );
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error('Content repository read failed');
  const document: ProseDocument = await response.json();
  if (document.version !== 1 || !Array.isArray(document.sections)) throw new Error('Invalid document');
  return document;
}

export async function onRequestGet({ request, env }: { request: Request; env: PublishedProseEnv }) {
  const url = new URL(request.url);
  const address = prosePageAddress(url);
  if (!address) return Response.json({ error: 'Invalid page address' }, { status: 400 });
  const repository = env.PROSE_REPOSITORY;
  if (!repository) return Response.json({});
  if (!validRepository(repository)) {
    return Response.json({ error: 'Invalid repository configuration' }, { status: 503 });
  }

  try {
    let token: ReturnType<typeof proseReadToken> | undefined;
    const readToken = () => token ??= proseReadToken(env, repository);
    const page = await prosePageTarget(env, url, address, async () => publishedProseCatalog(repository, await readToken()));
    if (!page) return Response.json({});
    if (page.kind === 'missing') return Response.json(missingProsePage(page), { headers: { 'Cache-Control': 'no-store' } });
    const { mapping } = page;
    const type = proseDocumentType(page);
    const { general, specific, wikiImages, entityId } = mapping;
    const scopes: NonNullable<PageProse['scopes']> = [];
    const generalPath = general && segment.test(general) ? `pages/${type}/general/${general}.json` : undefined;
    const specificPath = specific && segment.test(specific) ? `pages/${type}/specific/${specific}.json` : undefined;
    if (generalPath) scopes.push('general');
    if (specificPath) scopes.push('specific');
    const availability = { wikiImages, entityId, scopes, title: mapping.title, proseOnly: mapping.proseOnly };
    const readAccess = await readToken();
    const index = await publishedProseIndex(repository, readAccess);
    const published = (path?: string) => path && (!index?.complete || index.paths.has(path)) ? path : undefined;
    try {
      const [generalDocument, specificDocument] = await Promise.all([
        readDocument(repository, published(generalPath), readAccess),
        readDocument(repository, published(specificPath), readAccess),
      ]);
      if (mapping.proseOnly && !hasPublishedTopicSections(page, generalDocument)) return Response.json({});
      return Response.json(
        { ...availability, general: generalDocument, specific: specificDocument } satisfies PageProse,
        { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=15' } },
      );
    } catch (error) {
      if (mapping.proseOnly) throw error;
      return Response.json(availability, { headers: { 'Cache-Control': 'no-store' } });
    }
  } catch {
    return Response.json({ error: 'Prose temporarily unavailable' }, { status: 503 });
  }
}
