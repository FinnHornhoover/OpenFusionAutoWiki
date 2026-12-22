import type { InventorySortRequest } from '../data/inventorySortClient';
import type { ObjectiveScore, ObjectiveWeights } from './inventorySortObjective';
import type { PlannerState } from '../data/inventoryPlanner';

export interface ObjectiveComparisonRequest extends InventorySortRequest { weights: ObjectiveWeights; iterations: number; seed: number }
export interface ObjectiveComparisonEntry { name: string; state: PlannerState; duration: number; score: ObjectiveScore; evaluated?: number }
export type ObjectiveComparisonResponse = { entries: ObjectiveComparisonEntry[] } | { error: string };

export function compareInventoryObjectives(request: ObjectiveComparisonRequest, signal: AbortSignal): Promise<ObjectiveComparisonEntry[]> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Comparison canceled.', 'AbortError')); return; }
    const worker = new Worker(new URL('./inventorySortObjective.worker.ts', import.meta.url), { type: 'module' });
    const close = () => { signal.removeEventListener('abort', cancel); worker.terminate(); };
    const cancel = () => { close(); reject(new DOMException('Comparison canceled.', 'AbortError')); };
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = ({ data }: MessageEvent<ObjectiveComparisonResponse>) => { close(); if ('error' in data) reject(new Error(data.error)); else resolve(data.entries); };
    worker.onerror = () => { close(); reject(new Error('Could not run the comparison.')); };
    worker.onmessageerror = () => { close(); reject(new Error('Could not read comparison results.')); };
    try { worker.postMessage(request); } catch (error) { close(); reject(error); }
  });
}
