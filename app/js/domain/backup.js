/* Backup, restore and erase. */
'use strict';
(function (E) {
  const U = E.util, MARK = 'inventory-erp-backup';
  async function create() {
    E.auth.need('data.backup');
    await E.audit.log('Backup downloaded', 'System', 'All records');
    return { name: `erp-backup-${U.isoDate()}.json`, text: JSON.stringify({ type: MARK, version: E.SCHEMA_VERSION, at: U.now(), company: E.settings.displayName(), data: await E.data.dump() }) };
  }
  /** Reads a backup file and describes it. Nothing is changed until restore() is called. */
  function inspect(text) {
    let d; try { d = JSON.parse(text); } catch { throw new E.AppError('This file is not a backup from this app.'); }
    if (d && Array.isArray(d.bills) && Array.isArray(d.products)) throw new E.AppError('This is a backup from the earlier version. Open Product Master > Import to bring its products across.');
    if (!d || d.type !== MARK || !d.data || !Array.isArray(d.data.users) || !Array.isArray(d.data.products)) throw new E.AppError('This file is not a backup from this app.');
    if (!d.data.users.some(u => u.active && u.roleId === 'super-admin')) throw new E.AppError('This backup has no active Super Admin, so it cannot be restored.');
    if (d.version > E.SCHEMA_VERSION) throw new E.AppError('This backup was made by a newer version of the app. Update this app first.');
    for (const s of E.data.STORES) if (d.data[s] && (!Array.isArray(d.data[s]) || d.data[s].some(r => !r || typeof r !== 'object' || !r.id))) throw new E.AppError('This backup is damaged and cannot be restored.');
    return d;
  }
  async function restore(d) {
    E.auth.need('data.erase'); const who = E.auth.user().username;
    await E.data.restore(d.data); await E.migrate();      // a backup from an earlier version gets what it is missing
    const u = E.data.list('users').find(x => x.username === who && x.active);
    if (u) { E.auth._start(u); await E.audit.log('Backup restored', 'System', `Backup of ${E.fmt.dateTime(d.at)}`); }
    return !!u;                                            // false: the signed-in user is not in the backup
  }
  async function erase() { E.auth.need('data.erase'); await E.data.restore({}); }
  /* Kept: company profile, settings, users, roles, units and the audit log. */
  const RECORDS = ['products', 'stockLevels', 'moves', 'categories', 'brands', 'suppliers', 'customers', 'purchaseOrders', 'grns', 'purchaseReturns', 'invoices', 'salesReturns', 'payments', 'drafts', 'materials', 'materialMoves', 'boms', 'batches', 'barcodes', 'cuts', 'pieces', 'pieceMoves', 'roughBills'];
  /** Deletes every product, party and document, all or nothing. Document numbers start again from 1. */
  async function clearRecords() {
    E.auth.need('data.erase'); const d = await E.data.dump(), n = d.products.filter(p => !p.deletedAt).length;
    for (const s of RECORDS) d[s] = [];
    d.meta = d.meta.filter(m => m.id !== 'counters');
    await E.data.restore(d); await E.audit.log('All records deleted', 'System', `${n} products, with all stock, parties and documents`);
  }
  E.backup = { create, inspect, restore, erase, clearRecords };
})(window.ERP);
