import type { EditorMission } from './playerEditor';
import { missionKind, missionSlotGroups } from './playerMissionSlots';
import type { Area, Mission } from './types';

type MissionOrigin = NonNullable<EditorMission['origin']>;
const originOrder: Record<MissionOrigin, number> = { academy: 0, future: 1, general: 2 };

/** Prefer actual start locations; journal NPCs locate missions assigned without a giver. */
export function classifyMissionOrigins(missions: readonly Mission[], areas: readonly Area[]): Map<number, MissionOrigin> {
  const starts = new Map<number, Set<MissionOrigin>>(), npcs = new Map<number, Set<MissionOrigin>>();
  const remember = (map: Map<number, Set<MissionOrigin>>, id: number, origin: MissionOrigin) => {
    if (!map.has(id)) map.set(id, new Set());
    map.get(id)!.add(origin);
  };
  for (const area of areas) {
    const zone = area.zoneName.trim().toLowerCase();
    const origin: MissionOrigin = zone === 'training' ? 'academy' : zone === 'the future' || zone === 'future' ? 'future' : 'general';
    for (const mission of area.missionsStarting) remember(starts, Number(mission.id), origin);
    for (const npc of area.npcs) remember(npcs, Number(npc.ref.id), origin);
  }
  return new Map(missions.map(mission => {
    const giver = mission.startNPC ?? mission.journalNPC;
    const locations = starts.get(mission.id) ?? (giver ? npcs.get(Number(giver.id)) : undefined);
    // Training shares NPCs with other zones; only its level 0–3 missions are Academy missions.
    const origin = mission.level <= 3 && locations?.has('academy') ? 'academy' : locations?.has('future') ? 'future' : 'general';
    return [mission.id, origin];
  }));
}

export function compareEditorMissions(a: EditorMission, b: EditorMission): number {
  return originOrder[a.origin ?? 'general'] - originOrder[b.origin ?? 'general']
    || a.level - b.level
    || missionSlotGroups.findIndex(group => group.kind === missionKind(a)) - missionSlotGroups.findIndex(group => group.kind === missionKind(b))
    || a.name.localeCompare(b.name) || a.id - b.id;
}

export function missionOriginLabel(mission: EditorMission): string {
  return mission.origin === 'academy' ? 'Academy' : mission.origin === 'future' ? 'Future' : '';
}
