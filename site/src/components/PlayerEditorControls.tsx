import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { PlannerButton, PlannerDialog, PlannerPanel, PlannerScroll, PlannerTrashButton } from './PlannerUi';
import Icon from './Icon';
import { appearanceFields, completeAllMissions, maskBit, resetAllMissions, setMaskBit, supportsBoosters, unlockEligibleNanos, type EditorPlayer, type ProfileField } from '../data/playerEditor';
import type { PlayerEditorData } from '../data/playerEditorCatalog';
import { resetPlayerSection, type PlayerResetSection } from '../data/playerEditorReset';
import { latestRacingTimeForScore, racingScore } from '../data/racingScore';
import { appearanceChoices, appearanceColors, bodyNames, heightNames, randomPlayerAppearance } from '../data/playerAppearance';
import { activeMissionSlots, canStartMission, missionKind, missionSlotGroups } from '../data/playerMissionSlots';
import { compareEditorMissions, missionOriginLabel } from '../data/playerMissionOrigins';
import { availableGuides, TAROS_CAP, WARP_HEIGHT } from '../data/playerProfileRules';
import { useIndex } from '../data/useIndex';
import type { Area, ItemIndexEntry, NanoPower, Ref } from '../data/types';
import { MINIMAP_PX, PX_PER_GAME_UNIT, worldToPx } from '../data/minimapCoords';
import { MAX_ITEM_INTEGER, type PlannerTimeLimit } from '../data/inventoryItemMetadata';

function ResetAllButton({ player, section, label, data, build, onChange }: {
  player: EditorPlayer; section: PlayerResetSection; label: string; data: PlayerEditorData; build: string; onChange: (player: EditorPlayer) => void;
}) {
  const reset = resetPlayerSection(player, section, data, build);
  return <PlannerButton type="button" aria-label={`Reset all ${label}`} disabled={reset === player} onClick={() => onChange(reset)}>Reset All</PlannerButton>;
}

