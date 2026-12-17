/* Loads the app's own business rules (app/js/core and app/js/domain) into this process. They are the same files the browser
 * uses, so a rule can never differ between the two. Nothing with a screen is loaded. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { Store } = require('./store.js');

const APP = path.resolve(__dirname, '..', 'app');
const FILES = ['core/util', 'core/fmt', 'data/schema', 'domain/permissions', 'domain/settings', 'domain/audit', 'domain/auth', 'domain/masters', 'domain/units', 'domain/stock', 'domain/barcodes', 'domain/products', 'domain/importer', 'domain/tax', 'domain/parties', 'domain/glass',
  'domain/sales', 'domain/purchases', 'domain/production', 'domain/rough', 'domain/archive', 'domain/reports', 'domain/backup', 'domain/migrate', 'domain/ops'];

function load(file) {
  globalThis.window = globalThis; const none = { getItem: () => null, setItem() {}, removeItem() {} };
  Object.defineProperty(globalThis, 'sessionStorage', { value: none, configurable: true });
  let store = null;
  for (const f of FILES) {
    const at = path.join(APP, 'js', `${f}.js`); vm.runInThisContext(fs.readFileSync(at, 'utf8'), { filename: at });
    if (f === 'data/schema') {                             // in the browser data/db.js comes here
      const E = globalThis.ERP; store = new Store(file, E.SCHEMA, E.AppError);
      E.data = { STORES: store.STORES, name: () => store.name(), list: s => store.list(s), get: (s, id) => store.get(s, id), count: s => store.count(s), tx: (s, w) => store.tx(s, w), dump: () => store.dump(), restore: d => store.restore(d) };
    }
  }
  store.onChange(() => globalThis.ERP.emit('data:change'));
  return { E: globalThis.ERP, store, APP };
}
module.exports = { load, APP };
