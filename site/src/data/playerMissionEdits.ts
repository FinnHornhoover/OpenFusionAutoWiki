import { emptyMissionEdits, markMissionEdits, maskBit, setMaskBit, type EditorCatalog, type EditorPlayer, type EditorTask } from './playerEditor';

const sameTask = (a: EditorTask, b: EditorTask) => a.key === b.key && a.task === b.task && a.counters.every((count, index) => count === b.counters[index]);

/** Record intent at the edit boundary, after automatic Nano/level changes. */
export function trackMissionChanges(before: EditorPlayer, after: EditorPlayer, catalog: EditorCatalog): EditorPlayer {
  const completionIds = new Set<number>(), activeIds = new Set<number>(), removedTaskIds = new Set<number>();
  if (before.missions?.length === 128 && after.missions?.length === 128) for (let id = 1; id <= 1024; id++) {
    if (maskBit(before.missions, id - 1) === maskBit(after.missions, id - 1)) continue;
    completionIds.add(id);
    if (maskBit(after.missions, id - 1) && catalog.missions.some(mission => mission.id === id)) activeIds.add(id);
  }
  for (const task of before.tasks) if (!after.tasks.some(value => sameTask(task, value))) {
    const mission = catalog.missions.find(mission => mission.tasks.includes(task.task));
    if (mission) activeIds.add(mission.id); else removedTaskIds.add(task.task);
  }
  for (const task of after.tasks) if (!before.tasks.some(value => sameTask(task, value))) {
    const mission = catalog.missions.find(mission => mission.tasks.includes(task.task));
    if (mission) {
      activeIds.add(mission.id);
      // Starting a mission also expresses that it should be incomplete.
      completionIds.add(mission.id);
    }
  }
  return completionIds.size || activeIds.size || removedTaskIds.size ? markMissionEdits(after, { completionIds: [...completionIds], activeIds: [...activeIds], removedTaskIds: [...removedTaskIds] }) : after;
}

/** Destination progress is authoritative unless the user edited that mission. */
export function prepareMissionExport(document: Pick<EditorPlayer, 'missions' | 'tasks' | 'missionEdits'>, target: EditorPlayer, catalog: EditorCatalog): { missions: number[] | null; tasks: EditorTask[]; warnings: string[] } {
  const edits = document.missionEdits ?? emptyMissionEdits(), warnings: string[] = [];
  if (!edits.resetAll && !edits.completionIds.length && !edits.activeIds.length && !edits.removedTaskIds.length) return { missions: target.missions, tasks: target.tasks, warnings };
  let missions = target.missions;
  if (edits.resetAll) missions = document.missions;
  else if (edits.completionIds.length) {
    if (target.missions?.length === 128 && document.missions?.length === 128) {
      missions = [...target.missions];
      for (const id of edits.completionIds) missions = setMaskBit(missions, id - 1, maskBit(document.missions, id - 1));
    } else warnings.push('Mission completion changes skipped: the destination or editor completion data is unavailable.');
  }
  const activeIds = new Set(edits.activeIds);
  for (const id of edits.completionIds) if (maskBit(document.missions, id - 1)) activeIds.add(id);
  const removed = new Set(edits.removedTaskIds);
  const missionFor = (task: EditorTask) => catalog.missions.find(mission => mission.tasks.includes(task.task));
  const tasks = edits.resetAll ? [] : target.tasks.filter(task => !removed.has(task.task) && !activeIds.has(missionFor(task)?.id ?? 0));
  for (const task of document.tasks) {
    const mission = missionFor(task);
    if (!edits.resetAll && (!mission || !activeIds.has(mission.id))) continue;
    if (!mission?.task) { warnings.push(`Task ${task.task}: unknown mission; not started.`); continue; }
    if (maskBit(missions, mission.id - 1)) continue;
    const existing = task.key.startsWith('new:') ? undefined : target.tasks.find(value => value.task === task.task && JSON.stringify(value.counters) === JSON.stringify(task.counters));
    if (existing) { tasks.push(existing); continue; }
    if (mission.task !== task.task || JSON.stringify(mission.counters) !== JSON.stringify(task.counters)) warnings.push(`${mission.name}: edited active mission restarted at its start task.`);
    tasks.push({ key: `new-task-${tasks.length}`, task: mission.task, counters: [...mission.counters] });
  }
  return { missions, tasks, warnings };
}
