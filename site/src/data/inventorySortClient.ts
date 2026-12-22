import type { PlannerContainer, PlannerState } from './inventoryPlanner';
import type { InventorySortOptions, SortItem } from './inventorySort';
import type { InventoryGroups } from './inventorySortGroups';

export interface InventorySortRequest {
  state: PlannerState;
  containers: PlannerContainer[];
  items: SortItem[];
  groups: InventoryGroups;
  options: InventorySortOptions;
  area: string;
}
export type InventorySortResponse = { state: PlannerState } | { error: string };

/** One cancellable job per worker; a failed or canceled search never changes the editor. */
export function sortInventoryInWorker(request: InventorySortRequest, signal: AbortSignal): Promise<PlannerState> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Sorting canceled.', 'AbortError')); return; }
    const worker = new Worker(new URL('../workers/inventorySort.worker.ts', import.meta.url), { type: 'module' });
    const close = () => { signal.removeEventListener('abort', cancel); worker.terminate(); };
    const cancel = () => { close(); reject(new DOMException('Sorting canceled.', 'AbortError')); };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }: MessageEvent<InventorySortResponse>) => {
      close(); if ('error' in data) reject(new Error(data.error)); else resolve(data.state);
    };
    worker.onerror = () => { close(); reject(new Error('Could not run the sorter. Try again.')); };
    worker.onmessageerror = () => { close(); reject(new Error('Could not read the sorting result. Try again.')); };
    try { worker.postMessage(request); } catch (error) { close(); reject(error); }
  });
}