export function EditorDialog({
  title,
  children,
  onClose,
  busy = false
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  return <PlannerDialog title={title} className="planner-transfer-dialog player-editor-dialog" onClose={onClose} busy={busy}>
    <fieldset disabled={busy}>{children}</fieldset>
  </PlannerDialog>;
}
function clampNumberInput(text: string, min: number, max: number): string {
  if (!text) return text;
  const value = Number(text);
  return value < min ? String(min) : value > max ? String(max) : text;
}
export function EditorNumber({
  label,
  value,
  onChange,
  min,
  max
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return <label>{label}<input type="number" min={min} max={max} step="1" value={text} onChange={e => {
      const text = clampNumberInput(e.target.value, min, max);
      setText(text);
      const n = Number(text);
      if (text && Number.isSafeInteger(n) && n >= min && n <= max) onChange(n);
    }} onBlur={() => setText(String(value))} /></label>;
}
export function EditorProfile({
  player,
  onChange,
  fmCap,
  build,
  data
}: {
  player: EditorPlayer;
  onChange: (p: EditorPlayer, identity?: boolean) => void;
  fmCap: number;
  build: string;
  data: PlayerEditorData;
}) {
  const npcs = useIndex<Ref>(build, 'npcs');
  const guides = availableGuides(Number(player.profile.Level));
  const set = (f: ProfileField, v: number | string, identity = false) => onChange({
    ...player,
    profile: {
      ...player.profile,
      [f]: v
    }
  }, identity);
  return <PlannerPanel title="Profile" tools={<ResetAllButton player={player} section="profile" label="Profile" data={data} build={build} onChange={onChange} />}><div className="planner-fields">
    <EditorNumber label="Level" value={Number(player.profile.Level)} min={1} max={36} onChange={v => set('Level', v)} />
    {(['Taros', 'FusionMatter', 'BatteryW', 'BatteryN'] as const).map(f => <EditorNumber key={f} label={{
        Taros: 'Taros',
        FusionMatter: 'Fusion Matter',
        BatteryW: 'Weapon Boost',
        BatteryN: 'Nano Potion'
      }[f]} value={Number(player.profile[f])} min={0} max={f.startsWith('Battery') ? 9999 : f === 'FusionMatter' ? fmCap : TAROS_CAP} onChange={v => set(f, v)} />)}
    <fieldset className="player-editor-guide-picker"><legend>Guide</legend><div className="player-editor-guides">{([[1, 'Edd'], [2, 'Dexter'], [3, 'Mojo Jojo'], [4, 'Ben'], [5, 'Computress']] as const).map(([id, name]) => <PlannerButton key={id} type="button" className="player-editor-guide" aria-label={name} title={name} aria-pressed={Number(player.profile.Mentor) === id} disabled={!guides.includes(id)} onClick={() => set('Mentor', id)}><Icon src={npcs.rows?.find(n => n.name === name)?.icon ?? ''} size={64} /></PlannerButton>)}</div></fieldset>
  </div></PlannerPanel>;
}
export function EditorAppearance({
  player,
  build,
  data,
  onChange
}: {
  player: EditorPlayer;
  build: string;
  data: PlayerEditorData;
  onChange: (p: EditorPlayer) => void;
}) {
  const a = player.appearance;
  const randomize = <PlannerButton type="button" aria-label="Randomize appearance" onClick={() => onChange({ ...player, appearance: randomPlayerAppearance(build, data.catalog.appearance) })}>Randomize</PlannerButton>;
  if (!a) return <PlannerPanel title="Appearance" tools={randomize}><p>No saved appearance.</p></PlannerPanel>;
  const options = (field: typeof appearanceFields[number]) => appearanceChoices(field, a.Gender, build, data.catalog.appearance);
  const colors = appearanceColors(build);
  const set = (f: typeof appearanceFields[number], value: number) => {
    const next = { ...a, [f]: value };
    if (f === 'Gender') {
      next.HairStyle = value === 1 ? 1 : 25;
      next.FaceStyle = value === 1 ? 1 : 6;
    }
    onChange({ ...player, appearance: next });
  };
  const carousel = (f: 'Body' | 'Height' | 'HairStyle' | 'FaceStyle', label: string) => {
    const choices = options(f), index = choices.indexOf(a[f]);
    const name = f === 'Body' ? bodyNames[a[f]] : f === 'Height' ? heightNames[a[f]] : f === 'FaceStyle' ? data.catalog.appearance?.faces.find(v => v.id === a[f])?.name : data.catalog.appearance?.hairstyles.find(v => v.id === a[f])?.name;
    const displayName = f === 'HairStyle' || f === 'FaceStyle' ? name?.toLowerCase().replace(/[a-z]+(?:['’][a-z]+)*/g, word => word[0].toUpperCase() + word.slice(1)) : name;
    return <div className={`player-editor-appearance-choice player-editor-appearance-${f}`}><span>{label}</span><div className="player-editor-carousel"><PlannerButton type="button" aria-label={`Previous ${label.toLowerCase()}`} onClick={() => set(f, choices[(index - 1 + choices.length) % choices.length])}>‹</PlannerButton><output>{displayName ?? `Imported (${a[f]})`}</output><PlannerButton type="button" aria-label={`Next ${label.toLowerCase()}`} onClick={() => set(f, choices[(index + 1) % choices.length])}>›</PlannerButton></div></div>;
  };
  const swatches = (f: keyof typeof colors, label: string) => <fieldset className={`player-editor-color-picker player-editor-appearance-${f}`}><legend>{label}</legend><div className="player-editor-swatches">{colors[f].map((color, index) => <button type="button" key={index} className="player-editor-color" style={{ backgroundColor: color }} title={`${label} ${index + 1}`} aria-label={`${label} ${index + 1}`} aria-pressed={a[f] === index + 1} onClick={() => set(f, index + 1)} />)}</div></fieldset>;
  return <PlannerPanel title="Appearance" tools={randomize}><div className="player-editor-appearance">
    <div className="player-editor-genders" role="group" aria-label="Gender">{[[1, 'Boy'], [2, 'Girl']].map(([id, name]) => <PlannerButton type="button" key={id} aria-pressed={a.Gender === id} onClick={() => set('Gender', Number(id))}>{name}</PlannerButton>)}</div>
    <div className="player-editor-appearance-tiles">
      {carousel('Height', 'Height')}{carousel('Body', 'Build')}
      {carousel('HairStyle', 'Hairstyle')}{carousel('FaceStyle', 'Face')}
      {swatches('HairColor', 'Hair color')}{swatches('EyeColor', 'Eye color')}{swatches('SkinColor', 'Skin color')}
    </div>
  </div></PlannerPanel>;
}

export function EditorPosition({
  player,
  data,
  build,
  onChange
}: {
  player: EditorPlayer;
  data: PlayerEditorData;
  build: string;
  onChange: (p: EditorPlayer) => void;
}) {
  const clipId = useId();
  const [area, setArea] = useState(() => data.areas.find(a => Number(player.profile.XCoordinate) >= a.x && Number(player.profile.XCoordinate) < a.x + a.width && Number(player.profile.YCoordinate) >= a.y && Number(player.profile.YCoordinate) < a.y + a.height)?.id ?? data.areas[0]?.id ?? '');
  const current = data.areas.find(a => a.id === area);
  const x = Number(player.profile.XCoordinate), y = Number(player.profile.YCoordinate);
  useEffect(() => {
    const containing = data.areas.find(a => x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height);
    if (containing) setArea(containing.id);
  }, [x, y, data.areas]);
  const map = useMemo(() => current ? { ...worldToPx(current.x, current.y + current.height), width: current.width * PX_PER_GAME_UNIT, height: current.height * PX_PER_GAME_UNIT } : null, [current]);
  const marker = worldToPx(x, y);
  const choose = (nextX: number, nextY: number) => {
    if (!current) return;
    onChange({ ...player, profile: { ...player.profile,
      XCoordinate: Math.round(Math.max(current.x, Math.min(current.x + current.width - 1, nextX))),
      YCoordinate: Math.round(Math.max(current.y, Math.min(current.y + current.height - 1, nextY))), ZCoordinate: WARP_HEIGHT } });
  };
  return <PlannerPanel title="Position" tools={<ResetAllButton player={player} section="position" label="Position" data={data} build={build} onChange={onChange} />}><label>Area<select className="styled-select" value={area} onChange={e => setArea(e.target.value)}>{data.areas.map(a => <option key={a.id} value={a.id}>{a.fullName}</option>)}</select></label>{map && <svg className="player-editor-map" width={map.width} height={map.height} style={{ width: `min(100%, ${600 * map.width / map.height}px)` }} viewBox={`${map.px} ${map.py} ${map.width} ${map.height}`} role="img" tabIndex={0} aria-label="Choose a position on the map" onClick={e => {
    const transform = e.currentTarget.getScreenCTM();
    if (!transform) return;
    const point = e.currentTarget.createSVGPoint(); point.x = e.clientX; point.y = e.clientY;
    const local = point.matrixTransform(transform.inverse());
    choose(local.x / PX_PER_GAME_UNIT, (MINIMAP_PX - local.y) / PX_PER_GAME_UNIT);
  }} onKeyDown={e => {
    const movement: Record<string, [number, number]> = { ArrowLeft: [-100, 0], ArrowRight: [100, 0], ArrowUp: [0, 100], ArrowDown: [0, -100] };
    const offset = movement[e.key]; if (!offset) return;
    e.preventDefault(); choose(x + offset[0], y + offset[1]);
  }}><defs><clipPath id={clipId}><rect x={map.px} y={map.py} width={map.width} height={map.height} /></clipPath></defs><g clipPath={`url(#${clipId})`}><image href="/minimap/all.png" width="2048" height="2048" /><circle cx={marker.px} cy={marker.py} r={map.width / 65} className="player-editor-map-current" /></g></svg>}
    {current && <div className="planner-fields player-editor-coordinates"><EditorNumber label="X" value={x} min={current.x} max={current.x + current.width - 1} onChange={value => choose(value, y)} /><EditorNumber label="Y" value={y} min={current.y} max={current.y + current.height - 1} onChange={value => choose(x, value)} /></div>}
  </PlannerPanel>;
}

function dateInput(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 16) : '';
}
function EditorDateTime({
  value,
  onChange,
  label = 'Expires (UTC)'
}: {
  value: number;
  onChange: (time: number) => void;
  label?: string;
}) {
  const display = dateInput(value).replace('T', ' ');
  const [text, setText] = useState(display);
  useEffect(() => setText(display), [display]);
  return <label>{label}<input type="text" inputMode="text" placeholder="YYYY-MM-DD HH:mm" value={text} onChange={e => {
      const text = e.target.value;
      setText(text);
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(text)) return;
      const time = Date.parse(text.replace(' ', 'T') + ':00Z') / 1000;
      if (Number.isInteger(time) && dateInput(time).replace('T', ' ') === text) onChange(time);
    }} onBlur={() => setText(display)} /></label>;
}
export function EditorBoosters({
  player,
  build,
  onChange
}: {
  player: EditorPlayer;
  build: string;
  onChange: (p: EditorPlayer) => void;
}) {
  const supported = supportsBoosters(build);
  const items = useIndex<ItemIndexEntry>(supported ? build : undefined, supported ? 'items' : undefined);
  if (!supported) return null;
  const maxBoosterDays = Math.floor((MAX_ITEM_INTEGER - Math.floor(Date.now() / 1000)) / 86400);
  const itemIcon = (id: number) => items.rows?.find(item => item.id === `7-${id}`)?.icon ?? '';
  const names = ['Quester Booster', 'Fusion Hunter Booster', 'Infected Zone Racer Booster'];
  const register = (slot: number, time: PlannerTimeLimit) => onChange({
    ...player,
    boosters: [...player.boosters.filter(b => b.slot !== slot), {
      slot,
      id: [155, 153, 154][slot - 9],
      opt: 1,
      time
    }].sort((a, b) => a.slot - b.slot)
  });
  return <PlannerPanel title="Nanocom Boosters" tools={<PlannerButton type="button" className="player-editor-booster-dx" onClick={() => {
    const time = {
      afterExportSeconds: 604800
    };
    onChange({
      ...player,
      boosters: [9, 10, 11].map(slot => ({
        slot,
        id: [155, 153, 154][slot - 9],
        opt: 1,
        time
      }))
    });
  }}><Icon src={itemIcon(156)} size={28} />Super Booster DX</PlannerButton>}>{[9, 10, 11].map(slot => {
      const b = player.boosters.find(v => v.slot === slot);
      return <div className="player-editor-booster" key={slot}><Icon src={itemIcon([155, 153, 154][slot - 9])} size={40} /><strong>{names[slot - 9]}</strong>{b ? <><label>Expiration<select className="styled-select" value={typeof b.time === 'number' ? 'absolute' : 'relative'} onChange={e => register(slot, e.target.value === 'relative' ? {
              afterExportSeconds: 604800
            } : Math.floor(Date.now() / 1000) + (typeof b.time === 'number' ? 604800 : b.time.afterExportSeconds))}><option value="relative">After export</option><option value="absolute">Date (UTC)</option></select></label>{typeof b.time === 'number' ? <EditorDateTime value={b.time} onChange={time => register(slot, time)} /> : <EditorNumber label="Days after export" value={b.time.afterExportSeconds / 86400} min={1} max={maxBoosterDays} onChange={days => register(slot, {
            afterExportSeconds: days * 86400
          })} />}<PlannerTrashButton type="button" onClick={() => onChange({
            ...player,
            boosters: player.boosters.filter(v => v.slot !== slot)
          })} label={`Remove ${names[slot - 9]} booster`} /></> : <PlannerButton type="button" onClick={() => register(slot, {
          afterExportSeconds: 604800
        })}>Register</PlannerButton>}</div>;
    })}</PlannerPanel>;
}
export function EditorNanos({
  player,
  data,
  build,
  onChange
}: {
  player: EditorPlayer;
  data: PlayerEditorData;
  build: string;
  onChange: (p: EditorPlayer) => void;
}) {
  const slots = ['Nano1', 'Nano2', 'Nano3'] as const;
  const [selectedSlot, setSelectedSlot] = useState<typeof slots[number] | null>(null);
  const emptySlot = selectedSlot && Number(player.profile[selectedSlot]) === 0 ? selectedSlot : null;
  const powerLabel = (power: NanoPower) => (power.typeName || 'Unknown power').trim().replace(/\s+/g, ' ').replace(/\bHEALTH\b/gi, 'Heal').toLowerCase().replace(/\b[a-z]/g, letter => letter.toUpperCase());
  const equip = (id: number) => {
    if (!emptySlot || !player.nanos.some(n => n.id === id)) return;
    const profile = { ...player.profile };
    for (const field of slots) if (Number(profile[field]) === id) profile[field] = 0;
    profile[emptySlot] = id;
    onChange({ ...player, profile });
    setSelectedSlot(null);
  };
  const unlocked = unlockEligibleNanos(player, data.catalog);
  return <PlannerPanel title="Nanos" tools={<><PlannerButton type="button" title="Unlock all Nanos available at this level" disabled={unlocked === player} onClick={() => onChange(unlocked)}>Unlock All</PlannerButton><ResetAllButton player={player} section="nanos" label="Nanos" data={data} build={build} onChange={onChange} /></>}><div className="player-editor-equipped-nanos" role="group" aria-label="Equipped Nanos">{slots.map((slot, index) => {
    const id = Number(player.profile[slot]), nano = data.nanos.find(n => n.id === id);
    const owned = player.nanos.find(n => n.id === id), power = nano?.powers.find(p => p.skillId === owned?.skill);
    return <PlannerButton key={slot} type="button" className="player-editor-equipped-nano" data-combat-type={nano?.nanoType} aria-pressed={emptySlot === slot} title={id ? `Unequip ${nano?.name ?? `Nano ${id}`}` : `Select empty Nano slot ${index + 1}`} aria-label={id ? `Unequip ${nano?.name ?? `Nano ${id}`} from slot ${index + 1}` : `Nano slot ${index + 1}: Empty`} onClick={() => { if (id) onChange({ ...player, profile: { ...player.profile, [slot]: 0 } }); setSelectedSlot(slot); }}>
      <span className="player-editor-nano-slot-number">{index + 1}</span><Icon src={nano?.icon ?? ''} size={64} /><strong>{nano?.name ?? (id ? `Nano ${id}` : 'Empty')}</strong>{nano && <small className="player-editor-nano-type">{nano.nanoType}</small>}
      {power && <span className="player-editor-equipped-power"><Icon src={power.skillIcon || power.icon} size={24} /><span>{powerLabel(power)}</span></span>}
    </PlannerButton>;
  })}</div><PlannerScroll label="Nanos" className="player-editor-nanos-scroll"><div className="player-editor-nanos">{data.nanos.filter(n => n.obtainable !== false).map(n => {
    const owned = player.nanos.find(v => v.id === n.id), rule = data.catalog.nanos.find(v => v.id === n.id)!;
    const eligible = rule.level <= Number(player.profile.Level);
    return <div className="player-editor-nano" key={n.id} data-owned={Boolean(owned)} data-combat-type={n.nanoType}>
      <input className="player-editor-nano-owned" type="checkbox" aria-label={`Own ${n.name}`} disabled={rule.available === false && !owned || rule.mandatory && eligible && Boolean(owned)} checked={Boolean(owned)} onChange={e => onChange({ ...player,
        nanos: e.target.checked ? [...player.nanos, { id: n.id, skill: n.powers[0]?.skillId ?? 0, stamina: 150 }] : player.nanos.filter(v => v.id !== n.id)
      })} />
      <PlannerButton type="button" className="player-editor-nano-identity" disabled={!owned || !emptySlot} aria-label={`Equip ${n.name}${emptySlot ? ` in slot ${slots.indexOf(emptySlot) + 1}` : ' — choose an empty slot'}`} onClick={() => equip(n.id)}><Icon src={n.icon} size={40} /><span>{n.name}<small><span className="player-editor-nano-type">{n.nanoType}</span> / Lv {rule.level}{rule.mandatory ? ' / Required' : ''}</small>{owned && !n.powers.some(p => p.skillId === owned.skill) && <small>Imported power ({owned.skill})</small>}</span></PlannerButton>
      <div className="player-editor-nano-actions" role="group" aria-label={`${n.name} powers`}>

        {n.powers.map(power => <PlannerButton key={power.skillId} type="button" className="player-editor-nano-power" aria-label={`${n.name}: ${powerLabel(power)}`} aria-pressed={owned?.skill === power.skillId} disabled={!owned} onClick={() => onChange({ ...player, nanos: player.nanos.map(v => v.id === n.id ? { ...v, skill: power.skillId } : v) })}><Icon src={power.skillIcon || power.icon} size={28} /><span>{powerLabel(power)}</span></PlannerButton>)}
      </div>
    </div>;
  })}</div></PlannerScroll></PlannerPanel>;
}

export function EditorMissions({
  player,
  data,
  onChange
}: {
  player: EditorPlayer;
  data: PlayerEditorData;
  onChange: (p: EditorPlayer) => void;
}) {
  const [query, setQuery] = useState(''),
    [mode, setMode] = useState('all'),
    [type, setType] = useState('all');
  const missions = data.catalog.missions.filter(m => (m.name.toLowerCase().includes(query.toLowerCase()) || String(m.id) === query) && (mode === 'all' || maskBit(player.missions, m.id - 1) === (mode === 'completed')) && (type === 'all' || missionKind(m) === type))
    .sort(compareEditorMissions);
  const complete = (id: number, value: boolean) => {
    if (!player.missions || player.missions.length !== 128) return;
    const m = data.catalog.missions.find(v => v.id === id)!;
    onChange({
      ...player,
      missions: setMaskBit(player.missions, id - 1, value),
      tasks: value ? player.tasks.filter(t => !m.tasks.includes(t.task)) : player.tasks
    });
  };
  const slots = activeMissionSlots(player.tasks, data.catalog);
  const completed = completeAllMissions(player, data.catalog);
  const allCompleted = completed === player;
  const reset = resetAllMissions(player);
  return <PlannerPanel title="Missions" tools={<><PlannerButton type="button" disabled={allCompleted} onClick={() => onChange(completed)}>Complete All</PlannerButton><PlannerButton type="button" disabled={reset === player} onClick={() => onChange(reset)}>Reset All</PlannerButton></>}><div className="player-editor-mission-groups">{missionSlotGroups.map(group => <section key={group.kind} className="player-editor-active-mission-group" aria-label={`${group.label} slots`}>
    <h3>{group.label} ({slots[group.kind].length}/{group.capacity})</h3>
    <div className="player-editor-active-mission-slots">{Array.from({ length: Math.max(group.capacity, slots[group.kind].length) }, (_, index) => {
      const task = slots[group.kind][index];
      const mission = task && data.catalog.missions.find(m => m.tasks.includes(task.task));
      return <div key={task?.key ?? `empty-${index}`} className={`player-editor-active-mission${task ? '' : ' is-empty'}`}>
        <span className="player-editor-mission-slot-number">{index + 1}</span>{task && <Icon src={mission?.icon || '/minimap/mapicons/mission_start_npc.png'} size={36} className="player-editor-mission-icon" />}<span className="player-editor-mission-name">{task ? mission?.name ?? `Task ${task.task}` : 'Empty'}</span>
        {task && <PlannerTrashButton type="button" label={`Remove active task ${task.task}`} onClick={() => onChange({ ...player, tasks: player.tasks.filter(t => t.key !== task.key) })} />}
      </div>;
    })}</div>
  </section>)}</div><div className="player-editor-search player-editor-mission-search"><input type="search" placeholder="Search missions…" aria-label="Search missions" value={query} onChange={e => setQuery(e.target.value)} /><select aria-label="Mission completion filter" className="styled-select" value={mode} onChange={e => setMode(e.target.value)}><option value="all">All missions</option><option value="completed">Completed</option><option value="incomplete">Incomplete</option></select><select aria-label="Mission type filter" className="styled-select" value={type} onChange={e => setType(e.target.value)}><option value="all">All types</option><option value="nano">Nano</option><option value="guide">Guide</option><option value="world">World</option></select></div><PlannerScroll label="Mission completion" className="player-editor-scroll">{missions.map(m => {
        const done = maskBit(player.missions, m.id - 1),
          active = player.tasks.some(t => m.tasks.includes(t.task));
        const originLabel = missionOriginLabel(m);
        return <div className="player-editor-mission" key={m.id}><label><input type="checkbox" disabled={player.missions?.length !== 128 || m.id < 1 || m.id > 1024} checked={done} onChange={e => complete(m.id, e.target.checked)} /><Icon src={m.icon || '/minimap/mapicons/mission_start_npc.png'} size={36} className="player-editor-mission-icon" /><span className="player-editor-mission-name">{m.name}<small>Lv {m.level} {missionKind(m) === 'nano' ? 'Nano' : missionKind(m) === 'guide' ? 'Guide' : 'World'}{originLabel && ` (${originLabel})`}</small></span></label><PlannerButton type="button" disabled={!canStartMission(player, m, slots)} onClick={() => {
            const t = {
              key: `new:${crypto.randomUUID()}`,
              task: m.task,
              counters: [...m.counters]
            };
            onChange({
              ...player,
              tasks: missionKind(m) === 'nano' ? [t, ...player.tasks] : [...player.tasks, t]
            });
          }}>{active ? 'Active' : 'Start'}</PlannerButton></div>;
      })}</PlannerScroll></PlannerPanel>;
}
function EditorUnlockSection({ title, icon, disabled, onUnlock, reset, children }: {
  title: string; icon: string; disabled: boolean; onUnlock: () => void; reset: ReactNode; children: ReactNode;
}) {
  const id = useId();
  return <section className="player-editor-unlock-section" aria-labelledby={id}>
    <header className="player-editor-unlock-heading"><h3 id={id}><Icon src={icon} size={28} />{title}</h3><div className="planner-panel-tools"><PlannerButton type="button" aria-label={`Unlock all ${title}`} disabled={disabled} onClick={onUnlock}>Unlock All</PlannerButton>{reset}</div></header>
    <div className="player-editor-unlock-list">{children}</div>
  </section>;
}
function EditorAreaIcon({ area, fallback }: { area?: Area; fallback: string }) {
  if (!area) return <Icon src={fallback} size={44} />;
  const origin = worldToPx(area.x, area.y + area.height);
  return <svg className="player-editor-area-icon" width="44" height="44" viewBox={`${origin.px} ${origin.py} ${area.width * PX_PER_GAME_UNIT} ${area.height * PX_PER_GAME_UNIT}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true"><image href="/minimap/all.png" width="2048" height="2048" /></svg>;
}
export function EditorUnlocks({ player, data, build, onChange }: {
  player: EditorPlayer; data: PlayerEditorData; build: string; onChange: (p: EditorPlayer) => void;
}) {
  const warp = BigInt.asUintN(32, BigInt(player.profile.WarpLocationFlag));
  const banks = [['Gold', 8], ['Emerald', 2], ['Ruby', 1], ['Sapphire', 4]] as const;
  return <PlannerPanel title="Unlocks" tools={<ResetAllButton player={player} section="unlocks" label="Unlocks" data={data} build={build} onChange={onChange} />}><div className="player-editor-unlocks">
    {build === 'retrobution' && <EditorUnlockSection title="Banks" icon="/minimap/mapicons/bank_npc.png" disabled={(Number(player.profile.BankOwnership) & 15) === 15} onUnlock={() => onChange({ ...player, profile: { ...player.profile, BankOwnership: Number(player.profile.BankOwnership) | 15 } })} reset={<ResetAllButton player={player} section="banks" label="Banks" data={data} build={build} onChange={onChange} />}>
      {banks.map(([name, bit]) => <label key={name}><input type="checkbox" checked={Boolean(Number(player.profile.BankOwnership) & bit)} onChange={e => onChange({ ...player, profile: { ...player.profile, BankOwnership: e.target.checked ? Number(player.profile.BankOwnership) | bit : Number(player.profile.BankOwnership) & ~bit } })} /><Icon src={`/minimap/mapicons/${name.toLowerCase()}_bank_npc.png`} size={44} /><span>{name} Bank</span></label>)}
    </EditorUnlockSection>}
    {(build === 'retrobution' ? ['scamper', 'woosh', 'skyway'] as const : ['scamper', 'skyway'] as const).map(kind => {
      const areaByName = new Map(data.areas.map(area => [area.fullName, area]));
      const routes = data.transport.filter(t => t.kind === kind && t.id > 0 && t.id <= (kind === 'skyway' ? 127 : 31)).sort((a, b) => {
        const aa = areaByName.get(a.name), bb = areaByName.get(b.name);
        return (aa?.zoneName ?? '').localeCompare(bb?.zoneName ?? '') || (aa?.name ?? a.name).localeCompare(bb?.name ?? b.name);
      });
      const icon = `/minimap/mapicons/${kind === 'scamper' ? 'scamper_npc' : kind === 'woosh' ? 'woosh_npc' : 'monkey_skyway_npc'}.png`;
      const supported = kind !== 'skyway' || player.skyways?.length === 16;
      const unlocked = (id: number) => kind !== 'skyway' ? Boolean(warp & 1n << BigInt(id - 1)) : maskBit(player.skyways, id - 1);
      return <EditorUnlockSection key={kind} title={kind === 'scamper' ? 'SCAMPER' : kind === 'woosh' ? 'WOOSH' : 'Skyway'} icon={icon} disabled={!supported || routes.every(t => unlocked(t.id))} onUnlock={() => {
        if (!supported) return;
        if (kind !== 'skyway') {
          const next = routes.reduce((value, t) => value | 1n << BigInt(t.id - 1), warp);
          onChange({ ...player, profile: { ...player.profile, WarpLocationFlag: String(next) } });
        } else {
          const skyways = routes.reduce((flags, t) => setMaskBit(flags, t.id - 1, true), player.skyways!);
          onChange({ ...player, skyways });
        }
      }} reset={<ResetAllButton player={player} section={kind} label={kind === 'skyway' ? 'Skyway' : kind.toUpperCase()} data={data} build={build} onChange={onChange} />}>
        {routes.map(t => <label key={t.id}><input type="checkbox" disabled={!supported} checked={unlocked(t.id)} onChange={e => onChange(kind !== 'skyway' ? { ...player, profile: { ...player.profile, WarpLocationFlag: String(e.target.checked ? warp | 1n << BigInt(t.id - 1) : warp & ~(1n << BigInt(t.id - 1))) } } : { ...player, skyways: setMaskBit(player.skyways!, t.id - 1, e.target.checked) })} /><EditorAreaIcon area={data.areas.find(area => area.fullName === t.name)} fallback={icon} /><span>{t.name}</span></label>)}
      </EditorUnlockSection>;
    })}
  </div></PlannerPanel>;
}

export function EditorRecords({
  player,
  data,
  build,
  onChange
}: {
  player: EditorPlayer;
  data: PlayerEditorData;
  build: string;
  onChange: (p: EditorPlayer) => void;
}) {
  const allRedeemed = data.codes.every(code => player.codes.includes(code.code));
  return <><PlannerPanel title="Codes" tools={<><PlannerButton type="button" disabled={allRedeemed} onClick={() => onChange({ ...player, codes: [...new Set([...player.codes, ...data.codes.map(code => code.code)])] })}>Redeem All</PlannerButton><ResetAllButton player={player} section="codes" label="Codes" data={data} build={build} onChange={onChange} /></>}>
    <small className="muted">Changes redemption history only; rewards are unchanged.</small>
    {data.codes.length ? <PlannerScroll label="Codes" className="player-editor-scroll player-editor-codes" contentClassName="player-editor-unlock-list">{data.codes.map(code => <label key={code.id}>
      <input type="checkbox" checked={player.codes.includes(code.code)} onChange={event => onChange({ ...player, codes: event.target.checked ? [...player.codes, code.code] : player.codes.filter(value => value !== code.code) })} />
      <Icon src={code.icon} size={44} /><span><code>{code.code}</code></span>
    </label>)}</PlannerScroll> : <p className="muted">No codes available.</p>}
  </PlannerPanel>
    <EditorRacingHistory player={player} data={data} build={build} onChange={onChange} /></>;
}

function racingTime(seconds: string): string {
  if (!/^\d+$/.test(seconds)) return 'Unknown time';
  const value = BigInt(seconds), hours = value / 3600n, minutes = value / 60n % 60n, remainder = value % 60n;
  return [hours ? `${hours}h` : '', minutes ? `${minutes}m` : '', `${remainder}s`].filter(Boolean).join(' ');
}
function racingDate(timestamp: string): string {
  const formatted = dateInput(Number(timestamp)).replace('T', ' ');
  return formatted ? `${formatted} UTC` : 'Unknown date';
}
function EditorRacingHistory({ player, data, build, onChange }: { player: EditorPlayer; data: PlayerEditorData; build: string; onChange: (player: EditorPlayer) => void }) {
  const courses = data.racingCourses.filter(course => course.inGame).sort((a, b) => a.id - b.id);
  const orderedRaces = [...player.races].sort((a, b) => {
    if (a.course !== b.course) return a.course - b.course;
    const left = BigInt(a.timestamp), right = BigInt(b.timestamp);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const [courseId, setCourseId] = useState(courses[0]?.id ?? 0);
  const [pods, setPods] = useState(() => String(courses[0]?.podCount ?? 0)), [time, setTime] = useState(() => String(courses[0]?.timeLimitSeconds ?? 0));
  const course = courses.find(candidate => candidate.id === courseId);
  const podCount = Number(pods), seconds = Number(time);
  const valid = Boolean(course && course.podCount > 0 && course.timeLimitSeconds > 0 && pods !== '' && time !== '' && Number.isSafeInteger(podCount) && podCount >= 0 && podCount <= course.podCount && Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= course.timeLimitSeconds);
  const score = valid && course ? racingScore(course, podCount, seconds) : NaN;
  const canAdd = valid && Number.isSafeInteger(score) && score >= 0 && score <= 2147483647;
  const missingResults = courses.flatMap(course => {
    const threshold = course.rankScores[0];
    if (player.races.some(race => race.course === course.id && race.score >= threshold)) return [];
    const seconds = latestRacingTimeForScore(course, course.podCount, threshold);
    if (seconds === null) return [];
    const score = racingScore(course, course.podCount, seconds);
    if (!Number.isSafeInteger(score) || score < 0 || score > 2147483647) return [];
    return [{ course: course.id, score, rings: course.podCount, time: String(seconds) }];
  });
  return <PlannerPanel title="Racing History" tools={<><PlannerButton type="button" disabled={!missingResults.length} onClick={() => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    onChange({ ...player, races: [...player.races, ...missingResults.map(result => ({ ...result, key: `new:${crypto.randomUUID()}`, timestamp }))] });
  }}>Fill All</PlannerButton><ResetAllButton player={player} section="races" label="Racing History" data={data} build={build} onChange={onChange} /></>}>
    <form className="player-editor-race-form" aria-label="Add racing result" onSubmit={event => {
      event.preventDefault();
      if (!canAdd || !course) return;
      onChange({ ...player, races: [...player.races, { key: `new:${crypto.randomUUID()}`, course: course.id, score, rings: podCount, time: String(seconds), timestamp: String(Math.floor(Date.now() / 1000)) }] });
    }}>
      <label className="player-editor-race-zone">Infected Zone<select className="styled-select" aria-label="Racing Infected Zone" value={courseId} disabled={!courses.length} onChange={event => {
        const selected = courses.find(course => course.id === Number(event.target.value));
        if (!selected) return;
        setCourseId(selected.id);
        setPods(String(selected.podCount));
        setTime(String(selected.timeLimitSeconds));
      }}>
        {!courses.length && <option value="0">No zones available</option>}
        {courses.map(course => <option key={course.id} value={course.id}>{course.name}</option>)}
      </select></label>
      <label>Pods<input aria-label="Racing pods" type="number" min="0" max={course?.podCount ?? 0} step="1" required value={pods} onChange={event => setPods(clampNumberInput(event.target.value, 0, course?.podCount ?? 0))} /></label>
      <label>Time (seconds)<input aria-label="Racing time in seconds" type="number" min="0" max={course?.timeLimitSeconds ?? 0} step="1" required value={time} onChange={event => setTime(clampNumberInput(event.target.value, 0, course?.timeLimitSeconds ?? 0))} /></label>
      <PlannerButton type="submit" disabled={!canAdd}>Add Result</PlannerButton>
    </form>
    {player.races.length ? <PlannerScroll label="Racing History" className="player-editor-list-scroll" contentClassName="player-editor-list player-editor-race-list">{orderedRaces.map(race => {
      const course = data.racingCourses.find(course => course.id === race.course);
      const rank = course?.rankScores.findIndex(threshold => race.score >= threshold);
      const stars = rank === undefined ? '—' : rank < 0 ? 0 : 5 - rank;
      return <div key={race.key} className="player-editor-race">
        <span><strong>{course?.name ?? `Infected Zone ${race.course}`}</strong><small className="player-editor-race-stats">{stars}★ / {race.score.toLocaleString()} score / {race.rings} pods / {racingTime(race.time)}</small><small className="player-editor-race-date">{racingDate(race.timestamp)}</small></span>
        <PlannerTrashButton type="button" label={`Remove race result ${race.course}`} onClick={() => onChange({ ...player, races: player.races.filter(value => value.key !== race.key) })} />
      </div>;
    })}</PlannerScroll> : <p className="muted">No racing results.</p>}
  </PlannerPanel>;
}
