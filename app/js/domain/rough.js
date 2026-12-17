/* Rough bills, also called dummy bills: a worked-out amount on paper before, or instead of, a real sale.
 *
 * They are kept in their own store and numbered on their own. Nothing here touches stock, payments, customers or tax, and no
 * report reads them. Every print says that it is a rough bill and not a tax invoice. The section has its own password on top
 * of the permission, and locks itself again after some minutes. */
'use strict';
(function (E) {
  const U = E.util, M = U.money;
  /* Until when the section is open. The shared server keeps this for each session instead (server/app.js). */
  const gate = { until: 0, wrong: 0, wait: 0 };
  let current = () => gate;
  const minutes = () => Math.max(1, +E.settings.get('rough').lockMinutes || 15), extend = () => { current().until = Date.now() + minutes() * 60000; };
  const hasPassword = () => !!E.data.get('meta', 'roughLock');
  const isOpen = () => current().until > Date.now();
  function need() { E.auth.need('rough.use'); if (!isOpen()) throw new E.AppError('The rough bill section is locked. Enter its password to continue.'); extend(); }

  /** Sets or changes the password of this section. The first one, and a forgotten one, need someone who may change settings. */
  async function setPassword({ current: now, next }) {
    E.auth.need('rough.use'); const had = E.data.get('meta', 'roughLock');
    E.auth.need('settings.edit');
    if (String(next || '').length < 4) throw new E.AppError('Check the highlighted fields.', { next: 'Use at least 4 characters.' });
    if (had && had.v && U.clean(now) && !await E.auth._verify(now, had.v)) throw new E.AppError('Check the highlighted fields.', { current: 'This is not the current password.' });
    const v = await E.auth._hash(next);
    await E.run([], async t => { await t.put('meta', { id: 'roughLock', v }); await E.audit.write(t, had ? 'Rough bill password changed' : 'Rough bill password set', 'Rough bill', ''); });
    extend(); return { until: current().until };
  }
  async function unlock(pass) {
    E.auth.need('rough.use'); const g = current(), row = E.data.get('meta', 'roughLock');
    if (!row) throw new E.AppError('No password has been set for rough bills yet.');
    if (g.wait > Date.now()) throw new E.AppError('Too many wrong passwords. Wait a minute and try again.', { pass: 'Wait a minute and try again.' });
    if (!await E.auth._verify(pass, row.v)) {
      if (++g.wrong >= 5) { g.wrong = 0; g.wait = Date.now() + 60000; await E.audit.log('Rough bills: wrong password', 'Rough bill', 'Five wrong tries in a row'); }
      throw new E.AppError('Wrong password.', { pass: 'Wrong password.' });
    }
    g.wrong = 0; extend(); await E.audit.log('Rough bills opened', 'Rough bill', ''); return { until: g.until };
  }
  async function lock() { current().until = 0; return { until: 0 }; }

  /** lines: [{ name, detail, qty, unit, rate, size? }]. With a size, the quantity is its area. final: the amount agreed, or null. */
  function calc({ lines = [], final = null }) {
    const out = lines.map(l => { const q = U.parseNum(l.qty) || 0, r = U.parseNum(l.rate) || 0; return Object.assign({}, l, { qty: q, rate: r, amount: M(q * r) }); });
    const sub = M(U.sum(out, l => l.amount)), f = U.parseNum(final), total = f === null || Number.isNaN(f) ? sub : M(f);
    return { lines: out, totals: { sub, adjust: M(total - sub), total } };
  }
  function readLine(l, i) {
    const name = U.clean(l.name), at = name || `line ${i + 1}`; let qty = U.parseNum(l.qty), size = null, unit = U.clean(l.unit);
    if (l.size) { const s = l.size; size = { w: E.glass.readSide(s.w, 'Width', s.u), h: E.glass.readSide(s.h, 'Height', s.u), u: s.u, pcs: E.glass.readCount(s.pcs || 1), area: s.area === 'sqm' ? 'sqm' : 'sqft' }; qty = E.glass.areaOf(size, size.area).total; unit = unit || (size.area === 'sqm' ? 'Sq M' : 'Sq Ft'); }
    if (qty === null) qty = 1; const rate = U.parseNum(l.rate) ?? 0;
    if (Number.isNaN(qty) || qty <= 0) throw new E.AppError(`Enter the quantity of ${at}.`);
    if (Number.isNaN(rate) || rate < 0) throw new E.AppError(`The rate of ${at} must be a number, zero or more.`);
    return { name: name || 'Item', detail: [size ? U.dimsText(size) : '', U.clean(l.detail)].filter(Boolean).join(', '), note: U.clean(l.detail), qty: U.qty(qty), unit, rate: M(rate), size };
  }
  async function save(id, d) {
    need(); const used = (d.lines || []).filter(l => U.clean(l.name) || U.clean(l.detail) || U.clean(l.rate) || U.clean(l.qty) || l.size); if (!used.length) throw new E.AppError('Add at least one item.');
    const f = U.parseNum(d.final); if (Number.isNaN(f) || f < 0) throw new E.AppError('The final amount must be a number, zero or more.', { final: 'Enter zero or a positive number.' });
    const q = calc({ lines: used.map(readLine), final: f }), me = E.auth.user();
    return E.run(['roughBills'], async t => {
      const old = id ? await t.get('roughBills', id) : null; if (id && !old) throw new E.AppError('This rough bill no longer exists.'); if (old) E.sameRev(old, d.baseRev, 'rough bill');
      const rec = Object.assign({}, old || { id: U.uid(), no: await E.settings.nextNo(t, 'rough'), at: U.now(), by: me.name }, { rev: ((old && old.rev) || 0) + 1, updatedBy: me.name, updatedAt: U.now(), date: U.validIso(d.date) ? d.date : old ? old.date : U.isoDate(), companyVersionId: E.settings.company().versionId, customer: { name: U.clean(d.name), phone: U.clean(d.phone), address: String(d.address || '').trim() }, lines: q.lines, totals: q.totals, hasFinal: f !== null && f !== q.totals.sub, note: String(d.note || '').trim(), terms: E.settings.get('rough').terms });
      await t.put('roughBills', rec); await E.audit.write(t, old ? 'Rough bill changed' : 'Rough bill saved', 'Rough bill', `${rec.no}, ${U.plural(rec.lines.length, 'item')}`, { entityId: rec.id }); return rec;
    });
  }
  async function remove(id) {
    need(); await E.run(['roughBills'], async t => { const r = await t.get('roughBills', id); if (!r) throw new E.AppError('This rough bill no longer exists.'); await t.remove('roughBills', id); await E.audit.write(t, 'Rough bill deleted', 'Rough bill', r.no, { entityId: id }); });
  }
  const list = () => (isOpen() ? E.data.list('roughBills').sort((a, b) => b.at - a.at) : []);

  E.rough = { hasPassword, isOpen, setPassword, unlock, lock, calc, save, remove, list, touch: () => { if (isOpen()) extend(); }, until: () => current().until, _gate: gate, _useGate: fn => { current = fn; } };
})(window.ERP);
