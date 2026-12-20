export type PlannerTimeLimit = number | { afterExportSeconds: number };
export interface PlannerItemMetadata { opt: number; timeLimit: PlannerTimeLimit }
export const MAX_ITEM_INTEGER = 2147483647;
export const MIN_ITEM_INTEGER = -2147483648;
export const WEEK_SECONDS = 604800;
export const MONTH_SECONDS = 2592000;

export function itemInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_ITEM_INTEGER && value <= MAX_ITEM_INTEGER;
}

export function validTimeLimit(value: unknown): value is PlannerTimeLimit {
  if (itemInteger(value)) return true;
  if (!value || typeof value !== 'object') return false;
  const seconds = (value as Partial<{ afterExportSeconds: number }>).afterExportSeconds;
  return itemInteger(seconds) && seconds > 0;
}

export function restoreItemMetadata(value: unknown): PlannerItemMetadata | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const saved = value as Partial<PlannerItemMetadata>;
  if (!itemInteger(saved.opt) || !validTimeLimit(saved.timeLimit)) return undefined;
  return { opt: saved.opt, timeLimit: typeof saved.timeLimit === 'number' ? saved.timeLimit : { afterExportSeconds: saved.timeLimit.afterExportSeconds } };
}

export function defaultItemMetadata(id: string, items?: ReadonlyMap<string, unknown>, build = ''): PlannerItemMetadata {
  const item = items?.get(id) as { buyPrice?: number } | undefined;
  return { opt: 1, timeLimit: Number(id.split('-')[0]) === 10
    ? { afterExportSeconds: build === 'retrobution' && item?.buyPrice === 50000 ? MONTH_SECONDS : WEEK_SECONDS } : 0 };
}

export function sameItemMetadata(a: PlannerItemMetadata, b: PlannerItemMetadata): boolean {
  return a.opt === b.opt && (typeof a.timeLimit === 'number' ? a.timeLimit === b.timeLimit
    : typeof b.timeLimit !== 'number' && a.timeLimit.afterExportSeconds === b.timeLimit.afterExportSeconds);
}

/** CSV preserves an expression; SQLite export can resolve it once at export time. */
export function encodeTimeLimit(value: PlannerTimeLimit): string | number {
  return typeof value === 'number' ? value : `after-export:${value.afterExportSeconds}`;
}

export function parseTimeLimit(value: string): PlannerTimeLimit {
  const relative = /^after-export:(\d+)$/.exec(value);
  if (relative) {
    const seconds = Number(relative[1]);
    if (itemInteger(seconds) && seconds > 0) return { afterExportSeconds: seconds };
  } else if (/^-?\d+$/.test(value) && itemInteger(Number(value))) return Number(value);
  throw new Error('TimeLimit must be a 32-bit integer or after-export:seconds.');
}

export function resolveTimeLimit(value: PlannerTimeLimit, exportedAt = Math.floor(Date.now() / 1000)): number {
  const timestamp = typeof value === 'number' ? value : exportedAt + value.afterExportSeconds;
  if (!itemInteger(timestamp)) throw new Error('Expiration must be on or before 19 January 2038, 03:14:07 UTC.');
  return timestamp;
}

export function combinedAppearance(id: string, opt: number): string | undefined {
  const type = Number(id.split('-')[0]);
  return type >= 0 && type <= 3 && (opt >> 16) > 0 ? `${type}-${opt >> 16}` : undefined;
}

function readableDuration(value: number): string {
  let seconds = Math.max(1, Math.ceil(value));
  const parts: string[] = [];
  const units: [string, number][] = [['year', 365 * 86400], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
  for (const [unit, size] of units) {
    const count = Math.floor(seconds / size);
    if (count) { parts.push(`${count} ${unit}${count === 1 ? '' : 's'}`); seconds %= size; }
    if (parts.length === 2) break;
  }
  return parts.join(', ');
}

export function expiryLabel(value: PlannerTimeLimit, now = Math.floor(Date.now() / 1000)): string {
  if (typeof value !== 'number') return `Expires ${readableDuration(value.afterExportSeconds)} after export`;
  if (value === 0) return 'Never expires';
  const remaining = value - now;
  return remaining > 0 ? `Expires in ${readableDuration(remaining)}` : remaining < 0 ? `Expired ${readableDuration(-remaining)} ago` : 'Expires now';
}
