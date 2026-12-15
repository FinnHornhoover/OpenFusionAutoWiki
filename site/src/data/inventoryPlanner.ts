export interface PlannerContainer { id: string; name: string; columns: number; size: number }
export interface PlannerState { staging: string[]; slots: Record<string, (string | null)[]> }
export interface PlannerSelection { area: string; indices: number[]; anchor: number }
export interface StagingLane { id: string; name: string; indices: number[] }
export interface PlannerPoint { x: number; y: number }

// OpenFusion EQUIP_SLOT_* order; active booster effects are not worn-item slots.
export const plannerWornSlots = [
  { name: 'Weapon 1', typeId: 0 },
  { name: 'Shirt', typeId: 1 },
  { name: 'Pants', typeId: 2 },
  { name: 'Shoes', typeId: 3 },
  { name: 'Hat', typeId: 4 },
  { name: 'Glasses', typeId: 5 },
  { name: 'Back', typeId: 6 },
  { name: 'Weapon 2', typeId: 0 },
  { name: 'Vehicle', typeId: 10 },
] as const;

// Keep saved/CSV slot IDs stable while arranging the worn column for display.
export const plannerWornOrder: readonly number[] = [4, 5, 6, 1, 2, 3, 0, 7, 8];
export const plannerInventoryCanvas = 'inventory-canvas';

function slotLocation(area: string, index: number): { area: string; index: number } | undefined {
  if (area !== plannerInventoryCanvas) return { area, index };
  const column = index % 6, row = Math.floor(index / 6);
  if (column) return { area: 'inventory', index: row * 5 + column - 1 };
  const worn = plannerWornOrder[row];
  return worn === undefined ? undefined : { area: 'equipment', index: worn };
}

export function plannerAreaItems(state: PlannerState, area: string): (string | null)[] {
  if (area === 'staging') return state.staging;
  if (area !== plannerInventoryCanvas) return state.slots[area];
  return Array.from({ length: 60 }, (_, index) => {
    const location = slotLocation(area, index);
    return location ? state.slots[location.area][location.index] ?? null : null;
  });
}

function fitsWornSlot(index: number, id: string): boolean {
  return plannerWornSlots[index]?.typeId === Number(id.split('-')[0]);
}

export function plannerStagingLanes(staging: readonly string[], items: ReadonlyMap<string, { typeId: number }>): StagingLane[] {
  const types = [
    { id: 'shirts', name: 'Shirts', type: 1 },
    { id: 'pants', name: 'Pants', type: 2 },
    { id: 'shoes', name: 'Shoes', type: 3 },
    { id: 'hats', name: 'Hats', type: 4 },
    { id: 'glasses', name: 'Glasses', type: 5 },
    { id: 'back', name: 'Back', type: 6 },
    { id: 'weapons', name: 'Weapons', type: 0 },
    { id: 'vehicles', name: 'Vehicles', type: 10 },
    { id: 'general', name: 'General', type: 7 },
    { id: 'crates', name: 'Crates', type: 9 },
    { id: 'other', name: 'Other', type: -1 },
  ];
  const lanes = types.map(({ id, name }) => ({ id, name, indices: [] as number[] }));
  const byType = new Map(types.map(({ type }, index) => [type, lanes[index]]));
  staging.forEach((id, index) => {
    const type = items.get(id)?.typeId ?? Number(id.split('-')[0]);
    (byType.get(type) ?? lanes[lanes.length - 1]).indices.push(index);
  });
  return lanes.filter((lane) => lane.indices.length > 0);
}

export function plannerStagingPositions(lanes: readonly StagingLane[], layout: 'horizontal' | 'vertical'): Map<number, PlannerPoint> {
  return new Map(lanes.flatMap((lane, laneIndex) => lane.indices.map((index, position) => [index, {
    x: layout === 'vertical' ? laneIndex : position,
    y: layout === 'vertical' ? position : laneIndex,
  }] as const)));
}

export function samePlannerState(a: PlannerState, b: PlannerState, items: ReadonlyMap<string, { typeId: number }>): boolean {
  if (a === b) return true;
  if (a.staging.length !== b.staging.length) return false;
  const areas = Object.keys(a.slots);
  if (areas.length !== Object.keys(b.slots).length || areas.some((area) => {
    const other = b.slots[area];
    return !other || a.slots[area].length !== other.length || a.slots[area].some((id, index) => id !== other[index]);
  })) return false;
  if (a.staging.every((id, index) => id === b.staging[index])) return true;
  // Interleaving between different type lanes is invisible; only order within a lane matters.
  const first = plannerStagingLanes(a.staging, items), second = plannerStagingLanes(b.staging, items);
  return first.length === second.length && first.every((lane, index) => {
    const other = second[index];
    return lane.id === other.id && lane.indices.length === other.indices.length
      && lane.indices.every((item, position) => a.staging[item] === b.staging[other.indices[position]]);
  });
}

