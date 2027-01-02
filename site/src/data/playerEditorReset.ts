import { newEditorPlayer, setMaskBit, type EditorPlayer } from './playerEditor';
import { editorSpawn, type PlayerEditorData } from './playerEditorCatalog';

export type PlayerResetSection = 'profile' | 'position' | 'nanos' | 'unlocks' | 'banks' | 'scamper' | 'woosh' | 'skyway' | 'codes' | 'races';

const defaults = newEditorPlayer(0, 0, 0, { x: 0, y: 0, z: 0 });

function patch(player: EditorPlayer, changes: Partial<EditorPlayer>): EditorPlayer {
  return (Object.keys(changes) as (keyof EditorPlayer)[]).every(key => JSON.stringify(player[key]) === JSON.stringify(changes[key])) ? player : { ...player, ...changes };
}

/** Reset only values edited by this section; level/Nano rules run at the normal edit boundary. */
export function resetPlayerSection(player: EditorPlayer, section: PlayerResetSection, data: PlayerEditorData, build: string): EditorPlayer {
  if (section === 'profile') {
    const profile = { ...player.profile };
    for (const field of ['Level', 'FusionMatter', 'Taros', 'BatteryW', 'BatteryN', 'Mentor'] as const) profile[field] = defaults.profile[field];
    return patch(player, { profile });
  }
  if (section === 'position') {
    const spawn = editorSpawn(data, build);
    return spawn ? patch(player, { profile: { ...player.profile, XCoordinate: spawn.x, YCoordinate: spawn.y, ZCoordinate: spawn.z } }) : player;
  }
  if (section === 'nanos') {
    const nanos = data.catalog.nanos.filter(nano => nano.mandatory && nano.level <= Number(player.profile.Level)).map(nano => ({
      id: nano.id,
      skill: nano.skills[0] ?? 0,
      stamina: player.nanos.find(owned => owned.id === nano.id)?.stamina ?? 150
    }));
    return patch(player, { nanos, profile: { ...player.profile, Nano1: 0, Nano2: 0, Nano3: 0 } });
  }
  if (section === 'codes') return patch(player, { codes: [] });
  if (section === 'races') return patch(player, { races: [] });
  if (section === 'unlocks') {
    const sections: PlayerResetSection[] = build === 'retrobution' ? ['banks', 'scamper', 'woosh', 'skyway'] : ['scamper', 'skyway'];
    return sections.reduce((next, section) => resetPlayerSection(next, section, data, build), player);
  }
  if (section === 'banks') return build === 'retrobution' ? patch(player, { profile: { ...player.profile, BankOwnership: Number(player.profile.BankOwnership) & ~15 } }) : player;
  if (section === 'woosh' && build !== 'retrobution') return player;
  const routes = data.transport.filter(route => route.kind === section && route.id > 0 && route.id <= (section === 'skyway' ? 127 : 31));
  if (section === 'skyway') {
    if (player.skyways?.length !== 16) return player;
    return patch(player, { skyways: routes.reduce((flags, route) => setMaskBit(flags, route.id - 1, false), player.skyways) });
  }
  const warp = BigInt.asUintN(32, BigInt(player.profile.WarpLocationFlag));
  return patch(player, { profile: { ...player.profile, WarpLocationFlag: String(routes.reduce((flags, route) => flags & ~(1n << BigInt(route.id - 1)), warp)) } });
}
