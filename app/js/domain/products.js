/* Product Master. The first nine fields match the client's Excel sheet: same names, same order. Measurement comes after them,
 * and a sheet does not need to have it. None of the fields is mandatory, and products may share a code. */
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
  ]);

  /* Products with their category, brand and unit names filled in. Rebuilt after each data change. */
  let memo = null;
  const reset = () => { memo = null; };
  E.on('data:change', reset); E.on('data:remote', reset);
  /* What to call a product that has no name. Never its code or rack: this text can reach a customer's bill. */
  const titleOf = p => p.name || [p.brand, p.category].filter(Boolean).join(' ') || 'No name';
  const withNames = p => {
    const r = Object.assign({}, p, { category: E.masters.name('categories', p.categoryId), brand: E.masters.name('brands', p.brandId), unit: E.masters.name('units', p.unitId) });
    return Object.assign(r, { noName: !p.name, name: titleOf(r), measurement: p.measurement || '' });
  };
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
  const racks = () => [...new Set(list().map(p => p.rack).filter(Boolean))].sort(U.natural);

  /** Checks form values. Returns { values, errors }. Category, Brand and Unit arrive as text. `sameCode` says the user agreed to share a code. */
  function check(d, old) {
    const s = E.settings.get('product'), e = {}, v = {};
    for (const k of ['category', 'brand', 'name', 'unit', 'rack']) v[k] = U.clean(d[k]);
    v.code = String(d.code ?? '').trim(); v.measurement = U.measure(d.measurement === undefined && old ? old.measurement : d.measurement);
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
      else v[k] = k === 'quantity' ? U.qty(n) : U.money(n);
    }
    const u = E.masters.byName('units', v.unit);
    if (u && !e.quantity && U.decimalsOf(v.quantity) > u.decimals) e.quantity = u.decimals ? `${u.name} allows up to ${u.decimals} decimal places.` : `${u.name} must be a whole number.`;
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
    return E.run(['products', 'moves', 'categories', 'brands', 'units'], async t => {
      const rec = { id: U.uid(), categoryId: await E.masters.ensure(t, 'categories', v.category), brandId: await E.masters.ensure(t, 'brands', v.brand), name: v.name, quantity: 0, unitId: await E.masters.ensure(t, 'units', v.unit),
        rack: v.rack, purchasePrice: v.purchasePrice, mrp: v.mrp, measurement: v.measurement, createdAt: U.now(), createdBy: me.name, updatedAt: U.now(), updatedBy: me.name };
      setCode(rec, await codeFor(t, v.code));
      await t.put('products', rec);
      await E.audit.write(t, 'Product added', 'Product', `${titleOf(v)}${rec.code ? ` (${rec.code})` : ''}`, { entityId: rec.id });
      if (v.quantity > 0) await E.stock.apply(t, { itemId: rec.id, delta: v.quantity, type: 'OPENING', rate: v.purchasePrice || null, note: 'Opening stock' });
      return rec;
    });
  }

  /**
   * Saves an edited product. A changed quantity is recorded as a stock adjustment and needs a reason.
   * `baseQuantity` is the quantity the form opened with. If the user did not change it, sales made
   * meanwhile in another tab are left alone.
   */
  async function update(id, d, { reason, baseQuantity } = {}) {
    E.auth.need('products.edit');
    const old = get(id);
    if (!old || old.deletedAt) throw new E.AppError('This product no longer exists.');
    const { values: v, errors } = check(d, baseQuantity === undefined ? old : Object.assign({}, old, { quantity: baseQuantity }));
    const qtyChanged = !errors.quantity && v.quantity !== (baseQuantity ?? old.quantity);
    if (qtyChanged) {
      if (!E.auth.can('inventory.adjust')) errors.quantity = 'Your role cannot change stock quantities.';
    }
    if (!errors.purchasePrice && v.purchasePrice !== old.purchasePrice && !E.auth.can('products.costEdit')) errors.purchasePrice = 'Your role cannot change the purchase price.';
    if (Object.keys(errors).length) throw new E.AppError('Check the highlighted fields.', errors);
    return E.run(['products', 'moves', 'categories', 'brands', 'units'], async t => {
      const cur = await t.get('products', id);
      const rec = Object.assign({}, cur, { categoryId: await E.masters.ensure(t, 'categories', v.category), brandId: await E.masters.ensure(t, 'brands', v.brand), name: v.name, unitId: await E.masters.ensure(t, 'units', v.unit),
        rack: v.rack, purchasePrice: v.purchasePrice, mrp: v.mrp, measurement: v.measurement, updatedAt: U.now(), updatedBy: E.auth.user().name });
      setCode(rec, await codeFor(t, v.code));
      await t.put('products', rec);
      const to = Object.assign({}, v, { code: rec.code, quantity: qtyChanged ? v.quantity : cur.quantity });
      const changes = E.audit.diff(Object.assign({}, old, { name: ownName(old), quantity: cur.quantity }), to, FIELDS.map(f => f.key));
      if (qtyChanged && v.quantity !== cur.quantity) await E.stock.apply(t, { itemId: id, delta: U.qty(v.quantity - cur.quantity), type: 'ADJUST', note: reason || '' });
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
    await E.run(['products', 'moves', 'stockLevels'], async t => {
      const p = await t.get('products', id);
      let rec = p;
      if (p.quantity !== 0) rec = await E.stock.apply(t, { itemId: id, delta: -p.quantity, type: 'ADJUST', note: 'Product deleted' });
      rec = Object.assign({}, rec, { deletedAt: U.now() }); delete rec.codeKey;      // a scan no longer finds it
      await t.put('products', rec); await t.remove('stockLevels', id);
      await E.audit.write(t, 'Product deleted', 'Product', `${withNames(p).name}${p.code ? ` (${p.code})` : ''}, ${p.quantity} in stock`, { entityId: id });
    });
  }

  E.products = { FIELDS, list, get, findByCode, allByCode, titleOf, ownName, racks, check, create, update, remove, setCode };
})(window.ERP);
