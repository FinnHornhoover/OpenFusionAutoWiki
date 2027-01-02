import type { Area, CodeIndexEntry, InfectedZone, Mission, MissionIndexEntry, Nano, PlayerStatsRow } from './types';
import type { EditorCatalog, EditorMission } from './playerEditor';
import { loadChunk } from './useEntity';
import { classifyMissionOrigins } from './playerMissionOrigins';
import { buildFamilyForBuild } from './buildFamily';
export interface EditorPosition {
  name: string;
  area: string;
  x: number;
  y: number;
  z: number;
}
export interface PlayerEditorData {
  catalog: EditorCatalog;
  playerStats: PlayerStatsRow[];
  nanos: Nano[];
  codes: CodeIndexEntry[];
  racingCourses: InfectedZone[];
  areas: Area[];
  positions: EditorPosition[];
  transport: {
    kind: 'scamper' | 'woosh' | 'skyway';
    id: number;
    name: string;
  }[];
}
export async function loadPlayerEditorData(build: string): Promise<PlayerEditorData> {
  const get = async <T,>(path: string): Promise<T> => {
    const response = await fetch(`/data/${build}/${path}`);
    if (!response.ok) throw new Error(`Could not load ${path}.`);
    return response.json();
  };
  const [index, nanos, areaBucket, courseBucket, codes, playerStats] = await Promise.all([get<MissionIndexEntry[]>('index/missions.json'), loadChunk(build, 'nanos', 0), loadChunk(build, 'areas', 0), loadChunk(build, 'infected-zones', 0), get<CodeIndexEntry[]>('index/codes.json'), get<PlayerStatsRow[]>('index/player-stats.json')]);
  const courses = (Object.values(courseBucket) as InfectedZone[]).sort((a, b) => a.name.localeCompare(b.name));
  const chunks = await Promise.all([...new Set(index.map(m => Math.floor(m.id / 250)))].map(c => loadChunk(build, 'missions', c)));
  const missions = chunks.flatMap(c => Object.values(c) as Mission[]);
  const areas = Object.values(areaBucket) as Area[];
  const origins = classifyMissionOrigins(missions, areas);
  // Generated task order is progression order. No later-task selection is exposed.
  const entries: EditorMission[] = missions.map(m => {
    const task = m.tasks.find(t => t.state === 'SuccessTask' || !t.state);
    return {
      id: m.id,
      kind: m.type === 'Guide' ? 'guide' : m.type === 'Nano' ? 'nano' : 'world',
      origin: origins.get(m.id) ?? 'general',
      name: m.name,
      icon: (m.startNPC ?? m.journalNPC)?.icon,
      task: task?.id ?? 0,
      tasks: m.tasks.map(t => t.id),
      counters: [0, 1, 2].map(i => task?.monsterRequirements[i]?.killCount ?? 0),
      nano: Boolean(m.rewards.nano),
      level: m.level,
      requiredMissions: m.requiredMissions.map(required => Number(required.id))
    };
  });
  const positions = areas.flatMap(area => area.npcs.filter(n => n.instanceID === 0 && n.showOnMap && n.points.length <= 1).map(n => ({
    name: n.ref.name,
    area: area.id,
    x: n.x,
    y: n.y,
    z: n.z
  })));
  const nanoList = Object.values(nanos) as Nano[];
  const academy = buildFamilyForBuild(build) === 'academy-beta';
  const mandatory = academy ? [] : Object.values(await loadChunk('beta-20100104', 'nanos', 0)) as Nano[];
  // New generated editor metadata preserves raw objective array positions and registration IDs.
  const response = await fetch(`/data/${build}/player-editor.json`);
  const extra = response.ok ? (await response.json()) as {
    missions?: {
      id: number;
      task: number;
      counters: number[];
      nano: boolean;
    }[];
    taskQuestItems?: EditorCatalog['taskQuestItems'];
    appearance?: EditorCatalog['appearance'];
    nanoIds?: Record<number, number>;
    transport?: PlayerEditorData['transport'];
  } : null;
  if (extra?.missions) for (const entry of entries) {
    const raw = extra.missions.find(v => v.id === entry.id);
    if (raw) {
      entry.task = raw.task;
      entry.counters = raw.counters;
      entry.nano = raw.nano;
    } else entry.task = 0;
  } else for (const entry of entries) entry.task = 0; // Never guess a canonical task/counter array from display-only data.
  return {
    playerStats,
    catalog: {
      courses: courses.filter(c => c.inGame).map(c => ({
        id: c.id,
        name: c.name
      })),
      appearance: extra?.appearance,
      taskQuestItems: extra?.taskQuestItems,
      missions: entries,
      nanos: nanoList.map(n => ({
        id: n.id,
        databaseId: extra?.nanoIds?.[n.id],
        skills: n.powers.map(p => p.skillId),
        // Buttercup is exempt from Academy level requirements in the editor.
        level: academy && n.name === 'Buttercup' ? 1 : mandatory.find(base => base.id === n.id && base.obtainable !== false)?.awardLevel ?? n.awardLevel,
        missions: n.missionsRewarding.map(m => Number(m.id)),
        available: n.obtainable !== false,
        mandatory: mandatory.some(base => base.id === n.id && base.obtainable !== false) && n.obtainable !== false
      }))
    },
    nanos: nanoList,
    codes: codes.slice().sort((a, b) => a.code.localeCompare(b.code)),
    racingCourses: courses,
    areas,
    positions,
    transport: extra?.transport ?? []
  };
}
export function editorSpawn(data: PlayerEditorData, build: string): EditorPosition | undefined {
  const academy = buildFamilyForBuild(build) === 'academy-beta';
  const area = academy ? 'sector-v-the-suburbs' : 'sector-v-the-future';
  return data.positions.find(p => p.area === area && p.name === 'Computress') ?? data.positions.find(p => p.area === area) ?? data.positions[0];
}
