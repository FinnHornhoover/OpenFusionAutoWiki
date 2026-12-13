import { proseBuilds, segment, validRepository, type ProseEnv } from '../../_shared/prose';
import { listProseTopics, type ProseCatalog } from '../../_shared/prose-topics';
import { proseReadToken, publishedProseCatalog, type PublishedProseEnv } from '../../_shared/published-prose';
import { isProseTopicType } from '../../../src/content/proseTopics';

export async function proseTopicsResponse(request: Request, env: ProseEnv, loadCatalog: () => Promise<ProseCatalog>) {
  const url = new URL(request.url);
  const build = url.searchParams.get('build') ?? '';
  const type = url.searchParams.get('type');
  if (!segment.test(build) || (type !== null && !isProseTopicType(type))) {
    return Response.json({ error: 'Invalid topics address' }, { status: 400 });
  }
  try {
    if (!(await proseBuilds(env, url)).has(build)) return Response.json({ error: 'Unknown build' }, { status: 404 });
    return Response.json({ topics: listProseTopics(await loadCatalog(), build, type ?? undefined) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return Response.json({ error: 'Prose topics temporarily unavailable' }, { status: 503 });
  }
}

export function onRequestGet({ request, env }: { request: Request; env: PublishedProseEnv }) {
  return proseTopicsResponse(request, env, async () => {
    const repository = env.PROSE_REPOSITORY;
    if (!validRepository(repository)) throw new Error('Invalid repository configuration');
    return publishedProseCatalog(repository, await proseReadToken(env, repository));
  });
}
