/* The shared database: one SQLite file.
 *
 * It offers the same calls as the browser's data layer (app/js/data/db.js), so the business rules in app/js/domain run here
 * unchanged. Every record is one row, written inside a real transaction. A row also carries the number of the save that last
 * touched it, which is how a device asks for "everything since".
 *
 * All records are also held in memory for reading. Only one server may use a database file at a time, and the file is locked
 * so that a second one refuses to start. */
'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');

const q = name => `"${name.replace(/"/g, '""')}"`;
const copy = x => (x === undefined ? undefined : structuredClone(x));

class Store {
  /** schema: { store: [[index, { unique }]] }, from app/js/data/schema.js */
  constructor(file, schema, AppError) {
    this.file = file; this.schema = schema; this.AppError = AppError; this.STORES = Object.keys(schema);
    this.busy = false; this.op = null; this.listeners = []; this.ready = {};
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    try {
      this.db.exec('PRAGMA busy_timeout = 1500; PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;');
      this.db.exec('BEGIN EXCLUSIVE; COMMIT;');
    } catch (e) { this.db.close(); if (/locked|busy/i.test(e.message)) throw new Error(`Another server is already using ${file}. Stop it first.`); throw e; }
    const bad = this.db.prepare('PRAGMA quick_check(1)').get(); if (Object.values(bad)[0] !== 'ok') throw new Error(`The database file ${file} is damaged (${Object.values(bad)[0]}). Restore a backup: see README.md.`);
    this.build(); this.load();
  }

  build() {
    const d = this.db; d.exec('BEGIN IMMEDIATE');
    d.exec(`CREATE TABLE IF NOT EXISTS _state (k TEXT PRIMARY KEY, v TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS _deleted (store TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (store, id)) STRICT;
      CREATE INDEX IF NOT EXISTS _deleted_seq ON _deleted (seq);
      CREATE TABLE IF NOT EXISTS _sessions (token TEXT PRIMARY KEY, userId TEXT NOT NULL, createdAt INTEGER NOT NULL, seenAt INTEGER NOT NULL, agent TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS _ops (id TEXT PRIMARY KEY, userId TEXT NOT NULL, name TEXT NOT NULL, at INTEGER NOT NULL, result TEXT) STRICT;`);
    for (const [s, list] of Object.entries(this.schema)) {
      d.exec(`CREATE TABLE IF NOT EXISTS ${q(s)} (id TEXT PRIMARY KEY, data TEXT NOT NULL CHECK (json_valid(data)), seq INTEGER NOT NULL) STRICT; CREATE INDEX IF NOT EXISTS ${q(`${s}_seq`)} ON ${q(s)} (seq);`);
      for (const [key, opt] of list) {                     // the rule may have changed since the file was made, so the index is named after it
        const name = `${s}_${key}_${opt.unique ? 'unique' : 'plain'}`, other = `${s}_${key}_${opt.unique ? 'plain' : 'unique'}`;
        d.exec(`DROP INDEX IF EXISTS ${q(other)}; CREATE ${opt.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${q(name)} ON ${q(s)} (json_extract(data, '$.${key}'));`);
      }
    }
    d.exec('COMMIT');
  }
  /** A prepared statement, made once. */
  sql(text) { return (this.ready[text] = this.ready[text] || this.db.prepare(text)); }
  state(k) { const r = this.sql('SELECT v FROM _state WHERE k = ?').get(k); return r && r.v; }
  setState(k, v) { this.sql('INSERT INTO _state (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v').run(k, String(v)); }

  load() {
    this.cache = {}; this.index = {};
    for (const [s, list] of Object.entries(this.schema)) {
      this.cache[s] = new Map(this.sql(`SELECT id, data FROM ${q(s)} ORDER BY rowid`).all().map(r => [r.id, JSON.parse(r.data)]));
      this.index[s] = {}; for (const [key] of list) { const m = this.index[s][key] = new Map(); for (const r of this.cache[s].values()) this.enter(m, r[key], r.id); }
    }
    this.seq = +(this.state('seq') || 0); this.epoch = this.state('epoch'); if (!this.epoch) { this.epoch = crypto.randomUUID(); this.setState('epoch', this.epoch); }
  }
  enter(m, key, id) { if (key === undefined || key === null) return; if (!m.has(key)) m.set(key, new Set()); m.get(key).add(id); }
  leave(m, key, id) { const l = m.get(key); if (l) { l.delete(id); if (!l.size) m.delete(key); } }

