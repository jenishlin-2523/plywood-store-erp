/* Inventory: stock overview, stock actions, movements and racks. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p);
  const filter = { q: '', category: '', rack: '', thickness: '', status: '' };

  /** Works out an area from width  /**
   * Works out an area from width, height and pieces, for goods sold by the square foot or square metre.
   * size: what was entered before. price: shows the amount. rates: lets the user choose between the product's own prices.
   * Resolves { qty, dims, size, price } or null. size is null when only the area was typed.
   */
  E.views.areaDialog = (product, { title = 'Enter the size', confirm = 'Use this area', price, max, size, rates = false } = {}) => {
    const A = E.glass.areaUnitOf(product), was = size || {}, per = `per ${A.unitName}`;
    const sell = E.sales.priceOf(product), choice = [[sell, 'Selling price'], [product.mrp, 'MRP']].filter(([n, l]) => n > 0 && !(l === 'MRP' && n === sell)).map(([value, l]) => ({ value, label: `${F.amount(value)} (${l})` }));
    const rate = () => (rates ? U.parseNum(form.get('rate')) : price);
    /* Returns what was typed so far. With `strict`, problems are raised as errors next to the field. */
    const read = strict => {
      const d = form.read(), direct = U.parseNum(d.area), bad = (k, m) => { if (strict) throw new E.AppError(m, { [k]: m }); return null; };
      if (direct) { if (Number.isNaN(direct) || direct < 0) return bad('area', 'Enter the area as a number above zero.'); return { qty: U.round(direct, A.decimals), dims: '', size: null }; }
      const s = { u: d.du };
      for (const [k, l] of [['w', 'Width'], ['h', 'Height']]) { try { s[k] = E.glass.readSide(d[k], l, d.du); } catch (e) { return bad(k, e.message); } }
      try { s.pcs = E.glass.readCount(U.clean(d.pcs) === '' ? 1 : d.pcs); } catch (e) { return bad('pcs', e.message); }
      return { qty: E.glass.areaOf(s, A.areaUnit, A.decimals).total, dims: U.dimsText(s), size: s };
    };
    const say = () => {
      const a = read(false), r = rate(), over = a && max !== undefined && E.stock.short(a.qty, max, product.unitId) ? `Only ${F.qty(max)} ${A.unitName} in stock.` : '';
      out.className = `note ${over ? 'bad' : ''}`;
      if (!a || !(a.qty > 0)) { out.textContent = 'Enter width, height and pieces, or type the area.'; return; }
      const money = r > 0 ? r : 0, list = a.size ? E.glass.steps(a.size, { areaUnit: A.areaUnit, decimals: A.decimals, unitName: A.unitName, price: money }) : [`${F.qty(a.qty)} ${A.unitName}${money ? ` x ${F.money(money)} = ${F.money(a.qty * money)}` : ''}`];
      out.innerHTML = `<b data-sum>${F.qty(a.qty)} ${esc(A.unitName)}${money ? ` at ${F.money(money)} = ${F.money(a.qty * money)}` : ''}</b>${a.size ? `<ul class="steps">${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${over ? `<p>${esc(over)}</p>` : ''}`;
    };
    const u0 = was.u || E.settings.get('glass').measureIn, side = k => (was[k] ? U.sizeText(was[k], u0) : '');
    const form = ui.form([{ name: 'w', label: 'Width', type: 'size', unit: u0, value: side('w'), onChange: () => say() }, { name: 'h', label: 'Height', type: 'size', unit: u0, value: side('h'), onChange: () => say() }, { name: 'du', label: 'Measured in', type: 'combo', strict: true, clear: false, value: u0, options: E.glass.UNITS.map(([value, label]) => ({ value, label })), onChange: v => { form.ctl('w').setUnit(v); form.ctl('h').setUnit(v); say(); } }, { name: 'pcs', label: 'Pieces', type: 'num', value: was.pcs || 1, onChange: () => say() },
      rates && { name: 'rate', label: `Rate ${per}`, type: 'combo', value: price, options: choice, placeholder: 'Type a rate', span: 2, hint: 'Choose a price of this product, or type another.', onChange: () => say() }, { name: 'area', label: `Or type the area in ${A.unitName}`, type: 'num', span: rates ? 2 : 4, onChange: () => say() }].filter(Boolean), { cols: 4 });
    if (rates) form.input('rate').addEventListener('input', () => say());
    const body = ui.node('<div style="display:grid;gap:12px"></div>'), out = ui.node('<div class="note" aria-live="polite"></div>'); body.append(ui.node(`<p dir="auto"><b>${esc(product.name)}</b>${E.products.sizeOf(product) ? ` <span class="muted">${esc(E.products.sizeOf(product))}</span>` : ''}</p>`), form.el, out); say();
    let res = null; return ui.dialog({ title, body, form, saveLabel: confirm, discardLabel: 'Cancel', width: 620, onSave: async () => {
      res = read(true); if (!(res.qty > 0)) throw new E.AppError('This size is too small to work out an area.'); if (max !== undefined && E.stock.short(res.qty, max, product.unitId)) throw new E.AppError(`Only ${F.qty(max)} ${A.unitName} in stock.`);
      if (rates) { const r = rate(); if (r === null || Number.isNaN(r) || r <= 0) throw new E.AppError('Enter a rate above zero.', { rate: 'Enter a rate above zero.' }); if (product.mrp > 0 && r > product.mrp + 0.005) throw new E.AppError(`The rate cannot be above the MRP of ${F.money(product.mrp)}.`, { rate: `The MRP is ${F.money(product.mrp)}.` }); res.price = U.money(r); } else res.price = price;
    } }).then(ok => (ok ? res : null));
  };

  const ACTIONS = { receive: ['Receive stock', 'inventory.receive'], defect: ['Defect stock', 'inventory.issue'], adjust: ['Adjust stock', 'inventory.adjust'], transfer: ['Move to another rack', 'inventory.transfer'], level: ['Set low-stock level', 'inventory.adjust'] };
  E.views.onlyLowStock = () => { Object.assign(filter, { q: '', category: '', rack: '', thickness: '', status: 'alert' }); };
  async function act(kind, productId) {
    let p = productId ? E.products.get(productId) : null;
    const facts = ui.node('<div class="note"></div>'), draw = () => {
      facts.innerHTML = p ? `${ui.rack(p.rack)} &nbsp; In stock: <b>${F.qty(p.quantity)} ${esc(p.unit)}</b>` : 'Choose a product to see its rack and stock.';
      const u = p && E.data.get('units', p.unitId); if (u && u.area && ['receive', 'defect', 'adjust'].includes(kind)) { const b = ui.node('<button type="button" class="btn sm" style="margin-inline-start:10px">Work out from size</button>'); b.onclick = async () => { const a = await E.views.areaDialog(p); if (a) { form.set('qty', a.qty); if (a.dims && kind !== 'adjust') form.set('note', U.clean(`${form.get('note')} ${a.dims}`)); } }; facts.append(b); }
    };
    const product = { name: 'product', label: 'Product', type: 'combo', strict: true, required: true, span: 2, value: productId || '', minWidth: 420, placeholder: 'Type a name or code', options: () => E.products.list().map(x => ({ value: x.id, label: x.name, hint: [E.products.sizeOf(x), x.rack && `Rack ${x.rack}`, `${F.qty(x.quantity)} ${x.unit}`].filter(Boolean).join(', '), search: E.products.searchText(x) })), onChange: v => { p = v ? E.products.get(v) : null; draw(); if (kind === 'level' && p) form.set('qty', ownLevel(p.id)); } }, ownLevel = id => { const l = E.data.get('stockLevels', id); return l ? U.qty(l.min) : ''; };
    const costly = can('products.costEdit');
    const form = ui.form({
      receive: [product, { name: 'qty', label: 'Quantity received', type: 'num', required: true }, { name: 'rate', label: 'Purchase price per unit', type: 'num', disabled: !costly, hint: 'Optional' }, costly && { name: 'updateCost', label: 'Save this as the Purchase price in the Product Master', type: 'check', value: E.settings.get('inventory').updateCostOnReceipt, span: 2 }, { name: 'note', label: 'Note', span: 2, hint: 'Where it came from. For a supplier bill, use Purchases > Receive goods instead.' }],
      defect: [product, { name: 'qty', label: 'Defective quantity', type: 'num', required: true, hint: 'This is taken out of stock' }, { name: 'note', label: 'What is wrong', type: 'combo', options: ['Damaged', 'Broken', 'Scratched', 'Manufacturing defect'], hint: 'Optional' }],
      adjust: [product, { name: 'qty', label: 'Counted quantity', type: 'num', required: true, hint: 'What is actually on the rack now' }, { name: 'reason', label: 'Reason', type: 'combo', options: () => E.settings.get('inventory').reasons }, { name: 'note', label: 'Note', span: 2 }],
      transfer: [product, { name: 'rack', label: 'New rack', type: 'combo', required: true, options: () => E.products.racks(), newLabel: t => `Use rack ${t}` }, { name: 'note', label: 'Note' }],
      level: [product, { name: 'qty', label: 'Warn at or below', type: 'num', value: productId ? ownLevel(productId) : '', hint: `Leave blank for the default, ${F.qty(p ? E.stock.defaultLevel(p) : E.settings.get('inventory').lowStock)}` }],
    }[kind]);
    const body = ui.node('<div style="display:grid;gap:12px"></div>'); body.append(facts, form.el); draw();
    const ok = await ui.dialog({ title: ACTIONS[kind][0], body, form, ready: el => { if (productId) setTimeout(() => $(`[data-field="${kind === 'transfer' ? 'rack' : 'qty'}"] input`, el).focus()); }, onSave: async () => {
      const d = form.read(), uv = p ? E.units.turn(p) : undefined; if (!d.product) throw new E.AppError('Choose a product.', { product: 'Choose a product from the list.' });
      if (kind === 'receive') await E.stock.receive({ productId: d.product, qty: d.qty, rate: d.rate, note: d.note, updateCost: !!d.updateCost, uv });
      if (kind === 'defect') await E.stock.defect({ productId: d.product, qty: d.qty, note: d.note, uv });
      if (kind === 'adjust') await E.stock.adjust({ productId: d.product, actual: d.qty, reason: d.reason, note: d.note, uv });
      if (kind === 'transfer') await E.stock.transfer({ productIds: [d.product], toRack: d.rack, note: d.note });
      if (kind === 'level') await E.stock.setLevel(d.product, d.qty);
    } });
    if (ok) { ui.toast({ receive: 'Stock received', defect: 'Defect stock recorded', adjust: 'Stock adjusted', transfer: 'Rack changed', level: 'Low-stock level saved' }[kind], 'ok'); E.router.refresh(); }
  }
  const tabs = on => [{ label: 'Products', href: '#/inventory', on: on === 0 }, { label: 'By type', href: '#/inventory/types', on: on === 3 }, { label: 'By category', href: '#/inventory/categories', on: on === 1 }, { label: 'Movements', href: '#/inventory/movements', on: on === 2 }];

  E.route('inventory', root => {
    const btn = E.page({ title: 'Inventory', tabs: tabs(0), refresh: () => table.draw(), actions: Object.entries(ACTIONS).filter(([, a]) => can(a[1])).map(([k, a]) => ({ id: k, label: a[0], primary: k === 'receive', onClick: () => act(k, table.selected && table.selected.id) })).reverse() });
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="c"></i><i data-slot="r"></i><i data-slot="th"></i><i data-slot="s"></i></div>'), set = k => v => { filter[k] = v; table.reset(); }, value = can('products.costView') && can('finance.view');
    const rows = () => { const w = U.key(filter.q).split(' ').filter(Boolean); return E.products.list().filter(p => (!filter.category || U.key(p.category).includes(U.key(filter.category))) && (!filter.rack || U.key(p.rack) === U.key(filter.rack)) && (!filter.status || (filter.status === 'alert' ? E.stock.statusOf(p) !== 'ok' : E.stock.statusOf(p) === filter.status)) && (!filter.thickness || U.key(p.thickness) === U.key(filter.thickness)) && w.every(x => E.products.searchText(p).includes(x))); };
    ui.fill(bar, { q: ui.search({ placeholder: 'Search name, code, barcode or rack', value: filter.q, onChange: set('q') }), c: ui.combo({ label: 'Filter by category', placeholder: 'All categories', value: filter.category, options: () => E.masters.all('categories').map(x => x.name), onChange: set('category') }), r: ui.combo({ label: 'Filter by rack', placeholder: 'All racks', value: filter.rack, options: () => E.products.racks(), onChange: set('rack') }), th: ui.combo({ label: 'Filter by thickness', placeholder: 'Any thickness', value: filter.thickness, options: () => E.products.thicknesses(), onChange: set('thickness') }),
      s: ui.combo({ label: 'Filter by stock status', strict: true, clear: false, value: filter.status, options: [['', 'Any stock level'], ['alert', 'Low or out of stock'], ['low', 'Low'], ['out', 'Out of stock'], ['ok', 'In stock']].map(([v, label]) => ({ value: v, label })), onChange: set('status') }) });
    const table = ui.table({ id: 'inventory', mode: 'select', rows, onOpen: p => E.router.go(`#/products/${p.id}`),
      columns: [{ key: 'name', label: 'Product', html: p => `<span dir="auto">${esc(p.name)}</span><small>${esc([p.category, p.brand, E.products.sizeOf(p)].filter(Boolean).join(', '))}</small>` }, { key: 'code', label: 'Code', width: 140 }, { key: 'rack', label: 'Rack', width: 84 }, { key: 'quantity', label: 'In stock', num: true, width: 130, text: p => `${F.qty(p.quantity)} ${p.unit}` }, { key: 'level', label: 'Low-stock level', num: true, width: 125, sort: E.stock.levelOf, text: p => F.qty(E.stock.levelOf(p)) }, value && { key: 'value', label: 'Value', num: true, width: 125, sort: E.stock.valueOf, text: p => F.money(E.stock.valueOf(p)) }, { key: 'status', label: 'Status', width: 120, sort: p => ({ out: 0, low: 1, ok: 2 }[E.stock.statusOf(p)]), html: ui.stockPill }].filter(Boolean),
      totals: value ? l => ({ value: F.money(U.sum(l, E.stock.valueOf)) }) : null, empty: () => (E.products.list().length ? ui.empty('No product matches', 'Change the search or filters.') : ui.empty('No stock yet', 'Add products in the Product Master first.')) });
    root.append(bar, table.el); void btn;
  }, { perm: 'inventory.view', nav: 'inventory' });

  E.route('inventory/categories', root => {
    E.page({ title: 'Inventory', tabs: tabs(1), refresh: () => E.router.refresh() }); const r = E.reports.get('stock-category').build({});
    root.append(ui.table({ rows: () => r.rows.map(x => Object.assign({ id: x.k }, x)), columns: r.columns.map(c => ({ key: c.key, label: c.label, num: c.num, text: x => E.reports.text(c, x) })), onOpen: x => { filter.category = x.k === '(blank)' ? '' : x.k; filter.q = filter.rack = filter.thickness = filter.status = ''; E.router.go('#/inventory'); }, empty: ui.empty('No stock yet', 'Add products in the Product Master first.') }).el, ui.node(`<p class="muted">${esc(r.note)}</p>`));
  }, { perm: 'inventory.view', nav: 'inventory' });

  /* Finished goods, raw materials, reusable leftovers and waste are four different things, each with its own stock and history. */
  E.route('inventory/types', root => {
    E.page({ title: 'Inventory', tabs: tabs(3), refresh: () => E.router.refresh() }); const r = E.reports.get('stock-types').build({});
    root.append(ui.table({ grow: false, pager: false, rows: () => r.rows.map((x, i) => Object.assign({ id: i }, x)), columns: r.columns.map(c => ({ key: c.key, label: c.label, num: c.num, text: x => E.reports.text(c, x) })), empty: ui.empty('No stock yet', 'Add products in the Product Master first.') }).el, ui.node(`<p class="muted">${esc(r.note || '')}</p>`));
    const links = [['products.view', 'inventory', 'Finished products', 'Stock of every product, with receiving, adjusting and low-stock levels'], ['materials.view', 'materials', 'Raw materials', 'Their own stock, deducted by production and by bills that use them', 'materials'], ['glass.view', 'glass', 'Cut glass and reusable leftovers', 'Pieces made by cutting, each with its size and history'], ['glass.view', 'glass/history', 'Waste', 'Offcuts that were not kept and pieces that were thrown away']].filter(l => can(l[0]) && (!l[4] || E.settings.moduleOn(l[4])));
    root.append(ui.node(`<section class="panel links">${links.map(l => `<a href="#/${l[1]}"><b>${l[2]}</b><span>${l[3]}</span></a>`).join('')}</section>`));
  }, { perm: 'inventory.view', nav: 'inventory' });

  E.route('inventory/movements', root => {
    E.page({ title: 'Inventory', tabs: tabs(2), refresh: () => table.draw() }); let q = '', type = '';
    const period = ui.period({ value: 'week', onChange: () => table.reset() }), bar = ui.node('<div class="toolbar"><i data-slot="p"></i><i data-slot="t"></i><i data-slot="q"></i></div>');
    ui.fill(bar, { p: period, t: ui.combo({ label: 'Movement', strict: true, clear: false, value: '', options: [{ value: '', label: 'All movements' }, ...Object.entries(E.stock.TYPES).filter(([k]) => !['CONSUMED', 'UNUSED'].includes(k) && (k !== 'ISSUE' || E.stock.moves().some(m => m.type === k))).map(([value, label]) => ({ value, label }))], onChange: v => { type = v; table.reset(); } }), q: ui.search({ placeholder: 'Search product, code or document', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ columns: E.views.movementColumns(), sort: { key: 'at', dir: 'desc' }, rows: () => E.stock.moves().filter(m => { const d = U.isoDate(m.at); return (!period.from || d >= period.from) && (!period.to || d <= period.to) && (!type || m.type === type) && (!q || `${m.name} ${m.code} ${m.refNo} ${m.rack}`.toLowerCase().includes(q)); }), onOpen: m => E.router.go(`#/products/${m.itemId}`), empty: ui.empty('No movements in this period', 'Every receipt, sale, adjustment and rack change is listed here.') });
    root.append(bar, table.el);
  }, { perm: 'inventory.view', nav: 'inventory' });

  /* ---------- racks ---------- */
  E.route('racks', root => {
    E.page({ title: 'Racks', sub: 'Racks come from the Rack field of each product', refresh: () => table.draw() }); let q = '';
    const rows = () => { const m = new Map(); for (const p of E.products.list()) { const g = m.get(p.rack) || { id: p.rack || '-', rack: p.rack, n: 0, low: 0, cats: new Set() }; g.n++; if (E.stock.statusOf(p) !== 'ok') g.low++; g.cats.add(p.category); m.set(p.rack, g); } return [...m.values()].filter(g => !q || U.key(g.rack).includes(q) || E.products.list().some(p => p.rack === g.rack && U.key(p.name).includes(q))); };
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i></div>'); ui.fill(bar, { q: ui.search({ placeholder: 'Search rack number or product', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ id: 'racks', sort: { key: 'rack', dir: 'asc' }, rows, onOpen: g => E.router.go(`#/racks/${encodeURIComponent(g.id)}`), columns: [{ key: 'rack', label: 'Rack', width: 140, html: g => ui.rack(g.rack) }, { key: 'n', label: 'Products', num: true, width: 100 }, { key: 'low', label: 'Low or out of stock', num: true, width: 150 }, { key: 'cats', label: 'Categories', sortable: false, text: g => [...g.cats].join(', ') }], empty: ui.empty('No racks yet', 'Racks appear here once products have a Rack value.') });
    root.append(bar, table.el);
  }, { perm: 'inventory.view', nav: 'racks' });

  E.route('racks/:rack', (root, { rack }) => {
    const name = rack === '-' ? '' : rack, chosen = new Set(), list = () => E.products.list().filter(p => p.rack === name).map(p => p);
    const btn = E.page({ title: name ? `Rack ${name}` : 'Products without a rack', back: '#/racks', refresh: () => E.router.refresh(), actions: [can('inventory.transfer') && { id: 'move', label: 'Move selected', primary: true, disabled: true, onClick: async () => {
      const form = ui.form([{ name: 'rack', label: 'New rack', type: 'combo', required: true, options: () => E.products.racks().filter(r => r !== name), newLabel: t => `Use rack ${t}` }, { name: 'note', label: 'Note' }], { cols: 1 });
      const ok = await ui.dialog({ title: `Move ${U.plural(chosen.size, 'product')}`, width: 400, body: form, form, saveLabel: 'Move', onSave: () => { const d = form.read(); return E.stock.transfer({ productIds: [...chosen], toRack: d.rack, note: d.note }); } });
      if (ok) { ui.toast(`${U.plural(chosen.size, 'product')} moved to rack ${form.get('rack')}`, 'ok'); if (list().length) E.router.refresh(); else E.router.go('#/racks'); }
    } }] });
    const sync = () => { if (btn.move) { btn.move.disabled = !chosen.size; btn.move.textContent = chosen.size ? `Move ${U.plural(chosen.size, 'product')}` : 'Move selected'; } const a = $('[data-all]', root); if (a) a.checked = chosen.size > 0 && chosen.size === list().length; };
    const table = ui.table({ rows: list, onOpen: p => E.router.go(`#/products/${p.id}`), columns: [can('inventory.transfer') && { key: 'x', label: '', width: 44, sortable: false, html: p => `<input type="checkbox" data-x="${p.id}" aria-label="Select ${esc(p.name)}" ${chosen.has(p.id) ? 'checked' : ''}>` }, { key: 'name', label: 'Product' }, { key: 'code', label: 'Code', width: 140 }, { key: 'category', label: 'Category', width: 150 }, { key: 'quantity', label: 'In stock', num: true, width: 130, text: p => `${F.qty(p.quantity)} ${p.unit}` }, { key: 'status', label: 'Status', width: 120, sortable: false, html: ui.stockPill }].filter(Boolean), empty: ui.empty('This rack is empty', 'No product is stored here now.') });
    if (can('inventory.transfer') && list().length) { const all = ui.node('<div class="toolbar"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-all> Select every product on this rack</label></div>'); root.append(all); $('[data-all]', all).onchange = e => { chosen.clear(); if (e.target.checked) list().forEach(p => chosen.add(p.id)); table.draw(); sync(); }; }
    table.el.addEventListener('change', e => { const id = e.target.dataset.x; if (!id) return; if (e.target.checked) chosen.add(id); else chosen.delete(id); sync(); });
    root.append(table.el);
  }, { perm: 'inventory.view', nav: 'racks' });
})(window.ERP);
