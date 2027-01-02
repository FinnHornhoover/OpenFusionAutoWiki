import { useState } from 'react';
import { PlannerButton, PlannerIconButton, PlannerScroll, PlannerTrashButton } from './PlannerUi';
import { playerName, type EditorPlayer, type EditorSnapshot } from '../data/playerEditor';
import { initialAccountLayout, moveAccountCharacter, setAccountDeletion, withNewAccountCharacters, type PlayerAccountLayout } from '../data/playerAccountExport';
import './PlayerAccountExport.css';

// CN_ACCOUNT_LEVEL values shared by OpenFusion and Retrobution.
const permissionLevels = [
  { value: 1, label: 'Master' },
  { value: 10, label: 'Power Developer' },
  { value: 20, label: 'QA' },
  { value: 30, label: 'Game Master' },
  { value: 40, label: 'Customer Support' },
  { value: 48, label: 'Free User' },
  { value: 49, label: 'Paid User' },
  { value: 50, label: 'Developer' },
  { value: 80, label: 'Closed Beta User' },
  { value: 85, label: 'Open Beta User' },
  { value: 99, label: 'User' },
];

export interface PlayerExportMatch {
  character: { id: string; name: string };
  players: EditorPlayer[];
  newPlayer?: EditorPlayer;
}

interface Props {
  snapshot: EditorSnapshot;
  layout: PlayerAccountLayout;
  onChange: (layout: PlayerAccountLayout) => void;
  matches: PlayerExportMatch[];
  selected: string[];
  onSelectedChange: (ids: string[]) => void;
}

