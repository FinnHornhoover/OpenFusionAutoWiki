import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import PlayerProse from '../content/PlayerProse';
import { normalizeProseTitle, proseEditInfo, proseTopicRoute, type ProseEditInfo, type ProseTopicEntry } from '../content/proseTopics';
import type { PageProse } from '../content/document';
import { useManifest } from '../data/useManifest';
import { useProseTopics } from '../data/useProseTopics';
import { TITLE_SEPARATOR, useDocumentTitle } from '../data/useDocumentTitle';
import { useIndexSort } from '../data/useIndexSort';

function topicEditQuery(build: string, topic: ProseTopicEntry) {
  return new URLSearchParams({ build, type: topic.type, route: topic.route }).toString();
}

function PageEditCells({ build, topic, onLoad }: { build: string; topic: ProseTopicEntry; onLoad(query: string, info: ProseEditInfo): void }) {
  const query = topicEditQuery(build, topic);
  const hasSummary = !!topic.editedBy && !!topic.updatedAt;
  const [result, setResult] = useState<{ query: string; info: ProseEditInfo; error?: string }>();
  useEffect(() => {
    if (hasSummary) return;
    const controller = new AbortController();
    fetch('/api/prose?' + query, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Could not load edit details.');
      const prose: PageProse = await response.json();
      if (!controller.signal.aborted) {
        const info = prose.general ? proseEditInfo(prose.general) : {};
        setResult({ query, info });
        onLoad(query, info);
      }
    }).catch(() => { if (!controller.signal.aborted) setResult({ query, info: {}, error: 'Could not load edit details.' }); });
    return () => controller.abort();
  }, [query, hasSummary, onLoad]);
  const fallback = result?.query === query ? result : undefined;
  const author = topic.editedBy ?? fallback?.info.editedBy;
  const date = topic.updatedAt ?? fallback?.info.updatedAt;
  const loading = !hasSummary && !fallback;
  return <>
    <td title={fallback?.error}>{author ? <a href={`https://github.com/${encodeURIComponent(author.login)}`}>@{author.login}</a> : loading ? 'Loading…' : '—'}</td>
    <td className="topics-edit-date" title={fallback?.error}>{date ? <time dateTime={date} title="UTC">{date.slice(0, 16).replace('T', ' ')} UTC</time> : loading ? 'Loading…' : '—'}</td>
  </>;
}

