/* Suppliers and customers: list, form and history. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, can = p => E.auth.can(p), M = U.money;
  E.views.stateOptions = () => [{ value: '', label: 'Not set' }, ...U.STATES.map(([value, label]) => ({ value, label, hint: value }))];
  const docsOf = (kind, id) => (kind === 'customers' ? E.sales.list().filter(i => i.customerId === id) : E.purchases.receipts().filter(g => g.supplierId === id));
  const netOf = docs => M(U.sum(docs, d => d.totals.total - d.returnedTotal)), dueOf = (kind, docs) => M(U.sum(docs, kind === 'customers' ? E.sales.balance : E.purchases.balance));

  for (const kind of ['suppliers', 'customers']) {
    const sup = kind === 'suppliers', one = sup ? 'supplier' : 'customer', title = sup ? 'Suppliers' : 'Customers', perm = `${kind}.edit`, docPerm = sup ? 'purchases.view' : 'sales.view', state = { q: '', st: 'a' };

    E.route(kind, root => {
      E.page({ title, refresh: () => table.draw(), actions: [can(perm) && { id: 'add', label: `Add ${one}`, primary: true, href: `#/${kind}/new` }] });
      const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="s"></i></div>');
      ui.fill(bar, { q: ui.search({ placeholder: 'Search name, phone or GSTIN', value: state.q, onChange: v => { state.q = v; table.reset(); } }), s: ui.combo({ label: 'Status', strict: true, clear: false, value: state.st, options: [{ value: 'a', label: 'Active' }, { value: 'i', label: 'Inactive' }, { value: 'due', label: sup ? 'Payment due to them' : 'Payment due from them' }, { value: '', label: `All ${kind}` }], onChange: v => { state.st = v; table.reset(); } }) });
      const rows = () => { const w = U.key(state.q).split(' ').filter(Boolean); return E.parties.all(kind).map(p => { const d = docsOf(kind, p.id); return Object.assign({}, p, { n: d.length, net: netOf(d), due: dueOf(kind, d) }); }).filter(p => (state.st === 'due' ? p.due > 0 : !state.st || p.active === (state.st === 'a')) && w.every(x => `${p.name} ${p.phone} ${p.gstin} ${p.contact || ''}`.toLowerCase().includes(x))); };
      const table = ui.table({ id: kind, rows, onOpen: p => E.router.go(`#/${kind}/${p.id}`), columns: [{ key: 'name', label: 'Name' }, sup && { key: 'contact', label: 'Contact person', width: 160 }, { key: 'phone', label: 'Phone', width: 140 }, { key: 'gstin', label: 'GSTIN', width: 160 }, can(docPerm) && { key: 'net', label: sup ? 'Purchases' : 'Sales', num: true, width: 130, text: p => F.money(p.net) }, can(docPerm) && { key: 'due', label: sup ? 'To pay' : 'To collect', num: true, width: 130, text: p => F.money(p.due) }, { key: 'active', label: 'Status', width: 100, sort: p => +p.active, html: p => ui.pill(p.active ? ['Active', 'ok'] : ['Inactive', '']) }].filter(Boolean),
        empty: () => (E.data.count(kind) ? ui.empty(`No ${one} matches`, 'Change the search or status.') : ui.empty(`No ${kind} yet`, sup ? 'Add the suppliers you buy from to raise purchase orders.' : 'Save customers to bill on credit and see their history.')) });
      root.append(bar, table.el);
    }, { perm: `${kind}.view`, nav: kind });

    const editor = (root, old) => {
      const p = old || {}, back = old ? `#/${kind}/${old.id}` : `#/${kind}`;
      const form = ui.form([
        { name: 'name', label: sup ? 'Supplier name' : 'Customer name', value: p.name, span: sup ? 1 : 2 }, sup && { name: 'contact', label: 'Contact person', value: p.contact },
        { name: 'phone', label: sup ? 'Phone number' : 'Contact number', value: p.phone }, { name: 'email', label: 'Email', value: p.email }, { name: 'address', label: 'Address', type: 'area', value: p.address, span: 2 },
        { name: 'gstin', label: 'GSTIN', value: p.gstin, hint: 'Optional' }, { name: 'stateCode', label: 'State', type: 'combo', strict: true, clear: false, value: p.stateCode || '', options: E.views.stateOptions(), hint: 'Decides between CGST + SGST and IGST.' }, { name: 'active', label: 'Active', type: 'check', value: old ? p.active : true, span: 2 },
      ]);
      const save = b => ui.run(async () => { const r = await E.parties.save(kind, old && old.id, Object.assign(form.read(), { baseRev: old ? old.rev || 0 : undefined })); form.clean(); ui.toast(`${r.name} saved`, 'ok'); E.router.go(`#/${kind}/${r.id}`); }, { form, button: b });
      E.page({ title: old ? `Edit ${one}` : `Add ${one}`, sub: old ? old.name : '', back, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, { id: 'save', label: 'Save', primary: true, onClick: save }] });
      const el = ui.node('<section class="panel narrow"><div class="pad"></div></section>'); el.firstElementChild.append(form.el); root.append(el); form.focus('name');
    };
    const find = id => { const p = E.data.get(kind, id); if (!p) throw new E.AppError(`This ${one} no longer exists.`); return p; };
    E.route(`${kind}/new`, root => editor(root, null), { perm, nav: kind });
    E.route(`${kind}/:id/edit`, (root, { id }) => editor(root, find(id)), { perm, nav: kind });

    E.route(`${kind}/:id`, (root, { id }) => {
      const p = find(id), docs = docsOf(kind, id);
      E.page({ title: p.name, back: `#/${kind}`, refresh: () => E.router.refresh(), actions: [sup && can('purchases.order') && p.active && { label: 'New purchase order', href: `#/purchases/orders/new/${id}` }, can(perm) && { id: 'edit', label: 'Edit', primary: true, href: `#/${kind}/${id}/edit` }] });
      root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([sup && ['Contact person', p.contact], ['Phone', p.phone], ['Email', p.email], ['Address', p.address], ['GSTIN', p.gstin], ['State', U.stateName(p.stateCode)], ['Status', ui.pill(p.active ? ['Active', 'ok'] : ['Inactive', '']), true], can(docPerm) && [sup ? 'Total purchases' : 'Total sales', F.money(netOf(docs))], can(docPerm) && [sup ? 'To pay' : 'To collect', F.money(dueOf(kind, docs))]])}</div></section>`));
      if (!can(docPerm)) return;
      const back = sup ? E.purchases.returns().filter(r => r.supplierId === id) : E.data.list('salesReturns').filter(r => r.customerId === id);
      const rows = [...docs.map(d => ({ id: d.id, at: d.at, no: d.no, type: sup ? 'Goods receipt' : 'Invoice', n: d.lines.length, total: d.totals.total, st: ui.pill((sup ? E.purchases.PAY_STATUS : E.sales.STATUS)[(sup ? E.purchases : E.sales).statusOf(d)]), to: sup ? `#/purchases/receipts/${d.id}` : `#/sales/${d.id}` })), ...back.map(d => ({ id: d.id, at: d.at, no: d.no, type: 'Return', n: d.lines.length, total: -d.totals.total, st: '', to: sup ? `#/purchases/returns/${d.id}` : `#/sales/returns/${d.id}` })),
        ...(sup ? E.purchases.orders().filter(o => o.supplierId === id && !['received'].includes(o.status)).map(o => ({ id: o.id, at: o.at, no: o.no, type: 'Purchase order', n: o.lines.length, total: o.totals.total, st: ui.pill(E.purchases.PO_STATUS[o.status]), to: `#/purchases/orders/${o.id}` })) : [])];
      root.append(ui.node(`<h2>${sup ? 'Purchase history' : 'Sales history'}</h2>`), ui.table({ rows: () => rows, sort: { key: 'at', dir: 'desc' }, onOpen: r => E.router.go(r.to), columns: [{ key: 'at', label: 'Date', width: 170, text: r => F.dateTime(r.at) }, { key: 'no', label: 'Document', width: 130 }, { key: 'type', label: 'Type' }, { key: 'n', label: 'Items', num: true, width: 80 }, { key: 'total', label: 'Amount', num: true, width: 140, text: r => F.money(r.total) }, { key: 'st', label: 'Status', width: 140, sortable: false, html: r => r.st }], empty: ui.empty('No history yet', esc(sup ? 'Orders and receipts from this supplier will show here.' : 'Bills for this customer will show here.')) }).el);
    }, { perm: `${kind}.view`, nav: kind });
  }
})(window.ERP);
