import { combinedAppearance, defaultItemMetadata, encodeTimeLimit, itemInteger, parseTimeLimit, restoreItemMetadata, sameItemMetadata, type PlannerItemMetadata } from './inventoryItemMetadata';

export interface PlannerContainer { id: string; name: string; columns: number; size: number }
export interface PlannerCharacter { id: string; name: string; slots: Record<string, (string | null)[]>; slotMetadata?: Record<string, (PlannerItemMetadata | null)[]> }
export interface PlannerState { staging: string[]; stagingOffsets?: number[]; slots: Record<string, (string | null)[]>; slotMetadata?: Record<string, (PlannerItemMetadata | null)[]>; characters?: PlannerCharacter[]; archivedCharacters?: PlannerCharacter[]; activeCharacterId?: string; nextCharacterNumber?: number }
export interface PlannerSelection { area: string; indices: number[]; anchor: number }
export interface StagingLane { id: string; name: string; indices: number[]; cells: (number | null)[] }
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

export function plannerSlotLocation(area: string, index: number): { area: string; index: number } | undefined {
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
    const location = plannerSlotLocation(area, index);
    return location ? state.slots[location.area][location.index] ?? null : null;
  });
}

export function plannerItemMetadata(state: PlannerState, area: string, index: number, items?: ReadonlyMap<string, unknown>, build = ''): PlannerItemMetadata | undefined {
  if (area === 'staging') return undefined;
  const location = plannerSlotLocation(area, index);
  const id = location && state.slots[location.area]?.[location.index];
  return id && location ? state.slotMetadata?.[location.area]?.[location.index] ?? defaultItemMetadata(id, items, build) : undefined;
}

export function plannerAppearanceId(state: PlannerState, area: string, index: number): string | null {
  if (area === 'staging') return state.staging[index] ?? null;
  const location = plannerSlotLocation(area, index);
  const id = location && state.slots[location.area]?.[location.index];
  return id && location ? combinedAppearance(id, state.slotMetadata?.[location.area]?.[location.index]?.opt ?? 1) ?? id : null;
}

export function editPlannerItem(state: PlannerState, area: string, index: number, metadata: PlannerItemMetadata, itemId?: string): PlannerState {
  const location = plannerSlotLocation(area, index);
  const currentId = location && state.slots[location.area]?.[location.index];
  if (area === 'staging' || !location || !currentId || !restoreItemMetadata(metadata)) return state;
  const nextId = itemId ?? currentId;
  if (!/^\d+-\d+$/.test(nextId) || nextId.split('-')[0] !== currentId.split('-')[0]) return state;
  const values = [...(state.slotMetadata?.[location.area] ?? state.slots[location.area].map(() => null))];
  values[location.index] = metadata;
  const slots = nextId === currentId ? state.slots : { ...state.slots,
    [location.area]: state.slots[location.area].map((id, slot) => slot === location.index ? nextId : id) };
  return { ...state, slots, slotMetadata: { ...state.slotMetadata, [location.area]: values } };
}

/** Restore complete item instances from a layout sorted by appearance, retaining duplicate order. */
export function reorderPlannerItems(state: PlannerState, layout: PlannerState['slots'], areas: readonly string[]): PlannerState {
  const queues = new Map<string, { values: { id: string; metadata: PlannerItemMetadata | null }[]; index: number }>();
  areas.forEach((area) => state.slots[area].forEach((id, index) => {
    if (!id) return;
    const appearance = plannerAppearanceId(state, area, index)!;
    let queue = queues.get(appearance);
    if (!queue) { queue = { values: [], index: 0 }; queues.set(appearance, queue); }
    queue.values.push({ id, metadata: state.slotMetadata?.[area]?.[index] ?? null });
  }));
  const slots = { ...state.slots }, slotMetadata = state.slotMetadata && { ...state.slotMetadata };
  areas.forEach((area) => {
    const instances = layout[area].map((appearance) => {
      if (!appearance) return null;
      const queue = queues.get(appearance)!;
      return queue.values[queue.index++];
    });
    slots[area] = instances.map((instance) => instance?.id ?? null);
    if (slotMetadata) slotMetadata[area] = instances.map((instance) => instance?.metadata ?? null);
  });
  return { ...state, slots, ...(slotMetadata ? { slotMetadata } : {}) };
}

