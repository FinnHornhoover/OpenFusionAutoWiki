import type { BindParams, Database, SqlValue } from 'sql.js';
import { emptyPlan, plannerContainers, plannerItemMetadata, plannerWornSlots, type PlannerState } from './inventoryPlanner';
import { ignKey, type ImportedPlannerCharacter } from './inventoryCharacters';
import { itemInteger, resolveTimeLimit, restoreItemMetadata } from './inventoryItemMetadata';

export interface DatabasePlayer { id: number; name: string; level: number; lockedBanks: string[] }
export interface InventoryDatabaseInfo { protocol: number; protocolLabel: string; playerCount: number; exactBuildKnown: boolean }
export interface DatabaseCharacterMatch { name: string; players: DatabasePlayer[] }
export interface DatabaseExportCharacter { player: number; name: string; plan: PlannerState }
export interface DatabaseItem { id: string; buyPrice?: number }
interface Area { id: string; start: number; size: number; unlock: number }
const coloredBanks = [{ id: 'ruby', bank: 1, unlock: 1 }, { id: 'emerald', bank: 2, unlock: 2 },
  { id: 'sapphire', bank: 3, unlock: 4 }, { id: 'gold', bank: 4, unlock: 8 }];
const protocolLabels: Record<number, string> = {
  104: 'OpenFusion beta builds before 2010-07-28', 728: 'OpenFusion beta builds from 2010-07-28 through 2011-10-12',
  1013: 'OpenFusion beta builds from 2011-10-13', 20200109: 'Retrobution',
};

export function databaseProtocolForBuild(build: string): number {
  if (build === 'retrobution') return 20200109;
  const date = /^beta-(\d{8})(?:-fixed)?$/.exec(build)?.[1];
  if (!date) throw new Error('Local server databases are not supported for this build.');
  return date >= '20111013' ? 1013 : date >= '20100728' ? 728 : 104;
}

function integer(value: SqlValue, name: string): number {
  if (!itemInteger(value)) throw new Error(`Invalid ${name} in the database.`);
  return value;
}

/** A browser-memory copy. Only managed Inventory slots and optional bank ownership are written. */
export class InventoryDatabase {
  readonly info: InventoryDatabaseInfo;
  private readonly areas: Area[];
  private readonly items: ReadonlyMap<string, DatabaseItem>;
  private closed = false;

  constructor(private readonly db: Database, private readonly build: string, items: readonly DatabaseItem[]) {
    this.items = new Map(items.map(item => [item.id, item]));
    db.run('PRAGMA trusted_schema = OFF; PRAGMA foreign_keys = ON;');
    const required: Record<string, string[]> = { Meta: ['Key', 'Value'], Players: ['PlayerID', 'FirstName', 'LastName', 'Level'],
      Inventory: ['PlayerID', 'Slot', 'ID', 'Type', 'Opt', 'TimeLimit'] };
    for (const [table, columns] of Object.entries(required)) {
      if (this.rows("SELECT type FROM sqlite_master WHERE lower(name) = lower(?)", [table])[0]?.[0] !== 'table') {
        throw new Error('This is not a supported OpenFusion or Retrobution server database.');
      }
      const found = new Set(this.rows(`PRAGMA table_info("${table}")`).map(row => String(row[1]).toLowerCase()));
      if (columns.some(column => !found.has(column.toLowerCase()))) throw new Error(`Unsupported ${table} table in this database.`);
    }
    const protocol = this.meta('ProtocolVersion'), expected = databaseProtocolForBuild(build);
    if (!protocolLabels[protocol]) throw new Error(`Unsupported database protocol: ${protocol}.`);
    if (protocol !== expected) throw new Error(`This database uses ${protocolLabels[protocol]} (protocol ${protocol}). Switch to a matching build before importing or exporting.`);
    if (this.meta('DatabaseVersion') !== 6) throw new Error('Database schema version 6 is required. Migrate the database with its matching server first.');
    if (protocol === 20200109 && !this.rows('PRAGMA table_info(Players)').some(row => String(row[1]).toLowerCase() === 'bankownership')) {
      throw new Error('This Retrobution database is missing bank ownership data.');
    }
    if (this.rows("SELECT name FROM sqlite_master WHERE type = 'trigger' AND lower(tbl_name) IN ('inventory', 'players')").length) {
      throw new Error('Databases with custom Inventory or Players triggers are not supported.');
    }
    if (this.rows('PRAGMA quick_check').some(row => row[0] !== 'ok')) throw new Error('The SQLite database is damaged or incomplete.');
    const equipmentSize = protocol === 104 || protocol === 20200109 ? 9 : 12;
    const bankSize = protocol === 104 ? 119 : 200, bankStart = equipmentSize + 50;
    // Server activeBank IDs differ from the planner display/fill order.
    this.areas = [{ id: 'equipment', start: 0, size: 9, unlock: 0 }, { id: 'inventory', start: equipmentSize, size: 50, unlock: 0 },
      { id: 'bank', start: bankStart, size: bankSize, unlock: 0 },
      ...(protocol === 20200109 ? coloredBanks.map(bank => ({ id: bank.id, start: bankStart + bank.bank * bankSize, size: bankSize, unlock: bank.unlock })) : [])];
    this.info = { protocol, protocolLabel: protocolLabels[protocol], exactBuildKnown: protocol === 20200109,
      playerCount: Number(this.rows('SELECT COUNT(*) FROM Players')[0]?.[0] ?? 0) };
  }

