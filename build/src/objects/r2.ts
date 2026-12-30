import { Agent } from 'node:https';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OBJECTS_CACHE } from './paths.js';
import { ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { log } from '../log.js';

export function hasR2Credentials(): boolean {
  return ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'].every((name) => !!process.env[name]);
}

export function publicationClient() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = process.env;
  if (!hasR2Credentials()) throw new Error('Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET');
  const concurrency = Number(process.env.R2_UPLOAD_CONCURRENCY ?? 48);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 128) {
    throw new Error('R2_UPLOAD_CONCURRENCY must be an integer between 1 and 128');
  }
  const client = new S3Client({
    region: 'auto', endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID!, secretAccessKey: R2_SECRET_ACCESS_KEY! }, maxAttempts: 5,
    expectContinueHeader: false,
    requestHandler: {
      httpsAgent: new Agent({ keepAlive: true, maxSockets: concurrency }),
      connectionTimeout: 10_000, requestTimeout: 120_000, throwOnRequestTimeout: true,
    },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  return { client, bucket: R2_BUCKET!, concurrency };
}

export async function listAssets(client: S3Client, bucket: string, signal?: AbortSignal): Promise<Map<string, number>> {
  const assets = new Map<string, number>();
  let token: string | undefined, pages = 0;
  log.step('R2: listing existing assets');
  do {
    const page = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: 'v4/', ContinuationToken: token }), { abortSignal: signal });
    for (const row of page.Contents ?? []) {
      if (row.Key && row.Size !== undefined) assets.set(row.Key.slice('v4/'.length), row.Size);
    }
    token = page.NextContinuationToken;
    if (++pages % 10 === 0) log.info(`R2: listed ${assets.size.toLocaleString()} assets`);
  } while (token);
  return assets;
}

export async function inventoryAssets(client: S3Client, bucket: string, reuse: boolean, signal?: AbortSignal): Promise<Map<string, number>> {
  const path = join(OBJECTS_CACHE, 'r2-inventory.json');
  if (reuse && process.env.GITHUB_ACTIONS === 'true' && existsSync(path)) {
    return new Map(JSON.parse(await readFile(path, 'utf8')) as [string, number][]);
  }
  const assets = await listAssets(client, bucket, signal);
  await mkdir(OBJECTS_CACHE, { recursive: true });
  await writeFile(path, JSON.stringify([...assets]));
  return assets;
}
