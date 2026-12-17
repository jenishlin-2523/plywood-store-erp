/* Sign-in, users, roles and permission checks.
 * Opened from the shared server, every rule here runs again on the server before anything is saved, so it is a real boundary.
 * Opened as a file on one computer, the records live in this browser and these checks only guide staff: they cannot stop
 * someone with developer tools. */
'use strict';
(function (E) {
  const U = E.util;
  let me = null;
  const SESSION = () => 'erp-session:' + E.data.name();
  let ROUNDS = 100000, MIN = 6;                              // the shared server raises both (server/app.js)

  /* ---------- password hashing: PBKDF2-HMAC-SHA256, with a plain JS version for pages not on https ---------- */
  const hex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  const unhex = s => new Uint8Array(s.match(/../g).map(x => parseInt(x, 16)));
  const K = (() => { const k = [], isP = n => { for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; }; for (let n = 2; k.length < 64; n++) if (isP(n)) k.push((Math.cbrt(n) % 1) * 2 ** 32 | 0); return new Int32Array(k); })();
  const H0 = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Int32Array(64);
  function compress(h, w16) {
    for (let i = 0; i < 16; i++) W[i] = w16[i];
    for (let i = 16; i < 64; i++) { const x = W[i - 15], y = W[i - 2]; W[i] = (W[i - 16] + W[i - 7] + ((x >>> 7 | x << 25) ^ (x >>> 18 | x << 14) ^ x >>> 3) + ((y >>> 17 | y << 15) ^ (y >>> 19 | y << 13) ^ y >>> 10)) | 0; }
    let [a, b, c, d, e, f, g, q] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (q + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + W[i]) | 0;
      const t2 = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0;
      q = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    return new Int32Array([h[0] + a, h[1] + b, h[2] + c, h[3] + d, h[4] + e, h[5] + f, h[6] + g, h[7] + q]);
  }
  function pad(bytes, prefixLen) {           // message -> 16-word blocks, counting bytes already hashed
    const len = bytes.length, n = Math.ceil((len + 9) / 64) * 64, b = new Uint8Array(n); b.set(bytes); b[len] = 0x80;
    const dv = new DataView(b.buffer); dv.setUint32(n - 4, (prefixLen + len) * 8);
    const out = []; for (let i = 0; i < n; i += 64) { const w = new Int32Array(16); for (let j = 0; j < 16; j++) w[j] = dv.getInt32(i + j * 4); out.push(w); }
    return out;
  }
  const toBytes = h => { const b = new Uint8Array(32), dv = new DataView(b.buffer); h.forEach((x, i) => dv.setInt32(i * 4, x)); return b; };
  function pbkdf2Js(pass, salt, iter) {
    let key = new TextEncoder().encode(pass);
    if (key.length > 64) key = toBytes(pad(key, 0).reduce(compress, H0));
    const block = x => { const b = new Uint8Array(64).fill(x); key.forEach((k, i) => { b[i] ^= k; }); const dv = new DataView(b.buffer), w = new Int32Array(16); for (let j = 0; j < 16; j++) w[j] = dv.getInt32(j * 4); return w; };
    const inner = compress(H0, block(0x36)), outer = compress(H0, block(0x5c));
    const tail = h => { const w = new Int32Array(16); w.set(h); w[8] = 0x80000000 | 0; w[15] = (64 + 32) * 8; return w; };
    const mac = msg => compress(outer, tail(pad(msg, 64).reduce(compress, inner)));
    const s1 = new Uint8Array(salt.length + 4); s1.set(salt); s1[salt.length + 3] = 1;
    let u = mac(s1); const out = new Int32Array(u);
    for (let i = 1; i < iter; i++) { u = compress(outer, tail(compress(inner, tail(u)))); for (let j = 0; j < 8; j++) out[j] ^= u[j]; }
    return toBytes(out);
  }
  async function derive(pass, salt, iter) {
    if (window.crypto && crypto.subtle) {
      const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
      return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, k, 256)));
    }
    return hex(pbkdf2Js(pass, salt, iter));
  }
  async function hash(pass) { const salt = crypto.getRandomValues(new Uint8Array(16)); return `pbkdf2$${ROUNDS}$${hex(salt)}$${await derive(pass, salt, ROUNDS)}`; }
  async function verify(pass, stored) { const [, iter, salt, h] = String(stored).split('$'); return !!h && await derive(pass, unhex(salt), +iter) === h; }

  /* ---------- session ---------- */
  const role = u => E.data.get('roles', u.roleId);
  const isSuper = u => !!u && u.roleId === 'super-admin';
  const can = p => !!me && (isSuper(me) || ((role(me) || {}).perms || []).includes(p));
  function need(p) { if (!can(p)) throw new E.AppError(me ? `Your role does not allow this: ${E.permissions.label(p).toLowerCase()}.` : 'Sign in to continue.'); }

  function start(user) { me = user; sessionStorage.setItem(SESSION(), user.id); }
  async function login(username, pass) {
    const u = E.data.list('users').find(x => x.username === U.key(username));
    if (!u || !await verify(pass, u.pass)) throw new E.AppError('Wrong username or password.');
    if (!u.active) throw new E.AppError('This user has been deactivated. Ask an administrator.');
    await signIn(u);
  }
  /** Starts the session of a user whose password was checked. `more` changes other fields, such as a stronger hash. */
  async function signIn(u, more) {
    start(Object.assign({}, u, more, { lastLogin: U.now() }));
    await E.run(['users'], async t => { await t.put('users', me); await E.audit.write(t, 'Signed in', 'User', me.name); });
  }
  async function logout() { if (me) await E.audit.log('Signed out', 'User', me.name); me = null; sessionStorage.removeItem(SESSION()); }
  /** Picks up the signed-in user after a reload, and drops the session if the user was deactivated or removed. */
  function resume() { const u = E.data.get('users', sessionStorage.getItem(SESSION())); me = u && u.active ? u : null; return me; }

  /* ---------- first run ---------- */
  async function setup({ name, username, pass }) {
    if (E.data.count('users')) throw new E.AppError('This has already been set up. Sign in instead.');
    const f = validateUser({ name, username, pass, roleId: 'super-admin' }, null);
    if (Object.keys(f).length) throw new E.AppError('Check the highlighted fields.', f);
    const user = { id: U.uid(), name: U.clean(name) || U.key(username), username: U.key(username), roleId: 'super-admin', active: true, pass: await hash(pass), createdAt: U.now(), createdBy: 'Setup' };
    await E.run(['users', 'roles', 'units'], async t => {
      for (const r of E.permissions.DEFAULT_ROLES) await t.put('roles', { id: r.id, name: r.name, locked: !!r.locked, perms: [...r.perms] });
      for (const u of E.masters.STARTER_UNITS) await t.put('units', Object.assign({ id: U.uid(), active: true }, u));
      await t.put('meta', { id: 'schema', v: E.SCHEMA_VERSION });
      await t.put('users', user);
      await E.audit.write(t, 'Device set up', 'System', `${user.name} is the first Super Admin`);
    });
    start(user);
  }

  /* ---------- users ---------- */
  function validateUser(d, old) {
    const f = {}, username = U.key(d.username);
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) f.username = 'Use 3 to 30 letters, digits, dots or dashes.';
    else if (E.data.list('users').some(u => u.username === username && (!old || u.id !== old.id))) f.username = 'That username is already taken.';
    if ((!old || d.pass) && String(d.pass || '').length < MIN) f.pass = `Use at least ${MIN} characters.`;
    if (!d.roleId) f.roleId = 'Choose a role.';
    return f;
  }
  async function saveUser(id, d) {
    need('users.manage');
    const old = id ? E.data.get('users', id) : null, f = validateUser(d, old);
    if (Object.keys(f).length) throw new E.AppError('Check the highlighted fields.', f);
    if (!isSuper(me)) {
      if (d.roleId === 'super-admin' || isSuper(old)) throw new E.AppError('Only a Super Admin can add or change a Super Admin.');
      const extra = (E.data.get('roles', d.roleId).perms || []).filter(p => !can(p));
      if (extra.length) throw new E.AppError('You can only give roles whose permissions you have yourself.');
    }
    if (isSuper(old) && (d.roleId !== 'super-admin' || !d.active) && !E.data.list('users').some(u => u.id !== id && isSuper(u) && u.active)) throw new E.AppError('Keep at least one active Super Admin.');
    if (old && old.id === me.id && !d.active) throw new E.AppError('You cannot deactivate your own account.');
    const u = Object.assign({}, old || { id: U.uid(), createdAt: U.now(), createdBy: me.name }, { name: U.clean(d.name) || U.key(d.username), username: U.key(d.username), roleId: d.roleId, active: !!d.active });
    if (d.pass) u.pass = await hash(d.pass);
    await E.run(['users'], async t => {
      await t.put('users', u);
      await E.audit.write(t, old ? 'User changed' : 'User added', 'User', `${u.name} (${u.username}), ${role(u).name}${d.pass && old ? ', password reset' : ''}`, { changes: old ? E.audit.diff(old, u, ['name', 'username', 'roleId', 'active']) : [] });
    });
    if (u.id === me.id) me = u;
    return u;
  }
  async function changeOwnPassword(current, next) {
    if (!await verify(current, me.pass)) throw new E.AppError('Check the highlighted fields.', { current: 'This is not your current password.' });
    if (String(next || '').length < MIN) throw new E.AppError('Check the highlighted fields.', { next: `Use at least ${MIN} characters.` });
    const u = Object.assign({}, me, { pass: await hash(next) });
    await E.run(['users'], async t => { await t.put('users', u); await E.audit.write(t, 'Password changed', 'User', u.name); });
    me = u;
  }

  /* ---------- roles ---------- */
  async function saveRole(id, { name, perms }) {
    need('roles.manage');
    const old = id ? E.data.get('roles', id) : null; name = U.clean(name);
    if (old && old.locked) throw new E.AppError('The Super Admin role always has every permission.');
    if (!name) throw new E.AppError('Check the highlighted fields.', { name: 'Enter a role name.' });
    if (E.data.list('roles').some(r => U.key(r.name) === U.key(name) && r.id !== id)) throw new E.AppError('Check the highlighted fields.', { name: 'A role with this name already exists.' });
    const had = new Set(old ? old.perms : []);
    if (perms.some(p => !can(p) && !had.has(p))) throw new E.AppError('You can only give permissions that you have yourself.');
    if (old && me.roleId === id && had.has('roles.manage') && !perms.includes('roles.manage')) throw new E.AppError('This would lock you out of role management. Ask a Super Admin to change your role.');
    const r = { id: id || U.uid(), name, locked: false, perms: E.permissions.ALL.filter(p => perms.includes(p)) };
    await E.run(['roles'], async t => {
      await t.put('roles', r);
      const added = r.perms.filter(p => !had.has(p)), removed = [...had].filter(p => !r.perms.includes(p));
      await E.audit.write(t, old ? 'Role changed' : 'Role added', 'Role', r.name, { changes: [...added.map(p => ({ field: E.permissions.label(p), from: 'No', to: 'Yes' })), ...removed.map(p => ({ field: E.permissions.label(p), from: 'Yes', to: 'No' }))] });
    });
    return r;
  }
  async function removeRole(id) {
    need('roles.manage');
    const r = E.data.get('roles', id);
    if (r.locked) throw new E.AppError('The Super Admin role cannot be deleted.');
    if (E.data.list('users').some(u => u.roleId === id)) throw new E.AppError('Some users still have this role. Give them another role first.');
    await E.run(['roles'], async t => { await t.remove('roles', id); await E.audit.write(t, 'Role deleted', 'Role', r.name); });
  }

  E.auth = { user: () => me, can, need, login, logout, resume, setup, saveUser, changeOwnPassword, saveRole, removeRole, isSuper: () => isSuper(me),
    roleName: u => (role(u) || { name: 'No role' }).name, minPass: () => MIN, _rules: (rounds, min) => { ROUNDS = rounds || ROUNDS; MIN = min || MIN; }, _signIn: signIn, _start: start, _end: () => { me = null; sessionStorage.removeItem(SESSION()); }, _hash: hash, _verify: verify, _derive: derive, _pbkdf2Js: (p, s, i) => hex(pbkdf2Js(p, s, i)) };
})(window.ERP);
