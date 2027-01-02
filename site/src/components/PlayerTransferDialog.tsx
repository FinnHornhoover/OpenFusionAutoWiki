import { useEffect, useRef, useState } from 'react';
import DatabaseFilePicker from './DatabaseFilePicker';
import PlayerAccountExport from './PlayerAccountExport';
import { PlannerDialog } from './PlannerUi';
import { chooseDatabaseExport, rememberDatabaseLocation, saveDatabaseExport, type DatabaseFileHandle } from '../data/databaseLocation';
import { databaseProtocolForBuild } from '../data/inventoryDatabase';
import { ignKey } from '../data/inventoryCharacters';
import { playerName, supportsBoosters, type EditorSnapshot } from '../data/playerEditor';
import { PlayerDatabaseClient } from '../data/playerDatabaseClient';
import { loadPlayerEditorData, type PlayerEditorData } from '../data/playerEditorCatalog';
import { importPlayerJson, playerJson } from '../data/playerJson';
import { databasePlayerDocument, prepareNewPlayerExport, preparePlayerExport, workspacePlayer, type PortablePlayer } from '../data/playerWorkspace';
import { convertPlayer } from '../data/playerTransfer';
import { decodePlayerNanos } from '../data/playerNanoIds';
import { useManifest } from '../data/useManifest';
import { accountLayoutChanges, accountLayoutProblems, initialAccountLayout, withNewAccountCharacters, type PlayerAccountLayout } from '../data/playerAccountExport';

