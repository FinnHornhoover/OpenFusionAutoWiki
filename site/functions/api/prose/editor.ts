import { authError, authHeaders, mutationSession, readSession, type AuthEnv } from '../../_shared/auth';
import { branchHead, commitDocument, documentAt, installationToken, proseCatalogAt, type GitHubWriteEnv } from '../../_shared/github-write';
import {
  editorProseSnapshot, generalProsePath, prosePageAddress, prosePageTarget, topicProseDocument, validRepository, type ProseEnv,
} from '../../_shared/prose';
import { registerProseTopic, type ProseCatalog } from '../../_shared/prose-topics';
import { noteProsePublication } from '../../_shared/published-prose';
import { readBytes, reserveMutation, type ProseBucketEnv } from '../../_shared/prose-storage';
import { validateDocument } from '../../_shared/prose-validation';

type Env = AuthEnv & ProseEnv & ProseBucketEnv & GitHubWriteEnv;
type Context = { request: Request; env: Env };

function editorAddress(url: URL) {
  const scope = url.searchParams.get('scope');
  return scope === null || scope === 'general' ? prosePageAddress(url) : undefined;
}

export async function onRequestGet(context: Context) {
  if (!await readSession(context)) return authError('Sign in to edit prose', 401);
  const { env, request } = context;
  const repository = env.PROSE_REPOSITORY;
  if (!validRepository(repository)) return authError('Editing is unavailable', 503);
  const url = new URL(request.url);
  const address = editorAddress(url);
  if (!address) return authError('This prose target is unavailable', 404);
  try {
    const token = await installationToken(env, repository);
    const head = await branchHead(repository, token);
    const page = await prosePageTarget(env, url, address, () => proseCatalogAt(repository, head, token));
    const path = generalProsePath(page);
    if (!page || !path) return authError('This prose target is unavailable', 404);
    const current = await documentAt(repository, token, path, head);
    return Response.json(editorProseSnapshot(page, path, current, url.searchParams.get('title')), { headers: authHeaders() });
  } catch {
    return authError('The current prose could not be loaded', 503);
  }
}

export async function onRequestPost(context: Context) {
  const session = await mutationSession(context);
  if (!session) return authError('Sign in and retry the save from the wiki', 403);
  const { env, request } = context;
  const repository = env.PROSE_REPOSITORY;
  const bucket = env.PROSE_IMAGES;
  if (!validRepository(repository) || !bucket) return authError('Editing is unavailable', 503);
  const url = new URL(request.url);
  const address = editorAddress(url);
  if (!address) return authError('This prose target is unavailable', 404);

  try {
    if (!await reserveMutation(bucket, 'saves', session.user.id)) {
      const headers = authHeaders();
      headers.set('Retry-After', String(60 - Math.floor(Date.now() / 1000) % 60));
      return authError('Too many saves. Try again shortly.', 429, headers);
    }

    const bytes = await readBytes(request, 64 * 1024);
    if (!bytes) return authError('The document is too large', 413);
    let draft: { revision: string | null; document: unknown; title?: unknown };
    try {
      draft = JSON.parse(new TextDecoder().decode(bytes));
      if (!draft || (draft.revision !== null && (typeof draft.revision !== 'string' || !/^[a-f0-9]{40}$/.test(draft.revision)))) throw new Error();
    } catch {
      return authError('Invalid save request', 400);
    }

    const token = await installationToken(env, repository);
    let head = await branchHead(repository, token);
    let initialPath: string | undefined;
    for (let attempt = 0; attempt <= 3; attempt++) {
      let atHead: Promise<ProseCatalog> | undefined;
      const loadCatalog = () => atHead ??= proseCatalogAt(repository, head, token);
      const page = await prosePageTarget(env, url, address, loadCatalog);
      const path = generalProsePath(page);
      if (!page || !path) return authError('This prose target is unavailable', 404);
      const current = await documentAt(repository, token, path, head);
      initialPath ??= path;
      if (path !== initialPath || current.revision !== draft.revision) {
        return Response.json({ ...current, path }, { status: 409, headers: authHeaders() });
      }
      if (attempt === 3) break;
      let validated: ReturnType<typeof validateDocument>;
      let document: typeof current.document;
      try {
        const mapping = { ...page.mapping, wikiImages: page.mapping.wikiImages ?? current.document.page?.wikiImages };
        validated = validateDocument(draft.document, mapping, current.document, session.user);
        document = topicProseDocument(page, validated.document, current.revision, draft.title ?? url.searchParams.get('title'));
      } catch (error) {
        return authError(error instanceof Error ? error.message : 'Invalid document', 422);
      }
      const catalog = document.page && (page.kind === 'missing' || !validated.unchanged)
        ? registerProseTopic(await loadCatalog(), document.page, page.type, page.mapping.general!, document)
        : undefined;
      if (document === current.document && !catalog) return Response.json({ ...current, path }, { headers: authHeaders() });
      const images = await Promise.all([...validated.uploads].map((key) => bucket.head(key)));
      if (images.some((image) => !image)) return authError('An uploaded image could not be found', 422);
      if (images.reduce((total, image) => total + (image?.size ?? 0), 0) > 8 * 1024 * 1024) {
        return authError('Uploaded images must total 8 MiB or less', 422);
      }
      const commit = await commitDocument(repository, token, path, head, document, catalog);
      if (commit) {
        noteProsePublication(repository, path, !!catalog);
        return Response.json({ ...commit, document, path }, { headers: authHeaders() });
      }
      const next = await branchHead(repository, token);
      if (next === head) break;
      head = next;
    }
    return authError('The save could not be committed. Retry with your draft.', 503);
  } catch {
    return authError('The save could not be completed. Retry with your draft.', 503);
  }
}
