import type { DatabaseCharacterMatch, DatabaseExportCharacter, DatabaseItem, DatabasePlayer, InventoryDatabaseInfo } from './inventoryDatabase';
import type { InventoryDatabaseAction, InventoryDatabaseResponse, InventoryDatabaseResult } from './inventoryDatabaseProtocol';
import type { ImportedPlannerCharacter } from './inventoryCharacters';
import type { PlannerState } from './inventoryPlanner';

export class InventoryDatabaseClient {
  private readonly worker = new Worker(new URL('../workers/inventoryDatabase.worker.ts', import.meta.url), { type: 'module' });
  private sequence = 0;
  private closed = false;
  private readonly pending = new Map<number, { resolve: (value: InventoryDatabaseResult) => void; reject: (error: Error) => void }>();

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<InventoryDatabaseResponse>) => {
      const pending = this.pending.get(data.requestId); if (!pending) return;
      this.pending.delete(data.requestId);
      if ('error' in data) pending.reject(new Error(data.error)); else pending.resolve(data.result);
    };
    this.worker.onerror = () => this.close(new Error('Could not start SQLite. Reload the page and try again.'));
    this.worker.onmessageerror = () => this.close(new Error('Could not read the SQLite worker response.'));
  }

  private request<T extends InventoryDatabaseResult>(action: InventoryDatabaseAction, transfer: Transferable[] = []): Promise<T> {
    if (this.closed) return Promise.reject(new Error('The database has been closed. Select it again.'));
    return new Promise<T>((resolve, reject) => {
      const requestId = ++this.sequence;
      this.pending.set(requestId, { resolve: value => resolve(value as T), reject });
      try { this.worker.postMessage({ ...action, requestId }, transfer); }
      catch (error) { this.pending.delete(requestId); reject(error); }
    });
  }

  async open(file: File, build: string, items: DatabaseItem[]): Promise<InventoryDatabaseInfo> {
    if (file.size > 128 * 1024 * 1024) throw new Error('Database files must be smaller than 128 MB.');
    const bytes = await file.arrayBuffer();
    return this.request<InventoryDatabaseInfo>({ type: 'open', bytes, build, items }, [bytes]);
  }
  search(query: string): Promise<DatabasePlayer[]> { return this.request({ type: 'search', query }); }
  matchPlayers(names: string[]): Promise<DatabaseCharacterMatch[]> { return this.request({ type: 'match', names }); }
  importPlayers(players: number[]): Promise<ImportedPlannerCharacter[]> { return this.request({ type: 'import-many', players }); }
  exportPlayers(characters: DatabaseExportCharacter[], unlockBanks: boolean): Promise<ArrayBuffer> { return this.request({ type: 'export-many', characters, unlockBanks }); }
  importPlayer(player: number): Promise<PlannerState> { return this.request({ type: 'import', player }); }
  exportPlayer(player: number, plan: PlannerState, unlockBanks: boolean): Promise<ArrayBuffer> { return this.request({ type: 'export', player, plan, unlockBanks }); }
  close(error = new Error('Database operation canceled.')): void {
    if (this.closed) return;
    this.closed = true; this.worker.terminate();
    this.pending.forEach(pending => pending.reject(error)); this.pending.clear();
  }
}
