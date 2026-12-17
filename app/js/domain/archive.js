/* Archive. Finished documents older than the agreed number of months are set aside, so daily lists stay short.
 * Nothing is deleted: an archived document keeps its number and contents, still counts in reports, and can be brought back.
 * Documents that are still open, such as an unpaid bill, are never archived. Stock movements and the audit log always stay. */
'use strict';
(function (E) {
  const U = E.util;
  /* done(record) says that nothing is left to do on it. */
  const KINDS = {
    invoices: { label: 'Invoices', done: i => ['paid', 'returned', 'cancelled'].includes(E.sales.statusOf(i)) && E.sales.balance(i) === 0, total: i => i.totals.total, who: i => i.customer.name, href: i => `#/sales/${i.id}` },
    salesReturns: { label: 'Sales returns', done: () => true, total: i => i.totals.total, who: i => i.customer.name, href: i => `#/sales/returns/${i.id}` },
    purchaseOrders: { label: 'Purchase orders', done: o => ['received', 'closed', 'cancelled'].includes(o.status), total: i => i.totals.total, who: i => i.supplier.name, href: i => `#/purchases/orders/${i.id}` },
    grns: { label: 'Goods receipts', done: g => E.purchases.balance(g) === 0, total: i => i.totals.total, who: i => i.supplier.name, href: i => `#/purchases/receipts/${i.id}` },
    purchaseReturns: { label: 'Purchase returns', done: () => true, total: i => i.totals.total, who: i => i.supplier.name, href: i => `#/purchases/returns/${i.id}` },
    payments: { label: 'Payments', done: p => { const d = E.data.get({ invoice: 'invoices', salesReturn: 'salesReturns', grn: 'grns' }[p.refType] || 'invoices', p.refId); return !d || !!d.archivedAt || (d.date < cutoff() && KINDS[{ invoice: 'invoices', salesReturn: 'salesReturns', grn: 'grns' }[p.refType] || 'invoices'].done(d)); }, total: p => p.amount, who: p => p.partyName, href: () => '' },
    batches: { label: 'Production batches', done: b => ['done', 'cancelled'].includes(b.status), total: () => null, who: b => b.productName, href: b => `#/production/${b.id}` },
    cuts: { label: 'Glass cuttings', done: () => true, total: () => null, who: c => c.name, href: c => `#/glass/cuts/${c.id}` },
  };
  const months = () => +E.settings.get('archive').months || 3;
  /** Records dated before this day are old enough to archive. */
  const cutoff = () => U.addMonths(U.isoDate(), -months());
  const dateOf = r => r.date || U.isoDate(r.at);

  /** Records of a kind that this user may see. Without the permission for the archive, archived ones are left out everywhere. */
  const seen = store => { const l = E.data.list(store); return E.auth.can('archive.view') ? l : l.filter(r => !r.archivedAt); };
  /** Are archived records hidden from this user? Reports use it to say so. */
  const hides = () => !E.auth.can('archive.view') && Object.keys(KINDS).some(s => E.data.list(s).some(r => r.archivedAt));

  const sort = (store, list) => { const old = list.filter(r => !r.archivedAt && dateOf(r) < cutoff()); return { ready: old.filter(KINDS[store].done), open: old.filter(r => !KINDS[store].done(r)) }; };
  /** What would be archived now, without changing anything: [{ store, label, ready, open, archived, oldest }]. */
  const preview = () => Object.entries(KINDS).map(([store, k]) => { const all = E.data.list(store), s = sort(store, all); return { store, label: k.label, ready: s.ready.length, open: s.open.length, archived: all.filter(r => r.archivedAt).length, oldest: s.ready.map(dateOf).sort()[0] || '' }; });

  /** Archives everything that is finished and old enough. Returns how many records were set aside. */
  async function run({ auto = false } = {}) {
    if (!auto) E.auth.need('archive.manage');
    const me = E.auth.user(), by = auto || !me ? 'System' : me.name, day = U.isoDate(), limit = cutoff();
    return E.run(Object.keys(KINDS), async t => {
      const row = await t.get('meta', 'archiveRun'); if (auto && row && row.v === day) return 0;
      const counts = [];
      for (const [store, k] of Object.entries(KINDS)) { const { ready } = sort(store, await t.all(store)); for (const r of ready) await t.put(store, Object.assign({}, r, { archivedAt: U.now(), archivedBy: by })); if (ready.length) counts.push([k.label, ready.length]); }
      const n = U.sum(counts, c => c[1]); await t.put('meta', { id: 'archiveRun', v: day });
      if (!n) { if (auto) return 0; throw new E.AppError(`Nothing to archive. No finished record is dated before ${E.fmt.date(limit)}.`); }
      await E.audit.write(t, 'Records archived', 'Archive', `Dated before ${E.fmt.date(limit)}: ${counts.map(([l, c]) => `${l.toLowerCase()} ${c}`).join(', ')}${auto ? '. Done automatically' : ''}`);
      return n;
    });
  }
  async function bringBack(store, id) {
    E.auth.need('archive.manage'); if (!KINDS[store]) throw new E.AppError('This record cannot be brought back.');
    await E.run([store], async t => {
      const r = await t.get(store, id); if (!r || !r.archivedAt) throw new E.AppError('This record is not archived.');
      const rec = Object.assign({}, r); delete rec.archivedAt; delete rec.archivedBy; await t.put(store, rec);
      await E.audit.write(t, 'Record brought back from the archive', 'Archive', `${KINDS[store].label}: ${r.no}`, { entityId: id });
    });
  }
  /** Runs at start-up when Settings ask for it, at most once a day. */
  async function daily() { const row = E.data.get('meta', 'archiveRun'); if (E.settings.get('archive').auto && !(row && row.v === U.isoDate())) return run({ auto: true }); return 0; }

  E.archive = { KINDS, cutoff, seen, hides, dateOf, preview, run, bringBack, daily,
    list: () => Object.entries(KINDS).flatMap(([store, k]) => E.data.list(store).filter(r => r.archivedAt).map(r => ({ id: `${store}:${r.id}`, store, label: k.label, rec: r, no: r.no, date: dateOf(r), who: k.who(r), total: k.total(r), at: r.archivedAt, by: r.archivedBy, href: k.href(r) }))) };
})(window.ERP);
