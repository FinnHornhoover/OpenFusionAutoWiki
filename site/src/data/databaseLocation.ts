/** External file handles are structured-cloned into IndexedDB; filenames/paths alone cannot reopen files. */
export interface DatabaseFileHandle extends FileSystemFileHandle {
  queryPermission?: (options: {
    mode: 'read';
  }) => Promise<PermissionState>;
  requestPermission?: (options: {
    mode: 'read';
  }) => Promise<PermissionState>;
}
interface PickerOptions {
  id: string;
  startIn?: FileSystemHandle;
  suggestedName?: string;
  multiple?: boolean;
  types: {
    description: string;
    accept: Record<string, string[]>;
  }[];
}
interface PickerWindow extends Window {
  showOpenFilePicker?: (options: PickerOptions) => Promise<DatabaseFileHandle[]>;
  showSaveFilePicker?: (options: PickerOptions) => Promise<DatabaseFileHandle>;
}
export interface DatabaseSelection {
  file: File;
  handle?: DatabaseFileHandle;
}
export type DatabaseLocationStatus = 'ready' | 'permission' | 'missing';
export interface DatabaseLocation {
  handle: DatabaseFileHandle;
  status: DatabaseLocationStatus;
  file?: File;
}
export type DatabaseExportDestination = {
  kind: 'download';
} | {
  kind: 'file';
  handle: DatabaseFileHandle;
};
const databaseName = 'fusionfall-database-locations',
  storeName = 'builds',
  changeEvent = 'database-location-change';