  private rows(sql: string, params: BindParams = []): SqlValue[][] {
    if (this.closed) throw new Error('The database has been closed. Select it again.');
    const statement = this.db.prepare(sql);
    try {
      statement.bind(params); const rows: SqlValue[][] = [];
      while (statement.step()) rows.push(statement.get());
      return rows;
    } finally { statement.free(); }
  }

  private meta(key: string): number {
    const rows = this.rows('SELECT Value FROM Meta WHERE Key = ?', [key]);
    if (rows.length !== 1) throw new Error(`The database is missing a valid ${key}.`);
    return integer(rows[0][0], key);
  }

  private player(row: SqlValue[]): DatabasePlayer {
    const id = integer(row[0], 'player ID');
    if (id < 1 || typeof row[1] !== 'string' || typeof row[2] !== 'string') throw new Error('Invalid player record in the database.');
    const ownership = this.info.protocol === 20200109 ? integer(row[4], 'bank ownership') : 0;
    return { id, name: `${row[1]} ${row[2]}`.trim(), level: integer(row[3], 'player level'),
      lockedBanks: this.info.protocol === 20200109 ? coloredBanks.filter(bank => !(ownership & bank.unlock)).map(bank => bank.id) : [] };
  }

  private playerColumns(): string {
    return `PlayerID, FirstName, LastName, Level${this.info.protocol === 20200109 ? ', BankOwnership' : ''}`;
  }

  searchPlayers(query: string): DatabasePlayer[] {
    const text = query.trim().slice(0, 200), id = /^#?(\d+)$/.exec(text)?.[1];
    const tokens = text.toLowerCase().split(/\s+/).filter(Boolean);
    const where = id ? 'CAST(PlayerID AS TEXT) = ?' : tokens.map(() => "instr(lower(FirstName || ' ' || LastName), ?) > 0").join(' AND ');
    return this.rows(`SELECT ${this.playerColumns()} FROM Players${where ? ` WHERE ${where}` : ''} ORDER BY FirstName COLLATE NOCASE, LastName COLLATE NOCASE, PlayerID LIMIT 50`, id ? [id] : tokens).map(row => this.player(row));
  }

  getPlayer(id: number): DatabasePlayer {
    if (!itemInteger(id) || id < 1) throw new Error('Choose a valid player.');
    const rows = this.rows(`SELECT ${this.playerColumns()} FROM Players WHERE PlayerID = ?`, [id]);
    if (rows.length !== 1) throw new Error('That player is no longer available in this database.');
    return this.player(rows[0]);
  }

  private validateItem(id: string, area: Area, index: number, preserveUnknown = false): void {
    if (!/^\d+-\d+$/.test(id) || !this.items.has(id) && !preserveUnknown) throw new Error(`Item ${id} is not available in ${this.build}. Switch to the correct build before importing or exporting.`);
    if (area.id === 'equipment' && Number(id.split('-')[0]) !== plannerWornSlots[index]?.typeId) throw new Error(`Item ${id} does not fit worn slot ${index + 1}.`);
  }

  importPlayer(id: number): PlannerState {
    this.getPlayer(id);
    const plan = emptyPlan(plannerContainers(this.build)), seen = new Set<number>();
    for (const row of this.rows('SELECT Slot, Type, ID, Opt, TimeLimit FROM Inventory WHERE PlayerID = ? ORDER BY Slot', [id])) {
      const slot = integer(row[0], 'item slot'), area = this.areas.find(area => slot >= area.start && slot < area.start + area.size);
      if (!area) continue; // Hidden booster effects and unknown extra slots are left untouched.
      if (seen.has(slot)) throw new Error(`Duplicate inventory slot ${slot} in this database.`);
      seen.add(slot);
      const itemID = integer(row[2], 'item ID');
      if (itemID === 0) continue;
      const type = integer(row[1], 'item type'), item = `${type}-${itemID}`, index = slot - area.start;
      this.validateItem(item, area, index);
      const metadata = { opt: integer(row[3], 'Opt'), timeLimit: integer(row[4], 'TimeLimit') };
      plan.slots[area.id][index] = item;
      plan.slotMetadata ??= {};
      plan.slotMetadata[area.id] ??= Array(area.size).fill(null);
      plan.slotMetadata[area.id][index] = metadata;
    }
    return plan;
  }

