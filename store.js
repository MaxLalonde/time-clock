// Saves the whole state object as one record in the browser's IndexedDB.
import { newState } from "./core.js";

const DB = "timeclock", STORE = "kv", KEY = "state";

export function createStore(idb = globalThis.indexedDB) {
  let dbPromise;
  const open = () => (dbPromise ||= new Promise((resolve, reject) => {
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));

  return {
    async load() {
      const db = await open();
      const value = await new Promise((resolve, reject) => {
        const r = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
      return value || newState();
    },
    // Resolves only once the write is committed, so a punch is never shown as saved too early.
    async save(state) {
      const db = await open();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("save aborted"));
        tx.objectStore(STORE).put(state, KEY);
      });
    },
    async requestPersistence() {
      try { return (await navigator.storage?.persist?.()) || false; } catch { return false; }
    },
  };
}

export const store = createStore();
