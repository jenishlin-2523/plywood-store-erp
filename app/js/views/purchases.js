/* Purchase orders, goods receipts and purchase returns. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p), M = U.money;
  const tabs = on => [['Orders', 'orders'], ['Still to come', 'pending'], ['Goods receipts', 'receipts'], ['Returns', 'returns']].map(([label, k], i) => ({ label, href: `#/purchases/${k}`, on: on === i }));
  const get = (store, id, what) => { const d = E.data.get(store, id); if (!d) throw new E.AppError(`This ${what} does not exist.`); return d; };
  const showPaper = (root, paper) => root.append(ui.node(`<section class="panel preview" id="paper">${E.docs.html(paper)}</section>`));
  const paperActions = paper => [{ id: 'pdf', label: 'Download PDF', onClick: () => ui.run(() => E.pdf.savePaper(paper)) }, { id: 'print', label: 'Print', primary: true, onClick: () => E.docs.print(paper) }];
  const taxOn = () => E.tax.cfg().enabled, rateOpts = () => { const r = [...new Map(E.tax.rates().map(x => [+x.rate, { value: +x.rate, label: F.pct(x.rate) }])).values()]; return r.some(x => x.value === 0) ? r : [{ value: 0, label: '0%' }, ...r]; };

  /**
   * Product lines with quantity, price and tax. fixed: lines come from an order, so products cannot be changed.
   * Line: { productId, qty, price, taxRate, left?, poLine? }. charges: [{ name, amount, taxRate }] such as transport, changed in place.
   */
  function lineEditor({ lines, charges = [], fixed = false, supplier, onChange }) {
    const el = ui.node(`<section class="panel"><div class="lines"><table><thead><tr><th style="min-width:260px">Product</th>${fixed ? '<th class="num">Still to come</th>' : ''}<th class="num" style="width:120px">Quantity</th><th>Unit</th><th class="num" style="width:130px">Price before tax</th>${taxOn() ? '<th style="width:105px">GST</th>' : ''}<th class="num" style="width:130px">Amount</th>${fixed ? '' : '<th style="width:44px"></th>'}</tr></thead><tbody></tbody></table></div><div class="pad cols"><div class="charges"><div class="toolbar">${fixed ? '' : '<button type="button" class="btn" data-add>Add product</button>'}<button type="button" class="btn" data-charge>Add charge</button></div><div data-charges></div></div><dl class="totals"></dl></div></section>`), body = $('tbody', el), extra = $('[data-charges]', el);
    const drawCharges = focus => {
      extra.innerHTML = ''; extra.hidden = !charges.length;
      charges.forEach((c, i) => {
        const row = ui.node(`<div class="charge" data-c="${i}"><i data-slot="n"></i><input type="text" inputmode="decimal" class="num" data-a aria-label="Amount of charge ${i + 1}" placeholder="Amount" autocomplete="off" value="${esc(c.amount)}">${taxOn() ? '<i data-slot="t"></i>' : ''}<button type="button" class="btn icon sm" data-rmc aria-label="Remove charge">${ui.icon('x')}</button></div>`);
        ui.fill(row, { n: ui.combo({ label: `Charge ${i + 1}`, value: c.name, placeholder: 'Such as transport', options: ['Transport', 'Loading and unloading', 'Packing', 'Insurance', 'Other charges'], onChange: v => { c.name = v; total(); if (onChange) onChange(); } }), t: ui.combo({ label: `GST on charge ${i + 1}`, strict: true, clear: false, value: +c.taxRate || 0, options: rateOpts(), onChange: v => { c.taxRate = v; total(); if (onChange) onChange(); } }) });
        extra.append(row);
      });
      total(); if (focus) { const f = $('.charge:last-child input', extra); if (f) f.focus(); }
    };
    const total = () => {
      const q = E.purchases.quote(lines, supplier(), charges), t = q.totals;
      ui.$$('tr[data-i]', body).forEach((tr, i) => { $('[data-amt]', tr).textContent = F.amount(q.lines[i].taxable); if (fixed) tr.classList.toggle('over', E.stock.short(U.parseNum(lines[i].qty), lines[i].left, (E.data.get('products', lines[i].productId) || {}).unitId)); });
      $('.totals', el).innerHTML = `${t.charges ? `<div><dt>Goods</dt><dd>${F.money(t.goods)}</dd></div>${q.charges.map(c => `<div><dt>${esc(c.name)}</dt><dd>${F.money(c.taxable)}</dd></div>`).join('')}` : ''}${t.tax ? `<div><dt>Taxable</dt><dd>${F.money(t.taxable)}</dd></div>${q.interState ? `<div><dt>IGST</dt><dd>${F.money(t.igst)}</dd></div>` : `<div><dt>CGST</dt><dd>${F.money(t.cgst)}</dd></div><div><dt>SGST</dt><dd>${F.money(t.sgst)}</dd></div>`}` : ''}<div class="strong"><dt>Total</dt><dd id="docTotal">${F.money(t.total)}</dd></div>`;
    };
    const draw = focus => {
      body.innerHTML = '';
      lines.forEach((l, i) => {
        const p = l.productId && E.products.get(l.productId);
        const tr = ui.node(`<table><tbody><tr data-i="${i}"><td>${fixed ? `<b dir="auto">${esc(p.name)}</b><br>${ui.rack(p.rack)}` : '<i data-slot="p"></i>'}</td>${fixed ? `<td class="num">${F.qty(l.left)}</td>` : ''}<td><input type="text" inputmode="decimal" class="num" data-f="qty" aria-label="Quantity" autocomplete="off" value="${esc(l.qty)}"></td><td>${p ? esc(p.unit) : ''}</td><td><input type="text" inputmode="decimal" class="num" data-f="price" aria-label="Price" autocomplete="off" value="${esc(l.price)}"></td>${taxOn() ? '<td><i data-slot="t"></i></td>' : ''}<td class="num"><b data-amt></b></td>${fixed ? '' : `<td><button type="button" class="btn icon sm" data-rm aria-label="Remove line">${ui.icon('x')}</button></td>`}</tr></tbody></table>`).querySelector('tr');
        if (!fixed) ui.fill(tr, { p: E.views.productPicker({ label: 'Product', value: l.productId || '', onChange: v => {
          const x = v && E.products.get(v), same = lines.findIndex((o, j) => j !== i && o.productId === v);
          if (x && same >= 0) { ui.toast(`${x.name} is already on line ${same + 1}. Change its quantity there.`, 'bad'); l.productId = ''; draw(i); return; }
          l.productId = v; delete l.was; if (x) { l.uv = E.units.turn(x); l.price = U.money(x.purchasePrice) || ''; l.taxRate = E.tax.rateFor(x); } if (onChange) onChange(); draw(); const q = $(`tr[data-i="${i}"] [data-f=qty]`, body); if (q && v) { q.focus(); q.select(); }
        } }) });
        if (taxOn()) ui.fill(tr, { t: ui.combo({ label: 'GST rate', strict: true, clear: false, value: +l.taxRate || 0, options: rateOpts(), onChange: v => { l.taxRate = v; total(); if (onChange) onChange(); } }) });
        body.append(tr);
      });
      total(); if (focus !== undefined) { const f = $(`tr[data-i="${focus}"] input`, body); if (f) f.focus(); }
    };
    const add = () => { lines.push({ productId: '', qty: '', price: '', taxRate: 0 }); draw(lines.length - 1); };
    el.addEventListener('input', e => { if (e.target.dataset.a !== undefined) { charges[+e.target.closest('.charge').dataset.c].amount = e.target.value; total(); if (onChange) onChange(); return; } const f = e.target.dataset.f; if (!f) return; lines[+e.target.closest('tr').dataset.i][f] = e.target.value; total(); if (onChange) onChange(); });
    el.addEventListener('click', e => { if (e.target.closest('[data-add]')) add(); if (e.target.closest('[data-charge]')) { charges.push({ name: '', amount: '', taxRate: 0 }); drawCharges(true); } const gone = e.target.closest('[data-rmc]'); if (gone) { charges.splice(+gone.closest('.charge').dataset.c, 1); if (onChange) onChange(); drawCharges(); } const r = e.target.closest('[data-rm]'); if (r) { lines.splice(+r.closest('tr').dataset.i, 1); if (!lines.length) lines.push({ productId: '', qty: '', price: '', taxRate: 0 }); if (onChange) onChange(); draw(); } });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.f === 'price' && !fixed && +e.target.closest('tr').dataset.i === lines.length - 1) { e.preventDefault(); add(); } });
    draw(); drawCharges(); return { el, draw, total };
  }
  /** A saved line as the form shows it: rounded, and knowing the unit it is in. An untouched number keeps its exact value when saved. */
  const formLine = l => ({ productId: l.productId, qty: U.qty(l.qty), price: U.money(l.price), taxRate: l.taxRate, was: U.pick(l, ['qty', 'price']), uv: E.units.turn(E.data.get('products', l.productId)) });
  const supplierField = (value, onChange, disabled) => ({ name: 'supplier', label: 'Supplier', type: 'combo', strict: true, value, disabled, placeholder: 'Type a supplier name', options: () => E.parties.active('suppliers').map(s => ({ value: s.id, label: s.name, hint: s.phone })), onChange, hint: E.parties.active('suppliers').length ? '' : 'No suppliers yet. You can add them under Suppliers.' });

  /* ---------- orders ---------- */
  E.route('purchases/orders', root => {
    const f = { q: '', st: '' };
    E.page({ title: 'Purchases', tabs: tabs(0), refresh: () => table.draw(), actions: [can('purchases.receive') && { label: 'Receive goods', href: '#/purchases/receipts/new' }, can('purchases.order') && { id: 'add', label: 'New purchase order', primary: true, href: '#/purchases/orders/new' }] });
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="s"></i><i data-slot="a"></i></div>'), old = E.views.archived('purchaseOrders', () => table.reset());
    ui.fill(bar, { a: old, q: ui.search({ placeholder: 'Search order no., supplier or reference', onChange: v => { f.q = U.key(v); table.reset(); } }), s: ui.combo({ label: 'Status', strict: true, clear: false, value: '', options: E.views.statusOptions(E.purchases.PO_STATUS, 'Any status'), onChange: v => { f.st = v; table.reset(); } }) });
    const got = o => U.sum(o.lines, l => Math.min(1, l.received / l.qty)) / o.lines.length * 100;
    const table = ui.table({ id: 'po', rows: () => E.purchases.orders().filter(o => old.shows(o) && (!f.st || o.status === f.st) && (!f.q || `${o.no} ${o.supplier.name} ${o.ref || ''}`.toLowerCase().includes(f.q))), onOpen: o => E.router.go(`#/purchases/orders/${o.id}`), columns: [{ key: 'no', label: 'Order', width: 120 }, { key: 'date', label: 'Date', width: 120, text: o => F.date(o.date) }, { key: 's', label: 'Supplier', text: o => o.supplier.name }, { key: 'expected', label: 'Expected', width: 120, text: o => F.date(o.expected) }, { key: 'n', label: 'Items', num: true, width: 80, sort: o => o.lines.length, text: o => o.lines.length }, { key: 'got', label: 'Received', num: true, width: 100, sort: got, text: o => F.num(got(o)) + '%' }, { key: 't', label: 'Total', num: true, width: 130, sort: o => o.totals.total, text: o => F.money(o.totals.total) }, { key: 'status', label: 'Status', width: 140, html: o => ui.pill(E.purchases.PO_STATUS[o.status]) }],
      empty: () => (E.data.count('purchaseOrders') ? ui.empty('No orders match', 'Change the search or status.') : ui.empty('No purchase orders yet', 'An order does not change stock. Stock goes up when you receive the goods.')) });
    root.append(bar, table.el);
  }, { perm: 'purchases.view', nav: 'purchases' });

  /* ---------- goods ordered but not yet received, product by product ---------- */
  E.route('purchases/pending', root => {
    let q = ''; E.page({ title: 'Purchases', tabs: tabs(1), refresh: () => table.draw(), actions: [can('purchases.receive') && { label: 'Receive goods', primary: true, href: '#/purchases/receipts/new' }] });
    const late = x => x.order.expected && x.order.expected < U.isoDate(), bar = ui.node('<div class="toolbar"><i data-slot="q"></i></div>'); ui.fill(bar, { q: ui.search({ placeholder: 'Search product, order or supplier', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => E.purchases.pending().map(x => Object.assign({ id: `${x.order.id}:${x.i}` }, x)).filter(x => !q || `${x.line.name} ${x.line.code} ${x.order.no} ${x.order.supplier.name}`.toLowerCase().includes(q)), onOpen: x => E.router.go(`#/purchases/orders/${x.order.id}`), columns: [{ key: 'name', label: 'Product', sort: x => x.line.name, text: x => x.line.name }, { key: 'code', label: 'Code', width: 130, sort: x => x.line.code, text: x => x.line.code }, { key: 'no', label: 'Order', width: 110, sort: x => x.order.no, text: x => x.order.no }, { key: 's', label: 'Supplier', width: 190, text: x => x.order.supplier.name }, { key: 'exp', label: 'Expected', width: 150, sort: x => x.order.expected, html: x => `${esc(F.date(x.order.expected))}${late(x) ? ` ${ui.pill(['Late', 'bad'])}` : ''}` }, { key: 'ordered', label: 'Ordered', num: true, width: 110, text: x => `${F.qty(x.ordered)} ${x.line.unit}` }, { key: 'received', label: 'Received', num: true, width: 95, text: x => F.qty(x.received) }, { key: 'pending', label: 'Pending', num: true, width: 95, text: x => F.qty(x.pending) }],
      empty: () => (q ? ui.empty('Nothing matches', 'Try another search.') : ui.empty('Nothing is pending', 'Goods that are ordered but not yet received are listed here.')) });
    root.append(bar, table.el);
  }, { perm: 'purchases.view', nav: 'purchases' });

  function orderForm(root, old, supplierId = '') {
    const back = old ? `#/purchases/orders/${old.id}` : '#/purchases/orders';
    const lines = old ? old.lines.map(formLine) : [{ productId: '', qty: '', price: '', taxRate: 0 }], charges = old ? (old.charges || []).map(c => U.pick(c, ['name', 'amount', 'taxRate'])) : [];
    const form = ui.form([supplierField(old ? old.supplierId : supplierId, () => ed.total()), { name: 'date', label: 'Order date', type: 'date', value: old ? old.date : U.isoDate(), max: U.isoDate() }, { name: 'expected', label: 'Expected by', type: 'date', value: old ? old.expected : '' }, { name: 'ref', label: 'Supplier reference', value: old && old.ref, hint: 'Quotation or invoice number' }, { name: 'note', label: 'Note to supplier', type: 'area', rows: 2, value: old && old.note, span: 2 }], { cols: 3 });
    const ed = lineEditor({ lines, charges, supplier: () => E.data.get('suppliers', form.get('supplier')), onChange: () => form.touch() });
    const save = (b, place) => ui.run(async () => { const d = form.read(); if (d.expected === 'invalid') throw new E.AppError('Enter a valid expected date.', { expected: 'Enter a valid date.' }); const o = await E.purchases.saveOrder(old && old.id, Object.assign(d, { supplierId: d.supplier, lines, charges, baseRev: old ? old.rev || 0 : undefined }), { place }); form.clean(); ui.toast(`${o.no} saved${place ? '' : ' as a draft'}`, 'ok'); E.router.go(`#/purchases/orders/${o.id}`); }, { form, button: b });
    E.page({ title: old ? `Edit ${old.no}` : 'New purchase order', back, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, (!old || old.status === 'draft') && { id: 'draft', label: 'Save as draft', onClick: b => save(b, false) }, { id: 'save', label: 'Save order', primary: true, onClick: b => save(b, true) }] });
    const p = ui.node('<section class="panel"><div class="pad"></div></section>'); p.firstElementChild.append(form.el); root.append(p, ed.el);
  }
  E.route('purchases/orders/new', root => orderForm(root, null), { perm: 'purchases.order', nav: 'purchases' });
  E.route('purchases/orders/new/:supplier', (root, { supplier }) => orderForm(root, null, supplier), { perm: 'purchases.order', nav: 'purchases' });
  E.route('purchases/orders/:id/edit', (root, { id }) => orderForm(root, get('purchaseOrders', id, 'order')), { perm: 'purchases.order', nav: 'purchases' });
  E.route('purchases/orders/:id', (root, { id }) => {
    const o = get('purchaseOrders', id, 'order'), paper = E.docs.order(o), live = ['open', 'part'].includes(o.status), part = o.status === 'part';
    const end = async () => { if (await ui.confirm({ title: part ? `Close ${o.no}?` : `Cancel ${o.no}?`, message: part ? 'The goods not yet received will no longer be expected. What you already received stays in stock.' : 'The order will be marked as cancelled. Stock is not affected.', ok: part ? 'Close order' : 'Cancel order', danger: true })) ui.run(async () => { await E.purchases.endOrder(id); ui.toast(part ? 'Order closed' : 'Order cancelled', 'ok'); E.router.refresh(); }); };
    E.page({ title: o.no, sub: `${o.supplier.name}, ${F.date(o.date)}`, back: '#/purchases/orders', refresh: () => E.router.refresh(), actions: [can('purchases.order') && ['draft', 'open', 'part'].includes(o.status) && { id: 'end', label: part ? 'Close order' : 'Cancel order', danger: true, onClick: end }, can('purchases.order') && ['draft', 'open'].includes(o.status) && { id: 'edit', label: 'Edit', href: `#/purchases/orders/${id}/edit` }, can('purchases.receive') && live && { id: 'receive', label: 'Receive goods', href: `#/purchases/receipts/new/${id}` }, ...paperActions(paper)] });
    const grns = E.purchases.receipts().filter(g => g.poId === id);
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Status', ui.pill(E.purchases.PO_STATUS[o.status]), true], ['Total', F.money(o.totals.total)], ['Expected by', F.date(o.expected)], ['Supplier reference', o.ref], ['Items fully received', `${o.lines.filter(E.purchases.isIn).length} of ${o.lines.length}`], ['Receipts', grns.map(g => `<a href="#/purchases/receipts/${g.id}">${esc(g.no)}</a>`).join(', ') || 'None yet', true], ['Created by', o.by]])}</div></section>`)); const set = E.views.archivedNote('purchaseOrders', o); if (set) root.append(set);
    root.append(ui.table({ grow: false, pager: false, rows: () => o.lines.map((l, i) => Object.assign({ id: i }, l)), columns: [{ key: 'name', label: 'Product' }, { key: 'code', label: 'Code', width: 140 }, { key: 'qty', label: 'Ordered', num: true, width: 120, text: l => `${F.qty(l.qty)} ${l.unit}` }, { key: 'received', label: 'Received', num: true, width: 110, text: l => F.qty(l.received) }, { key: 'left', label: 'Still to come', num: true, width: 120, sort: l => l.qty - l.received, text: l => F.qty(E.purchases.isIn(l) ? 0 : E.purchases.leftOf(l)) }, { key: 'price', label: 'Price', num: true, width: 120, text: l => F.amount(l.price) }, { key: 'total', label: 'Total', num: true, width: 130, text: l => F.amount(l.total) }] }).el);
    showPaper(root, paper);
  }, { perm: 'purchases.view', nav: 'purchases' });

  /* ---------- goods receipts ---------- */
  E.route('purchases/receipts', root => {
    const f = { q: '', st: '' };
    E.page({ title: 'Purchases', tabs: tabs(2), refresh: () => table.draw(), actions: [can('purchases.receive') && { id: 'add', label: 'Receive goods', primary: true, href: '#/purchases/receipts/new' }] });
    const period = ui.period({ value: 'month', onChange: () => table.reset() }), bar = ui.node('<div class="toolbar"><i data-slot="p"></i><i data-slot="s"></i><i data-slot="q"></i><i data-slot="a"></i></div>'), old = E.views.archived('grns', () => table.reset());
    ui.fill(bar, { a: old, p: period, s: ui.combo({ label: 'Payment status', strict: true, clear: false, value: '', options: E.views.statusOptions(E.purchases.PAY_STATUS, 'Any payment status'), onChange: v => { f.st = v; table.reset(); } }), q: ui.search({ placeholder: 'GRN, supplier or bill no.', onChange: v => { f.q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => E.purchases.receipts().filter(g => old.shows(g) && E.views.inPeriod(period, g.date) && (!f.st || E.purchases.statusOf(g) === f.st) && (!f.q || `${g.no} ${g.supplier.name} ${g.billNo} ${g.poNo}`.toLowerCase().includes(f.q))), sort: { key: 'date', dir: 'desc' }, onOpen: g => E.router.go(`#/purchases/receipts/${g.id}`), columns: [{ key: 'no', label: 'GRN', width: 120 }, { key: 'date', label: 'Date', width: 120, text: g => F.date(g.date) }, { key: 's', label: 'Supplier', text: g => g.supplier.name }, { key: 'billNo', label: 'Supplier bill', width: 140 }, { key: 'poNo', label: 'Order', width: 110 }, { key: 'total', label: 'Total', num: true, width: 130, sort: g => g.totals.total, text: g => F.money(g.totals.total) }, { key: 'b', label: 'Balance', num: true, width: 130, sort: E.purchases.balance, text: g => F.money(E.purchases.balance(g)) }, { key: 'st', label: 'Payment', width: 140, sort: E.purchases.statusOf, html: g => ui.pill(E.purchases.PAY_STATUS[E.purchases.statusOf(g)]) }],
      totals: l => ({ total: F.money(U.sum(l, g => g.totals.total)), b: F.money(U.sum(l, E.purchases.balance)) }), empty: () => (E.data.count('grns') ? ui.empty('No receipts match', 'Change the dates or filters.') : ui.empty('No goods receipts yet', 'Receive goods against an order, or directly from a supplier bill.')) });
    root.append(bar, table.el);
  }, { perm: 'purchases.view', nav: 'purchases' });

  function receiptForm(root, po) {
    const fromPo = o => o.lines.map((l, i) => [l, Object.assign(formLine(Object.assign({}, l, { qty: E.purchases.leftOf(l) })), { left: E.purchases.leftOf(l), poLine: i })]).filter(([l]) => !E.purchases.isIn(l)).map(x => x[1]);
    const lines = po ? fromPo(po) : [{ productId: '', qty: '', price: '', taxRate: 0 }], back = po ? `#/purchases/orders/${po.id}` : '#/purchases/receipts', open = E.purchases.orders().filter(o => ['open', 'part'].includes(o.status));
    /* Charges agreed on the order are offered on its first receipt only, so that they are not entered twice. */
    const charges = po && po.status === 'open' ? (po.charges || []).map(c => U.pick(c, ['name', 'amount', 'taxRate'])) : [];
    const form = ui.form([
      { name: 'po', label: 'Purchase order', type: 'combo', strict: true, clear: false, value: po ? po.id : '', options: [{ value: '', label: 'No order, direct receipt' }, ...open.map(o => ({ value: o.id, label: o.no, hint: o.supplier.name }))], onChange: v => { form.clean(); E.router.go(`#/purchases/receipts/new${v ? `/${v}` : ''}`); } }, supplierField(po ? po.supplierId : '', () => ed.total(), !!po), { name: 'date', label: 'Received on', type: 'date', value: U.isoDate(), max: U.isoDate() },
      { name: 'billNo', label: 'Supplier bill no.' }, { name: 'billDate', label: 'Supplier bill date', type: 'date', value: '', max: U.isoDate() }, { name: 'note', label: 'Note' }, can('products.costEdit') && { name: 'updateCost', label: 'Save these prices as the Purchase price in the Product Master', type: 'check', value: E.settings.get('inventory').updateCostOnReceipt, span: 3 }], { cols: 3 });
    const ed = lineEditor({ lines, charges, fixed: !!po, supplier: () => E.data.get('suppliers', form.get('supplier')), onChange: () => form.touch() });
    const save = b => ui.run(async () => { const d = form.read(); if (d.billDate === 'invalid') throw new E.AppError('Enter a valid bill date.', { billDate: 'Enter today or an earlier date.' }); const g = await E.purchases.createReceipt(Object.assign(d, { poId: po ? po.id : '', supplierId: d.supplier, lines, charges, updateCost: !!d.updateCost })); form.clean(); ui.toast(`${g.no} saved. Stock has been updated.`, 'ok'); E.router.go(`#/purchases/receipts/${g.id}`); }, { form, button: b });
    E.page({ title: 'Receive goods', sub: po ? `Against ${po.no}. Reduce a quantity if only part has arrived.` : 'Stock goes up when you save', back, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, { id: 'save', label: 'Save receipt', primary: true, onClick: save }] });
    const p = ui.node('<section class="panel"><div class="pad"></div></section>'); p.firstElementChild.append(form.el); root.append(p, ed.el);
  }
  E.route('purchases/receipts/new', root => receiptForm(root, null), { perm: 'purchases.receive', nav: 'purchases' });
  E.route('purchases/receipts/new/:po', (root, { po }) => { const o = get('purchaseOrders', po, 'order'); if (!['open', 'part'].includes(o.status)) throw new E.AppError(`${o.no} is not open for receiving.`); receiptForm(root, o); }, { perm: 'purchases.receive', nav: 'purchases' });
  E.route('purchases/receipts/:id', (root, { id }) => {
    const g = get('grns', id, 'receipt'), bal = E.purchases.balance(g), paper = E.docs.receipt(g), rets = E.purchases.returns().filter(r => r.grnId === id);
    E.page({ title: g.no, sub: `${g.supplier.name}, ${F.date(g.date)}`, back: '#/purchases/receipts', refresh: () => E.router.refresh(), actions: [can('purchases.return') && g.lines.some(l => l.returned < l.qty) && { id: 'return', label: 'Return items', href: `#/purchases/receipts/${id}/return` }, can('payments.record') && bal !== 0 && { id: 'pay', label: bal > 0 ? 'Record payment' : 'Record refund', onClick: () => E.views.pay('grn', g) }, ...paperActions(paper)] });
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Payment', ui.pill(E.purchases.PAY_STATUS[E.purchases.statusOf(g)]), true], ['Total', F.money(g.totals.total)], ['Paid', F.money(g.paid)], g.returnedTotal && ['Returned', F.money(g.returnedTotal)], ['Balance', F.money(bal)], ['Order', g.poId ? `<a href="#/purchases/orders/${g.poId}">${esc(g.poNo)}</a>` : 'Direct receipt', true], rets.length && ['Returns', rets.map(r => `<a href="#/purchases/returns/${r.id}">${esc(r.no)}</a>`).join(', '), true], ['Supplier bill', [g.billNo, F.date(g.billDate)].filter(Boolean).join(', ')], (g.charges || []).length && ['Charges', g.charges.map(c => `${c.name} ${F.money(c.amount)}`).join(', ')], ['Received by', g.by]])}</div></section>`)); const set = E.views.archivedNote('grns', g); if (set) root.append(set);
    root.append(ui.table({ grow: false, pager: false, rows: () => g.lines.map((l, i) => Object.assign({ id: i }, l)), columns: [{ key: 'name', label: 'Product' }, { key: 'rack', label: 'Put on rack', width: 120, html: l => ui.rack(l.rack) }, { key: 'code', label: 'Code', width: 140 }, { key: 'qty', label: 'Received', num: true, width: 130, text: l => `${F.qty(l.qty)} ${l.unit}` }, { key: 'returned', label: 'Returned', num: true, width: 100, text: l => F.qty(l.returned) }, { key: 'price', label: 'Price', num: true, width: 120, text: l => F.amount(l.price) }, { key: 'total', label: 'Total', num: true, width: 130, text: l => F.amount(l.total) }] }).el, ui.node('<h2>Payments</h2>'), E.views.paymentTable(id).el);
    showPaper(root, paper);
  }, { perm: 'purchases.view', nav: 'purchases' });

  /* ---------- returns ---------- */
  E.route('purchases/receipts/:id/return', (root, { id }) => {
    const g = get('grns', id, 'receipt'), back = `#/purchases/receipts/${id}`, form = ui.form([{ name: 'reason', label: 'Reason', type: 'combo', options: ['Damaged on arrival', 'Wrong item', 'Extra quantity', 'Quality problem'] }]), sum = ui.node('<dl class="totals"></dl>');
    const draw = q => { const v = M(U.sum(g.lines.map((l, i) => { const n = Math.max(0, Math.min(U.parseNum(q[i]) || 0, l.qty - l.returned)); return n ? E.tax.share(l, l.returned, n).total : 0; }), x => x)); sum.innerHTML = `<div class="strong"><dt>Value returned</dt><dd>${F.money(v)}</dd></div>`; };
    const lines = E.views.returnLines(g, q => { form.touch(); draw(q); }); draw({});
    E.page({ title: 'Return to supplier', sub: `${g.no}, ${g.supplier.name}. Stock goes down when you save.`, back, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, { id: 'save', label: 'Save return', primary: true, onClick: b => ui.run(async () => { const r = await E.purchases.createReturn(id, { qtys: lines.value, reason: form.get('reason') }); form.clean(); ui.toast(`${r.no} saved`, 'ok'); E.router.go(`#/purchases/returns/${r.id}`); }, { form, button: b }) }] });
    const p = ui.node('<section class="panel"><div class="pad cols"></div></section>'); p.firstElementChild.append(form.el, sum); root.append(lines.el, p);
  }, { perm: 'purchases.return', nav: 'purchases' });
  E.route('purchases/returns', root => {
    E.page({ title: 'Purchases', tabs: tabs(3), refresh: () => table.draw() }); let q = '';
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="a"></i></div>'), old = E.views.archived('purchaseReturns', () => table.reset()); ui.fill(bar, { a: old, q: ui.search({ placeholder: 'Return no., GRN or supplier', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => E.purchases.returns().filter(r => old.shows(r)).filter(r => !q || `${r.no} ${r.grnNo} ${r.supplier.name}`.toLowerCase().includes(q)), sort: { key: 'at', dir: 'desc' }, onOpen: r => E.router.go(`#/purchases/returns/${r.id}`), columns: [{ key: 'no', label: 'Return', width: 120 }, { key: 'at', label: 'Date', width: 120, text: r => F.date(r.date) }, { key: 'grnNo', label: 'GRN', width: 120 }, { key: 's', label: 'Supplier', text: r => r.supplier.name }, { key: 'reason', label: 'Reason' }, { key: 't', label: 'Value', num: true, width: 130, sort: r => r.totals.total, text: r => F.money(r.totals.total) }], empty: ui.empty('No returns yet', 'To send goods back, open the goods receipt and choose Return items.') });
    root.append(bar, table.el);
  }, { perm: 'purchases.view', nav: 'purchases' });
  E.route('purchases/returns/:id', (root, { id }) => {
    const r = get('purchaseReturns', id, 'return'), paper = E.docs.debitNote(r);
    E.page({ title: r.no, sub: `${r.supplier.name}, ${F.date(r.date)}`, back: '#/purchases/returns', actions: [{ label: 'Open receipt', href: `#/purchases/receipts/${r.grnId}` }, ...paperActions(paper)] });
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Value returned', F.money(r.totals.total)], ['Reason', r.reason], ['Saved by', r.by]])}</div></section>`)); showPaper(root, paper);
  }, { perm: 'purchases.view', nav: 'purchases' });
})(window.ERP);
