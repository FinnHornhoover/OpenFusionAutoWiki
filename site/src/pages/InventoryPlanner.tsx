import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import Icon from '../components/Icon';
import ItemSearch from '../components/ItemSearch';
import InventoryAddDialog, { type PlannerAddRequest } from '../components/InventoryAddDialog';
import InventorySortDialog from '../components/InventorySortDialog';
import InventoryMoveDialog from '../components/InventoryMoveDialog';
import InventoryItemDialog, { type EditablePlannerItem } from '../components/InventoryItemDialog';
import InventoryTransferDialog from '../components/InventoryTransferDialog';
import InventoryCharacters from '../components/InventoryCharacters';
import { addPlannerCharacter, characterPlanCsv, deletePlannerCharacter, ignKey, importCharacterPlanCsv, importPlannerCharacters, plannerCharacters, renamePlannerCharacter, restorePlannerCharacters, retainAddedCharacters, retainCharacterRename, selectPlannerCharacter } from '../data/inventoryCharacters';
import type { ItemIndexEntry, ItemSet, ItemSetIndexEntry } from '../data/types';
import { useIndex } from '../data/useIndex';
import { useBuildEntry } from '../data/useBuildEntry';
import { TITLE_SEPARATOR, useDocumentTitle } from '../data/useDocumentTitle';
import { addStagingItems, clearPlannerAreas, editPlannerItem, moveStagingItems, placeSelection, placeStagingSelection, plannerAppearanceId, plannerAreaItems, plannerContainers, plannerInventoryCanvas, plannerItemMetadata, plannerSlotLocation, plannerStagingLanes, plannerStagingPositions, plannerWornOrder, plannerWornSlots, removeSelection, samePlannerState, type PlannerContainer, type PlannerSelection, type PlannerState, type StagingLane } from '../data/inventoryPlanner';
import { combinedAppearance, expiryLabel } from '../data/inventoryItemMetadata';
import { useItemTradeability } from '../data/itemTradeability';
import { restoreSortOptions, sortInventoryPlan, type InventorySortOptions } from '../data/inventorySort';
import type { InventoryGroups } from '../data/inventorySortGroups';
import { describePlannerDrops, plannerDropChoices, type PlannerDropChoice, type PlannerDropSource } from '../data/inventoryPlannerSearch';
import { scrollSelectionEdges, selectionScrollBounds } from '../data/inventorySelectionScroll';
import './InventoryPlanner.css';

const describeItem = (item: ItemIndexEntry): string => `${item.displayType ?? item.type} Lv ${item.requiredLevel} ${item.rarity} ${item.gender}${item.obtainable ? '' : ' Unobtainable'} ${item.id}`;
const itemHover = (item: ItemIndexEntry, stats = item): string => `${item.id} ${item.name}\nLv ${stats.requiredLevel} ${stats.rarity} ${stats.displayType ?? stats.type}${item.gender === 'Male' || item.gender === 'Female' ? ` (${item.gender})` : ''}`;
type SetChoice = { id: string; name: string; icon: string; items: string[]; count: number; sourceOrder: boolean };
type SearchChoice = PlannerDropChoice | { id: string; name: string; icon: string } & (
  { kind: 'item'; item: ItemIndexEntry } | { kind: 'set'; set: SetChoice }
);
const describeChoice = (choice: SearchChoice): string => choice.kind === 'item' ? describeItem(choice.item)
  : choice.kind === 'set' ? `Item set ${choice.set.count} items` : describePlannerDrops(choice);
const choiceClassName = (choice: SearchChoice): string => `planner-search-${choice.kind === 'drops' ? choice.source.kind : choice.kind}`;
const choiceGroupOrder = (choice: SearchChoice): number => choice.kind === 'item' ? 0 : choice.kind === 'set' ? 1 : choice.source.kind === 'monster' ? 2 : 3;
const containerIcon = (id: string): string => ['gold', 'sapphire', 'emerald', 'ruby'].includes(id)
  ? `/minimap/mapicons/${id}_bank_npc.png` : `/minimap/mapicons/${id === 'inventory' ? 'player' : 'bank_npc'}.png`;
type Marquee = { area: string; x: number; y: number; endX: number; endY: number; additive: number[]; pointerId: number; editTarget?: { index: number; opener: HTMLElement } };
type StagingPan = { x: number; y: number; left: number; top: number; moved: boolean; pointerId?: number; index?: number; empty?: { lane: string; position: number } };
type ItemPress = { pointerId: number; x: number; y: number; area: string; index: number; opener: HTMLElement; timer: number; opened: boolean };

