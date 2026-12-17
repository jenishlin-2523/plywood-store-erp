/* Starts the shared server.
 *
 *   npm start                                 start it
 *   node server/index.js --import FILE.json   first fill an empty database from a backup downloaded in the app
 *   node server/index.js --restore FILE.db    put back a backup the server made, after saving the present records
 *   node server/index.js --check              read the database, check it, and stop
 *
 * Settings come from environment variables, or from a file named .env next to package.json. See .env.example. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const ROOT = path.resolve(__dirname, '..');
const [major, minor] = process.versions.node.split('.').map(Number); if (major < 22 || (major === 22 && minor < 13)) { console.error(`Node.js 22.13 or newer is needed. This is ${process.version}.`); process.exit(1); }
if (fs.existsSync(path.join(ROOT, '.env'))) process.loadEnvFile(path.join(ROOT, '.env'));
process.env.TZ = process.env.TZ || 'Asia/Kolkata';         // the day a bill belongs to is decided here, not by each device

const env = (k, d) => { const v = process.env[k]; return v === undefined || v === '' ? d : v; };
const number = (k, d, min, max) => { const n = +env(k, d); if (!Number.isFinite(n) || n < min || n > max) { console.error(`${k} must be a number from ${min} to ${max}.`); process.exit(1); } return n; };
const data = path.resolve(ROOT, env('ERP_DATA', 'data'));
const cfg = {
  port: number('PORT', 8080, 0, 65535), host: env('HOST', '0.0.0.0'), backupDir: path.resolve(ROOT, env('ERP_BACKUP_DIR', path.join(data, 'backups'))), backupKeep: number('ERP_BACKUP_KEEP', 30, 1, 1000), setupCode: env('ERP_SETUP_CODE', ''),
  trustProxy: env('ERP_TRUST_PROXY', '0') === '1', sessionHours: number('ERP_SESSION_HOURS', 72, 1, 2160), cert: env('ERP_TLS_CERT', ''), key: env('ERP_TLS_KEY', ''), maxBody: number('ERP_MAX_UPLOAD_MB', 64, 1, 512) * 2 ** 20,
};
if (!!cfg.cert !== !!cfg.key) { console.error('Set both ERP_TLS_CERT and ERP_TLS_KEY, or neither.'); process.exit(1); }
if (cfg.setupCode && cfg.setupCode.length < 8) { console.error('ERP_SETUP_CODE must have at least 8 characters.'); process.exit(1); }

const arg = name => { const i = process.argv.indexOf(name); if (i < 0) return null; const v = process.argv[i + 1]; if (!v) { console.error(`${name} needs a file.`); process.exit(1); } return path.resolve(v); };

async function main() {
  const { load } = require('./load.js'), { createApp } = require('./app.js'), { Store } = require('./store.js');
  const loaded = load(path.join(data, 'erp.db')), { E, store } = loaded, app = createApp(loaded, cfg);

  if (process.argv.includes('--check')) { const bad = check(E); console.log(bad.length ? bad.join('\n') : `All good: ${store.count('products')} products, ${store.count('invoices')} bills, ${store.count('moves')} stock movements.`); store.close(); process.exit(bad.length ? 1 : 0); }
  const json = arg('--import'), db = arg('--restore');
  if (json) {
    if (store.count('users')) throw new Error('This database already has records. Use Settings > Backup and data in the app to replace them.');
    const d = E.backup.inspect(fs.readFileSync(json, 'utf8')); await store.restore(d.data); await E.migrate(); console.log(`Imported ${store.count('products')} products, ${store.count('invoices')} bills and ${store.count('users')} users. Sign in with a username from the backup.`);
  }
  if (db) { const d = Store.read(db, store.STORES); E.backup.inspect(JSON.stringify({ type: 'inventory-erp-backup', version: E.SCHEMA_VERSION, data: d })); console.log(`Present records saved as ${app.backup('before')}`); for (const s of store.sessions()) store.endSession(s.token); await store.restore(d); await E.migrate(); console.log(`Restored ${path.basename(db)}.`); }

  const at = await app.start(), scheme = cfg.cert ? 'https' : 'http', lan = cfg.host === '0.0.0.0' ? Object.values(os.networkInterfaces()).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => `${scheme}://${n.address}:${at.port}`) : [];
  console.log(`Inventory ERP is running.\n  On this computer:  ${scheme}://localhost:${at.port}${lan.length ? `\n  On this network:   ${lan.join('\n                     ')}` : ''}\n  Database:          ${path.join(data, 'erp.db')}\n  Backups:           ${cfg.backupDir}`);
  if (!cfg.cert && !cfg.trustProxy && lan.length) console.log('  Other devices need https for the camera and for installing the app. See README.md.');

  let going = false; const stop = async () => { if (going) return; going = true; try { await app.stop(); } catch (e) { console.error(e); process.exit(1); } process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('message', m => { if (m === 'stop') stop(); });
}

/** Compares what is on record with the history that led to it. */
function check(E) {
  const bad = [], sum = (store, id) => E.util.fine(E.util.sum(E.data.list(store).filter(m => m.itemId === id), m => m.qty)), off = (a, b) => Math.abs(a - b) > 1e-6;      // converted quantities have 8 decimals
  for (const p of E.data.list('products')) { const s = sum('moves', p.id); if (off(s, p.quantity)) bad.push(`Stock of ${p.name || p.code || p.id} is ${p.quantity}, but its movements add up to ${s}.`); }
  for (const m of E.data.list('materials')) { const s = sum('materialMoves', m.id); if (off(s, m.quantity)) bad.push(`Stock of raw material ${m.name} is ${m.quantity}, but its movements add up to ${s}.`); }
  for (const p of E.data.list('pieces')) { const s = sum('pieceMoves', p.id); if (s !== p.qty) bad.push(`Count of glass piece ${p.no} is ${p.qty}, but its movements add up to ${s}.`); }
  return bad;
}
main().catch(e => { console.error(e.message || e); process.exit(1); });
