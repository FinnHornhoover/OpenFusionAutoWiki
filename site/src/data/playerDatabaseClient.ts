import type { PlayerDatabaseAction } from '../workers/playerDatabase.worker';
import type { DatabaseItem } from './inventoryDatabase';
import type { EditorExport, EditorSnapshot } from './playerEditor';
export class PlayerDatabaseClient {
  private worker = new Worker(new URL('../workers/playerDatabase.worker.ts', import.meta.url), {
    type: 'module'
  });
  private next = 0;
  private pending = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
  }>();
  private closed = false;
  constructor() {
    this.worker.onmessage = ({
      data
    }: MessageEvent<{
      requestId: number;
      error?: string;
      result?: unknown;
    }>) => {
      const request = this.pending.get(data.requestId);
      if (!request) return;
      this.pending.delete(data.requestId);
      if (data.error) request.reject(new Error(data.error));else request.resolve(data.result);
    };
    this.worker.onerror = () => this.close(new Error('SQLite could not start. Reload the page and try again.'));
    this.worker.onmessageerror = () => this.close(new Error('Could not read the SQLite response.'));
  }
  private request<T>(action: PlayerDatabaseAction, transfer: Transferable[] = []): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Select the database again.'));
    return new Promise<T>((resolve, reject) => {
      const requestId = ++this.next;
      this.pending.set(requestId, {
        resolve: result => resolve(result as T),
        reject
      });
      try {
        this.worker.postMessage({
          ...action,
          requestId
        }, transfer);
      } catch (error) {
        this.pending.delete(requestId);
        reject(error);
      }
    });
  }
  async open(file: File): Promise<EditorSnapshot> {
    if (file.size > 128 * 1024 * 1024) throw new Error('Choose a database smaller than 128 MB.');
    const bytes = await file.arrayBuffer();
    return this.request({
      type: 'open',
      bytes
    }, [bytes]);
  }
  export(request: EditorExport, build: string, items: DatabaseItem[]): Promise<ArrayBuffer> {
    return this.request({
      type: 'export',
      request,
      build,
      items
    });
  }
  close(error = new Error('Database closed.')): void {
    this.closed = true;
    this.worker.terminate();
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}
