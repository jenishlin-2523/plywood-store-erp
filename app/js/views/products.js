/* Product Master: list, form and detail. The nine fields of the client's sheet, in its order, then the fields added later. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, can = p => E.auth.can(p);
  const names = kind => () => E.masters.active(kind).map(x => x.name);
  const filter = { q: '', category: '', brand: '', rack: '', thickness: '' };

  /** Product search used wherever a document needs a product. */
  E.views.productPicker = opts => ui.combo(Object.assign({ strict: true, placeholder: 'Type a name or code', minWidth: 420, options: () => E.products.list().map(p => ({ value: p.id, label: p.name, hint: [E.products.sizeOf(p), p.rack && `Rack ${p.rack}`, `${F.qty(p.quantity)} ${p.unit}`].filter(Boolean).join(', '), search: E.products.searchText(p) })) }, opts));

  const cost = p => (can('products.costView') ? F.amount(p.purchasePrice) : 'Hidden');
  const COLUMNS = [
    { key: 'category', label: 'Category', width: 116 }, { key: 'brand', label: 'Brand', width: 98 }, { key: 'name', label: 'Name', cls: 'wrap', text: E.products.ownName, sort: E.products.ownName }, { key: 'quantity', label: 'Quantity', num: true, width: 84, text: p => F.qty(p.quantity) }, { key: 'unit', label: 'Unit', width: 62 },
    { key: 'rack', label: 'Rack', width: 68 }, { key: 'code', label: 'Code', width: 122 }, { key: 'purchasePrice', label: 'Purchase price', num: true, width: 118, text: cost }, { key: 'mrp', label: 'MRP', num: true, width: 92, text: p => F.amount(p.mrp) }, { key: 'measurement', label: 'Measurement', width: 146 },
    { key: 'thickness', label: 'Thickness', width: 92, sort: p => p.thickMm ?? p.thickness }, { key: 'sellingPrice', label: 'Selling price', num: true, width: 108, sort: E.sales.priceOf, text: p => (p.sellingPrice ? F.amount(p.sellingPrice) : '') },
  ];
  function filtered() {
    const words = U.key(filter.q).split(' ').filter(Boolean), has = (v, q) => !q || U.key(v).includes(U.key(q));
    return E.products.list().filter(p => has(p.category, filter.category) && has(p.brand, filter.brand) && (!filter.rack || U.key(p.rack) === U.key(filter.rack)) && (!filter.thickness || U.key(p.thickness) === U.key(filter.thickness)) && words.every(w => E.products.searchText(p).includes(w)));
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
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="category"></i><i data-slot="brand"></i><i data-slot="rack"></i><i data-slot="thickness"></i><button type="button" class="btn" data-clear>Clear filters</button></div>');
    const set = k => v => { filter[k] = v; sync(); table.reset(); }, sync = () => { bar.querySelector('[data-clear]').hidden = !Object.values(filter).some(Boolean); };
    const q = ui.search({ placeholder: 'Search name, code, barcode or rack', value: filter.q, onChange: set('q') });
    const pick = (k, label, options) => ui.combo({ label: `Filter by ${k}`, placeholder: label, value: filter[k], options, onChange: set(k) });
    const c = pick('category', 'All categories', () => E.masters.all('categories').map(x => x.name)), b = pick('brand', 'All brands', () => E.masters.all('brands').map(x => x.name)), r = pick('rack', 'All racks', () => E.products.racks()), th = pick('thickness', 'Any thickness', () => E.products.thicknesses());
    ui.fill(bar, { q, category: c, brand: b, rack: r, thickness: th });
    bar.querySelector('[data-clear]').onclick = () => { for (const k of Object.keys(filter)) filter[k] = ''; q.value = ''; [c, b, r, th].forEach(x => x.set('')); sync(); table.reset(); };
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
    const p = old || start, s = E.settings.get('product'), baseQuantity = old ? old.quantity : undefined, baseRev = old ? old.rev || 0 : undefined, bars = can('barcodes.manage'), lockQty = old && !can('inventory.adjust'), lockCost = !can('products.costEdit'), hideCost = !can('products.costView');
    const add = (kind, what) => ({ options: names(kind), newLabel: can('masters.edit') ? t => `Add ${what} “${t}”` : undefined });
    /* Switching between square feet and square metres converts the quantity and prices on the form, unless the tick is taken off. */
    const K = E.units, was = old && E.data.get('units', old.unitId), NUMS = [['quantity', U.qty], ['purchasePrice', U.money], ['mrp', U.money], ['sellingPrice', U.money]], shown = (n, round) => (n === null || n === undefined || n === '' ? '' : round(n));
    let now = old, unitNow = was;                         // the product as the form shows it, and in which unit
    const baseOf = () => (now ? U.qty(now.quantity) : undefined);
    function follow() {
      if (!old) return; const to = E.masters.byName('units', form.get('unit')), swap = K.opposite(was, to);
      form.show('convert', swap); const next = swap && form.get('convert') ? to : was; if (next === unitNow) return;
      const after = next === was ? old : Object.assign({}, old, K.after('products', old, K.factor(was, next))), k = K.factor(unitNow, next);
      for (const [f, round] of NUMS) { const n = U.parseNum(form.get(f)); if (n === null || Number.isNaN(n)) continue; form.set(f, shown(n === round(now[f] || 0) ? after[f] : f === 'quantity' ? n * k : n / k, round)); }
      now = after; unitNow = next; form.show('reason', U.parseNum(form.get('quantity')) !== baseOf());
    }
    const form = ui.form([
      Object.assign({ name: 'category', label: 'Category', type: 'combo', value: p.category || '' }, add('categories', 'category')),
      Object.assign({ name: 'brand', label: 'Brand', type: 'combo', value: p.brand || '' }, add('brands', 'brand')),
      { name: 'name', label: 'Name', value: E.products.ownName(p) },
      { name: 'quantity', label: 'Quantity', type: 'num', value: old ? U.qty(p.quantity) : '', disabled: lockQty, hint: old ? (lockQty ? 'Changes through receipts, sales and adjustments.' : 'Changing this records a stock adjustment.') : 'Opening stock', onChange: v => { if (old) form.show('reason', U.parseNum(v) !== baseOf()); } },
      Object.assign({ name: 'unit', label: 'Unit', type: 'combo', value: p.unit || '', onChange: () => follow() }, add('units', 'unit')),
      old && { name: 'convert', label: 'Convert the quantity and prices to this unit. Take the tick off only if the old unit was entered by mistake.', type: 'check', value: true, span: 2, onChange: () => follow() },
      { name: 'rack', label: 'Rack', type: 'combo', required: s.needRack, value: p.rack || '', options: () => E.products.racks(), newLabel: t => `Use rack ${t}`, hint: 'Shown to staff only, never on customer bills.' },
      { name: 'code', label: 'Code', required: s.needCode && !s.autoCode, value: p.code, hint: s.autoCode ? 'Scan or type it. Leave blank to use the next number.' : 'Scan it or type it.', buttons: [E.views.scanButton(v => form.set('code', v))] },
      { name: 'purchasePrice', label: 'Purchase price', type: 'num', value: hideCost ? '' : old ? shown(p.purchasePrice, U.money) : p.purchasePrice || '', disabled: lockCost || hideCost, placeholder: hideCost ? 'Hidden' : '', hint: lockCost ? 'Your role cannot change this.' : '' },
      { name: 'mrp', label: 'MRP', type: 'num', value: shown(p.mrp, U.money) },
      { name: 'measurement', label: 'Measurement', type: 'measure', value: p.measurement },
      { name: 'thickness', label: 'Thickness', type: 'combo', value: p.thickness || '', placeholder: `Such as 5 ${s.thicknessUnits[0] || 'mm'}`, options: () => E.products.thicknesses(), newLabel: t => `Use ${U.readThickness(t, s.thicknessUnits[0]).text}`, hint: 'For glass and plywood' },
      { name: 'sellingPrice', label: 'Selling price', type: 'num', value: shown(p.sellingPrice, U.money), hint: E.settings.get('billing').mrpDiscount ? `Used on new bills. Blank: MRP less ${F.pct(E.settings.get('billing').mrpDiscount)}.` : 'Used on new bills. Blank: the MRP.' },
      { name: 'barcode', label: 'Barcode', value: p.barcode || '', disabled: !bars, hint: bars ? 'Separate several with a comma. The Code can be scanned too.' : 'Your role cannot change barcodes.',
        buttons: bars && [E.views.scanButton(v => form.set('barcode', E.barcodes.read([...E.barcodes.read(form.get('barcode')), v]).join(', '))), { label: 'Generate', title: 'Make a barcode for goods that came without one', onClick: b => ui.run(async () => { const c = await E.barcodes.next(); form.set('barcode', E.barcodes.read([...E.barcodes.read(form.get('barcode')), c]).join(', ')); form.touch(); }, { button: b }) }] },
      { name: 'notes', label: 'Notes', type: 'area', rows: 3, value: p.notes || '', span: 2, hint: 'Optional. For staff, not printed on bills.' },
      { name: 'reason', label: 'Reason for the quantity change', type: 'combo', span: 2, options: () => E.settings.get('inventory').reasons },
    ]);
    form.show('reason', false); if (old) form.show('convert', false);
    form.input('code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); form.focus('purchasePrice'); } });   // a scanner ends with Enter
    const save = (b, another) => ui.run(async () => {
      const d = form.read(); if (hideCost && old) delete d.purchasePrice; d.convert = !!d.convert && unitNow !== was;
      const cost_ = U.parseNum(d.purchasePrice), mrp = U.parseNum(d.mrp);
      if (cost_ > 0 && mrp > 0 && mrp < cost_ && !await ui.confirm({ title: 'MRP is below the purchase price', message: `MRP ${F.money(mrp)} is less than the purchase price ${F.money(cost_)}. Save it anyway?`, ok: 'Save anyway' })) return;
      const others = old && U.codeKey(old.code) === U.codeKey(d.code) ? [] : E.products.allByCode(d.code);
      if (others.length) {
        if (!await ui.confirm({ title: 'This code is already in use', message: `“${U.clean(d.code)}” already belongs to ${others[0].name}${others.length > 1 ? ` and ${U.plural(others.length - 1, 'other product')}` : ''}. Products can share a code, but scanning it will then ask which product you mean.`, ok: 'Use the same code' })) return;
        d.sameCode = true;
      }
      const rec = old ? await E.products.update(old.id, d, { reason: d.reason, baseQuantity, baseRev }) : await E.products.create(d);
      form.clean(); ui.toast(old ? 'Product saved' : `${E.products.get(rec.id).name} added`, 'ok');
      if (another) { root.innerHTML = ''; editor(root, null, { category: d.category, brand: d.brand, unit: d.unit, rack: d.rack, thickness: d.thickness }); } else E.router.go(old ? `#/products/${old.id}` : '#/products');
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
  /** What a movement did to the stock, in one short text. Moving a rack and converting the unit change no goods. */
  E.views.changeText = m => (m.type === 'TRANSFER' ? 'Moved' : m.type === 'UNIT' ? 'Converted' : (m.qty > 0 ? '+' : '−') + F.qty(Math.abs(m.qty)));
  E.views.movementColumns = (withItem = true) => [
    { key: 'at', label: 'When', width: 160, text: m => F.dateTime(m.at), sort: m => m.at + m.seq / 1e6 }, withItem && { key: 'name', label: 'Product' }, withItem && { key: 'code', label: 'Code', width: 130 }, { key: 'rack', label: 'Rack', width: 74 }, { key: 'type', label: 'Movement', width: 160, text: m => E.stock.TYPES[m.type] },
    { key: 'qty', label: 'Change', num: true, width: 100, text: E.views.changeText }, { key: 'after', label: 'Balance', num: true, width: 110, text: m => `${F.qty(m.after)} ${m.unit}` },
    { key: 'refNo', label: 'Document', width: 105 }, { key: 'note', label: 'Note' }, { key: 'by', label: 'By', width: 130 },
  ].filter(Boolean);
  E.route('products/:id', (root, { id }) => {
    const p = find(id);
    const cost = can('products.costView'), codes = [...E.barcodes.of(id), ...(p.code && !E.barcodes.of(id).includes(p.code) ? [p.code] : [])];
    const label = () => E.views.labels({ name: p.name, detail: E.products.sizeOf(p), codes, prices: [p.mrp > 0 && { value: `MRP ${F.money(p.mrp)}`, label: `MRP ${F.money(p.mrp)}` }, E.sales.priceOf(p) > 0 && { value: F.money(E.sales.priceOf(p)), label: `Selling price ${F.money(E.sales.priceOf(p))}` }].filter(Boolean) });
    E.page({ title: p.name, back: '#/products', refresh: () => E.router.refresh(), actions: [codes.length && { id: 'label', label: 'Print label', onClick: label }, E.sales.priceOf(p) > 0 && can('billing.create') && { id: 'bill', label: 'Add to bill', onClick: () => E.views.startBill([{ kind: 'product', productId: id }]) }, can('products.delete') && { id: 'del', label: 'Delete', danger: true, onClick: async () => { if (await remove(p)) E.router.go('#/products'); } }, can('products.edit') && { id: 'edit', label: 'Edit', primary: true, href: `#/products/${id}/edit` }] });
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Category', p.category], ['Brand', p.brand], ['Name', E.products.ownName(p)], ['Quantity', `${esc(F.qty(p.quantity))} ${ui.stockPill(p)}`, true], ['Unit', p.unit], ['Rack', ui.rack(p.rack), true], ['Code', p.code], ['Purchase price', can('products.costView') ? F.money(p.purchasePrice) : 'Hidden'], ['MRP', F.money(p.mrp)], ['Measurement', p.measurement], ['Thickness', p.thickness], ['Selling price', p.sellingPrice ? F.money(p.sellingPrice) : `${F.money(E.sales.priceOf(p))} (from the MRP)`], cost && E.sales.priceOf(p) > 0 && p.purchasePrice > 0 && ['Profit on one, before GST', F.money(E.sales.priceOf(p) * (E.tax.cfg().mrpInclusive ? 1 / (1 + E.tax.rateFor(p) / 100) : 1) - p.purchasePrice)], ['Barcode', p.barcode]])}${p.notes ? `<dl class="facts one" data-notes><div><dt>Notes</dt><dd dir="auto">${esc(p.notes)}</dd></div></dl>` : ''}</div></section>`));
    const left = can('glass.view') ? E.glass.pieces().filter(x => x.productId === id) : [];
    if (left.length) root.append(ui.node(`<p>Cut pieces and leftovers of this glass: ${left.slice(0, 12).map(x => `<a href="#/glass/pieces/${x.id}">${esc(x.no)}</a> (${esc(x.size)}${x.qty > 1 ? `, ${x.qty}` : ''})`).join(', ')}${left.length > 12 ? ` and ${left.length - 12} more` : ''}</p>`));
    if (can('inventory.view')) { root.append(ui.node('<h2>Stock movements</h2>')); root.append(ui.table({ columns: E.views.movementColumns(false), rows: () => E.stock.moves(id), sort: { key: 'at', dir: 'desc' }, empty: ui.empty('No movements yet', 'Receipts, sales and adjustments of this product will show here.') }).el); }
    const bought = can('purchases.view') ? E.purchases.historyOf(id) : [];
    if (bought.length) { root.append(ui.node('<h2>Purchase history</h2>')); root.append(ui.table({ grow: false, rows: () => E.purchases.historyOf(id).map((x, i) => Object.assign({ id: i }, x)), sort: { key: 'date', dir: 'desc' }, onOpen: x => E.router.go(`#/purchases/receipts/${x.grn.id}`), columns: [{ key: 'date', label: 'Date', width: 120, sort: x => x.grn.at, text: x => F.date(x.grn.date) }, { key: 'no', label: 'Receipt', width: 120, text: x => x.grn.no }, { key: 'supplier', label: 'Supplier', text: x => x.grn.supplier.name }, { key: 'bill', label: 'Supplier bill', width: 140, text: x => x.grn.billNo }, { key: 'qty', label: 'Quantity', num: true, width: 120, sort: x => x.line.qty, text: x => `${F.qty(x.line.qty)} ${x.line.unit}` }, cost && { key: 'price', label: 'Purchase rate', num: true, width: 130, sort: x => x.line.price, text: x => F.money(x.line.price) }].filter(Boolean) }).el); }
    root.append(ui.node(`<p class="muted">Added by ${esc(p.createdBy)}, ${F.dateTime(p.createdAt)}. Last changed by ${esc(p.updatedBy)}, ${F.dateTime(p.updatedAt)}.</p>`));
  }, { perm: 'products.view', nav: 'products' });
})(window.ERP);
