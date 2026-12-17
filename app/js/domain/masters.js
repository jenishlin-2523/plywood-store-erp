/* Categories, brands and units. Products point at these by id, so a rename shows everywhere
 * while invoices and stock movements keep the text that was true at the time. */
'use strict';
(function (E) {
  const U = E.util;
  const KINDS = {
    categories: { one: 'Category', field: 'categoryId' },
    brands: { one: 'Brand', field: 'brandId' },
    units: { one: 'Unit', field: 'unitId' },
  };
  const SQM = 10.7639;                                     // square feet in one square metre

  const all = kind => E.data.list(kind).sort((a, b) => U.natural(a.name, b.name));
  const active = kind => all(kind).filter(x => x.active);
  const byName = (kind, name) => E.data.list(kind).find(x => U.key(x.name) === U.key(name));
  const name = (kind, id) => (E.data.get(kind, id) || { name: '' }).name;
  const usage = (kind, id) => E.products.list().filter(p => p[KINDS[kind].field] === id);

  async function save(kind, id, d) {
    E.auth.need('masters.edit');
    const K = KINDS[kind], old = id ? E.data.get(kind, id) : null, f = {}, nm = U.clean(d.name);
    if (!nm) f.name = `Enter the ${K.one.toLowerCase()} name.`;
    else { const same = byName(kind, nm); if (same && same.id !== id) f.name = `“${same.name}” already exists${same.active ? '' : ' but is inactive'}.`; }
    if (kind === 'units' && !(Number.isInteger(+d.decimals) && +d.decimals >= 0 && +d.decimals <= 3)) f.decimals = 'Choose 0 to 3 decimal places.';
    if (kind === 'categories' && d.hsn && !/^\d{4,8}$/.test(d.hsn)) f.hsn = 'An HSN code has 4 to 8 digits.';
    if (Object.keys(f).length) throw new E.AppError('Check the highlighted fields.', f);
    const extra = kind === 'units' ? { decimals: +d.decimals, area: d.area || '' } : kind === 'categories' ? { taxRateId: d.taxRateId || '', hsn: U.clean(d.hsn) } : {};
    const rec = Object.assign({}, old || { id: U.uid(), active: true, createdAt: U.now() }, { name: nm }, extra);
    if (d.active !== undefined) rec.active = !!d.active;
    await E.run([kind], async t => {
      await t.put(kind, rec);
      await E.audit.write(t, old ? `${K.one} changed` : `${K.one} added`, K.one, rec.name, { changes: old ? E.audit.diff(old, rec, ['name', 'active', 'taxRateId', 'hsn', 'decimals', 'area']) : [] });
    });
    return rec;
  }
  async function setActive(kind, id, on) {
    E.auth.need('masters.edit');
    const rec = Object.assign({}, E.data.get(kind, id), { active: on });
    await E.run([kind], async t => { await t.put(kind, rec); await E.audit.write(t, `${KINDS[kind].one} ${on ? 'activated' : 'deactivated'}`, KINDS[kind].one, rec.name); });
  }

  const guessArea = n => (/^(sq\.?\s*(ft|feet|foot)|sft|square f(ee|oo)t)\.?$/i.test(n) ? 'sqft' : /^(sq\.?\s*(m|mt|mtr|metre|meter)|sqm|square met(re|er)s?)\.?$/i.test(n) ? 'sqm' : '');
  const guessDecimals = n => (guessArea(n) ? 2 : /^(kgs?|kilo.*|g(m|ms|ram|rams)?|m|mtrs?|mts?|met(er|re)s?|ft|feet|l|ltrs?|lit(er|re)s?|tons?|tonnes?)\.?$/i.test(n) ? 3 : 0);
  /** Finds a master by name inside a transaction, creating it when it does not exist. Blank stays blank. */
  async function ensure(t, kind, text, made) {
    const nm = U.clean(text), k = kind + U.key(nm); if (!nm) return '';
    const hit = (made && made[k]) || (await t.all(kind)).find(x => U.key(x.name) === U.key(nm));
    if (hit) { if (made) made[k] = hit; return hit.id; }
    const rec = Object.assign({ id: U.uid(), name: nm, active: true, createdAt: U.now() }, kind === 'units' ? { decimals: guessDecimals(nm), area: guessArea(nm) } : kind === 'categories' ? { taxRateId: '', hsn: '' } : {});
    await t.put(kind, rec);
    await E.audit.write(t, `${KINDS[kind].one} added`, KINDS[kind].one, rec.name);
    if (made) made[k] = rec;
    return rec.id;
  }

  /** Switches every product on one area unit to the other, converting the quantity, the low-stock level and every price. */
  async function convertArea(fromId, toId) {
    E.auth.need('masters.edit'); E.auth.need('inventory.adjust'); E.auth.need('products.costEdit');
    const from = E.data.get('units', fromId), to = E.data.get('units', toId);
    if (!from || !to || !from.area || !to.area || from.area === to.area) throw new E.AppError('Choose one square-feet unit and one square-metre unit.');
    const k = from.area === 'sqft' ? 1 / SQM : SQM, items = usage('units', fromId);
    if (!items.length) throw new E.AppError(`No product uses ${from.name}.`);
    await E.run(['products', 'moves', 'stockLevels'], async t => {
      for (const { id } of items) {
        const p = await t.get('products', id), qty = U.qty(p.quantity * k), level = await t.get('stockLevels', id); if (level) await t.put('stockLevels', Object.assign({}, level, { min: U.qty(level.min * k) }));
        await E.stock.apply(t, { itemId: id, delta: U.qty(qty - p.quantity), type: 'ADJUST', note: `Unit changed from ${from.name} to ${to.name}`, patch: { unitId: toId, purchasePrice: U.money(p.purchasePrice / k), mrp: U.money(p.mrp / k), sellingPrice: p.sellingPrice ? U.money(p.sellingPrice / k) : p.sellingPrice } });
      }
      await E.audit.write(t, 'Unit converted', 'Unit', `${items.length} products from ${from.name} to ${to.name}`);
    });
    return items.length;
  }

  E.masters = {
    KINDS, SQM, all, active, byName, name, usage, save, setActive, ensure, convertArea,
    STARTER_UNITS: [{ name: 'No', decimals: 0, area: '' }, { name: 'Nos', decimals: 0, area: '' }, { name: 'Pcs', decimals: 0, area: '' }, { name: 'Box', decimals: 0, area: '' }, { name: 'Set', decimals: 0, area: '' },
      { name: 'Sheet', decimals: 0, area: '' }, { name: 'Kg', decimals: 3, area: '' }, { name: 'Meter', decimals: 2, area: '' }, { name: 'Sq Ft', decimals: 2, area: 'sqft' }, { name: 'Sq M', decimals: 2, area: 'sqm' }],
  };
})(window.ERP);
