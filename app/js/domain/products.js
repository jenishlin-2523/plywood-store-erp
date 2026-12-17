/* Product Master. The first nine fields match the client's Excel sheet: same names, same order. The fields marked `extra` come
 * after them, and a sheet does not need to have those. None of the fields is mandatory, and products may share a code.
 * Purchase price, Selling price and MRP are kept apart: changing one never changes another. */
'use strict';
(function (E) {
  const U = E.util;
  const FIELDS = Object.freeze([
    { key: 'category', label: 'Category' },
    { key: 'brand', label: 'Brand' },
    { key: 'name', label: 'Name' },
    { key: 'quantity', label: 'Quantity', num: true },
    { key: 'unit', label: 'Unit' },
    { key: 'rack', label: 'Rack' },
    { key: 'code', label: 'Code' },
    { key: 'purchasePrice', label: 'Purchase price', num: true, money: true },
    { key: 'mrp', label: 'MRP', num: true, money: true },
    { key: 'measurement', label: 'Measurement', extra: true },          // such as '20 sqft x 40 sqft', written by U.measure
    { key: 'thickness', label: 'Thickness', extra: true },              // such as '5 mm', written by U.readThickness. thickMm holds the number
    { key: 'sellingPrice', label: 'Selling price', num: true, money: true, extra: true },      // blank: MRP less the standard discount
    { key: 'barcode', label: 'Barcode', extra: true },                  // kept in the barcodes store, several are possible
    { key: 'notes', label: 'Notes', extra: true },
  ]);

  /* Products with their category, brand and unit names filled in. Rebuilt after each data change. */
  let memo = null;
  const reset = () => { memo = null; };
  E.on('data:change', reset); E.on('data:remote', reset);
  /* What to call a product that has no name. Never its code or rack: this text can reach a customer's bill. */
  const titleOf = p => p.name || [p.brand, p.category].filter(Boolean).join(' ') || 'No name';
  const withNames = p => {
    const r = Object.assign({}, p, { category: E.masters.name('categories', p.categoryId), brand: E.masters.name('brands', p.brandId), unit: E.masters.name('units', p.unitId) });
    return Object.assign(r, { noName: !p.name, name: titleOf(r), measurement: p.measurement || '', thickness: p.thickness || '', thickMm: p.thickMm ?? null, sellingPrice: p.sellingPrice ?? null, notes: p.notes || '', barcode: E.barcodes.of(p.id).join(', ') });
  };
  /** Thickness and size in one line, to tell apart products with the same name. */
  const sizeOf = p => [p.thickness, p.measurement].filter(Boolean).join(', ');
  /** Everything a search box should match. */
  const searchText = p => `${p.name} ${p.code} ${p.barcode} ${p.rack} ${p.brand} ${p.category} ${p.measurement} ${p.thickness} ${p.notes}`.toLowerCase();
  /** The name as it was entered, blank included. For forms, exports and comparisons. */
  const ownName = p => (p.noName ? '' : p.name);
  function build() {
    if (!memo) {
      const list = E.data.list('products').filter(p => !p.deletedAt).map(withNames).sort((a, b) => !a.category - !b.category || U.natural(a.category, b.category) || U.natural(a.brand, b.brand) || U.natural(a.name, b.name));
      const code = new Map(); for (const p of list) if (p.codeKey) code.set(p.codeKey, [...(code.get(p.codeKey) || []), p]);
      memo = { list, code, id: new Map(list.map(p => [p.id, p])) };
    }
    return memo;
  }
  const list = () => build().list;
  const get = id => build().id.get(id) || (E.data.get('products', id) ? withNames(E.data.get('products', id)) : null);
  const allByCode = code => build().code.get(U.codeKey(code)) || [];
  const findByCode = code => allByCode(code)[0] || null;
  /** Every thickness in use, thinnest first. For filters. */
  const thicknesses = () => [...new Map(list().filter(p => p.thickness).map(p => [U.key(p.thickness), p])).values()].sort((a, b) => (a.thickMm ?? 1e9) - (b.thickMm ?? 1e9) || U.natural(a.thickness, b.thickness)).map(p => p.thickness);
  const racks = () => [...new Set(list().map(p => p.rack).filter(Boolean))].sort(U.natural);

  /** Checks form values. Returns { values, errors }. Category, Brand and Unit arrive as text. `sameCode` says the user agreed to share a code. */
  function check(d, old) {
    const s = E.settings.get('product'), e = {}, v = {};
    for (const k of ['category', 'brand', 'name', 'unit', 'rack']) v[k] = U.clean(d[k]);
    const kept = k => (d[k] === undefined && old ? old[k] : d[k]), thick = U.readThickness(kept('thickness'), s.thicknessUnits[0]);
    v.code = String(d.code ?? '').trim(); v.measurement = U.measure(kept('measurement')); v.thickness = thick.text; v.thickMm = thick.mm;
    v.notes = String(kept('notes') ?? '').trim(); v.barcodes = E.barcodes.read(kept('barcode')); v.barcode = v.barcodes.join(', ');
    if (v.notes.length > 2000) e.notes = 'Notes can have up to 2,000 characters.';
    /* Numbers are shown rounded. One that comes back as it was shown keeps its exact value. */
    const exact = (k, n, round) => (old && old[k] > 0 && n === round(old[k]) ? old[k] : round(n));
    const sell = U.parseNum(kept('sellingPrice')); v.sellingPrice = sell === null ? null : exact('sellingPrice', sell, U.money);
    if (Number.isNaN(sell)) e.sellingPrice = 'Selling price must be a number.'; else if (sell < 0) e.sellingPrice = 'Selling price cannot be negative.';
    if (!old && FIELDS.every(f => !U.clean(d[f.key]))) e.name = 'Fill in at least one field.';
    if (!v.rack && s.needRack) e.rack = 'Enter the rack number.';
    if (!v.code && s.needCode && !s.autoCode) e.code = 'Enter or scan the product code.';
    const dup = v.code && !(old && U.codeKey(old.code) === U.codeKey(v.code)) && findByCode(v.code);
    if (dup && !d.sameCode) e.code = `This code already belongs to ${dup.name}.`;
    for (const [k, label] of [['quantity', 'Quantity'], ['purchasePrice', 'Purchase price'], ['mrp', 'MRP']]) {
      const n = U.parseNum(d[k]), same = old && n === old[k];
      if (n === null) v[k] = 0;
      else if (Number.isNaN(n)) e[k] = `${label} must be a number.`;
      else if (n < 0 && !same) e[k] = `${label} cannot be negative.`;
      else v[k] = exact(k, n, k === 'quantity' ? U.qty : U.money);
    }
    if (!e.sellingPrice && !e.mrp && v.sellingPrice && v.mrp > 0 && v.sellingPrice > v.mrp && !(old && old.sellingPrice === v.sellingPrice && old.mrp === v.mrp)) e.sellingPrice = `Selling price cannot be above the MRP of ${E.fmt.money(v.mrp)}.`;
    const clash = E.barcodes.problem(v.barcodes, old ? old.id : ''); if (clash) e.barcode = clash;
    else if (!E.auth.can('barcodes.manage') && v.barcode !== (old ? old.barcode : '')) e.barcode = 'Your role cannot change barcodes.';
    const owner = !e.code && v.code && !d.sameCode && E.data.get('barcodes', U.codeKey(v.code)); if (owner && (!old || owner.itemId !== old.id)) e.code = 'This is already the barcode of another item.';
    const u = E.masters.byName('units', v.unit);
    if (u && !e.quantity && U.decimalsOf(v.quantity) > u.decimals && !(old && v.quantity === old.quantity && old.unitId === u.id)) e.quantity = u.decimals ? `${u.name} allows up to ${u.decimals} decimal places.` : `${u.name} must be a whole number.`;
    for (const [kind, key] of [['categories', 'category'], ['brands', 'brand'], ['units', 'unit']]) {
      const m = v[key] && E.masters.byName(kind, v[key]);
      if (v[key] && !m && !E.auth.can('masters.edit')) e[key] = `“${v[key]}” is not in the list. Choose an existing one.`;
      else if (m && !m.active && !(old && old[E.masters.KINDS[kind].field] === m.id)) e[key] = `“${m.name}” is inactive. Choose another.`;
    }
    return { values: v, errors: e };
  }

  async function autoCode(t) {
    const s = E.settings.get('product'), row = (await t.get('meta', 'counters')) || { id: 'counters', v: {} };
    let n = row.v.product || 0, code;
    do { code = s.autoPrefix + String(++n).padStart(s.autoDigits, '0'); } while (await t.find('products', 'codeKey', U.codeKey(code)));
    await t.put('meta', { id: 'counters', v: Object.assign({}, row.v, { product: n }) });
    return code;
  }
  const setCode = (rec, code) => { rec.code = code; if (code) rec.codeKey = U.codeKey(code); else delete rec.codeKey; return rec; };
  const codeFor = async (t, code) => code || (E.settings.get('product').autoCode ? autoCode(t) : '');

  async function create(d) {
    E.auth.need('products.create');
    if (!E.auth.can('products.costEdit')) d = Object.assign({}, d, { purchasePrice: 0 });
    const { values: v, errors } = check(d, null);
    if (Object.keys(errors).length) throw new E.AppError('Check the highlighted fields.', errors);
    const me = E.auth.user();
    return E.run(['products', 'moves', 'categories', 'brands', 'units', 'barcodes'], async t => {
      const rec = { id: U.uid(), rev: 1, categoryId: await E.masters.ensure(t, 'categories', v.category), brandId: await E.masters.ensure(t, 'brands', v.brand), name: v.name, quantity: 0, unitId: await E.masters.ensure(t, 'units', v.unit),
        rack: v.rack, purchasePrice: v.purchasePrice, mrp: v.mrp, sellingPrice: v.sellingPrice, measurement: v.measurement, thickness: v.thickness, thickMm: v.thickMm, notes: v.notes, createdAt: U.now(), createdBy: me.name, updatedAt: U.now(), updatedBy: me.name };
      setCode(rec, await codeFor(t, v.code));
      await t.put('products', rec); if (v.barcodes.length) await E.barcodes.write(t, 'products', rec.id, v.barcodes);
      await E.audit.write(t, 'Product added', 'Product', `${titleOf(v)}${rec.code ? ` (${rec.code})` : ''}`, { entityId: rec.id });
      if (v.quantity > 0) await E.stock.apply(t, { itemId: rec.id, delta: v.quantity, type: 'OPENING', rate: v.purchasePrice || null, note: 'Opening stock' });
      return rec;
    });
  }

  /**
   * Saves an edited product. A changed quantity is recorded as a stock adjustment and needs a reason.
   * `baseQuantity` is the quantity the form opened with. If the user did not change it, sales made
   * meanwhile in another tab are left alone. `baseRev` is the revision it opened with: if someone else saved the product since
   * then, nothing is overwritten.
   * With `d.convert`, a change from square feet to square metres (or back) converts the quantity and prices. The numbers in `d`
   * are then already in the new unit.
   */
  async function update(id, d, { reason, baseQuantity, baseRev } = {}) {
    E.auth.need('products.edit');
    const was = get(id);
    if (!was || was.deletedAt) throw new E.AppError('This product no longer exists.');
    const from = E.data.get('units', was.unitId), to = E.masters.byName('units', d.unit), swap = E.units.opposite(from, to), turn = swap && !!d.convert, base = baseQuantity ?? was.quantity;
    const old = Object.assign({}, was, { quantity: base }, turn ? Object.assign(E.units.after('products', Object.assign({}, was, { quantity: base }), E.units.factor(from, to)), { unitId: to.id }) : {});
    if (d.purchasePrice === undefined) d = Object.assign({}, d, { purchasePrice: old.purchasePrice });      // the form does not show it to this user
    const { values: v, errors } = check(d, old);
    const qtyChanged = !errors.quantity && v.quantity !== old.quantity;
    if (swap && !turn && !errors.unit && was.quantity !== 0 && !E.auth.can('inventory.adjust')) errors.unit = `Without converting, ${E.fmt.qty(was.quantity)} ${from.name} would become ${E.fmt.qty(was.quantity)} ${to.name}. Your role cannot change stock quantities.`;
    if (qtyChanged) {
      if (!E.auth.can('inventory.adjust')) errors.quantity = 'Your role cannot change stock quantities.';
    }
    if (!errors.purchasePrice && v.purchasePrice !== old.purchasePrice && !E.auth.can('products.costEdit')) errors.purchasePrice = 'Your role cannot change the purchase price.';
    if (Object.keys(errors).length) throw new E.AppError('Check the highlighted fields.', errors);
    return E.run([...new Set(['products', 'moves', 'categories', 'brands', 'units', 'barcodes', ...(turn ? E.units.STORES : [])])], async t => {
      let cur = await t.get('products', id); const before = cur.quantity; E.sameRev(cur, baseRev, 'product');
      if (turn) { cur = await E.units.changeItem(t, 'products', id, from, to); await E.units.changeOpen(t, new Set([id]), new Set(), from, to); }
      const rec = Object.assign({}, cur, { rev: (cur.rev || 0) + 1, categoryId: await E.masters.ensure(t, 'categories', v.category), brandId: await E.masters.ensure(t, 'brands', v.brand), name: v.name, unitId: await E.masters.ensure(t, 'units', v.unit),
        rack: v.rack, purchasePrice: v.purchasePrice, mrp: v.mrp, sellingPrice: v.sellingPrice, measurement: v.measurement, thickness: v.thickness, thickMm: v.thickMm, notes: v.notes, updatedAt: U.now(), updatedBy: E.auth.user().name });
      setCode(rec, await codeFor(t, v.code));
      await t.put('products', rec); if (v.barcode !== old.barcode) await E.barcodes.write(t, 'products', id, v.barcodes);
      const now = Object.assign({}, v, { code: rec.code, quantity: qtyChanged ? v.quantity : cur.quantity });
      const changes = E.audit.diff(Object.assign({}, was, { name: ownName(was), quantity: before }), now, FIELDS.map(f => f.key));
      if (qtyChanged && v.quantity !== cur.quantity) await E.stock.apply(t, { itemId: id, delta: U.fine(v.quantity - cur.quantity), type: 'ADJUST', note: reason || '' });
      if (changes.length) await E.audit.write(t, 'Product changed', 'Product', `${titleOf(v)}${rec.code ? ` (${rec.code})` : ''}`, { entityId: id, changes });
      return rec;
    });
  }

  /** Takes a product out of the master. Its past bills, receipts and movements stay. */
  async function remove(id) {
    E.auth.need('products.delete');
    const open = E.data.list('purchaseOrders').find(o => ['open', 'part'].includes(o.status) && o.lines.some(l => l.productId === id && l.received < l.qty));
    if (open) throw new E.AppError(`This product is on open purchase order ${open.no}. Close or cancel that order first.`);
    if (E.data.list('boms').some(b => b.active && b.productId === id)) throw new E.AppError('This product has an active bill of materials. Deactivate that first.');
    await E.run(['products', 'moves', 'stockLevels', 'barcodes'], async t => {
      const p = await t.get('products', id);
      let rec = p;
      if (p.quantity !== 0) rec = await E.stock.apply(t, { itemId: id, delta: -p.quantity, type: 'ADJUST', note: 'Product deleted' });
      rec = Object.assign({}, rec, { deletedAt: U.now() }); delete rec.codeKey;      // a scan no longer finds it
      await t.put('products', rec); await t.remove('stockLevels', id); await E.barcodes.write(t, 'products', id, []);
      await E.audit.write(t, 'Product deleted', 'Product', `${withNames(p).name}${p.code ? ` (${p.code})` : ''}, ${U.qty(p.quantity)} in stock`, { entityId: id });
    });
  }

  E.products = { FIELDS, list, get, findByCode, allByCode, titleOf, ownName, sizeOf, searchText, thicknesses, racks, check, create, update, remove, setCode };
})(window.ERP);
