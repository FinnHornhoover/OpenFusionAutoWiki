import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from './Icon';

interface SearchItem { id: string; name: string; icon: string }
interface Props<T extends SearchItem> {
  items: T[];
  selected?: T;
  onSelect: (item: T) => void;
  onClear?: () => void;
  describe: (item: T) => string;
  searchText?: (item: T) => string;
  filterResult?: (item: T, query: string) => boolean;
  optionClassName?: (item: T) => string;
  groupOrder?: (item: T) => number;
  label: string;
  clearOnSelect?: boolean;
  placeholder?: string;
  noMatchesText?: string;
}

export default function ItemSearch<T extends SearchItem>({ items, selected, onSelect, onClear, describe, searchText = describe, filterResult, optionClassName, groupOrder, label, clearOnSelect = false, placeholder = 'Search items', noMatchesText = 'No matching items.' }: Props<T>) {
  const [query, setQuery] = useState(selected?.name ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const matches = useMemo(() => {
    const text = query.trim().toLowerCase();
    const tokens = text.split(/\s+/).filter(Boolean);
    const ranked = items.filter((item) => tokens.every((token) => `${item.name} ${searchText(item)}`.toLowerCase().includes(token)) && (!filterResult || filterResult(item, query)))
      .map((item) => ({ item, score: !text ? (item.id === selected?.id ? 0 : 1) : item.name.toLowerCase() === text ? 0 : item.name.toLowerCase().startsWith(text) ? 1 : item.name.toLowerCase().includes(text) ? 2 : 3 }))
      .sort((a, b) => a.score - b.score || a.item.name.localeCompare(b.item.name))
      .slice(0, 50);
    // Group the best matches after limiting, so one category cannot crowd out better matches.
    if (groupOrder) ranked.sort((a, b) => groupOrder(a.item) - groupOrder(b.item));
    return ranked.map((match) => match.item);
  }, [items, query, selected?.id, searchText, filterResult, groupOrder]);

  useEffect(() => {
    if (open) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const choose = (item: T): void => {
    setQuery(clearOnSelect ? '' : item.name);
    setOpen(false);
    onSelect(item);
  };
  return <div className={`combination-picker${onClear ? ' combination-picker-clearable' : ''}`} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setQuery(clearOnSelect ? '' : selected?.name ?? ''); }
  }}>
    <input ref={input} role="combobox" aria-label={label} aria-autocomplete="list" aria-expanded={open}
      aria-controls={`${id}-options`} aria-activedescendant={open && matches[active] ? `${id}-${matches[active].id}` : undefined}
      autoComplete="off" placeholder={placeholder} value={query}
      onFocus={() => { if (!onClear) setQuery(''); setActive(0); setOpen(true); }}
      onClick={() => setOpen(true)}
      onChange={(event) => { setQuery(event.target.value); setActive(0); setOpen(!onClear || Boolean(event.target.value.trim())); if (!event.target.value.trim()) onClear?.(); }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setOpen(true);
          setActive((value) => Math.max(0, Math.min(matches.length - 1, value + (event.key === 'ArrowDown' ? 1 : -1))));
        } else if (event.key === 'Enter' && open && matches[active]) { event.preventDefault(); choose(matches[active]); }
        else if (event.key === 'Escape') { setOpen(false); setQuery(clearOnSelect ? '' : selected?.name ?? ''); }
      }} />
    {onClear && (selected || query) && <button type="button" className="combination-clear" aria-label={`Clear ${label.toLowerCase()}`}
      onMouseDown={(event) => event.preventDefault()} onClick={() => {
        setQuery(''); setActive(0); onClear(); input.current?.focus({ preventScroll: true }); setOpen(false);
      }}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
    </button>}
    {open && <div className="combination-options" id={`${id}-options`} role="listbox" aria-label={`Matching ${label.toLowerCase()}`} ref={list}>
      {matches.map((item, index) => <button type="button" role="option" tabIndex={-1} id={`${id}-${item.id}`}
        aria-selected={selected?.id === item.id} data-active={active === index} className={optionClassName?.(item)} key={item.id}
        onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)}>
        <Icon src={item.icon} size={64} className="icon-item" />
        <span><strong>{item.name}</strong><small>{describe(item)}</small></span>
      </button>)}
      {!matches.length && <p role="status">{noMatchesText}</p>}
    </div>}
  </div>;
}
