import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { InventoryDatabaseClient } from '../data/inventoryDatabaseClient';
import type { DatabaseCharacterMatch, DatabaseItem, DatabasePlayer, InventoryDatabaseInfo } from '../data/inventoryDatabase';
import type { PlannerCharacter } from '../data/inventoryPlanner';
import { ignKey, type ImportedPlannerCharacter } from '../data/inventoryCharacters';

interface Props {
  mode: 'import' | 'export';
  opener: HTMLElement;
  build: string;
  items: DatabaseItem[];
  characters: PlannerCharacter[];
  onImport: (file: File) => Promise<void>;
  onDatabaseImport: (characters: ImportedPlannerCharacter[]) => void;
  onExport: () => void;
  onCancel: () => void;
}

export default function InventoryTransferDialog({ mode, opener, build, items, characters, onImport, onDatabaseImport, onExport, onCancel }: Props) {
  const title = useId(), dialog = useRef<HTMLDialogElement>(null), picker = useRef<HTMLSelectElement>(null), alive = useRef(true);
  const [file, setFile] = useState<File | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [format, setFormat] = useState<'csv' | 'database'>('csv');
  const [loading, setLoading] = useState(false), [info, setInfo] = useState<InventoryDatabaseInfo | null>(null);
  const [query, setQuery] = useState(''), [players, setPlayers] = useState<DatabasePlayer[]>([]), [selectedPlayers, setSelectedPlayers] = useState<DatabasePlayer[]>([]);
  const [matches, setMatches] = useState<DatabaseCharacterMatch[]>([]), [selectedExports, setSelectedExports] = useState<Set<string>>(new Set());
  const [searching, setSearching] = useState(false), [unlockBanks, setUnlockBanks] = useState(false);
  const client = useRef<InventoryDatabaseClient | null>(null), generation = useRef(0);
  const name = mode === 'import' ? 'Import' : 'Export';
  useLayoutEffect(() => {
    alive.current = true; const modal = dialog.current!; modal.showModal(); picker.current?.focus({ preventScroll: true });
    return () => {
      alive.current = false; generation.current++; client.current?.close(); client.current = null;
      modal.close(); if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);

  useEffect(() => {
    if (!info || mode !== 'import') return;
    let valid = true; const database = client.current!, current = generation.current;
    setSearching(true);
    const timer = window.setTimeout(() => {
      database.search(query).then(results => {
        if (valid && alive.current && current === generation.current) setPlayers(results);
      }).catch(error => {
        if (valid && alive.current && current === generation.current) setError(error instanceof Error ? error.message : 'Could not search players.');
      }).finally(() => { if (valid && alive.current && current === generation.current) setSearching(false); });
    }, 150);
    return () => { valid = false; window.clearTimeout(timer); };
  }, [info, query, mode]);

  const resetDatabase = () => {
    generation.current++; client.current?.close(); client.current = null;
    setInfo(null); setSelectedPlayers([]); setPlayers([]); setMatches([]); setSelectedExports(new Set());
    setQuery(''); setSearching(false); setLoading(false); setUnlockBanks(false);
  };
  const loadDatabase = async (file: File) => {
    resetDatabase(); setFile(file); setError(''); setLoading(true);
    const current = generation.current;
    try {
      const { InventoryDatabaseClient } = await import('../data/inventoryDatabaseClient');
      if (!alive.current || current !== generation.current) return;
      const database = new InventoryDatabaseClient(); client.current = database;
      const result = await database.open(file, build, items.map(({ id, buyPrice }) => ({ id, buyPrice })));
      const matched = mode === 'export' ? await database.matchPlayers(characters.map(character => character.name)) : [];
      if (alive.current && current === generation.current) {
        setInfo(result); setMatches(matched);
        setSelectedExports(new Set(characters.filter(character => matched.find(match => ignKey(match.name) === ignKey(character.name))?.players.length === 1).map(character => character.id)));
      }
    } catch (error) {
      if (alive.current && current === generation.current) {
        client.current?.close(); client.current = null;
        setError(error instanceof Error ? error.message : 'Could not open this database.');
      }
    } finally { if (alive.current && current === generation.current) setLoading(false); }
  };
  const togglePlayer = (player: DatabasePlayer) => {
    setSelectedPlayers(previous => previous.some(entry => entry.id === player.id) ? previous.filter(entry => entry.id !== player.id) : [...previous, player]); setError('');
  };
  const choices = characters.map(character => ({ character, players: matches.find(match => ignKey(match.name) === ignKey(character.name))?.players ?? [] }));
  const selected = choices.filter(choice => selectedExports.has(choice.character.id) && choice.players.length === 1);
  const lockedBanks = selected.flatMap(({ character, players }) => players[0].lockedBanks.filter(bank => character.slots[bank]?.some(Boolean)).map(bank => `${character.name}: ${bank}`));
  const count = mode === 'import' ? selectedPlayers.length : selected.length;
  const ready = format === 'database' ? Boolean(info && count > 0 && !loading) : mode === 'export' || Boolean(file);
  const run = async () => {
    if (busy || !ready) return;
    const current = generation.current;
    setBusy(true); setError('');
    try {
      if (format === 'csv') {
        if (mode === 'import') await onImport(file!); else onExport();
      } else if (mode === 'import') {
        const next = await client.current!.importPlayers(selectedPlayers.map(player => player.id));
        if (!alive.current || current !== generation.current) return;
        onDatabaseImport(next);
      } else {
        const bytes = await client.current!.exportPlayers(selected.map(({ character, players }) => ({ player: players[0].id, name: character.name, plan: { ...character, staging: [] } })), unlockBanks);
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
    onCancel={event => { event.preventDefault(); onCancel(); }} onKeyDown={event => {
      event.stopPropagation();
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), input:not(:disabled)');
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
    <form onSubmit={event => { event.preventDefault(); void run(); }}>
      <h2 id={title}>{name} inventory</h2>
      <fieldset disabled={busy}>
        <label>Format<select className="styled-select" ref={picker} value={format} onChange={event => {
          resetDatabase(); setFile(null); setError(''); setFormat(event.target.value as typeof format);
        }}><option value="csv">CSV</option><option value="database">Local Server Database</option></select></label>
        {format === 'csv' ? mode === 'import' && <label>CSV file<input key="csv" type="file" accept=".csv,text/csv" aria-label="Import inventory CSV"
          onChange={event => { setFile(event.target.files?.[0] ?? null); setError(''); }} /></label>
          : <>
            {mode === 'import' && <small className="planner-database-note">Make sure your server is stopped.</small>}
            {mode === 'export' && <ol className="planner-database-note planner-database-instructions">
              <li>Make sure your server is stopped.</li><li>Back up your database.db.</li>
              <li>Select your database.db and the matching characters to export.</li>
              <li>Export, and replace your database.db with the file you downloaded.</li>
            </ol>}
            <label>Database file<input key="database" type="file" accept=".db,.sqlite,.sqlite3,application/vnd.sqlite3,application/x-sqlite3" aria-label="Server database file"
              onChange={event => { const file = event.target.files?.[0]; if (file) void loadDatabase(file); }} /></label>
            {loading && <p role="status">Opening database…</p>}
            {info && <small className="planner-database-note">{info.protocolLabel} / {info.playerCount} players{!info.exactBuildKnown ? ' / Exact beta build is not stored.' : ''}</small>}
            {info && mode === 'import' && <div className="planner-database-player">
              <label>Players<input type="search" aria-label="Search database players" autoComplete="off" placeholder="Search player names or IDs" value={query}
                onChange={event => { setPlayers([]); setQuery(event.target.value); setError(''); }} /></label>
              {selectedPlayers.length > 0 && <div className="planner-database-selected" aria-label="Selected players">
                {selectedPlayers.map(player => <button key={player.id} type="button" onClick={() => togglePlayer(player)} aria-label={`Deselect ${player.name} (ID ${player.id})`}>{player.name} ×</button>)}
              </div>}
              <div className="planner-database-choices" role="group" aria-label="Database players">
                {searching ? <p role="status">Searching players…</p> : players.map(player => <label key={player.id} className="planner-database-choice">
                  <input type="checkbox" checked={selectedPlayers.some(entry => entry.id === player.id)} onChange={() => togglePlayer(player)} />
                  <span><strong>{player.name}</strong><small>ID {player.id} / Lv {player.level}</small></span>
                </label>)}
                {!searching && !players.length && <p role="status">No matching players.</p>}
              </div>
            </div>}
            {info && mode === 'export' && <div className="planner-database-choices" role="group" aria-label="Characters matched by IGN">
              {choices.map(({ character, players }) => <label key={character.id} className="planner-database-choice">
                <input type="checkbox" disabled={players.length !== 1} checked={players.length === 1 && selectedExports.has(character.id)} onChange={event => {
                  const checked = event.target.checked;
                  setSelectedExports(previous => { const next = new Set(previous); if (checked) next.add(character.id); else next.delete(character.id); return next; });
                }} />
                <span><strong>{character.name}</strong><small>{players.length === 1 ? `ID ${players[0].id} / Lv ${players[0].level}` : players.length ? 'Multiple database players match — excluded' : 'Not found in database — excluded'}</small></span>
              </label>)}
            </div>}
            {mode === 'export' && lockedBanks.length > 0 && <label className="planner-sort-spaces"><input type="checkbox" checked={unlockBanks}
              onChange={event => setUnlockBanks(event.target.checked)} />Unlock populated colored banks ({lockedBanks.join(', ')})</label>}
          </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {format === 'database' && file && error && !info && !loading && <button type="button" onClick={() => void loadDatabase(file)}>Retry database</button>}
      <div className="planner-sort-actions"><button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" disabled={busy || !ready}>{busy ? `${mode === 'import' ? 'Importing' : 'Exporting'}…` : format === 'database' ? `${name} ${count} ${count === 1 ? 'character' : 'characters'}` : name}</button></div>
    </form>
  </dialog>, document.body);
}