export default function PlayerAccountExport({ snapshot, layout, onChange, matches, selected, onSelectedChange }: Props) {
  const [query, setQuery] = useState('');
  const matched = matches.filter(match => match.players.length === 1);
  const eligible = matches.filter(match => match.players.length <= 1);
  const creations = matches.filter(match => match.newPlayer);
  const newPlayers = creations.flatMap(match => selected.includes(match.character.id) ? [match.newPlayer!] : []);
  const players = [...snapshot.players, ...newPlayers];
  const matchByPlayer = new Map(matched.map(match => [match.players[0].id, match]));
  const byHome = new Map(players.flatMap(player => {
    const home = layout.homes[player.id];
    return home ? [[`${home.account}:${home.slot}`, player] as const] : [];
  }));
  const unassigned = players.filter(player => !layout.homes[player.id]);
  const excluded = matches.filter(match => match.players.length > 1);
  const search = query.trim().toLocaleLowerCase();
  const accounts = layout.accounts.filter(account => `${account.label} ${account.id} ${players.filter(player => layout.homes[player.id]?.account === account.id).map(player => `${playerName(player)} ${player.id}`).join(' ')}`.toLocaleLowerCase().includes(search));
  const allSelected = eligible.length > 0 && eligible.every(match => selected.includes(match.character.id));
  const row = (player: EditorPlayer) => {
    const home = layout.homes[player.id], name = playerName(player), match = matchByPlayer.get(player.id);
    return <div className="player-account-row" key={player.id} data-player-id={player.id}>
      <span className="player-account-slot-number">{home?.slot ?? '—'}</span>
      <div className="player-account-entry">
        <div className="player-account-person">
          <span className="player-account-name"><strong>{name}</strong><small>{player.id < 0 ? 'New character' : `ID ${player.id}`} / Lv {player.profile.Level}</small></span>
          {match ? <label className="player-account-update"><input type="checkbox" aria-label={`Apply edits to ${name}`} checked={selected.includes(match.character.id)} onChange={() => onSelectedChange(selected.includes(match.character.id) ? selected.filter(id => id !== match.character.id) : [...selected, match.character.id])} />Apply edits</label> : player.id >= 0 && <small>Database only</small>}
        </div>
        <div className="player-account-actions">
          <select className="styled-select" aria-label={`Account and slot for ${name}`} value={home ? `${home.account}:${home.slot}` : ''} onChange={event => {
            const [account, slot] = event.target.value.split(':').map(Number);
            onChange(moveAccountCharacter(layout, player.id, event.target.value ? { account, slot } : null));
          }}>
            <option value="">Unassigned</option>
            {layout.accounts.filter(account => !layout.deletedAccounts.includes(account.id)).map(account => <optgroup key={account.id} label={`${account.label} (ID ${account.id})`}>{[1, 2, 3, 4].map(slot => {
              const occupant = byHome.get(`${account.id}:${slot}`);
              return <option key={slot} value={`${account.id}:${slot}`}>{account.label} / Slot {slot}{occupant && occupant.id !== player.id ? ` — Swap with ${playerName(occupant)}` : !occupant ? ' — Empty' : ''}</option>;
            })}</optgroup>)}
          </select>
          {home && <>
            <PlannerIconButton icon="up" label={`Move ${name} to previous slot`} disabled={home.slot === 1} onClick={() => onChange(moveAccountCharacter(layout, player.id, { account: home.account, slot: home.slot - 1 }))} />
            <PlannerIconButton icon="down" label={`Move ${name} to next slot`} disabled={home.slot === 4} onClick={() => onChange(moveAccountCharacter(layout, player.id, { account: home.account, slot: home.slot + 1 }))} />
            <PlannerIconButton icon="remove" label={`Take ${name} out of account`} onClick={() => onChange(moveAccountCharacter(layout, player.id, null))} />
          </>}
        </div>
      </div>
    </div>;
  };
  return <div className="player-account-export">
    <div className="player-account-toolbar">
      <h3>Export characters ({eligible.filter(match => selected.includes(match.character.id)).length}/{eligible.length})</h3>
      <PlannerButton type="button" disabled={!eligible.length} onClick={() => onSelectedChange(allSelected ? [] : eligible.map(match => match.character.id))}>{allSelected ? 'Deselect All' : 'Select All'}</PlannerButton>
      <PlannerButton type="button" onClick={() => onChange(withNewAccountCharacters(initialAccountLayout(snapshot), newPlayers.map(player => player.id)))}>Reset accounts</PlannerButton>
    </div>
    <p className="planner-database-note">Unchecked characters keep their player data. Account and permission changes still apply.</p>
    {creations.length > 0 && <div className="player-account-excluded"><h4>New characters</h4><p className="planner-database-note">These IGNs are not in the database. Select them to create characters with starter equipment and the tutorial finished. Assign each to an account slot below.</p><div className="planner-database-choices" role="group" aria-label="New characters">{creations.map(({ character }) => <label key={character.id} className="planner-database-choice"><input type="checkbox" aria-label={`Create ${character.name}`} checked={selected.includes(character.id)} onChange={() => onSelectedChange(selected.includes(character.id) ? selected.filter(id => id !== character.id) : [...selected, character.id])} /><span><strong>{character.name}</strong><small>Create new character</small></span></label>)}</div></div>}
    {excluded.length > 0 && <div className="player-account-excluded"><h4>Excluded from player updates</h4>{excluded.map(({ character }) => <p key={character.id}><strong>{character.name}</strong><small>Multiple database players match this IGN</small></p>)}</div>}
    {unassigned.length > 0 && <section className="planner-panel player-account-unassigned" aria-label="Unassigned characters"><h3>Unassigned ({unassigned.length})</h3>{unassigned.map(row)}</section>}
    <label className="player-account-search">Accounts and characters<input type="search" aria-label="Search accounts and characters" placeholder="Search account or character names / IDs" value={query} onChange={event => setQuery(event.target.value)} /></label>
    <PlannerScroll label="Database accounts" className="player-account-scroll"><div className="player-account-cards">{accounts.map(account => {
      const occupants = [1, 2, 3, 4].map(slot => byHome.get(`${account.id}:${slot}`));
      const originalPermission = snapshot.accounts.find(value => value.id === account.id)!.permission;
      const deleted = layout.deletedAccounts.includes(account.id), occupied = occupants.filter(Boolean).length;
      return <section key={account.id} className="planner-panel player-account-card" data-deleted={deleted} aria-label={`Account ${account.label}`}>
        <header className="player-account-heading"><h3>{account.label}<small>ID {account.id}</small></h3><div className="player-account-card-actions">
          <span className="player-account-count">{deleted ? 'Will be deleted' : `${occupied}/4`}</span>
          {deleted ? <PlannerButton type="button" aria-label={`Restore account ${account.label}`} onClick={() => onChange(setAccountDeletion(layout, account.id, false))}>Restore</PlannerButton>
            : occupied === 0 && <PlannerTrashButton label={`Delete account ${account.label}`} onClick={() => onChange(setAccountDeletion(layout, account.id, true))} />}
        </div></header>
        <div className="player-account-settings">
          <label title="Lower numbers grant more permissions">Permission level<select className="styled-select" aria-label={`Permission level for ${account.label}`} disabled={deleted} value={account.permission} onChange={event => onChange({ ...layout, accounts: layout.accounts.map(value => value.id === account.id ? { ...value, permission: Number(event.target.value) } : value) })}>
            {!permissionLevels.some(level => level.value === originalPermission) && <option value={originalPermission}>{originalPermission} — Existing value</option>}
            {permissionLevels.map(level => <option key={level.value} value={level.value}>{level.value} — {level.label}</option>)}
          </select></label>
          <label>Selected character<select className="styled-select" aria-label={`Selected character for ${account.label}`} disabled={deleted} value={account.selected} onChange={event => onChange({ ...layout, accounts: layout.accounts.map(value => value.id === account.id ? { ...value, selected: Number(event.target.value) } : value) })}>{occupants.map((player, index) => <option key={index} value={index + 1}>Slot {index + 1} — {player ? playerName(player) : 'Empty'}</option>)}</select></label>
        </div>
        {occupants.map((player, index) => player ? row(player) : <div className="player-account-row player-account-empty" key={`empty-${index}`}><span className="player-account-slot-number">{index + 1}</span><span>Empty</span></div>)}
      </section>;
    })}{!accounts.length && <p className="planner-status">No matching accounts.</p>}</div></PlannerScroll>
  </div>;
}
