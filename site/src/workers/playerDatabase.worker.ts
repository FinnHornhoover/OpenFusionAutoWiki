import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { readPlayerDatabase, writePlayerDatabase } from '../data/playerDatabase';
import { type DatabaseItem } from '../data/inventoryDatabase';
import type { EditorExport, EditorSnapshot } from '../data/playerEditor';
export type PlayerDatabaseAction = {
  type: 'open';
  bytes: ArrayBuffer;
} | {
  type: 'export';
  request: EditorExport;
  build: string;
  items: DatabaseItem[];
};
let sqlite: ReturnType<typeof initSqlJs> | undefined;
let source: Uint8Array | undefined, baseline: EditorSnapshot | undefined;
let queue = Promise.resolve();
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<PlayerDatabaseAction & {
    requestId: number;
  }>) => void) | null;
  postMessage: (data: unknown, transfer?: Transferable[]) => void;
};
worker.onmessage = ({
  data
}) => {
  queue = queue.then(async () => {
    try {
      sqlite ??= initSqlJs({
        locateFile: () => wasmUrl,
        useOldExtensionFunctions: false
      }).catch(error => {
        sqlite = undefined;
        throw error;
      });
      const SQL = await sqlite;
      let result: unknown;
      if (data.type === 'open') {
        const bytes = new Uint8Array(data.bytes);
        if (new TextDecoder().decode(bytes.subarray(0, 16)) !== 'SQLite format 3\0') throw new Error('Choose a SQLite server database.');
        const db = new SQL.Database(bytes);
        try {
          const next = readPlayerDatabase(db);
          source = bytes;
          baseline = next;
          result = next;
        } finally {
          db.close();
        }
      } else {
        if (!source || !baseline) throw new Error('Open a server database first.');
        const db = new SQL.Database(source);
        try {
          {
            writePlayerDatabase(db, baseline, data.request, data.build, data.items);
            result = db.export().slice().buffer;
          }
        } finally {
          db.close();
        }
      }
      worker.postMessage({
        requestId: data.requestId,
        result
      }, result instanceof ArrayBuffer ? [result] : []);
    } catch (error) {
      worker.postMessage({
        requestId: data.requestId,
        error: error instanceof Error ? error.message : 'Could not process player data.'
      });
    }
  });
};
