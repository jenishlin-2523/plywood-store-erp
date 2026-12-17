/* Billing, invoices, drafts and sales returns. Saving a bill writes the invoice, the payment, the stock
 * movements and the audit entry together, or not at all.
 *
 * One bill can hold three kinds of line:
 *   product   finished goods, taken from product stock
 *   material  a raw material, taken from raw material stock
 *   piece     cut glass or a reusable leftover, taken from the glass piece it came from (the sheet left stock when it was cut)
 * Drafts and rough bills never touch stock. */
'use strict';
(function (E) {
  const U = E.util, M = U.money;
  const MODES = ['Cash', 'Card', 'UPI', 'Credit'];
  const KINDS = { product: 'Finished product', material: 'Raw material', piece: 'Cut glass' };

  /** Selling price of a product: its own Selling price, or the billing rule (MRP less the standard discount) when it has none. */
  const priceOf = p => (p.sellingPrice > 0 ? M(p.sellingPrice) : M((p.mrp || 0) * (1 - (+E.settings.get('billing').mrpDiscount || 0) / 100)));

  const kindOf = l => l.kind || 'product';
  const idOf = l => ({ material: l.materialId, piece: l.pieceId }[kindOf(l)] || l.productId);
  /** The record whose unit a line is counted in: for cut glass, the glass it was cut from. */
  const holder = l => (kindOf(l) === 'material' ? E.data.get('materials', l.materialId) : E.data.get('products', l.productId || (E.data.get('pieces', l.pieceId) || {}).productId));
  /** A line written before the unit of its item was converted, brought to today's unit. Its uv says when it was written. */
  function inUnitNow(l) {
    const it = itemOf(l), k = it ? E.units.since(holder(l), l.uv) : 1; if (!it || (l.uv || 0) === it.uv) return l;
    const n = Object.assign({}, l, { uv: it.uv }), u = E.data.get('units', it.unitId); if (U.parseNum(l.price) > 0) n.price = M(l.price / k);
    if (it.kind === 'piece') n.qty = E.glass.areaOf({ w: it.piece.w, h: it.piece.h, u: it.piece.u, pcs: l.pcs || 1 }, it.piece.areaUnit).total;
    else if (l.size && u && u.area) n.qty = E.glass.areaOf(l.size, u.area, u.decimals).total; else n.qty = U.round(l.qty * k, u ? u.decimals : 3);
    return n;
  }
  /** What a bill line stands for today: name, unit, price, cost, tax and stock. Null when the item is gone. `stock` counts pieces for cut glass. */
  function itemOf(l) {
    const kind = kindOf(l);
    if (kind === 'material') {
      const m = E.production.material(l.materialId); if (!m) return null;
      return { kind, uv: E.units.turn(m), id: m.id, name: m.label, code: m.code || '', unit: m.unit, unitId: m.unitId, mrp: 0, sell: M(m.sellingPrice > 0 ? m.sellingPrice : m.rate), ownPrice: m.sellingPrice > 0, cost: m.rate || 0, stock: m.free, rack: m.location || '', hsn: m.hsn || '', taxRate: E.tax.rateForMaterial(m), thickness: '', gone: !m.active };
    }
    if (kind === 'piece') {
      const p = E.glass.piece(l.pieceId); if (!p) return null; const x = E.products.get(p.productId);
      return { kind, uv: E.units.turn(x), id: p.id, name: p.name, code: p.no, unit: p.unitName, unitId: '', mrp: p.mrp, sell: p.price, ownPrice: true, cost: p.cost, stock: p.qty, rack: p.location || '', hsn: x ? E.tax.hsnFor(x) : '', taxRate: E.tax.rateFor(x), thickness: p.thickness, piece: p, gone: false };
    }
    const p = E.products.get(l.productId); if (!p) return null;
    return { kind, uv: E.units.turn(p), id: p.id, name: p.name, code: p.code || '', unit: p.unit, unitId: p.unitId, mrp: M(p.mrp || 0), sell: priceOf(p), ownPrice: true, cost: p.purchasePrice || 0, stock: p.quantity, rack: p.rack, hsn: E.tax.hsnFor(p), taxRate: E.tax.rateFor(p), thickness: p.thickness, product: p, gone: !!p.deletedAt };
  }

  /** 'gst' or 'none'. With GST turned off in Settings there is no choice: a bill carries no tax. */
  const taxModeOf = d => (!E.tax.cfg().enabled ? 'none' : d.taxMode === 'gst' || d.taxMode === 'none' ? d.taxMode : E.settings.get('billing').defaultTax === 'none' ? 'none' : 'gst');

  /** Totals for a bill in progress. The screen and the saved invoice both use this. finalTotal: the amount agreed with the customer, or null. */
  function quote({ lines, billDiscount = 0, stateCode = '', taxMode, finalTotal = null }) {
    const b = E.settings.get('billing'), tx = E.tax.cfg(), gst = taxModeOf({ taxMode }) === 'gst';
    return E.tax.calc(lines.map(l => Object.assign({}, l, { taxRate: gst ? (itemOf(l) || { taxRate: 0 }).taxRate : 0 })), { inclusive: gst && tx.mrpInclusive, interState: gst && E.tax.isInterState(stateCode), billDiscount, roundOff: b.roundOff, finalTotal });
  }

  /** Reads the lines of a draft into what is saved. For sizes, the quantity is worked out here again, so it always matches the size. */
  function readLines(lines) {
    return (lines || []).map(l => {
      const kind = kindOf(l), it = itemOf(l); if (!it || it.gone) throw new E.AppError(`${l.name || (it && it.name) || 'An item'} on this bill is no longer available. Remove it and try again.`);
      E.units.still(holder(l), l.uv, it.name);
      const out = { kind, qty: +U.parseNum(l.qty) || 0, price: U.parseNum(l.price), discPct: U.parseNum(l.discPct) || 0, dims: l.dims || '', ...E.units.mark(holder(l)) };
      if (kind === 'material') out.materialId = l.materialId; else if (kind === 'piece') Object.assign(out, { pieceId: l.pieceId, productId: it.piece.productId }); else out.productId = l.productId;
      if (kind === 'piece') {
        const p = it.piece, pcs = E.glass.readCount(l.pcs, `Pieces of ${p.no}`);
        Object.assign(out, { pcs, size: { w: p.w, h: p.h, u: p.u, pcs }, qty: E.glass.areaOf({ w: p.w, h: p.h, u: p.u, pcs }, p.areaUnit).total, dims: U.dimsText({ w: p.w, h: p.h, u: p.u, pcs }), pieceNo: p.no });
      } else if (kind === 'product' && l.size) {
        const s = l.size, a = E.glass.areaUnitOf(it.product); if (!a.byArea) throw new E.AppError(`${it.name} is not sold by area, so it cannot have a size.`);
        const size = { w: E.glass.readSide(s.w, 'Width', s.u), h: E.glass.readSide(s.h, 'Height', s.u), u: s.u, pcs: E.glass.readCount(s.pcs || 1) };
        Object.assign(out, { size, qty: E.glass.areaOf(size, a.areaUnit, a.decimals).total, dims: U.dimsText(size) });
      }
      return out;
    });
  }

  function checkLines(lines, billDiscount, was) {
    const b = E.settings.get('billing'), max = +b.maxDiscount, over = E.auth.can('billing.discountOverride');
    if (!lines.length) throw new E.AppError('Add at least one item to the bill.');
    for (const l of lines) {
      const it = itemOf(l);
      if (l.kind === 'piece') { if (!(l.qty > 0)) throw new E.AppError(`${it.name} (${it.code}) is too small to bill.`); } else E.stock.readQty(l.qty, it.unitId, { label: `Quantity of ${it.name}` });
      const price = l.price, d = l.discPct;
      if (price === null || Number.isNaN(price) || price < 0) throw new E.AppError(`Enter a price for ${it.name}.`);
      if (price === 0) throw new E.AppError(`${it.name} has no selling price. Add ${it.kind === 'material' ? 'one to the raw material' : 'its Selling price or MRP in the Product Master'}, or enter a price.`);
      if (it.mrp > 0 && price > it.mrp + 0.005) throw new E.AppError(`The price of ${it.name} cannot be above its MRP of ${E.fmt.money(it.mrp)}.`);
      if (Math.abs(price - it.sell) > 0.005 && !(was && was.some(o => kindOf(o) === l.kind && idOf(o) === idOf(l) && Math.abs(M(o.price / E.units.since(holder(o), o.uv)) - price) < 0.005)) && !E.auth.can('billing.priceEdit')) throw new E.AppError('Your role cannot change selling prices.');
      if (Number.isNaN(d) || d < 0 || d > 100) throw new E.AppError(`Discount on ${it.name} must be between 0 and 100%.`);
      if (d && !b.lineDiscount) throw new E.AppError('Line discounts are turned off in Billing settings.');
      if (d > max && !over) throw new E.AppError(`The discount on ${it.name} is above the limit of ${max}%.`);
    }
    const bd = U.parseNum(billDiscount) || 0;
    if (Number.isNaN(bd) || bd < 0) throw new E.AppError('The bill discount must be zero or more.');
    if (bd && !b.billDiscount) throw new E.AppError('Bill discounts are turned off in Billing settings.');
    const gross = U.sum(lines, l => l.qty * l.price), off = U.sum(lines, l => l.qty * l.price * l.discPct / 100) + bd;
    if (bd > gross - (off - bd) + 0.005) throw new E.AppError('The bill discount is more than the bill.');
    if (gross && off / gross * 100 > max + 0.005 && !over) throw new E.AppError(`The total discount is above the limit of ${max}%.`);
    return gross ? off / gross : 0;                         // the share already given away
  }

  /** The agreed final amount, checked. Null when the worked-out total stands. */
  function readFinal(v, q, lines, given, d) {
    const n = U.parseNum(v); if (n === null) return null;
    if (Number.isNaN(n) || n <= 0) throw new E.AppError('The final amount must be more than zero.', { finalTotal: 'Enter an amount above zero.' });
    const f = M(n); if (f === q.totals.total) return null;
    if (!q.totals.total) throw new E.AppError('This bill is worth nothing, so its final amount cannot be changed. Change the discounts instead.');
    E.auth.need('billing.finalAmount');
    const max = +E.settings.get('billing').maxDiscount, cut = 1 - (1 - given) * (f / q.totals.total);
    if (f < q.totals.total && cut * 100 > max + 0.005 && !E.auth.can('billing.discountOverride')) throw new E.AppError(`With this final amount the discount is above the limit of ${max}%.`, { finalTotal: `The discount limit is ${max}%.` });
    const all = lines.map(l => itemOf(l).mrp); if (f > q.totals.total && all.every(m => m > 0)) {
      const top = quote({ lines: lines.map((l, i) => Object.assign({}, l, { price: all[i], discPct: 0 })), stateCode: d.stateCode, taxMode: d.taxMode }).totals.total;
      if (f > top + 0.005) throw new E.AppError(`The final amount cannot be above the MRP of these items, ${E.fmt.money(top)}.`, { finalTotal: `The MRP total is ${E.fmt.money(top)}.` });
    }
    return f;
  }

  const STORES = ['invoices', 'products', 'moves', 'payments', 'customers', 'drafts', 'materials', 'materialMoves', 'batches', 'pieces', 'pieceMoves'];
  /** Takes the lines out of stock, or puts them back. Lines for the same item are handled one after the other, so each sees what the last one left. */
  async function moveStock(t, lines, sign, type, { no, id, note, skipGone = false }) {
    const skipped = [];
    for (const l of lines) {
      const kind = kindOf(l), ref = { type, refNo: no, refId: id, note };
      if (kind === 'piece') { await E.glass.move(t, Object.assign({ pieceId: l.pieceId, delta: sign * l.pcs }, ref)); continue; }
      const store = kind === 'material' ? 'materials' : 'products', rec = await t.get(store, idOf(l));
      if (skipGone && (!rec || rec.deletedAt)) { skipped.push(l.name); continue; }
      if (kind === 'material' && sign < 0 && rec && !E.settings.get('inventory').allowNegative) {
        const held = E.production.reserved(await t.all('batches'), rec.id), free = U.fine(rec.quantity - held);
        if (E.stock.short(l.qty, free, rec.unitId)) throw new E.AppError(`Only ${E.fmt.qty(Math.max(0, free))} ${E.masters.name('units', rec.unitId)} of ${rec.name} can be billed.${held ? ' The rest is set aside for production.' : ''}`);
      }
      if (sign < 0) E.units.still(rec, l.uv || 0, l.name);
      const k = E.units.since(rec, l.uv);                  // goods that come back are counted in today's unit, whatever the bill was written in
      await E.stock.apply(t, Object.assign({ kind: store, itemId: idOf(l), delta: sign * (k === 1 ? l.qty : U.fine(l.qty * k)), rate: k === 1 ? l.price : U.fine(l.price / k, 2) }, ref, k === 1 ? {} : { note: [note, `${E.fmt.qty(l.qty)} ${l.unit} on ${no}`].filter(Boolean).join('. ') }));
    }
    return skipped;
  }

  /**
   * draft: { lines: [{ kind, productId | materialId | pieceId, qty, price, discPct, size?, pcs? }], customerId, customerName, customerPhone, saveCustomer,
   *          billDiscount, taxMode, finalTotal, finalReason, mode, received, ref, draftId?, replaces? }
   * draftId: the saved draft this bill was made from. It is removed in the same step, so one draft cannot be billed twice.
   * replaces: the saved bill this one corrects. That bill is cancelled in the same step, its stock goes back first and its payments move here.
   */
  async function createInvoice(draft) {
    E.auth.need('billing.create');
    const old = draft.replaces ? E.data.get('invoices', draft.replaces) : null; if (draft.replaces) { E.auth.need('sales.cancel'); assertOpen(old); }
    const lines = readLines(draft.lines), given0 = checkLines(lines, draft.billDiscount, old && old.lines); lines.forEach(l => { l.price = M(l.price); });
    const usual = taxModeOf({}), taxMode = taxModeOf(draft); if (taxMode !== usual && !(old && taxMode === (old.taxOn ? 'gst' : 'none'))) E.auth.need('billing.taxMode');
    let cust = draft.customerId ? E.data.get('customers', draft.customerId) : null, newCust = null;
    const typed = { name: U.clean(draft.customerName), phone: U.clean(draft.customerPhone) };
    if (typed.phone && !U.isPhone(typed.phone)) throw new E.AppError('Enter a valid phone number for the customer.', { customerPhone: 'Enter a valid phone number.' });
    if (!cust && draft.saveCustomer && typed.name) {
      E.auth.need('customers.edit');
      const f = E.parties.check('customers', typed); if (f.name) throw new E.AppError(f.name);
      cust = newCust = E.parties.record('customers', typed);
    }
    const base = { lines, billDiscount: U.parseNum(draft.billDiscount) || 0, stateCode: cust ? cust.stateCode : '', taxMode };
    let q = quote(base); const final = readFinal(draft.finalTotal, q, lines, given0, base); if (final !== null) q = quote(Object.assign(base, { finalTotal: final }));
    const total = q.totals.total, kept = old ? M(old.paid - old.refunded) : 0, owed = M(total - kept);
    const mode = draft.mode; if (!MODES.includes(mode)) throw new E.AppError('Choose how the customer is paying.');
    const given = U.parseNum(draft.received);
    if (Number.isNaN(given) || given < 0) throw new E.AppError('The amount received must be a number.');
    const now = owed <= 0 || mode === 'Credit' ? 0 : given === null ? owed : Math.min(M(given), owed), back = owed < 0 && mode !== 'Credit' ? -owed : 0;
    if (now < owed && !cust) throw new E.AppError(mode === 'Credit' ? 'Choose or save a customer before billing on credit.' : `The amount received is ${E.fmt.money(owed - now)} short. Collect the rest, or choose a customer to keep it as due.`);
    if (owed < 0 && !back && !cust) throw new E.AppError('Choose how the difference is paid back. Walk-in customers cannot keep a credit.');
    const me = E.auth.user(), co = E.settings.company(), b = E.settings.get('billing'), gst = taxMode === 'gst';
    return E.run(STORES, async t => {
      if (newCust) { await t.put('customers', newCust); await E.audit.write(t, 'Customer added', 'Customer', newCust.name, { entityId: newCust.id }); }
      if (draft.draftId) { const d = await t.get('drafts', draft.draftId); if (!d) throw new E.AppError('This draft was already billed or removed, so it was not billed again.'); await t.remove('drafts', d.id); }
      const no = await E.settings.nextNo(t, 'invoice'), id = U.uid();
      let cur = null; if (old) { cur = await t.get('invoices', old.id); assertOpen(cur); if (M(cur.paid - cur.refunded) !== kept) throw new E.AppError('A payment was recorded on this bill while you were changing it. Open it again.'); }
      const inv = {
        id, no, at: U.now(), date: U.isoDate(), companyVersionId: co.versionId, title: (!gst && E.tax.cfg().enabled && b.titleNoGst) || b.title, terms: b.terms, footer: b.footer, taxOn: gst, taxMode, interState: q.interState, inclusive: q.inclusive,
        customerId: cust ? cust.id : '', customer: cust ? E.parties.snapshot(cust) : { name: typed.name || 'Walk-in customer', phone: typed.phone, address: '', gstin: '', stateCode: '' },
        lines: q.lines.map(l => { const it = itemOf(l); return Object.assign({}, U.pick(l, ['kind', 'productId', 'materialId', 'pieceId', 'pieceNo', 'pcs', 'size', 'qty', 'uv', 'price', 'discPct', 'dims', 'taxRate', 'gross', 'disc', 'billDisc', 'adj', 'taxable', 'cgst', 'sgst', 'igst', 'tax', 'total']), { name: it.name, unit: it.unit, mrp: it.mrp, hsn: it.hsn, thickness: it.thickness, cost: it.cost, returned: 0 }, l.kind === 'piece' ? { returnedPcs: 0 } : {}); }),
        totals: q.totals, byRate: q.byRate, mode: owed > 0 || !cur ? mode : cur.mode, tendered: mode === 'Cash' && now ? Math.max(M(given ?? now), now) : now, ref: U.clean(draft.ref), paid: M((cur ? cur.paid : 0) + now), refunded: M((cur ? cur.refunded : 0) + back), returnedTotal: 0, by: me.name, byId: me.id,
      };
      if (final !== null) inv.finalReason = U.clean(draft.finalReason);
      if (cur) {
        inv.replaces = { id: cur.id, no: cur.no };
        await moveStock(t, cur.lines, 1, 'SALE_CANCEL', { no: cur.no, id: cur.id, note: `Changed to ${no}`, skipGone: true });
        for (const p of (await t.all('payments')).filter(p => p.refType === 'invoice' && p.refId === cur.id)) await t.put('payments', Object.assign({}, p, { refId: id, refNo: no, partyId: inv.customerId, partyName: inv.customer.name, note: [p.note, `Moved from ${cur.no}`].filter(Boolean).join('. ') }));
        await t.put('invoices', Object.assign({}, cur, { paid: 0, refunded: 0, cancelledAt: U.now(), cancelledBy: me.name, cancelReason: U.clean(draft.changeReason), replacedBy: { id, no } }));
        await E.audit.write(t, 'Bill changed', 'Invoice', `${cur.no} was cancelled and ${no} takes its place${U.clean(draft.changeReason) ? `. ${U.clean(draft.changeReason)}` : ''}`, { entityId: cur.id, changes: [{ field: 'total', from: String(cur.totals.total), to: String(total) }, { field: 'items', from: itemsText(cur.lines), to: itemsText(inv.lines) }] });
      }
      await moveStock(t, inv.lines, -1, 'SALE', { no, id, note: inv.customer.name });
      await t.put('invoices', inv);
      if (now > 0) await E.payments.write(t, { dir: 'in', partyType: 'customer', partyId: inv.customerId, partyName: inv.customer.name, refType: 'invoice', refId: id, refNo: no, amount: now, mode, ref: inv.ref });
      if (back > 0) await E.payments.write(t, { dir: 'out', partyType: 'customer', partyId: inv.customerId, partyName: inv.customer.name, refType: 'invoice', refId: id, refNo: no, amount: back, mode, ref: inv.ref, note: `Difference after changing ${cur.no}` });
      await E.audit.write(t, 'Bill saved', 'Invoice', `${no}, ${inv.customer.name}, ${U.plural(inv.lines.length, 'item')}, ${E.fmt.money(total)}, ${mode}${E.tax.cfg().enabled && !gst ? ', without GST' : ''}`, { entityId: id });
      if (final !== null) await E.audit.write(t, 'Final amount changed', 'Invoice', `${no}: ${E.fmt.money(q.totals.auto)} to ${E.fmt.money(total)}${inv.finalReason ? `. ${inv.finalReason}` : ''}`, { entityId: id, changes: [{ field: 'finalAmount', from: String(q.totals.auto), to: String(total) }] });
      return inv;
    });
  }
  const itemsText = lines => lines.map(l => `${l.name} x ${E.fmt.qty(l.qty)} ${l.unit}`).join('; ');

  /* ---------- cancelling ---------- */
  function assertOpen(inv) {
    if (!inv) throw new E.AppError('This invoice does not exist.');
    if (inv.cancelledAt) throw new E.AppError(`${inv.no} is already cancelled.`);
    if (inv.returnedTotal > 0 || inv.lines.some(l => l.returned > 0)) throw new E.AppError(`Goods were returned on ${inv.no}, so it can no longer be changed or cancelled. Record another return instead.`);
    if (inv.archivedAt) throw new E.AppError(`${inv.no} is archived. Bring it back first.`);
  }
  /** Cancels a saved bill: everything goes back into stock. The bill and its number stay on record. A blank refundMode keeps the money as customer credit. */
  async function cancelInvoice(id, { reason, refundMode } = {}) {
    E.auth.need('sales.cancel'); assertOpen(E.data.get('invoices', id)); const me = E.auth.user();
    return E.run(STORES, async t => {
      const inv = await t.get('invoices', id); assertOpen(inv); const kept = M(inv.paid - inv.refunded);
      if (kept > 0 && !refundMode && !inv.customerId) throw new E.AppError('Choose how the money is paid back. Walk-in customers cannot keep a credit.', { refundMode: 'Choose how the money is paid back.' });
      if (kept > 0 && refundMode && !E.payments.MODES.includes(refundMode)) throw new E.AppError('Choose the payment mode.');
      const skipped = await moveStock(t, inv.lines, 1, 'SALE_CANCEL', { no: inv.no, id, note: U.clean(reason), skipGone: true });
      if (kept > 0 && refundMode) await E.payments.write(t, { dir: 'out', partyType: 'customer', partyId: inv.customerId, partyName: inv.customer.name, refType: 'invoice', refId: id, refNo: inv.no, amount: kept, mode: refundMode, note: 'Bill cancelled' });
      const rec = Object.assign({}, inv, { cancelledAt: U.now(), cancelledBy: me.name, cancelReason: U.clean(reason), refunded: kept > 0 && refundMode ? M(inv.refunded + kept) : inv.refunded, notRestocked: skipped });
      await t.put('invoices', rec);
      await E.audit.write(t, 'Bill cancelled', 'Invoice', `${inv.no}, ${inv.customer.name}, ${E.fmt.money(inv.totals.total)}${U.clean(reason) ? `. ${U.clean(reason)}` : ''}${skipped.length ? `. Deleted from the master, so not put back: ${skipped.join(', ')}` : ''}`, { entityId: id });
      return rec;
    });
  }

  const balance = inv => M((inv.cancelledAt ? 0 : inv.totals.total - inv.returnedTotal) - inv.paid + inv.refunded);
  const statusOf = inv => (inv.cancelledAt ? 'cancelled' : inv.returnedTotal >= inv.totals.total && inv.totals.total > 0 ? 'returned' : balance(inv) > 0 ? (inv.paid > 0 ? 'part' : 'due') : balance(inv) < 0 ? 'credit' : 'paid');
  const list = () => E.archive.seen('invoices').sort((a, b) => b.at - a.at);
  /** Bills that count as sales: everything except cancelled ones. */
  const live = () => list().filter(i => !i.cancelledAt);

  /* ---------- drafts ---------- */
  /** Keeps a bill to finish later, on this or another device. Nothing is sold: stock, payments and reports do not change. */
  async function saveDraft(id, d) {
    E.auth.need('billing.create');
    const lines = (d.lines || []).map(l => { const it = itemOf(l); return Object.assign(it && it.uv ? { uv: it.uv } : {}, U.pick(l, ['key', 'kind', 'productId', 'materialId', 'pieceId', 'pcs', 'size', 'qty', 'uv', 'price', 'discPct', 'dims']), { name: it ? it.name : l.name || '' }); });
    if (!lines.length) throw new E.AppError('Add at least one item before saving a draft.');
    const total = quote({ lines: lines.filter(itemOf), billDiscount: U.parseNum(d.billDiscount) || 0, taxMode: d.taxMode }).totals.total, me = E.auth.user();
    return E.run(['drafts'], async t => {
      const old = id ? await t.get('drafts', id) : null; if (id && !old) throw new E.AppError('This draft was already billed or removed.');
      const rec = Object.assign({}, old || { id: U.uid(), no: await E.settings.nextNo(t, 'draft'), createdAt: U.now(), by: me.name }, U.pick(d, ['customerId', 'customerPhone', 'saveCustomer', 'billDiscount', 'taxMode', 'finalTotal', 'finalReason', 'mode', 'ref']), { customerName: U.clean(d.customerName), lines, total: U.parseNum(d.finalTotal) || total, at: U.now(), updatedBy: me.name });
      await t.put('drafts', rec); await E.audit.write(t, old ? 'Draft bill changed' : 'Draft bill saved', 'Draft bill', `${rec.no}, ${rec.customerName || 'Walk-in customer'}, ${U.plural(lines.length, 'item')}`, { entityId: rec.id });
      return rec;
    });
  }
  async function removeDraft(id) {
    E.auth.need('billing.create');
    await E.run(['drafts'], async t => { const d = await t.get('drafts', id); if (!d) throw new E.AppError('This draft was already billed or removed.'); await t.remove('drafts', id); await E.audit.write(t, 'Draft bill removed', 'Draft bill', d.no, { entityId: id }); });
  }

  /* ---------- returns ---------- */
  /* Cut glass comes back as whole pieces, everything else by quantity. */
  const soldOf = l => (kindOf(l) === 'piece' ? l.pcs : l.qty), backOf = l => (kindOf(l) === 'piece' ? l.returnedPcs || 0 : l.returned), leftOf = l => U.qty(soldOf(l) - backOf(l)), unitOf = l => (kindOf(l) === 'piece' ? 'pieces' : l.unit);
  const areaBack = (l, q) => (kindOf(l) === 'piece' ? U.qty(U.qty(l.qty * (backOf(l) + q) / l.pcs) - l.returned) : q);
  /** What a return is worth, before saving it. qtys: { lineIndex: quantity } */
  function quoteReturn(inv, qtys) {
    const lines = [];
    inv.lines.forEach((l, i) => { const q = +qtys[i] || 0; if (q > 0) lines.push(Object.assign({ i }, U.pick(l, ['kind', 'productId', 'materialId', 'pieceId', 'pieceNo', 'name', 'unit', 'uv', 'price', 'taxRate', 'cost', 'hsn']), { qty: areaBack(l, q) }, kindOf(l) === 'piece' ? { pcs: q } : {}, E.tax.share(Object.assign({}, l, { qty: soldOf(l) }), backOf(l), q))); });
    const all = inv.lines.every((l, i) => U.qty(backOf(l) + (+qtys[i] || 0)) >= soldOf(l));
    const t = {}; for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'tax']) t[k] = M(U.sum(lines, l => l[k]));
    t.round = all ? M(inv.totals.total - inv.returnedTotal - t.taxable - t.tax) : 0;
    t.total = M(t.taxable + t.tax + t.round);
    return { lines, totals: t, refund: Math.max(0, M(t.total - Math.max(0, balance(inv)))) };
  }
  /** input: { qtys, restock, reason, refundMode } - a blank refundMode keeps the amount as customer credit. */
  async function createReturn(invoiceId, { qtys, restock = true, reason, refundMode }) {
    E.auth.need('sales.return');
    const me = E.auth.user();
    return E.run(['salesReturns', ...STORES], async t => {
      const inv = await t.get('invoices', invoiceId); if (!inv) throw new E.AppError('This invoice does not exist.');
      if (inv.cancelledAt) throw new E.AppError(`${inv.no} was cancelled, so nothing can be returned on it.`);
      inv.lines.forEach((l, i) => {
        const v = U.parseNum(qtys[i]), left = leftOf(l); if (v === null) return;
        if (Number.isNaN(v) || v < 0 || (kindOf(l) === 'piece' && !Number.isInteger(v))) throw new E.AppError(`Enter a valid quantity for ${l.name}.`);
        if (v > left) throw new E.AppError(`Only ${E.fmt.qty(left)} ${unitOf(l)} of ${l.name} can be returned.`);
      });
      const q = quoteReturn(inv, qtys); if (!q.lines.length) throw new E.AppError('Enter the quantity being returned.');
      if (q.refund > 0 && !refundMode && !inv.customerId) throw new E.AppError('Choose how the refund is paid. Walk-in customers cannot keep a credit.');
      const no = await E.settings.nextNo(t, 'salesReturn'), id = U.uid();
      const rec = { id, no, at: U.now(), date: U.isoDate(), companyVersionId: E.settings.company().versionId, invoiceId, invoiceNo: inv.no, invoiceDate: inv.date, customerId: inv.customerId, customer: inv.customer, interState: inv.interState, taxOn: inv.taxOn,
        lines: q.lines, totals: q.totals, restock, reason: U.clean(reason), refund: refundMode ? q.refund : 0, refundMode: refundMode || '', by: me.name };
      if (restock) {
        for (const l of q.lines) if (kindOf(l) !== 'piece') { const p = await t.get(kindOf(l) === 'material' ? 'materials' : 'products', idOf(l)); if (!p || p.deletedAt) throw new E.AppError(`${l.name} has been deleted from the Product Master, so it cannot go back into stock. Untick “Put back into stock” to continue.`); }
        await moveStock(t, q.lines, 1, 'SALE_RETURN', { no, id, note: [inv.no, rec.reason].filter(Boolean).join('. ') });
      }
      await t.put('salesReturns', rec);
      if (rec.refund > 0) await E.payments.write(t, { dir: 'out', partyType: 'customer', partyId: inv.customerId, partyName: inv.customer.name, refType: 'salesReturn', refId: id, refNo: no, amount: rec.refund, mode: refundMode, note: `Refund for ${inv.no}` });
      await t.put('invoices', Object.assign({}, inv, { archivedAt: undefined, lines: inv.lines.map((l, i) => { const n = U.parseNum(qtys[i]) || 0; return Object.assign({}, l, { returned: U.qty(l.returned + areaBack(l, n)) }, kindOf(l) === 'piece' ? { returnedPcs: (l.returnedPcs || 0) + n } : {}); }), returnedTotal: M(inv.returnedTotal + q.totals.total), refunded: M(inv.refunded + rec.refund) }));
      await E.audit.write(t, 'Sales return saved', 'Sales return', `${no} for ${inv.no}, ${E.fmt.money(q.totals.total)}${restock ? ', back in stock' : ', not restocked'}`, { entityId: id });
      return rec;
    });
  }

  E.sales = { MODES, KINDS, priceOf, kindOf, idOf, itemOf, holder, inUnitNow, taxModeOf, quote, createInvoice, cancelInvoice, balance, statusOf, list, live, saveDraft, removeDraft, drafts: () => E.data.list('drafts').sort((a, b) => b.at - a.at), quoteReturn, createReturn, soldOf, backOf, leftOf, unitOf,
    STATUS: { paid: ['Paid', 'ok'], part: ['Part paid', 'warn'], due: ['Not paid', 'bad'], returned: ['Returned', ''], credit: ['Customer credit', 'info'], cancelled: ['Cancelled', ''] } };
})(window.ERP);
