/* Report list and report viewer: filters, search, sorting, Excel, PDF and print. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, can = p => E.auth.can(p), opt = { nav: 'reports', perm: ['reports.view', 'finance.view'] };
  const ABOUT = {
    'product-master': 'The Product Master columns, as in your sheet', 'stock-product': 'Quantity, level and status of every product', 'stock-category': 'Products, quantity and value by category', 'stock-brand': 'Products, quantity and value by brand', 'stock-rack': 'What is kept on each rack', 'low-stock': 'Products at or below their low-stock level', movements: 'Every stock change, with its document',
    'stock-types': 'Finished products, raw materials, reusable leftovers and waste, side by side', materials: 'Quantity, level, rate and value of every raw material', 'material-moves': 'Every raw material change, with its document', leftovers: 'Cut pieces and reusable leftovers in stock, with sizes', 'glass-cutting': 'Glass used, kept and wasted in each cutting',
    'po-pending': 'What was ordered and has not come yet', 'purchase-items': 'What was bought, and at what price', 'sales-items': 'What was sold: products, raw materials and cut glass', 'bill-adjustments': 'Bills where a different final amount was agreed',
    valuation: 'Stock at purchase price', purchases: 'Receipts and returns by date', sales: 'Invoices and returns by date', 'purchases-supplier': 'Purchases, returns and balance to pay', 'sales-customer': 'Sales, returns and balance due', gst: 'Tax by HSN and rate', profit: 'Sales less purchase price, by item',
  };
  E.route('reports', root => {
    E.page({ title: 'Reports' });
    for (const g of ['Stock', 'Accounts']) { const l = E.reports.available().filter(r => r.group === g); if (l.length) root.append(ui.node(`<section class="panel"><header><h2>${g}</h2></header><div class="links">${l.map(r => `<a href="#/reports/${r.id}"><b>${esc(r.name)}</b><span>${esc(ABOUT[r.id])}</span></a>`).join('')}</div></section>`)); }
  }, opt);

  E.route('reports/:id', (root, { id }) => {
    const def = E.reports.get(id); if (!def || !E.reports.allowed(def)) throw new E.AppError('Your role cannot open this report.');
    const f = { from: '', to: '', category: '', brand: '', rack: '', thickness: '', billType: '', itemType: '' }; let q = '', res, rows, table;
    const period = def.filters.includes('date') ? ui.period({ value: 'month', onChange: () => load() }) : null;
    const pick = () => { const k = U.key(q); rows = res.rows.filter(r => !k || res.columns.some(c => E.reports.text(c, r).toLowerCase().includes(k))); };
    const shownRows = () => (table ? table.data : rows);
    const sub = () => [period && period.text, f.category && `Category: ${f.category}`, f.brand && `Brand: ${f.brand}`, f.rack && `Rack: ${f.rack}`, f.thickness && `Thickness: ${f.thickness}`, f.billType, f.itemType, q && `Search: ${U.clean(q)}`].filter(Boolean).join(', ') || `As on ${E.fmt.dateTime(U.now())}`;
    const pack = () => { const r = shownRows(); return { company: E.settings.displayName(), title: def.name, sub: sub(), columns: res.columns, rows: r, totals: E.reports.totals(res.columns, r), summary: q ? null : res.summary, note: res.note }; };
    const file = ext => `${id}-${U.isoDate()}.${ext}`, log = how => E.audit.log('Report exported', 'Report', `${def.name}, ${how}`);
    const hasRows = () => { if (!shownRows().length) throw new E.AppError('There is nothing to export with these filters.'); };
    const excel = b => ui.run(async () => { hasRows(); const p = pack(); E.importer.writeSheet(file('xlsx'), def.name, p.columns.map(c => ({ label: c.label, type: c.num ? 'n' : '', get: r => (c.num ? (typeof r[c.key] !== 'number' ? r[c.key] : (c.kind === 'qty' ? U.qty : U.money)(r[c.key])) : E.reports.text(c, r)) })), p.rows, { title: id === 'product-master' ? null : [p.company, p.title, p.sub] }); await log('Excel'); }, { button: b });
    const pdf = b => ui.run(async () => { hasRows(); if (await E.pdf.saveReport(pack(), file('pdf'))) await log('PDF'); }, { button: b });
    const print = b => ui.run(async () => { hasRows(); E.print(E.docs.reportHtml(pack()), { landscape: res.columns.length > 7 }); await log('print'); }, { button: b });
    const exp = can('reports.export');
    E.page({ title: def.name, back: '#/reports', refresh: () => load(), actions: exp ? [{ id: 'excel', label: 'Export to Excel', onClick: excel }, { id: 'pdf', label: 'Download PDF', onClick: pdf }, { id: 'print', label: 'Print', primary: true, onClick: print }] : [] });

    const bar = ui.node(`<div class="toolbar">${period ? '<i data-slot="p"></i>' : ''}${def.filters.filter(x => x !== 'date').map(x => `<i data-slot="${x}"></i>`).join('')}<i data-slot="q"></i></div>`);
    const list = { category: ['Category', () => E.masters.all('categories').map(x => x.name)], brand: ['Brand', () => E.masters.all('brands').map(x => x.name)], rack: ['Rack', E.products.racks], thickness: ['Thickness', E.products.thicknesses], billType: ['Bill type', () => ['GST', 'Without GST'], true], itemType: ['Item type', () => E.reports.ITEM_TYPES, true] };
    const slots = { q: ui.search({ placeholder: 'Search this report', onChange: v => { q = v; pick(); table.reset(); } }) }; if (period) slots.p = period;
    for (const k of def.filters) if (list[k]) slots[k] = ui.combo({ label: list[k][0], placeholder: `Any ${list[k][0].toLowerCase()}`, options: list[k][1], strict: !!list[k][2], onChange: v => { f[k] = v; load(); } });
    ui.fill(bar, slots);
    const sum = ui.node('<div class="figures" hidden></div>'), note = ui.node('<p class="note" hidden></p>'); root.append(bar, sum, note);

    function load() {
      if (period) { f.from = period.from; f.to = period.to; }
      res = E.reports.run(id, f); pick();
      sum.hidden = !(res.summary && res.rows.length); sum.innerHTML = (res.summary || []).map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
      note.hidden = !res.note; note.textContent = res.note || '';
      if (table) { table.reset(); return; }
      rows.forEach((r, i) => { if (r.id === undefined) r.id = i; });
      table = ui.table({ rows: () => rows, sheet: id === 'product-master', columns: res.columns.map(c => ({ key: c.key, label: c.label, num: c.num, width: c.num ? 125 : c.kind === 'date' ? 115 : c.width ? c.width * 8 : undefined, text: r => E.reports.text(c, r), sort: r => (c.num || c.kind === 'date' ? r[c.key] : E.reports.text(c, r)) })),
        totals: l => { const t = E.reports.totals(res.columns, l); return t && Object.fromEntries(res.columns.filter(c => t[c.key] !== undefined).map(c => [c.key, E.reports.text(c, t)])); }, empty: ui.empty('Nothing to report', 'No records match these dates and filters.') });
      note.before(table.el);
    }
    load();
  }, opt);
})(window.ERP);
