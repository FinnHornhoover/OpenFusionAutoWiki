import { join } from 'node:path';
import { CACHE_DIR } from '../paths.js';

export const OBJECTS_CACHE = join(CACHE_DIR, 'objects');
export const POOL_DIR = join(OBJECTS_CACHE, 'pool');
export const UPLOAD_INDEX = join(OBJECTS_CACHE, 'upload.json');
export const PUBLICATION_INDEX = join(OBJECTS_CACHE, 'publication.json');
