/* Purchase orders, goods receipts (GRN), purchase returns and payments.
 * Stock goes up only when a goods receipt is saved, never when an order is placed. */
'use strict';
(function (E) {
  const U = E.util, M = U.money;
  const PO_STATUS = { draft: ['Draft', ''], open: ['Ordered', 'info'], part: ['Part received', 'warn'], received: ['Received', 'ok'], closed: ['Closed short', ''], cancelled: ['Cancelled', 'bad'] };

  /** was: the lines of the order as saved, with the quantity the form was filled with. A number that comes back as it was shown keeps its exact value. */
  function readLines(lines, was = []) {
    const rows = lines.filter(l => l.productId && U.parseNum(l.qty) !== 0);
    if (!rows.length) throw new E.AppError('Add at least one product.');
    return rows.map(l => {
      const p = E.products.get(l.productId); if (!p || p.deletedAt) throw new E.AppError('A product on this document has been deleted. Remove it and try again.');
      E.units.still(p, l.uv, p.name); const o = was.find(x => x.productId === p.id) || {};
      const qty = E.stock.readQty(l.qty, p.unitId, { label: `Quantity of ${p.name}`, was: o.qty }), price = U.parseNum(l.price) ?? 0;
      if (Number.isNaN(price) || price < 0) throw new E.AppError(`The purchase price of ${p.name} must be a number, zero or more.`);
      return { productId: p.id, name: p.name, code: p.code || '', unit: p.unit, hsn: E.tax.hsnFor(p), qty, price: o.price > 0 && M(o.price) === price ? o.price : M(price), taxRate: E.tax.cfg().enabled ? +l.taxRate || 0 : 0, poLine: l.poLine ?? null };
    });
  }
  /** Transport, loading and other charges on an order or a receipt: [{ name, amount, taxRate }]. Lines without an amount are passed over. */
  function readCharges(list) {
    return (list || []).filter(c => U.parseNum(c.amount) !== null && U.parseNum(c.amount) !== 0).map(c => {
      const amount = U.parseNum(c.amount), name = U.clean(c.name) || 'Other charges';
      if (Number.isNaN(amount) || amount < 0) throw new E.AppError(`The amount of “${name}” must be a number, zero or more.`);
      return { name, amount: M(amount), taxRate: E.tax.cfg().enabled ? +c.taxRate || 0 : 0 };
    });
  }
  const num = v => +U.parseNum(v) || 0;
  /* A form shows converted numbers rounded and keeps the exact ones in l.was. One that was not touched counts in full, as it will when saved. */
  const exact = (v, was, round) => { const n = num(v); return was > 0 && n === round(was) ? was : n; };
  /** Totals of an order or receipt. Charges are taxed like lines and come back separately; totals.goods and totals.charges are both before tax. */
  function quote(lines, supplier, charges = []) {
    const on = E.tax.cfg().enabled, rate = x => (on ? +x.taxRate || 0 : 0), extra = charges.filter(c => num(c.amount) > 0);
    const q = E.tax.calc([...lines.map(l => ({ qty: exact(l.qty, l.was && l.was.qty, U.qty), price: exact(l.price, l.was && l.was.price, M), taxRate: rate(l) })), ...extra.map(c => ({ qty: 1, price: num(c.amount), taxRate: rate(c) }))], { interState: on && E.tax.isInterState(supplier && supplier.stateCode) });
    const own = q.lines.slice(0, lines.length), more = q.lines.slice(lines.length);
    q.lines = own; q.charges = extra.map((c, i) => Object.assign({ name: U.clean(c.name) || 'Other charges', amount: num(c.amount), taxRate: rate(c) }, U.pick(more[i], ['taxable', 'cgst', 'sgst', 'igst', 'tax', 'total'])));
    q.totals.goods = M(U.sum(own, l => l.taxable)); q.totals.charges = M(U.sum(more, l => l.taxable)); return q;
  }
  const amounts = (rows, q) => rows.map((r, i) => Object.assign({}, r, U.pick(q.lines[i], ['taxable', 'cgst', 'sgst', 'igst', 'tax', 'total'])));
  function supplierOf(id) { if (!id) return { id: '', name: 'No supplier' }; const s = E.data.get('suppliers', id); if (!s) throw new E.AppError('Choose a supplier.', { supplier: 'Choose a supplier.' }); return s; }

  /* ---------- purchase orders ---------- */
  async function saveOrder(id, d, { place = true } = {}) {
    E.auth.need('purchases.order');
    const old = id ? E.data.get('purchaseOrders', id) : null, s = supplierOf(d.supplierId); d = Object.assign({}, d, { date: d.date || U.isoDate() });
    if (old && !['draft', 'open'].includes(old.status)) throw new E.AppError('Goods have already been received on this order, so it can no longer be edited.');
    if (!U.validIso(d.date)) throw new E.AppError('Enter the order date.', { date: 'Enter a valid date.' });
    if (d.expected && d.expected < d.date) throw new E.AppError('The expected date is before the order date.', { expected: 'This is before the order date.' });
    const rows = readLines(d.lines, old ? old.lines : []), q = quote(rows, s, readCharges(d.charges)), me = E.auth.user();
    return E.run(['purchaseOrders'], async t => {
      const cur = old ? await t.get('purchaseOrders', id) : null; if (old) { E.sameRev(cur, d.baseRev, 'order'); if (!['draft', 'open'].includes(cur.status)) throw new E.AppError('Goods have already been received on this order, so it can no longer be edited.'); }
      const rec = Object.assign({}, cur || { id: U.uid(), no: await E.settings.nextNo(t, 'po', d.date), at: U.now(), by: me.name }, { rev: ((cur && cur.rev) || 0) + 1, updatedBy: me.name, date: d.date, expected: d.expected || '', ref: U.clean(d.ref), charges: q.charges, companyVersionId: E.settings.company().versionId, supplierId: s.id, supplier: Object.assign(E.parties.snapshot(s), { contact: s.contact || '' }),
        lines: amounts(rows, q).map(l => Object.assign(l, { received: 0 })), totals: q.totals, byRate: q.byRate, interState: q.interState, taxOn: E.tax.cfg().enabled, note: String(d.note || '').trim(), status: place ? 'open' : 'draft' });
      await t.put('purchaseOrders', rec);
      await E.audit.write(t, old ? 'Purchase order changed' : 'Purchase order created', 'Purchase order', `${rec.no}, ${s.name}, ${E.fmt.money(rec.totals.total)}${place ? '' : ', draft'}`, { entityId: rec.id });
      return rec;
    });
  }
  /** Cancels an order with nothing received, or closes a part-received order so the rest is no longer expected. */
  async function endOrder(id) {
    E.auth.need('purchases.order');
    return E.run(['purchaseOrders'], async t => {
      const o = await t.get('purchaseOrders', id); if (!o) throw new E.AppError('This order no longer exists.');
      if (!['draft', 'open', 'part'].includes(o.status)) throw new E.AppError('This order is already finished.');
      const status = o.status === 'part' ? 'closed' : 'cancelled';
      await t.put('purchaseOrders', Object.assign({}, o, { status }));
      await E.audit.write(t, status === 'closed' ? 'Purchase order closed' : 'Purchase order cancelled', 'Purchase order', `${o.no}, ${o.supplier.name}`, { entityId: id });
    });
  }

  /** Still to come on an order line, and whether it is all in. */
  const leftOf = l => U.fine(l.qty - (l.received || 0)), isIn = l => leftOf(l) <= E.stock.slack(l.qty, (E.data.get('products', l.productId) || {}).unitId);

  /* ---------- goods receipts ---------- */
  /** d: { poId?, supplierId, date, billNo, billDate, lines: [{ productId, qty, price, taxRate, poLine? }], updateCost, note } */
  async function createReceipt(d) {
    E.auth.need('purchases.receive');
    const s = supplierOf(d.supplierId); d = Object.assign({}, d, { date: d.date || U.isoDate() });
    if (!U.validIso(d.date)) throw new E.AppError('Enter the receipt date.', { date: 'Enter a valid date.' });
    if (d.updateCost) E.auth.need('products.costEdit');
    const billNo = U.clean(d.billNo);
    if (billNo && s.id && E.data.list('grns').some(g => g.supplierId === s.id && U.key(g.billNo) === U.key(billNo) && E.fy.startOf(g.date) === E.fy.startOf(d.date))) throw new E.AppError(`Bill ${billNo} from ${s.name} has already been entered.`, { billNo: 'This bill has already been entered.' });
    const from = d.poId ? E.data.get('purchaseOrders', d.poId) : null, rows = readLines(d.lines, from ? from.lines.map(l => ({ productId: l.productId, qty: leftOf(l), price: l.price })) : []), q = quote(rows, s, readCharges(d.charges)), me = E.auth.user();
    return E.run(['grns', 'purchaseOrders', 'products', 'moves'], async t => {
      const id = U.uid(), no = await E.settings.nextNo(t, 'grn', d.date), po = d.poId ? await t.get('purchaseOrders', d.poId) : null;
      if (d.poId && (!po || !['open', 'part'].includes(po.status))) throw new E.AppError('This purchase order is not open for receiving.');
      const lines = [];
      for (const l of amounts(rows, q)) {
        E.units.still(await t.get('products', l.productId), E.units.turn(E.data.get('products', l.productId)), l.name);
        if (po) {
          const pl = po.lines[l.poLine], left = pl ? leftOf(pl) : 0, p0 = E.data.get('products', l.productId);
          if (E.stock.short(l.qty, left, p0 && p0.unitId)) throw new E.AppError(`${l.name}: only ${E.fmt.qty(left)} ${l.unit} are still to be received on ${po.no}.`);
        }
        const p = await E.stock.apply(t, { itemId: l.productId, delta: l.qty, type: 'PURCHASE', rate: l.price, refNo: no, refId: id, note: `${s.name}${billNo ? `, bill ${billNo}` : ''}`, patch: d.updateCost && l.price > 0 ? { purchasePrice: l.price } : undefined });
        lines.push(Object.assign(l, { rack: p.rack, returned: 0 }, E.units.mark(p)));
      }
      const rec = { id, no, at: U.now(), date: d.date, companyVersionId: E.settings.company().versionId, poId: po ? po.id : '', poNo: po ? po.no : '', supplierId: s.id, supplier: E.parties.snapshot(s), billNo, billDate: d.billDate || '', lines, charges: q.charges, totals: q.totals, byRate: q.byRate,
        interState: q.interState, taxOn: E.tax.cfg().enabled, paid: 0, refunded: 0, returnedTotal: 0, note: String(d.note || '').trim(), by: me.name };
      await t.put('grns', rec);
      if (po) {
        const pl = po.lines.map((x, i) => Object.assign({}, x, { received: U.fine(x.received + U.sum(lines.filter(l => l.poLine === i), l => l.qty)) }));
        await t.put('purchaseOrders', Object.assign({}, po, { rev: (po.rev || 0) + 1, updatedBy: me.name, lines: pl, status: pl.every(isIn) ? 'received' : 'part' }));
      }
      await E.audit.write(t, 'Goods received', 'Goods receipt', `${no}, ${s.name}, ${U.plural(lines.length, 'item')}, ${E.fmt.money(rec.totals.total)}${d.updateCost ? ', purchase prices updated' : ''}`, { entityId: id });
      return rec;
    });
  }

  /* ---------- purchase returns ---------- */
  async function createReturn(grnId, { qtys, reason }) {
    E.auth.need('purchases.return');
    return E.run(['purchaseReturns', 'grns', 'products', 'moves'], async t => {
      const g = await t.get('grns', grnId), lines = [], now = {}; if (!g) throw new E.AppError('This receipt no longer exists.');
      g.lines.forEach((l, i) => {
        const typed = U.parseNum(qtys[i]), left = U.fine(l.qty - l.returned), v = typed === U.qty(left) ? left : typed; if (!v) { if (Number.isNaN(v)) throw new E.AppError(`Enter a valid quantity for ${l.name}.`); return; }
        if (v < 0) throw new E.AppError(`Enter a valid quantity for ${l.name}.`);
        if (v > left) throw new E.AppError(`Only ${E.fmt.qty(left)} ${l.unit} of ${l.name} can be returned.`);
        now[i] = v; lines.push(Object.assign({ i, productId: l.productId, name: l.name, code: l.code, unit: l.unit, ...(l.uv ? { uv: l.uv } : {}), hsn: l.hsn, qty: v, price: l.price, taxRate: l.taxRate }, E.tax.share(l, l.returned, v)));
      });
      if (!lines.length) throw new E.AppError('Enter the quantity being returned.');
      const id = U.uid(), no = await E.settings.nextNo(t, 'purchaseReturn'), totals = {};
      for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'tax', 'total']) totals[k] = M(U.sum(lines, l => l[k]));
      for (const l of lines) {
        const k = E.units.since(await t.get('products', l.productId), l.uv);      // the receipt may be in an earlier unit of the product
        await E.stock.apply(t, { itemId: l.productId, delta: -U.fine(l.qty * k), type: 'PURCHASE_RETURN', rate: U.fine(l.price / k, 2), refNo: no, refId: id, note: [`${g.supplier.name}, ${g.no}`, k !== 1 && `${E.fmt.qty(l.qty)} ${l.unit} on ${g.no}`, U.clean(reason)].filter(Boolean).join('. ') });
      }
      const rec = { id, no, at: U.now(), date: U.isoDate(), companyVersionId: E.settings.company().versionId, grnId, grnNo: g.no, billNo: g.billNo, supplierId: g.supplierId, supplier: g.supplier, interState: g.interState, taxOn: g.taxOn, lines, totals, reason: U.clean(reason), by: E.auth.user().name };
      await t.put('purchaseReturns', rec);
      await t.put('grns', Object.assign({}, g, { lines: g.lines.map((l, i) => Object.assign({}, l, { returned: U.fine(l.returned + (now[i] || 0)) })), returnedTotal: M(g.returnedTotal + totals.total) }));
      await E.audit.write(t, 'Purchase return saved', 'Purchase return', `${no} for ${g.no}, ${g.supplier.name}, ${E.fmt.money(totals.total)}`, { entityId: id });
      return rec;
    });
  }

  const balance = g => M(g.totals.total - g.returnedTotal - g.paid + g.refunded);
  const statusOf = g => (balance(g) > 0 ? (g.paid > 0 ? 'part' : 'due') : balance(g) < 0 ? 'credit' : g.paid > 0 ? 'paid' : g.returnedTotal > 0 ? 'returned' : 'paid');
  const newest = s => E.archive.seen(s).sort((a, b) => b.at - a.at);
  /** Lines still to come on orders that are open for receiving. */
  const pending = () => newest('purchaseOrders').filter(o => ['open', 'part'].includes(o.status)).flatMap(o => o.lines.map((l, i) => ({ order: o, i, line: l, ordered: l.qty, received: l.received || 0, pending: leftOf(l) })).filter(x => !isIn(x.line)));
  /** Every receipt of one product, newest first. */
  const historyOf = productId => newest('grns').flatMap(g => g.lines.filter(l => l.productId === productId).map(l => ({ grn: g, line: l })));
  E.purchases = { pending, leftOf, isIn, historyOf, PO_STATUS, PAY_STATUS: { paid: ['Paid', 'ok'], part: ['Part paid', 'warn'], due: ['Not paid', 'bad'], returned: ['Returned', ''], credit: ['Supplier owes you', 'info'] }, quote, saveOrder, endOrder, createReceipt, createReturn, balance, statusOf,
    orders: () => newest('purchaseOrders'), receipts: () => newest('grns'), returns: () => newest('purchaseReturns') };

  /* ---------- payments ---------- */
  const PAY_MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque'];
  async function write(t, p) {
    const rec = Object.assign({ id: U.uid(), no: await E.settings.nextNo(t, 'payment'), at: U.now(), date: U.isoDate(), ref: '', note: '', by: E.auth.user().name }, p, { amount: M(p.amount) });
    await t.put('payments', rec); return rec;
  }
  /** Records money against an invoice or a goods receipt. If the other side owes the money back, it is recorded as a refund. */
  async function record({ refType, refId, amount, mode, ref, note, date }) {
    E.auth.need('payments.record');
    const sale = refType === 'invoice', store = sale ? 'invoices' : 'grns', amt = U.parseNum(amount);
    if (amt === null || Number.isNaN(amt) || amt <= 0) throw new E.AppError('Enter the amount.', { amount: 'Enter an amount above zero.' });
    if (!PAY_MODES.includes(mode)) throw new E.AppError('Choose the payment mode.', { mode: 'Choose the payment mode.' });
    date = date || U.isoDate();
    if (!U.validIso(date) || date > U.isoDate()) throw new E.AppError('Enter a valid payment date.', { date: 'Enter today or an earlier date.' });
    return E.run([store, 'payments'], async t => {
      const doc = await t.get(store, refId); if (!doc) throw new E.AppError('This document no longer exists.'); const bal = (sale ? E.sales : E.purchases).balance(doc), back = bal < 0;
      if (!bal) throw new E.AppError('Nothing is due on this document.');
      if (amt > Math.abs(bal) + 0.004) throw new E.AppError(`Only ${E.fmt.money(Math.abs(bal))} is due.`, { amount: `Only ${E.fmt.money(Math.abs(bal))} is due.` });
      await t.put(store, Object.assign({}, doc, back ? { refunded: M(doc.refunded + amt) } : { paid: M(doc.paid + amt) }));
      const party = sale ? doc.customer : doc.supplier;
      const p = await write(t, { dir: sale !== back ? 'in' : 'out', partyType: sale ? 'customer' : 'supplier', partyId: sale ? doc.customerId : doc.supplierId, partyName: party.name, refType, refId, refNo: doc.no, amount: amt, mode, ref: U.clean(ref), note: U.clean(note) || (back ? 'Refund' : ''), date });
      await E.audit.write(t, back ? 'Refund recorded' : 'Payment recorded', 'Payment', `${p.no}, ${doc.no}, ${party.name}, ${E.fmt.money(amt)}, ${mode}`, { entityId: p.id });
      return p;
    });
  }
  E.payments = { MODES: PAY_MODES, write, record, list: () => newest('payments'), forDoc: id => newest('payments').filter(p => p.refId === id) };
})(window.ERP);