export function plannerContainers(build: string): PlannerContainer[] {
  // OpenFusion src/structs/{0104,0728,1013}.hpp: ABANK_COUNT is 119/200/200.
  // Retrobution src/structs/retro.hpp uses 200 for each of its five banks.
  const date = /\d{8}/.exec(build)?.[0];
  const bankSize = build === 'retrobution' || (date && date >= '20100728') ? 200 : 119;
  return [
    { id: 'inventory', name: 'Inventory', columns: 5, size: 50 },
    { id: 'equipment', name: 'Worn', columns: 1, size: plannerWornSlots.length },
    { id: 'bank', name: 'Bank', columns: 6, size: bankSize },
    ...(build === 'retrobution' ? ['Gold', 'Sapphire', 'Emerald', 'Ruby'].map((name) => ({
      id: name.toLowerCase(), name: `${name} Bank`, columns: 6, size: 200,
    })) : []),
  ];
}

export function emptyPlan(containers: PlannerContainer[]): PlannerState {
  return { staging: [], slots: Object.fromEntries(containers.map((c) => [c.id, Array<string | null>(c.size).fill(null)])) };
}

export function restorePlan(value: unknown, containers: PlannerContainer[]): PlannerState {
  const empty = emptyPlan(containers);
  if (!value || typeof value !== 'object') return empty;
  const saved = value as Partial<PlannerState>;
  const itemId = (v: unknown): v is string => typeof v === 'string' && /^\d+-\d+$/.test(v);
  return {
    staging: Array.isArray(saved.staging) ? saved.staging.filter(itemId) : [],
    slots: Object.fromEntries(containers.map((c) => [c.id, empty.slots[c.id].map((_, i) => {
      const id = saved.slots?.[c.id]?.[i];
      return itemId(id) && (c.id !== 'equipment' || fitsWornSlot(i, id)) ? id : null;
    })])),
  };
}

export function removeSelection(state: PlannerState, selection: PlannerSelection): PlannerState {
  const indices = new Set(selection.indices);
  if (selection.area === 'staging') return { ...state, staging: state.staging.filter((_, i) => !indices.has(i)) };
  const slots = { ...state.slots };
  indices.forEach((index) => {
    const location = slotLocation(selection.area, index);
    if (!location) return;
    if (slots[location.area] === state.slots[location.area]) slots[location.area] = [...slots[location.area]];
    slots[location.area][location.index] = null;
  });
  return { ...state, slots };
}

/** Place fitting offsets; staging copies, while grid moves retain displaced items. */
export function placeSelection(state: PlannerState, selection: PlannerSelection, target: string, index: number, containers: PlannerContainer[], stagingPositions?: ReadonlyMap<number, PlannerPoint>): PlannerState | null {
  const source = plannerAreaItems(state, selection.area);
  const indices = [...new Set(selection.indices)].filter((i) => source[i]).sort((a, b) => a - b);
  if (!indices.length) return null;
  if (target === 'staging') {
    if (selection.area !== 'staging') return null;
    const remaining = state.staging.filter((_, i) => !indices.includes(i));
    const insert = index - indices.filter((i) => i < index).length;
    remaining.splice(insert, 0, ...indices.map((i) => source[i]!));
    return { ...state, staging: remaining };
  }
  const canvas: PlannerContainer = { id: plannerInventoryCanvas, name: 'Inventory', columns: 6, size: 60 };
  const destination = target === plannerInventoryCanvas ? canvas : containers.find((c) => c.id === target)!;
  const origin = selection.area === plannerInventoryCanvas ? canvas : containers.find((c) => c.id === selection.area);
  const anchor = indices.includes(selection.anchor) ? selection.anchor : indices[0];
  const pointFor = (i: number): PlannerPoint | undefined => {
    if (origin?.id === 'equipment') return { x: 0, y: plannerWornOrder.indexOf(i) };
    if (origin) return { x: i % origin.columns, y: Math.floor(i / origin.columns) };
    return stagingPositions ? stagingPositions.get(i) : { x: indices.indexOf(i), y: 0 };
  };
  const anchorPoint = pointFor(anchor);
  if (!anchorPoint) return null;
  if (!origin && stagingPositions && indices.some((i) => !stagingPositions.has(i))) return null;
  const positions = indices.map((i) => {
    const point = pointFor(i);
    if (!point) return -1;
    const col = index % destination.columns + point.x - anchorPoint.x;
    const row = (target === 'equipment' ? plannerWornOrder.indexOf(index) : Math.floor(index / destination.columns)) + point.y - anchorPoint.y;
    if (col < 0 || col >= destination.columns || row < 0) return -1;
    return target === 'equipment' ? plannerWornOrder[row] ?? -1 : row * destination.columns + col;
  });
  const fitted = indices.map((from, i) => ({ from, to: positions[i] })).filter(({ from, to }) => {
    if (to < 0 || to >= destination.size) return false;
    const location = slotLocation(target, to);
    return location && (location.area !== 'equipment' || fitsWornSlot(location.index, source[from]!));
  });
  if (!fitted.length || new Set(fitted.map(({ to }) => to)).size !== fitted.length) return null;
  const slots = { ...state.slots };
  const key = (location: { area: string; index: number }) => `${location.area}:${location.index}`;
  const write = (location: { area: string; index: number }, id: string | null) => {
    if (slots[location.area] === state.slots[location.area]) slots[location.area] = [...slots[location.area]];
    slots[location.area][location.index] = id;
  };
  if (origin) {
    const origins = fitted.map(({ from }) => slotLocation(origin.id, from)!);
    const destinations = fitted.map(({ to }) => slotLocation(target, to)!);
    origins.forEach((location) => write(location, null));
    const displaced = destinations.map((location) => slots[location.area][location.index]).filter((id): id is string => id !== null);
    const destinationKeys = new Set(destinations.map(key));
    const vacancies = origins.filter((location) => !destinationKeys.has(key(location)));
    displaced.forEach((id, i) => write(vacancies[i], id));
  }
  fitted.forEach(({ from, to }) => write(slotLocation(target, to)!, source[from]!));
  // A swap out of a worn slot must not leave an incompatible displaced item in it.
  if (slots.equipment?.some((id, i) => id !== null && !fitsWornSlot(i, id))) return null;
  return { ...state, slots };
}

