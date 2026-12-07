export type AudioTrack = {
  id: string;
  name: string;
  artist: string;
  fileName: string;
  relativePath: string;
  size: number;
  duration: number;
  url: string;
  file: File;
};

export type DirectoryEntry = {
  kind: 'file' | 'directory';
  name: string;
  getFile?: () => Promise<File>;
  values?: () => AsyncIterable<DirectoryEntry>;
  queryPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: 'read' }) => Promise<PermissionState>;
};

export type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { mode?: 'read' }) => Promise<DirectoryEntry>;
};

const AUDIO_EXTENSIONS = new Set([
  'mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'aiff', 'aif', 'wma', 'caf', '3gp'
]);

export function isAudioFile(file: File): boolean {
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  return file.type.startsWith('audio/') || AUDIO_EXTENSIONS.has(extension);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const minutes = Math.floor(seconds / 60);
  const remainder = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function titleFromFileName(fileName: string): { name: string; artist: string } {
  const withoutExtension = fileName.replace(/\.[^/.]+$/, '').replace(/[_]+/g, ' ').trim();
  const split = withoutExtension.split(' - ');
  if (split.length > 1) {
    return { artist: split.shift()?.trim() || 'Unknown artist', name: split.join(' - ').trim() || withoutExtension };
  }
  return { artist: 'Local audio', name: withoutExtension || fileName };
}

const DB_NAME = 'cuepilot-local-library';
const STORE_NAME = 'handles';
const DIRECTORY_KEY = 'music-directory';

function openHandleDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser does not support local folder persistence.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local library storage.'));
  });
}

export async function saveDirectoryHandle(handle: DirectoryEntry): Promise<void> {
  const db = await openHandleDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).put(handle, DIRECTORY_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save folder permission.'));
  });
  db.close();
}

export async function getSavedDirectoryHandle(): Promise<DirectoryEntry | null> {
  try {
    const db = await openHandleDatabase();
    const handle = await new Promise<DirectoryEntry | null>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(DIRECTORY_KEY);
      request.onsuccess = () => resolve((request.result as DirectoryEntry | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('Could not read saved folder.'));
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function scanAudioDirectory(
  directory: DirectoryEntry,
  onProgress?: (count: number) => void,
): Promise<Array<{ file: File; relativePath: string }>> {
  const found: Array<{ file: File; relativePath: string }> = [];

  async function visit(folder: DirectoryEntry, prefix: string): Promise<void> {
    if (!folder.values) return;
    for await (const entry of folder.values()) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        await visit(entry, path);
      } else if (entry.kind === 'file' && entry.getFile) {
        const file = await entry.getFile();
        if (isAudioFile(file)) {
          found.push({ file, relativePath: path });
          onProgress?.(found.length);
        }
      }
    }
  }

  await visit(directory, directory.name);
  found.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return found;
}

export function makeTrack(file: File, relativePath: string): AudioTrack {
  const info = titleFromFileName(file.name);
  return {
    id: `${relativePath}::${file.size}::${file.lastModified}`,
    name: info.name,
    artist: info.artist,
    fileName: file.name,
    relativePath,
    size: file.size,
    duration: 0,
    url: URL.createObjectURL(file),
    file,
  };
}
