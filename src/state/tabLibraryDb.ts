import { useCallback, useEffect, useState } from 'react';
import { isTauriRuntime } from '../audio/nativeRhythmBridge';
import {
  createDefaultTabLibrary,
  type CustomTabDocument,
  type TabFolder,
  type TabLibraryState,
} from '../domain/tabBuilder';
import { readDesktopDocument, writeDesktopDocument } from './desktopStorage';

const DB_NAME = 'guitarist_tools_tab_library_v1';
const STORE_NAME = 'library';
const RECORD_KEY = 'root';
const FALLBACK_STORAGE_KEY = 'guitarist_tools_tab_library_fallback_v1';
const SYNC_EVENT = 'gt:tab-library-updated';

let memoryCache: TabLibraryState | null = null;

function openLibraryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLocalFallback(): TabLibraryState | null {
  try {
    const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TabLibraryState>;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.folders) && Array.isArray(parsed.tabs)) {
      return parsed as TabLibraryState;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeLocalFallback(state: TabLibraryState): void {
  try {
    window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota/private-mode errors
  }
}

/** Loads the nested folder & custom tabs collection from Desktop disk (or IndexedDB + localStorage on web). */
export async function loadTabLibrary(): Promise<TabLibraryState> {
  if (memoryCache) return memoryCache;

  if (isTauriRuntime()) {
    try {
      const rawDisk = await readDesktopDocument('tab-library');
      if (rawDisk) {
        const parsed = JSON.parse(rawDisk) as Partial<TabLibraryState>;
        if (parsed && parsed.version === 1 && Array.isArray(parsed.folders) && Array.isArray(parsed.tabs)) {
          memoryCache = parsed as TabLibraryState;
          return memoryCache;
        }
      }
    } catch {
      // Fall through to IndexedDB / localStorage migration
    }
  }

  const db = await openLibraryDb();
  if (db) {
    const fromIdb = await new Promise<TabLibraryState | null>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => {
          const val = req.result as Partial<TabLibraryState> | undefined;
          if (val && val.version === 1 && Array.isArray(val.folders) && Array.isArray(val.tabs)) {
            resolve(val as TabLibraryState);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    db.close();
    if (fromIdb) {
      memoryCache = fromIdb;
      if (isTauriRuntime()) {
        void writeDesktopDocument('tab-library', JSON.stringify(fromIdb)).catch(() => {});
      }
      return fromIdb;
    }
  }

  const fromLocal = readLocalFallback();
  const resolved = fromLocal ?? createDefaultTabLibrary();
  memoryCache = resolved;
  await saveTabLibrary(resolved);
  return resolved;
}

/** Persists the tab library to Desktop disk (when native), IndexedDB, and localStorage fallback. */
export async function saveTabLibrary(state: TabLibraryState): Promise<void> {
  memoryCache = state;
  writeLocalFallback(state);

  if (isTauriRuntime()) {
    await writeDesktopDocument('tab-library', JSON.stringify(state)).catch(() => {});
  }

  const db = await openLibraryDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(state, RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    db.close();
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: state }));
  }
}

/** React hook providing reactive IndexedDB-backed CRUD for folders and custom tabs across views. */
export function useTabLibrary() {
  const [library, setLibrary] = useState<TabLibraryState>(() => memoryCache ?? createDefaultTabLibrary());
  const [isLoaded, setIsLoaded] = useState<boolean>(memoryCache !== null);

  useEffect(() => {
    let active = true;
    void loadTabLibrary().then((loaded) => {
      if (!active) return;
      setLibrary(loaded);
      setIsLoaded(true);
    });

    const onSync = (ev: Event) => {
      const next = (ev as CustomEvent<TabLibraryState>).detail;
      if (next && active) setLibrary(next);
    };
    window.addEventListener(SYNC_EVENT, onSync);
    return () => {
      active = false;
      window.removeEventListener(SYNC_EVENT, onSync);
    };
  }, []);

  const commit = useCallback((updater: (prev: TabLibraryState) => TabLibraryState) => {
    setLibrary((prev) => {
      const next = updater(prev);
      void saveTabLibrary(next);
      return next;
    });
  }, []);

  const upsertTab = useCallback(
    (doc: CustomTabDocument) => {
      const stamped: CustomTabDocument = { ...doc, updatedAt: new Date().toISOString() };
      commit((prev) => {
        const exists = prev.tabs.some((t) => t.id === stamped.id);
        return {
          ...prev,
          tabs: exists
            ? prev.tabs.map((t) => (t.id === stamped.id ? stamped : t))
            : [stamped, ...prev.tabs],
        };
      });
    },
    [commit],
  );

  const deleteTab = useCallback(
    (tabId: string) => {
      commit((prev) => ({ ...prev, tabs: prev.tabs.filter((t) => t.id !== tabId) }));
    },
    [commit],
  );

  const upsertFolder = useCallback(
    (folder: TabFolder) => {
      const stamped: TabFolder = { ...folder, updatedAt: new Date().toISOString() };
      commit((prev) => {
        const exists = prev.folders.some((f) => f.id === stamped.id);
        return {
          ...prev,
          folders: exists
            ? prev.folders.map((f) => (f.id === stamped.id ? stamped : f))
            : [...prev.folders, stamped],
        };
      });
    },
    [commit],
  );

  return {
    library,
    isLoaded,
    commit,
    upsertTab,
    deleteTab,
    upsertFolder,
  };
}
