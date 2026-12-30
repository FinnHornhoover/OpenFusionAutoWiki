import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { OBJECTS_CACHE, POOL_DIR, UPLOAD_INDEX, PUBLICATION_INDEX } from './paths.js';
import type { PoolEntry } from './pool.js';
import { log } from '../log.js';

const encode = promisify(gzip);
const GZIP_DIR = join(OBJECTS_CACHE, 'gzip-v1');

export interface UploadEntry extends PoolEntry {
  path: string;
  sourceBytes: number;
  contentEncoding?: 'gzip';
}

const eligible = (row: PoolEntry): boolean => row.bytes >= 1024 && /\.(glb|bin|json)$/.test(row.key);

export function publishedEntry(row: PoolEntry, bytes: number | undefined): Omit<UploadEntry, 'path'> | undefined {
  if (bytes === row.bytes || bytes !== undefined && bytes > 0 && bytes < row.bytes && eligible(row)) {
    return { ...row, bytes, sourceBytes: row.bytes, ...(bytes < row.bytes ? { contentEncoding: 'gzip' as const } : {}) };
  }
  return undefined;
}

export async function prepareUploads(entries: PoolEntry[], pool = POOL_DIR, cache = GZIP_DIR): Promise<UploadEntry[]> {
  const directories = new Set(entries.filter(eligible).map((row) => dirname(join(cache, `${row.key}.gz`))));
  await Promise.all([...directories].map((directory) => mkdir(directory, { recursive: true })));

  const output: UploadEntry[] = new Array(entries.length);
  let next = 0, done = 0, storedBytes = 0, sourceBytes = 0, cached = 0, failed = false;
  const progress = (): void => log.info(`Compression: ${done}/${entries.length} assets; ${(sourceBytes / 1e9).toFixed(3)} GB → ${(storedBytes / 1e9).toFixed(3)} GB; ${cached} cached gzip files`);
  log.step('Preparing gzip publication assets');
  const timer = setInterval(progress, 5000);
  try {
    const results = await Promise.allSettled(Array.from({ length: Math.min(4, entries.length) }, async () => {
      try {
        while (next < entries.length && !failed) {
          const index = next++, row = entries[index];
          const entry: UploadEntry = { ...row, path: join(pool, row.key), sourceBytes: row.bytes };
          if (eligible(row)) {
            const path = join(cache, `${row.key}.gz`);
            let info = await stat(path).catch((error: NodeJS.ErrnoException) => {
              if (error.code !== 'ENOENT') throw error;
              return undefined;
            });
            if (info) cached++;
            else {
              const bytes = await encode(await readFile(entry.path), { level: 6 });
              const temporary = `${path}.${process.pid}.tmp`;
              try { await writeFile(temporary, bytes); await rename(temporary, path); }
              finally { await rm(temporary, { force: true }); }
              info = await stat(path);
            }
            if (info.size < row.bytes) { entry.path = path; entry.bytes = info.size; entry.contentEncoding = 'gzip'; }
          }
          output[index] = entry;
          done++; sourceBytes += row.bytes; storedBytes += entry.bytes;
        }
      } catch (error) { failed = true; throw error; }
    }));
    const failure = results.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    const saving = sourceBytes ? (1 - storedBytes / sourceBytes) * 100 : 0;
    log.done(`Publication assets: ${entries.length.toLocaleString()} files; ${(sourceBytes / 1e9).toFixed(3)} GB → ${(storedBytes / 1e9).toFixed(3)} GB (${saving.toFixed(1)}% smaller)`);
    return output;
  } finally { clearInterval(timer); }
}

export async function preparePublication(inventory?: ReadonlyMap<string, number>): Promise<UploadEntry[]> {
  const entries = JSON.parse(readFileSync(UPLOAD_INDEX, 'utf8')) as PoolEntry[];
  const reused = new Map(entries.flatMap((row) => {
    const entry = publishedEntry(row, inventory?.get(row.key));
    return entry ? [[row.key, entry] as const] : [];
  }));
  const pending = entries.filter((row) => !reused.has(row.key));
  const output = pending.length ? await prepareUploads(pending) : [];
  if (pending.length < entries.length) log.info(`Publication: reused encoding for ${(entries.length - pending.length).toLocaleString()} existing assets`);
  for (const row of entries) {
    const published = reused.get(row.key);
    if (published) output.push({ ...published, path: published.contentEncoding === 'gzip' ? join(GZIP_DIR, `${row.key}.gz`) : join(POOL_DIR, row.key) });
  }
  await writeFile(PUBLICATION_INDEX, JSON.stringify(output));
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  preparePublication().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}
