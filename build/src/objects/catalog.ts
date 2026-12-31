import { fetchRelease, type Release, type ReleaseAsset } from '../download.js';

export interface SourceRecord {
  archive: string;
  revision?: number;
  fingerprint: string;
}

export interface SourceIndex {
  format_version: number;
  builds: Record<string, SourceRecord>;
}

export async function objectCatalog(tag: string): Promise<{ release: Release; index?: SourceIndex }> {
  const release = await fetchRelease('FFObjectPacks', tag);
  const asset = release.assets.find((asset) => asset.name === 'sources.json');
  if (!asset) return { release };
  const response = await fetch(asset.url);
  if (!response.ok) throw new Error(`ObjectPacks catalog: HTTP ${response.status}`);
  return { release, index: await response.json() as SourceIndex };
}

export function objectAsset(release: Release, name: string): ReleaseAsset {
  const asset = release.assets.find((asset) => asset.name === name);
  if (!asset || !Number.isSafeInteger(asset.size) || asset.size <= 0) {
    throw new Error(`${release.tagName}: missing object pack ${name}`);
  }
  return asset;
}
