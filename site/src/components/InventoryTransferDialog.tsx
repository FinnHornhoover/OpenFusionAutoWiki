import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  mode: 'import' | 'export';
  opener: HTMLElement;
  onImport: (file: File) => Promise<void>;
  onExport: () => void;
  onCancel: () => void;
}

export default function InventoryTransferDialog({ mode, opener, onImport, onExport, onCancel }: Props) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null), picker = useRef<HTMLSelectElement>(null), alive = useRef(true);
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const name = mode === 'import' ? 'Import' : 'Export';
  useLayoutEffect(() => {
    alive.current = true; const modal = dialog.current!; modal.showModal(); picker.current?.focus({ preventScroll: true });
    return () => { alive.current = false; modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true }); };
  }, [opener]);
  const run = async () => {
    if (busy || mode === 'import' && !file) return;
    setBusy(true); setError('');
    try {
      if (mode === 'import') await onImport(file!); else onExport();
      if (alive.current) onCancel();
    } catch (error) { if (alive.current) setError(error instanceof Error ? error.message : `Could not ${mode} CSV.`); }
    finally { if (alive.current) setBusy(false); }
  };
  return createPortal(<dialog ref={dialog} className="planner-sort-dialog planner-transfer-dialog" aria-labelledby={title}
    onCancel={(event) => { event.preventDefault(); onCancel(); }} onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)');
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
    <form onSubmit={(event) => { event.preventDefault(); void run(); }}>
      <h2 id={title}>{name} inventory</h2>
      <fieldset disabled={busy}>
        <label>Format<select className="styled-select" ref={picker} defaultValue="csv"><option value="csv">CSV</option></select></label>
        {mode === 'import' && <label>CSV file<input type="file" accept=".csv,text/csv" aria-label="Import inventory CSV"
          onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(''); }} /></label>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy || mode === 'import' && !file}>{busy ? 'Importing…' : name}</button></div>
    </form>
  </dialog>, document.body);
}
