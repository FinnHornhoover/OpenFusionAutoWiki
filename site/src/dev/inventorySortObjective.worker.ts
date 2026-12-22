import { sortInventoryPlan } from '../data/inventorySort';
import { sortInventoryPlan as greedy } from './inventorySortGreedy';
import { createInventoryObjective } from './inventorySortObjective';
import type { ObjectiveComparisonRequest, ObjectiveComparisonResponse, ObjectiveComparisonEntry } from './inventorySortObjectiveClient';

const worker = self as unknown as { onmessage: ((event: MessageEvent<ObjectiveComparisonRequest>) => void) | null; postMessage: (data: ObjectiveComparisonResponse) => void };
worker.onmessage = ({ data }) => {
  try {
    const { state, containers, groups, options, area, weights, iterations, seed } = data, items = new Map(data.items.map(item => [item.id, item]));
    const preparationStarted = performance.now();
    const problem = createInventoryObjective(state, containers, items, groups, options, area), preparationMs = performance.now() - preparationStarted;
    const entries: ObjectiveComparisonEntry[] = [];
    for (const [name, sort] of [['Greedy (previous)', greedy], ['Bounded search', sortInventoryPlan]] as const) {
      const start = performance.now(), plan = sort(state, containers, items, groups, options, area);
      entries.push({ name, state: plan, duration: performance.now() - start, score: problem.scoreState(plan, weights) });
    }
    const start = performance.now(), result = problem.optimize(weights, iterations, seed, entries.map(entry => entry.state));
    entries.push({ name: 'Weighted search', state: result.state, duration: performance.now() - start + preparationMs + entries.reduce((sum, entry) => sum + entry.duration, 0), score: result.score, evaluated: result.evaluated });
    worker.postMessage({ entries });
  } catch (error) { worker.postMessage({ error: error instanceof Error ? error.message : 'Could not compare sorters.' }); }
};
