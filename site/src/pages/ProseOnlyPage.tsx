import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import PlayerProse from '../content/PlayerProse';
import { sectionsForBuild, type PageProse } from '../content/document';
import { ENTITY_TITLES } from '../data/entityTitles';
import { TITLE_SEPARATOR, useDocumentTitle } from '../data/useDocumentTitle';
import { normalizeProseTitle } from '../content/proseTopics';

export default function ProseOnlyPage({ build, type, route, buildLabel }: { build: string; type: string; route: string; buildLabel: string }) {
  const query = new URLSearchParams({ build, type, route }).toString();
  const location = useLocation();
  const titleHint = normalizeProseTitle(new URLSearchParams(location.search).get('title') ?? '');
  const [result, setResult] = useState<{ query: string; prose: PageProse | null; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/prose?' + query, { signal: controller.signal }).then(async (response) => {
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Could not load this wiki page. Please try again.');
      const prose: PageProse = await response.json();
      const visible = prose.proseOnly && prose.title && prose.general && sectionsForBuild(prose.general.sections, build).length;
      const creatable = prose.missing && prose.creatable && prose.scopes?.includes('general');
      if (!controller.signal.aborted) setResult({ query, prose: visible || creatable ? prose : null });
    }).catch((failure) => { if (!controller.signal.aborted) setResult({ query, prose: null, error: failure.message }); });
    return () => controller.abort();
  }, [query, build]);
  const loaded = result?.query === query;
  const prose = loaded ? result.prose : null;
  const title = prose?.missing && titleHint ? titleHint : prose?.title;
  useDocumentTitle(title ? [title, buildLabel].join(TITLE_SEPARATOR) : null);
  if (!loaded) return <p className="muted">Loading prose…</p>;
  if (result.error) return <p role="alert">{result.error}</p>;
  if (!prose) return <section><h1>Not found</h1><p>No information for this topic in <Link to={`/${build}`}>{buildLabel}</Link>.</p></section>;
  const category = ENTITY_TITLES[type] ?? type;
  return <PlayerProse build={build} type={type} route={route} name={title!} initialProse={prose}
    onPageSave={(document) => setResult({ query, prose: { ...prose, general: document, title: document.page?.title ?? title, missing: false, creatable: false } })}>{({ prose: content, proseAction }) => (
    <section className="entity-page prose-only-page">
      <p className="breadcrumb muted"><Link to={`/${build}`}>{buildLabel}</Link>{' › '}<Link to={`/${build}/${type}`}>{category}</Link></p>
      <h1>{title}</h1>
      {prose.missing && <p>This page hasn’t been written yet.</p>}
      {proseAction}
      {content}
    </section>
  )}</PlayerProse>;
}
