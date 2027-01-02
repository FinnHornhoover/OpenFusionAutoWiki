import type { EditorAccount, EditorExport, EditorSnapshot } from './playerEditor';

export interface CharacterHome { account: number; slot: number }
export interface PlayerAccountLayout {
  accounts: EditorAccount[];
  homes: Record<number, CharacterHome | null>;
  deletedAccounts: number[];
}

const sameHome = (a: CharacterHome | null | undefined, b: CharacterHome | null | undefined) => a?.account === b?.account && a?.slot === b?.slot;

export function initialAccountLayout(snapshot: EditorSnapshot): PlayerAccountLayout {
  const occupied = new Set<string>();
  const homes = Object.fromEntries(snapshot.players.map(player => {
    const home = { account: Number(player.profile.AccountID), slot: Number(player.profile.Slot) };
    const key = `${home.account}:${home.slot}`;
    const valid = snapshot.accounts.some(account => account.id === home.account) && [1, 2, 3, 4].includes(home.slot) && !occupied.has(key);
    if (valid) occupied.add(key);
    return [player.id, valid ? home : null];
  }));
  return { accounts: snapshot.accounts.map(account => ({ ...account })), homes, deletedAccounts: [] };
}

/** Reconcile selected new characters (negative IDs) and assign free account slots. */
export function withNewAccountCharacters(layout: PlayerAccountLayout, players: readonly number[]): PlayerAccountLayout {
  let next = layout;
  for (const id of Object.keys(next.homes).map(Number)) if (id < 0 && !players.includes(id)) {
    next = moveAccountCharacter(next, id, null);
    const homes = { ...next.homes };
    delete homes[id];
    next = { ...next, homes };
  }
  for (const id of players) {
    if (id >= 0 || id in next.homes) continue;
    const free = next.accounts.filter(account => !next.deletedAccounts.includes(account.id)).flatMap(account => [1, 2, 3, 4].map(slot => ({ account: account.id, slot }))).find(home => !Object.values(next.homes).some(old => sameHome(old, home)));
    next = { ...next, homes: { ...next.homes, [id]: null } };
    if (free) next = moveAccountCharacter(next, id, free);
  }
  return next;
}

export function setAccountDeletion(layout: PlayerAccountLayout, account: number, deleted: boolean): PlayerAccountLayout {
  if (!layout.accounts.some(value => value.id === account) || layout.deletedAccounts.includes(account) === deleted) return layout;
  if (deleted && Object.values(layout.homes).some(home => home?.account === account)) return layout;
  return { ...layout, deletedAccounts: deleted ? [...layout.deletedAccounts, account] : layout.deletedAccounts.filter(id => id !== account) };
}

/** Moving to an occupied slot swaps its occupant into the character's old home. */
export function moveAccountCharacter(layout: PlayerAccountLayout, player: number, home: CharacterHome | null): PlayerAccountLayout {
  if (!(player in layout.homes) || sameHome(layout.homes[player], home)) return layout;
  if (home && (layout.deletedAccounts.includes(home.account) || !layout.accounts.some(account => account.id === home.account) || ![1, 2, 3, 4].includes(home.slot))) return layout;
  const homes = { ...layout.homes, [player]: home };
  const displaced = home && Object.entries(layout.homes).find(([id, old]) => Number(id) !== player && sameHome(old, home));
  if (displaced) homes[Number(displaced[0])] = layout.homes[player];
  const accounts = layout.accounts.map(account => {
    const selected = Object.entries(layout.homes).find(([, old]) => old?.account === account.id && old.slot === account.selected);
    const remaining = Object.values(homes).flatMap(value => value?.account === account.id ? [value.slot] : []);
    if (!selected) return remaining.length && !Object.values(layout.homes).some(home => home?.account === account.id)
      ? { ...account, selected: Math.min(...remaining) } : account;
    const next = homes[Number(selected[0])];
    const slot = next?.account === account.id ? next.slot : remaining.length ? Math.min(...remaining) : 1;
    return slot === account.selected ? account : { ...account, selected: slot };
  });
  return { ...layout, accounts, homes };
}

export function accountLayoutProblems(snapshot: EditorSnapshot, layout: PlayerAccountLayout): string[] {
  const problems: string[] = [], occupied = new Set<string>();
  let unassigned = 0;
  for (const player of snapshot.players) {
    const home = layout.homes[player.id];
    if (!home || layout.deletedAccounts.includes(home.account) || !layout.accounts.some(account => account.id === home.account) || ![1, 2, 3, 4].includes(home.slot)) { unassigned++; continue; }
    const key = `${home.account}:${home.slot}`;
    if (occupied.has(key)) problems.push('Each account slot must contain only one character.');
    occupied.add(key);
  }
  if (unassigned) problems.unshift(`Assign ${unassigned === 1 ? 'the unassigned character' : `all ${unassigned} unassigned characters`} to an account before exporting.`);
  for (const id of layout.deletedAccounts) {
    if (!snapshot.accounts.some(account => account.id === id) || Object.values(layout.homes).some(home => home?.account === id)) problems.push('Only empty database accounts can be deleted.');
  }
  for (const account of layout.accounts) {
    const previous = snapshot.accounts.find(value => value.id === account.id);
    if (!previous || account.label !== previous.label) problems.push('Choose existing database accounts.');
    if (layout.deletedAccounts.includes(account.id)) continue;
    if (account.permission !== previous?.permission && (!Number.isInteger(account.permission) || account.permission < 1 || account.permission > 99)) problems.push('Permission levels must be whole numbers from 1 to 99.');
    if (account.selected !== previous?.selected && ![1, 2, 3, 4].includes(account.selected)) problems.push('Selected character slots must be 1–4.');
  }
  return [...new Set(problems)];
}

export function accountLayoutChanges(snapshot: EditorSnapshot, layout: PlayerAccountLayout): Pick<EditorExport, 'accounts' | 'placements' | 'deletedAccounts'> {
  return {
    accounts: layout.accounts.filter(account => {
      if (layout.deletedAccounts.includes(account.id)) return false;
      const previous = snapshot.accounts.find(value => value.id === account.id);
      return account.permission !== previous?.permission || account.selected !== previous?.selected;
    }),
    deletedAccounts: [...layout.deletedAccounts],
    placements: snapshot.players.flatMap(player => {
      const home = layout.homes[player.id];
      return home && (home.account !== Number(player.profile.AccountID) || home.slot !== Number(player.profile.Slot)) ? [{ player: player.id, ...home }] : [];
    })
  };
}
