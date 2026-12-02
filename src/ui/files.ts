// Native-like file access: File System Access API with a download/upload fallback.

interface PickerType {
  description: string;
  accept: Record<string, string[]>;
}

interface PickerWindow {
  showOpenFilePicker?(options: { multiple?: boolean; types?: PickerType[]; id?: string; excludeAcceptAllOption?: boolean }): Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?(options: { suggestedName?: string; types?: PickerType[]; id?: string }): Promise<FileSystemFileHandle>;
  launchQueue?: { setConsumer(consumer: (params: { files: FileSystemFileHandle[] }) => void): void };
}

interface PermissionHandle {
  queryPermission?(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'readwrite' }): Promise<PermissionState>;
}

const win = window as unknown as PickerWindow;

export const EOS_TYPE: PickerType = { description: 'EOS-Programm', accept: { 'text/plain': ['.eos'] } };
export const IMAGE_TYPE: PickerType = {
  description: 'Bilder',
  accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'] },
};
export const PNG_TYPE: PickerType = { description: 'PNG-Bild', accept: { 'image/png': ['.png'] } };

/** True when files can be written in place (Chromium based browsers). */
export const nativeFiles = typeof win.showOpenFilePicker === 'function' && typeof win.showSaveFilePicker === 'function';

/** An opened file, with its handle when the browser supports writing back. */
export interface OpenedFile {
  file: File;
  handle: FileSystemFileHandle | null;
}

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

/** Shows the native open dialog; null means unsupported, [] means cancelled. */
export async function pickFiles(): Promise<OpenedFile[] | null> {
  if (!win.showOpenFilePicker) return null;
  try {
    const handles = await win.showOpenFilePicker({ multiple: true, id: 'eos', types: [EOS_TYPE, IMAGE_TYPE] });
    return Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
  } catch (e) {
    if (isAbort(e)) return [];
    throw e;
  }
}

/** Shows the native save dialog; null means unsupported or cancelled. */
export async function pickSaveTarget(suggestedName: string, type: PickerType): Promise<FileSystemFileHandle | null> {
  if (!win.showSaveFilePicker) return null;
  try {
    return await win.showSaveFilePicker({ suggestedName, types: [type], id: 'eos' });
  } catch (e) {
    if (isAbort(e)) return null;
    throw e;
  }
}

/** Makes sure the page may write to the handle (asks the user if needed). */
export async function ensureWritable(handle: FileSystemFileHandle): Promise<boolean> {
  const h = handle as unknown as PermissionHandle;
  if (!h.queryPermission || !h.requestPermission) return true;
  if ((await h.queryPermission({ mode: 'readwrite' })) === 'granted') return true;
  return (await h.requestPermission({ mode: 'readwrite' })) === 'granted';
}

export async function writeFile(handle: FileSystemFileHandle, data: Blob | string): Promise<void> {
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
}

/** Files dropped onto the page, with handles where the browser provides them. */
export async function droppedFiles(transfer: DataTransfer): Promise<OpenedFile[]> {
  const items = [...transfer.items].filter((i) => i.kind === 'file');
  const withHandles = items.map((item) => {
    const getHandle = (item as unknown as { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }).getAsFileSystemHandle;
    return { file: item.getAsFile(), handle: getHandle ? getHandle.call(item) : Promise.resolve(null) };
  });
  const result: OpenedFile[] = [];
  for (const { file, handle } of withHandles) {
    const h = await handle.catch(() => null);
    if (h?.kind === 'file') result.push({ file: await (h as FileSystemFileHandle).getFile(), handle: h as FileSystemFileHandle });
    else if (file) result.push({ file, handle: null });
  }
  return result;
}

/** Files passed by the operating system when the installed app opens a .eos file. */
export function onLaunchFiles(consumer: (files: OpenedFile[]) => void): void {
  win.launchQueue?.setConsumer(async ({ files }) => {
    if (files.length) consumer(await Promise.all(files.map(async (handle) => ({ file: await handle.getFile(), handle }))));
  });
}

export function download(data: Blob | string, name: string): void {
  const a = document.createElement('a');
  a.href = typeof data === 'string' ? data : URL.createObjectURL(data);
  a.download = name;
  a.click();
  if (typeof data !== 'string') setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ------------------------------------------------------------- handle persistence (IndexedDB)

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('eos-web', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('handles');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Remembers the handle of the current file so that "Speichern" still works after a reload. */
export async function rememberHandle(handle: FileSystemFileHandle | null): Promise<void> {
  try {
    const store = (await db()).transaction('handles', 'readwrite').objectStore('handles');
    if (handle) store.put(handle, 'current');
    else store.delete('current');
  } catch {
    /* IndexedDB unavailable */
  }
}

export async function recallHandle(): Promise<FileSystemFileHandle | null> {
  try {
    const store = (await db()).transaction('handles').objectStore('handles');
    return await new Promise((resolve) => {
      const req = store.get('current');
      req.onsuccess = () => resolve((req.result as FileSystemFileHandle | undefined) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}
