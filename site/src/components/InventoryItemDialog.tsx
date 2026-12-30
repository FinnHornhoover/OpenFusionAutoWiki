import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import ItemSearch from './ItemSearch';
import { combinedAppearance, defaultItemMetadata, expiryLabel, itemInteger, MAX_ITEM_INTEGER, resolveTimeLimit, WEEK_SECONDS, type PlannerItemMetadata, type PlannerTimeLimit } from '../data/inventoryItemMetadata';
import type { ItemIndexEntry } from '../data/types';

export interface EditablePlannerItem { area: string; index: number; id: string; label: string; metadata: PlannerItemMetadata }
interface Props {
  build: string;
  choice: EditablePlannerItem;
  items: ItemIndexEntry[];
  opener: HTMLElement;
  onSave: (choice: EditablePlannerItem, metadata: PlannerItemMetadata, itemId: string) => void;
  onCancel: () => void;
}

const units = { weeks: 604800, days: 86400, hours: 3600, minutes: 60, seconds: 1 };
type DurationUnit = keyof typeof units;
const localDate = (timestamp: number) => {
  const date = new Date(timestamp * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace('T', ' ');
};

function ItemFields({ choice, build, items, onSave, onCancel }: Pick<Props, 'build' | 'items' | 'onSave' | 'onCancel'> & { choice: EditablePlannerItem }) {
  const itemMap = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const item = itemMap.get(choice.id), type = Number(choice.id.split('-')[0]);
  const appearanceId = combinedAppearance(choice.id, choice.metadata.opt);
  const styleId = appearanceId ?? choice.id;
  const appearance = itemMap.get(styleId);
  const [count, setCount] = useState(String(choice.metadata.opt));
  const [combined, setCombined] = useState(Boolean(appearanceId));
  const [stats, setStats] = useState(appearanceId ? item : undefined);
  const [optEdited, setOptEdited] = useState(false);
  const initialTime = choice.metadata.timeLimit;
  const [mode, setMode] = useState<'never' | 'relative' | 'date'>(typeof initialTime !== 'number' ? 'relative' : initialTime === 0 ? 'never' : 'date');
  const defaultTime = defaultItemMetadata(choice.id, itemMap, build).timeLimit;
  const seconds = typeof initialTime !== 'number' ? initialTime.afterExportSeconds : typeof defaultTime !== 'number' ? defaultTime.afterExportSeconds : WEEK_SECONDS;
  const initialUnit = (Object.keys(units) as DurationUnit[]).find((unit) => seconds % units[unit] === 0)!;
  const [duration, setDuration] = useState(String(seconds / units[initialUnit]));
  const [unit, setUnit] = useState<DurationUnit>(initialUnit);
  const [date, setDate] = useState(localDate(typeof initialTime === 'number' && initialTime !== 0 ? initialTime : Math.floor(Date.now() / 1000) + seconds));
  const [timeEdited, setTimeEdited] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const stackable = (item?.maxStack ?? 0) > 1 || type === 9 || type > 3 && choice.metadata.opt > 1;
  const combinable = type >= 0 && type <= 3 && !stackable;
  const statsChoices = useMemo(() => items.filter((candidate) => candidate.typeId === type
    && (type !== 0 || (candidate.weaponType ?? candidate.displayType) === ((appearance ?? item)?.weaponType ?? (appearance ?? item)?.displayType))), [items, type, item, appearance]);
  const editedTimeLimit = (): PlannerTimeLimit => {
    if (!timeEdited) return choice.metadata.timeLimit;
    if (mode === 'never') return 0;
    if (mode === 'relative') {
      const seconds = Number(duration) * units[unit];
      if (!duration.trim() || !Number.isInteger(seconds) || seconds <= 0) throw new Error('Enter a positive duration in whole seconds.');
      const timeLimit = { afterExportSeconds: seconds }; resolveTimeLimit(timeLimit);
      return timeLimit;
    }
    const timeLimit = Math.floor(new Date(date.replace(' ', 'T')).getTime() / 1000);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(date) || !Number.isFinite(timeLimit) || localDate(timeLimit) !== date) {
      throw new Error('Enter a valid date and time as YYYY-MM-DD HH:mm:ss.');
    }
    if (!itemInteger(timeLimit) || timeLimit <= 0) throw new Error('Choose an expiration date after 1970-01-01 00:00:00 UTC and on or before 2038-01-19 03:14:07 UTC.');
    return timeLimit;
  };
  let previewTime: PlannerTimeLimit | undefined;
  try { previewTime = editedTimeLimit(); } catch { /* Show validation errors when saving incomplete input. */ }
  const expired = typeof previewTime === 'number' && previewTime !== 0 && previewTime < now;
  const save = () => {
    try {
      let opt = choice.metadata.opt;
      let itemId = choice.id;
      if (optEdited && stackable) {
        opt = Number(count);
        if (!/^\d+$/.test(count) || !itemInteger(opt) || opt < 1 || (item?.maxStack ?? 0) > 1 && opt > item!.maxStack!) {
          throw new Error(`Count must be between 1 and ${(item?.maxStack ?? 0) > 1 ? item!.maxStack : MAX_ITEM_INTEGER}.`);
        }
      } else if (optEdited && combinable) {
        if (combined) {
          if (!stats) throw new Error('Choose a stats item.');
          const id = Number(styleId.split('-')[1]);
          if (!Number.isInteger(id) || id < 1 || id > 32767) throw new Error('Invalid appearance item.');
          itemId = stats.id;
          opt = appearanceId ? choice.metadata.opt : id * 65536;
        } else {
          if (!appearance) throw new Error('The stored appearance item is unavailable in this build.');
          itemId = styleId;
          opt = 1;
        }
      }
      onSave(choice, { opt, timeLimit: editedTimeLimit() }, itemId);
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not update item.'); }
  };
  return <form noValidate onSubmit={(event) => { event.preventDefault(); save(); }}>
    <div className="planner-edit-preview">
      <div className={`planner-edit-icon${choice.area !== 'inventory' && choice.area !== 'equipment' ? ' planner-edit-icon-bank' : ''}`}>{appearance && <Icon src={appearance.icon} size={96} />}
        {combined && <img className="planner-combination-badge" src="/ui/combined_item_icon.png" alt="Combined" />}
      </div>
      <div><strong>{appearance?.name ?? styleId}</strong><small>{styleId}{appearance ? ` / Lv ${appearance.requiredLevel} ${appearance.rarity}` : ''}</small></div>
    </div>
    {stackable && <label>Stack count<input type="number" min="1" max={(item?.maxStack ?? 0) > 1 ? item!.maxStack : MAX_ITEM_INTEGER}
      value={count} onChange={(event) => { setCount(event.target.value); setOptEdited(true); setError(''); }} /></label>}
    {combinable && <div className="planner-edit-stats">
      <span>Combined with stats item:</span>
      <ItemSearch label="Combined with stats item" items={statsChoices} selected={stats}
        describe={(item) => `${item.id} Lv ${item.requiredLevel} ${item.rarity} ${item.displayType ?? item.type}`}
        onSelect={(item) => { setStats(item); setCombined(true); setOptEdited(true); setError(''); }}
        onClear={() => { setStats(undefined); setCombined(false); setOptEdited(true); setError(''); }} />
      {!appearance && <small>Stored appearance: {appearanceId}</small>}
    </div>}
    <label>Expiration<select className="styled-select" value={mode} onChange={(event) => { setMode(event.target.value as typeof mode); setTimeEdited(true); setError(''); }}>
      <option value="never">Never</option><option value="relative">Duration from export</option><option value="date">Specific date and time</option>
    </select></label>
    {mode === 'relative' && <div className="planner-edit-duration">
      <label>Duration<input type="number" min="0" step="any" value={duration} onChange={(event) => { setDuration(event.target.value); setTimeEdited(true); setError(''); }} /></label>
      <label>Unit<select className="styled-select" value={unit} onChange={(event) => { setUnit(event.target.value as DurationUnit); setTimeEdited(true); setError(''); }}>
        {Object.keys(units).map((unit) => <option value={unit} key={unit}>{unit[0].toUpperCase() + unit.slice(1)}</option>)}
      </select></label>
    </div>}
    {mode === 'date' && <label>Expiration date ({Intl.DateTimeFormat().resolvedOptions().timeZone})<input type="text" placeholder="YYYY-MM-DD HH:mm:ss" maxLength={19} spellCheck={false} autoComplete="off" value={date}
      onChange={(event) => { setDate(event.target.value.replace('T', ' ')); setTimeEdited(true); setError(''); }} />
      <small>YYYY-MM-DD HH:mm:ss</small>
    </label>}
    {previewTime !== undefined && <small className={`planner-edit-expiry${expired ? ' planner-edit-expired' : ''}`}>{expiryLabel(previewTime, now)}</small>}
    {error && <p role="alert">{error}</p>}
    <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button><button type="submit">Save item</button></div>
  </form>;
}

export default function InventoryItemDialog({ build, choice, items, opener, onSave, onCancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useRef<HTMLHeadingElement>(null);
  const title = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!; modal.showModal(); heading.current?.focus({ preventScroll: true });
    return () => { modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  return createPortal(<dialog ref={dialog} className="planner-sort-dialog planner-item-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onCancel(); }} onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)');
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
    <h2 id={title} ref={heading} tabIndex={-1}>Edit {choice.label}</h2>
    <ItemFields key={`${choice.area}:${choice.index}`} choice={choice} build={build} items={items} onSave={onSave} onCancel={onCancel} />
  </dialog>, document.body);
}
