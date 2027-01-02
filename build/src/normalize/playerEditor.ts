import AdmZip from 'adm-zip';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_OUT } from '../paths.js';
interface Task {
  m_iHTaskID: number;
  m_iHMissionID: number;
  m_iCSUNumToKill: number[];
  m_iSTNanoID: number;
  m_iSUItem?: number[];
  m_iCSUItemID?: number[];
  m_iSTItemID?: number[];
  m_iFItemID?: number[];
}
interface RawMission {
  ID: number;
  TaskOrder?: number[];
}
interface AppearanceTable {
  m_pItemData: {
    m_iItemNumber: number;
    m_iItemName: number;
  }[];
  m_pItemStringData: {
    m_strName: string;
  }[];
}
interface Route {
  InGame?: boolean;
  MoveTypeID?: number;
  NPCType?: { Name?: string };
  StartLocation?: {
    ID: number;
    Name: string;
    AreaZone?: string;
  };
  Transportations?: Record<string, {
    ID: number;
    Name: string;
    AreaZone?: string;
  }>;
}
/** Small editor-specific lookups; raw objective positions must not be inferred from display lists. */
export async function normalizePlayerEditor(zipPath: string, slug: string): Promise<void> {
  const zip = new AdmZip(zipPath);
  const read = <T,>(path: string): T | null => {
    const entry = zip.getEntry(path);
    return entry ? JSON.parse(entry.getData().toString('utf8')) as T : null;
  };
  const xdt = read<{
    m_pMissionTable: {
      m_pMissionData: Task[];
    };
    m_pFaceItemTable: AppearanceTable;
    m_pHeadItemTable: AppearanceTable;
    m_pNanoTable: { m_pNanoData: { m_iNanoNumber: number }[] };
  }>('xdt.json');
  const raw = read<Record<string, RawMission>>('info/mission_info.json');
  if (!raw || !xdt) return;
  const tasks = new Map(xdt.m_pMissionTable.m_pMissionData.map(t => [t.m_iHTaskID, t]));
  const missions = Object.values(raw).flatMap(m => {
    const task = tasks.get(m.TaskOrder?.[0] ?? 0);
    return task && task.m_iHMissionID === m.ID ? [{
      id: m.ID,
      task: task.m_iHTaskID,
      counters: task.m_iCSUNumToKill,
      nano: task.m_iSTNanoID !== 0
    }] : [];
  });
  const routes = read<Record<string, Route>>('info/transportation_info.json') ?? {};
  const locations = new Map<string, {
    kind: 'scamper' | 'woosh' | 'skyway';
    id: number;
    name: string;
  }>();
  for (const r of Object.values(routes)) {
    if (r.InGame === false || r.MoveTypeID !== 1 && r.MoveTypeID !== 2) continue;
    const kind = r.MoveTypeID === 2 ? 'skyway' : slug === 'retrobution' && /woosh/i.test(r.NPCType?.Name ?? '') ? 'woosh' : 'scamper';
    for (const loc of [r.StartLocation, ...Object.values(r.Transportations ?? {})]) if (loc && loc.ID > 0 && loc.ID <= (kind === 'skyway' ? 127 : 31) && loc.AreaZone && loc.AreaZone !== 'Unknown - Unknown') locations.set(`${kind}:${loc.ID}`, {
      kind,
      id: loc.ID,
      name: loc.AreaZone && loc.AreaZone !== 'Unknown - Unknown' ? loc.AreaZone : loc.Name || `${kind === 'scamper' ? 'SCAMPER' : kind === 'woosh' ? 'WOOSH' : 'Skyway'} ${loc.ID}`
    });
  }
  const choices = (table: AppearanceTable, face: boolean) => table.m_pItemData.filter(r => r.m_iItemNumber > 0 && (face || r.m_iItemNumber !== 24)).map(r => ({
    id: r.m_iItemNumber,
    name: table.m_pItemStringData[r.m_iItemName]?.m_strName ?? String(r.m_iItemNumber),
    gender: face ? r.m_iItemNumber <= 5 || r.m_iItemNumber > 10 && r.m_iItemNumber % 2 === 1 ? 1 : 2 : r.m_iItemNumber <= 23 ? 1 : 2
  }));
  const appearance = {
    faces: choices(xdt.m_pFaceItemTable, true),
    hairstyles: choices(xdt.m_pHeadItemTable, false)
  };
  const dir = join(DATA_OUT, slug);
  await mkdir(dir, {
    recursive: true
  });
  await writeFile(join(dir, 'player-editor.json'), JSON.stringify({
    missions,
    nanoIds: Object.fromEntries(xdt.m_pNanoTable.m_pNanoData.flatMap((nano, index) => nano.m_iNanoNumber > 0 ? [[nano.m_iNanoNumber, index]] : [])),
    // Keep raw task IDs, including failure branches absent from the display catalog.
    taskQuestItems: Object.fromEntries([...tasks.values()].map(task => [task.m_iHTaskID,
      [...new Set([...(task.m_iSUItem ?? []), ...(task.m_iCSUItemID ?? []), ...(task.m_iSTItemID ?? []), ...(task.m_iFItemID ?? [])].filter(id => id > 0))]
    ])),
    appearance,
    transport: [...locations.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id - b.id)
  }));
}
