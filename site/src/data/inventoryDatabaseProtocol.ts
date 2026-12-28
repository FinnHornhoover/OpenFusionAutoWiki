import type { DatabaseCharacterMatch, DatabaseExportCharacter, DatabaseItem, DatabasePlayer, InventoryDatabaseInfo } from './inventoryDatabase';
import type { ImportedPlannerCharacter } from './inventoryCharacters';
import type { PlannerState } from './inventoryPlanner';

export type InventoryDatabaseAction =
  | { type: 'open'; bytes: ArrayBuffer; build: string; items: DatabaseItem[] }
  | { type: 'search'; query: string }
  | { type: 'import'; player: number }
  | { type: 'match'; names: string[] }
  | { type: 'import-many'; players: number[] }
  | { type: 'export-many'; characters: DatabaseExportCharacter[]; unlockBanks: boolean }
  | { type: 'export'; player: number; plan: PlannerState; unlockBanks: boolean };
export type InventoryDatabaseRequest = InventoryDatabaseAction & { requestId: number };
export type InventoryDatabaseResult = InventoryDatabaseInfo | DatabasePlayer[] | DatabaseCharacterMatch[] | ImportedPlannerCharacter[] | PlannerState | ArrayBuffer;
export type InventoryDatabaseResponse = { requestId: number } & ({ result: InventoryDatabaseResult } | { error: string });
