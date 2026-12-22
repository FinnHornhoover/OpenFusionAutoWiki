import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { restoreSortOptions, sortBlockNames, type InventorySortOptions, type SortKey, type SortOrientation, type SortRule } from '../data/inventorySort';

interface Props {
  name: string;
  opener: HTMLElement;
  initialOptions: InventorySortOptions;
  onSort: (options: InventorySortOptions, scope: 'container' | 'all') => Promise<void>;
  onCancel: () => void;
}

const sortKeys: [SortKey, string][] = [['level', 'Level'], ['rarity', 'Rarity'], ['name', 'Name'], ['id', 'Item ID']];

export default function InventorySortDialog({ name, opener, initialOptions, onSort, onCancel }: Props) {
  const [options, setOptions] = useState(() => restoreSortOptions(initialOptions));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const preset = useRef<HTMLSelectElement>(null);
  const alive = useRef(true);
  const titleId = useId();
  useLayoutEffect(() => {
    alive.current = true;
    const modal = dialog.current!;
    modal.showModal(); preset.current?.focus({ preventScroll: true });
    return () => { alive.current = false; modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);

  const orientation = options.blocks.every((block) => block.orientation === 'horizontal') ? 'horizontal'
    : options.blocks.every((block) => block.orientation === 'vertical') ? 'vertical' : 'custom';
  const move = (index: number, delta: number) => setOptions((previous) => {
    if (index + delta < 0 || index + delta >= previous.blocks.length) return previous;
    const blocks = [...previous.blocks];
    [blocks[index], blocks[index + delta]] = [blocks[index + delta], blocks[index]];
    return { ...previous, blocks };
  });
  const ruleFields = (field: 'primary' | 'secondary', label: string) => <div className="planner-sort-rule">
    <label>{label}<select className="styled-select" value={options[field].key} onChange={(event) => setOptions((previous) => ({
      ...previous, [field]: { ...previous[field], key: event.target.value as SortKey },
    }))}>{sortKeys.map(([value, name]) => <option value={value} key={value}>{name}</option>)}</select></label>
    <label>Direction<select className="styled-select" aria-label={`${label} direction`} value={options[field].direction} onChange={(event) => setOptions((previous) => ({
      ...previous, [field]: { ...previous[field], direction: event.target.value as SortRule['direction'] },
    }))}><option value="ascending">Increasing</option><option value="descending">Decreasing</option></select></label>
  </div>;
  const run = async (scope: 'container' | 'all') => {
    if (busy) return;
    setBusy(true); setError('');
    try { await onSort(options, scope); }
    catch (error) { if (alive.current) setError(error instanceof Error ? error.message : 'Could not sort these items. Try again.'); }
    finally { if (alive.current) setBusy(false); }
  };
  return createPortal(<dialog ref={dialog} className="planner-sort-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onCancel(); }} onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)');
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === event.currentTarget)) {
        event.preventDefault(); first?.focus();
      }
    }}>
    <form onSubmit={(event) => { event.preventDefault(); void run('container'); }}>
      <h2 id={titleId}>Auto-sort {name}</h2>
      <fieldset disabled={busy}>
        <label>Default orientation<select className="styled-select" ref={preset} value={orientation} onChange={(event) => {
          const orientation = event.target.value as SortOrientation;
          setOptions((previous) => ({ ...previous, blocks: previous.blocks.map((block) => ({ ...block, orientation })) }));
        }}><option value="horizontal">Horizontal</option><option value="vertical">Vertical</option><option value="custom" disabled>Custom</option></select></label>
        <div className="planner-sort-rules">
          {ruleFields('primary', 'Sort first by')}
          {ruleFields('secondary', 'Then by')}
        </div>
        <label className="planner-sort-spaces"><input type="checkbox" checked={options.leaveSpaceForMissing}
          onChange={(event) => setOptions((previous) => ({ ...previous, leaveSpaceForMissing: event.target.checked }))} />Leave space for missing items</label>
        <h3>Block order</h3>
        <ol className="planner-sort-blocks">
          {options.blocks.map((block, index) => <li key={block.id}>
            <span>{sortBlockNames[block.id]}</span>
            <select className="styled-select" aria-label={`${sortBlockNames[block.id]} orientation`} value={block.orientation} onChange={(event) => setOptions((previous) => ({
              ...previous, blocks: previous.blocks.map((entry) => entry.id === block.id ? { ...entry, orientation: event.target.value as SortOrientation } : entry),
            }))}><option value="horizontal">Horizontal</option><option value="vertical">Vertical</option></select>
            <button type="button" className="planner-sort-move" disabled={index === 0} aria-label={`Move ${sortBlockNames[block.id]} up`} title="Move up" onClick={() => move(index, -1)}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
            </button>
            <button type="button" className="planner-sort-move" disabled={index === options.blocks.length - 1} aria-label={`Move ${sortBlockNames[block.id]} down`} title="Move down" onClick={() => move(index, 1)}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </button>
          </li>)}
        </ol>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="planner-sort-actions">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy}>{busy ? 'Sorting…' : 'Sort this container'}</button>
        <button type="button" disabled={busy} onClick={() => { void run('all'); }}>Sort every container</button>
      </div>
    </form>
  </dialog>, document.body);
}