function ClearSectionDialog({ name, opener, onCancel, onConfirm }: { name: string; opener: HTMLElement; onCancel: () => void; onConfirm: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    cancel.current?.focus({ preventScroll: true });
    return () => {
      modal.close();
      if (opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  return createPortal(<dialog ref={dialog} className="planner-clear-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onCancel(); }} onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
      const controls = event.currentTarget.querySelectorAll('button');
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }}>
    <h2 id={titleId}>Erase all items in {name}?</h2>
    <div className="planner-clear-actions">
      <button type="button" ref={cancel} onClick={onCancel}>Cancel</button>
      <button type="button" className="planner-clear-confirm" onClick={onConfirm}>Erase all items</button>
    </div>
  </dialog>, document.body);
}

function Planner({ build, items, sets, setsError }: { build: string; items: ItemIndexEntry[]; sets: ItemSetIndexEntry[]; setsError: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const consumedStagingRequest = useRef<string | null>(null);
  const drops = useIndex<PlannerDropSource>(build, 'inventory-planner-drops');
  const containers = useMemo(() => plannerContainers(build), [build]);
  const storageKey = `inventory-planner:v2:${build}`;
  const [storageError, setStorageError] = useState(false);
  const [history, updateHistory] = useState<{ past: PlannerState[]; present: PlannerState; future: PlannerState[] }>(() => {
    let saved: unknown = null;
    try { saved = JSON.parse(localStorage.getItem(storageKey) ?? localStorage.getItem(`inventory-planner:v1:${build}`) ?? 'null'); } catch { /* Start a usable empty plan if storage is unavailable. */ }
    const present = restorePlannerCharacters(saved, containers, new Map(items.map(item => [item.id, item])), build);
    return { past: [], present, future: [] };
  });
  const plan = history.present;
  const characters = useMemo(() => plannerCharacters(plan), [plan]);
  const [transferRequest, setTransferRequest] = useState<{ mode: 'import' | 'export'; opener: HTMLElement } | null>(null);
  const [editRequest, setEditRequest] = useState<{ choice: EditablePlannerItem; opener: HTMLElement } | null>(null);
  const transferGeneration = useRef(0);
  const [headerCollapsed, setHeaderCollapsed] = useState(false);
  const [collapsedContainers, setCollapsedContainers] = useState<Record<string, boolean>>({});
  const headerContentId = useId();
  const [stagingLayout, setStagingLayout] = useState<'horizontal' | 'vertical'>(() => {
    try { return localStorage.getItem('inventory-planner:staging-layout') === 'horizontal' ? 'horizontal' : 'vertical'; }
    catch { return 'vertical'; }
  });
  const [clearRequest, setClearRequest] = useState<{ area: string; name: string; opener: HTMLElement } | null>(null);
  const [sortRequest, setSortRequest] = useState<{ area: string; name: string; opener: HTMLElement } | null>(null);
  const [moveRequest, setMoveRequest] = useState<HTMLElement | null>(null);
  const [addRequest, setAddRequest] = useState<PlannerAddRequest | null>(null);
  const [moveDestination, setMoveDestination] = useState('bank');
  const [sortOptions, setSortOptions] = useState<InventorySortOptions>(() => {
    try { return restoreSortOptions(JSON.parse(localStorage.getItem('inventory-planner:sorting-options') ?? 'null')); }
    catch { return restoreSortOptions(null); }
  });
  const sortGeneration = useRef(0);
  const [selection, setSelection] = useState<PlannerSelection | null>(null);
  const [dragging, setDragging] = useState<PlannerSelection | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [marquee, setMarquee] = useState<Marquee | null>(null);
  const marqueeRef = useRef<Marquee | null>(null);
  const marqueePointer = useRef<{ surface: HTMLDivElement; x: number; y: number } | null>(null);
  const marqueeFrame = useRef<number | null>(null);
  const moved = useRef(false);
  const skipClick = useRef(false);
  const itemPress = useRef<ItemPress | null>(null);
  const suppressTouchClick = useRef(false);
  const dragPreview = useRef<HTMLCanvasElement | null>(null);
  const toolbarRef = useRef<HTMLElement>(null);
  const stagingRef = useRef<HTMLDivElement>(null);
  const stagingFrameRef = useRef<HTMLDivElement>(null);
  const stagingPan = useRef<StagingPan | null>(null);
  const stagingTouch = useRef<StagingPan | null>(null);
  const suppressStagingClick = useRef(false);
  const setData = useRef<Promise<Record<string, ItemSet>> | null>(null);
  const sortGroups = useRef<Promise<InventoryGroups> | null>(null);
  const alive = useRef(true);
  const itemMap = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  useEffect(() => {
    const requested = location.state?.stagingItemIds;
    if (!Array.isArray(requested) || consumedStagingRequest.current === location.key) return;
    consumedStagingRequest.current = location.key;
    const ids = requested.filter((id): id is string => typeof id === 'string' && itemMap.has(id));
    if (ids.length) {
      setHistory(previous => ({ past: [...previous.past.slice(-49), previous.present], present: addStagingItems(previous.present, ids, itemMap), future: [] }));
      setSelection(null); setMessage('');
    }
    // Consume the handoff so refresh and browser history never add the same batch again.
    const { stagingItemIds: _stagingItemIds, ...state } = location.state;
    navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { replace: true, state });
  }, [itemMap, location, navigate]);
  const itemLocations = useMemo(() => {
    const locations = new Map<string, PlannerContainer[]>();
    for (const container of containers) {
      if (container.id === 'equipment') continue;
      const ids = new Set(plan.slots[container.id].map((_, index) => plannerAppearanceId(plan, container.id, index)).filter((id): id is string => id !== null));
      if (container.id === 'inventory') plan.slots.equipment.forEach((_, index) => { const id = plannerAppearanceId(plan, 'equipment', index); if (id) ids.add(id); });
      ids.forEach((id) => locations.set(id, [...(locations.get(id) ?? []), container]));
    }
    return locations;
  }, [containers, plan.slots, plan.slotMetadata]);
  const canUndo = history.past.some((state) => !samePlannerState(state, plan, itemMap));
  const canRedo = history.future.some((state) => !samePlannerState(state, plan, itemMap));
  const plannedItems = useMemo(() => {
    const ids = new Set(plan.staging);
    for (const [area, slots] of Object.entries(plan.slots)) slots.forEach((id, index) => {
      if (!id) return;
      ids.add(id); const appearance = plannerAppearanceId(plan, area, index); if (appearance) ids.add(appearance);
    });
    return [...ids].flatMap(id => { const item = itemMap.get(id); return item ? [item] : []; });
  }, [plan.staging, plan.slots, plan.slotMetadata, itemMap]);
  const tradeability = useItemTradeability(build, plannedItems);
  const stagingLanes = useMemo(() => plannerStagingLanes(plan.staging, itemMap, plan.stagingOffsets), [plan.staging, plan.stagingOffsets, itemMap]);
  const stagingPositions = useMemo(() => plannerStagingPositions(stagingLanes, stagingLayout), [stagingLanes, stagingLayout]);
  const stagingLaneByIndex = useMemo(() => new Map(stagingLanes.flatMap((lane) => lane.indices.map((index) => [index, lane.id] as const))), [stagingLanes]);
  const setChoices = useMemo(() => sets.map((set) => ({
    id: String(set.id), name: set.name, icon: set.items?.[0]?.icon ?? '', count: set.itemCount,
    items: (set.sourceItemIds ?? (set.items ?? []).map((item) => String(item.id))).filter((id) => itemMap.has(id)),
    sourceOrder: Boolean(set.sourceItemIds),
  })).filter((set) => set.items.length), [sets, itemMap]);
  const searchChoices = useMemo<SearchChoice[]>(() => [
    ...items.map((item) => ({ id: `item:${item.id}`, name: item.name, icon: item.icon, kind: 'item' as const, item })),
    ...setChoices.map((set) => ({ id: `set:${set.id}`, name: set.name, icon: set.icon, kind: 'set' as const, set })),
    ...plannerDropChoices(drops.rows ?? [], itemMap),
  ], [items, setChoices, drops.rows, itemMap]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.closest('input, textarea, select, [contenteditable="true"]')) return;
      // Disabled toolbar buttons lose focus to the body. Keep history shortcuts working there too.
      if (target !== document.body && !target.closest('.planner')) return;
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [itemMap]);

  useEffect(() => {
    alive.current = true;
    document.addEventListener('dragend', finishDrag);
    return () => { alive.current = false; document.removeEventListener('dragend', finishDrag); dragPreview.current?.remove(); };
  }, []);

  useEffect(() => {
    const start = (event: globalThis.PointerEvent) => {
      suppressTouchClick.current = false;
      if (itemPress.current && event.pointerId !== itemPress.current.pointerId) cancelItemPress();
    };
    const move = (event: globalThis.PointerEvent) => {
      const press = itemPress.current;
      if (press?.pointerId === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelItemPress();
    };
    const end = (event: globalThis.PointerEvent) => {
      if (itemPress.current?.pointerId === event.pointerId) cancelItemPress();
    };
    const cancel = () => cancelItemPress();
    const click = (event: globalThis.MouseEvent) => {
      if (!suppressTouchClick.current || event.detail === 0) return;
      suppressTouchClick.current = false; event.preventDefault(); event.stopPropagation();
    };
    document.addEventListener('pointerdown', start, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', end, true);
    document.addEventListener('pointercancel', end, true);
    document.addEventListener('scroll', cancel, true);
    document.addEventListener('visibilitychange', cancel);
    document.addEventListener('click', click, true);
    window.addEventListener('blur', cancel);
    return () => {
      cancelItemPress();
      document.removeEventListener('pointerdown', start, true); document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', end, true); document.removeEventListener('pointercancel', end, true);
      document.removeEventListener('scroll', cancel, true); document.removeEventListener('visibilitychange', cancel);
      document.removeEventListener('click', click, true); window.removeEventListener('blur', cancel);
    };
  }, []);

  useEffect(() => {
    const refresh = () => {
      const pointer = marqueePointer.current;
      if (pointer) updateMarquee(pointer.surface, pointer.x, pointer.y);
    };
    const cancel = () => cancelMarquee();
    document.addEventListener('scroll', refresh, true);
    document.addEventListener('visibilitychange', cancel);
    window.addEventListener('resize', refresh);
    window.addEventListener('blur', cancel);
    return () => {
      cancelMarquee(); document.removeEventListener('scroll', refresh, true);
      document.removeEventListener('visibilitychange', cancel); window.removeEventListener('resize', refresh); window.removeEventListener('blur', cancel);
    };
  }, []);

  useEffect(() => cancelItemPress(), [plan]);

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify({ ...plan, characters: plannerCharacters(plan) })); setStorageError(false); }
    catch { setStorageError(true); }
  }, [plan, storageKey]);

  useEffect(() => {
    try { localStorage.setItem('inventory-planner:staging-layout', stagingLayout); } catch { /* Layout remains usable without storage. */ }
    if (stagingRef.current) { stagingRef.current.scrollLeft = 0; stagingRef.current.scrollTop = 0; }
  }, [stagingLayout]);

  useEffect(() => {
    try { localStorage.setItem('inventory-planner:sorting-options', JSON.stringify(sortOptions)); } catch { /* Sorting remains available without saved preferences. */ }
  }, [sortOptions]);

  useLayoutEffect(() => {
    const toolbar = toolbarRef.current!, planner = toolbar.parentElement!;
    let besideGrids = false, scrollFrame: number | null = null;
    const update = () => {
      besideGrids = getComputedStyle(planner).display === 'grid';
      const stickyTop = parseFloat(getComputedStyle(toolbar).top);
      if (besideGrids) {
        const top = Math.max(stickyTop, toolbar.getBoundingClientRect().top);
        toolbar.style.setProperty('--planner-available-height', `${Math.max(0, window.innerHeight - top - 12)}px`);
      } else toolbar.style.removeProperty('--planner-available-height');
      planner.style.setProperty('--planner-scroll-offset', `${(besideGrids ? 0 : toolbar.offsetHeight) + stickyTop + 8}px`);
    };
    const onScroll = () => {
      if (!besideGrids || scrollFrame !== null) return;
      scrollFrame = requestAnimationFrame(() => { scrollFrame = null; update(); });
    };
    const observer = new ResizeObserver(update);
    observer.observe(toolbar);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', onScroll, { passive: true });
    update();
    return () => {
      observer.disconnect(); window.removeEventListener('resize', update); window.removeEventListener('scroll', onScroll);
      if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
    };
  }, []);

  useLayoutEffect(() => {
    const viewport = stagingRef.current!, frame = stagingFrameRef.current!;
    const updateFades = () => {
      frame.dataset.moreTop = String(viewport.scrollTop > 1);
      frame.dataset.moreBottom = String(viewport.scrollTop + viewport.clientHeight < viewport.scrollHeight - 1);
      frame.dataset.moreLeft = String(viewport.scrollLeft > 1);
      frame.dataset.moreRight = String(viewport.scrollLeft + viewport.clientWidth < viewport.scrollWidth - 1);
    };
    const observer = new ResizeObserver(updateFades);
    observer.observe(viewport);
    observer.observe(viewport.querySelector('.planner-staging-lanes')!);
    viewport.addEventListener('scroll', updateFades, { passive: true });
    updateFades();
    return () => { observer.disconnect(); viewport.removeEventListener('scroll', updateFades); };
  }, []);

  useEffect(() => {
    const viewport = stagingRef.current!;
    // Like the map/racing views, handle touch gestures explicitly so image dragging
    // and browser page gestures cannot take over a swipe inside the viewport.
    const start = (event: TouchEvent) => {
      suppressStagingClick.current = false;
      if (event.touches.length !== 1) { stagingTouch.current = null; return; }
      const touch = event.touches[0];
      stagingTouch.current = { x: touch.clientX, y: touch.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, moved: false };
    };
    const move = (event: TouchEvent) => {
      const pan = stagingTouch.current;
      if (!pan || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const x = touch.clientX - pan.x, y = touch.clientY - pan.y;
      if (!pan.moved && Math.hypot(x, y) < 5) return;
      event.preventDefault(); pan.moved = true; suppressStagingClick.current = true;
      viewport.dataset.panning = 'true';
      viewport.scrollLeft = pan.left - x; viewport.scrollTop = pan.top - y;
    };
    const end = (event: TouchEvent) => {
      if (stagingTouch.current?.moved) event.preventDefault();
      stagingTouch.current = null; viewport.dataset.panning = 'false';
    };
    viewport.addEventListener('touchstart', start, { passive: false });
    viewport.addEventListener('touchmove', move, { passive: false });
    viewport.addEventListener('touchend', end, { passive: false });
    viewport.addEventListener('touchcancel', end, { passive: false });
    return () => {
      viewport.removeEventListener('touchstart', start); viewport.removeEventListener('touchmove', move);
      viewport.removeEventListener('touchend', end); viewport.removeEventListener('touchcancel', end);
    };
  }, []);

  function setHistory(update: (previous: typeof history) => typeof history, retainAdditions = true) {
    updateHistory(previous => {
      const next = update(previous);
      if (next === previous || !retainAdditions) return next;
      const known = new Set([previous.present, ...previous.past, ...previous.future].flatMap(state => plannerCharacters(state).map(character => character.id)));
      const added = plannerCharacters(next.present).filter(character => !known.has(character.id));
      if (!added.length) return next;
      const retain = (state: PlannerState) => retainAddedCharacters(state, added, containers, next.present.nextCharacterNumber ?? 1);
      return { ...next, past: next.past.map(retain), future: next.future.map(retain) };
    });
  }

  function commit(next: PlannerState, retainAdditions = true) {
    setHistory((previous) => samePlannerState(previous.present, next, itemMap) ? previous
      : { past: [...previous.past.slice(-49), previous.present], present: next, future: [] }, retainAdditions);
    setSelection(null);
    setMessage('');
  }

  function renameCharacter(id: string, name: string) {
    const validated = plannerCharacters(renamePlannerCharacter(plan, id, name)).find(character => character.id === id)!.name;
    if (characters.find(character => character.id === id)!.name === validated) return;
    if ([...history.past, ...history.future].some(state => {
      const snapshot = plannerCharacters(state);
      return snapshot.some(character => character.id === id) && snapshot.some(character => character.id !== id && ignKey(character.name) === ignKey(validated));
    })) {
      throw new Error('This IGN belongs to a character in Undo/Redo history.');
    }
    setHistory(previous => {
      const rename = (state: PlannerState) => retainCharacterRename(state, id, validated);
      return { past: previous.past.map(rename), present: rename(previous.present), future: previous.future.map(rename) };
    });
    setSelection(null); setMessage('');
  }

  function undo() {
    setHistory((h) => {
      let index = h.past.length - 1;
      while (index >= 0 && samePlannerState(h.past[index], h.present, itemMap)) index--;
      return index >= 0 ? { past: h.past.slice(0, index), present: h.past[index], future: [h.present, ...h.future] } : h;
    });
    setSelection(null); setMessage('');
  }

  function redo() {
    setHistory((h) => {
      let index = 0;
      while (index < h.future.length && samePlannerState(h.future[index], h.present, itemMap)) index++;
      return index < h.future.length ? { past: [...h.past, h.present], present: h.future[index], future: h.future.slice(index + 1) } : h;
    });
    setSelection(null); setMessage('');
  }

  function add(ids: string[]) {
    if (!ids.length) { setMessage(''); return; }
    // Resolve against the latest state when a full set finishes loading.
    setHistory((h) => ({ past: [...h.past.slice(-49), h.present], present: addStagingItems(h.present, ids, itemMap), future: [] }));
    setSelection(null); setMessage('');
  }

  function moveStaging(destination: string) {
    setHistory((previous) => {
      const next = moveStagingItems(previous.present, containers, destination, itemMap, selection?.area === 'staging' ? selection.indices : undefined, build);
      return next === previous.present ? previous
        : { past: [...previous.past.slice(-49), previous.present], present: next, future: [] };
    });
    setMoveDestination(destination); setMoveRequest(null);
    setSelection(null); setMessage('');
  }

  function loadFullSets(): Promise<Record<string, ItemSet>> {
    if (!setData.current) setData.current = fetch(`/data/${build}/item-sets/0.json`).then((response) => {
      if (!response.ok) throw new Error('Could not load sets');
      return response.json() as Promise<Record<string, ItemSet>>;
    }).catch((error: unknown) => { setData.current = null; throw error; });
    return setData.current;
  }

  async function setItemIds(set: SetChoice): Promise<string[]> {
    if (set.sourceOrder && set.count <= set.items.length) return set.items;
    // Set indexes contain only the first five icons. Load the complete chunk for larger sets.
    let full = (await loadFullSets())[set.id];
    if (full && !full.sourceItemIds) {
      setData.current = null;
      full = (await loadFullSets())[set.id];
    }
    if (!full) { setData.current = null; throw new Error('Set unavailable'); }
    return (full.sourceItemIds ?? full.items.map((item) => String(item.id))).filter((id) => itemMap.has(id));
  }

  function chooseSearch(choice: SearchChoice) {
    if (choice.kind === 'item') { add([choice.item.id]); return; }
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : toolbarRef.current!;
    setAddRequest({ name: choice.name, opener, loadItems: async () => {
      const ids = choice.kind === 'set' ? await setItemIds(choice.set) : choice.items;
      return ids.flatMap((id) => { const item = itemMap.get(id); return item ? [item] : []; });
    } });
  }

  function cancelSort() {
    sortGeneration.current++; setSortRequest(null);
  }

  async function sortStorage(options: InventorySortOptions, scope: 'container' | 'all') {
    if (!sortRequest) return;
    const generation = ++sortGeneration.current;
    if (!sortGroups.current) sortGroups.current = fetch(`/data/${build}/inventory-groups.json`).then(async (response) => {
      if (!response.ok) throw new Error('Could not load sorting groups');
      const groups = await response.json() as InventoryGroups;
      if (groups.version !== 1) throw new Error('Unsupported sorting groups');
      return groups;
    }).catch((error: unknown) => { sortGroups.current = null; throw error; });
    const groups = await sortGroups.current;
    if (!alive.current || generation !== sortGeneration.current) return;
    const area = scope === 'all' ? 'all' : sortRequest.area;
    setHistory((previous) => {
      const next = sortInventoryPlan(previous.present, containers, itemMap, groups, options, area);
      return samePlannerState(previous.present, next, itemMap) ? previous
        : { past: [...previous.past.slice(-49), previous.present], present: next, future: [] };
    });
    setSortOptions(restoreSortOptions(options));
    setSelection(null); setMessage(''); cancelSort();
  }

  function place(source: PlannerSelection, area: string, index: number) {
    const next = placeSelection(plan, source, area, index, containers, stagingPositions, itemMap, build);
    if (next) commit(next);
  }

  function remove(source: PlannerSelection) {
    commit(removeSelection(plan, source));
  }

  function pick(area: string, index: number) {
    if (skipClick.current) { skipClick.current = false; return; }
    setMessage('');
    const ids = plannerAreaItems(plan, area);
    if (!ids[index]) {
      if (selection && area !== 'staging') place(selection, area, index);
      else setSelection(null);
      return;
    }
    if (selection?.area === area) {
      const indices = selection.indices.includes(index) ? selection.indices.filter((i) => i !== index) : [...selection.indices, index];
      setSelection(indices.length ? { area, indices, anchor: indices[0] } : null);
    } else {
      setSelection({ area, indices: [index], anchor: index });
    }
  }

  function startDrag(event: DragEvent, area: string, index: number) {
    // A stationary touch hold edits; moving first leaves native dragging available.
    if (itemPress.current) { event.preventDefault(); return; }
    if (marqueeRef.current || (area === 'staging' && (stagingTouch.current || stagingPan.current))) { event.preventDefault(); return; }
    const source = selection?.area === area && selection.indices.includes(index) ? { ...selection, anchor: index } : { area, indices: [index], anchor: index };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('application/x-inventory-planner', 'items');
    if (area === 'staging' && source.indices.length === 1) {
      const bounds = event.currentTarget.getBoundingClientRect();
      event.dataTransfer.setDragImage(event.currentTarget, event.clientX - bounds.left, event.clientY - bounds.top);
    }
    if (source.indices.length > 1) {
      const root = area === 'staging' ? stagingRef.current! : area === plannerInventoryCanvas
        ? event.currentTarget.closest<HTMLElement>('.planner-inventory-canvas')! : event.currentTarget.parentElement!;
      const nodes = source.indices.map((i) => root.querySelector<HTMLElement>(`[data-index="${i}"]`)!).filter(Boolean);
      const bounds = nodes.map((node) => node.getBoundingClientRect());
      const left = Math.min(...bounds.map((r) => r.left)), top = Math.min(...bounds.map((r) => r.top));
      const width = Math.max(...bounds.map((r) => r.right)) - left, height = Math.max(...bounds.map((r) => r.bottom)) - top;
      const scale = Math.min(1, 360 / width, 260 / height);
      const preview = document.createElement('canvas');
      preview.width = Math.ceil(width * scale); preview.height = Math.ceil(height * scale) + 24;
      preview.style.cssText = 'position:fixed;left:-10000px;top:0;pointer-events:none';
      const context = preview.getContext('2d');
      if (context) {
        nodes.forEach((node, i) => {
          const rect = bounds[i], icon = node.querySelector('img');
          const x = (rect.left - left) * scale, y = (rect.top - top) * scale + 24;
          if (icon?.complete && icon.naturalWidth) {
            const iconBounds = icon.getBoundingClientRect();
            context.drawImage(icon, (iconBounds.left - left) * scale, (iconBounds.top - top) * scale + 24, iconBounds.width * scale, iconBounds.height * scale);
          } else {
            context.fillStyle = '#61f4f4'; context.strokeStyle = '#61f4f4';
            context.strokeRect(x, y, rect.width * scale, rect.height * scale);
            context.font = '12px system-ui'; context.fillText(node.textContent ?? '', x + 4, y + 16);
          }
        });
        const count = String(source.indices.length);
        context.font = 'bold 14px system-ui';
        const badgeWidth = Math.max(28, context.measureText(count).width + 16);
        context.fillStyle = '#61f4f4'; context.beginPath(); context.roundRect(0, 0, badgeWidth, 24, 6); context.fill();
        context.fillStyle = '#07101a'; context.textAlign = 'center'; context.fillText(count, badgeWidth / 2, 17);
        dragPreview.current?.remove(); dragPreview.current = preview; document.body.append(preview);
        event.dataTransfer.setDragImage(preview, (event.clientX - left) * scale, (event.clientY - top) * scale + 24);
      }
    }
    setSelection(source); setDragging(source);
    setMessage('');
  }

  function finishDrag() {
    dragPreview.current?.remove(); dragPreview.current = null;
    setDragging(null); setHover(null);
  }

  function allowDrop(event: DragEvent, area: string, index?: number) {
    if (!dragging) return;
    event.preventDefault(); event.stopPropagation();
    if (index !== undefined && !area.startsWith('trash:') && area !== 'staging'
      && (area === 'equipment' || dragging.area === 'equipment' || area === plannerInventoryCanvas || dragging.area === plannerInventoryCanvas)
      && !placeSelection(plan, dragging, area, index, containers, stagingPositions, itemMap, build)) {
      event.dataTransfer.dropEffect = 'none'; setHover(null); return;
    }
    event.dataTransfer.dropEffect = 'move';
    setHover(index === undefined ? area : `${area}:${index}`);
  }

  function drop(event: DragEvent, area: string, index: number) {
    if (!dragging) return;
    event.preventDefault(); event.stopPropagation();
    if (area.startsWith('trash:')) remove(dragging); else place(dragging, area, index);
    finishDrag();
  }

  function rejectStagingDrop(event: DragEvent) {
    event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'none'; setHover(null);
  }

  function stagingSeparator(lane: StagingLane, position: number) {
    const target = `insert:${lane.id}:${position}`;
    const canReorder = dragging?.area === 'staging' && dragging.indices.length > 0
      && dragging.indices.some((index) => stagingLaneByIndex.get(index) === lane.id);
    return <div className={`planner-staging-separator${position === lane.cells.length ? ' is-last' : ''}${canReorder ? ' is-drop-enabled' : ''}${hover === target ? ' is-insertion-target' : ''}`}
      data-insert-lane={lane.id} data-insert-position={position} aria-hidden="true"
      onDragOver={(event) => {
        if (dragging && dragging.area !== 'staging') { allowDrop(event, 'staging'); return; }
        if (!canReorder) { rejectStagingDrop(event); return; }
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; setHover(target);
      }} onDragLeave={() => setHover((value) => value === target ? null : value)} onDrop={(event) => {
        event.preventDefault(); event.stopPropagation();
        if (dragging && dragging.area !== 'staging') { drop(event, 'staging', plan.staging.length); return; }
        if (canReorder && dragging) {
          const next = placeStagingSelection(plan, dragging, lane.id, position, itemMap, true);
          if (next) commit(next);
        }
        finishDrag();
      }} />;
  }

  function placeStagingAt(lane: string, position: number) {
    if (skipClick.current) { skipClick.current = false; return; }
    if (!selection) return;
    if (selection.area !== 'staging') { place(selection, 'staging', plan.staging.length); return; }
    const next = placeStagingSelection(plan, selection, lane, position, itemMap);
    if (next) commit(next);
  }

  function emptyStagingSlot(lane: StagingLane, position: number) {
    const target = `cell:${lane.id}:${position}`, label = `Empty ${lane.name.toLowerCase()} staging slot ${position + 1}`;
    return <button type="button" className={`planner-staging-empty${hover === target ? ' is-drop-target' : ''}`}
      data-staging-empty data-lane={lane.id} data-position={position} data-filled="false" aria-label={label} title={label}
      onClick={() => placeStagingAt(lane.id, position)}
      onDragOver={(event) => {
        if (dragging && dragging.area !== 'staging') { allowDrop(event, 'staging'); return; }
        if (!dragging || !placeStagingSelection(plan, dragging, lane.id, position, itemMap)) { rejectStagingDrop(event); return; }
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; setHover(target);
      }} onDragLeave={() => setHover((value) => value === target ? null : value)} onDrop={(event) => {
        event.preventDefault(); event.stopPropagation();
        if (dragging && dragging.area !== 'staging') { drop(event, 'staging', plan.staging.length); return; }
        if (dragging) {
          const next = placeStagingSelection(plan, dragging, lane.id, position, itemMap);
          if (next) commit(next);
        }
        finishDrag();
      }} />;
  }

  function trashButton(area: string, name: string) {
    const target = `trash:${area}`;
    return <button type="button" className={`planner-trash-button${hover === target ? ' is-drop-target' : ''}`}
      aria-label={`Clear ${name}`} title={`Clear ${name}`}
      onClick={(event) => {
        if (selection) {
          const items = plannerAreaItems(plan, selection.area);
          const indices = [...new Set(selection.indices)].filter((index) => items[index]);
          if (indices.length > 0 && indices.length < items.filter(Boolean).length) {
            remove({ ...selection, indices });
            return;
          }
        }
        setClearRequest({ area, name, opener: event.currentTarget });
      }}
      onDragOver={(event) => allowDrop(event, target)} onDrop={(event) => drop(event, target, 0)}>
      <img className="planner-trash-normal" src="/ui/trash.png" alt="" width={33} height={32} draggable={false} />
      <img className="planner-trash-hover" src="/ui/trash_hover.png" alt="" width={33} height={32} draggable={false} />
    </button>;
  }

  function selectionButton(area: string, name: string) {
    const indices = plannerAreaItems(plan, area).flatMap((id, index) => id ? [index] : []);
    const selected = selection?.area === area && selection.indices.length > 0;
    const label = `${selected ? 'Deselect' : 'Select'} all ${name.toLowerCase()} items`;
    return <button type="button" className="planner-selection-button" disabled={!indices.length} aria-pressed={selected}
      aria-label={label} title={label} onClick={() => {
        setSelection(selected ? null : { area, indices, anchor: area === 'staging' ? stagingLanes[0].indices[0] : indices[0] });
        setMessage('');
      }}>
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray={selected ? undefined : '3 2'} />
        {selected ? <path d="m7 12 3 3 7-7" /> : <path d="M8 12h8M12 8v8" />}
      </svg>
    </button>;
  }

  function cancelMarquee() {
    const gesture = marqueeRef.current, pointer = marqueePointer.current;
    marqueeRef.current = null; marqueePointer.current = null; setMarquee(null);
    if (marqueeFrame.current !== null) cancelAnimationFrame(marqueeFrame.current);
    marqueeFrame.current = null;
    if (gesture && pointer?.surface.hasPointerCapture(gesture.pointerId)) pointer.surface.releasePointerCapture(gesture.pointerId);
  }

  function startMarquee(event: PointerEvent<HTMLDivElement>, area: string) {
    if (event.pointerType !== 'mouse' || event.button !== 2 || dragging) return;
    const surface = event.currentTarget, bounds = surface.getBoundingClientRect();
    // Leave scrollbar tracks to the browser rather than capturing their pointer.
    if (event.clientX >= bounds.left + surface.clientLeft + surface.clientWidth
      || event.clientY >= bounds.top + surface.clientTop + surface.clientHeight) return;
    const x = event.clientX - bounds.left - surface.clientLeft + surface.scrollLeft;
    const y = event.clientY - bounds.top - surface.clientTop + surface.scrollTop;
    const item = area === 'staging' ? null : (event.target as HTMLElement).closest<HTMLElement>('.planner-slot[data-filled="true"]');
    const value: Marquee = { area, x, y, endX: x, endY: y, pointerId: event.pointerId,
      editTarget: item ? { index: Number(item.dataset.index), opener: item } : undefined,
      additive: (event.ctrlKey || event.metaKey || event.shiftKey) && selection?.area === area ? selection.indices : [] };
    event.preventDefault(); cancelMarquee();
    marqueeRef.current = value; marqueePointer.current = { surface, x: event.clientX, y: event.clientY }; moved.current = false;
    surface.setPointerCapture(event.pointerId);
    let previous = performance.now();
    const tick = (now: number) => {
      marqueeFrame.current = null;
      const pointer = marqueePointer.current;
      if (!pointer || !marqueeRef.current || !pointer.surface.isConnected) { cancelMarquee(); return; }
      if (moved.current && scrollSelectionEdges(pointer.surface, pointer.x, pointer.y, Math.min(32, now - previous), toolbarRef.current)) {
        updateMarquee(pointer.surface, pointer.x, pointer.y);
      }
      previous = now; marqueeFrame.current = requestAnimationFrame(tick);
    };
    marqueeFrame.current = requestAnimationFrame(tick);
  }

  function updateMarquee(surface: HTMLDivElement, x: number, y: number) {
    const start = marqueeRef.current;
    if (!start || !surface.isConnected) return;
    const bounds = surface.getBoundingClientRect(), visible = selectionScrollBounds(surface, toolbarRef.current);
    if (visible.right <= visible.left || visible.bottom <= visible.top) return;
    const originX = bounds.left + surface.clientLeft - surface.scrollLeft, originY = bounds.top + surface.clientTop - surface.scrollTop;
    const next = { ...start, endX: Math.max(visible.left, Math.min(x, visible.right)) - originX,
      endY: Math.max(visible.top, Math.min(y, visible.bottom)) - originY };
    if (!moved.current && Math.hypot(next.endX - start.x, next.endY - start.y) < 5) return;
    moved.current = true; marqueeRef.current = next; setMarquee(next);
    const left = Math.min(next.x, next.endX) + originX, right = Math.max(next.x, next.endX) + originX;
    const top = Math.min(next.y, next.endY) + originY, bottom = Math.max(next.y, next.endY) + originY;
    const indices = [...surface.querySelectorAll<HTMLElement>('[data-filled="true"]')].filter((node) => {
      const rect = node.getBoundingClientRect();
      return rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top;
    }).map((node) => Number(node.dataset.index));
    const combined = [...new Set([...start.additive, ...indices])].sort((a, b) => a - b);
    setSelection(combined.length ? { area: start.area, indices: combined, anchor: combined[0] } : null);
  }

  function moveMarquee(event: PointerEvent<HTMLDivElement>) {
    if (marqueeRef.current?.pointerId !== event.pointerId) return;
    marqueePointer.current = { surface: event.currentTarget, x: event.clientX, y: event.clientY };
    updateMarquee(event.currentTarget, event.clientX, event.clientY);
  }

  function endMarquee(event: PointerEvent<HTMLDivElement>) {
    const gesture = marqueeRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    cancelMarquee();
    if (event.type === 'pointerup' && !moved.current && gesture.editTarget) {
      editItem(gesture.area, gesture.editTarget.index, gesture.editTarget.opener);
    }
  }

  function startStagingPan(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse' && event.button === 2) { startMarquee(event, 'staging'); return; }
    if (event.pointerType === 'touch' || (event.button !== 0 && event.button !== 1)) return;
    suppressStagingClick.current = false;
    if (event.button === 0 && (event.target as HTMLElement).closest('[data-staging-grip]')) return;
    const item = (event.target as HTMLElement).closest<HTMLElement>('.planner-staged-item');
    const empty = (event.target as HTMLElement).closest<HTMLElement>('[data-staging-empty]');
    event.preventDefault();
    stagingPan.current = { x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop,
      pointerId: event.pointerId, moved: false, index: item ? Number(item.dataset.index) : undefined,
      empty: empty ? { lane: empty.dataset.lane!, position: Number(empty.dataset.position) } : undefined };
    event.currentTarget.dataset.panning = 'true';
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveStagingPan(event: PointerEvent<HTMLDivElement>) {
    const pan = stagingPan.current;
    if (!pan || pan.pointerId !== event.pointerId) { moveMarquee(event); return; }
    const x = event.clientX - pan.x, y = event.clientY - pan.y;
    if (!pan.moved && Math.hypot(x, y) < 5) return;
    event.preventDefault(); pan.moved = true; suppressStagingClick.current = true;
    event.currentTarget.scrollLeft = pan.left - x; event.currentTarget.scrollTop = pan.top - y;
  }

  function endStagingPan(event: PointerEvent<HTMLDivElement>) {
    if (!stagingPan.current || stagingPan.current.pointerId !== event.pointerId) { endMarquee(event); return; }
    const pan = stagingPan.current;
    stagingPan.current = null; event.currentTarget.dataset.panning = 'false';
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (!pan.moved && pan.index !== undefined && event.type === 'pointerup') {
      pick('staging', pan.index);
      skipClick.current = true; window.setTimeout(() => { skipClick.current = false; }, 0);
    } else if (!pan.moved && pan.empty && event.type === 'pointerup') {
      placeStagingAt(pan.empty.lane, pan.empty.position);
      skipClick.current = true; window.setTimeout(() => { skipClick.current = false; }, 0);
    }
  }

  function selectionBox(area: string) {
    return marquee?.area === area && <span className="planner-marquee" style={{ left: Math.min(marquee.x, marquee.endX), top: Math.min(marquee.y, marquee.endY), width: Math.abs(marquee.endX - marquee.x), height: Math.abs(marquee.endY - marquee.y) }} />;
  }

  function cancelItemPress() {
    if (itemPress.current) window.clearTimeout(itemPress.current.timer);
    itemPress.current = null;
  }

  function openItemPress(press: ItemPress) {
    if (itemPress.current !== press || press.opened || !alive.current || !press.opener.isConnected) return;
    window.clearTimeout(press.timer); press.opened = true; suppressTouchClick.current = true;
    editItem(press.area, press.index, press.opener);
  }

  function startItemPress(event: PointerEvent<HTMLButtonElement>, area: string, index: number) {
    if (area === 'staging' || event.pointerType !== 'touch' || !event.isPrimary || event.button !== 0 || dragging) return;
    cancelItemPress();
    const press: ItemPress = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, area, index,
      opener: event.currentTarget, timer: 0, opened: false };
    itemPress.current = press;
    press.timer = window.setTimeout(() => openItemPress(press), 450);
  }

  function slot(area: string, id: string | null, index: number) {
    const item = id ? itemMap.get(id) : undefined;
    const metadata = plannerItemMetadata(plan, area, index, itemMap, build);
    const appearanceId = id && metadata ? combinedAppearance(id, metadata.opt) : undefined;
    const appearance = appearanceId ? itemMap.get(appearanceId) ?? item : item;
    const untradeable = Boolean(appearanceId || id && tradeability.values.get(id) === false);
    const tradeText = untradeable ? 'Untradeable' : '';
    const showCount = metadata && !appearanceId && ((item?.maxStack ?? 0) > 1 || metadata.opt !== 1);
    const describeMetadata = () => metadata ? [
      showCount ? `Stack count: ${metadata.opt}` : '',
      appearanceId ? `Combined with stats item: ${id}${item ? ` ${item.name}` : ''}` : '',
      metadata.timeLimit !== 0 ? expiryLabel(metadata.timeLimit) : '',
    ].filter(Boolean).join('\n') : '';
    const metadataText = describeMetadata();
    const hoverText = (summary = metadataText) => `${appearance ? itemHover(appearance, item ?? appearance) : id ?? `${label} Empty`}${tradeText ? `\n${tradeText}` : ''}${summary ? `\n${summary}` : ''}`;
    const refreshHover = (node: HTMLButtonElement) => {
      const summary = describeMetadata();
      node.title = hoverText(summary);
      if (metadata) node.setAttribute('aria-description', [tradeText, summary].filter(Boolean).join('\n'));
    };
    const worn = area === 'equipment' ? plannerWornSlots[index] : undefined;
    const label = area === 'staging' ? `Staging item ${index + 1}` : worn ? `Worn ${worn.name}` : `${containers.find((c) => c.id === area)!.name} slot ${index + 1}`;
    const selectionArea = area === 'inventory' || worn ? plannerInventoryCanvas : area;
    const selectionIndex = worn ? plannerWornOrder.indexOf(index) * 6 : area === 'inventory' ? Math.floor(index / 5) * 6 + index % 5 + 1 : index;
    const selected = selection?.area === selectionArea && selection.indices.includes(selectionIndex);
    const locations = area === 'staging' && id ? itemLocations.get(id) ?? [] : [];
    return <button type="button" key={`${area}-${index}`} className={`planner-slot${area === 'staging' ? ' planner-staged-item' : ''}${selected ? ' is-selected' : ''}${hover === `${selectionArea}:${selectionIndex}` ? ' is-drop-target' : ''}`}
      data-index={selectionIndex} data-filled={Boolean(id)} aria-label={`${label}: ${id ? appearance?.name ?? id : 'Empty'}`} aria-pressed={Boolean(selected)}
      aria-description={[tradeText, area === 'staging' ? locations.length ? `In ${locations.map((container) => container.name).join(', ')}` : '' : metadataText].filter(Boolean).join('\n') || undefined}
      title={hoverText()} onMouseEnter={(event) => refreshHover(event.currentTarget)} onFocus={(event) => refreshHover(event.currentTarget)}
      draggable={area !== 'staging' && Boolean(id)} onDragStart={(event) => {
        if (area === 'staging' && !(event.target as HTMLElement).closest('[data-staging-grip]')) { event.preventDefault(); return; }
        startDrag(event, selectionArea, selectionIndex);
      }} onDragEnd={finishDrag}
      onDragOver={(event) => {
        if (area !== 'staging') allowDrop(event, selectionArea, selectionIndex);
        else if (dragging?.area !== 'staging') allowDrop(event, 'staging');
        else rejectStagingDrop(event);
      }} onDrop={(event) => {
        if (area !== 'staging') drop(event, selectionArea, selectionIndex);
        else if (dragging?.area !== 'staging') drop(event, 'staging', plan.staging.length);
        else rejectStagingDrop(event);
      }}
      onPointerDown={(event) => { if (id) startItemPress(event, selectionArea, selectionIndex); }}
      onClick={() => pick(selectionArea, selectionIndex)}
      onContextMenu={(event) => {
        event.preventDefault();
        if ('pointerType' in event.nativeEvent && event.nativeEvent.pointerType === 'touch') {
          const press = itemPress.current;
          if (press?.opener === event.currentTarget) openItemPress(press);
        } else if (id && area !== 'staging' && !marqueeRef.current && event.button === 0) {
          editItem(selectionArea, selectionIndex, event.currentTarget);
        }
      }}
      onKeyDown={(event) => {
        if (id && area !== 'staging' && (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey)) {
          event.preventDefault(); event.stopPropagation(); editItem(selectionArea, selectionIndex, event.currentTarget);
        }
      }}>
      {id && (appearance ? <Icon src={appearance.icon} size={64} className="planner-item-icon" /> : <span className="planner-unknown">{id}</span>)}
      {untradeable && <span className="planner-untradeable-badge" title="Untradeable" aria-label="Untradeable item">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg>
      </span>}
      {appearanceId && <img className="planner-combination-badge" src="/ui/combined_item_icon.png" alt="Combined" draggable={false} />}
      {showCount && <span className="planner-stack-count">{metadata.opt}</span>}
      {metadata && metadata.timeLimit !== 0 && <span className="planner-time-badge" title={expiryLabel(metadata.timeLimit)} aria-label="Time-limited item">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 6v6l4 2" /></svg>
      </span>}
      {locations.length > 0 && <span className="planner-item-locations" aria-hidden="true">
        {locations.map((container) => <img key={container.id} className={`planner-container-icon planner-container-icon-${container.id}`}
          src={containerIcon(container.id)} alt="" title={container.name} draggable={false} />)}
      </span>}
      {worn && !id && <span className="planner-worn-label">{worn.name}</span>}
      {area === 'staging' && id && <span className="planner-staging-grip" data-staging-grip draggable aria-hidden="true" />}
      {area !== 'staging' && !worn && <span className="planner-slot-number" aria-hidden="true">{index + 1}</span>}
    </button>;
  }

  const gridHandlers = (area: string) => ({
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => startMarquee(event, area),
    onPointerMove: moveMarquee, onPointerUp: endMarquee,
    onPointerCancel: endMarquee, onLostPointerCapture: endMarquee,
    onContextMenu: (event: MouseEvent<HTMLDivElement>) => event.preventDefault(),
  });

  function storageGrid(container: PlannerContainer) {
    const kind = container.id === 'equipment' ? 'worn' : container.id === 'inventory' ? 'inventory' : 'bank';
    const indices = container.id === 'equipment' ? plannerWornOrder : plan.slots[container.id].map((_, index) => index);
    return <div className={`planner-grid planner-${kind}-grid`} style={{ gridTemplateColumns: `repeat(${container.columns}, var(--planner-slot-size))` }}
      role="group" aria-label={`${container.name} slots`} {...(kind === 'bank' ? gridHandlers(container.id) : {})}>
      {indices.map((index) => slot(container.id, plan.slots[container.id][index], index))}
      {kind === 'bank' && selectionBox(container.id)}
    </div>;
  }

  function exportCsv() {
    const url = URL.createObjectURL(new Blob([characterPlanCsv(plan, containers, build, itemMap)], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a'); link.href = url; link.download = `${build}-inventory-plan.csv`;
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importCsv(file: File) {
    const generation = transferGeneration.current;
    if (file.size > 5 * 1024 * 1024) throw new Error('CSV must be smaller than 5 MB.');
    const text = await file.text();
    if (!alive.current || generation !== transferGeneration.current) return;
    const next = importCharacterPlanCsv(text, plan, containers, build, itemMap);
    finishDrag(); commit(next);
  }

  function editItem(area: string, index: number, opener: HTMLElement) {
    if (area === 'staging') return;
    const location = plannerSlotLocation(area, index);
    const id = location && plan.slots[location.area]?.[location.index];
    if (!location || !id) return;
    setEditRequest({ opener, choice: { ...location, id,
      label: location.area === 'equipment' ? `Worn ${plannerWornSlots[location.index].name}`
        : `${containers.find((container) => container.id === location.area)!.name} slot ${location.index + 1}`,
      metadata: plannerItemMetadata(plan, location.area, location.index, itemMap, build)! } });
  }

  function cancelTransfer() {
    transferGeneration.current++; setTransferRequest(null);
  }

  return <div className="planner" onKeyDown={(event) => {
    if ((event.target as HTMLElement).closest('input, textarea, select')) return;
    if (event.key === 'Escape') { setSelection(null); setMessage(''); }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selection) { event.preventDefault(); remove(selection); }
  }}>
    <header className="planner-toolbar" ref={toolbarRef} data-collapsed={headerCollapsed}>
      <div className="planner-header-controls">
        <button type="button" className="planner-header-toggle" aria-expanded={!headerCollapsed} aria-controls={headerContentId}
          aria-label={headerCollapsed ? 'Show planner header' : 'Hide planner header'} title={headerCollapsed ? 'Show planner header' : 'Hide planner header'}
          onClick={() => setHeaderCollapsed((collapsed) => !collapsed)}>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={headerCollapsed ? 'm6 6 6 6 6-6M6 12l6 6 6-6' : 'm6 12 6-6 6 6M6 18l6-6 6 6'} />
          </svg>
        </button>
        <div className="planner-actions" role="group" aria-label="Planner actions">
          <button type="button" className="planner-history-button" aria-label="Undo" title="Undo" disabled={!canUndo} onClick={undo}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m9 5-5 5 5 5M4 10h9a6 6 0 0 1 6 6v3" />
            </svg>
          </button>
          <button type="button" className="planner-history-button" aria-label="Redo" title="Redo" disabled={!canRedo} onClick={redo}>
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m15 5 5 5-5 5M20 10h-9a6 6 0 0 0-6 6v3" />
            </svg>
          </button>
          <div className="planner-csv-actions">
            <button type="button" className="planner-import" onClick={(event) => { transferGeneration.current++; setTransferRequest({ mode: 'import', opener: event.currentTarget }); }}><span>Import</span></button>
            <button type="button" className="planner-export" onClick={(event) => { transferGeneration.current++; setTransferRequest({ mode: 'export', opener: event.currentTarget }); }}><span>Export</span></button>
          </div>
        </div>
      </div>
      <InventoryCharacters characters={characters} active={plan.activeCharacterId!}
        onSelect={id => {
          cancelSort(); finishDrag(); cancelMarquee(); setSelection(null); setEditRequest(null); setMessage('');
          setHistory(previous => ({ ...previous, present: selectPlannerCharacter(previous.present, id) }));
        }}
        onAdd={() => {
          cancelSort(); finishDrag(); cancelMarquee(); setSelection(null); setEditRequest(null); setMessage('');
          setHistory(previous => ({ ...previous, present: addPlannerCharacter(previous.present, containers) }));
        }}
        onRename={renameCharacter}
        onDelete={id => {
          cancelSort(); finishDrag(); cancelMarquee();
          // The automatic empty replacement belongs to deletion's Undo/Redo, unlike an explicit Add.
          commit(deletePlannerCharacter(plan, id), characters.length > 1);
        }} />
      {message && <p className="planner-status" role="status">{message}</p>}
      {storageError && <p role="alert">Autosave unavailable.</p>}
      {tradeability.error && <p role="alert">{tradeability.error} <button type="button" onClick={tradeability.retry}>Retry</button></p>}
      <div className="planner-header-content" id={headerContentId} hidden={headerCollapsed}>
        <div className="planner-search-row">
          <ItemSearch label="Planner items, sets, monster drops or racing drops" placeholder="Search items / sets / monster drops / racing drops..." noMatchesText="No matching items, sets or drops."
            items={searchChoices} describe={describeChoice} optionClassName={choiceClassName} groupOrder={choiceGroupOrder} clearOnSelect onSelect={chooseSearch} />
        </div>
        {setsError && <p role="alert">Could not load item sets.</p>}
        {drops.error && <p role="alert">Could not load monster or racing drops.</p>}
        <section className="planner-staging-section" aria-labelledby="planner-staging-title">
          <div className="planner-panel-heading">
            <h2 id="planner-staging-title">Staging</h2>
            <div className="planner-panel-tools">
              <span className="muted">{plan.staging.length}</span>
              <button type="button" className="planner-move-button" aria-label="Move staging items" title="Move staging items"
                disabled={!plan.staging.length} onClick={(event) => setMoveRequest(event.currentTarget)}>
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 3v12m-4-4 4 4 4-4M5 14v6h14v-6" />
                </svg>
              </button>
              <button type="button" className="planner-layout-button" aria-label={`Use ${stagingLayout === 'vertical' ? 'horizontal' : 'vertical'} staging lanes`}
                title={`Use ${stagingLayout === 'vertical' ? 'horizontal' : 'vertical'} staging lanes`}
                onClick={() => { setStagingLayout((layout) => layout === 'vertical' ? 'horizontal' : 'vertical'); cancelMarquee(); }}>
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  {stagingLayout === 'vertical'
                    ? <><rect x="3" y="3" width="18" height="4" rx="1" /><rect x="3" y="10" width="18" height="4" rx="1" /><rect x="3" y="17" width="18" height="4" rx="1" /></>
                    : <><rect x="3" y="3" width="4" height="18" rx="1" /><rect x="10" y="3" width="4" height="18" rx="1" /><rect x="17" y="3" width="4" height="18" rx="1" /></>}
                </svg>
              </button>
              {selectionButton('staging', 'staging')}
              {trashButton('staging', 'Staging')}
            </div>
          </div>
          <div className="planner-staging-frame" ref={stagingFrameRef} data-layout={stagingLayout}>
            <div ref={stagingRef} className={`planner-staging${hover === 'staging' ? ' is-drop-target' : ''}`} data-layout={stagingLayout}
              role="region" tabIndex={0} aria-label="Unplaced items" onPointerDown={startStagingPan} onPointerMove={moveStagingPan} onPointerUp={endStagingPan}
              onPointerCancel={endStagingPan} onLostPointerCapture={endStagingPan}
              onContextMenu={(event) => event.preventDefault()}
              onClickCapture={(event) => {
                if (suppressStagingClick.current && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); suppressStagingClick.current = false; }
              }}
              onClick={(event) => {
                if (selection && selection.area !== 'staging' && (event.target === event.currentTarget || (event.target as HTMLElement).classList.contains('planner-staging-lanes'))) place(selection, 'staging', plan.staging.length);
              }} onKeyDown={(event) => {
                if (event.target === event.currentTarget && selection && selection.area !== 'staging' && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault(); place(selection, 'staging', plan.staging.length);
                }
              }}
              onDragOver={(event) => allowDrop(event, 'staging')} onDrop={(event) => drop(event, 'staging', plan.staging.length)}>
              <div className="planner-staging-lanes">
                {stagingLanes.map((lane) => <section className="planner-staging-lane" key={lane.id} data-lane={lane.id} aria-label={lane.name}>
                  <h3><span>{lane.name}</span></h3>
                  <div className="planner-staging-items">{lane.cells.map((index, position) => <div className="planner-staging-entry" key={position}>
                    {stagingSeparator(lane, position)}
                    {index === null ? emptyStagingSlot(lane, position) : slot('staging', plan.staging[index], index)}
                    {position === lane.cells.length - 1 && stagingSeparator(lane, position + 1)}
                  </div>)}</div>
                </section>)}
              </div>
              {selectionBox('staging')}
            </div>
            <span className="planner-scroll-fade planner-scroll-fade-top" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m4 10 4-4 4 4" /></svg></span>
            <span className="planner-scroll-fade planner-scroll-fade-bottom" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m4 6 4 4 4-4" /></svg></span>
            <span className="planner-scroll-fade planner-scroll-fade-left" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m10 4-4 4 4 4" /></svg></span>
            <span className="planner-scroll-fade planner-scroll-fade-right" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m6 4 4 4-4 4" /></svg></span>
          </div>
        </section>
      </div>
    </header>
    <div className="planner-containers">
      <div id="planner-character-storage" role="region" aria-label={`${characters.find(character => character.id === plan.activeCharacterId)!.name} inventory and banks`}>
      {containers.filter((container) => container.id !== 'equipment').map((container) => <section key={container.id} className="planner-panel planner-storage" aria-labelledby={`planner-${container.id}-title`}>
        <div className="planner-panel-heading">
          <div className="planner-container-heading">
            <button type="button" className="planner-container-toggle" aria-expanded={!collapsedContainers[container.id]}
              aria-controls={`planner-${container.id}-grid`}
              aria-label={`${collapsedContainers[container.id] ? 'Show' : 'Hide'} ${container.name}`}
              title={`${collapsedContainers[container.id] ? 'Show' : 'Hide'} ${container.name}`}
              onClick={() => {
                setCollapsedContainers((previous) => ({ ...previous, [container.id]: !previous[container.id] }));
                if (!collapsedContainers[container.id]) {
                  const area = container.id === 'inventory' ? plannerInventoryCanvas : container.id;
                  setSelection((previous) => previous?.area === area ? null : previous);
                }
              }}>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={collapsedContainers[container.id] ? 'm6 6 6 6 6-6M6 12l6 6 6-6' : 'm6 12 6-6 6 6M6 18l6-6 6 6'} />
              </svg>
            </button>
            <h2 id={`planner-${container.id}-title`}>
              <img className={`planner-container-icon planner-container-icon-${container.id}`} src={containerIcon(container.id)} alt="" width={24} height={24} draggable={false} />
              {container.name}
            </h2>
          </div>
          <div className="planner-panel-tools">
            <span className="muted">{plan.slots[container.id].filter(Boolean).length + (container.id === 'inventory' ? plan.slots.equipment.filter(Boolean).length : 0)}/{container.size + (container.id === 'inventory' ? plannerWornSlots.length : 0)}</span>
            <button type="button" className="planner-sort-button" aria-label={`Auto-sort ${container.name}`} title={`Auto-sort ${container.name}`}
              onClick={(event) => setSortRequest({ area: container.id, name: container.name, opener: event.currentTarget })}>
              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 5h11M3 10h8M3 15h5M18 4v16m-4-4 4 4 4-4" />
              </svg>
            </button>
            {selectionButton(container.id === 'inventory' ? plannerInventoryCanvas : container.id, container.name)}
            {trashButton(container.id, container.name)}
          </div>
        </div>
        <div className="planner-grid-scroll" id={`planner-${container.id}-grid`} hidden={collapsedContainers[container.id]}
          role="region" aria-label={`${container.name} grid`} tabIndex={0}>
          {container.id === 'inventory' ? <div className="planner-inventory-canvas" {...gridHandlers(plannerInventoryCanvas)}>
            {storageGrid(containers.find((area) => area.id === 'equipment')!)}
            {storageGrid(container)}
            {selectionBox(plannerInventoryCanvas)}
          </div> : storageGrid(container)}
        </div>
      </section>)}
      </div>
    </div>
    {addRequest && <InventoryAddDialog build={build} request={addRequest} onCancel={() => setAddRequest(null)}
      onAdd={(ids) => { add(ids); setAddRequest(null); }} />}
    {editRequest && <InventoryItemDialog {...editRequest} build={build} items={items}
      onCancel={() => setEditRequest(null)} onSave={(choice, metadata, itemId) => {
        setHistory((previous) => {
          if (previous.present.slots[choice.area][choice.index] !== choice.id) return previous;
          const next = editPlannerItem(previous.present, choice.area, choice.index, metadata, itemId);
          return samePlannerState(previous.present, next, itemMap) ? previous
            : { past: [...previous.past.slice(-49), previous.present], present: next, future: [] };
        });
        setEditRequest(null); setMessage('');
      }} />}
    {transferRequest && <InventoryTransferDialog {...transferRequest} build={build} items={items} characters={characters}
      onImport={importCsv} onExport={exportCsv} onCancel={cancelTransfer} onDatabaseImport={(imported) => {
        finishDrag();
        setHistory(previous => {
          const next = importPlannerCharacters(previous.present, imported, containers);
          return samePlannerState(previous.present, next, itemMap) ? previous
            : { past: [...previous.past.slice(-49), previous.present], present: next, future: [] };
        });
        setSelection(null); setMessage('');
      }} />}
    {sortRequest && <InventorySortDialog name={sortRequest.name} opener={sortRequest.opener} initialOptions={sortOptions}
      onSort={sortStorage} onCancel={cancelSort} />}
    {moveRequest && <InventoryMoveDialog containers={containers} plan={plan} selectedIndices={selection?.area === 'staging' ? selection.indices : undefined}
      initialDestination={moveDestination} opener={moveRequest}
      onMove={moveStaging} onCancel={() => setMoveRequest(null)} />}
    {clearRequest && <ClearSectionDialog name={clearRequest.name} opener={clearRequest.opener}
      onCancel={() => setClearRequest(null)} onConfirm={() => {
        const { area } = clearRequest;
        commit(area === 'staging' ? { ...plan, staging: [], stagingOffsets: [] }
          : clearPlannerAreas(plan, area === 'inventory' ? ['inventory', 'equipment'] : [area]));
        setClearRequest(null);
      }} />}
  </div>;
}

export default function InventoryPlanner() {
  const { build } = useParams();
  const entry = useBuildEntry(build);
  const items = useIndex<ItemIndexEntry>(build, 'items');
  const sets = useIndex<ItemSetIndexEntry>(build, 'item-sets');
  const label = entry?.displayName ?? build;
  useDocumentTitle(`Inventory Planner${TITLE_SEPARATOR}${label ?? ''}`);
  return <section className="inventory-planner-page">
    <p className="breadcrumb muted"><Link to={`/${build}`}>{label}</Link></p>
    <h1>Inventory Planner</h1>
    <p className="muted"><b>Left click / Tap:</b> Select / deselect / place item(s). <br/> <b>Right click / Long press:</b> Edit item count / combinations / expiration. <br/> <b>Right click and drag:</b> Select an area of items.</p>
    {items.loading && <p role="status">Loading items…</p>}
    {items.error && <p role="alert">Could not load items. <button type="button" className="index-control-button" onClick={() => window.location.reload()}>Reload to retry</button></p>}
    {build && items.rows && <Planner key={build} build={build} items={items.rows} sets={sets.rows ?? []} setsError={Boolean(sets.error)} />}
  </section>;
}