export function planCsv(state: PlannerState, containers: PlannerContainer[], build: string, items: ReadonlyMap<string, { name: string }>): string {
  const quote = (value: string | number): string => {
    const text = String(value);
    // Prevent spreadsheet formulas in item names supplied by future data builds.
    return `"${text.replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`;
  };
  const rows: (string | number)[][] = [['Build', 'Container', 'Slot', 'Row', 'Column', 'Item ID', 'Item name']];
  for (const container of containers) {
    state.slots[container.id].forEach((id, i) => rows.push([
      build, container.name, i + 1, Math.floor(i / container.columns) + 1, i % container.columns + 1, id ?? '', id ? items.get(id)?.name ?? id : '',
    ]));
  }
  state.staging.forEach((id, i) => rows.push([build, 'Staging', i + 1, '', '', id, items.get(id)?.name ?? id]));
  return '\uFEFF' + rows.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, closedQuote = false;
  const endField = () => { row.push(field); field = ''; closedQuote = false; };
  const endRow = () => {
    endField();
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
    row = [];
  };
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i++) {
    const character = source[i];
    if (quoted) {
      if (character !== '"') field += character;
      else if (source[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closedQuote = true; }
    } else if (character === ',') endField();
    else if (character === '\r' || character === '\n') {
      endRow();
      if (character === '\r' && source[i + 1] === '\n') i++;
    } else if (closedQuote) {
      if (character !== ' ' && character !== '\t') throw new Error('Invalid CSV quoting.');
    } else if (character === '"') {
      if (field !== '') throw new Error('Invalid CSV quoting.');
      quoted = true;
    } else field += character;
  }
  if (quoted) throw new Error('Unclosed quote in CSV.');
  if (row.length || field !== '' || closedQuote) endRow();
  return rows;
}

/** Validate the complete import before replacing the plan; Slot is authoritative. */
export function importPlanCsv(text: string, containers: PlannerContainer[], build: string, items: ReadonlyMap<string, unknown>): PlannerState {
  const [header, ...rows] = csvRows(text);
  if (!header) throw new Error('CSV is empty.');
  const names = header.map((name) => name.trim().toLowerCase());
  const columns = new Map(names.map((name, index) => [name, index]));
  if (columns.size !== names.length) throw new Error('CSV has duplicate column names.');
  if (!['build', 'container', 'slot', 'item id'].every((name) => columns.has(name))) {
    throw new Error('CSV requires Build, Container, Slot, and Item ID columns.');
  }
  if (!rows.length) throw new Error('CSV contains no inventory rows.');
  const next = emptyPlan(containers);
  const byName = new Map(containers.map((container) => [container.name.toLowerCase(), container]));
  const seen = new Set<string>();
  const staging = new Map<number, string>();
  rows.forEach((row, index) => {
    const fail = (message: string): never => { throw new Error(`CSV row ${index + 2}: ${message}`); };
    if (row.length !== header.length) fail('Incorrect number of columns.');
    const cell = (name: string) => row[columns.get(name)!].trim();
    if (cell('build') !== build) fail(`Build must be ${build}.`);
    const name = cell('container').toLowerCase();
    const container = byName.get(name);
    if (!container && name !== 'staging') fail('Unknown inventory, worn items, or bank.');
    const slot = Number(cell('slot'));
    if (!/^\d+$/.test(cell('slot')) || !Number.isSafeInteger(slot) || slot < 1 || (container && slot > container.size)) {
      fail('Slot is outside the container capacity.');
    }
    const key = `${name}:${slot}`;
    if (seen.has(key)) fail('Duplicate slot.');
    seen.add(key);
    const id = cell('item id');
    if (id && (!/^\d+-\d+$/.test(id) || !items.has(id))) fail(`Unknown item ID: ${id}.`);
    if (id && container?.id === 'equipment' && !fitsWornSlot(slot - 1, id)) fail(`Item does not fit the ${plannerWornSlots[slot - 1].name} slot.`);
    if (container) next.slots[container.id][slot - 1] = id || null;
    else if (id) staging.set(slot, id);
  });
  next.staging = [...staging].sort(([a], [b]) => a - b).map(([, id]) => id);
  return next;
}