  /* ---------- the same calls as in the browser ---------- */
  name() { return 'server'; }
  list(s) { return [...this.cache[s].values()]; }
  get(s, id) { return this.cache[s].get(id); }
  count(s) { return this.cache[s].size; }

  /** Runs `work` in one transaction. If it throws, or a rule of the database is broken, nothing is saved. */
  async tx(stores, work) {
    if (this.busy) throw new Error('A save was started inside another save.');
    this.busy = true; const over = new Map(stores.map(s => [s, new Map()])), of = s => { const m = over.get(s); if (!m) throw new Error(`Store ${s} is not part of this save.`); return m; };
    const api = {
      get: async (s, id) => { const m = of(s); return copy(m.has(id) ? m.get(id) || undefined : this.cache[s].get(id)); },
      all: async s => { const m = of(s); return [...[...this.cache[s].values()].filter(r => !m.has(r.id)), ...[...m.values()].filter(Boolean)].map(copy); },
      find: async (s, key, value) => {
        const m = of(s), ix = this.index[s][key]; if (!ix) throw new Error(`Store ${s} has no index ${key}.`);
        for (const r of m.values()) if (r && r[key] === value) return copy(r);
        for (const id of ix.get(value) || []) if (!m.has(id)) return copy(this.cache[s].get(id));
        return undefined;
      },
      put: async (s, rec) => { const m = of(s); if (!rec || typeof rec.id !== 'string' || !rec.id) throw new Error(`A record for ${s} has no id.`); m.delete(rec.id); m.set(rec.id, copy(rec)); return rec; },
      remove: async (s, id) => { const m = of(s); m.delete(id); m.set(id, null); },
    };
    try { const result = await work(api); this.commit(over); return result; } finally { this.busy = false; }
  }
  commit(over) {
    const changes = []; for (const [s, m] of over) for (const [id, rec] of m) if (rec || this.cache[s].has(id)) changes.push([s, id, rec]);
    if (!changes.length) return;
    const seq = this.seq + 1, d = this.db;
    d.exec('BEGIN IMMEDIATE');
    try {
      for (const [s, id, rec] of changes) if (!rec) { this.sql(`DELETE FROM ${q(s)} WHERE id = ?`).run(id); this.sql('INSERT INTO _deleted (store, id, seq) VALUES (?, ?, ?) ON CONFLICT (store, id) DO UPDATE SET seq = excluded.seq').run(s, id, seq); }
      for (const [s, id, rec] of changes) if (rec) { this.sql(`INSERT INTO ${q(s)} (id, data, seq) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET data = excluded.data, seq = excluded.seq`).run(id, JSON.stringify(rec), seq); this.sql('DELETE FROM _deleted WHERE store = ? AND id = ?').run(s, id); }
      if (this.op && !this.op.noted) this.sql('INSERT INTO _ops (id, userId, name, at, result) VALUES (?, ?, ?, ?, NULL)').run(this.op.id, this.op.userId, this.op.name, Date.now());
      this.setState('seq', seq); d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw this.explain(e); }
    if (this.op) this.op.noted = true; this.seq = seq;
    for (const [s, id, rec] of changes) {
      const was = this.cache[s].get(id);
      for (const key of Object.keys(this.index[s])) { if (was) this.leave(this.index[s][key], was[key], id); if (rec) this.enter(this.index[s][key], rec[key], id); }
      if (rec) this.cache[s].set(id, rec); else this.cache[s].delete(id);
    }
    this.changed();
  }
  explain(e) {
    if (/UNIQUE constraint/i.test(e.message)) return new this.AppError('That code or number was just used by another record, so nothing was saved. Change it and try again.');
    if (/disk is full/i.test(e.message)) return new this.AppError('The server has run out of storage space, so nothing was saved.');
    return e;
  }
  onChange(fn) { this.listeners.push(fn); }
  changed() { for (const fn of this.listeners) fn(this.seq); }

