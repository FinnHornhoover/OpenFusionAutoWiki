import { maskBit, type EditorCatalog, type EditorMission, type EditorPlayer, type EditorTask } from './playerEditor';

export const missionSlotGroups = [
  { kind: 'nano', label: 'Nano Mission', capacity: 1 },
  { kind: 'guide', label: 'Guide Mission', capacity: 1 },
  { kind: 'world', label: 'World Missions', capacity: 4 }
] as const;
export type MissionKind = typeof missionSlotGroups[number]['kind'];
export type MissionSlots = Record<MissionKind, EditorTask[]>;
export function missionKind(mission?: EditorMission): MissionKind {
  return mission?.kind ?? (mission?.nano ? 'nano' : 'world');
}
export function activeMissionSlots(tasks: readonly EditorTask[], catalog: EditorCatalog): MissionSlots {
  const byTask = new Map(catalog.missions.flatMap(m => m.tasks.map(task => [task, m] as const)));
  const slots: MissionSlots = { nano: [], guide: [], world: [] };
  for (const task of tasks) slots[missionKind(byTask.get(task.task))].push(task);
  return slots;
}
export function canStartMission(player: EditorPlayer, mission: EditorMission, slots: MissionSlots): boolean {
  const group = missionSlotGroups.find(group => group.kind === missionKind(mission))!;
  return player.missions?.length === 128 && Boolean(mission.task) && !maskBit(player.missions, mission.id - 1)
    && mission.level <= Number(player.profile.Level) && player.tasks.length < 6
    && slots[group.kind].length < group.capacity
    && !player.tasks.some(task => mission.tasks.includes(task.task));
}
