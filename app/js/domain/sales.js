/* Billing, invoices and sales returns. Saving a bill writes the invoice, the payment, the stock
 * movements and the audit entry together, or not at all. */
'use strict';
(function (E) {
  const U = E.util, M = U.money;
  const MODES = ['Cash', 'Card', 'UPI', 'Credit'];

  /** Selling price from the billing rule: MRP, less the standard discount if one is set. */
  const priceOf = p => M((p.mrp || 0) * (1 - (+E.settings.get('billing').mrpDiscount || 0) / 100));

  /** Totals for a bill in progress. The screen and the saved invoice both use this. */
  function quote({ lines, billDiscount = 0, stateCode = '' }) {
    const b = E.settings.get('billing'), tx = E.tax.cfg();
    return E.tax.calc(lines.map(l => Object.assign({}, l, { taxRate: E.tax.rateFor(E.products.get(l.productId)) })), { inclusive: tx.enabled && tx.mrpInclusive, interState: tx.enabled && E.tax.isInterState(stateCode), billDiscount, roundOff: b.roundOff });
  }

  function checkLines(lines, billDiscount) {
    const b = E.settings.get('billing'), max = +b.maxDiscount, over = E.auth.can('billing.discountOverride');
    if (!lines.length) throw new E.AppError('Add at least one product to the bill.');
    for (const l of lines) {
      const p = E.products.get(l.productId);
      if (!p || p.deletedAt) throw new E.AppError('A product on this bill has been deleted. Remove it and try again.');
      E.stock.readQty(l.qty, p.unitId, { label: `Quantity of ${p.name}` });
      const price = U.parseNum(l.price), d = U.parseNum(l.discPct) || 0;
      if (price === null || Number.isNaN(price) || price < 0) throw new E.AppError(`Enter a price for ${p.name}.`);
      if (price === 0) throw new E.AppError(`${p.name} has no selling price. Add its MRP in the Product Master, or enter a price.`);
      if (p.mrp > 0 && price > p.mrp + 0.005) throw new E.AppError(`The price of ${p.name} cannot be above its MRP of ${E.fmt.money(p.mrp)}.`);
      if (Math.abs(price - priceOf(p)) > 0.005 && !E.auth.can('billing.priceEdit')) throw new E.AppError('Your role cannot change selling prices.');
      if (Number.isNaN(d) || d < 0 || d > 100) throw new E.AppError(`Discount on ${p.name} must be between 0 and 100%.`);
      if (d && !b.lineDiscount) throw new E.AppError('Line discounts are turned off in Billing settings.');
      if (d > max && !over) throw new E.AppError(`The discount on ${p.name} is above the limit of ${max}%.`);
    }
    const bd = U.parseNum(billDiscount) || 0;
    if (Number.isNaN(bd) || bd < 0) throw new E.AppError('The bill discount must be zero or more.');
    if (bd && !b.billDiscount) throw new E.AppError('Bill discounts are turned off in Billing settings.');
    const gross = U.sum(lines, l => l.qty * l.price), off = U.sum(lines, l => l.qty * l.price * (+l.discPct || 0) / 100) + bd;
    if (bd > gross - (off - bd) + 0.005) throw new E.AppError('The bill discount is more than the bill.');
    if (gross && off / gross * 100 > max + 0.005 && !over) throw new E.AppError(`The total discount is above the limit of ${max}%.`);
  }

  /**
   * draft: { lines: [{ productId, qty, price, discPct, dims }], customerId, customerName, customerPhone, saveCustomer, billDiscount, mode, received, ref }
   */
  async function createInvoice(draft) {
    E.auth.need('billing.create');
    const lines = draft.lines.map(l => ({ productId: l.productId, qty: +l.qty, price: M(l.price), discPct: +l.discPct || 0, dims: l.dims || '' }));
    checkLines(lines, draft.billDiscount);
    let cust = draft.customerId ? E.data.get('customers', draft.customerId) : null, newCust = null;
    const typed = { name: U.clean(draft.customerName), phone: U.clean(draft.customerPhone) };
    if (typed.phone && !U.isPhone(typed.phone)) throw new E.AppError('Enter a valid phone number for the customer.', { customerPhone: 'Enter a valid phone number.' });
    if (!cust && draft.saveCustomer && typed.name) {
      E.auth.need('customers.edit');
      const f = E.parties.check('customers', typed); if (f.name) throw new E.AppError(f.name);
      cust = newCust = E.parties.record('customers', typed);
    }
    const q = quote({ lines, billDiscount: U.parseNum(draft.billDiscount) || 0, stateCode: cust ? cust.stateCode : '' }), total = q.totals.total;
    const mode = draft.mode; if (!MODES.includes(mode)) throw new E.AppError('Choose how the customer is paying.');
    const given = U.parseNum(draft.received);
    if (Number.isNaN(given) || given < 0) throw new E.AppError('The amount received must be a number.');
    let paid = mode === 'Credit' ? 0 : given === null ? total : Math.min(M(given), total);
    if (paid < total && !cust) throw new E.AppError(mode === 'Credit' ? 'Choose or save a customer before billing on credit.' : `The amount received is ${E.fmt.money(total - paid)} short. Collect the rest, or choose a customer to keep it as due.`);
    const me = E.auth.user(), co = E.settings.company(), b = E.settings.get('billing');
    return E.run(['invoices', 'products', 'moves', 'payments', 'customers'], async t => {
      if (newCust) { await t.put('customers', newCust); await E.audit.write(t, 'Customer added', 'Customer', newCust.name, { entityId: newCust.id }); }
      const no = await E.settings.nextNo(t, 'invoice'), id = U.uid();
      const inv = {
        id, no, at: U.now(), date: U.isoDate(), companyVersionId: co.versionId, title: b.title, terms: b.terms, footer: b.footer, taxOn: E.tax.cfg().enabled, interState: q.interState, inclusive: q.inclusive,
        customerId: cust ? cust.id : '', customer: cust ? E.parties.snapshot(cust) : { name: typed.name || 'Walk-in customer', phone: typed.phone, address: '', gstin: '', stateCode: '' },
        lines: q.lines.map(l => { const p = E.products.get(l.productId); return Object.assign({}, U.pick(l, ['productId', 'qty', 'price', 'discPct', 'dims', 'taxRate', 'gross', 'disc', 'billDisc', 'taxable', 'cgst', 'sgst', 'igst', 'tax', 'total']), { name: p.name, unit: p.unit, mrp: p.mrp, hsn: E.tax.hsnFor(p), cost: p.purchasePrice || 0, returned: 0 }); }),
        totals: q.totals, byRate: q.byRate, mode, tendered: mode === 'Cash' ? Math.max(M(given ?? total), paid) : paid, ref: U.clean(draft.ref), paid, refunded: 0, returnedTotal: 0, by: me.name, byId: me.id,
      };
      for (const l of inv.lines) await E.stock.apply(t, { itemId: l.productId, delta: -l.qty, type: 'SALE', rate: l.price, refNo: no, refId: id, note: inv.customer.name });
      await t.put('invoices', inv);
      if (paid > 0) await E.payments.write(t, { dir: 'in', partyType: 'customer', partyId: inv.customerId, partyName: inv.customer.name, refType: 'invoice', refId: id, refNo: no, amount: paid, mode, ref: inv.ref });
      await E.audit.write(t, 'Bill saved', 'Invoice', `${no}, ${inv.customer.name}, ${U.plural(inv.lines.length, 'item')}, ${E.fmt.money(total)}, ${mode}`, { entityId: id });
      return inv;
    });
  }

  const balance = inv => M(inv.totals.total - inv.returnedTotal - inv.paid + inv.refunded);
  const statusOf = inv => (inv.returnedTotal >= inv.totals.total && inv.totals.total > 0 ? 'returned' : balance(inv) > 0 ? (inv.paid > 0 ? 'part' : 'due') : balance(inv) < 0 ? 'credit' : 'paid');
  const list = () => E.data.list('invoices').sort((a, b) => b.at - a.at);

  /** What a return is worth, before saving it. qtys: { lineIndex: quantity } */
  function quoteReturn(inv, qtys) {
    const lines = [];
    inv.lines.forEach((l, i) => { const q = +qtys[i] || 0; if (q > 0) lines.push(Object.assign({ i, productId: l.productId, name: l.name, unit: l.unit, qty: q, price: l.price, taxRate: l.taxRate, cost: l.cost, hsn: l.hsn }, E.tax.share(l, l.returned, q))); });
    const all = inv.lines.every((l, i) => U.qty(l.returned + (+qtys[i] || 0)) >= l.qty);
    const t = {}; for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'tax']) t[k] = M(U.sum(lines, l => l[k]));
    t.round = all ? M(inv.totals.total - inv.returnedTotal - t.taxable - t.tax) : 0;
    t.total = M(t.taxable + t.tax + t.round);
    return { lines, totals: t, refund: Math.max(0, M(t.total - Math.max(0, balance(inv)))) };
  }
  /** input: { qtys, restock, reason, refundMode } - a blank refundMode keeps the amount as customer credit. */
  async function createReturn(invoiceId, { qtys, restock = true, reason, refundMode }) {
    E.auth.need('sales.return');
    const me = E.auth.user();
    return E.run(['salesReturns', 'invoices', 'products', 'moves', 'payments'], async t => {
      const inv = await t.get('invoices', invoiceId);
      inv.lines.forEach((l, i) => {
        const v = U.parseNum(qtys[i]), left = U.qty(l.qty - l.returned); if (v === null) return;
        if (Number.isNaN(v) || v < 0) throw new E.AppError(`Enter a valid quantity for ${l.name}.`);
        if (v > left) throw new E.AppError(`Only ${E.fmt.qty(left)} ${l.unit} of ${l.name} can be returned.`);
      });
      const q = quoteReturn(inv, qtys); if (!q.lines.length) throw new E.AppError('Enter the quantity being returned.');
      if (q.refund > 0 && !refundMode && !inv.customerId) throw new E.AppError('Choose how the refund is paid. Walk-in customers cannot keep a credit.');
      const no = await E.settings.nextNo(t, 'salesReturn'), id = U.uid();
      const rec = { id, no, at: U.now(), date: U.isoDate(), companyVersionId: E.settings.company().versionId, invoiceId, invoiceNo: inv.no, invoiceDate: inv.date, customerId: inv.customerId, customer: inv.customer, interState: inv.interState, taxOn: inv.taxOn,
        lines: q.lines, totals: q.totals, restock, reason: U.clean(reason), refund: refundMode ? q.refund : 0, refundMode: refundMode || '', by: me.name };
      for (const l of q.lines) {
        if (!restock) continue;
        const p = await t.get('products', l.productId);
        if (!p || p.deletedAt) throw new E.AppError(`${l.name} has been deleted from the Product Master, so it cannot go back into stock. Untick “Put back into stock” to continue.`);
        await E.stock.apply(t, { itemId: l.productId, delta: l.qty, type: 'SALE_RETURN', rate: l.price, refNo: no, refId: id, note: [inv.no, rec.reason].filter(Boolean).join('. ') });
      }
      await t.put('salesReturns', rec);
      if (rec.refund > 0) await E.payments.write(t, { dir: 'out', partyType: 'customer', partyId: inv.customerId, partyName: inv.customer.name, refType: 'salesReturn', refId: id, refNo: no, amount: rec.refund, mode: refundMode, note: `Refund for ${inv.no}` });
      await t.put('invoices', Object.assign({}, inv, { lines: inv.lines.map((l, i) => Object.assign({}, l, { returned: U.qty(l.returned + (U.parseNum(qtys[i]) || 0)) })), returnedTotal: M(inv.returnedTotal + q.totals.total), refunded: M(inv.refunded + rec.refund) }));
      await E.audit.write(t, 'Sales return saved', 'Sales return', `${no} for ${inv.no}, ${E.fmt.money(q.totals.total)}${restock ? ', back in stock' : ', not restocked'}`, { entityId: id });
      return rec;
    });
  }

  E.sales = { MODES, priceOf, quote, createInvoice, balance, statusOf, list, quoteReturn, createReturn,
    STATUS: { paid: ['Paid', 'ok'], part: ['Part paid', 'warn'], due: ['Not paid', 'bad'], returned: ['Returned', ''], credit: ['Customer credit', 'info'] } };
})(window.ERP);
