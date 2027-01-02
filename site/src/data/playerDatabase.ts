import { activeMissionSlots, missionKind, missionSlotGroups } from './playerMissionSlots';
import { resolveTimeLimit, validTimeLimit } from './inventoryItemMetadata';
import { characterCreationEquipment } from './playerCreation';
import { databaseNanoCatalog, encodePlayerNanos } from './playerNanoIds';
import type { BindParams, Database, SqlValue } from 'sql.js';
import { InventoryDatabase, databaseProtocolForBuild, type DatabaseItem } from './inventoryDatabase';
import { appearanceFields, profileFields, type EditorAccount, type EditorCatalog, type EditorExport, type EditorPlayer, type EditorSnapshot } from './playerEditor';
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const number = (value: SqlValue): number => {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) throw new Error('An unsupported integer was found in editable player data.');
  return n;
};
const bytes = (value: SqlValue): number[] | null => value instanceof Uint8Array ? [...value] : null;
function rows(db: Database, sql: string, params: BindParams = []): SqlValue[][] {
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    const result: SqlValue[][] = [];
    while (stmt.step()) result.push(stmt.get());
    return result;
  } finally {
    stmt.free();
  }
}
const ints = (values: unknown[], label: string): void => {
  if (values.some(v => typeof v !== 'number' || !Number.isInteger(v) || v < -2147483648 || v > 2147483647)) throw new Error(`Invalid ${label}.`);
};
export function readPlayerDatabase(db: Database): EditorSnapshot {
  db.run('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
  const meta = (key: string) => Number(rows(db, 'SELECT Value FROM Meta WHERE Key=?', [key])[0]?.[0]);
  const protocol = meta('ProtocolVersion');
  if (![104, 728, 1013, 20200109].includes(protocol) || meta('DatabaseVersion') !== 6) throw new Error('Choose a supported schema-6 OpenFusion or Retrobution database.');
  if (rows(db, 'PRAGMA quick_check').some(r => r[0] !== 'ok')) throw new Error('The database is damaged or incomplete.');
  const required = ['Accounts', 'Players', 'Appearances', 'Inventory', 'QuestItems', 'Nanos', 'RunningQuests', 'Buddyships', 'Blocks', 'RaceResults', 'RedeemedCodes'];
  const tables = new Set(rows(db, "SELECT name FROM sqlite_master WHERE type='table'").map(r => String(r[0])));
  if (required.some(t => !tables.has(t))) throw new Error('The database is missing required player tables.');
  const columns = profileFields.map(f => f === 'BankOwnership' && protocol !== 20200109 ? '0' : f === 'WarpLocationFlag' ? 'CAST(WarpLocationFlag AS TEXT)' : f).join(',');
  const accounts: EditorAccount[] = rows(db, 'SELECT AccountID,Login,Selected,AccountLevel FROM Accounts ORDER BY AccountID').map(r => ({
    id: number(r[0]),
    label: String(r[1]),
    selected: number(r[2]),
    permission: number(r[3])
  }));
  const players = rows(db, `SELECT PlayerID,${columns},Quests,SkywayLocationFlag,FirstUseFlag FROM Players ORDER BY FirstName COLLATE NOCASE,LastName COLLATE NOCASE,PlayerID`).map(r => {
    const id = number(r[0]);
    const p = Object.fromEntries(profileFields.map((f, i) => [f, f === 'FirstName' || f === 'LastName' || f === 'WarpLocationFlag' ? String(r[i + 1]) : number(r[i + 1])])) as EditorPlayer['profile'];
    const app = rows(db, `SELECT ${appearanceFields.join(',')} FROM Appearances WHERE PlayerID=?`, [id])[0];
    return {
      id,
      profile: p,
      appearance: app ? Object.fromEntries(appearanceFields.map((f, i) => [f, number(app[i])])) as NonNullable<EditorPlayer['appearance']> : null,
      missions: bytes(r[profileFields.length + 1]),
      skyways: bytes(r[profileFields.length + 2]),
      hints: bytes(r[profileFields.length + 3]),
      nanos: rows(db, 'SELECT ID,Skill,Stamina FROM Nanos WHERE PlayerID=? ORDER BY ID', [id]).map(v => ({
        id: number(v[0]),
        skill: number(v[1]),
        stamina: number(v[2])
      })),
      tasks: rows(db, 'SELECT CAST(rowid AS TEXT),TaskID,RemainingNPCCount1,RemainingNPCCount2,RemainingNPCCount3 FROM RunningQuests WHERE PlayerID=? ORDER BY rowid', [id]).map(v => ({
        key: String(v[0]),
        task: number(v[1]),
        counters: v.slice(2).map(number)
      })),
      boosters: protocol === 104 || protocol === 20200109 ? [] : rows(db, 'SELECT Slot,ID,Opt,TimeLimit FROM Inventory WHERE PlayerID=? AND Slot BETWEEN 9 AND 11 ORDER BY Slot', [id]).map(v => ({
        slot: number(v[0]),
        id: number(v[1]),
        opt: number(v[2]),
        time: number(v[3])
      })),
      friends: rows(db, 'SELECT PlayerBID FROM Buddyships WHERE PlayerAID=? UNION SELECT PlayerAID FROM Buddyships WHERE PlayerBID=? ORDER BY 1', [id, id]).map(v => number(v[0])),
      blocks: rows(db, 'SELECT DISTINCT BlockedPlayerID FROM Blocks WHERE PlayerID=? ORDER BY 1', [id]).map(v => number(v[0])),
      races: rows(db, 'SELECT CAST(rowid AS TEXT),EPID,Score,RingCount,CAST(Time AS TEXT),CAST(Timestamp AS TEXT) FROM RaceResults WHERE PlayerID=? ORDER BY rowid', [id]).map(v => ({
        key: String(v[0]),
        course: number(v[1]),
        score: number(v[2]),
        rings: number(v[3]),
        time: String(v[4]),
        timestamp: String(v[5])
      })),
      codes: rows(db, 'SELECT Code FROM RedeemedCodes WHERE PlayerID=? ORDER BY Code', [id]).map(v => String(v[0]))
    } satisfies EditorPlayer;
  });
  return {
    protocol,
    accounts,
    players
  };
}
function validatePlayer(p: EditorPlayer, original: EditorPlayer | undefined, catalog: EditorCatalog, accounts: EditorAccount[], protocol: number, exportedAt: number): void {
  if (!Number.isSafeInteger(p.id) || !accounts.some(a => a.id === Number(p.profile.AccountID))) throw new Error('Choose an existing account.');
  // The server loads characters through an INNER JOIN to Appearances.
  if (!original && !p.appearance) throw new Error('New characters require an appearance.');
  if (![1, 2, 3, 4].includes(Number(p.profile.Slot))) throw new Error('Character slots must be 1–4.');
  for (const [field, limit] of [['FirstName', 8], ['LastName', 16]] as const) {
    if (original && p.profile[field] === original.profile[field]) continue;
    const text = p.profile[field];
    if (typeof text !== 'string' || !text.trim() || text !== text.trim() || text.length > limit || /[\x00-\x1f]/.test(text)) throw new Error(`${field === 'FirstName' ? 'First' : 'Last'} name must contain 1–${limit} UTF-16 characters.`);
  }
  const limits: Record<string, [number, number]> = {
    Level: [1, 36],
    FusionMatter: [0, 999999999],
    Taros: [0, 999999999],
    BatteryW: [0, 9999],
    BatteryN: [0, 9999],
    Mentor: [1, 5],
    PayZoneFlag: [0, 1]
  };
  for (const f of profileFields) {
    if (original && same(p.profile[f], original.profile[f])) continue;
    if (f === 'FirstName' || f === 'LastName') continue;
    if (f === 'WarpLocationFlag') {
      if (!/^\d+$/.test(String(p.profile[f])) || BigInt(p.profile[f]) > 0xffffffffn) throw new Error('Invalid transport mask.');
      continue;
    }
    ints([p.profile[f]], f);
    const range = limits[f];
    if (range && (Number(p.profile[f]) < range[0] || Number(p.profile[f]) > range[1])) throw new Error(`${f} must be between ${range[0]} and ${range[1]}.`);
  }
  if (!same(p.appearance, original?.appearance) && p.appearance) {
    const a = p.appearance,
      retro = protocol === 20200109;
    const changed = (field: typeof appearanceFields[number]) => !original?.appearance || a[field] !== original.appearance[field];
    ints(Object.values(a), 'appearance');
    const limits: Partial<Record<typeof appearanceFields[number], [number, number]>> = {
      Gender: [1, 2],
      Body: [0, 2],
      Height: [0, 4],
      EyeColor: [1, retro ? 10 : 5],
      HairColor: [1, retro ? 54 : 18],
      SkinColor: [1, retro ? 36 : 12]
    };
    for (const [field, range] of Object.entries(limits)) if (changed(field as typeof appearanceFields[number]) && (a[field as typeof appearanceFields[number]] < range[0] || a[field as typeof appearanceFields[number]] > range[1])) throw new Error('Appearance choices are incompatible with this build.');
    if (changed('FaceStyle') || changed('Gender')) {
      const known = catalog.appearance?.faces.some(v => v.id === a.FaceStyle && v.gender === a.Gender);
      const fallback = a.Gender === 1 ? a.FaceStyle >= 1 && a.FaceStyle <= 5 || retro && [11, 13].includes(a.FaceStyle) : a.FaceStyle >= 6 && a.FaceStyle <= 10 || retro && [12, 14].includes(a.FaceStyle);
      if (catalog.appearance ? !known : !fallback) throw new Error('Choose a face available for this build and gender.');
    }
    if (changed('HairStyle') || changed('Gender')) {
      const known = catalog.appearance?.hairstyles.some(v => v.id === a.HairStyle && v.gender === a.Gender);
      const fallback = a.Gender === 1 ? a.HairStyle >= 1 && a.HairStyle <= 23 : a.HairStyle >= 25 && a.HairStyle <= 45;
      if (catalog.appearance ? !known : !fallback) throw new Error('Choose a hairstyle available for this build and gender.');
    }
  }
  for (const [key, size] of [['missions', 128], ['skyways', 16]] as const) if (!same(p[key], original?.[key]) && (!p[key] || p[key]!.length !== size || p[key]!.some(b => !Number.isInteger(b) || b < 0 || b > 255))) throw new Error(`Invalid ${key} flags.`);
  if (!same(p.nanos, original?.nanos) || p.profile.Level !== original?.profile.Level) {
    if (new Set(p.nanos.map(n => n.id)).size !== p.nanos.length) throw new Error('Duplicate owned Nano.');
    for (const spec of catalog.nanos) if (spec.mandatory && spec.level <= Number(p.profile.Level) && !p.nanos.some(n => n.id === spec.id)) throw new Error('Mandatory Nanos for this level must be owned.');
    for (const n of p.nanos) {
      const prev = original?.nanos.find(v => v.id === n.id);
      const spec = catalog.nanos.find(v => v.id === n.id);
      if (spec && spec.level > Number(p.profile.Level)) throw new Error('A Nano requires a higher level.');
      if (prev && same(n, prev)) continue;
      const known = catalog.nanos.find(v => v.id === n.id);
      if (!known || !prev && known.available === false || !known.skills.includes(n.skill) || prev && n.stamina !== prev.stamina || !prev && n.stamina !== 150) throw new Error('Invalid Nano power or stamina change.');
    }
  }
  for (const f of ['Nano1', 'Nano2', 'Nano3'] as const) if ((!original || p.profile[f] !== original.profile[f] || !same(p.nanos, original.nanos)) && Number(p.profile[f]) !== 0 && !p.nanos.some(n => n.id === Number(p.profile[f]))) throw new Error('Equipped Nanos must be owned.');
  if (!same(p.tasks, original?.tasks)) {
    if (p.tasks.length > 6 || new Set(p.tasks.map(t => t.task)).size !== p.tasks.length) throw new Error('Choose at most six different active missions.');
    const slots = activeMissionSlots(p.tasks, catalog), previousSlots = activeMissionSlots(original?.tasks ?? [], catalog);
    for (const group of missionSlotGroups) if (slots[group.kind].length > group.capacity && slots[group.kind].length > previousSlots[group.kind].length) throw new Error(`${group.label} allows ${group.capacity} active ${group.capacity === 1 ? 'mission' : 'missions'}.`);
    const missionIDs = new Set<number>();
    for (const t of p.tasks) {
      const prev = original?.tasks.find(v => v.key === t.key);
      if (prev) {
        if (!same(prev, t)) throw new Error('Existing mission progress cannot be edited.');
      } else {
        const m = catalog.missions.find(v => v.task === t.task);
        if (!m || m.task <= 0 || !same(m.counters, t.counters)) throw new Error('New missions must begin at their start task.');
      }
      const m = catalog.missions.find(v => v.tasks.includes(t.task));
      if (m) {
        if (missionIDs.has(m.id)) throw new Error('A mission is already active.');
        missionIDs.add(m.id);
        if (p.missions && p.missions[m.id - 1 >> 3] & 1 << (m.id - 1) % 8) throw new Error('Completed missions cannot also be active.');
      }
    }
  }
  if (new Set(p.boosters.map(b => b.slot)).size !== p.boosters.length) throw new Error('Duplicate booster slot.');
  if (!same(p.boosters, original?.boosters)) for (const b of p.boosters) {
    if (same(b, original?.boosters.find(v => v.slot === b.slot))) continue;
    if ([104, 20200109].includes(protocol) || ![9, 10, 11].includes(b.slot) || b.id !== [155, 153, 154][b.slot - 9] || b.opt !== 1 || !validTimeLimit(b.time) || resolveTimeLimit(b.time, exportedAt) <= 0) throw new Error('Invalid booster registration or expiry.');
  }
  for (const r of p.races) if (!same(r, original?.races.find(v => v.key === r.key))) {
    ints([r.course, r.score, r.rings], 'race result');
    if (r.course < 1 || r.score < 0 || r.rings < 0 || catalog.courses && !catalog.courses.some(c => c.id === r.course)) throw new Error('Choose a valid race course and non-negative results.');
    if (!/^\d+$/.test(r.time) || !/^\d+$/.test(r.timestamp) || BigInt(r.time) > 0x7fffffffffffffffn || BigInt(r.timestamp) > 0x7fffffffffffffffn) throw new Error('Invalid race duration or timestamp.');
  }
  if (new Set(p.codes).size !== p.codes.length || p.codes.some(c => typeof c !== 'string' || !c || c.includes('\0'))) throw new Error('Invalid or duplicate redeemed code.');
}
export function writePlayerDatabase(db: Database, baseline: EditorSnapshot, request: EditorExport, build: string, items: DatabaseItem[]): void {
  const exportedAt = Math.floor(Date.now() / 1000);
  if (baseline.protocol !== databaseProtocolForBuild(build)) throw new Error('Choose a destination database compatible with this build. Import foreign characters through conversion first.');
  request = { ...request, players: request.players.map(player => encodePlayerNanos(player, request.catalog)), catalog: databaseNanoCatalog(request.catalog) };
  const editedTables = ['players', 'appearances', 'inventory', 'questitems', 'nanos', 'runningquests', 'raceresults', 'redeemedcodes', 'accounts'];
  if (rows(db, "SELECT tbl_name FROM sqlite_master WHERE type='trigger'").some(r => editedTables.includes(String(r[0]).toLowerCase()))) throw new Error('Custom triggers on editable player tables are not supported.');
  if (new Set(request.players.map(p => p.id)).size !== request.players.length || new Set(request.accounts.map(a => a.id)).size !== request.accounts.length) throw new Error('Duplicate export entries.');
  const deletedAccounts = new Set(request.deletedAccounts ?? []);
  ints([...deletedAccounts], 'deleted account');
  if (deletedAccounts.size !== (request.deletedAccounts?.length ?? 0)) throw new Error('Duplicate account deletions.');
  for (const id of deletedAccounts) {
    if (!baseline.accounts.some(account => account.id === id)) throw new Error('Unknown account deletion.');
    if (request.accounts.some(account => account.id === id)) throw new Error('An account cannot be both updated and deleted.');
  }
  const placements = request.placements ?? [];
  if (new Set(placements.map(placement => placement.player)).size !== placements.length) throw new Error('Duplicate character placements.');
  const updates = new Set(request.players.map(player => player.id));
  const playerMap = new Map(request.players.map(player => [player.id, player]));
  for (const placement of placements) {
    ints([placement.player, placement.account, placement.slot], 'character placement');
    const player = playerMap.get(placement.player) ?? baseline.players.find(player => player.id === placement.player);
    if (!player) throw new Error('Unknown character placement.');
    if (Number(player.profile.AccountID) === placement.account && Number(player.profile.Slot) === placement.slot) continue;
    playerMap.set(player.id, { ...player, profile: { ...player.profile, AccountID: placement.account, Slot: placement.slot } });
  }
  const players = [...playerMap.values()];
  const accountMap = new Map(baseline.accounts.map(a => [a.id, a]));
  for (const id of deletedAccounts) accountMap.delete(id);
  for (const a of request.accounts) {
    const prev = accountMap.get(a.id);
    if (!prev || a.label !== prev.label) throw new Error('Account identities cannot be changed.');
    ints([a.selected, a.permission], 'account setting');
    if (a.selected !== prev.selected && (a.selected < 1 || a.selected > 4) || a.permission !== prev.permission && (a.permission < 1 || a.permission > 99)) throw new Error('Invalid selected slot or permission level.');
    accountMap.set(a.id, a);
  }
  const accounts = [...accountMap.values()];
  const inventories = new Set(request.inventories.map(v => v.player));
  if (inventories.size !== request.inventories.length || request.inventories.some(v => !request.players.some(p => p.id === v.player))) throw new Error('Inventory exports must belong to selected characters.');
  const finalPlayers = new Map(baseline.players.map(p => [p.id, p]));
  for (const p of players) {
    const prev = finalPlayers.get(p.id);
    if (!prev && p.id >= 0) throw new Error('Unknown destination player.');
    validatePlayer(p, prev, request.catalog, accounts, baseline.protocol, exportedAt);
    finalPlayers.set(p.id, p);
  }
  const names = new Set<string>(),
    slots = new Set<string>();
  for (const p of finalPlayers.values()) {
    if (deletedAccounts.has(Number(p.profile.AccountID))) throw new Error('Cannot delete an account while it still has characters.');
    if (!accounts.some(account => account.id === Number(p.profile.AccountID)) || ![1, 2, 3, 4].includes(Number(p.profile.Slot))) throw new Error('Every character must have an existing account and a slot from 1 to 4.');
    const name = `${p.profile.FirstName}\0${p.profile.LastName}`.toLowerCase(),
      slot = `${p.profile.AccountID}:${p.profile.Slot}`;
    if (names.has(name) || slots.has(slot)) throw new Error('Character names and account slots must be unique.');
    names.add(name);
    slots.add(slot);
  }
  db.run('BEGIN IMMEDIATE TRANSACTION');
  try {
    const ids = new Map<number, number>();
    // Free only moved slots, then assign final slots atomically without colliding during swaps.
    for (const p of players) {
      const prev = baseline.players.find(v => v.id === p.id);
      if (prev && (p.profile.AccountID !== prev.profile.AccountID || p.profile.Slot !== prev.profile.Slot)) db.run('UPDATE Players SET Slot=? WHERE PlayerID=?', [-p.id, p.id]);
    }
    // Release renamed identities before inserting a character that reuses an old name.
    for (const p of players) {
      const prev = baseline.players.find(v => v.id === p.id);
      if (!prev || p.profile.FirstName === prev.profile.FirstName && p.profile.LastName === prev.profile.LastName) continue;
      let temporary = `\u0001player-editor:${p.id}`;
      while (rows(db, "SELECT 1 FROM Players WHERE FirstName=? AND LastName=''", [temporary]).length) temporary = '\u0001' + temporary;
      db.run("UPDATE Players SET FirstName=?,LastName='' WHERE PlayerID=?", [temporary, p.id]);
    }
    for (const p of players) {
      const prev = baseline.players.find(v => v.id === p.id);
      if (!prev) {
        // Schema defaults supply timestamps and CurrentMissionID.
        db.run('INSERT INTO Players (AccountID,Slot,FirstName,LastName,NameCheck,HP,XCoordinate,YCoordinate,ZCoordinate,Angle,AppearanceFlag,TutorialFlag,Quests,SkywayLocationFlag,FirstUseFlag) VALUES (?,?,?,?,1,?,?,?,?,130,1,1,?,?,?)', [Number(p.profile.AccountID), Number(p.profile.Slot), String(p.profile.FirstName), String(p.profile.LastName), 925 + 75 * Number(p.profile.Level), Number(p.profile.XCoordinate), Number(p.profile.YCoordinate), Number(p.profile.ZCoordinate), new Uint8Array(128), new Uint8Array(16), new Uint8Array(16)]);
        const id = number(rows(db, 'SELECT last_insert_rowid()')[0][0]);
        if (id < 1 || id > 2147483647) throw new Error('The database has exhausted the server\'s character ID range.');
        ids.set(p.id, id);
        for (const item of characterCreationEquipment(build)) db.run('INSERT INTO Inventory (PlayerID,Slot,ID,Type,Opt,TimeLimit) VALUES (?,?,?,?,1,0)', [id, item.slot, item.id, item.type]);
      } else ids.set(p.id, p.id);
    }
    const resolve = (id: number) => ids.get(id) ?? id;
    for (const p of players) {
      const prev = baseline.players.find(v => v.id === p.id),
        id = resolve(p.id);
      const renamed = prev && (p.profile.FirstName !== prev.profile.FirstName || p.profile.LastName !== prev.profile.LastName);
      const fields = profileFields.filter(f => (f !== 'BankOwnership' || baseline.protocol === 20200109) && (!prev || renamed && (f === 'FirstName' || f === 'LastName') || !same(p.profile[f], prev.profile[f]) || f === 'Slot' && p.profile.AccountID !== prev.profile.AccountID));
      const assignments = fields.map(f => `${f}=?`),
        values: SqlValue[] = fields.map(f => p.profile[f]);
      if (updates.has(p.id)) assignments.push('NameCheck=1');
      for (const [f, column] of [['missions', 'Quests'], ['skyways', 'SkywayLocationFlag']] as const) if (p[f] && !same(p[f], prev?.[f])) {
        assignments.push(`${column}=?`);
        values.push(new Uint8Array(p[f]!));
      }
      if (assignments.length) db.run(`UPDATE Players SET ${assignments.join(',')} WHERE PlayerID=?`, [...values, id]);
      if (p.appearance && !same(p.appearance, prev?.appearance)) {
        const changed = appearanceFields.filter(f => !prev?.appearance || p.appearance![f] !== prev.appearance[f]);
        if (!prev?.appearance) db.run(`INSERT INTO Appearances (PlayerID,${appearanceFields.join(',')}) VALUES (?,${appearanceFields.map(() => '?').join(',')})`, [id, ...appearanceFields.map(f => p.appearance![f])]);else if (changed.length) db.run(`UPDATE Appearances SET ${changed.map(f => `${f}=?`).join(',')} WHERE PlayerID=?`, [...changed.map(f => p.appearance![f]), id]);
      }
      for (const n of prev?.nanos ?? []) if (!p.nanos.some(v => v.id === n.id)) db.run('DELETE FROM Nanos WHERE PlayerID=? AND ID=?', [id, n.id]);
      for (const n of p.nanos) {
        const old = prev?.nanos.find(v => v.id === n.id);
        if (!old) db.run('INSERT INTO Nanos (PlayerID,ID,Skill,Stamina) VALUES (?,?,?,?)', [id, n.id, n.skill, n.stamina]);else if (n.skill !== old.skill) db.run('UPDATE Nanos SET Skill=? WHERE PlayerID=? AND ID=?', [n.skill, id, n.id]);
      }
      const removedTasks = (prev?.tasks ?? []).filter(t => !p.tasks.some(v => v.key === t.key));
      if (removedTasks.length && rows(db, 'SELECT 1 FROM QuestItems WHERE PlayerID=? LIMIT 1', [id]).length) {
        const questItems = new Set<number>();
        for (const task of removedTasks) {
          const related = request.catalog.taskQuestItems?.[task.task];
          if (!related) throw new Error(`Cannot safely clear quest items for task ${task.task}: this build's task cleanup data is missing. Rebuild the site data before exporting mission changes.`);
          for (const item of related) questItems.add(item);
        }
        // Completing, abandoning or restarting a task must not leave its hidden items behind.
        // Never clear the entire inventory: other missions and unknown items may still use it.
        for (const item of questItems) db.run('DELETE FROM QuestItems WHERE PlayerID=? AND ID=?', [id, item]);
      }
      for (const t of removedTasks) db.run('DELETE FROM RunningQuests WHERE PlayerID=? AND rowid=?', [id, t.key]);
      for (const t of p.tasks) if (!prev?.tasks.some(v => v.key === t.key)) {
        const nano = request.catalog.missions.some(m => missionKind(m) === 'nano' && m.task === t.task);
        if (nano) {
          const rowid = String(BigInt(String(rows(db, 'SELECT CAST(COALESCE(MIN(rowid),0) AS TEXT) FROM RunningQuests')[0][0])) - 1n);
          db.run('INSERT INTO RunningQuests (rowid,PlayerID,TaskID,RemainingNPCCount1,RemainingNPCCount2,RemainingNPCCount3) VALUES (?,?,?,?,?,?)', [rowid, id, t.task, ...t.counters]);
        } else db.run('INSERT INTO RunningQuests (PlayerID,TaskID,RemainingNPCCount1,RemainingNPCCount2,RemainingNPCCount3) VALUES (?,?,?,?,?)', [id, t.task, ...t.counters]);
      }
      if (prev && !same(p.tasks, prev.tasks)) {
        const tracked = Number(rows(db, 'SELECT CurrentMissionID FROM Players WHERE PlayerID=?', [id])[0][0]);
        const removed = request.catalog.missions.find(m => m.id === tracked && prev.tasks.some(t => m.tasks.includes(t.task)) && !p.tasks.some(t => m.tasks.includes(t.task)));
        if (removed || !p.tasks.length) db.run('UPDATE Players SET CurrentMissionID=0 WHERE PlayerID=?', [id]);
      }
      if (!same(p.boosters, prev?.boosters)) for (const slot of [9, 10, 11]) {
        const b = p.boosters.find(v => v.slot === slot),
          old = prev?.boosters.find(v => v.slot === slot);
        if (same(b, old)) continue;
        db.run('DELETE FROM Inventory WHERE PlayerID=? AND Slot=?', [id, slot]);
        if (b) db.run('INSERT INTO Inventory (PlayerID,Slot,ID,Type,Opt,TimeLimit) VALUES (?,?,?,7,?,?)', [id, slot, b.id, b.opt, resolveTimeLimit(b.time, exportedAt)]);
      }
      for (const r of prev?.races ?? []) if (!p.races.some(v => v.key === r.key)) db.run('DELETE FROM RaceResults WHERE PlayerID=? AND rowid=?', [id, r.key]);
      for (const r of p.races) {
        const old = prev?.races.find(v => v.key === r.key);
        if (same(r, old)) continue;
        if (old) db.run('UPDATE RaceResults SET EPID=?,Score=?,RingCount=?,Time=?,Timestamp=? WHERE PlayerID=? AND rowid=?', [r.course, r.score, r.rings, r.time, r.timestamp, id, r.key]);else db.run('INSERT INTO RaceResults (PlayerID,EPID,Score,RingCount,Time,Timestamp) VALUES (?,?,?,?,?,?)', [id, r.course, r.score, r.rings, r.time, r.timestamp]);
      }
      for (const c of prev?.codes ?? []) if (!p.codes.includes(c)) db.run('DELETE FROM RedeemedCodes WHERE PlayerID=? AND Code=?', [id, c]);
      for (const c of p.codes) if (!prev?.codes.includes(c)) db.run('INSERT INTO RedeemedCodes (PlayerID,Code) VALUES (?,?)', [id, c]);
    }
    for (const a of request.accounts) {
      const old = baseline.accounts.find(v => v.id === a.id)!;
      const fields: string[] = [],
        values: SqlValue[] = [];
      if (a.selected !== old.selected) {
        fields.push('Selected=?');
        values.push(a.selected);
      }
      if (a.permission !== old.permission) {
        fields.push('AccountLevel=?');
        values.push(a.permission);
      }
      if (fields.length) db.run(`UPDATE Accounts SET ${fields.join(',')} WHERE AccountID=?`, [...values, a.id]);
    }
    // Accounts cascade-delete their characters. Check the actual rows after all
    // moves, and keep deletion in the same transaction as those moves.
    for (const id of deletedAccounts) {
      if (rows(db, 'SELECT 1 FROM Players WHERE AccountID=? LIMIT 1', [id]).length) throw new Error('Cannot delete an account while it still has characters.');
      db.run('DELETE FROM Accounts WHERE AccountID=?', [id]);
    }
    if (request.inventories.length) {
      const adapter = new InventoryDatabase(db, build, items);
      adapter.exportPlayers(request.inventories.map(v => ({
        player: resolve(v.player),
        name: `${finalPlayers.get(v.player)!.profile.FirstName} ${finalPlayers.get(v.player)!.profile.LastName}`.trim(),
        plan: v.plan
      })), false, exportedAt, {
        transaction: false,
        preserveUnknown: true
      });
      db.run('COMMIT');
    } else db.run('COMMIT');
  } catch (error) {
    try {
      db.run('ROLLBACK');
    } catch {/* The disposable export database is discarded by the worker. */}
    throw error;
  }
}

/** Read logical item areas using the file's protocol; retain unknown IDs for conversion reports. */
