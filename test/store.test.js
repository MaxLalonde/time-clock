import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../store.js";
import { newState, addPerson } from "../core.js";

// A tiny in-memory stand-in for the parts of IndexedDB that store.js uses.
function fakeIdb() {
  const data = new Map();
  const req = (fn) => {
    const r = {};
    queueMicrotask(() => { r.result = fn(); (r.onsuccess || (() => {}))({ target: r }); });
    return r;
  };
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore: () => {},
    transaction: () => {
      const tx = {};
      tx.objectStore = () => ({
        get: (k) => req(() => data.get(k)),
        put: (v, k) => req(() => { data.set(k, structuredClone(v)); setTimeout(() => tx.oncomplete && tx.oncomplete(), 0); }),
      });
      return tx;
    },
  };
  return { data, open: () => { const r = {}; queueMicrotask(() => { r.result = db; r.onsuccess({ target: r }); }); return r; } };
}

test("load on an empty store gives a fresh state", async () => {
  const store = createStore(fakeIdb());
  assert.deepEqual(await store.load(), newState());
});

test("save then load in a new store returns the same state", async () => {
  const idb = fakeIdb();
  const s = newState();
  addPerson(s, "Ann");
  await createStore(idb).save(s);
  assert.deepEqual(await createStore(idb).load(), s);
});

test("saving twice keeps one record", async () => {
  const idb = fakeIdb();
  const store = createStore(idb);
  await store.save(newState());
  await store.save(newState());
  assert.equal(idb.data.size, 1);
});
