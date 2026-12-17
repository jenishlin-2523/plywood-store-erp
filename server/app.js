/* The server behind the app: sign-in, saving, keeping devices in step, backups and the app's own files.
 *
 * A device never writes records. It asks for one of the operations in app/js/domain/ops.js. They run one after the other, each
 * in a database transaction, with the permissions of the signed-in user. Two people selling the last piece at the same moment
 * are therefore handled in turn, and the second one is told that the stock is gone. */
'use strict';
const http = require('node:http'), https = require('node:https'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const { promisify } = require('node:util');
const gzip = promisify(zlib.gzip), rules = require('./see.js'), { Store } = require('./store.js');

const MIN = 60000, DAY = 24 * 60 * MIN, ROUNDS = 600000;
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const sameText = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));
/** An answer with a status code that is safe to show. */
class Refuse extends Error { constructor(status, message, more) { super(message); this.status = status; this.more = more; } }

/** Slows down guessing: after `limit` wrong tries the wait doubles each time, up to 15 minutes. */
class Brake {
  constructor(limit) { this.limit = limit; this.m = new Map(); }
  wait(key) { const x = this.m.get(key); return x && x.until > Date.now() ? Math.ceil((x.until - Date.now()) / 1000) : 0; }
  wrong(key) {
    const now = Date.now(); if (this.m.size > 5000) for (const [k, x] of this.m) if (now - x.at > 15 * MIN) this.m.delete(k);
    const was = this.m.get(key), x = was && now - was.at < 15 * MIN ? was : { n: 0, until: 0 }; x.n++; x.at = now; if (x.n >= this.limit) x.until = now + Math.min(15 * MIN, 30000 * 2 ** (x.n - this.limit)); this.m.set(key, x);
  }
  right(key) { this.m.delete(key); }
}

