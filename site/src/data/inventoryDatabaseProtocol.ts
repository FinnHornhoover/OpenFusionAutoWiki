import type { DatabaseItem, DatabasePlayer, InventoryDatabaseInfo } from './inventoryDatabase';
import type { PlannerState } from './inventoryPlanner';

export type InventoryDatabaseAction =
  | { type: 'open'; bytes: ArrayBuffer; build: string; items: DatabaseItem[] }
  | { type: 'search'; query: string }
  | { type: 'import'; player: number }
  | { type: 'export'; player: number; plan: PlannerState; unlockBanks: boolean };
export type InventoryDatabaseRequest = InventoryDatabaseAction & { requestId: number };
export type InventoryDatabaseResult = InventoryDatabaseInfo | DatabasePlayer[] | PlannerState | ArrayBuffer;
export type InventoryDatabaseResponse = { requestId: number } & ({ result: InventoryDatabaseResult } | { error: string });
