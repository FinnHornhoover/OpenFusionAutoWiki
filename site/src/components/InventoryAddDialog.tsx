import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import IndexFilterDropdown from './IndexFilterDropdown';
import type { ItemIndexEntry } from '../data/types';
import { anyPlannerItemFilters, filterPlannerItems, loadPlannerTradeability, type PlannerItemFilters } from '../data/inventoryPlannerSearch';

export interface PlannerAddRequest { name: string; opener: HTMLElement; loadItems: () => Promise<ItemIndexEntry[]> }
interface Props { build: string; request: PlannerAddRequest; onAdd: (ids: string[]) => void; onCancel: () => void }
const rarities = ['Common', 'Uncommon', 'Rare', 'Ultra Rare', 'Amazing!'];

export default function InventoryAddDialog({ build, request, onAdd, onCancel }: Props) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null), level = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<ItemIndexEntry[] | null>(null), [filters, setFilters] = useState(anyPlannerItemFilters);
  const [tradeability, setTradeability] = useState<Map<string, boolean> | null>(null);
  const [sourceError, setSourceError] = useState(''), [tradeError, setTradeError] = useState(''), [retry, setRetry] = useState(0);
  useLayoutEffect(() => {
    const modal = dialog.current!; modal.showModal(); level.current?.querySelector('summary')?.focus({ preventScroll: true });
    return () => { modal.close(); if (request.opener.isConnected) request.opener.focus({ preventScroll: true }); };
  }, [request]);
  useEffect(() => {
    let active = true; setItems(null); setSourceError('');
    request.loadItems().then((items) => {
      if (active) setItems([...new Map(items.map((item) => [item.id, item])).values()]);
    }).catch(() => { if (active) setSourceError('Could not load these items. Try again.'); });
    return () => { active = false; };
  }, [request, retry]);
  useEffect(() => {
    let active = true; setTradeError(''); setTradeability(null);
    if (items && filters.tradeability !== 'any') loadPlannerTradeability(build, items).then((values) => {
      if (active) setTradeability(values);
    }).catch(() => { if (active) setTradeError('Could not load item tradeability. Try again.'); });
    return () => { active = false; };
  }, [build, items, filters.tradeability, retry]);
  const levels = useMemo(() => [...new Set(items?.map((item) => item.requiredLevel) ?? [])].sort((a, b) => a - b), [items]);
  const matches = useMemo(() => filterPlannerItems(items ?? [], filters, tradeability ?? undefined), [items, filters, tradeability]);
  const error = sourceError || tradeError;
  const busy = !error && (!items || filters.tradeability !== 'any' && !tradeability);
  const change = <K extends keyof PlannerItemFilters>(key: K, value: PlannerItemFilters[K]) => setFilters((current) => ({ ...current, [key]: value }));
  return createPortal(<dialog ref={dialog} className="planner-sort-dialog planner-add-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onCancel(); }} onKeyDown={(event) => {
      event.stopPropagation();
      const menu = level.current?.querySelector<HTMLDetailsElement>('details[open]');
      if (event.key === 'Escape' && menu) {
        event.preventDefault(); menu.open = false; menu.querySelector('summary')?.focus({ preventScroll: true }); return;
      }
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled), summary')]
        .filter((control) => control.getClientRects().length > 0);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === event.currentTarget)) { event.preventDefault(); first?.focus(); }
    }}>
    <form onSubmit={(event) => { event.preventDefault(); if (!busy && !error && matches.length) onAdd(matches.map((item) => item.id)); }}>
      <h2 id={title}>{request.name}</h2>
      <div className="planner-add-filters">
        <div className="planner-add-level-filter" ref={level} role="group" aria-labelledby={`${title}-levels`}>
          <span id={`${title}-levels`}>Level</span>
          <IndexFilterDropdown closeOnPointerDown={false} summary={<span title={filters.levels.join(', ') || 'Any'}>{filters.levels.join(', ') || 'Any'}</span>}>
            <label className="checkbox"><input type="checkbox" checked={filters.levels.length === 0} onChange={() => change('levels', [])} />Any</label>
            <div className="index-filter-options">{levels.map((value) => <label className="checkbox" key={value}>
              <input type="checkbox" checked={filters.levels.includes(value)} onChange={() => setFilters((current) => ({ ...current,
                levels: current.levels.includes(value) ? current.levels.filter((level) => level !== value) : [...current.levels, value].sort((a, b) => a - b),
              }))} />Level {value}
            </label>)}</div>
          </IndexFilterDropdown>
        </div>
        <label>Rarity<select className="styled-select" value={filters.rarity} onChange={(event) => change('rarity', event.target.value)}>
          <option value="any">Any</option>{rarities.map((value) => <option value={value} key={value}>{value}</option>)}
        </select></label>
        <label>Gender<select className="styled-select" value={filters.gender} onChange={(event) => change('gender', event.target.value)}>
          <option value="any">Any</option><option value="Male">Male</option><option value="Female">Female</option><option value="ungendered">Ungendered</option>
        </select></label>
        <label>Tradeability<select className="styled-select" value={filters.tradeability} onChange={(event) => change('tradeability', event.target.value as PlannerItemFilters['tradeability'])}>
          <option value="any">Any</option><option value="tradeable">Tradeable</option><option value="untradeable">Untradeable</option>
        </select></label>
      </div>
      {error ? <p role="alert">{error}</p> : <p role="status">{busy ? items ? 'Loading tradeability…' : 'Loading items…' : `${matches.length} / ${items!.length} items`}</p>}
      {error && <button type="button" onClick={() => setRetry((value) => value + 1)}>Retry</button>}
      <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy || Boolean(error) || !matches.length}>Add to Staging</button></div>
    </form>
  </dialog>, document.body);
}
