'use strict';
// IndexedDB storage: climbs (metadata + holds), photos (image bytes), kv (settings).
const DB = (() => {
  let dbp;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('chalklog', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        db.createObjectStore('climbs', { keyPath: 'id' });
        db.createObjectStore('photos', { keyPath: 'id' });
        db.createObjectStore('kv', { keyPath: 'k' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      let out;
      Promise.resolve(fn(t.objectStore(store))).then(v => { out = v; });
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('aborted'));
    });
  }
  return {
    allClimbs: () => tx('climbs', 'readonly', s => req(s.getAll())),
    getClimb: id => tx('climbs', 'readonly', s => req(s.get(id))),
    putClimb: c => tx('climbs', 'readwrite', s => req(s.put(c))),
    deleteClimb: id => Promise.all([tx('climbs', 'readwrite', s => req(s.delete(id))), tx('photos', 'readwrite', s => req(s.delete(id)))]),
    // photos stored as ArrayBuffer + type (avoids old Safari Blob-in-IDB bugs)
    putPhoto: (id, buf, type) => tx('photos', 'readwrite', s => req(s.put({ id, buf, type }))),
    getPhoto: async id => { const p = await tx('photos', 'readonly', s => req(s.get(id))); return p ? new Blob([p.buf], { type: p.type }) : null; },
    getKV: async (k, def) => { const r = await tx('kv', 'readonly', s => req(s.get(k))); return r ? r.v : def; },
    setKV: (k, v) => tx('kv', 'readwrite', s => req(s.put({ k, v }))),
    clearAll: () => Promise.all(['climbs', 'photos', 'kv'].map(n => tx(n, 'readwrite', s => req(s.clear())))),
  };
})();