export function clearPlannerAreas(state: PlannerState, areas: readonly string[]): PlannerState {
  const slots = { ...state.slots }, slotMetadata = state.slotMetadata && { ...state.slotMetadata };
  for (const area of areas) {
    slots[area] = state.slots[area].map(() => null);
    if (slotMetadata) slotMetadata[area] = slots[area].map(() => null);
  }
  return { ...state, slots, ...(slotMetadata ? { slotMetadata } : {}) };
}

function fitsWornSlot(index: number, id: string): boolean {
  return plannerWornSlots[index]?.typeId === Number(id.split('-')[0]);
}

// Bound persisted cell coordinates, including positions imported from CSV.
const MAX_STAGING_OFFSET = 100_000;

export function plannerStagingLanes(staging: readonly string[], items: ReadonlyMap<string, { typeId: number }>, offsets?: readonly number[]): StagingLane[] {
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
  const lanes = types.map(({ id, name }) => ({ id, name, indices: [] as number[], cells: [] as (number | null)[] }));
  const byType = new Map(types.map(({ type }, index) => [type, lanes[index]]));
  const occupied = new Map(lanes.map((lane) => [lane.id, new Map<number, number>()]));
  const occupiedPositions = new Set<number>();
  staging.forEach((id, index) => {
    const type = items.get(id)?.typeId ?? Number(id.split('-')[0]);
    const lane = byType.get(type) ?? lanes[lanes.length - 1], cells = occupied.get(lane.id)!;
    let position = offsets?.[index] ?? -1;
    if (!Number.isSafeInteger(position) || position < 0 || position > MAX_STAGING_OFFSET || cells.has(position)) {
      position = 0;
      while (cells.has(position)) position++;
    }
    cells.set(position, index); occupiedPositions.add(position);
  });
  // Close only gaps shared by every lane; individual lane padding stays aligned.
  const positions = [...occupiedPositions].sort((a, b) => a - b);
  lanes.forEach((lane) => {
    const cells = occupied.get(lane.id)!;
    if (!cells.size) return;
    lane.cells = positions.map((position) => cells.get(position) ?? null);
    lane.indices = lane.cells.filter((index): index is number => index !== null);
  });
  return lanes.filter((lane) => lane.indices.length > 0);
}

function stagingCellOffsets(staging: readonly string[], items: ReadonlyMap<string, { typeId: number }>, saved?: readonly number[]): number[] {
  const offsets = Array<number>(staging.length);
  plannerStagingLanes(staging, items, saved).forEach((lane) => lane.cells.forEach((index, position) => {
    if (index !== null) offsets[index] = position;
  }));
  return offsets;
}

export function addStagingItems(state: PlannerState, ids: readonly string[], items: ReadonlyMap<string, { typeId: number }>): PlannerState {
  if (!ids.length) return state;
  const added = stagingCellOffsets(ids, items), height = Math.max(...added) + 1;
  const previous = stagingCellOffsets(state.staging, items, state.stagingOffsets);
  return { ...state, staging: [...ids, ...state.staging], stagingOffsets: [...added, ...previous.map((position) => position + height)] };
}

/** Move along the shared staging axis, retaining item lanes and multi-lane spacing. */
export function placeStagingSelection(state: PlannerState, selection: PlannerSelection, laneId: string, position: number,
  items: ReadonlyMap<string, { typeId: number }>, insert = false): PlannerState | null {
  if (selection.area !== 'staging' || !Number.isSafeInteger(position) || position < 0 || position > MAX_STAGING_OFFSET) return null;
  const lanes = plannerStagingLanes(state.staging, items, state.stagingOffsets), lane = lanes.find((entry) => entry.id === laneId);
  const selected = new Set(selection.indices.filter((index) => state.staging[index]));
  if (!lane || !selected.size || !lane.indices.some((index) => selected.has(index))) return null;
  const selectedLanes = lanes.filter((entry) => entry.indices.some((index) => selected.has(index)));
  const offsets = stagingCellOffsets(state.staging, items, state.stagingOffsets);
  const indices = selectedLanes.flatMap((entry) => entry.indices.filter((index) => selected.has(index)));
  if (insert && selectedLanes.length > 1) {
    if (position > lane.cells.length) return null;
    const start = Math.min(...indices.map((index) => offsets[index]));
    const width = Math.max(...indices.map((index) => offsets[index])) - start + 1;
    for (const entry of selectedLanes) for (const index of entry.indices) {
      const target = selected.has(index) ? position + offsets[index] - start : offsets[index] >= position ? offsets[index] + width : offsets[index];
      if (target > MAX_STAGING_OFFSET) return null;
    }
    for (const entry of selectedLanes) for (const index of entry.indices) {
      if (selected.has(index)) offsets[index] = position + offsets[index] - start;
      else if (offsets[index] >= position) offsets[index] += width;
    }
  } else if (insert) {
    if (position > lane.cells.length) return null;
    const cells = lane.cells.filter((index) => index === null || !selected.has(index));
    const target = position - indices.filter((index) => offsets[index] < position).length;
    cells.splice(target, 0, ...indices);
    cells.forEach((index, offset) => { if (index !== null) offsets[index] = offset; });
  } else {
    const anchor = selected.has(selection.anchor) ? selection.anchor : indices[0], delta = position - offsets[anchor];
    for (const entry of selectedLanes) {
      const occupied = new Set(entry.indices.filter((index) => !selected.has(index)).map((index) => offsets[index]));
      if (entry.indices.some((index) => selected.has(index) && (offsets[index] + delta < 0 || offsets[index] + delta > MAX_STAGING_OFFSET || occupied.has(offsets[index] + delta)))) return null;
    }
    indices.forEach((index) => { offsets[index] += delta; });
  }
  return { ...state, stagingOffsets: stagingCellOffsets(state.staging, items, offsets) };
}

