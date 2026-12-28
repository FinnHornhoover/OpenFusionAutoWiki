import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { InventoryDatabase } from '../data/inventoryDatabase';
import type { InventoryDatabaseRequest, InventoryDatabaseResponse, InventoryDatabaseResult } from '../data/inventoryDatabaseProtocol';

const worker = self as unknown as { onmessage: ((event: MessageEvent<InventoryDatabaseRequest>) => void) | null;
  postMessage: (response: InventoryDatabaseResponse, transfer?: Transferable[]) => void };
let database: InventoryDatabase | null = null;
let sqlite: ReturnType<typeof initSqlJs> | null = null;
let queue = Promise.resolve();

worker.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      let result: InventoryDatabaseResult;
      if (data.type === 'open') {
        database?.close(); database = null;
        const header = new TextDecoder().decode(new Uint8Array(data.bytes, 0, Math.min(16, data.bytes.byteLength)));
        if (header !== 'SQLite format 3\0') throw new Error('Choose a valid SQLite server database file.');
        sqlite ??= initSqlJs({ locateFile: () => wasmUrl, useOldExtensionFunctions: false }).catch(error => { sqlite = null; throw error; });
        const SQL = await sqlite, db = new SQL.Database(new Uint8Array(data.bytes));
        try { database = new InventoryDatabase(db, data.build, data.items); } catch (error) { db.close(); throw error; }
        result = database.info;
      } else {
        if (!database) throw new Error('Select a server database first.');
        if (data.type === 'search') result = database.searchPlayers(data.query);
        else if (data.type === 'match') result = database.matchPlayers(data.names);
        else if (data.type === 'import-many') result = database.importPlayers(data.players);
        else if (data.type === 'export-many') result = database.exportPlayers(data.characters, data.unlockBanks).slice().buffer as ArrayBuffer;
        else if (data.type === 'import') result = database.importPlayer(data.player);
        else result = database.exportPlayer(data.player, data.plan, data.unlockBanks).slice().buffer as ArrayBuffer;
      }
      worker.postMessage({ requestId: data.requestId, result }, result instanceof ArrayBuffer ? [result] : []);
    } catch (error) {
      worker.postMessage({ requestId: data.requestId, error: error instanceof Error ? error.message : 'Could not process this database.' });
    }
  });
};
