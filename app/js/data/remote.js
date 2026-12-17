/* Working on the shared server.
 *
 * Only used when the page was opened from server/index.js, which marks it with <meta name="erp-server">. Then:
 *   - everything that saves (domain/ops.js) is sent to the server, which checks and saves it
 *   - this device keeps a copy of the records its user may see, for reading. The copy is brought up to date after every save and
 *     whenever the server says that something changed
 *   - without a connection the copy can still be read, but nothing is saved. Two devices can therefore never disagree
 *
 * Opened any other way, this file does nothing and the records stay in this browser. */
'use strict';
(function (E) {
  const mark = document.querySelector('meta[name="erp-server"]'); if (!mark || new URLSearchParams(location.search).has('demo')) return;
  const U = E.util, DB = 'erp-server-copy', ROW = '_sync', LEAVE = 'erp-sign-out', App = E.AppError;
  const st = { epoch: '', seq: -1, scope: '', me: '', hides: false, stamp: 0, boot: '', rough: false, online: true, updated: false };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  class Lost extends Error {}                                // no answer: the connection, not the request, was the problem

  function online(on) { if (st.online === on) return; st.online = on; E.emit('net'); if (!on) again(); }
  let retry = null, tries = 0; const again = () => { if (retry || !E.auth.user()) return; retry = setTimeout(() => { retry = null; tries++; pull(); }, Math.min(15000, 1500 * 1.6 ** tries)); };

  /* ---------- talking to the server ---------- */
  /** JSON has no "not a number". It is sent as text, which every check on the server reads as not a number again. */
  const pack = x => JSON.stringify(x, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? 'NaN' : v));
  async function ask(path, body, limit = 45000) {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), limit); let r, d;
    try { r = await fetch(`api/${path}`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-ERP': '1' }, body: typeof body === 'string' ? body : pack(body), signal: stop.signal }); d = await r.json(); } catch { throw new Lost(); } finally { clearTimeout(timer); }
    if ([502, 503, 504].includes(r.status)) throw new Lost();
    online(true); tries = 0;
    if (r.status === 401 || d.out) { const e = new App(d.error || 'Sign in to continue.'); Object.assign(e, { out: true, setup: !!d.setup, brand: d.brand }); throw e; }
    if (!r.ok) throw new App(d.error || 'The server could not do this.', d.fields);
    return d;
  }
  const have = () => ({ epoch: st.epoch, seq: st.seq, scope: st.scope, rough: st.rough });

  /* ---------- the copy on this device ---------- */
  let line = Promise.resolve(); const inLine = f => { const p = line.then(f); line = p.catch(() => {}); return p; };
  /** Takes in what the server sent. Answers can arrive in another order than they were made, so older ones are passed over. */
  const take = p => inLine(async () => {
    if (!p || (p.boot === st.boot && p.stamp <= st.stamp)) return false;
    if (!p.full && (p.epoch !== st.epoch || p.scope !== st.scope)) { pull(); return false; }
    const any = p.full || p.rough.full || Object.keys(p.put).length > 0 || Object.keys(p.del).length > 0, was = st.rough;
    Object.assign(st, { epoch: p.epoch, seq: p.seq, scope: p.scope, me: p.me, hides: p.hides, stamp: p.stamp, boot: p.boot, rough: p.rough.left > 0 });
    const row = { id: ROW, v: { epoch: st.epoch, seq: st.seq, scope: st.scope, me: st.me, hides: st.hides } };
    await E.data.mirror({ full: p.full, put: Object.assign({}, p.put, { meta: [...(p.put.meta || []), row] }), del: p.del, memory: ['roughBills'], clear: p.rough.full || !st.rough ? ['roughBills'] : [] });
    E.rough._gate.until = st.rough ? Date.now() + p.rough.left : 0; clearTimeout(roughTimer); if (st.rough) roughTimer = setTimeout(pull, Math.max(1000, p.rough.left + 500));
    const u = E.data.get('users', st.me); if (u) E.auth._start(u);
    if (p.version !== mark.content && !st.updated) { st.updated = true; E.emit('net'); }
    return any || was !== st.rough;
  });
  let roughTimer = null;
  async function forget() { await inLine(async () => { Object.assign(st, { epoch: '', seq: -1, scope: '', me: '', stamp: 0, boot: '', rough: false }); E.rough._gate.until = 0; await E.data.mirror({ full: true }); }); E.auth._end(); hang(); }

  /** Asks for everything that changed. Several calls at the same time become one. */
  let pulling = null, more = false;
  function pull() {
    if (pulling) { more = true; return pulling; }
    pulling = (async () => {
      do {
        more = false; let d; try { d = await ask('sync', { have: have(), lost: [...lost] }); } catch (e) { if (e instanceof Lost) { online(false); again(); return; } if (e.out) { await signedOut(e); return; } console.error(e); return; }
        if (await take(d.sync)) E.emit('data:remote');
        if (lost.size) { if (d.saved && d.saved.length) E.emit('saved-after-all'); lost.clear(); }
        for (const a of logs.splice(0)) op('audit.log', a).catch(() => {});
      } while (more);
      if (E.auth.user() && !source && !document.hidden) listen();
    })().finally(() => { pulling = null; });
    return pulling;
  }
  /** The server ended this session: signed out on another page, password changed, user deactivated, or unused for days. */
  async function signedOut(e) { if (!E.auth.user()) return; about(e); await forget(); E.emit('signed-out'); }
  const about = e => { E.server.needsSetup = !!e.setup; if (e.brand) E.server.brand = e.brand; };

  /* ---------- the server says when something changed ---------- */
  let source = null, heard = 0;
  function listen() {
    if (source || !E.auth.user()) return; heard = Date.now(); source = new EventSource('api/events');
    const alive = () => { heard = Date.now(); if (!st.online) { online(true); pull(); } };
    source.addEventListener('hello', e => { alive(); if (+e.data !== st.seq) pull(); }); source.addEventListener('change', e => { alive(); if (+e.data > st.seq) pull(); }); source.addEventListener('pulse', alive);
    source.addEventListener('bye', () => { hang(); pull(); }); source.onerror = () => { hang(); pull(); };
  }
  function hang() { if (source) source.close(); source = null; }
  setInterval(() => { if (source && Date.now() - heard > 50000) { hang(); pull(); } }, 10000);      // a line that went dead without saying so
  let asleep = null;
  document.addEventListener('visibilitychange', () => { clearTimeout(asleep); if (document.hidden) asleep = setTimeout(hang, 60000); else if (E.auth.user()) { pull(); listen(); } });
  addEventListener('online', () => { if (E.auth.user()) pull(); }); addEventListener('offline', () => { if (E.auth.user()) { hang(); online(false); } });

  /* ---------- saving ---------- */
  const lost = new Set(), logs = [];                         // saves whose answer never came, and audit entries of exports made offline
  const open = new Map();                                    // requests without an answer yet: the same request keeps its id, so it can never be saved twice
  async function op(name, args) {
    if (!st.online) { await pull(); if (!st.online) throw new App('There is no connection to the server, so nothing was saved. What you entered is still here.'); }
    const key = name + pack(args), id = open.get(key) || `${U.uid()}-${U.uid()}`; open.set(key, id); let d;
    for (let i = 0; ; i++) {
      try { d = await ask(`op/${name}`, { id, args, have: have() }, name.startsWith('backup.') || name.startsWith('server.') || name === 'importer.commit' ? 300000 : 45000); break; } catch (e) {
        if (!(e instanceof Lost)) { open.delete(key); if (e.out) await signedOut(e); throw e; }
        if (i === 2) { lost.add(id); online(false); throw new App('The connection was lost while saving. When it is back, press the button again without changing anything. It will not be saved twice.'); }
        await wait([800, 2500][i]);
      }
    }
    open.delete(key); lost.delete(id);
    if (d.signedOut) { about(d); await forget(); } else await take(d.sync);
    E.emit('data:change'); for (const [n, x] of d.events || []) E.emit(n, x);
    return d.result;
  }
  for (const [mod, names] of Object.entries(E.OPS)) for (const n of names) E[mod][n] = (...args) => op(`${mod}.${n}`, args);
  const commit = E.importer.commit, cells = [...E.importer.KEYS, 'n'];
  E.importer.commit = (rows, o) => commit(rows.map(r => U.pick(r, cells)), o);      // the checks of the preview are made again on the server
  const log = E.audit.log; E.audit.log = async (...a) => { if (st.online) return log(...a); logs.push(a); return null; };      // exporting what is on the screen also works offline
  let touched = 0; E.rough.touch = () => { if (!E.rough.isOpen() || Date.now() - touched < 30000) return; touched = Date.now(); op('rough.touch', []).catch(() => {}); };
  E.archive.hides = () => st.hides; E.archive.daily = async () => 0;
  E.auth._rules(0, E.SERVER_MIN_PASS); E.migrate = async () => false;
  E.data.tx = E.data.restore = async () => { throw new Error('Records are saved by the server only.'); };

  /* ---------- signing in and out ---------- */
  const reach = async f => { try { return await f(); } catch (e) { if (e instanceof Lost) throw new App('The server cannot be reached. Check the connection and try again.'); throw e; } };
  async function enter(d) { localStorage.removeItem(LEAVE); await take(d.sync); E.emit('data:change'); listen(); }
  E.auth.login = (username, pass) => reach(async () => enter(await ask('login', { username, pass })));
  E.auth.setup = d => reach(async () => { const r = await ask('setup', U.pick(d, ['name', 'username', 'pass', 'code'])); E.server.needsSetup = false; await enter(r); });
  E.auth.logout = async () => {
    if (!E.auth.user()) return; let done = true; try { await ask('logout', {}); } catch (e) { done = !(e instanceof Lost); }
    if (!done) localStorage.setItem(LEAVE, '1');             // the server is told as soon as it can be reached again
    await forget();
  };

  E.server = {
    needsSetup: false, brand: null, online: () => st.online, updated: () => st.updated, version: mark.content, pull,
    backups: () => op('server.backups', []), backupNow: () => op('server.backupNow', []), restoreBackup: name => op('server.restoreBackup', [name]),
    /** Opens the copy on this device, then asks the server who is signed in. Without a connection, the copy can be read. */
    async start() {
      await E.data.open(DB); const row = E.data.get('meta', ROW); if (row) Object.assign(st, row.v, { rough: false });
      if (localStorage.getItem(LEAVE)) { await E.data.mirror({ full: true }); st.seq = -1; st.epoch = ''; st.me = ''; try { await ask('logout', {}); localStorage.removeItem(LEAVE); } catch { /* tried again next time */ } return; }
      try { await take((await ask('sync', { have: have() })).sync); listen(); } catch (e) {
        if (e.out) { about(e); if (st.me) await forget(); return; }
        if (!(e instanceof Lost)) throw e;
        const u = st.me && E.data.get('users', st.me); if (!u) throw new App('The server cannot be reached. Check the connection and open the app again.'); E.auth._start(u); online(false);
      }
    },
  };
})(window.ERP);
