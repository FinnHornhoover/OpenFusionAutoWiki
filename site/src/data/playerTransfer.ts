import { applyNanoLevelRules, completeNanoRewards, newEditorPlayer, type EditorPlayer } from './playerEditor';
import type { PlayerEditorData } from './playerEditorCatalog';
const key = (name: string) => name.trim().toLowerCase().replace(/\s+/g, ' ');
export function convertPlayer(source: EditorPlayer, from: PlayerEditorData, to: PlayerEditorData, build: string, id: number, account: number, slot: number): {
  player: EditorPlayer;
  warnings: string[];
} {
  const warnings: string[] = [],
    position = to.positions[0];
  if (source.missions?.length !== 128) warnings.push('Unsupported source mission completion data was not copied.');
  if (!position) throw new Error('No valid destination position is available.');
  let player = newEditorPlayer(id, account, slot, position);
  for (const f of ['FirstName', 'LastName', 'Level', 'FusionMatter', 'Taros', 'BatteryW', 'BatteryN', 'Mentor'] as const) player.profile[f] = source.profile[f];
  // Coordinates are reused only at a verified target point; otherwise keep a known target height/position.
  const point = to.positions.find(p => p.x === Number(source.profile.XCoordinate) && p.y === Number(source.profile.YCoordinate) && p.z === Number(source.profile.ZCoordinate));
  if (point) {
    player.profile.XCoordinate = point.x;
    player.profile.YCoordinate = point.y;
    player.profile.ZCoordinate = point.z;
  } else warnings.push('Saved position replaced with a destination map point.');
  if (source.appearance) {
    const a = source.appearance;
    if (build === 'retrobution' || a.EyeColor <= 5 && a.HairColor <= 18 && a.SkinColor <= 12 && a.FaceStyle <= 10) player.appearance = {
      ...a
    };else warnings.push('Unsupported appearance replaced with default choices.');
  }
  const nanoIDs = new Map<number, number>();
  player.nanos = source.nanos.flatMap(n => {
    const old = from.nanos.find(v => v.id === n.id);
    const target = old && to.nanos.find(v => key(v.name) === key(old.name));
    if (!old || !target || target.obtainable === false || (to.catalog.nanos.find(n => n.id === target.id)?.level ?? target.awardLevel) > Number(player.profile.Level)) {
      warnings.push(`${old?.name ?? `Nano ${n.id}`}: not available at this level/build.`);
      return [];
    }
    const oldPower = old.powers.find(p => p.skillId === n.skill),
      power = oldPower && target.powers.find(p => key(p.name) === key(oldPower.name));
    if (!power) warnings.push(`${target.name}: power reset to first compatible power.`);
    nanoIDs.set(n.id, target.id);
    return [{
      id: target.id,
      skill: power?.skillId ?? target.powers[0]?.skillId ?? 0,
      stamina: 150
    }];
  });
  for (const f of ['Nano1', 'Nano2', 'Nano3'] as const) player.profile[f] = nanoIDs.get(Number(source.profile[f])) ?? 0;
  player = applyNanoLevelRules(player, to.catalog);
  for (const m of from.catalog.missions) if (source.missions && source.missions[m.id - 1 >> 3] & 1 << (m.id - 1) % 8) {
    const matches = to.catalog.missions.filter(v => key(v.name) === key(m.name) && v.level === m.level);
    if (matches.length === 1) {
      const bit = matches[0].id - 1;
      if (bit >= 0 && bit < 1024) player.missions![bit >> 3] |= 1 << bit % 8;
    } else warnings.push(`${m.name}: completion not transferred.`);
  }
  if (source.tasks.length) warnings.push(`${source.tasks.length} active missions not copied; restart them from Missions.`);
  for (const loc of from.transport) {
    const enabled = loc.kind !== 'skyway' ? Boolean(BigInt(source.profile.WarpLocationFlag) & 1n << BigInt(loc.id - 1)) : Boolean(source.skyways && source.skyways[loc.id - 1 >> 3] & 1 << (loc.id - 1) % 8);
    if (!enabled) continue;
    const target = to.transport.find(v => v.kind === loc.kind && key(v.name) === key(loc.name));
    if (!target) {
      warnings.push(`${loc.name}: transport unlock not copied.`);
      continue;
    }
    if (target.kind !== 'skyway') player.profile.WarpLocationFlag = String(BigInt(player.profile.WarpLocationFlag) | 1n << BigInt(target.id - 1));else player.skyways![target.id - 1 >> 3] |= 1 << (target.id - 1) % 8;
  }
  if (build === 'retrobution') player.profile.BankOwnership = source.profile.BankOwnership;
  player = completeNanoRewards(player, player.nanos.map(n => n.id), to.catalog);
  warnings.push('Hints, social links, racing history and code history are not copied across builds.');
  return {
    player,
    warnings
  };
}
