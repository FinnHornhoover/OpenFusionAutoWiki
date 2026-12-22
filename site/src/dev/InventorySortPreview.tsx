import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createRoot } from 'react-dom/client';
import Icon from '../components/Icon';
import { emptyPlan, plannerContainers, plannerStorageTargets, type PlannerContainer, type PlannerState } from '../data/inventoryPlanner';
import { restoreSortOptions, type SortOrientation } from '../data/inventorySort';
import { defaultObjectiveWeights, objectiveLabels, type ObjectiveTerm, type ObjectiveWeights } from './inventorySortObjective';
import { compareInventoryObjectives, type ObjectiveComparisonEntry } from './inventorySortObjectiveClient';
import type { InventoryGroup, InventoryGroups } from '../data/inventorySortGroups';
import type { ItemIndexEntry } from '../data/types';
import '../styles/theme.css';
import './InventorySortPreview.css';

type Scenario = 'mixed' | 'egyptian' | 'guides' | 'legendary' | 'random';
type Data = { items: ItemIndexEntry[]; groups: InventoryGroups };
const build = 'retrobution';
const containers = plannerContainers(build);

function shuffle<T>(values: readonly T[], random: () => number): T[] {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const index = Math.floor(random() * (i + 1));
    [result[i], result[index]] = [result[index], result[i]];
  }
  return result;
}

