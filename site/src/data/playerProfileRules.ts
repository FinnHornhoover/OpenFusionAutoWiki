import type { EditorPlayer } from './playerEditor';
import type { PlayerStatsRow } from './types';
export const TAROS_CAP = 999999999;
export const WARP_HEIGHT = 10000;
export function availableGuides(level: number): number[] {
  return level < 4 ? [5] : level <= 5 ? [1, 2, 3, 4, 5] : [1, 2, 3, 4];
}
export function applyPlayerProfileRules(player: EditorPlayer, stats: readonly PlayerStatsRow[]): EditorPlayer {
  const level = Number(player.profile.Level), guides = availableGuides(level);
  const fmLimit = stats.find(row => row.level === level)?.fmLimit;
  const profile = { ...player.profile, PayZoneFlag: 1,
    Taros: Math.max(0, Math.min(TAROS_CAP, Number(player.profile.Taros))),
    FusionMatter: Math.max(0, Math.min(fmLimit ?? TAROS_CAP, Number(player.profile.FusionMatter))),
    Mentor: guides.includes(Number(player.profile.Mentor)) ? Number(player.profile.Mentor) : guides[0] };
  return { ...player, profile };
}