interface Props {
  mode: 'import' | 'export'; build: string; opener: HTMLElement; data: PlayerEditorData;
  characters: { id: string; name: string; player: PortablePlayer }[];
  onImport: (characters: { name?: string; player: PortablePlayer }[], notice: string) => void;
  onCancel: () => void;
}
export default function PlayerTransferDialog({ mode, build, opener, data, characters, onImport, onCancel }: Props) {
  const { manifest } = useManifest();
  const [format, setFormat] = useState<'json' | 'database'>('json'), [file, setFile] = useState<File | null>(null);
  const [snapshot, setSnapshot] = useState<EditorSnapshot | null>(null), [sourceBuild, setSourceBuild] = useState(build);
  const [accountLayout, setAccountLayout] = useState<PlayerAccountLayout | null>(null);
  const [selected, setSelected] = useState<string[]>([]), [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const client = useRef<PlayerDatabaseClient | null>(null), handle = useRef<DatabaseFileHandle | undefined>();
  const creationIds = useRef(new Map<string, number>());
  const alive = useRef(true), generation = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; generation.current++; client.current?.close(); }; }, []);
  const reset = () => { generation.current++; client.current?.close(); client.current = null; handle.current = undefined; setSnapshot(null); setAccountLayout(null); setSelected([]); setError(''); setFile(null); setQuery(''); };
  const matches = characters.map(c => {
    const players = snapshot?.players.filter(p => ignKey(playerName(p)) === ignKey(c.name)) ?? [];
    if (!creationIds.current.has(c.id)) creationIds.current.set(c.id, -creationIds.current.size - 1);
    return { character: c, players, newPlayer: players.length ? undefined : workspacePlayer(c.player, creationIds.current.get(c.id)!, []) };
  });
  const exports = matches.filter(m => m.players.length <= 1 && selected.includes(m.character.id));
  const newPlayers = exports.flatMap(match => match.newPlayer ? [match.newPlayer] : []);
  const newIds = newPlayers.map(player => player.id).join(',');
  // The shared roster can change in another tab while this dialog is open.
  useEffect(() => { setAccountLayout(layout => layout && withNewAccountCharacters(layout, newIds ? newIds.split(',').map(Number) : [])); }, [newIds]);
  const selectExports = (ids: string[]) => {
    setSelected(ids);
    setAccountLayout(layout => layout && withNewAccountCharacters(layout, matches.filter(match => ids.includes(match.character.id) && match.newPlayer).map(match => match.newPlayer!.id)));
  };
  const loadDatabase = async (file: File, picked?: DatabaseFileHandle) => {
    reset(); setLoading(true);
    const current = generation.current, database = new PlayerDatabaseClient(); client.current = database;
    try {
      const opened = await database.open(file);
      if (!alive.current || generation.current !== current) return false;
      if (mode === 'export' && opened.protocol !== databaseProtocolForBuild(build)) throw new Error('Database build does not match this editor. Switch to the correct build before exporting.');
      const source = opened.protocol === databaseProtocolForBuild(build) ? build : manifest?.find(b => { try { return databaseProtocolForBuild(b.slug) === opened.protocol; } catch { return false; } })?.slug;
      if (!source) throw new Error('No supported source build matches this database.');
      const result = mode === 'export' ? { ...opened, players: opened.players.map(player => decodePlayerNanos(player, data.catalog)) } : opened;
      handle.current = picked; setSnapshot(result); setSourceBuild(source); setAccountLayout(initialAccountLayout(result));
      setSelected(mode === 'export' ? characters.filter(c => result.players.filter(p => ignKey(playerName(p)) === ignKey(c.name)).length === 1).map(c => c.id) : []);
      if (picked && source === build) await rememberDatabaseLocation(build, picked);
      return true;
    } catch (e) { if (alive.current && generation.current === current) { database.close(); client.current = null; setError(e instanceof Error ? e.message : 'Could not open database.'); } return false; }
    finally { if (alive.current && generation.current === current) setLoading(false); }
  };
  const prepared = exports.flatMap(m => {
    if (m.players.length === 1) return [{ name: m.character.name, ...preparePlayerExport(m.character.player, m.players[0], data) }];
    const home = m.newPlayer && accountLayout?.homes[m.newPlayer.id];
    return home && m.newPlayer ? [{ name: m.character.name, ...prepareNewPlayerExport(m.character.player, m.newPlayer.id, home.account, home.slot, data, build) }] : [];
  });
  const warnings = prepared.flatMap(p => p.warnings.map(w => `${p.name}: ${w}`));
  const layoutChanges = snapshot && accountLayout ? accountLayoutChanges(snapshot, accountLayout) : { accounts: [], placements: [], deletedAccounts: [] };
  const layoutProblems = mode === 'export' && snapshot && accountLayout ? accountLayoutProblems({ ...snapshot, players: [...snapshot.players, ...newPlayers] }, accountLayout) : [];
  const accountChanges = layoutChanges.accounts.length > 0 || Boolean(layoutChanges.placements?.length) || Boolean(layoutChanges.deletedAccounts?.length);
  const deletedAccounts = format === 'database' && mode === 'export' && accountLayout ? accountLayout.accounts.filter(account => accountLayout.deletedAccounts.includes(account.id)) : [];
  const count = mode === 'export' ? exports.length : selected.length;
  const ready = !busy && !loading && (format === 'json' ? mode === 'export' || Boolean(file) : Boolean(snapshot && (count || mode === 'export' && accountChanges) && !layoutProblems.length));
  const toggle = (id: string) => setSelected(previous => previous.includes(id) ? previous.filter(v => v !== id) : [...previous, id]);
  const run = async () => {
    if (!ready) return;
    setBusy(true); setError('');
    try {
      if (format === 'json') {
        if (mode === 'import') {
          if (file!.size > 5 * 1024 * 1024) throw new Error('JSON must be smaller than 5 MB.');
          const imported = importPlayerJson(await file!.text(), build, data);
          if (alive.current) onImport(imported, `Imported ${imported.length} ${imported.length === 1 ? 'character' : 'characters'} from JSON.`);
        } else {
          const url = URL.createObjectURL(new Blob([playerJson(build, characters, data)], { type: 'application/json;charset=utf-8' }));
          const link = document.createElement('a'); link.href = url; link.download = `${build}-players.json`; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      } else if (mode === 'import') {
        const foreign = sourceBuild !== build;
        const sourceData = foreign ? await loadPlayerEditorData(sourceBuild) : data;
        const notices: string[] = [];
        const chosen = snapshot!.players.filter(p => selected.includes(String(p.id)));
        if (new Set(chosen.map(p => ignKey(playerName(p)))).size !== chosen.length) throw new Error('Selected database characters have duplicate IGNs. Import them separately with distinct names.');
        const imported = chosen.map(raw => {
          const p = decodePlayerNanos(raw, sourceData.catalog);
          let document = databasePlayerDocument(p, snapshot!);
          if (foreign) {
            const converted = convertPlayer(p, sourceData, data, build, 0, 0, 0);
            document = databasePlayerDocument(converted.player, snapshot!);
            document.boosters = supportsBoosters(build) ? structuredClone(p.boosters) : [];
            if (!supportsBoosters(build) && p.boosters.length) converted.warnings.push('Unsupported active boosters skipped.');
            notices.push(`${playerName(p)}:`, ...converted.warnings);
          }
          return { name: playerName(p), player: document };
        });
        if (alive.current) onImport(imported, [`Imported ${imported.length} ${imported.length === 1 ? 'character' : 'characters'}.`, ...notices].join('\n'));
      } else {
        // The picker must start in the click's user activation, before the worker is awaited.
        const destination = await chooseDatabaseExport(build, handle.current);
        if (!destination || !alive.current) return;
        const bytes = await client.current!.export({ players: prepared.map(p => p.player), ...layoutChanges, inventories: [], catalog: data.catalog }, build, []);
        if (!alive.current) return;
        await saveDatabaseExport(build, destination, bytes);
      }
      if (alive.current) onCancel();
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Could not transfer characters.'); }
    finally { if (alive.current) setBusy(false); }
  };
  return <PlannerDialog title={`${mode === 'import' ? 'Import' : 'Export'} characters`} opener={opener} busy={busy || loading} onClose={onCancel} className={`planner-transfer-dialog player-editor-dialog${format === 'database' && mode === 'export' && snapshot ? ' player-editor-account-dialog' : ''}`}>
    <form onSubmit={event => { event.preventDefault(); void run(); }}>
      <fieldset disabled={busy || loading} className="planner-transfer-fields">
        <label>Format<select className="styled-select" value={format} onChange={event => { reset(); setFormat(event.target.value as typeof format); }}><option value="json">JSON</option><option value="database">Local Server Database</option></select></label>
        {format === 'json' ? mode === 'import' && <label>JSON file<input type="file" accept=".json,application/json" aria-label="Import player JSON" onChange={event => { setFile(event.target.files?.[0] ?? null); setError(''); }} /></label> : <>
          {mode === 'import' ? <small className="planner-database-note">Make sure your server is stopped.</small> : <ol className="planner-database-note planner-database-instructions"><li>Make sure your server is stopped.</li><li>Back up your database.db.</li><li>Select your database.db, then choose characters to update or create and their account slots.</li><li>Export and save over your database.db, or replace it with the downloaded file.</li></ol>}
          <DatabaseFilePicker build={build} label="Database file" disabled={busy || loading} remember={false} autoLoad={!snapshot} onSelect={loadDatabase} />
          {loading && <p role="status">Opening database…</p>}
          {snapshot && mode === 'import' && <>
            <label>Source build<select className="styled-select" value={sourceBuild} onChange={event => { setSourceBuild(event.target.value); if (handle.current) void rememberDatabaseLocation(event.target.value, handle.current); }}>{manifest?.filter(b => { try { return databaseProtocolForBuild(b.slug) === snapshot.protocol; } catch { return false; } }).map(b => <option key={b.slug} value={b.slug}>{b.displayName}</option>)}</select></label>
            <small className="planner-database-note">Exact beta content build is not stored in the database.{sourceBuild !== build && ' Build differs: a best-effort copy will skip unsupported data and report it.'}</small>
            <label>Players<input type="search" aria-label="Search database players" placeholder="Search player names or IDs" value={query} onChange={event => setQuery(event.target.value)} /></label>
            <div className="planner-database-choices" role="group" aria-label="Database players">{snapshot.players.filter(p => `${playerName(p)} ${p.id}`.toLowerCase().includes(query.toLowerCase())).map(p => <label key={p.id} className="planner-database-choice"><input type="checkbox" checked={selected.includes(String(p.id))} onChange={() => toggle(String(p.id))} /><span><strong>{playerName(p)}</strong><small>ID {p.id} / Lv {p.profile.Level} / {characters.some(c => ignKey(c.name) === ignKey(playerName(p))) ? 'Replace matching character' : 'New character'}</small></span></label>)}</div>
          </>}
          {snapshot && accountLayout && mode === 'export' && <PlayerAccountExport snapshot={snapshot} layout={accountLayout} onChange={setAccountLayout} matches={matches} selected={selected} onSelectedChange={selectExports} />}
          {layoutProblems.length > 0 && <ul className="player-account-problems" role="alert">{layoutProblems.map(problem => <li key={problem}>{problem}</li>)}</ul>}
          {warnings.length > 0 && <details><summary>Export adjustments ({warnings.length})</summary><ul>{warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul></details>}
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="planner-sort-actions">
        {deletedAccounts.length > 0 && <p className="planner-status player-account-deletion-warning" role="status">Will delete {deletedAccounts.length === 1 ? 'account' : 'accounts'}: {deletedAccounts.map(account => `${account.label} (ID ${account.id})`).join(', ')}.</p>}
        <button type="button" disabled={busy || loading} onClick={onCancel}>Cancel</button><button type="submit" disabled={!ready}>{busy ? 'Working…' : format === 'database' && mode === 'export' && !count && accountChanges ? 'Export account changes' : `${mode === 'import' ? 'Import' : 'Export'}${format === 'database' ? ` ${count} ${count === 1 ? 'character' : 'characters'}` : ''}`}</button>
      </div>
    </form>
  </PlannerDialog>;
}
