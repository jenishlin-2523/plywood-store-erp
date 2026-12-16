/* Report definitions. Each report turns saved records into columns and rows; the same result feeds
 * the screen, Excel, PDF and print. Nothing here is estimated or filled in. */
'use strict';
(function (E) {
  const U = E.util, M = U.money;
  const T = (label, key, width) => ({ label, key, width });                                  // text
  const N = (label, key, total) => ({ label, key, num: true, kind: 'qty', total });          // quantity or count
  const A = (label, key, total = true) => ({ label, key, num: true, kind: 'money', total }); // amount
  const D = (label, key) => ({ label, key, kind: 'date' });
  const cost = () => E.auth.can('products.costView');

  const within = (f, d) => (!f.from || d >= f.from) && (!f.to || d <= f.to);
  const match = (f, p) => (!f.category || U.key(p.category).includes(U.key(f.category))) && (!f.brand || U.key(p.brand).includes(U.key(f.brand))) && (!f.rack || U.key(p.rack) === U.key(f.rack));
  const group = (list, keyOf, start, add) => { const m = new Map(); for (const x of list) { const k = keyOf(x); if (!m.has(k)) m.set(k, start(x, k)); add(m.get(k), x); } return [...m.values()]; };
  const stockBy = (label, keyOf) => f => ({
    columns: [T(label, 'k', 30), N('Products', 'n', true), N('Quantity', 'q', true), N('Low stock', 'low', true), N('Out of stock', 'out', true), ...(cost() ? [A('Value at purchase price', 'v')] : []), A('Value at MRP', 'm')],
    rows: group(E.products.list().filter(p => match(f, p)), keyOf, (p, k) => ({ k: k || '(blank)', n: 0, q: 0, low: 0, out: 0, v: 0, m: 0 }), (g, p) => { g.n++; g.q = U.qty(g.q + p.quantity); const s = E.stock.statusOf(p); if (s === 'low') g.low++; if (s === 'out') g.out++; g.v = M(g.v + E.stock.valueOf(p)); g.m = M(g.m + Math.max(0, p.quantity) * p.mrp); }).sort((a, b) => U.natural(a.k, b.k)),
    note: 'Quantity adds up different units, such as pieces and square feet. Use it as a rough count.',
  });
  const stockRow = p => ({ id: p.id, category: p.category, brand: p.brand, name: p.name, quantity: p.quantity, unit: p.unit, rack: p.rack, code: p.code, purchasePrice: p.purchasePrice, mrp: p.mrp, measurement: p.measurement, level: E.stock.levelOf(p), status: { ok: 'In stock', low: 'Low', out: 'Out of stock' }[E.stock.statusOf(p)], value: E.stock.valueOf(p) });

  /* Sales lines less returns, dated by the day each happened. */
  function saleLines(f) {
    const out = [];
    for (const i of E.data.list('invoices')) if (within(f, i.date)) for (const l of i.lines) out.push(Object.assign({ sign: 1, date: i.date, no: i.no, customer: i.customer.name }, l));
    for (const r of E.data.list('salesReturns')) if (within(f, r.date)) for (const l of r.lines) out.push(Object.assign({ sign: -1, date: r.date, no: r.no, customer: r.customer.name }, l));
    return out;
  }
  const docRow = (d, sign, extra) => Object.assign({ date: d.date, no: d.no, taxable: sign * d.totals.taxable, cgst: sign * d.totals.cgst, sgst: sign * d.totals.sgst, igst: sign * d.totals.igst, tax: sign * d.totals.tax, total: sign * d.totals.total }, extra);

  const LIST = [
    { id: 'product-master', name: 'Product Master Report', group: 'Stock', filters: ['category', 'brand', 'rack'], build: f => ({ columns: E.products.FIELDS.filter(x => x.key !== 'purchasePrice' || cost()).map(x => (x.money ? A(x.label, x.key, false) : x.num ? N(x.label, x.key) : T(x.label, x.key))), rows: E.products.list().filter(p => match(f, p)).map(stockRow) }) },
    { id: 'stock-product', name: 'Product-wise Stock Report', group: 'Stock', filters: ['category', 'brand', 'rack'], build: f => ({ columns: [T('Category', 'category'), T('Name', 'name', 34), T('Code', 'code'), T('Rack', 'rack'), N('Quantity', 'quantity'), T('Unit', 'unit'), N('Low-stock level', 'level'), T('Status', 'status'), ...(cost() ? [A('Value', 'value')] : [])], rows: E.products.list().filter(p => match(f, p)).map(stockRow) }) },
    { id: 'stock-category', name: 'Category-wise Stock Report', group: 'Stock', filters: ['brand', 'rack'], build: stockBy('Category', p => p.category) },
    { id: 'stock-brand', name: 'Brand-wise Stock Report', group: 'Stock', filters: ['category', 'rack'], build: stockBy('Brand', p => p.brand) },
    { id: 'stock-rack', name: 'Rack-wise Stock Report', group: 'Stock', filters: ['category', 'brand'], build: stockBy('Rack', p => p.rack) },
    { id: 'low-stock', name: 'Low-stock Report', group: 'Stock', filters: ['category', 'brand', 'rack'], build: f => ({ columns: [T('Category', 'category'), T('Brand', 'brand'), T('Name', 'name', 34), T('Code', 'code'), T('Rack', 'rack'), N('Quantity', 'quantity'), T('Unit', 'unit'), N('Low-stock level', 'level'), T('Status', 'status')], rows: E.products.list().filter(p => match(f, p) && E.stock.statusOf(p) !== 'ok').map(stockRow) }) },
    { id: 'movements', name: 'Stock Movement Report', group: 'Stock', filters: ['date', 'rack'], build: f => ({ columns: [D('Date', 'date'), T('Product', 'name', 34), T('Code', 'code'), T('Rack', 'rack'), T('Movement', 'type'), N('In', 'in'), N('Out', 'out'), N('Balance', 'after'), T('Unit', 'unit'), T('Document', 'refNo'), T('Note', 'note', 30), T('By', 'by')],
      rows: E.stock.moves().filter(m => within(f, U.isoDate(m.at)) && (!f.rack || U.key(m.rack) === U.key(f.rack))).map(m => ({ date: U.isoDate(m.at), name: m.name, code: m.code, rack: m.rack, type: E.stock.TYPES[m.type], in: m.qty > 0 ? m.qty : '', out: m.qty < 0 ? -m.qty : '', after: m.after, unit: m.unit, refNo: m.refNo, note: m.note, by: m.by })) }) },
    { id: 'valuation', name: 'Inventory Valuation Report', group: 'Accounts', finance: true, filters: ['category', 'brand', 'rack'], build: f => { const rows = E.products.list().filter(p => match(f, p) && p.quantity > 0).map(stockRow), none = rows.filter(r => !r.purchasePrice).length;
      return { columns: [T('Category', 'category'), T('Name', 'name', 34), T('Code', 'code'), N('Quantity', 'quantity'), T('Unit', 'unit'), A('Purchase price', 'purchasePrice', false), A('Value', 'value')], rows, note: none ? `${U.plural(none, 'product')} in stock ${none === 1 ? 'has' : 'have'} no purchase price, so the value shown is lower than the real value.` : '' }; } },
    { id: 'purchases', name: 'Purchase Report', group: 'Accounts', finance: true, filters: ['date'], build: f => ({ columns: [D('Date', 'date'), T('Document', 'no'), T('Type', 'type'), T('Supplier', 'party', 26), T('Supplier bill', 'bill'), A('Taxable', 'taxable'), A('Tax', 'tax'), A('Total', 'total')],
      rows: [...E.data.list('grns').filter(g => within(f, g.date)).map(g => docRow(g, 1, { type: 'Goods receipt', party: g.supplier.name, bill: g.billNo })), ...E.data.list('purchaseReturns').filter(g => within(f, g.date)).map(g => docRow(g, -1, { type: 'Return', party: g.supplier.name, bill: g.billNo }))].sort((a, b) => b.date.localeCompare(a.date) || U.natural(b.no, a.no)) }) },
    { id: 'sales', name: 'Sales Report', group: 'Accounts', finance: true, filters: ['date'], build: f => ({ columns: [D('Date', 'date'), T('Document', 'no'), T('Type', 'type'), T('Customer', 'party', 26), T('Payment', 'mode'), A('Taxable', 'taxable'), A('Tax', 'tax'), A('Total', 'total'), T('Billed by', 'by')],
      rows: [...E.data.list('invoices').filter(i => within(f, i.date)).map(i => docRow(i, 1, { type: 'Invoice', party: i.customer.name, mode: i.mode, by: i.by })), ...E.data.list('salesReturns').filter(i => within(f, i.date)).map(i => docRow(i, -1, { type: 'Return', party: i.customer.name, mode: i.refundMode || 'Credit', by: i.by }))].sort((a, b) => b.date.localeCompare(a.date) || U.natural(b.no, a.no)) }) },
    { id: 'purchases-supplier', name: 'Supplier-wise Purchase Report', group: 'Accounts', finance: true, filters: ['date'], build: f => ({ columns: [T('Supplier', 'k', 30), N('Receipts', 'n', true), A('Purchases', 'buy'), A('Returns', 'ret'), A('Net', 'net'), A('Balance to pay', 'due')],
      rows: group([...E.data.list('grns').filter(g => within(f, g.date)).map(g => ({ g, b: 1 })), ...E.data.list('purchaseReturns').filter(g => within(f, g.date)).map(g => ({ g }))], x => x.g.supplierId, x => ({ k: (E.data.get('suppliers', x.g.supplierId) || x.g.supplier).name, n: 0, buy: 0, ret: 0, net: 0, due: 0 }), (r, x) => { if (x.b) { r.n++; r.buy = M(r.buy + x.g.totals.total); r.due = M(r.due + E.purchases.balance(x.g)); } else r.ret = M(r.ret + x.g.totals.total); r.net = M(r.buy - r.ret); }).sort((a, b) => b.net - a.net) }) },
    { id: 'sales-customer', name: 'Customer-wise Sales Report', group: 'Accounts', finance: true, filters: ['date'], build: f => ({ columns: [T('Customer', 'k', 30), N('Invoices', 'n', true), A('Sales', 'sale'), A('Returns', 'ret'), A('Net', 'net'), A('Balance due', 'due')],
      rows: group([...E.data.list('invoices').filter(g => within(f, g.date)).map(g => ({ g, b: 1 })), ...E.data.list('salesReturns').filter(g => within(f, g.date)).map(g => ({ g }))], x => x.g.customerId || 'walk-in', x => ({ k: x.g.customerId ? (E.data.get('customers', x.g.customerId) || x.g.customer).name : 'Walk-in customers', n: 0, sale: 0, ret: 0, net: 0, due: 0 }), (r, x) => { if (x.b) { r.n++; r.sale = M(r.sale + x.g.totals.total); r.due = M(r.due + E.sales.balance(x.g)); } else r.ret = M(r.ret + x.g.totals.total); r.net = M(r.sale - r.ret); }).sort((a, b) => b.net - a.net) }) },
    { id: 'gst', name: 'GST Report', group: 'Accounts', finance: true, filters: ['date'], build: f => {
      const rows = [], add = (type, docs, sign) => group(docs.filter(d => within(f, d.date) && d.taxOn).flatMap(d => d.lines.map(l => Object.assign({ no: d.no }, l))), l => `${l.hsn || ''}|${l.taxRate || 0}`, l => ({ type, hsn: l.hsn || '(no HSN)', rate: (l.taxRate || 0) + '%', docs: new Set(), taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 }), (g, l) => { g.docs.add(l.no); for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'tax']) g[k] = M(g[k] + sign * l[k]); }).sort((a, b) => U.natural(a.hsn, b.hsn)).forEach(g => rows.push(Object.assign(g, { docs: g.docs.size })));
      add('Sales', E.data.list('invoices'), 1); add('Sales returns', E.data.list('salesReturns'), -1); add('Purchases', E.data.list('grns'), 1); add('Purchase returns', E.data.list('purchaseReturns'), -1);
      const sum = (types, k) => M(U.sum(rows.filter(r => types.includes(r.type)), r => r[k])), S = ['Sales', 'Sales returns'], P = ['Purchases', 'Purchase returns'];
      return { columns: [T('Type', 'type'), T('HSN', 'hsn'), T('Rate', 'rate'), N('Documents', 'docs'), A('Taxable', 'taxable', false), A('CGST', 'cgst', false), A('SGST', 'sgst', false), A('IGST', 'igst', false), A('Total tax', 'tax', false)], rows,
        summary: [['Tax on sales', E.fmt.money(sum(S, 'tax'))], ['Tax on purchases', E.fmt.money(sum(P, 'tax'))], [sum(S, 'tax') >= sum(P, 'tax') ? 'Difference payable' : 'Credit carried', E.fmt.money(Math.abs(sum(S, 'tax') - sum(P, 'tax')))]], note: E.tax.cfg().enabled ? 'For reference. Check with your accountant before filing.' : 'GST is turned off in Settings, so new documents carry no tax.' };
    } },
    { id: 'profit', name: 'Profit and Margin Report', group: 'Accounts', finance: true, needsCost: true, filters: ['date'], build: f => {
      const lines = saleLines(f), known = lines.filter(l => l.cost > 0), missing = new Set(lines.filter(l => !(l.cost > 0)).map(l => l.productId)), left = M(U.sum(lines.filter(l => !(l.cost > 0)), l => l.sign * l.taxable));
      const rows = group(known, l => l.productId, l => ({ name: l.name, unit: l.unit, q: 0, sale: 0, cost: 0 }), (g, l) => { g.q = U.qty(g.q + l.sign * l.qty); g.sale = M(g.sale + l.sign * l.taxable); g.cost = M(g.cost + l.sign * l.qty * l.cost); }).map(g => Object.assign(g, { profit: M(g.sale - g.cost), margin: g.sale ? U.round((g.sale - g.cost) / g.sale * 100, 1) : 0 })).sort((a, b) => b.profit - a.profit);
      const s = M(U.sum(rows, r => r.sale)), p = M(U.sum(rows, r => r.profit));
      return { columns: [T('Product', 'name', 34), N('Quantity sold', 'q'), T('Unit', 'unit'), A('Sales before tax', 'sale'), A('Cost', 'cost'), A('Profit', 'profit'), { label: 'Margin', key: 'margin', num: true, kind: 'pct' }], rows, summary: [['Sales before tax', E.fmt.money(s)], ['Profit', E.fmt.money(p)], ['Margin', s ? E.fmt.pct(p / s * 100) : '-']],
        note: 'Cost is the purchase price on the day of each sale.' + (missing.size ? ` Not included: ${U.plural(missing.size, 'product')} sold without a purchase price, worth ${E.fmt.money(left)}.` : '') };
    } },
  ];
  const allowed = r => E.auth.can(r.finance ? 'finance.view' : 'reports.view') && (!r.needsCost && r.id !== 'valuation' || cost());

  /** One value as text, the way the screen and the PDF show it. */
  const text = (c, r) => { const v = r[c.key]; if (v === '' || v === null || v === undefined) return ''; return c.kind === 'money' ? E.fmt.amount(v) : c.kind === 'qty' ? E.fmt.qty(v) : c.kind === 'pct' ? E.fmt.pct(v) : c.kind === 'date' ? E.fmt.date(v) : String(v); };
  const totals = (cols, rows) => (rows.length && cols.some(c => c.total) ? Object.fromEntries(cols.filter(c => c.total).map(c => [c.key, (c.kind === 'money' ? M : U.qty)(U.sum(rows, r => r[c.key]))])) : null);

  E.reports = { LIST, allowed, available: () => LIST.filter(allowed), get: id => LIST.find(r => r.id === id), text, totals,
    run(id, filters) { const r = E.reports.get(id); if (!r || !allowed(r)) throw new E.AppError('Your role cannot open this report.'); return r.build(filters || {}); } };
})(window.ERP);
