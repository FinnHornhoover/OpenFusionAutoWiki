import { useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type MouseEventHandler, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import './PlannerUi.css';

const paths = {
  undo: 'm9 5-5 5 5 5M4 10h9a6 6 0 0 1 6 6v3',
  redo: 'm15 5 5 5-5 5M20 10h-9a6 6 0 0 0-6 6v3',
  add: 'M12 5v14M5 12h14',
  edit: 'm16 3 5 5M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15z',
  show: 'm6 6 6 6 6-6M6 12l6 6 6-6',
  hide: 'm6 12 6-6 6 6M6 18l6-6 6 6',
  move: 'M12 3v18M3 12h18m-3-3 3 3-3 3M6 9l-3 3 3 3m3-6 3-3 3 3m-6 9 3 3 3-3',
  up: 'M12 20V4m-7 7 7-7 7 7',
  down: 'M12 4v16m-7-7 7 7 7-7',
  remove: 'm6 6 12 12M6 18 18 6',
} as const;

export function PlannerButton({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={`planner-button ${className}`} {...props} />;
}

export function PlannerIconButton({ icon, label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: keyof typeof paths; label: string }) {
  return <button type="button" className={`planner-icon-button ${className}`} aria-label={label} title={label} {...props}>
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[icon]} /></svg>
  </button>;
}

export function PlannerTrashButton({ label, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className="planner-trash-button" aria-label={label} title={label} {...props}>
    <img src="/ui/trash.png" width="33" height="32" alt="" className="planner-trash-normal" draggable={false} />
    <img src="/ui/trash_hover.png" width="33" height="32" alt="" className="planner-trash-hover" draggable={false} />
  </button>;
}

export function PlannerHistoryControls({ canUndo, canRedo, onUndo, onRedo }: { canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void }) {
  return <>
    <PlannerIconButton icon="undo" label="Undo" className="planner-history-button" disabled={!canUndo} onClick={onUndo} />
    <PlannerIconButton icon="redo" label="Redo" className="planner-history-button" disabled={!canRedo} onClick={onRedo} />
  </>;
}

export function PlannerActionButton({ children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`planner-action-button ${className}`} {...props}><span>{children}</span></button>;
}

export function PlannerTransferControls({ onImport, onExport, importDisabled, exportDisabled }: { onImport: MouseEventHandler<HTMLButtonElement>; onExport: MouseEventHandler<HTMLButtonElement>; importDisabled?: boolean; exportDisabled?: boolean }) {
  return <div className="planner-csv-actions">
    <PlannerActionButton className="planner-import" disabled={importDisabled} onClick={onImport}>Import</PlannerActionButton>
    <PlannerActionButton className="planner-export" disabled={exportDisabled} onClick={onExport}>Export</PlannerActionButton>
  </div>;
}

export function PlannerCharacterControls({ characters, active, onSelect, onAdd, beforeSelect, afterSelect, disabled, controls }: {
  characters: { id: string; name: string }[]; active: string; onSelect: (id: string) => void; onAdd: MouseEventHandler<HTMLButtonElement>; beforeSelect?: ReactNode; afterSelect?: ReactNode; disabled?: boolean; controls?: string;
}) {
  return <div className="planner-character-buttons">
    <PlannerIconButton icon="add" label="Add character" className="planner-character-add" disabled={disabled} onClick={onAdd} />
    {beforeSelect}
    <select className="styled-select planner-character-select" aria-label="Character" aria-controls={controls} disabled={disabled} value={active} onChange={event => onSelect(event.target.value)}>
      {characters.map(character => <option key={character.id} value={character.id}>{character.name}</option>)}
    </select>
    {afterSelect}
  </div>;
}

export function PlannerPanel({ title, children, tools }: { title: string; children: ReactNode; tools?: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false), id = useId();
  return <section className="planner-panel planner-storage" aria-labelledby={`${id}-title`}>
    <div className="planner-panel-heading"><div className="planner-container-heading">
      <PlannerIconButton icon={collapsed ? 'show' : 'hide'} label={`${collapsed ? 'Show' : 'Hide'} ${title}`} className="planner-container-toggle" aria-expanded={!collapsed} aria-controls={`${id}-content`} onClick={() => setCollapsed(value => !value)} />
      <h2 id={`${id}-title`}>{title}</h2>
    </div>{tools && <div className="planner-panel-tools">{tools}</div>}</div>
    <div id={`${id}-content`} className="planner-panel-content" hidden={collapsed}>{children}</div>
  </section>;
}

export function PlannerDialog({ title, children, onClose, busy = false, className = '', opener, initialFocus }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; className?: string; opener?: HTMLElement; initialFocus?: RefObject<HTMLElement>;
}) {
  const ref = useRef<HTMLDialogElement>(null), heading = useRef<HTMLHeadingElement>(null), titleId = useId();
  useLayoutEffect(() => {
    const previous = opener ?? document.activeElement, node = ref.current!;
    node.showModal(); (initialFocus?.current ?? heading.current)?.focus({ preventScroll: true });
    return () => { node.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, [opener, initialFocus]);
  return createPortal(<dialog ref={ref} className={`planner-sort-dialog ${className}`} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} onKeyDown={event => {
    event.stopPropagation();
    if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button, select, input, a[href], textarea')).filter(control => !control.matches(':disabled') && control.getClientRects().length);
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current || document.activeElement === event.currentTarget)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || document.activeElement === heading.current || document.activeElement === event.currentTarget)) { event.preventDefault(); first?.focus(); }
  }}>
    <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
    {children}
  </dialog>, document.body);
}

export function PlannerScrollFades() {
  return <>
    <span className="planner-scroll-fade planner-scroll-fade-top" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m4 10 4-4 4 4" /></svg></span>
    <span className="planner-scroll-fade planner-scroll-fade-bottom" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg></span>
    <span className="planner-scroll-fade planner-scroll-fade-left" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m10 4-4 4 4 4" /></svg></span>
    <span className="planner-scroll-fade planner-scroll-fade-right" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m6 4 4 4-4 4" /></svg></span>
  </>;
}

export function PlannerScroll({ label, children, className = '', contentClassName }: { label: string; children: ReactNode; className?: string; contentClassName?: string }) {
  const viewport = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ top: false, bottom: false, left: false, right: false });
  const update = () => {
    const node = viewport.current; if (!node) return;
    const next = { top: node.scrollTop > 1, bottom: node.scrollTop + node.clientHeight < node.scrollHeight - 1, left: node.scrollLeft > 1, right: node.scrollLeft + node.clientWidth < node.scrollWidth - 1 };
    setEdges(previous => Object.keys(next).some(key => previous[key as keyof typeof next] !== next[key as keyof typeof next]) ? next : previous);
  };
  useLayoutEffect(() => { const observer = new ResizeObserver(update); observer.observe(viewport.current!); observer.observe(content.current!); update(); return () => observer.disconnect(); }, []);
  return <div className={`planner-scroll-frame ${className}`} data-more-top={edges.top} data-more-bottom={edges.bottom} data-more-left={edges.left} data-more-right={edges.right}>
    <div className="planner-scroll" ref={viewport} onScroll={update} tabIndex={0} role="region" aria-label={label}><div ref={content} className={contentClassName}>{children}</div></div>
    <PlannerScrollFades />
  </div>;
}
