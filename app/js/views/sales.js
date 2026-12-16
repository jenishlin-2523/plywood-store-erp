/* Invoices, sales returns, payments and dues. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p);
  const inPeriod = (p, d) => (!p.from || d >= p.from) && (!p.to || d <= p.to);
  const tabs = on => [{ label: 'Invoices', href: '#/sales', on: on === 0 }, { label: 'Returns', href: '#/sales/returns', on: on === 1 }];
  const opts = (map, all) => [{ value: '', label: all }, ...Object.entries(map).map(([value, x]) => ({ value, label: x[0] }))];
  E.views.inPeriod = inPeriod; E.views.statusOptions = opts;

  /** Records a payment or refund against an invoice or a goods receipt. */
  E.views.pay = async (refType, doc) => {
    const sale = refType === 'invoice', bal = (sale ? E.sales : E.purchases).balance(doc), back = bal < 0, who = (sale ? doc.customer : doc.supplier).name;
    const form = ui.form([{ name: 'amount', label: 'Amount', type: 'num', required: true, value: Math.abs(bal) }, { name: 'mode', label: 'Paid by', type: 'combo', strict: true, clear: false, value: 'Cash', options: E.payments.MODES }, { name: 'date', label: 'Date', type: 'date', value: U.isoDate(), max: U.isoDate() }, { name: 'ref', label: 'Reference', hint: 'Cheque or transaction number' }, { name: 'note', label: 'Note', span: 2 }]);
    const body = ui.node(`<div style="display:grid;gap:12px"><p class="note">${esc(doc.no)}, ${esc(who)}. ${back ? (sale ? 'To refund' : 'To get back') : (sale ? 'To collect' : 'To pay')}: <b>${F.money(Math.abs(bal))}</b></p></div>`); body.append(form.el);
    const ok = await ui.dialog({ title: back ? 'Record refund' : 'Record payment', width: 480, body, form, onSave: () => E.payments.record(Object.assign({ refType, refId: doc.id }, form.read())) });
    if (ok) { ui.toast(back ? 'Refund recorded' : 'Payment recorded', 'ok'); E.router.refresh(); }
  };
  E.views.paymentTable = id => ui.table({ grow: false, pager: false, rows: () => E.payments.forDoc(id), columns: [{ key: 'no', label: 'Payment', width: 120 }, { key: 'date', label: 'Date', width: 120, text: p => F.date(p.date) }, { key: 'mode', label: 'Paid by', width: 130 }, { key: 'ref', label: 'Reference' }, { key: 'note', label: 'Note' }, { key: 'by', label: 'Recorded by', width: 150 }, { key: 'amount', label: 'Amount', num: true, width: 130, text: p => (p.dir === 'in' ? '' : '−') + F.money(p.amount) }], empty: ui.empty('No payments recorded', 'Payments for this document will show here.') });

  E.route('sales', root => {
    const f = { q: '', mode: '', st: '', by: '' };
    E.page({ title: 'Sales', tabs: tabs(0), refresh: () => table.draw(), actions: [can('reports.export') && { label: 'Export Excel', onClick: () => ui.run(async () => {
      if (!table.data.length) throw new E.AppError('There are no invoices to export.');
      E.importer.writeSheet(`invoices-${U.isoDate()}.xlsx`, 'Invoices', [['Invoice', i => i.no], ['Date', i => F.dateTime(i.at)], ['Customer', i => i.customer.name], ['Phone', i => i.customer.phone], ['Items', i => i.lines.map(l => `${l.name} x ${F.qty(l.qty)} ${l.unit}`).join('; ')], ['Discount', i => i.totals.lineDisc + i.totals.billDisc, 1], ['Taxable', i => i.totals.taxable, 1], ['Tax', i => i.totals.tax, 1], ['Total', i => i.totals.total, 1], ['Balance', E.sales.balance, 1], ['Payment', i => i.mode], ['Billed by', i => i.by]].map(([label, get, n]) => ({ label, get, type: n ? 'n' : '' })), table.data);
      await E.audit.log('Invoices exported', 'Invoice', `${U.plural(table.data.length, 'invoice')} to Excel`);
    }) }, can('billing.create') && { label: 'New bill', primary: true, href: '#/billing' }] });
    const period = ui.period({ value: 'month', onChange: () => table.reset() }), set = k => v => { f[k] = v; table.reset(); }, bar = ui.node('<div class="toolbar"><i data-slot="p"></i><i data-slot="m"></i><i data-slot="s"></i><i data-slot="b"></i><i data-slot="q"></i></div>');
    ui.fill(bar, { p: period, m: ui.combo({ label: 'Payment mode', strict: true, clear: false, value: '', options: [{ value: '', label: 'Any payment mode' }, ...E.sales.MODES], onChange: set('mode') }), s: ui.combo({ label: 'Status', strict: true, clear: false, value: '', options: opts(E.sales.STATUS, 'Any status'), onChange: set('st') }), b: ui.combo({ label: 'Billed by', strict: true, clear: false, value: '', options: () => [{ value: '', label: 'All staff' }, ...new Set(E.data.list('invoices').map(i => i.by))], onChange: set('by') }), q: ui.search({ placeholder: 'Invoice no., customer or phone', onChange: set('q') }) });
    const table = ui.table({ rows: () => E.sales.list().filter(i => inPeriod(period, i.date) && (!f.mode || i.mode === f.mode) && (!f.by || i.by === f.by) && (!f.st || E.sales.statusOf(i) === f.st) && (!f.q || `${i.no} ${i.customer.name} ${i.customer.phone}`.toLowerCase().includes(U.key(f.q)))), sort: { key: 'at', dir: 'desc' }, onOpen: i => E.router.go(`#/sales/${i.id}`),
      columns: [{ key: 'no', label: 'Invoice', width: 120 }, { key: 'at', label: 'Date', width: 170, text: i => F.dateTime(i.at) }, { key: 'customer', label: 'Customer', text: i => i.customer.name }, { key: 'n', label: 'Items', num: true, width: 74, sort: i => i.lines.length, text: i => i.lines.length }, { key: 'mode', label: 'Payment', width: 96 }, { key: 'by', label: 'Billed by', width: 140 }, { key: 'total', label: 'Total', num: true, width: 125, sort: i => i.totals.total, text: i => F.money(i.totals.total) }, { key: 'due', label: 'Balance', num: true, width: 120, sort: E.sales.balance, text: i => F.money(E.sales.balance(i)) }, { key: 'st', label: 'Status', width: 130, sort: E.sales.statusOf, html: i => ui.pill(E.sales.STATUS[E.sales.statusOf(i)]) }],
      totals: l => ({ total: F.money(U.sum(l, i => i.totals.total)), due: F.money(U.sum(l, E.sales.balance)) }), empty: () => (E.data.count('invoices') ? ui.empty('No invoices match', 'Change the dates or filters.') : ui.empty('No invoices yet', 'Bills you save in Billing will show here.')) });
    root.append(bar, table.el);
  }, { perm: 'sales.view', nav: 'sales' });

  const find = id => { const i = E.data.get('invoices', id); if (!i) throw new E.AppError('This invoice does not exist.'); return i; };
  E.route('sales/:id', (root, { id }) => {
    const i = find(id), bal = E.sales.balance(i), paper = E.docs.invoice(i), left = i.lines.some(l => l.returned < l.qty), send = h => () => E.views.send(h, i, paper);
    E.page({ title: i.no, sub: `${i.customer.name}, ${F.dateTime(i.at)}`, back: '#/sales', refresh: () => E.router.refresh(), actions: [can('sales.return') && left && { id: 'return', label: 'Return items', href: `#/sales/${id}/return` }, can('payments.record') && bal !== 0 && { id: 'pay', label: bal > 0 ? 'Record payment' : 'Record refund', onClick: () => E.views.pay('invoice', i) }, { id: 'wa', label: 'WhatsApp', onClick: send('wa') }, { id: 'pdf', label: 'Download PDF', onClick: send('pdf') }, { id: 'print', label: 'Print', primary: true, onClick: send('print') }] });
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Status', ui.pill(E.sales.STATUS[E.sales.statusOf(i)]), true], ['Total', F.money(i.totals.total)], ['Paid', F.money(i.paid)], i.returnedTotal && ['Returned', F.money(i.returnedTotal)], ['Balance', F.money(bal)], ['Billed by', i.by]])}</div></section>`), ui.node(`<section class="panel preview" id="paper">${E.docs.html(paper)}</section>`));
    const rets = E.data.list('salesReturns').filter(r => r.invoiceId === id); if (rets.length) root.append(ui.node(`<p>Returns: ${rets.map(r => `<a href="#/sales/returns/${r.id}">${esc(r.no)}</a> (${F.money(r.totals.total)})`).join(', ')}</p>`));
    root.append(ui.node('<h2>Payments</h2>'), E.views.paymentTable(id).el);
  }, { perm: 'sales.view', nav: 'sales' });

  /** Quantity entry used by sales and purchase returns. onChange gets { index: typed value }. */
  E.views.returnLines = (doc, onChange) => {
    const el = ui.node(`<section class="panel lines"><table><thead><tr><th>Product</th><th class="num">${doc.customer ? 'Sold' : 'Received'}</th><th class="num">Already returned</th><th class="num">Price</th><th class="num" style="width:150px">Return now</th></tr></thead><tbody>${doc.lines.map((l, i) => { const left = U.qty(l.qty - l.returned); return `<tr><td dir="auto">${esc(l.name)}</td><td class="num">${F.qty(l.qty)} ${esc(l.unit)}</td><td class="num">${F.qty(l.returned)}</td><td class="num">${F.amount(l.price)}</td><td><input type="text" inputmode="decimal" class="num" data-i="${i}" autocomplete="off" aria-label="Return quantity of ${esc(l.name)}" placeholder="up to ${F.qty(left)}" ${left ? '' : 'disabled'}></td></tr>`; }).join('')}</tbody></table></section>`), q = {};
    el.oninput = e => { q[e.target.dataset.i] = e.target.value; onChange(q); }; return { el, get value() { return q; } };
  };
  E.route('sales/:id/return', (root, { id }) => {
    const i = find(id), back = `#/sales/${id}`;
    const form = ui.form([{ name: 'reason', label: 'Reason', type: 'combo', options: ['Damaged', 'Wrong item', 'Not needed', 'Quality problem'] }, { name: 'refundMode', label: 'Refund', type: 'combo', strict: true, clear: false, value: ['Cash', 'Card', 'UPI'].includes(i.mode) ? i.mode : 'Cash', options: [...E.payments.MODES.map(m => ({ value: m, label: `Pay back by ${m.toLowerCase().replace('upi', 'UPI')}` })), ...(i.customerId ? [{ value: '', label: 'Keep as customer credit' }] : [])] }, { name: 'restock', label: 'Put back into stock. Untick for damaged goods.', type: 'check', value: true, span: 2 }]);
    const sum = ui.node('<dl class="totals"></dl>'), num = q => Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Math.max(0, Math.min(U.parseNum(v) || 0, i.lines[k].qty - i.lines[k].returned))]));
    const draw = q => { const r = E.sales.quoteReturn(i, num(q)); sum.innerHTML = `<div><dt>Value returned</dt><dd>${F.money(r.totals.total)}</dd></div><div class="strong"><dt>To refund</dt><dd id="refund">${F.money(r.refund)}</dd></div>`; };
    const lines = E.views.returnLines(i, q => { form.touch(); draw(q); }); draw({});
    E.page({ title: 'Return items', sub: `${i.no}, ${i.customer.name}`, back, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, { id: 'save', label: 'Save return', primary: true, onClick: b => ui.run(async () => { const r = await E.sales.createReturn(id, Object.assign({ qtys: lines.value }, form.read())); form.clean(); ui.toast(`${r.no} saved`, 'ok'); E.router.go(`#/sales/returns/${r.id}`); }, { form, button: b }) }] });
    const p = ui.node('<section class="panel"><div class="pad cols"></div></section>'); p.firstElementChild.append(form.el, sum); root.append(lines.el, p);
  }, { perm: 'sales.return', nav: 'sales' });

  E.route('sales/returns', root => {
    E.page({ title: 'Sales', tabs: tabs(1), refresh: () => table.draw() }); let q = '';
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i></div>'); ui.fill(bar, { q: ui.search({ placeholder: 'Return no., invoice or customer', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => E.data.list('salesReturns').filter(r => !q || `${r.no} ${r.invoiceNo} ${r.customer.name}`.toLowerCase().includes(q)), sort: { key: 'at', dir: 'desc' }, onOpen: r => E.router.go(`#/sales/returns/${r.id}`), columns: [{ key: 'no', label: 'Return', width: 120 }, { key: 'at', label: 'Date', width: 170, text: r => F.dateTime(r.at) }, { key: 'invoiceNo', label: 'Invoice', width: 120 }, { key: 'c', label: 'Customer', text: r => r.customer.name }, { key: 'reason', label: 'Reason' }, { key: 'restock', label: 'Stock', width: 130, text: r => (r.restock ? 'Put back' : 'Not put back') }, { key: 'refund', label: 'Refunded', num: true, width: 120, text: r => F.money(r.refund) }, { key: 't', label: 'Value', num: true, width: 120, sort: r => r.totals.total, text: r => F.money(r.totals.total) }], empty: ui.empty('No returns yet', 'To take goods back, open the invoice and choose Return items.') });
    root.append(bar, table.el);
  }, { perm: 'sales.view', nav: 'sales' });
  E.route('sales/returns/:id', (root, { id }) => {
    const r = E.data.get('salesReturns', id); if (!r) throw new E.AppError('This return does not exist.'); const paper = E.docs.creditNote(r);
    E.page({ title: r.no, sub: `${r.customer.name}, ${F.dateTime(r.at)}`, back: '#/sales/returns', actions: [{ label: 'Open invoice', href: `#/sales/${r.invoiceId}` }, { id: 'pdf', label: 'Download PDF', onClick: () => ui.run(() => E.pdf.savePaper(paper)) }, { id: 'print', label: 'Print', primary: true, onClick: () => E.docs.print(paper) }] });
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Value returned', F.money(r.totals.total)], ['Refunded', r.refund ? `${F.money(r.refund)} by ${r.refundMode}` : 'No refund'], ['Stock', r.restock ? 'Put back into stock' : 'Not put back'], ['Reason', r.reason], ['Saved by', r.by]])}</div></section>`), ui.node(`<section class="panel preview" id="paper">${E.docs.html(paper)}</section>`));
  }, { perm: 'sales.view', nav: 'sales' });

  /* ---------- payments and dues ---------- */
  const PAY = [['Customers to collect from', 'payments'], ['Suppliers to pay', 'payments/suppliers'], ['All payments', 'payments/list']], payTabs = on => PAY.map(([label, h], i) => ({ label, href: `#/${h}`, on: on === i }));
  const dues = (path, at, docs, bal, nm, type) => E.route(path, root => {
    E.page({ title: 'Payments and dues', tabs: payTabs(at), refresh: () => table.draw() }); let q = '', sel = null; void sel;
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i></div>'); ui.fill(bar, { q: ui.search({ placeholder: `Search ${at ? 'supplier' : 'customer'} or document`, onChange: v => { q = U.key(v); table.reset(); } }) });
    const days = d => Math.max(0, Math.round((U.fromIso(U.isoDate()) - U.fromIso(d.date)) / 864e5)), open = d => E.router.go(at ? `#/purchases/receipts/${d.id}` : `#/sales/${d.id}`);
    const table = ui.table({ rows: () => docs().filter(d => bal(d) !== 0 && (!q || `${d.no} ${nm(d)}`.toLowerCase().includes(q))), sort: { key: 'date', dir: 'asc' }, onOpen: open, columns: [{ key: 'p', label: at ? 'Supplier' : 'Customer', text: nm }, { key: 'no', label: 'Document', width: 130 }, { key: 'date', label: 'Date', width: 120, text: d => F.date(d.date) }, { key: 'age', label: 'Days', num: true, width: 80, sort: days, text: days }, { key: 't', label: 'Total', num: true, width: 130, sort: d => d.totals.total, text: d => F.money(d.totals.total) }, { key: 'b', label: 'Balance', num: true, width: 130, sort: bal, text: d => F.money(bal(d)) }, can('payments.record') && { key: 'x', label: '', width: 150, sortable: false, html: d => `<div class="row-btns"><button type="button" class="btn sm" data-pay="${d.id}">${bal(d) > 0 ? 'Record payment' : 'Record refund'}</button></div>` }].filter(Boolean),
      totals: l => ({ t: F.money(U.sum(l, d => d.totals.total)), b: F.money(U.sum(l, bal)) }), empty: ui.empty('Nothing is due', at ? 'Every supplier bill has been paid.' : 'Every customer bill has been paid.') });
    table.el.addEventListener('click', e => { const b = e.target.closest('[data-pay]'); if (b) E.views.pay(type, docs().find(d => d.id === b.dataset.pay)); }); root.append(bar, table.el);
  }, { perm: 'payments.view', nav: 'payments' });
  dues('payments', 0, () => E.sales.list(), d => E.sales.balance(d), d => d.customer.name, 'invoice');
  dues('payments/suppliers', 1, () => E.purchases.receipts(), d => E.purchases.balance(d), d => d.supplier.name, 'grn');
  E.route('payments/list', root => {
    E.page({ title: 'Payments and dues', tabs: payTabs(2), refresh: () => table.draw() }); let q = '', dir = '';
    const period = ui.period({ value: 'month', onChange: () => table.reset() }), bar = ui.node('<div class="toolbar"><i data-slot="p"></i><i data-slot="d"></i><i data-slot="q"></i></div>');
    ui.fill(bar, { p: period, d: ui.combo({ label: 'Direction', strict: true, clear: false, value: '', options: [{ value: '', label: 'In and out' }, { value: 'in', label: 'Money in' }, { value: 'out', label: 'Money out' }], onChange: v => { dir = v; table.reset(); } }), q: ui.search({ placeholder: 'Search name, document or reference', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => E.payments.list().filter(p => inPeriod(period, p.date) && (!dir || p.dir === dir) && (!q || `${p.no} ${p.refNo} ${p.partyName} ${p.ref}`.toLowerCase().includes(q))), sort: { key: 'at', dir: 'desc' }, columns: [{ key: 'no', label: 'Payment', width: 120 }, { key: 'at', label: 'Date', width: 120, text: p => F.date(p.date) }, { key: 'partyName', label: 'Name' }, { key: 'refNo', label: 'For', width: 120 }, { key: 'mode', label: 'Paid by', width: 130 }, { key: 'ref', label: 'Reference', width: 150 }, { key: 'by', label: 'Recorded by', width: 140 }, { key: 'i', label: 'Money in', num: true, width: 125, sort: p => (p.dir === 'in' ? p.amount : 0), text: p => (p.dir === 'in' ? F.money(p.amount) : '') }, { key: 'o', label: 'Money out', num: true, width: 125, sort: p => (p.dir === 'out' ? p.amount : 0), text: p => (p.dir === 'out' ? F.money(p.amount) : '') }],
      totals: l => ({ i: F.money(U.sum(l.filter(p => p.dir === 'in'), p => p.amount)), o: F.money(U.sum(l.filter(p => p.dir === 'out'), p => p.amount)) }), empty: ui.empty('No payments in this period', 'Payments are added when bills are saved, or recorded against a due document.') });
    root.append(bar, table.el);
  }, { perm: 'payments.view', nav: 'payments' });
  void $;
})(window.ERP);
