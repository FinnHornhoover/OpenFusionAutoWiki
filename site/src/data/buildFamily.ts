export type BuildFamily = 'non-academy-beta' | 'academy-beta' | 'retrobution';

/** Content family is independent of packet protocol: early Academy still uses 728. */
export function buildFamilyForBuild(build: string): BuildFamily {
  if (build === 'retrobution') return 'retrobution';
  const date = /^beta-(\d{8})(?:-fixed)?$/.exec(build)?.[1];
  if (!date) throw new Error('Unsupported build family.');
  return date >= '20110213' ? 'academy-beta' : 'non-academy-beta';
}
