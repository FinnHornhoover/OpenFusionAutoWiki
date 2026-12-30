import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import { preparePublication } from './compress.js';
import { inventoryAssets, publicationClient } from './r2.js';
import { log } from '../log.js';

export async function upload(): Promise<void> {
  const { client, bucket, concurrency } = publicationClient();
  const controller = new AbortController();
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    const inventory = await inventoryAssets(client, bucket, true, controller.signal);
    const entries = await preparePublication(inventory);
    const pending = entries.filter((row) => inventory.get(row.key) !== row.bytes).sort((a, b) => b.bytes - a.bytes);
    let retries = 0;
    log.step(`R2: uploading ${pending.length.toLocaleString()} assets with ${concurrency} workers; ${entries.length - pending.length} already present`);
    let next = 0, done = 0, bytes = 0;
    const started = Date.now();
    const progress = (): void => {
      const seconds = Math.max((Date.now() - started) / 1000, 0.001);
      const rate = done / seconds;
      const eta = rate ? `${((pending.length - done) / rate / 60).toFixed(1)} min` : 'calculating';
      log.info(`R2: ${done}/${pending.length} uploaded; ${rate.toFixed(1)} files/s, ${(bytes / seconds / 1e6).toFixed(2)} MB/s; elapsed ${(seconds / 60).toFixed(1)} min; ETA ${eta}; retries ${retries}`);
    };
    if (pending.length) timer = setInterval(progress, 5000);
    await Promise.allSettled(Array.from({ length: Math.min(concurrency, pending.length) }, async () => {
      try {
        while (next < pending.length && !controller.signal.aborted) {
          const row = pending[next++];
          const body = await readFile(row.path, { signal: controller.signal });
          controller.signal.throwIfAborted();
          const type = row.key.endsWith('.ogg') ? 'audio/ogg' : row.key.endsWith('.json') ? 'application/json' : row.key.endsWith('.webp') ? 'image/webp' : row.key.endsWith('.png') ? 'image/png' : row.key.endsWith('.glb') ? 'model/gltf-binary' : 'application/octet-stream';
          const result = await client.send(new PutObjectCommand({
            Bucket: bucket, Key: `v4/${row.key}`, Body: body,
            ContentType: type, ContentEncoding: row.contentEncoding,
            CacheControl: 'public, max-age=31536000, immutable', Metadata: { sha256: row.sha256 },
          }), { abortSignal: controller.signal });
          done++; bytes += row.bytes; retries += (result.$metadata.attempts ?? 1) - 1;
        }
      } catch (error) { controller.abort(error); throw error; }
    }));
    controller.signal.throwIfAborted();
    if (pending.length) progress();
    clearInterval(timer);
    timer = undefined;
    log.done(`R2: ${done} uploaded; all preview assets available`);
  } finally {
    clearInterval(timer);
    controller.abort();
    client.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  upload().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
}
