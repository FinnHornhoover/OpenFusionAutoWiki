import { sortInventoryPlan } from '../data/inventorySort';
import type { InventorySortRequest, InventorySortResponse } from '../data/inventorySortClient';

const worker = self as unknown as { onmessage: ((event: MessageEvent<InventorySortRequest>) => void) | null;
  postMessage: (response: InventorySortResponse) => void };
worker.onmessage = ({ data }) => {
  try {
    const state = sortInventoryPlan(data.state, data.containers, new Map(data.items.map((item) => [item.id, item])), data.groups, data.options, data.area);
    worker.postMessage({ state });
  } catch (error) { worker.postMessage({ error: error instanceof Error ? error.message : 'Could not sort these items.' }); }
};
