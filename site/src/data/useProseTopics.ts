import { useEffect, useState } from 'react';
import { isProseTopicType, type ProseTopicEntry } from '../content/proseTopics';

interface TopicState { topics?: ProseTopicEntry[]; loading: boolean; error?: string }
interface CachedTopics extends TopicState { expires: number; pending?: Promise<void> }
const cache = new Map<string, CachedTopics>();
const listeners = new Map<string, Set<() => void>>();
const refreshTimers = new Map<string, ReturnType<typeof setInterval>>();

function load(build: string) {
  const cached = cache.get(build);
  if (cached?.pending || (cached?.topics && cached.expires > Date.now())) return;
  const entry: CachedTopics = { topics: cached?.topics, loading: true, expires: 0 };
  cache.set(build, entry);
  listeners.get(build)?.forEach(notify => notify());
  entry.pending = fetch('/api/prose/topics?' + new URLSearchParams({ build }), { cache: 'no-store' }).then(async response => {
    const data = await response.json();
    if (!response.ok || !Array.isArray(data.topics)) throw new Error(data.error || 'Could not load wiki pages.');
    entry.topics = data.topics.filter((row: ProseTopicEntry) => row && isProseTopicType(row.type) && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(row.route) && typeof row.title === 'string');
    entry.expires = Date.now() + 30_000;
  }).catch(failure => { entry.error = failure instanceof Error ? failure.message : 'Could not load wiki pages.'; }).finally(() => {
    entry.loading = false; entry.pending = undefined;
    if (cache.get(build) === entry) listeners.get(build)?.forEach(notify => notify());
  });
}

export function invalidateProseTopics() {
  for (const [build, entry] of cache) {
    entry.expires = 0;
    // A request already in flight may precede the just-completed save.
    if (entry.pending) entry.pending.finally(() => { if (cache.get(build) === entry) { entry.expires = 0; load(build); } });
    else if (listeners.get(build)?.size) load(build);
  }
}

export function useProseTopics(build?: string): TopicState {
  const [state, setState] = useState<TopicState & { build?: string }>({ build, loading: !!build });
  useEffect(() => {
    if (!build) { setState({ loading: false }); return; }
    const notify = () => {
      const item = cache.get(build);
      setState({ build, topics: item?.topics, loading: item?.loading ?? true, error: item?.error });
    };
    let subscribers = listeners.get(build);
    if (!subscribers) listeners.set(build, subscribers = new Set());
    subscribers.add(notify);
    if (!refreshTimers.has(build)) refreshTimers.set(build, setInterval(() => load(build), 60_000));
    load(build); notify();
    return () => {
      subscribers.delete(notify);
      if (!subscribers.size) {
        clearInterval(refreshTimers.get(build));
        refreshTimers.delete(build);
      }
    };
  }, [build]);
  return state.build === build ? state : { loading: !!build };
}