function createApp({ E, store, APP }, cfg, log = console.log) {
  const viewer = rules(E), boot = crypto.randomUUID(); let stamp = 0;
  E.auth._rules(ROUNDS, E.SERVER_MIN_PASS);

  /* ---------- one thing at a time ---------- */
  let last = Promise.resolve(), session = null, events = null;
  const inTurn = work => { const p = last.then(work); last = p.catch(() => {}); return p; };
  for (const name of ['stock:low', 'settings:change']) E.on(name, data => { if (events) events.push([name, data]); });
  /** Runs `work` as a user, or as the system when there is none. */
  const as = (user, s, work) => inTurn(async () => {
    session = s; events = []; E.auth._end(); if (user) E.auth._start(user);
    try { return await work(events); } finally { E.auth._end(); session = null; events = null; store.op = null; }
  });

  /* ---------- sessions ---------- */
  const live = new Map(store.sessions().map(s => [s.token, s])), keep = cfg.sessionHours * 60 * MIN, wrongRough = new Map();
  function end(token) { const s = live.get(token); live.delete(token); store.endSession(token); if (s) for (const r of s.open || []) { r.write('event: bye\ndata: {}\n\n'); r.end(); } }
  const endAll = (userId, but) => { for (const s of [...live.values()]) if (s.userId === userId && s !== but) end(s.token); };
  /** The rough bill section is open for one session at a time, and wrong passwords are counted per user. */
  E.rough._useGate(() => {
    const s = session || {}, w = wrongRough.get(s.userId) || { wrong: 0, wait: 0 }; wrongRough.set(s.userId, w);
    return { get until() { return s.rough || 0; }, set until(v) { s.rough = v; }, get wrong() { return w.wrong; }, set wrong(v) { w.wrong = v; }, get wait() { return w.wait; }, set wait(v) { w.wait = v; } };
  });
  const cookies = req => Object.fromEntries(String(req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[1]));
  const COOKIE = 'erp_session';
  function who(req) {
    const t = cookies(req)[COOKIE], s = t && live.get(sha(t)), now = Date.now(); if (!s) return null;
    const user = E.data.get('users', s.userId); if (now - s.seenAt > keep || !user || !user.active) { end(s.token); return null; }
    if (now - s.seenAt > 10 * MIN) { s.seenAt = now; store.seen(s.token, now); }
    return { s, user };
  }
  /** For the sign-in page: is this a new server, and whose is it? */
  const front = () => ({ setup: !E.data.count('users'), brand: E.util.pick(E.settings.company(), ['name', 'logo']) });
  const need = req => { const w = who(req); if (!w) throw new Refuse(401, 'Sign in to continue.', front()); return w; };
  const proxied = req => cfg.trustProxy && String(req.headers['x-forwarded-proto'] || '').split(',').pop().trim() === 'https';
  const secure = req => !!req.socket.encrypted || !!proxied(req);
  const ip = req => (cfg.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || '';
  const cookie = (req, value, age) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(age / 1000)}${secure(req) ? '; Secure' : ''}`;
  function begin(req, res, user) {
    const token = crypto.randomBytes(32).toString('base64url'), now = Date.now(), s = { token: sha(token), userId: user.id, createdAt: now, seenAt: now, agent: String(req.headers['user-agent'] || '').slice(0, 200) };
    store.addSession(s); live.set(s.token, s); res.setHeader('Set-Cookie', cookie(req, token, keep)); return s;
  }

  /* ---------- what a device is sent ---------- */
  /** have: { epoch, seq, scope, rough } as the device has it. Anything that does not fit gives it everything again. */
  function sync(s, have) {
    const user = E.data.get('users', s.userId), v = viewer(user), scope = sha(v.scope).slice(0, 24), put = {}, del = {}, full = !have || have.epoch !== store.epoch || have.scope !== scope || !Number.isInteger(have.seq) || have.seq > store.seq || have.seq < 0;
    const open = v.can('rough.use') && (s.rough || 0) > Date.now(), allRough = open && (full || !have.rough), part = full ? null : store.since(have.seq);
    for (const name of store.STORES) {
      if (name === 'roughBills' && (!open || allRough)) { if (allRough) put[name] = store.list(name); continue; }
      const gone = full ? [] : [...(part.del[name] || [])], rows = [];
      for (const r of full ? store.list(name) : part.put[name] || []) { const x = v.row(name, r); if (x) rows.push(x); else if (!full) gone.push(r.id); }
      if (rows.length) put[name] = rows; if (gone.length) del[name] = gone;
    }
    stamp = Math.max(stamp + 1, Date.now() * 1000);
    return { boot, stamp, version: version(), epoch: store.epoch, seq: store.seq, scope, full, put, del, me: user.id, hides: v.hides(), rough: { left: open ? s.rough - Date.now() : 0, full: allRough } };      // time left, not a time of day: the clock of a device may be wrong
  }

  /* ---------- telling devices that something changed ---------- */
  store.onChange(seq => { for (const s of live.values()) for (const r of s.open || []) r.write(`event: change\ndata: ${seq}\n\n`); });
  const pulse = setInterval(() => { for (const s of live.values()) for (const r of s.open || []) r.write('event: pulse\ndata: {}\n\n'); }, 20000); pulse.unref();
  function listen(req, res) {
    const { s } = need(req); s.open = s.open || new Set(); if (s.open.size >= 12) throw new Refuse(429, 'Too many open pages.');
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    res.write(`retry: 3000\nevent: hello\ndata: ${store.seq}\n\n`); s.open.add(res); req.on('close', () => s.open.delete(res));
  }

  /* ---------- backups on the server ---------- */
  const NAME = /^erp-\d{4}-\d{2}-\d{2}-\d{6}-(daily|manual|before)\.db$/;
  const copies = () => (fs.existsSync(cfg.backupDir) ? fs.readdirSync(cfg.backupDir).filter(f => NAME.test(f)).sort().reverse().map(f => { const st = fs.statSync(path.join(cfg.backupDir, f)); return { name: f, at: st.mtimeMs, size: st.size, kind: NAME.exec(f)[1] }; }) : []);
  function backup(kind) {
    const d = new Date(), p = n => String(n).padStart(2, '0'), name = `erp-${E.util.isoDate(d.getTime())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${kind}.db`;
    store.backupTo(path.join(cfg.backupDir, name));
    for (const old of copies().filter(c => c.kind === kind).slice(cfg.backupKeep)) fs.rmSync(path.join(cfg.backupDir, old.name));      // only its own copies, and only beyond the number to keep
    return name;
  }
  /** Once a day: a backup, and the archive when Settings ask for it. Also clears what is no longer needed for sign-in. */
  const daily = () => as(null, null, async () => {
    if (E.data.count('users')) { const today = `erp-${E.util.isoDate()}-`; if (!copies().some(c => c.kind === 'daily' && c.name.startsWith(today))) log(`Backup saved: ${backup('daily')}`); await E.archive.daily(); }
    store.forgetAnswers(Date.now() - 2 * DAY); for (const s of [...live.values()]) if (Date.now() - s.seenAt > keep) end(s.token);
  }).catch(e => log(`The daily work failed: ${e.stack || e}`));
  const clock = setInterval(daily, 30 * MIN); clock.unref();

  /* ---------- operations ---------- */
  const text = (x, n = 200) => String(x ?? '').slice(0, n);
  async function bringIn(d) {                              // both ways of restoring end here
    backup('before'); const ok = await E.backup.restore(d), me = E.auth.user(), now = session;
    for (const s of [...live.values()]) if (s !== now) end(s.token);
    if (ok) { now.userId = me.id; store.moveSession(now.token, me.id); } else end(now.token);
    return ok;
  }
  const SPECIAL = {
    'audit.log': (action, entity, detail) => { if (!E.DEVICE_LOGS.includes(action)) throw new E.AppError('This entry cannot be added.'); return E.audit.log(action, text(entity, 40), text(detail)); },
    'backup.restore': d => { E.auth.need('data.erase'); return bringIn(E.backup.inspect(JSON.stringify(d))); },
    'backup.erase': async () => { E.auth.need('data.erase'); backup('before'); await E.backup.erase(); for (const s of [...live.values()]) end(s.token); sayCode(); },
    'backup.clearRecords': async () => { E.auth.need('data.erase'); backup('before'); await E.backup.clearRecords(); },
    'auth.saveUser': async (id, d) => { const u = await E.auth.saveUser(id, d); if (id && (d.pass || !d.active)) endAll(u.id, session); return u; },
    'auth.changeOwnPassword': async (now, next) => { await E.auth.changeOwnPassword(now, next); endAll(session.userId, session); },
    'server.backups': () => { E.auth.need('data.backup'); return { list: copies(), keep: cfg.backupKeep }; },
    'server.backupNow': async () => { E.auth.need('data.backup'); const name = backup('manual'); await E.audit.log('Backup saved on the server', 'System', name); return name; },
    'server.restoreBackup': name => {
      E.auth.need('data.erase'); if (!NAME.test(name) || !fs.existsSync(path.join(cfg.backupDir, name))) throw new E.AppError('This backup is no longer on the server.');
      let data; try { data = Store.read(path.join(cfg.backupDir, name), store.STORES); } catch { throw new E.AppError('This backup could not be read, so nothing was changed.'); }
      return bringIn(E.backup.inspect(JSON.stringify({ type: 'inventory-erp-backup', version: E.SCHEMA_VERSION, at: fs.statSync(path.join(cfg.backupDir, name)).mtimeMs, data })));
    },
    'rough.touch': () => { E.auth.need('rough.use'); if (E.rough.isOpen()) E.rough.touch(); return { until: E.rough.until() }; },
  };
  const LARGE = new Set(['importer.commit', 'backup.restore', 'settings.saveCompany']), UNKEPT = new Set(['backup.create']);
  function find(name) { const [mod, fn, more] = String(name).split('.'); if (Object.hasOwn(SPECIAL, name)) return SPECIAL[name]; if (more === undefined && Object.hasOwn(E.OPS, mod) && E.OPS[mod].includes(fn)) return E[mod][fn]; throw new Refuse(404, 'This action is not known. Reload the app.'); }

  async function operate(req, name) {
    const fn = find(name), first = need(req), body = await read(req, LARGE.has(name) ? cfg.maxBody : 2 ** 21), args = Array.isArray(body.args) ? body.args : [], id = typeof body.id === 'string' && /^[\w-]{16,64}$/.test(body.id) ? body.id : null;
    return as(first.user, first.s, async heard => {
      const now = who(req); if (!now) throw new Refuse(401, 'Sign in to continue.', front()); E.auth._start(now.user);      // may have been signed out while waiting for its turn
      const viewing = viewer(now.user), before = id && store.answer(id, now.user.id);
      if (before) { if (!before.known) throw new E.AppError('This was already saved. Open the list to see it.'); return { result: before.result, events: [], again: true, sync: sync(now.s, body.have) }; }
      if (id) store.op = { id, userId: now.user.id, name, noted: false };
      const op = store.op, result = viewing.result(await fn(...args)) ?? null;
      if (op && op.noted) { const t = UNKEPT.has(name) ? null : JSON.stringify(result); store.keepAnswer(id, t !== null && t.length < 2 ** 18 ? t : null); }
      const still = live.has(now.s.token); return { result, events: heard.slice(), sync: still ? sync(now.s, body.have) : null, signedOut: !still, ...(still ? {} : front()) };
    });
  }

  /* ---------- signing in ---------- */
  const perPerson = new Brake(5), perPlace = new Brake(25), perName = new Brake(60);
  const brake = (...pairs) => { const s = Math.max(...pairs.map(([b, k]) => b.wait(k))); if (s) throw new Refuse(429, `Too many wrong tries. Wait ${s < 90 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`} and try again.`); };
  let nobody = null;                                       // checked when a username does not exist, so that the answer takes as long
  async function login(req, res) {
    const b = await read(req, 2 ** 14), name = E.util.key(text(b.username, 60)), pass = String(b.pass ?? '').slice(0, 500), at = ip(req), tries = [[perPerson, `${at} ${name}`], [perPlace, at], [perName, name]];
    brake(...tries); const u = E.data.list('users').find(x => x.username === name); nobody = nobody || await E.auth._hash(crypto.randomUUID());
    const right = await E.auth._verify(pass, u ? u.pass : nobody); if (!u || !right) { tries.forEach(([x, k]) => x.wrong(k)); throw new Refuse(400, 'Wrong username or password.'); }
    if (!u.active) throw new Refuse(400, 'This user has been deactivated. Ask an administrator.');
    tries.slice(0, 1).forEach(([x, k]) => x.right(k)); const weak = +u.pass.split('$')[1] < ROUNDS, more = weak ? { pass: await E.auth._hash(pass) } : undefined;
    return as(null, null, async () => {
      const cur = E.data.get('users', u.id); if (!cur || !cur.active || cur.pass !== u.pass) throw new Refuse(400, 'Wrong username or password.');
      await E.auth._signIn(cur, more); const s = begin(req, res, cur); return { sync: sync(s, null) };
    });
  }
  let code = ''; const codes = new Brake(5);
  function sayCode() { code = cfg.setupCode || String(crypto.randomInt(1e8)).padStart(8, '0'); log(`\n  This server has no users yet. Open the app and create the first account with this setup code:\n\n      ${code}\n`); }
  async function setup(req, res) {
    const b = await read(req, 2 ** 14), at = ip(req); if (E.data.count('users')) throw new Refuse(400, 'This has already been set up. Sign in instead.');
    brake([codes, at]); if (!code || !sameText(String(b.code || '').replace(/\s/g, ''), code)) { codes.wrong(at); throw new Refuse(400, 'Check the highlighted fields.', { fields: { code: 'This is not the setup code shown where the server was started.' } }); }
    return as(null, null, async () => { await E.auth.setup({ name: text(b.name), username: text(b.username), pass: String(b.pass ?? '').slice(0, 500) }); code = ''; const s = begin(req, res, E.auth.user()); return { sync: sync(s, null) }; });
  }
  async function logout(req, res) {
    await read(req, 1000); const w = who(req); res.setHeader('Set-Cookie', cookie(req, '', 0)); if (w) { await as(w.user, w.s, () => E.audit.log('Signed out', 'User', w.user.name)); end(w.s.token); } return {};
  }

  /* ---------- requests ---------- */
  function read(req, limit) {
    return new Promise((res, rej) => {
      if (!/^application\/json\b/.test(req.headers['content-type'] || '')) return rej(new Refuse(415, 'Send JSON.'));
      const big = () => new Refuse(413, 'This is too large to send. Split the file into smaller ones.'); if (+req.headers['content-length'] > limit) { req.resume(); return rej(big()); }
      const parts = []; let n = 0; req.on('data', c => { n += c.length; if (n > limit) { parts.length = 0; rej(big()); req.destroy(); } else parts.push(c); });
      req.on('end', () => { try { const d = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); if (!d || typeof d !== 'object') throw 0; res(d); } catch { rej(new Refuse(400, 'The request could not be read.')); } }); req.on('error', rej); return undefined;
    });
  }
  async function send(req, res, status, body) {
    let b = Buffer.from(JSON.stringify(body)); const h = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
    if (b.length > 1400 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { b = await gzip(b, { level: 5 }); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
    h['Content-Length'] = b.length; res.writeHead(status, h); res.end(b);
  }
  /** Only the app's own pages may ask for anything. Cookies are SameSite=Strict as well, so this is a second lock. */
  function fromApp(req) {
    if (req.headers['x-erp'] !== '1') throw new Refuse(403, 'This request did not come from the app.');
    const o = req.headers.origin, host = (cfg.trustProxy && req.headers['x-forwarded-host']) || req.headers.host; let h = null; try { h = o && new URL(o).host; } catch { /* stays null */ }
    if (o && h !== host) throw new Refuse(403, 'This request did not come from the app.');
  }
  async function api(req, res, p) {
    if (req.method === 'GET' && p === 'health') return send(req, res, 200, { ok: true });
    if (req.method === 'GET' && p === 'events') return listen(req, res);
    if (req.method !== 'POST') throw new Refuse(405, 'This action is not known.');
    fromApp(req);
    if (p === 'login') return send(req, res, 200, await login(req, res)); if (p === 'setup') return send(req, res, 200, await setup(req, res)); if (p === 'logout') return send(req, res, 200, await logout(req, res));
    if (p === 'sync') { const b = await read(req, 2 ** 14), w = who(req); return send(req, res, 200, w ? { sync: sync(w.s, b.have), saved: (Array.isArray(b.lost) ? b.lost : []).slice(0, 20).filter(id => typeof id === 'string' && store.answer(id, w.user.id)) } : Object.assign({ out: true }, front())); }      // asked at every start, so not being signed in is no error
    if (p.startsWith('op/')) return send(req, res, 200, await operate(req, p.slice(3)));
    throw new Refuse(404, 'This action is not known. Reload the app.');
  }

  /* ---------- the app's files ---------- */
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
  const files = new Map(); let ver = { at: 0, key: '', hash: '' };
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).filter(f => !f.name.startsWith('.')).flatMap(f => (f.isDirectory() ? walk(path.join(dir, f.name)) : path.join(dir, f.name)));
  /** Changes when any file of the app changes. Devices use it to notice an update. */
  function version() {
    if (Date.now() - ver.at < 2000) return ver.hash; const list = walk(APP).sort(), key = list.map(f => { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}`; }).join('|');
    if (key !== ver.key) { const h = crypto.createHash('sha256'); for (const f of list) h.update(fs.readFileSync(f)); ver = { key, hash: h.digest('hex').slice(0, 12) }; } ver.at = Date.now(); return ver.hash;
  }
  async function file(name) {
    const st = fs.statSync(name), key = `${name}|${path.basename(name) === 'index.html' ? version() : ''}`, had = files.get(key); if (had && had.m === st.mtimeMs && had.s === st.size) return had;
    let b = fs.readFileSync(name); const type = TYPES[path.extname(name)] || 'application/octet-stream';
    if (name === path.join(APP, 'index.html')) { const v = version(); b = Buffer.from(b.toString('utf8').replace('<meta charset="utf-8">', `<meta charset="utf-8">\n<meta name="erp-server" content="${v}">`).replace(/((?:src|href)="(?:js|css)\/[^"?]+)"/g, `$1?v=${v}"`)); }
    const f = { m: st.mtimeMs, s: st.size, b, type, tag: `"${sha(b).slice(0, 20)}"`, z: /^(text|application\/(json|manifest))/.test(type) && b.length > 800 ? await gzip(b, { level: 9 }) : null }; files.set(key, f); return f;
  }
  async function page(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new Refuse(405, 'Not allowed.');
    let rel; try { rel = decodeURIComponent(url.pathname); } catch { throw new Refuse(400, 'Not found.'); }
    if (rel.includes('\0') || rel.includes('\\') || rel.split('/').some(x => x.startsWith('.'))) throw new Refuse(404, 'Not found.');
    const full = path.join(APP, rel === '/' ? 'index.html' : rel); if (!full.startsWith(APP + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) throw new Refuse(404, 'Not found.');
    const f = await file(full), zip = f.z && /\bgzip\b/.test(req.headers['accept-encoding'] || ''), fixed = url.searchParams.get('v') === version();
    const h = { 'Content-Type': f.type, ETag: f.tag, Vary: 'Accept-Encoding', 'Cache-Control': fixed ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (req.headers['if-none-match'] === f.tag) { res.writeHead(304, h); res.end(); return; }
    const b = zip ? f.z : f.b; if (zip) h['Content-Encoding'] = 'gzip'; h['Content-Length'] = b.length; res.writeHead(200, h); res.end(req.method === 'HEAD' ? undefined : b);
  }

  const SAFE = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY', 'Cross-Origin-Opener-Policy': 'same-origin', 'Permissions-Policy': 'camera=(self), microphone=(), geolocation=(), payment=()',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" };
  async function handle(req, res) {
    for (const [k, v] of Object.entries(SAFE)) res.setHeader(k, v); if (secure(req)) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    try {
      const url = new URL(req.url, 'http://x'); if (url.pathname.startsWith('/api/')) await api(req, res, url.pathname.slice(5)); else await page(req, res, url);
    } catch (e) {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof E.AppError) { await send(req, res, 400, { error: e.message, fields: e.fields || undefined }); return; }
      if (e instanceof Refuse) { await send(req, res, e.status, Object.assign({ error: e.message }, e.more)); return; }
      const no = crypto.randomBytes(3).toString('hex'); log(`Error ${no} at ${req.method} ${String(req.url).split('?')[0]}: ${e.stack || e}`); await send(req, res, 500, { error: `Something went wrong on the server, so this was not saved. Error ${no}.` });
    }
  }
  const server = cfg.cert && cfg.key ? https.createServer({ cert: fs.readFileSync(cfg.cert), key: fs.readFileSync(cfg.key) }, handle) : http.createServer(handle);
  server.requestTimeout = 5 * MIN; server.headersTimeout = 20000; server.keepAliveTimeout = 65000;

  return {
    server, backup, copies, daily, inTurn,
    async start() { await as(null, null, () => E.migrate()); version(); if (!E.data.count('users')) sayCode(); else await daily(); await new Promise((res, rej) => { server.once('error', rej); server.listen(cfg.port, cfg.host, res); }); return server.address(); },
    async stop() { clearInterval(pulse); clearInterval(clock); const closed = new Promise(r => server.close(r)); for (const s of live.values()) for (const r of s.open || []) r.end(); server.closeIdleConnections(); setTimeout(() => server.closeAllConnections(), 3000).unref(); await closed; await last; store.close(); },
  };
}
module.exports = { createApp };
