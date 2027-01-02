import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import InventoryCharacters from '../components/InventoryCharacters';
import PlayerPreview from '../components/PlayerPreview';
import { applyPlayerProfileRules, TAROS_CAP } from '../data/playerProfileRules';
import PlayerTransferDialog from '../components/PlayerTransferDialog';
import { PlannerButton, PlannerDialog, PlannerHistoryControls, PlannerScroll, PlannerTransferControls } from '../components/PlannerUi';
import { EditorAppearance, EditorBoosters, EditorMissions, EditorNanos, EditorPosition, EditorProfile, EditorRecords, EditorUnlocks } from '../components/PlayerEditorControls';
import { addRosterCharacter, deleteRosterCharacter, mergeRosterNames, readCharacterRoster, renameRosterCharacter, useCharacterRoster, writeCharacterRoster } from '../data/characterRoster';
import { ignKey } from '../data/inventoryCharacters';
import { applyNanoProgression, completeNanoMissionPrerequisites, type EditorPlayer } from '../data/playerEditor';
import { trackMissionChanges } from '../data/playerMissionEdits';
import { loadPlayerEditorData, type PlayerEditorData } from '../data/playerEditorCatalog';
import { playerStorageKey, portablePlayer, readPlayerWorkspace, reconcilePlayerWorkspace, setPortableName, workspacePlayer, type PlayerWorkspace, type PortablePlayer } from '../data/playerWorkspace';
import { copySharedCharacter } from '../data/characterCopy';
import type { PlayerStatsRow } from '../data/types';
import { useBuildEntry } from '../data/useBuildEntry';
import { useIndex } from '../data/useIndex';
import { TITLE_SEPARATOR, useDocumentTitle } from '../data/useDocumentTitle';
import './PlayerEditor.css';
interface Edit { id: string; before: PortablePlayer; after: PortablePlayer }
function Editor({ build }: { build: string }) {
  const entry = useBuildEntry(build), roster = useCharacterRoster(build), stats = useIndex<PlayerStatsRow>(build, 'player-stats');
  const storageKey = playerStorageKey(build);
  const [workspace, setWorkspace] = useState<PlayerWorkspace>(() => {
    try {
      const saved = readPlayerWorkspace(build);
      if (saved) return saved;
    } catch { /* Start with usable defaults if storage is unavailable or invalid. */ }
    return { selected: '', players: {} };
  });
  const [data, setData] = useState<PlayerEditorData | null>(null), [error, setError] = useState(''), [storageError, setStorageError] = useState(false), [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<{ message: string; opener?: HTMLElement } | null>(null);
  const [past, setPast] = useState<Edit[]>([]), [future, setFuture] = useState<Edit[]>([]);
  const [transfer, setTransfer] = useState<{ mode: 'import' | 'export'; opener: HTMLElement } | null>(null);
  const sidebar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = sidebar.current!;
    let frame: number | null = null;
    const update = () => {
      const stickyTop = parseFloat(getComputedStyle(node).top);
      if (!Number.isFinite(stickyTop)) { node.style.removeProperty('--player-editor-available-height'); return; }
      const top = Math.max(stickyTop, node.getBoundingClientRect().top);
      node.style.setProperty('--player-editor-available-height', `${Math.max(0, window.innerHeight - top - 12)}px`);
    };
    const scroll = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => { frame = null; update(); });
    };
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', scroll, { passive: true });
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', scroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);
  const label = entry?.displayName ?? build;
  useDocumentTitle(`Player Editor${TITLE_SEPARATOR}${label}`);
  useEffect(() => {
    let current = true; setData(null);
    loadPlayerEditorData(build).then(result => { if (current) { setData(result); setError(''); } }).catch(e => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [build, attempt]);
  useEffect(() => {
    if (!data) return;
    setWorkspace(previous => {
      let saved: PlayerWorkspace | undefined;
      try { saved = readPlayerWorkspace(build); } catch { /* Use the current workspace when storage cannot be read. */ }
      const added = Object.fromEntries(roster.characters.flatMap(character => !previous.players[character.id] && saved?.players[character.id] ? [[character.id, saved.players[character.id]]] : []));
      const next = reconcilePlayerWorkspace({ ...previous, players: { ...previous.players, ...added } }, roster, data, build);
      for (const c of roster.characters) {
        const player = next.players[c.id];
        const profile = applyPlayerProfileRules(workspacePlayer(player, 0, []), stats.rows ?? []).profile;
        const { AccountID: _account, Slot: _slot, ...fields } = profile;
        next.players[c.id] = { ...player, profile: fields };
      }
      return next;
    });
    setPast(previous => previous.filter(command => roster.characters.some(c => c.id === command.id)));
    setFuture(previous => previous.filter(command => roster.characters.some(c => c.id === command.id)));
  }, [data, roster, build, stats.rows]);
  useEffect(() => {
    if (!data) return;
    try { localStorage.setItem(storageKey, JSON.stringify(workspace)); setStorageError(false); } catch { setStorageError(true); }
  }, [workspace, storageKey, data]);
  const names = useMemo(() => [...new Map([...roster.characters.map(c => c.name), ...Object.values(workspace.players).flatMap(p => [...p.friends, ...p.blocks])].map(name => [ignKey(name), name])).values()], [roster, workspace.players]);
  const activeName = roster.characters.find(c => c.id === workspace.selected);
  const document = workspace.players[workspace.selected];
  const active = document && activeName ? workspacePlayer(setPortableName(document, activeName.name), names.findIndex(n => ignKey(n) === ignKey(activeName.name)) + 1, names) : null;
  const change = (input: EditorPlayer) => {
    if (!active || !data || !activeName) return;
    let next: EditorPlayer;
    try { next = applyPlayerProfileRules(applyNanoProgression(active, input, data.catalog), stats.rows ?? []); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not update Nano progression.'); return; }
    const startedIds = next.tasks.filter(task => !active.tasks.some(old => old.key === task.key && old.task === task.task))
      .flatMap(task => data.catalog.missions.filter(mission => mission.tasks.includes(task.task)).map(mission => mission.id));
    next = completeNanoMissionPrerequisites(next, startedIds, data.catalog);
    next = trackMissionChanges(active, next, data.catalog);
    const after = portablePlayer(next, new Map(names.map((name, index) => [index + 1, name])));
    if (JSON.stringify(document) === JSON.stringify(after)) return;
    setPast(previous => [...previous.slice(-99), { id: activeName.id, before: document, after }]); setFuture([]);
    setWorkspace(previous => ({ ...previous, players: { ...previous.players, [activeName.id]: after } })); setError('');
  };
  const history = (redo: boolean) => {
    const values = redo ? future : past, command = values.at(-1);
    if (!command || !roster.characters.some(c => c.id === command.id)) return;
    const name = roster.characters.find(c => c.id === command.id)!.name;
    const restored = setPortableName(redo ? command.after : command.before, name);
    setWorkspace(previous => ({ ...previous, selected: command.id, players: { ...previous.players, [command.id]: { ...restored, profile: { ...restored.profile, PayZoneFlag: 1 } } } }));
    if (redo) { setFuture(h => h.slice(0, -1)); setPast(h => [...h, command]); } else { setPast(h => h.slice(0, -1)); setFuture(h => [...h, command]); }
  };
  // Removed characters never become an undo/redo command.
  const liveIds = new Set(roster.characters.map(c => c.id));
  const canUndo = Boolean(past.at(-1) && liveIds.has(past.at(-1)!.id)), canRedo = Boolean(future.at(-1) && liveIds.has(future.at(-1)!.id));
  const imported = (entries: { name?: string; player: PortablePlayer }[], summary: string) => {
    if (!data) return;
    let nextRoster = readCharacterRoster(build), next = { ...workspace, players: { ...workspace.players } }, first = '';
    for (const entry of entries) {
      if (entry.name) nextRoster = mergeRosterNames(nextRoster, [entry.name]); else nextRoster = addRosterCharacter(nextRoster);
      const character = entry.name ? nextRoster.characters.find(c => ignKey(c.name) === ignKey(entry.name!))! : nextRoster.characters.at(-1)!;
      const named = setPortableName(entry.player, character.name);
      const normalized = applyPlayerProfileRules(workspacePlayer(named, 1, [...named.friends, ...named.blocks]), stats.rows ?? []);
      next.players[character.id] = { ...named, profile: { ...named.profile, FusionMatter: normalized.profile.FusionMatter, Taros: normalized.profile.Taros, Mentor: normalized.profile.Mentor, PayZoneFlag: 1 } }; first ||= character.id;
    }
    next.selected = first || next.selected;
    writeCharacterRoster(build, nextRoster); setWorkspace(reconcilePlayerWorkspace(next, nextRoster, data, build)); setPast([]); setFuture([]); setNotice({ message: summary, opener: transfer?.opener }); setError('');
  };
  return <section className="player-editor planner-ui"><p className="breadcrumb muted"><Link to={`/${build}`}>{label}</Link></p><h1>Player Editor</h1>
    <div className="player-editor-layout">
    <aside className="player-editor-sidebar" ref={sidebar}>
    <header className="planner-control-panel player-editor-toolbar">
      <div className="planner-header-controls"><div className="planner-actions" role="group" aria-label="Player editor actions"><PlannerHistoryControls canUndo={canUndo} canRedo={canRedo} onUndo={() => history(false)} onRedo={() => history(true)} /><PlannerTransferControls importDisabled={!data} exportDisabled={!data || !active} onImport={event => setTransfer({ mode: 'import', opener: event.currentTarget })} onExport={event => setTransfer({ mode: 'export', opener: event.currentTarget })} /></div></div>
      <InventoryCharacters controls="player-editor-sections" characters={roster.characters} active={activeName?.id ?? roster.characters[0].id} deleteDescription={`Delete player settings for ${activeName?.name ?? roster.characters[0].name}?`} onSelect={id => setWorkspace(previous => ({ ...previous, selected: id }))}
        onAdd={source => {
          if (source) {
            const next = copySharedCharacter(build, source, { player: workspace });
            setWorkspace(next.player!);
          } else {
            const next = addRosterCharacter(readCharacterRoster(build)); writeCharacterRoster(build, next);
            setWorkspace(previous => ({ ...previous, selected: next.characters.at(-1)!.id }));
          }
        }}
        onRename={(id, name) => writeCharacterRoster(build, renameRosterCharacter(readCharacterRoster(build), id, name))}
        onDelete={id => { const next = deleteRosterCharacter(readCharacterRoster(build), id); writeCharacterRoster(build, next); setWorkspace(previous => { const players = { ...previous.players }; delete players[id]; return { players, selected: previous.selected === id ? next.characters[0].id : previous.selected }; }); setPast(h => h.filter(v => v.id !== id)); setFuture(h => h.filter(v => v.id !== id)); }} />
    </header>
    {active && data && <PlayerPreview key={workspace.selected} build={build} name={activeName!.name} appearance={active.appearance} />}
    </aside>
    <div className="player-editor-main">
    {error && <p role="alert" className="player-editor-error">{error}</p>}{storageError && <p role="alert">Autosave unavailable.</p>}
    {!data && <p role="status">Loading player data… <PlannerButton type="button" onClick={() => setAttempt(n => n + 1)}>Retry</PlannerButton></p>}
    {active && data && <div className="player-editor-grid" id="player-editor-sections" key={workspace.selected}><EditorAppearance player={active} build={build} data={data} onChange={change} /><EditorProfile build={build} data={data} fmCap={stats.rows?.find(r => r.level === Number(active.profile.Level))?.fmLimit ?? TAROS_CAP} player={active} onChange={change} /><EditorPosition player={active} data={data} build={build} onChange={change} /><EditorBoosters player={active} build={build} onChange={change} /><EditorNanos player={active} data={data} build={build} onChange={change} /><EditorMissions player={active} data={data} onChange={change} /><EditorUnlocks player={active} data={data} build={build} onChange={change} /><EditorRecords player={active} data={data} build={build} onChange={change} /></div>}
    </div>
    </div>
    {transfer && data && <PlayerTransferDialog {...transfer} build={build} data={data} characters={roster.characters.filter(c => workspace.players[c.id]).map(c => ({ ...c, player: setPortableName(workspace.players[c.id], c.name) }))} onImport={imported} onCancel={() => setTransfer(null)} />}
    {notice && !transfer && <PlannerDialog title="Transfer summary" className="player-editor-dialog" opener={notice.opener} onClose={() => setNotice(null)}>
      <PlannerScroll label="Transfer summary" className="player-editor-transfer-summary"><p>{notice.message}</p></PlannerScroll>
      <div className="planner-sort-actions"><PlannerButton type="button" onClick={() => setNotice(null)}>Close</PlannerButton></div>
    </PlannerDialog>}
  </section>;
}
export default function PlayerEditor() { const { build } = useParams(); return build ? <Editor key={build} build={build} /> : null; }