export function plannerStagingPositions(lanes: readonly StagingLane[], layout: 'horizontal' | 'vertical'): Map<number, PlannerPoint> {
  return new Map(lanes.flatMap((lane, laneIndex) => (lane.cells ?? lane.indices).flatMap((index, position) => index === null ? [] : [[index, {
    x: layout === 'vertical' ? laneIndex : position,
    y: layout === 'vertical' ? position : laneIndex,
  }] as const])));
}

export function samePlannerState(a: PlannerState, b: PlannerState, items: ReadonlyMap<string, { typeId: number }>): boolean {
  if (a === b) return true;
  if (a.characters || b.characters) {
    if (!a.characters || !b.characters || a.characters.length !== b.characters.length) return false;
    if (a.characters.some((character, index) => {
      const other = b.characters![index];
      if (character.id !== other.id || character.name !== other.name) return true;
      const first = character.id === a.activeCharacterId ? a : character;
      const second = other.id === b.activeCharacterId ? b : other;
      return !samePlannerState({ staging: [], slots: first.slots, slotMetadata: first.slotMetadata },
        { staging: [], slots: second.slots, slotMetadata: second.slotMetadata }, items);
    })) return false;
    return samePlannerState({ staging: a.staging, stagingOffsets: a.stagingOffsets, slots: {} },
      { staging: b.staging, stagingOffsets: b.stagingOffsets, slots: {} }, items);
  }
  if (a.staging.length !== b.staging.length) return false;
  const areas = Object.keys(a.slots);
  if (areas.length !== Object.keys(b.slots).length || areas.some((area) => {
    const other = b.slots[area];
    return !other || a.slots[area].length !== other.length || a.slots[area].some((id, index) => id !== other[index]
      || id !== null && !sameItemMetadata(plannerItemMetadata(a, area, index, items, 'gold' in a.slots ? 'retrobution' : '')!, plannerItemMetadata(b, area, index, items, 'gold' in b.slots ? 'retrobution' : '')!));
  })) return false;
  if (a.stagingOffsets === b.stagingOffsets && a.staging.every((id, index) => id === b.staging[index])) return true;
  // Interleaving between different type lanes is invisible; only order within a lane matters.
  const first = plannerStagingLanes(a.staging, items, a.stagingOffsets), second = plannerStagingLanes(b.staging, items, b.stagingOffsets);
  return first.length === second.length && first.every((lane, index) => {
    const other = second[index];
    return lane.id === other.id && lane.cells.length === other.cells.length
      && lane.cells.every((item, position) => (item === null ? null : a.staging[item]) === (other.cells[position] === null ? null : b.staging[other.cells[position]!]));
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
    ...(build === 'retrobution' ? ['Gold', 'Emerald', 'Ruby', 'Sapphire'].map((name) => ({
      id: name.toLowerCase(), name: `${name} Bank`, columns: 6, size: 200,
    })) : []),
  ];
}

export function emptyPlan(containers: PlannerContainer[]): PlannerState {
  return { staging: [], slots: Object.fromEntries(containers.map((c) => [c.id, Array<string | null>(c.size).fill(null)])) };
}

export function plannerStorageTargets(containers: readonly PlannerContainer[], area: string): PlannerContainer[] {
  const storage = containers.filter((container) => container.id !== 'equipment');
  return area === 'all'
    ? [...storage.filter((container) => container.id !== 'inventory'), ...storage.filter((container) => container.id === 'inventory')]
    : storage.filter((container) => container.id === area);
}

export function moveStagingItems(state: PlannerState, containers: readonly PlannerContainer[], area: string, items: ReadonlyMap<string, { typeId: number }>, selectedIndices?: readonly number[], build = ''): PlannerState {
  // Use the visible lane order, retaining each lane's item order in either layout.
  const selected = new Set(selectedIndices?.filter((index) => state.staging[index]));
  const indices = plannerStagingLanes(state.staging, items, state.stagingOffsets).flatMap((lane) => lane.indices)
    .filter((index) => !selected.size || selected.has(index));
  const slots = { ...state.slots };
  const slotMetadata = { ...state.slotMetadata };
  let moved = 0;
  for (const container of plannerStorageTargets(containers, area)) {
    if (moved === indices.length) break;
    const values = [...state.slots[container.id]];
    const metadata = [...(state.slotMetadata?.[container.id] ?? values.map(() => null))];
    const before = moved;
    for (let index = 0; index < values.length && moved < indices.length; index++) {
      if (values[index] === null) {
        values[index] = state.staging[indices[moved++]];
        metadata[index] = defaultItemMetadata(values[index]!, items, build);
      }
    }
    if (moved > before) { slots[container.id] = values; slotMetadata[container.id] = metadata; }
  }
  if (!moved) return state;
  const placed = new Set(indices.slice(0, moved));
  const offsets = stagingCellOffsets(state.staging, items, state.stagingOffsets);
  const staging = state.staging.filter((_, index) => !placed.has(index));
  return { ...state, slots, slotMetadata, staging, stagingOffsets: stagingCellOffsets(staging, items, offsets.filter((_, index) => !placed.has(index))) };
}

export function restorePlan(value: unknown, containers: PlannerContainer[], items?: ReadonlyMap<string, unknown>, build = ''): PlannerState {
  const empty = emptyPlan(containers);
  if (!value || typeof value !== 'object') return empty;
  const saved = value as Partial<PlannerState>;
  const itemId = (v: unknown): v is string => typeof v === 'string' && /^\d+-\d+$/.test(v);
  const entries = Array.isArray(saved.staging) ? saved.staging.map((id, index) => ({ id, offset: saved.stagingOffsets?.[index] ?? NaN })).filter((entry) => itemId(entry.id)) : [];
  const staging = entries.map((entry) => entry.id);
  const restored: PlannerState = {
    staging,
    ...(Array.isArray(saved.stagingOffsets) ? { stagingOffsets: stagingCellOffsets(staging, new Map(), entries.map((entry) => entry.offset)) } : {}),
    slots: Object.fromEntries(containers.map((c) => [c.id, empty.slots[c.id].map((_, i) => {
      const id = saved.slots?.[c.id]?.[i];
      return itemId(id) && (c.id !== 'equipment' || fitsWornSlot(i, id)) ? id : null;
    })])),
  };
  const slotMetadata: NonNullable<PlannerState['slotMetadata']> = {};
  for (const container of containers) {
    const values = restored.slots[container.id].map((id, index) => id ? restoreItemMetadata(saved.slotMetadata?.[container.id]?.[index])
      ?? (items ? defaultItemMetadata(id, items, build) : null) : null);
    if (values.some(Boolean)) slotMetadata[container.id] = values;
  }
  if (Object.keys(slotMetadata).length) restored.slotMetadata = slotMetadata;
  return restored;
}

export function removeSelection(state: PlannerState, selection: PlannerSelection): PlannerState {
  const indices = new Set(selection.indices);
  if (selection.area === 'staging') {
    const offsets = stagingCellOffsets(state.staging, new Map(), state.stagingOffsets);
    const staging = state.staging.filter((_, i) => !indices.has(i));
    return { ...state, staging, stagingOffsets: stagingCellOffsets(staging, new Map(), offsets.filter((_, i) => !indices.has(i))) };
  }
  const slots = { ...state.slots };
  const slotMetadata = state.slotMetadata && { ...state.slotMetadata };
  indices.forEach((index) => {
    const location = plannerSlotLocation(selection.area, index);
    if (!location) return;
    if (slots[location.area] === state.slots[location.area]) slots[location.area] = [...slots[location.area]];
    slots[location.area][location.index] = null;
    if (slotMetadata?.[location.area]) {
      if (slotMetadata[location.area] === state.slotMetadata![location.area]) slotMetadata[location.area] = [...slotMetadata[location.area]];
      slotMetadata[location.area][location.index] = null;
    }
  });
  return { ...state, slots, ...(slotMetadata ? { slotMetadata } : {}) };
}

/** Move fitting offsets; grid moves retain displaced items, and staging stores plain appearances. */
export function placeSelection(state: PlannerState, selection: PlannerSelection, target: string, index: number, containers: PlannerContainer[], stagingPositions?: ReadonlyMap<number, PlannerPoint>, items?: ReadonlyMap<string, unknown>, build = ''): PlannerState | null {
  const source = plannerAreaItems(state, selection.area);
  if (!source) return null;
  const indices = [...new Set(selection.indices)].filter((i) => source[i]).sort((a, b) => a - b);
  if (!indices.length) return null;
  if (target === 'staging') {
    if (selection.area !== 'staging') {
      const ids = indices.map((from) => plannerAppearanceId(state, selection.area, from)!);
      return addStagingItems(removeSelection(state, { ...selection, indices }), ids, new Map());
    }
    const lanes = plannerStagingLanes(state.staging, new Map(), state.stagingOffsets);
    const anchor = indices.includes(selection.anchor) ? selection.anchor : indices[0];
    const lane = lanes.find((entry) => entry.indices.includes(anchor));
    if (!lane) return null;
    const offsets = stagingCellOffsets(state.staging, new Map(), state.stagingOffsets);
    const position = index === state.staging.length ? lane.cells.length : offsets[index];
    return placeStagingSelection(state, selection, lane.id, position, new Map(), true);
  }
  const canvas: PlannerContainer = { id: plannerInventoryCanvas, name: 'Inventory', columns: 6, size: 60 };
  const destination = target === plannerInventoryCanvas ? canvas : containers.find((c) => c.id === target);
  const origin = selection.area === plannerInventoryCanvas ? canvas : containers.find((c) => c.id === selection.area);
  if (!destination || !origin && selection.area !== 'staging') return null;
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
    const location = plannerSlotLocation(target, to);
    return location && (location.area !== 'equipment' || fitsWornSlot(location.index, source[from]!));
  });
  if (!fitted.length || new Set(fitted.map(({ to }) => to)).size !== fitted.length) return null;
  const slots = { ...state.slots };
  const slotMetadata = { ...state.slotMetadata };
  // Capture appearances before overwriting occupied slots. Staging intentionally drops metadata.
  const displacedToStaging = origin ? [] : fitted.flatMap(({ to }) => {
    const id = plannerAppearanceId(state, target, to);
    return id ? [id] : [];
  });
  const key = (location: { area: string; index: number }) => `${location.area}:${location.index}`;
  const write = (location: { area: string; index: number }, id: string | null, metadata: PlannerItemMetadata | null = null) => {
    if (slots[location.area] === state.slots[location.area]) slots[location.area] = [...slots[location.area]];
    slots[location.area][location.index] = id;
    if (slotMetadata[location.area] === state.slotMetadata?.[location.area] || !slotMetadata[location.area]) slotMetadata[location.area] = [...(slotMetadata[location.area] ?? slots[location.area].map(() => null))];
    slotMetadata[location.area][location.index] = metadata;
  };
  if (origin) {
    const origins = fitted.map(({ from }) => plannerSlotLocation(origin.id, from)!);
    const destinations = fitted.map(({ to }) => plannerSlotLocation(target, to)!);
    origins.forEach((location) => write(location, null));
    const displaced = destinations.flatMap((location) => {
      const id = slots[location.area][location.index];
      return id ? [{ id, metadata: slotMetadata[location.area]?.[location.index] ?? defaultItemMetadata(id, items, build) }] : [];
    });
    const destinationKeys = new Set(destinations.map(key));
    const vacancies = origins.filter((location) => !destinationKeys.has(key(location)));
    displaced.forEach(({ id, metadata }, i) => write(vacancies[i], id, metadata));
  }
  fitted.forEach(({ from, to }) => write(plannerSlotLocation(target, to)!, source[from]!,
    origin ? plannerItemMetadata(state, selection.area, from, items, build)! : defaultItemMetadata(source[from]!, items, build)));
  // A swap out of a worn slot must not leave an incompatible displaced item in it.
  if (slots.equipment?.some((id, i) => id !== null && !fitsWornSlot(i, id))) return null;
  const next = { ...state, slots, slotMetadata };
  if (origin) return next;
  // Remove only successful placements before prepending swapped items: their new indices differ.
  const remaining = removeSelection(next, { ...selection, indices: fitted.map(({ from }) => from) });
  return addStagingItems(remaining, displacedToStaging, new Map());
}