function AddPageDialog({ onClose, children }: { onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const backdropDown = useRef(false);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = 'hidden';
    return () => {
      dialog.close();
      document.body.style.overflow = overflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  function outside(x: number, y: number) {
    const bounds = ref.current!.getBoundingClientRect();
    return x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom;
  }
  return <dialog ref={ref} className="prose-editor topics-dialog" aria-labelledby="topics-create-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onPointerDown={event => { backdropDown.current = event.target === ref.current && outside(event.clientX, event.clientY); }}
    onPointerUp={event => {
      if (backdropDown.current && event.target === ref.current && outside(event.clientX, event.clientY)) onClose();
      backdropDown.current = false;
    }}>
    <header className="prose-editor-actions prose-editor-header"><h2 id="topics-create-title">Add page</h2></header>
    {children}
  </dialog>;
}

export default function TopicsIndex() {
  const { build } = useParams();
  const { manifest, loading, error } = useManifest();
  const entry = manifest?.find(candidate => candidate.slug === build);
  const topics = useProseTopics(entry?.slug);
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [address, setAddress] = useState('');
  const [customAddress, setCustomAddress] = useState(false);
  const [editInfo, setEditInfo] = useState<Record<string, ProseEditInfo>>({});
  const rememberEditInfo = useCallback((query: string, info: ProseEditInfo) => {
    setEditInfo(previous => ({ ...previous, [query]: info }));
  }, []);
  const slug = customAddress ? address : proseTopicRoute(title);
  const valid = !!normalizeProseTitle(title) && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(slug);
  const existing = topics.topics?.find(topic => topic.type === 'topics' && topic.route === slug);
  const pages = useMemo(() => (topics.topics ?? [])
    .filter(topic => topic.type === 'topics' && topic.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()))
    .map(topic => {
      const fallback = editInfo[topicEditQuery(build ?? '', topic)];
      return { ...topic, editedBy: topic.editedBy ?? fallback?.editedBy, updatedAt: topic.updatedAt ?? fallback?.updatedAt };
    }).sort((a, b) => a.title.localeCompare(b.title)), [topics.topics, search, editInfo, build]);
  const { sortedRows, sortHeader, resetSortButton } = useIndexSort(pages, {
    name: topic => topic.title,
    editor: topic => topic.editedBy?.login,
    date: topic => {
      const value = Date.parse(topic.updatedAt ?? '');
      return Number.isFinite(value) ? value : undefined;
    },
  }, () => {});
  useDocumentTitle(['Topics', entry?.displayName].filter(Boolean).join(TITLE_SEPARATOR));
  if (loading) return <p className="muted">Loading builds…</p>;
  if (error) return <p role="alert">{error}</p>;
  if (!build || !entry) return <h1>Build not found</h1>;
  function openPage(event: FormEvent) {
    event.preventDefault();
    if (!valid) return;
    navigate(`/${build}/topics/${slug}?${new URLSearchParams({ 'edit-prose': '1', title: normalizeProseTitle(title) })}`);
  }
  return <PlayerProse build={build} type="listings" route="topics" name="Topics">{({ prose }) => (
    <section className="topics-index">
      <p className="breadcrumb muted"><Link to={`/${build}`}>{entry.displayName}</Link></p>
      <h1>Topics</h1>
      {prose}
      <div className="index-controls">
        {resetSortButton}
        <input type="search" placeholder="Filter by name…" aria-label="Filter Topics" value={search}
          onChange={event => setSearch(event.target.value)} style={{ width: '100%', maxWidth: 360 }} />
        <button className="prose-button" type="button" onClick={() => setAdding(true)} aria-haspopup="dialog">Add page</button>
      </div>
      {adding && <AddPageDialog onClose={() => setAdding(false)}><form className="topics-create" onSubmit={openPage}>
        <label>Page title<input autoFocus value={title} maxLength={250} required onChange={event => setTitle(event.target.value)} /></label>
        <label>Page address<input value={slug} pattern="[a-z0-9][a-z0-9_-]{0,127}" maxLength={128} required onChange={event => { setAddress(event.target.value); setCustomAddress(true); }} /></label>
        {existing && <p>A page already uses this address: <Link to={`/${build}/topics/${slug}`}>{existing.title}</Link>.</p>}
        <div className="prose-editor-actions"><button className="prose-button" disabled={!valid} type="submit">{existing ? 'Edit existing page' : topics.loading || topics.error ? 'Open editor' : 'Create page'}</button>
          <button className="prose-button" type="button" onClick={() => setAdding(false)}>Cancel</button></div>
      </form></AddPageDialog>}
      {topics.loading && <p role="status">Loading pages…</p>}
      {topics.error && <p role="alert">{topics.error}</p>}
      {pages && pages.length > 0 ? <div className="table-scroll"><table className="location-table source-table entity-index-table">
        <thead><tr>{sortHeader('name', 'Page')}{sortHeader('editor', 'Last edited by')}{sortHeader('date', 'Last edited')}</tr></thead>
        <tbody>{sortedRows.map(topic => <tr key={topic.route}><td><Link to={`/${build}/topics/${topic.route}`}>{topic.title}</Link></td><PageEditCells build={build} topic={topic} onLoad={rememberEditInfo} /></tr>)}</tbody>
      </table></div> : !topics.loading && !topics.error && <p className="muted">{search ? 'No matching pages.' : 'No pages yet. Add the first page.'}</p>}
    </section>
  )}</PlayerProse>;
}