function seededRandom(seed: number): () => number {
  let value = seed;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function generate(data: Data, scope: string, count: number, scenario: Scenario, seed: number): PlannerState {
  const random = seededRandom(seed), targets = plannerStorageTargets(containers, scope);
  const limit = Math.min(count, targets.reduce((total, container) => total + container.size, 0));
  const pool = data.items.filter((item) => item.obtainable);
  const known = new Set(data.items.map((item) => item.id));
  const groups = data.groups;
  const family = (id: number) => groups.armorTriples.filter((group) => group.collections?.includes(id));
  const ids: string[] = [];
  const add = (group: InventoryGroup) => {
    if (ids.length + group.items.length <= limit && group.items.every((id) => known.has(id))) ids.push(...group.items);
  };
  if (scenario === 'mixed') {
    // Each batch mixes whole models with partial copies and loose items.
    const definitions = shuffle([...groups.armorTriples, ...groups.armorPairs, ...groups.armorOther,
      ...groups.weaponSixes, ...groups.weaponFives, ...groups.weaponOther, ...groups.other], random);
    for (const group of definitions) {
      if (ids.length >= limit * .8) break;
      add(random() < .25 ? { ...group, items: shuffle(group.items, random).slice(0, Math.max(1, group.items.length - 1)) } : group);
    }
  } else if (scenario !== 'random') {
    const primary = scenario === 'egyptian' ? family(138) : scenario === 'guides' ? family(80) : family(8);
    const used = new Set(primary.flatMap((group) => group.items));
    primary.forEach(add);
    // Other full triples provide competing levels; Legendary also includes its overlapping Circuit family.
    const alternatives = scenario === 'legendary' ? family(27) : shuffle(groups.armorTriples, random);
    for (const group of alternatives) {
      if (group.items.some((id) => used.has(id))) continue;
      add(group); group.items.forEach((id) => used.add(id));
      if (ids.length >= limit - 2) break;
    }
  }
  while (ids.length < limit && pool.length) ids.push(pool[Math.floor(random() * pool.length)].id);
  const cells = shuffle(targets.flatMap((container) => Array.from({ length: container.size }, (_, index) => ({ area: container.id, index }))), random);
  const plan = emptyPlan(containers);
  shuffle(ids, random).forEach((id, index) => { plan.slots[cells[index].area][cells[index].index] = id; });
  return plan;
}

function Slots({ container, slots, items, names }: { container: PlannerContainer; slots: readonly (string | null)[]; items: ReadonlyMap<string, ItemIndexEntry>; names: boolean }) {
  return <section className="sort-preview-container">
    <h3>{container.name}<small>{slots.filter(Boolean).length}/{container.size}</small></h3>
    <div className="sort-preview-slots" style={{ '--columns': container.columns } as CSSProperties}>
      {slots.map((id, index) => {
        const item = id ? items.get(id) : undefined;
        const title = item ? `${item.id} ${item.name}\nLv ${item.requiredLevel} ${item.rarity} ${item.displayType ?? item.type}${item.gender === 'Male' || item.gender === 'Female' ? ` (${item.gender})` : ''}` : `Slot ${index + 1}`;
        return <div className="sort-preview-cell" key={index} data-item={id ?? ''} title={title}>
          <div className={`sort-preview-slot${container.columns === 6 ? ' sort-preview-bank-slot' : ''}`}>
            {item && <Icon src={item.icon} alt={item.name} size={96} />}
            <span className="sort-preview-number">{index + 1}</span>
          </div>
          {names && <div className="sort-preview-name">{item?.name ?? '\u00a0'}</div>}
        </div>;
      })}
    </div>
  </section>;
}

function Preview() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [scope, setScope] = useState('bank');
  const [scenario, setScenario] = useState<Scenario>('egyptian');
  const [count, setCount] = useState(90);
  const [seed, setSeed] = useState<number | null>(null);
  const [before, setBefore] = useState<PlannerState | null>(null);
  const [comparison, setComparison] = useState<ObjectiveComparisonEntry[] | null>(null);
  const [weights, setWeights] = useState<ObjectiveWeights>({ ...defaultObjectiveWeights });
  const [iterations, setIterations] = useState(1200);
  const [seedInput, setSeedInput] = useState('');
  const [busy, setBusy] = useState(false);
  const comparisonController = useRef<AbortController | null>(null);
  useEffect(() => () => comparisonController.current?.abort(), []);
  const [showShuffled, setShowShuffled] = useState(false);
  const canvases = useRef<(HTMLDivElement | null)[]>([]);
  const [orientation, setOrientation] = useState<SortOrientation>('horizontal');
  const [spaces, setSpaces] = useState(false);
  const [names, setNames] = useState(true);
  const [levelDirection, setLevelDirection] = useState<'ascending' | 'descending'>('ascending');
  const [rarityDirection, setRarityDirection] = useState<'ascending' | 'descending'>('ascending');
  const [retry, setRetry] = useState(0);
  const targets = useMemo(() => plannerStorageTargets(containers, scope), [scope]);
  const capacity = targets.reduce((total, container) => total + container.size, 0);
  const items = useMemo(() => new Map(data?.items.map((item) => [item.id, item]) ?? []), [data]);

  useEffect(() => {
    const abort = new AbortController();
    async function load() {
      try {
        const read = async <T,>(path: string): Promise<T> => {
          const response = await fetch(`/data/${build}/${path}`, { signal: abort.signal });
          if (!response.ok) throw new Error(`Could not load ${path} (${response.status}).`);
          return response.json() as Promise<T>;
        };
        const [items, groups] = await Promise.all([read<ItemIndexEntry[]>('index/items.json'), read<InventoryGroups>('inventory-groups.json')]);
        if (!abort.signal.aborted) { setData({ items, groups }); setError(''); }
      } catch (error) {
        if (!abort.signal.aborted) setError(error instanceof Error ? error.message : 'Could not load preview data.');
      }
    }
    void load();
    return () => abort.abort();
  }, [retry]);

  function create() {
    if (!data) return;
    invalidate();
    const seed = seedInput.trim() ? Number(seedInput) >>> 0 : crypto.getRandomValues(new Uint32Array(1))[0];
    const amount = Math.max(1, Math.min(capacity, Math.floor(Number.isFinite(count) ? count : 1)));
    setCount(amount); setSeed(seed); setBefore(generate(data, scope, amount, scenario, seed)); setComparison(null); setError('');
  }
  async function sort() {
    if (!data || !before) return;
    comparisonController.current?.abort();
    const controller = new AbortController(); comparisonController.current = controller;
    setBusy(true); setComparison(null); setError('');
    const options = restoreSortOptions(null);
    options.blocks = options.blocks.map((block) => ({ ...block, orientation }));
    options.leaveSpaceForMissing = spaces;
    options.primary.direction = levelDirection; options.secondary.direction = rarityDirection;
    try {
      const entries = await compareInventoryObjectives({ state: before, containers, items: data.items.map(({ id, name, typeId, requiredLevel, rarity, weaponType, displayType }) => ({ id, name, typeId, requiredLevel, rarity, weaponType, displayType })),
        groups: data.groups, options, area: scope, weights, iterations, seed: seed ?? 1 }, controller.signal);
      if (!controller.signal.aborted) setComparison(entries);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Sorting failed.');
    } finally {
      if (comparisonController.current === controller) { comparisonController.current = null; setBusy(false); }
    }
  }
  function invalidate() { comparisonController.current?.abort(); comparisonController.current = null; setBusy(false); setComparison(null); }
  const empty = useMemo(() => emptyPlan(containers), []);

  return <main className="sort-preview">
    <h1>Inventory sorting preview <small>Retrobution</small></h1>
    <div className="sort-preview-controls">
      <label>Example<select className="styled-select" value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)}>
        <option value="egyptian">Egyptian sets + other items</option><option value="guides">Guide Rewards + other items</option>
        <option value="legendary">Legendary / Circuit overlap</option><option value="mixed">Mixed sets / partial sets</option><option value="random">Random items</option>
      </select></label>
      <label>Container<select className="styled-select" value={scope} onChange={(event) => {
        setScope(event.target.value); setCount((count) => Math.min(count, event.target.value === 'inventory' ? 50 : event.target.value === 'bank' ? 200 : 1050));
        setBefore(null); setSeed(null); invalidate();
      }}><option value="inventory">Inventory</option><option value="bank">Bank</option><option value="all">All banks → Inventory</option></select></label>
      <label>Items<input type="number" min="1" max={capacity} value={Number.isNaN(count) ? '' : count} onChange={(event) => setCount(event.target.valueAsNumber)} /></label>
      <label>Seed<input type="number" min="0" max="4294967295" placeholder="Random" value={seedInput} onChange={(event) => setSeedInput(event.target.value)} /></label>
      <button type="button" disabled={!data} onClick={create}>Generate items</button>
      <label>Orientation<select className="styled-select" value={orientation} onChange={(event) => { setOrientation(event.target.value as SortOrientation); invalidate(); }}>
        <option value="horizontal">Horizontal</option><option value="vertical">Vertical</option></select></label>
      <label>Level<select className="styled-select" value={levelDirection} onChange={(event) => { setLevelDirection(event.target.value as typeof levelDirection); invalidate(); }}>
        <option value="ascending">Increasing</option><option value="descending">Decreasing</option></select></label>
      <label>Rarity<select className="styled-select" value={rarityDirection} onChange={(event) => { setRarityDirection(event.target.value as typeof rarityDirection); invalidate(); }}>
        <option value="ascending">Increasing</option><option value="descending">Decreasing</option></select></label>
      <label className="sort-preview-check"><input type="checkbox" checked={spaces} onChange={(event) => { setSpaces(event.target.checked); invalidate(); }} />Leave space for missing items</label>
      <label className="sort-preview-check"><input type="checkbox" checked={names} onChange={(event) => setNames(event.target.checked)} />Show names</label>
      <label className="sort-preview-check"><input type="checkbox" checked={showShuffled} onChange={(event) => setShowShuffled(event.target.checked)} />Show shuffled input</label>
      <button type="button" disabled={!before || busy} onClick={() => { void sort(); }}>{busy ? 'Comparing…' : 'Compare sorters'}</button>
      {busy && <button type="button" onClick={invalidate}>Cancel</button>}
    </div>
    <details className="sort-preview-weights">
      <summary>Score weights (lower total is better)</summary>
      <div className="sort-preview-controls">
        {(Object.keys(objectiveLabels) as ObjectiveTerm[]).map((term) => <label key={term}>{objectiveLabels[term]}<input type="number" min="0" max="1000" step="1" value={weights[term]} onChange={(event) => {
          setWeights((values) => ({ ...values, [term]: Math.max(0, Math.min(1000, event.target.valueAsNumber || 0)) })); invalidate();
        }} /></label>)}
        <label>Search attempts<input type="number" min="0" max="10000" step="100" value={iterations} onChange={(event) => { setIterations(Math.max(0, Math.min(10000, event.target.valueAsNumber || 0))); invalidate(); }} /></label>
        <button type="button" onClick={() => { setWeights({ ...defaultObjectiveWeights }); invalidate(); }}>Reset weights</button>
      </div>
    </details>
    <div className="sort-preview-status" aria-live="polite">{!data && !error ? 'Loading…' : seed !== null ? `Seed ${seed}` : '\u00a0'}</div>
    {error && <p role="alert">{error}{!data && <button type="button" onClick={() => { setError(''); setRetry((value) => value + 1); }}>Retry</button>}</p>}
    <div className={`sort-preview-comparison${showShuffled ? ' sort-preview-with-input' : ''}`}>
      {[
        ...(showShuffled ? [{ name: 'Shuffled input', state: before, duration: undefined, score: undefined, evaluated: undefined }] : []),
        ...(comparison ?? ['Greedy (previous)', 'Bounded search', 'Weighted search'].map((name) => ({ name, state: null, duration: undefined, score: undefined, evaluated: undefined }))),
      ].map(({ name, state: plan, duration, score, evaluated }, index) => <section className="sort-preview-result" key={name} aria-label={name}>
        <h2>{name}<small>{plan ? targets.reduce((total, container) => total + plan.slots[container.id].filter(Boolean).length, 0) : 0} items{duration !== undefined ? ` / ${duration.toFixed(1)} ms` : ''}</small></h2>
        {name !== 'Shuffled input' && <table className="sort-preview-scores">
          <caption>Score {score?.total.toFixed(2) ?? '—'}<small>{evaluated !== undefined ? ` / ${evaluated} layouts evaluated` : '\u00a0'}</small></caption>
          <thead><tr><th>Penalty</th><th>Amount</th><th>Cost</th></tr></thead>
          <tbody>{(Object.keys(objectiveLabels) as ObjectiveTerm[]).map((term) => <tr key={term}><th>{objectiveLabels[term]}</th><td>{score?.costs[term].toFixed(2) ?? '—'}</td><td>{score?.weighted[term].toFixed(2) ?? '—'}</td></tr>)}</tbody>
          <tfoot><tr><th>Missing slots reserved / unavailable</th><td>{score?.reserved ?? '—'}</td><td>{score?.missingLost ?? '—'}</td></tr></tfoot>
        </table>}
        <div className="sort-preview-canvas" ref={(node) => { canvases.current[index] = node; }} onScroll={(event) => {
          for (const canvas of canvases.current) {
            if (canvas && canvas !== event.currentTarget && canvas.scrollTop !== event.currentTarget.scrollTop) canvas.scrollTop = event.currentTarget.scrollTop;
          }
        }}>{targets.map((container) => <Slots key={container.id} container={container} slots={(plan ?? empty).slots[container.id]} items={items} names={names} />)}</div>
      </section>)}
    </div>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Preview />);