export function planCsv(state: PlannerState, containers: PlannerContainer[], build: string, items: ReadonlyMap<string, { name: string }>): string {
  const quote = (value: string | number): string => {
    const text = String(value);
    // Prevent spreadsheet formulas in item names supplied by future data builds.
    return `"${(typeof value === 'string' ? text.replace(/^[=+@\-\t\r]/, "'$&") : text).replaceAll('"', '""')}"`;
  };
  const rows: (string | number)[][] = [['Build', 'Container', 'Slot', 'Row', 'Column', 'Item ID', 'Item name', 'Opt', 'TimeLimit']];
  for (const container of containers) {
    state.slots[container.id].forEach((id, i) => rows.push([
      build, container.name, i + 1, Math.floor(i / container.columns) + 1, i % container.columns + 1, id ?? '', id ? items.get(id)?.name ?? id : '',
      id ? plannerItemMetadata(state, container.id, i, items, build)!.opt : '',
      id ? encodeTimeLimit(plannerItemMetadata(state, container.id, i, items, build)!.timeLimit) : '',
    ]));
  }
  const stagingLanes = plannerStagingLanes(state.staging, new Map(), state.stagingOffsets);
  const offsets = stagingCellOffsets(state.staging, new Map(), state.stagingOffsets);
  const laneIndices = new Map(stagingLanes.flatMap((lane, index) => lane.indices.map((item) => [item, index + 1] as const)));
  state.staging.forEach((id, i) => rows.push([build, 'Staging', i + 1, offsets[i] + 1, laneIndices.get(i)!, id, items.get(id)?.name ?? id, '', '']));
  return '\uFEFF' + rows.map((row) => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

export function csvRows(text: string): string[][] {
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
  const offsets = new Map<number, number>();
  const stagingCells = new Set<string>();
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
    const metadataCell = (name: string) => columns.has(name) ? cell(name) : '';
    const opt = metadataCell('opt'), timeLimit = metadataCell('timelimit');
    if ((!container || !id) && (opt || timeLimit)) fail('Item metadata requires a filled worn, inventory or bank slot.');
    if (container) {
      next.slots[container.id][slot - 1] = id || null;
      if (id) {
        const metadata = defaultItemMetadata(id, items, build);
        if (opt) {
          if (!/^-?\d+$/.test(opt) || !itemInteger(Number(opt))) fail('Opt must be a 32-bit integer.');
          metadata.opt = Number(opt);
        }
        if (timeLimit) {
          try { metadata.timeLimit = parseTimeLimit(timeLimit); }
          catch (error) { fail(error instanceof Error ? error.message : 'Invalid TimeLimit.'); }
        }
        next.slotMetadata ??= {};
        next.slotMetadata[container.id] ??= next.slots[container.id].map(() => null);
        next.slotMetadata[container.id][slot - 1] = metadata;
      }
    }
    else if (id) {
      staging.set(slot, id);
      if (columns.has('row') && cell('row')) {
        const row = Number(cell('row'));
        if (!/^\d+$/.test(cell('row')) || !Number.isSafeInteger(row) || row < 1 || row > MAX_STAGING_OFFSET + 1) fail('Invalid staging row.');
        const type = Number(id.split('-')[0]);
        const lane = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10].includes(type) ? type : -1;
        const cellKey = `${lane}:${row}`;
        if (stagingCells.has(cellKey)) fail('Duplicate staging position.');
        stagingCells.add(cellKey); offsets.set(slot, row - 1);
      }
    }
  });
  const entries = [...staging].sort(([a], [b]) => a - b);
  next.staging = entries.map(([, id]) => id);
  if (offsets.size) next.stagingOffsets = stagingCellOffsets(next.staging, new Map(), entries.map(([slot]) => offsets.get(slot) ?? NaN));
  return next;
}
