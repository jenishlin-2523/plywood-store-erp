/* Dashboard. Every figure is counted from saved records when the page opens. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, can = p => E.auth.can(p);

  E.route('dashboard', root => {
    const today = U.isoDate(), month = today.slice(0, 7), list = E.products.list();
    const low = list.filter(p => E.stock.statusOf(p) !== 'ok'), out = low.filter(p => p.quantity <= 0).length;
    E.page({ title: 'Dashboard', sub: F.date(today), refresh: () => E.router.refresh(), actions: [can('billing.create') && { label: 'New bill', href: '#/billing', primary: true }, can('purchases.receive') && { label: 'Receive goods', href: '#/purchases/receipts/new' }] });

    const inv = E.data.list('invoices'), ret = E.data.list('salesReturns'), grn = E.data.list('grns'), pret = E.data.list('purchaseReturns');
    const total = (docs, test) => U.sum(docs.filter(d => test(d.date)), d => d.totals.total), isToday = d => d === today, isMonth = d => d.startsWith(month);
    const fig = (label, value, note, href) => `<${href ? `a href="${href}"` : 'div'}><span>${label}</span><b>${value}</b><small>${note || '&nbsp;'}</small></${href ? 'a' : 'div'}>`;
    const figures = [
      fig('Products', F.num(list.length), `${F.num(E.masters.active('categories').length)} categories, ${F.num(E.masters.active('brands').length)} brands`, '#/products'),
      fig('Stock quantity', F.qty(U.sum(list, p => Math.max(0, p.quantity))), 'all units added together', can('inventory.view') && '#/inventory'),
      fig('Low or out of stock', F.num(low.length), `${F.num(out)} out of stock`, can('inventory.view') && '#/inventory'),
      can('products.costView') && can('finance.view') && fig('Stock value', F.money0(U.sum(list, E.stock.valueOf)), 'at purchase price', '#/reports/valuation'),
      can('sales.view') && fig('Sales today', F.money0(total(inv, isToday) - total(ret, isToday)), U.plural(inv.filter(i => isToday(i.date)).length, 'bill'), '#/sales'),
      can('sales.view') && fig('Sales this month', F.money0(total(inv, isMonth) - total(ret, isMonth)), 'after returns', '#/sales'),
      can('purchases.view') && fig('Purchases this month', F.money0(total(grn, isMonth) - total(pret, isMonth)), 'after returns', '#/purchases/receipts'),
      can('payments.view') && fig('To collect', F.money0(U.sum(inv, i => Math.max(0, E.sales.balance(i)))), `to pay ${F.money0(U.sum(grn, g => Math.max(0, E.purchases.balance(g))))}`, '#/payments'),
    ].filter(Boolean);
    root.append(ui.node(`<div class="figures ${figures.length % 4 === 0 ? 'four' : ''}">${figures.join('')}</div>`));
    if (!list.length) root.append(ui.node(`<section class="panel">${ui.empty('No products yet', can('products.import') ? 'Bring in your Excel sheet, or add products one by one.' : 'Products will show here once they have been added.', can('products.import') ? '<a class="btn primary" href="#/products/import">Import from Excel</a>' : '')}</section>`));

    /* Sales by day */
    const row = ui.node('<div class="cols"></div>');
    if (can('sales.view') && inv.length) {
      const days = Array.from({ length: 7 }, (_, i) => { const d = U.addDays(today, i - 6); return { d, v: total(inv, x => x === d) - total(ret, x => x === d), n: inv.filter(x => x.date === d).length }; }), max = Math.max(...days.map(x => x.v), 1);
      const modes = ['Cash', 'Card', 'UPI', 'Credit'].map(m => [m, U.sum(inv.filter(i => isToday(i.date) && i.mode === m), i => i.totals.total)]).filter(x => x[1]);
      const p = ui.node(`<section class="panel"><header><h2>Sales, last 7 days</h2><span class="muted">${F.money0(U.sum(days, x => x.v))} after returns</span></header><div class="pad">
        <div class="bars" role="img" aria-label="${esc(days.map(x => `${F.date(x.d)}: ${F.money0(x.v)}`).join('. '))}">${days.map((x, i) => { const h = Math.max(0, x.v) / max * 124; return `<div data-tip="${esc(`${F.date(x.d)}: ${F.money(x.v)}, ${U.plural(x.n, 'bill')}`)}" style="--h:${h}px"><i style="height:${h}px"></i>${x.v > 0 && (x.v === max || i === 6) ? `<em>${F.money0(x.v)}</em>` : ''}</div>`; }).join('')}</div>
        <div class="bar-x">${days.map((x, i) => `<span>${i === 6 ? 'Today' : U.fromIso(x.d).toLocaleDateString('en-IN', { weekday: 'short' })}</span>`).join('')}</div>
        ${modes.length ? `<p class="muted" style="margin-top:12px">Today by payment: ${modes.map(([m, v]) => `${m} ${F.money0(v)}`).join(', ')}</p>` : ''}</div></section>`);
      tips(p); row.append(p);
    }
    if (list.length) {
      const cost = can('products.costView'), by = new Map(); for (const p of list) { const c = p.category || 'No category'; by.set(c, (by.get(c) || 0) + (cost ? E.stock.valueOf(p) : 1)); }
      const cats = [...by].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]), top = cats.slice(0, 8), rest = U.sum(cats.slice(8), x => x[1]); if (rest) top.push([`${cats.length - 8} others`, rest]);
      const max = Math.max(...top.map(x => x[1]), 1), show = v => (cost ? F.money0(v) : F.num(v));
      if (top.length) { const p = ui.node(`<section class="panel"><header><h2>${cost ? 'Stock value by category' : 'Products by category'}</h2></header><div class="pad hbars">${top.map(([n, v]) => `<div data-tip="${esc(`${n}: ${show(v)}`)}"><span dir="auto">${esc(n)}</span><i style="width:${v / max * 100}%"></i><b>${show(v)}</b></div>`).join('')}</div></section>`); tips(p); row.append(p); }
    }
    if (row.children.length) root.append(row);

    const two = ui.node('<div class="cols"></div>');
    if (list.length) {
      const t = ui.table({ grow: false, pager: false, rows: () => [...low].sort((a, b) => a.noName - b.noName || a.quantity - b.quantity).slice(0, 8), onOpen: p => E.router.go(`#/products/${p.id}`), empty: ui.empty('Nothing is running low', 'Products at or below their low-stock level will show here.'),
        columns: [{ key: 'name', label: 'Product' }, { key: 'rack', label: 'Rack', width: 80 }, { key: 'quantity', label: 'Stock', num: true, width: 110, text: p => `${F.qty(p.quantity)} ${p.unit}` }, { key: 'status', label: 'Status', width: 115, sortable: false, html: ui.stockPill }] });
      two.append(panel('Low stock', can('inventory.view') ? `<a class="btn sm" href="#/inventory">Inventory</a>` : '', t.el));
    }
    const recent = [
      ...(can('sales.view') ? [...inv.map(i => ({ id: i.id, at: i.at, no: i.no, what: 'Sale', who: i.customer.name, amt: i.totals.total, to: `#/sales/${i.id}` })), ...ret.map(i => ({ id: i.id, at: i.at, no: i.no, what: 'Sales return', who: i.customer.name, amt: -i.totals.total, to: `#/sales/returns/${i.id}` }))] : []),
      ...(can('purchases.view') ? [...grn.map(g => ({ id: g.id, at: g.at, no: g.no, what: 'Goods receipt', who: g.supplier.name, amt: g.totals.total, to: `#/purchases/receipts/${g.id}` })), ...pret.map(g => ({ id: g.id, at: g.at, no: g.no, what: 'Purchase return', who: g.supplier.name, amt: -g.totals.total, to: `#/purchases/returns/${g.id}` }))] : []),
    ].sort((a, b) => b.at - a.at).slice(0, 8);
    if (can('sales.view') || can('purchases.view')) {
      const t = ui.table({ grow: false, pager: false, rows: () => recent, onOpen: r => E.router.go(r.to), empty: ui.empty('No transactions yet', 'Bills and goods receipts will show here as they are saved.'),
        columns: [{ key: 'no', label: 'Document', width: 110 }, { key: 'what', label: 'Type', width: 120 }, { key: 'who', label: 'Party' }, { key: 'amt', label: 'Amount', num: true, width: 120, text: r => F.money(r.amt) }] });
      two.append(panel('Recent transactions', '', t.el));
    }
    root.append(two);
  }, { perm: 'dashboard.view', nav: 'dashboard' });

  const panel = (title, right, el) => { const p = ui.node(`<section class="panel"><header><h2>${title}</h2>${right}</header></section>`); p.append(el); return p; };
  /** Value shown next to the pointer for each bar. */
  function tips(root) {
    let tip; const off = () => { if (tip) tip.remove(); tip = null; };
    root.addEventListener('pointermove', e => { const t = e.target.closest('[data-tip]'); if (!t) return off(); if (!tip) { tip = ui.node('<div class="tip"></div>'); document.body.append(tip); } tip.textContent = t.dataset.tip; tip.style.left = Math.min(innerWidth - tip.offsetWidth - 8, e.clientX + 12) + 'px'; tip.style.top = Math.max(6, e.clientY - 34) + 'px'; });
    root.addEventListener('pointerleave', off); addEventListener('hashchange', off, { once: true });
  }
})(window.ERP);
