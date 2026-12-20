import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InventoryDatabaseClient } from '../data/inventoryDatabaseClient';
import type { DatabaseItem, DatabasePlayer, InventoryDatabaseInfo } from '../data/inventoryDatabase';
import type { PlannerState } from '../data/inventoryPlanner';

interface Props {
  mode: 'import' | 'export';
  opener: HTMLElement;
  build: string;
  items: DatabaseItem[];
  plan: PlannerState;
  onImport: (file: File) => Promise<void>;
  onDatabaseImport: (plan: PlannerState) => void;
  onExport: () => void;
  onCancel: () => void;
}

export default function InventoryTransferDialog({ mode, opener, build, items, plan, onImport, onDatabaseImport, onExport, onCancel }: Props) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null), picker = useRef<HTMLSelectElement>(null), alive = useRef(true);
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [format, setFormat] = useState<'csv' | 'database'>('csv');
  const [loading, setLoading] = useState(false), [info, setInfo] = useState<InventoryDatabaseInfo | null>(null);
  const [query, setQuery] = useState(''), [players, setPlayers] = useState<DatabasePlayer[]>([]), [player, setPlayer] = useState<DatabasePlayer | null>(null);
  const [searching, setSearching] = useState(false), [open, setOpen] = useState(false), [active, setActive] = useState(0);
  const [unlockBanks, setUnlockBanks] = useState(false);
  const client = useRef<InventoryDatabaseClient | null>(null), generation = useRef(0), list = useRef<HTMLDivElement>(null);
  const name = mode === 'import' ? 'Import' : 'Export';
  useLayoutEffect(() => {
    alive.current = true; const modal = dialog.current!; modal.showModal(); picker.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false; generation.current++; client.current?.close(); client.current = null;
      modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  useEffect(() => {
    if (!info || !open) return;
    let valid = true; const database = client.current!, current = generation.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      database.search(query).then(results => {
        if (valid && alive.current && current === generation.current) { setPlayers(results); setActive(0); }
      }).catch(error => {
        if (valid && alive.current && current === generation.current) setError(error instanceof Error ? error.message : 'Could not search players.');
      }).finally(() => { if (valid && alive.current && current === generation.current) setSearching(false); });
    }, 150);
    return () => { valid = false; window.clearTimeout(timer); };
  }, [info, query, open]);

  useEffect(() => { if (open) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }); }, [open, active, players]);

  const resetDatabase = () => {
    generation.current++; client.current?.close(); client.current = null;
    setInfo(null); setPlayer(null); setPlayers([]); setQuery(''); setOpen(false); setSearching(false); setLoading(false); setUnlockBanks(false);
  };
  const loadDatabase = async (file: File) => {
    resetDatabase(); setFile(file); setError(''); setLoading(true);
    const current = generation.current;
    try {
      const { InventoryDatabaseClient } = await import('../data/inventoryDatabaseClient');
      if (!alive.current || current !== generation.current) return;
      const database = new InventoryDatabaseClient(); client.current = database;
      const result = await database.open(file, build, items.map(({ id, buyPrice }) => ({ id, buyPrice })));
      if (alive.current && current === generation.current) setInfo(result);
    } catch (error) {
      if (alive.current && current === generation.current) {
        client.current?.close(); client.current = null;
        setError(error instanceof Error ? error.message : 'Could not open this database.');
      }
    } finally { if (alive.current && current === generation.current) setLoading(false); }
  };
  const choosePlayer = (player: DatabasePlayer) => { setPlayer(player); setQuery(player.name); setOpen(false); setError(''); };
  const lockedBanks = player?.lockedBanks.filter(bank => plan.slots[bank]?.some(Boolean)) ?? [];
  const ready = format === 'database' ? Boolean(info && player && !loading) : mode === 'export' || Boolean(file);
  const run = async () => {
    if (busy || !ready) return;
    const current = generation.current;
    setBusy(true); setError('');
    try {
      if (format === 'csv') {
        if (mode === 'import') await onImport(file!); else onExport();
      } else if (mode === 'import') {
        const next = await client.current!.importPlayer(player!.id);
        if (!alive.current || current !== generation.current) return;
        onDatabaseImport(next);
      } else {
        const bytes = await client.current!.exportPlayer(player!.id, plan, unlockBanks);
        if (!alive.current || current !== generation.current) return;
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.sqlite3' }));
        const link = document.createElement('a'); link.href = url; link.download = 'database.db';
        document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (alive.current && current === generation.current) onCancel();
    } catch (error) { if (alive.current) setError(error instanceof Error ? error.message : `Could not ${mode} ${format === 'csv' ? 'CSV' : 'database'}.`); }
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
        <label>Format<select className="styled-select" ref={picker} value={format} onChange={(event) => {
          resetDatabase(); setFile(null); setError(''); setFormat(event.target.value as typeof format);
        }}><option value="csv">CSV</option><option value="database">Local Server Database</option></select></label>
        {format === 'csv' ? mode === 'import' && <label>CSV file<input key="csv" type="file" accept=".csv,text/csv" aria-label="Import inventory CSV"
          onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError(''); }} /></label>
          : <>
            {mode === 'import' && <small className="planner-database-note">Make sure your server is stopped.</small>}
            {mode === 'export' && <ol className="planner-database-note planner-database-instructions">
              <li>Make sure your server is stopped.</li>
              <li>Back up your database.db.</li>
              <li>Select your database.db and the player you're exporting to.</li>
              <li>Export, and replace your database.db with the file you downloaded.</li>
            </ol>}
            <label>Database file<input key="database" type="file" accept=".db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3" aria-label="Server database file"
              onChange={(event) => { const file = event.target.files?.[0]; if (file) void loadDatabase(file); }} /></label>
            {loading && <p role="status">Opening database…</p>}
            {info && <small className="planner-database-note">{info.protocolLabel} / {info.playerCount} players{!info.exactBuildKnown ? ' / Exact beta build is not stored.' : ''}</small>}
            <div className="planner-database-player">
              <label htmlFor={`${title}-player`}>Player</label>
              <div className="combination-picker">
                <input id={`${title}-player`} role="combobox" aria-label="Player" aria-autocomplete="list" aria-expanded={open}
                  aria-controls={`${title}-players`} aria-activedescendant={open && players[active] ? `${title}-player-${players[active].id}` : undefined}
                  autoComplete="off" placeholder="Search player names or IDs" disabled={!info || loading} value={query}
                  onFocus={() => { setPlayers([]); setSearching(true); setOpen(true); setQuery(''); setActive(0); }} onClick={() => setOpen(true)}
                  onChange={(event) => { setPlayers([]); setSearching(true); setQuery(event.target.value); setPlayer(null); setOpen(true); setActive(0); setError(''); }}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                      event.preventDefault(); setOpen(true); setActive(value => Math.max(0, Math.min(players.length - 1, value + (event.key === 'ArrowDown' ? 1 : -1))));
                    } else if (event.key === 'Enter' && open) { event.preventDefault(); if (!searching && players[active]) choosePlayer(players[active]); }
                    else if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false); setQuery(player?.name ?? ''); }
                  }} />
                {open && <div className="combination-options" id={`${title}-players`} role="listbox" aria-label="Matching players" ref={list}>
                  {searching ? <p role="status">Searching players…</p> : players.map((match, index) => <button type="button" role="option" tabIndex={-1}
                    id={`${title}-player-${match.id}`} key={match.id} data-active={active === index} aria-selected={player?.id === match.id}
                    onMouseDown={(event) => event.preventDefault()} onClick={() => choosePlayer(match)}>
                    <span><strong>{match.name}</strong><small>ID {match.id} / Lv {match.level}</small></span>
                  </button>)}
                  {!searching && !players.length && <p role="status">No matching players.</p>}
                </div>}
              </div>
            </div>
            {player && <small className="planner-database-note">{player.name} / ID {player.id} / Lv {player.level}</small>}
            {mode === 'export' && lockedBanks.length > 0 && <label className="planner-sort-spaces"><input type="checkbox" checked={unlockBanks}
              onChange={(event) => setUnlockBanks(event.target.checked)} />Unlock populated colored banks ({lockedBanks.map(bank => bank[0].toUpperCase() + bank.slice(1)).join(', ')})</label>}
          </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {format === 'database' && file && error && !info && !loading && <button type="button" onClick={() => void loadDatabase(file)}>Retry database</button>}
      <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy || !ready}>{busy ? `${mode === 'import' ? 'Importing' : 'Exporting'}…` : name}</button></div>
    </form>
  </dialog>, document.body);
}
