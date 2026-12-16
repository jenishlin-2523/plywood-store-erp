/* Categories, brands and units. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, can = p => E.auth.can(p);
  const TITLES = { categories: ['Categories', 'category'], brands: ['Brands', 'brand'], units: ['Units', 'unit'] };
  const AREA = { '': 'Counted or weighed', sqft: 'Area in square feet', sqm: 'Area in square metres' };
  const rateName = id => { const r = E.tax.rateById(id); return r ? `${r.name} (${F.pct(r.rate)})` : 'Default rate'; };

  async function edit(kind, rec) {
    const one = TITLES[kind][1];
    const form = ui.form([
      { name: 'name', label: `${E.masters.KINDS[kind].one} name`, required: true, value: rec && rec.name, span: 2 },
      kind === 'categories' && { name: 'taxRateId', label: 'GST rate', type: 'combo', strict: true, clear: false, value: (rec && rec.taxRateId) || '', options: () => [{ value: '', label: 'Default rate' }, ...E.tax.rates().map(r => ({ value: r.id, label: `${r.name} (${F.pct(r.rate)})` }))], hint: E.tax.cfg().enabled ? 'Used on bills for products in this category.' : 'GST is off. Turn it on in Settings > Tax.' },
      kind === 'categories' && { name: 'hsn', label: 'HSN code', value: rec && rec.hsn, hint: 'Optional. Printed on tax invoices.' },
      kind === 'units' && { name: 'decimals', label: 'Decimal places', type: 'combo', strict: true, clear: false, value: rec ? rec.decimals : 0, options: [0, 1, 2, 3].map(n => ({ value: n, label: n ? `${n} (${(1.2345).toFixed(n)})` : 'Whole numbers only' })) },
      kind === 'units' && { name: 'area', label: 'Measured as', type: 'combo', strict: true, clear: false, value: (rec && rec.area) || '', options: Object.entries(AREA).map(([value, label]) => ({ value, label })), hint: 'Area units ask for width and height when billing.' },
      { name: 'active', label: 'Active. Can be chosen for products.', type: 'check', value: rec ? rec.active : true, span: 2 },
    ]);
    const ok = await ui.dialog({ title: rec ? `Edit ${one}` : `Add ${one}`, width: 480, body: form, form, onSave: () => E.masters.save(kind, rec && rec.id, form.read()) });
    if (ok) { ui.toast(`${E.masters.KINDS[kind].one} saved`, 'ok'); E.router.refresh(); }
  }
  async function convert() {
    const u = a => E.masters.active('units').filter(x => x.area === a).map(x => ({ value: x.id, label: x.name, hint: U.plural(E.masters.usage('units', x.id).length, 'product') })), all = [...u('sqft'), ...u('sqm')];
    const form = ui.form([{ name: 'from', label: 'Products now in', type: 'combo', strict: true, options: all, required: true }, { name: 'to', label: 'Change to', type: 'combo', strict: true, options: all, required: true }]);
    const body = ui.node('<div style="display:grid;gap:12px"><p class="note">Every product on the first unit is moved to the second. Quantity, Purchase price and MRP are converted (1 square metre = 10.7639 square feet), and each change is recorded.</p></div>'); body.append(form.el);
    const ok = await ui.dialog({ title: 'Switch between square feet and square metres', width: 480, body, form, saveLabel: 'Convert', onSave: () => { const d = form.read(); return E.masters.convertArea(d.from, d.to); } });
    if (ok) { ui.toast(`${U.plural(ok, 'product')} converted`, 'ok'); E.router.refresh(); }
  }

  for (const kind of Object.keys(TITLES)) {
    const [title, one] = TITLES[kind];
    E.route(`masters/${kind}`, root => {
      let q = '', st = '';
      E.page({ title, sub: kind === 'units' ? '' : 'Renaming one updates the Product Master. Past bills keep the old name.', refresh: () => table.draw(), tabs: Object.entries(TITLES).map(([k, t]) => ({ label: t[0], href: `#/masters/${k}`, on: k === kind })),
        actions: can('masters.edit') ? [kind === 'units' && can('inventory.adjust') && can('products.costEdit') && { label: 'Convert area units', onClick: convert }, { id: 'add', label: `Add ${one}`, primary: true, onClick: () => edit(kind) }] : [] });
      const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="s"></i></div>');
      ui.fill(bar, { q: ui.search({ placeholder: `Search ${title.toLowerCase()}`, onChange: v => { q = U.key(v); table.reset(); } }), s: ui.combo({ label: 'Status', strict: true, clear: false, value: '', options: [{ value: '', label: 'Active and inactive' }, { value: 'a', label: 'Active' }, { value: 'i', label: 'Inactive' }], onChange: v => { st = v; table.reset(); } }) });
      const count = x => E.masters.usage(kind, x.id).length;
      const table = ui.table({ id: 'm-' + kind, rows: () => E.masters.all(kind).filter(x => (!q || U.key(x.name).includes(q)) && (!st || x.active === (st === 'a'))), onOpen: x => E.router.go(`#/masters/${kind}/${x.id}`),
        columns: [{ key: 'name', label: 'Name' }, kind === 'categories' && { key: 'taxRateId', label: 'GST rate', width: 180, text: x => rateName(x.taxRateId) }, kind === 'categories' && { key: 'hsn', label: 'HSN code', width: 110 }, kind === 'units' && { key: 'decimals', label: 'Decimal places', width: 130, num: true }, kind === 'units' && { key: 'area', label: 'Measured as', width: 190, text: x => AREA[x.area || ''] }, { key: 'used', label: 'Products', num: true, width: 100, sort: count, text: x => F.num(count(x)) },
          { key: 'active', label: 'Status', width: 100, sort: x => +x.active, html: x => ui.pill(x.active ? ['Active', 'ok'] : ['Inactive', '']) }, can('masters.edit') && { key: 'b', label: '', width: 190, sortable: false, html: x => `<div class="row-btns"><button type="button" class="btn sm" data-edit="${x.id}">Edit</button><button type="button" class="btn sm" data-flip="${x.id}">${x.active ? 'Deactivate' : 'Activate'}</button></div>` }].filter(Boolean),
        empty: ui.empty(`No ${title.toLowerCase()} yet`, `They are added here, or while importing and adding products.`) });
      table.el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.edit) edit(kind, E.data.get(kind, b.dataset.edit)); if (b.dataset.flip) { const x = E.data.get(kind, b.dataset.flip); ui.run(async () => { await E.masters.setActive(kind, x.id, !x.active); ui.toast(`${x.name} is now ${x.active ? 'inactive' : 'active'}`, 'ok'); table.draw(); }, { button: b }); } });
      root.append(bar, table.el);
    }, { perm: 'masters.view', nav: 'masters' });

    E.route(`masters/${kind}/:id`, (root, { id }) => {
      const x = E.data.get(kind, id); if (!x) throw new E.AppError('This record no longer exists.');
      const items = E.masters.usage(kind, id);
      E.page({ title: x.name, back: `#/masters/${kind}`, refresh: () => E.router.refresh(), actions: can('masters.edit') ? [{ id: 'edit', label: 'Edit', primary: true, onClick: () => edit(kind, x) }] : [] });
      root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Status', ui.pill(x.active ? ['Active', 'ok'] : ['Inactive', '']), true], kind === 'categories' && ['GST rate', rateName(x.taxRateId)], kind === 'categories' && ['HSN code', x.hsn], kind === 'units' && ['Decimal places', x.decimals], kind === 'units' && ['Measured as', AREA[x.area || '']], ['Products', F.num(items.length)], ['Low or out of stock', F.num(items.filter(p => E.stock.statusOf(p) !== 'ok').length)]])}</div></section>`));
      root.append(ui.table({ rows: () => items, onOpen: p => E.router.go(`#/products/${p.id}`), columns: [{ key: 'name', label: 'Product' }, { key: 'code', label: 'Code', width: 140 }, { key: 'rack', label: 'Rack', width: 84 }, { key: 'quantity', label: 'In stock', num: true, width: 130, text: p => `${F.qty(p.quantity)} ${p.unit}` }, { key: 'mrp', label: 'MRP', num: true, width: 110, text: p => F.amount(p.mrp) }], empty: ui.empty('Not used yet', `No product uses this ${esc(one)}.`) }).el);
    }, { perm: 'masters.view', nav: 'masters' });
  }
})(window.ERP);