const handles = new Map<string, DatabaseFileHandle>();
const types = [{
  description: 'SQLite database',
  accept: {
    'application/vnd.sqlite3': ['.db', '.sqlite', '.sqlite3']
  }
}];
let storage: Promise<IDBDatabase> | undefined;
let channel: BroadcastChannel | undefined;
function locationChannel(): BroadcastChannel | undefined {
  if (channel || typeof BroadcastChannel === 'undefined') return channel;
  try {
    channel = new BroadcastChannel(databaseName);
    channel.onmessage = ({
      data
    }: MessageEvent<unknown>) => {
      if (typeof data !== 'string') return;
      handles.delete(data);
      window.dispatchEvent(new CustomEvent(changeEvent, {
        detail: data
      }));
    };
  } catch {/* Cross-tab updates are optional when the browser blocks channels. */}
  return channel;
}
function notifyLocation(build: string, persistent: boolean): void {
  window.dispatchEvent(new CustomEvent(changeEvent, {
    detail: build
  }));
  if (persistent) locationChannel()?.postMessage(build);
}
const pickerWindow = () => window as PickerWindow;
const pickerId = (build: string) => `database-${build}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 32);
export const databaseFilePickerSupported = () => window.isSecureContext && typeof pickerWindow().showOpenFilePicker === 'function';
export const databaseOperationCanceled = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';
export const databaseFileAccessBlocked = (error: unknown) => error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
function openStorage(): Promise<IDBDatabase> {
  storage ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        storage = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Database location storage is busy.'));
  }).catch(error => {
    storage = undefined;
    throw error;
  });
  return storage;
}
async function storedHandle(build: string): Promise<DatabaseFileHandle | undefined> {
  if (handles.has(build)) return handles.get(build);
  try {
    const db = await openStorage();
    const handle = await new Promise<DatabaseFileHandle | undefined>((resolve, reject) => {
      const request = db.transaction(storeName).objectStore(storeName).get(build);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (handle?.kind === 'file' && typeof handle.getFile === 'function') {
      handles.set(build, handle);
      return handle;
    }
  } catch {/* Private/blocked storage still permits a session-only picker. */}
}
export async function rememberDatabaseLocation(build: string, handle: DatabaseFileHandle): Promise<void> {
  handles.set(build, handle);
  let persistent = false;
  try {
    const db = await openStorage();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).put(handle, build);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    persistent = true;
  } catch {/* Keep the granted handle for this session if persistence is unavailable. */}
  notifyLocation(build, persistent);
}
export async function forgetDatabaseLocation(build: string): Promise<void> {
  handles.delete(build);
  let persistent = false;
  try {
    const db = await openStorage();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      transaction.objectStore(storeName).delete(build);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    persistent = true;
  } catch {/* Forgetting the in-memory handle remains available. */}
  notifyLocation(build, persistent);
}
export function watchDatabaseLocation(build: string, callback: () => void): () => void {
  locationChannel();
  const listener = (event: Event) => {
    if ((event as CustomEvent<string>).detail === build) callback();
  };
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}
export async function inspectDatabaseLocation(build: string): Promise<DatabaseLocation | null> {
  const handle = await storedHandle(build);
  if (!handle) return null;
  try {
    if (handle.queryPermission && (await handle.queryPermission({
      mode: 'read'
    })) !== 'granted') return {
      handle,
      status: 'permission'
    };
    return {
      handle,
      status: 'ready',
      file: await handle.getFile()
    };
  } catch (error) {
    return {
      handle,
      status: error instanceof DOMException && error.name === 'NotFoundError' ? 'missing' : 'permission'
    };
  }
}
/** Called from a click: requestPermission must run before any unrelated asynchronous work. */
export async function reopenDatabaseLocation(build: string): Promise<DatabaseSelection> {
  const handle = handles.get(build);
  if (!handle) throw new Error('Choose your database again.');
  if (handle.requestPermission && (await handle.requestPermission({
    mode: 'read'
  })) !== 'granted') throw new DOMException('Allow access to reopen this database, or choose another file.', 'NotAllowedError');
  try {
    return {
      file: await handle.getFile(),
      handle
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') throw new Error('The remembered database could not be found. Choose it again.');
    throw error;
  }
}
export async function chooseDatabaseFile(build: string): Promise<DatabaseSelection | null> {
  const picker = pickerWindow().showOpenFilePicker;
  if (!picker) throw new Error('Use the standard file chooser in this browser.');
  const options: PickerOptions = {
    id: pickerId(build),
    types,
    multiple: false,
    startIn: handles.get(build)
  };
  try {
    let result: DatabaseFileHandle[];
    try {
      result = await picker.call(window, options);
    } catch (error) {
      if (!options.startIn || !(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
      delete options.startIn;
      result = await picker.call(window, options);
    }
    const handle = result[0];
    return handle ? {
      file: await handle.getFile(),
      handle
    } : null;
  } catch (error) {
    if (databaseOperationCanceled(error)) return null;
    throw error;
  }
}
/** Capture the browser's save choice directly in the export click, before awaiting the SQLite worker. */
export async function chooseDatabaseExport(build: string, preferred?: DatabaseFileHandle): Promise<DatabaseExportDestination | null> {
  const picker = pickerWindow().showSaveFilePicker,
    handle = preferred ?? handles.get(build);
  if (!picker || !handle) return {
    kind: 'download'
  };
  const options: PickerOptions = {
    id: pickerId(build),
    types,
    suggestedName: 'database.db',
    startIn: handle
  };
  try {
    let chosen: DatabaseFileHandle;
    try {
      chosen = await picker.call(window, options);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
      delete options.startIn;
      chosen = await picker.call(window, options);
    }
    return {
      kind: 'file',
      handle: chosen
    };
  } catch (error) {
    if (databaseOperationCanceled(error)) return null;
    if (databaseFileAccessBlocked(error)) return { kind: 'download' };
    throw error;
  }
}
export async function saveDatabaseExport(build: string, destination: DatabaseExportDestination, bytes: ArrayBuffer): Promise<void> {
  if (destination.kind === 'file') {
    const stream = await destination.handle.createWritable();
    try {
      await stream.write(bytes);
      await stream.close();
    } catch (error) {
      try {
        await stream.abort();
      } catch {/* Closing may already have released the stream. */}
      throw error;
    }
    await rememberDatabaseLocation(build, destination.handle);
  } else {
    const url = URL.createObjectURL(new Blob([bytes], {
      type: 'application/vnd.sqlite3'
    }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'database.db';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
