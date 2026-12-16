/* Product Master: list, form and detail. The nine fields of the client's sheet, in its order, then Measurement. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, can = p => E.auth.can(p);
  const names = kind => () => E.masters.active(kind).map(x => x.name);
  const filter = { q: '', category: '', brand: '', rack: '' };

  /** Product search used wherever a document needs a product. */
  E.views.productPicker = opts => ui.combo(Object.assign({ strict: true, placeholder: 'Type a name or code', minWidth: 420, options: () => E.products.list().map(p => ({ value: p.id, label: p.name, hint: [p.measurement, p.rack && `Rack ${p.rack}`, `${F.qty(p.quantity)} ${p.unit}`].filter(Boolean).join(', '), search: `${p.code} ${p.brand} ${p.category}` })) }, opts));

  const cost = p => (can('products.costView') ? F.amount(p.purchasePrice) : 'Hidden');
  const COLUMNS = [
    { key: 'category', label: 'Category', width: 116 }, { key: 'brand', label: 'Brand', width: 98 }, { key: 'name', label: 'Name', cls: 'wrap', text: E.products.ownName, sort: E.products.ownName }, { key: 'quantity', label: 'Quantity', num: true, width: 84, text: p => F.qty(p.quantity) }, { key: 'unit', label: 'Unit', width: 62 },
    { key: 'rack', label: 'Rack', width: 68 }, { key: 'code', label: 'Code', width: 122 }, { key: 'purchasePrice', label: 'Purchase price', num: true, width: 118, text: cost }, { key: 'mrp', label: 'MRP', num: true, width: 92, text: p => F.amount(p.mrp) }, { key: 'measurement', label: 'Measurement', width: 146 },
  ];
  function filtered() {
    const words = U.key(filter.q).split(' ').filter(Boolean), has = (v, q) => !q || U.key(v).includes(U.key(q));
    return E.products.list().filter(p => has(p.category, filter.category) && has(p.brand, filter.brand) && (!filter.rack || U.key(p.rack) === U.key(filter.rack)) && words.every(w => `${p.name} ${p.code} ${p.rack} ${p.brand} ${p.category} ${p.measurement}`.toLowerCase().includes(w)));
  }

  E.route('products', root => {
    const go = p => E.router.go(`#/products/${p.id}${can('products.edit') ? '/edit' : ''}`);
    const btn = E.page({
      title: 'Product Master', sub: 'Click a row to select it. Double-click to edit.', refresh: () => table.draw(),
      actions: [
        { id: 'view', label: 'View', disabled: true, onClick: () => E.router.go(`#/products/${table.selected.id}`) }, can('products.edit') && { id: 'edit', label: 'Edit', disabled: true, onClick: () => go(table.selected) },
        can('products.delete') && { id: 'del', label: 'Delete', danger: true, disabled: true, onClick: async () => { if (await remove(table.selected)) table.draw(); } },
        can('products.import') && { id: 'import', label: 'Import Excel', href: '#/products/import' }, can('products.export') && { id: 'export', label: 'Export Excel', onClick: b => ui.run(async () => { if (!table.data.length) throw new E.AppError('There are no products to export.'); await E.importer.exportProducts(table.data); ui.toast(`${U.plural(table.data.length, 'product')} exported`, 'ok'); }, { button: b }) },
        can('products.create') && { id: 'add', label: 'Add product', primary: true, href: '#/products/new' },
      ],
    });
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="category"></i><i data-slot="brand"></i><i data-slot="rack"></i><button type="button" class="btn" data-clear>Clear filters</button></div>');
    const set = k => v => { filter[k] = v; sync(); table.reset(); }, sync = () => { bar.querySelector('[data-clear]').hidden = !Object.values(filter).some(Boolean); };
    const q = ui.search({ placeholder: 'Search name, code or rack', value: filter.q, onChange: set('q') });
    const pick = (k, label, options) => ui.combo({ label: `Filter by ${k}`, placeholder: label, value: filter[k], options, onChange: set(k) });
    const c = pick('category', 'All categories', () => E.masters.all('categories').map(x => x.name)), b = pick('brand', 'All brands', () => E.masters.all('brands').map(x => x.name)), r = pick('rack', 'All racks', () => E.products.racks());
    ui.fill(bar, { q, category: c, brand: b, rack: r });
    bar.querySelector('[data-clear]').onclick = () => { for (const k of Object.keys(filter)) filter[k] = ''; q.value = ''; [c, b, r].forEach(x => x.set('')); sync(); table.reset(); };
    const table = ui.table({
      id: 'products', sheet: true, mode: 'select', columns: COLUMNS, rows: filtered, onOpen: go,
      onSelect: p => ['view', 'edit', 'del'].forEach(k => { if (btn[k]) btn[k].disabled = !p; }),
      empty: () => (E.products.list().length ? ui.empty('No product matches', 'Try another search, or clear the filters.') : ui.empty('The Product Master is empty', can('products.import') ? 'Import your Excel sheet to bring in every product with its rack and code, or add them one by one.' : 'No products have been added yet.', can('products.import') ? '<a class="btn primary" href="#/products/import">Import from Excel</a>' : '')),
    });
    root.append(bar, table.el); sync();
  }, { perm: 'products.view', nav: 'products' });

  async function remove(p) {
    const used = E.stock.moves(p.id).some(m => m.type !== 'OPENING');
    const ok = await ui.confirm({ title: `Delete ${p.name}?`, message: `${p.quantity ? `${F.qty(p.quantity)} ${p.unit} in stock will be written off. ` : ''}It will no longer appear in the Product Master or billing.${used ? ' Past bills, receipts and stock movements are kept.' : ''}`, ok: 'Delete product', danger: true });
    if (!ok) return false;
    return ui.run(async () => { await E.products.remove(p.id); ui.toast('Product deleted', 'ok'); return true; });
  }

  /* ---------- add and edit ---------- */
  function editor(root, old, start = {}) {
    const p = old || start, s = E.settings.get('product'), baseQuantity = old ? old.quantity : undefined, lockQty = old && !can('inventory.adjust'), lockCost = !can('products.costEdit'), hideCost = !can('products.costView');
    const add = (kind, what) => ({ options: names(kind), newLabel: can('masters.edit') ? t => `Add ${what} “${t}”` : undefined });
    const form = ui.form([
      Object.assign({ name: 'category', label: 'Category', type: 'combo', value: p.category || '' }, add('categories', 'category')),
      Object.assign({ name: 'brand', label: 'Brand', type: 'combo', value: p.brand || '' }, add('brands', 'brand')),
      { name: 'name', label: 'Name', value: E.products.ownName(p) },
      { name: 'quantity', label: 'Quantity', type: 'num', value: old ? p.quantity : '', disabled: lockQty, hint: old ? (lockQty ? 'Changes through receipts, sales and adjustments.' : 'Changing this records a stock adjustment.') : 'Opening stock', onChange: v => { if (old) form.show('reason', U.parseNum(v) !== baseQuantity); } },
      Object.assign({ name: 'unit', label: 'Unit', type: 'combo', value: p.unit || '' }, add('units', 'unit')),
      { name: 'rack', label: 'Rack', type: 'combo', required: s.needRack, value: p.rack || '', options: () => E.products.racks(), newLabel: t => `Use rack ${t}`, hint: 'Shown to staff only, never on customer bills.' },
      { name: 'code', label: 'Code', required: s.needCode && !s.autoCode, value: p.code, hint: s.autoCode ? 'Scan or type it. Leave blank to use the next number.' : 'Scan the barcode or type it.' },
      { name: 'purchasePrice', label: 'Purchase price', type: 'num', value: hideCost ? '' : old ? p.purchasePrice : p.purchasePrice || '', disabled: lockCost || hideCost, placeholder: hideCost ? 'Hidden' : '', hint: lockCost ? 'Your role cannot change this.' : '' },
      { name: 'mrp', label: 'MRP', type: 'num', value: p.mrp ?? '' },
      { name: 'measurement', label: 'Measurement', type: 'measure', value: p.measurement },
      { name: 'reason', label: 'Reason for the quantity change', type: 'combo', span: 2, options: () => E.settings.get('inventory').reasons },
    ]);
    form.show('reason', false);
    form.input('code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); form.focus('purchasePrice'); } });   // a scanner ends with Enter
    const save = (b, another) => ui.run(async () => {
      const d = form.read(); if (hideCost && old) d.purchasePrice = old.purchasePrice;
      const cost_ = U.parseNum(d.purchasePrice), mrp = U.parseNum(d.mrp);
      if (cost_ > 0 && mrp > 0 && mrp < cost_ && !await ui.confirm({ title: 'MRP is below the purchase price', message: `MRP ${F.money(mrp)} is less than the purchase price ${F.money(cost_)}. Save it anyway?`, ok: 'Save anyway' })) return;
      const others = old && U.codeKey(old.code) === U.codeKey(d.code) ? [] : E.products.allByCode(d.code);
      if (others.length) {
        if (!await ui.confirm({ title: 'This code is already in use', message: `“${U.clean(d.code)}” already belongs to ${others[0].name}${others.length > 1 ? ` and ${U.plural(others.length - 1, 'other product')}` : ''}. Products can share a code, but scanning it will then ask which product you mean.`, ok: 'Use the same code' })) return;
        d.sameCode = true;
      }
      const rec = old ? await E.products.update(old.id, d, { reason: d.reason, baseQuantity }) : await E.products.create(d);
      form.clean(); ui.toast(old ? 'Product saved' : `${E.products.get(rec.id).name} added`, 'ok');
      if (another) { root.innerHTML = ''; editor(root, null, { category: d.category, brand: d.brand, unit: d.unit, rack: d.rack }); } else E.router.go(old ? `#/products/${old.id}` : '#/products');
    }, { form, button: b });
    E.page({ title: old ? 'Edit product' : 'Add product', sub: old ? old.name : '', back: old ? `#/products/${old.id}` : '#/products', guard: () => form.dirty(),
      actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(old ? `#/products/${old.id}` : '#/products') }, !old && { id: 'more', label: 'Save and add another', onClick: b => save(b, true) }, { id: 'save', label: 'Save', primary: true, onClick: b => save(b) }] });
    const panel = ui.node('<section class="panel narrow"><div class="pad"></div></section>'); panel.firstElementChild.append(form.el); root.append(panel); form.focus(old || start.category ? 'name' : 'category');
  }
  E.route('products/new', root => editor(root, null), { perm: 'products.create', nav: 'products' });
  E.route('products/new/:code', (root, { code }) => editor(root, null, { code }), { perm: 'products.create', nav: 'products' });
  const find = id => { const p = E.products.get(id); if (!p || p.deletedAt) throw new E.AppError('This product has been deleted.'); return p; };
  E.route('products/:id/edit', (root, { id }) => editor(root, find(id)), { perm: 'products.edit', nav: 'products' });

  /* ---------- detail ---------- */
  E.views.movementColumns = (withItem = true) => [
    { key: 'at', label: 'When', width: 160, text: m => F.dateTime(m.at), sort: m => m.at + m.seq / 1e6 }, withItem && { key: 'name', label: 'Product' }, withItem && { key: 'code', label: 'Code', width: 130 }, { key: 'rack', label: 'Rack', width: 74 }, { key: 'type', label: 'Movement', width: 160, text: m => E.stock.TYPES[m.type] },
    { key: 'qty', label: 'Change', num: true, width: 100, text: m => (m.type === 'TRANSFER' ? 'Moved' : (m.qty > 0 ? '+' : '−') + F.qty(Math.abs(m.qty))) }, { key: 'after', label: 'Balance', num: true, width: 110, text: m => `${F.qty(m.after)} ${m.unit}` },
    { key: 'refNo', label: 'Document', width: 105 }, { key: 'note', label: 'Note' }, { key: 'by', label: 'By', width: 130 },
  ].filter(Boolean);
  E.route('products/:id', (root, { id }) => {
    const p = find(id);
    E.page({ title: p.name, back: '#/products', refresh: () => E.router.refresh(), actions: [can('products.delete') && { id: 'del', label: 'Delete', danger: true, onClick: async () => { if (await remove(p)) E.router.go('#/products'); } }, can('products.edit') && { id: 'edit', label: 'Edit', primary: true, href: `#/products/${id}/edit` }] });
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Category', p.category], ['Brand', p.brand], ['Name', E.products.ownName(p)], ['Quantity', `${esc(F.qty(p.quantity))} ${ui.stockPill(p)}`, true], ['Unit', p.unit], ['Rack', ui.rack(p.rack), true], ['Code', p.code], ['Purchase price', can('products.costView') ? F.money(p.purchasePrice) : 'Hidden'], ['MRP', F.money(p.mrp)], ['Measurement', p.measurement]])}</div></section>`));
    if (can('inventory.view')) { root.append(ui.node('<h2>Stock movements</h2>')); root.append(ui.table({ columns: E.views.movementColumns(false), rows: () => E.stock.moves(id), sort: { key: 'at', dir: 'desc' }, empty: ui.empty('No movements yet', 'Receipts, sales and adjustments of this product will show here.') }).el); }
    root.append(ui.node(`<p class="muted">Added by ${esc(p.createdBy)}, ${F.dateTime(p.createdAt)}. Last changed by ${esc(p.updatedBy)}, ${F.dateTime(p.updatedAt)}.</p>`));
  }, { perm: 'products.view', nav: 'products' });
})(window.ERP);