  async dump() { const out = {}; for (const s of this.STORES) out[s] = this.list(s); return out; }
  /** Replaces every record with the given data, in one transaction. Devices notice the new epoch and load everything again. */
  async restore(data) {
    if (this.busy) throw new Error('A save is still running.');
    const d = this.db, seq = this.seq + 1; d.exec('BEGIN IMMEDIATE');
    try {
      for (const s of this.STORES) {
        d.exec(`DELETE FROM ${q(s)}`); const put = this.sql(`INSERT INTO ${q(s)} (id, data, seq) VALUES (?, ?, ?)`);
        for (const r of data[s] || []) put.run(String(r.id), JSON.stringify(r), seq);
      }
      d.exec('DELETE FROM _deleted'); if (this.op && !this.op.noted) this.sql('INSERT INTO _ops (id, userId, name, at, result) VALUES (?, ?, ?, ?, NULL)').run(this.op.id, this.op.userId, this.op.name, Date.now());
      this.setState('seq', seq); this.setState('epoch', crypto.randomUUID()); d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw /constraint/i.test(e.message) ? new this.AppError('This backup holds two records with the same number or name, so it was not restored.') : e; }
    if (this.op) this.op.noted = true; this.load(); this.changed();
  }

  /** What changed after save number `since`: { put: { store: [rows] }, del: { store: [ids] } }. */
  since(since) {
    const put = {}, del = {};
    for (const s of this.STORES) { const l = this.sql(`SELECT id FROM ${q(s)} WHERE seq > ?`).all(since); if (l.length) put[s] = l.map(r => this.cache[s].get(r.id)); }
    for (const r of this.sql('SELECT store, id FROM _deleted WHERE seq > ?').all(since)) if (this.cache[r.store]) (del[r.store] = del[r.store] || []).push(r.id);
    return { put, del };
  }

  /* ---------- answers already given, so a repeated request is not saved twice ---------- */
  answer(id, userId) { const r = this.sql('SELECT userId, result FROM _ops WHERE id = ?').get(id); return r && r.userId === userId ? { result: r.result === null ? null : JSON.parse(r.result), known: r.result !== null } : null; }
  keepAnswer(id, text) { this.sql('UPDATE _ops SET result = ? WHERE id = ?').run(text, id); }
  forgetAnswers(before) { this.sql('DELETE FROM _ops WHERE at < ?').run(before); }

  /* ---------- sessions: only a hash of each token is stored ---------- */
  session(token) { const r = this.sql('SELECT * FROM _sessions WHERE token = ?').get(token); return r ? Object.assign({}, r) : null; }
  sessions() { return this.sql('SELECT * FROM _sessions').all().map(r => Object.assign({}, r)); }
  addSession(s) { this.sql('INSERT INTO _sessions (token, userId, createdAt, seenAt, agent) VALUES (?, ?, ?, ?, ?)').run(s.token, s.userId, s.createdAt, s.seenAt, s.agent); }
  seen(token, at) { this.sql('UPDATE _sessions SET seenAt = ? WHERE token = ?').run(at, token); }
  moveSession(token, userId) { this.sql('UPDATE _sessions SET userId = ? WHERE token = ?').run(userId, token); }
  endSession(token) { this.sql('DELETE FROM _sessions WHERE token = ?').run(token); }
  endOld(before) { this.sql('DELETE FROM _sessions WHERE seenAt < ?').run(before); }

  /* ---------- files ---------- */
  /** Writes a complete copy of the database while it stays in use. Sessions are left out of the copy. */
  backupTo(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true }); const part = `${file}.part`; fs.rmSync(part, { force: true });
    this.db.prepare('VACUUM INTO ?').run(part);
    const b = new DatabaseSync(part); try { b.exec('PRAGMA journal_mode = DELETE; DELETE FROM _sessions; DELETE FROM _ops;'); } finally { b.close(); }
    fs.renameSync(part, file); try { fs.chmodSync(file, 0o600); } catch { /* Windows keeps its own permissions */ }
  }
  /** Reads every record from a copy made by backupTo(). The copy is not changed. */
  static read(file, STORES) {
    const b = new DatabaseSync(file, { readOnly: true });
    try { const have = new Set(b.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(r => r.name)), out = {}; if (!have.has('_state') || !have.has('users')) throw new Error('not a backup'); for (const s of STORES) out[s] = have.has(s) ? b.prepare(`SELECT data FROM ${q(s)} ORDER BY rowid`).all().map(r => JSON.parse(r.data)) : []; return out; } finally { b.close(); }
  }
  close() { try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch { /* closing anyway */ } this.db.close(); }
}
module.exports = { Store };
