/* Data-access layer.
 *
 * This is the only file that talks to IndexedDB. The rest of the app uses:
 *   E.data.list(store) / E.data.get(store, id)   read from the in-memory copy
 *   E.data.tx(stores, async t => {...})          read fresh rows and write, all or nothing
 *
 * To move to a server later, re-implement open(), tx(), dump() and restore() against its API.
 * Nothing above this layer knows where the data lives.
 */
'use strict';
(function (E) {
  const VERSION = 2;                                       // 2: products may share a code
  // store name -> indexes. Every store is keyed by "id".
  const SCHEMA = {
    meta: [], companyVersions: [], users: [['username', { unique: true }]], roles: [],
    categories: [], brands: [], units: [],
    products: [['codeKey', {}]], stockLevels: [], moves: [['itemId', {}]],
    suppliers: [], customers: [],
    purchaseOrders: [['no', { unique: true }]], grns: [['no', { unique: true }]], purchaseReturns: [['no', { unique: true }]],
    invoices: [['no', { unique: true }]], salesReturns: [['no', { unique: true }]], payments: [['no', { unique: true }]],
    materials: [['codeKey', { unique: true }]], materialMoves: [['itemId', {}]], boms: [], batches: [['no', { unique: true }]],
    audit: [],
  };
  const STORES = Object.keys(SCHEMA);
  const cache = {};
  STORES.forEach(s => { cache[s] = new Map(); });

  let conn = null, dbName = null, channel = null;
  const ask = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  function openConnection(name) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(name, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of STORES) {
          const os = d.objectStoreNames.contains(s) ? r.transaction.objectStore(s) : d.createObjectStore(s, { keyPath: 'id' });
          for (const [ix, opt] of SCHEMA[s]) {
            if (os.indexNames.contains(ix) && os.index(ix).unique !== !!opt.unique) os.deleteIndex(ix);   // the rule changed; the records stay
            if (!os.indexNames.contains(ix)) os.createIndex(ix, ix, opt);
          }
        }
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => rej(new E.AppError('Another tab is using an older version of this app. Close the other tabs and reload.'));
    });
  }

  async function loadAll() {
    const t = conn.transaction(STORES, 'readonly');
    const rows = await Promise.all(STORES.map(s => ask(t.objectStore(s).getAll())));
    STORES.forEach((s, i) => { cache[s] = new Map(rows[i].map(r => [r.id, r])); });
  }

  async function open(name) {
    dbName = name;
    conn = await openConnection(name);
    conn.onversionchange = () => conn.close();
    await loadAll();
    if ('BroadcastChannel' in window) {          // keep other open tabs in step
      channel = new BroadcastChannel('erp:' + name);
      channel.onmessage = async e => {
        if (e.data.all) await loadAll();
        else {
          const t = conn.transaction(e.data.stores, 'readonly');
          for (const s of e.data.stores) cache[s] = new Map((await ask(t.objectStore(s).getAll())).map(r => [r.id, r]));
        }
        E.emit('data:remote');
      };
    }
  }

  /** Runs `work` in one read-write transaction. If it throws, nothing is saved. */
  function tx(stores, work) {
    return new Promise((resolve, reject) => {
      const t = conn.transaction(stores, 'readwrite');
      const changes = [];
      let result, failure;
      const api = {
        get: (s, id) => ask(t.objectStore(s).get(id)),
        all: s => ask(t.objectStore(s).getAll()),
        find: (s, index, key) => ask(t.objectStore(s).index(index).get(key)),
        async put(s, rec) { await ask(t.objectStore(s).put(rec)); changes.push([s, rec.id, rec]); return rec; },
        async remove(s, id) { await ask(t.objectStore(s).delete(id)); changes.push([s, id, null]); },
      };
      t.oncomplete = () => {
        for (const [s, id, rec] of changes) { if (rec) cache[s].set(id, rec); else cache[s].delete(id); }
        if (changes.length) {
          if (channel) channel.postMessage({ stores: [...new Set(changes.map(c => c[0]))] });
          E.emit('data:change');
        }
        resolve(result);
      };
      t.onabort = () => {
        const err = failure || t.error || new Error('The save was cancelled.');
        if (err.name === 'QuotaExceededError') reject(new E.AppError('This device has run out of storage space, so nothing was saved.'));
        else if (err.name === 'ConstraintError') reject(new E.AppError('That code or number was just used by another record, so nothing was saved. Change it and try again.'));
        else reject(err);
      };
      let p;
      try { p = Promise.resolve(work(api)); } catch (e) { p = Promise.reject(e); }
      p.then(r => { result = r; }, e => { failure = e; try { t.abort(); } catch { reject(e); } });
    });
  }

  async function dump() {
    const out = {};
    for (const s of STORES) out[s] = [...cache[s].values()];
    return out;
  }
  /** Replaces every record with the given data, in one transaction. */
  async function restore(data) {
    await new Promise((res, rej) => {
      const t = conn.transaction(STORES, 'readwrite');
      t.oncomplete = res; t.onabort = () => rej(t.error || new Error('Restore failed'));
      try {
        for (const s of STORES) { const os = t.objectStore(s); os.clear(); for (const r of data[s] || []) os.put(r); }
      } catch (e) { t.abort(); rej(e); }
    });
    await loadAll();
    if (channel) channel.postMessage({ all: true });
    E.emit('data:change');
  }

  /* ---------- earlier version of this app (database "gp-pos"), read only ---------- */
  async function legacyExists() {
    if (!indexedDB.databases) return false;
    try { return (await indexedDB.databases()).some(d => d.name === 'gp-pos'); } catch { return false; }
  }
  async function readLegacy() {
    if (!await legacyExists()) return null;
    const c = await new Promise((res, rej) => { const r = indexedDB.open('gp-pos'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    try {
      const names = ['products', 'bills', 'moves', 'audit', 'meta'].filter(n => c.objectStoreNames.contains(n));
      if (!names.length) return null;
      const t = c.transaction(names, 'readonly');
      const rows = await Promise.all(names.map(n => ask(t.objectStore(n).getAll())));
      return Object.fromEntries(names.map((n, i) => [n, rows[i]]));
    } finally { c.close(); }
  }

  E.data = {
    STORES, open, tx, dump, restore, reload: loadAll, legacyExists, readLegacy,
    name: () => dbName,
    list: s => [...cache[s].values()],
    get: (s, id) => cache[s].get(id),
    count: s => cache[s].size,
  };
})(window.ERP);