  matchPlayers(names: string[]): DatabaseCharacterMatch[] {
    const players = this.rows(`SELECT ${this.playerColumns()} FROM Players ORDER BY PlayerID`).map(row => this.player(row));
    const byName = new Map<string, DatabasePlayer[]>();
    players.forEach(player => byName.set(ignKey(player.name), [...(byName.get(ignKey(player.name)) ?? []), player]));
    return names.map(name => ({ name, players: byName.get(ignKey(name)) ?? [] }));
  }

  importPlayers(ids: number[]): ImportedPlannerCharacter[] {
    if (!ids.length || new Set(ids).size !== ids.length) throw new Error('Choose one or more different players.');
    const players = ids.map(id => this.getPlayer(id));
    if (new Set(players.map(player => ignKey(player.name))).size !== players.length) throw new Error('Selected players share an IGN. Import one player for each IGN.');
    return players.map(player => ({ name: player.name, plan: this.importPlayer(player.id) }));
  }

  exportPlayer(id: number, plan: PlannerState, unlockBanks = false, exportedAt = Math.floor(Date.now() / 1000)): Uint8Array {
    return this.exportPlayers([{ player: id, name: this.getPlayer(id).name, plan }], unlockBanks, exportedAt);
  }

  exportPlayers(characters: DatabaseExportCharacter[], unlockBanks = false, exportedAt = Math.floor(Date.now() / 1000), options: { transaction?: boolean; preserveUnknown?: boolean } = {}): Uint8Array {
    const manageTransaction = options.transaction !== false;
    if (!characters.length || new Set(characters.map(character => character.player)).size !== characters.length) throw new Error('Choose one or more different players.');
    // Validate every character before changing any records. All writes share one transaction.
    const changes = characters.map(({ player: id, name, plan }) => {
      if (ignKey(this.getPlayer(id).name) !== ignKey(name)) throw new Error(`IGN ${name} does not match the selected database player.`);
      const records: number[][] = [];
      let unlock = 0;
      for (const area of this.areas) {
        const values = plan.slots[area.id];
        if (!Array.isArray(values) || values.length !== area.size) throw new Error('The planner containers do not match this database build.');
        values.forEach((item, index) => {
          if (item === null) return;
          const metadata = plannerItemMetadata(plan, area.id, index, this.items, this.build)!;
          if (!restoreItemMetadata(metadata)) throw new Error(`Invalid item metadata in ${area.id} slot ${index + 1}.`);
          const timeLimit = resolveTimeLimit(metadata.timeLimit, exportedAt), [type, itemID] = item.split('-').map(Number);
          let preserveUnknown = false;
          if (options.preserveUnknown && !this.items.has(item)) {
            const original = this.rows('SELECT Type,ID,Opt,TimeLimit FROM Inventory WHERE PlayerID=? AND Slot=?', [id, area.start + index])[0];
            preserveUnknown = Boolean(original && Number(original[0]) === type && Number(original[1]) === itemID && Number(original[2]) === metadata.opt && Number(original[3]) === timeLimit);
            if (!preserveUnknown) throw new Error(`Unrecognized item ${item} can only be preserved unchanged in its original slot.`);
          }
          this.validateItem(item, area, index, preserveUnknown);
          records.push([id, area.start + index, itemID, type, metadata.opt, timeLimit]);
          unlock |= area.unlock;
        });
      }
      return { id, records, unlock };
    });
    if (manageTransaction) this.db.run('PRAGMA foreign_keys = ON; BEGIN IMMEDIATE TRANSACTION;');
    try {
      const statement = this.db.prepare('INSERT INTO Inventory (PlayerID, Slot, ID, Type, Opt, TimeLimit) VALUES (?, ?, ?, ?, ?, ?)');
      try {
        for (const { id, records, unlock } of changes) {
          for (const area of this.areas) this.db.run('DELETE FROM Inventory WHERE PlayerID = ? AND Slot >= ? AND Slot < ?', [id, area.start, area.start + area.size]);
          for (const record of records) statement.run(record);
          if (unlockBanks && unlock) this.db.run('UPDATE Players SET BankOwnership = BankOwnership | ? WHERE PlayerID = ?', [unlock, id]);
        }
      } finally { statement.free(); }
      if (manageTransaction) this.db.run('COMMIT;');
    } catch (error) { if (manageTransaction) this.db.run('ROLLBACK;'); throw error; }
    return manageTransaction ? this.db.export() : new Uint8Array();
  }

  close(): void { if (!this.closed) { this.db.close(); this.closed = true; } }
}
