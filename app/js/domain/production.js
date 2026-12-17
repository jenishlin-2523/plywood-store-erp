/* Raw materials, bills of materials and production batches.
 * A batch goes: planned -> allocated (material reserved) -> in progress (material issued) -> completed.
 * Raw material leaves stock when the batch starts. Finished goods enter stock when it completes. */
'use strict';
(function (E) {
  const U = E.util, M = U.money;
  const STATUS = { planned: ['Planned', ''], allocated: ['Material allocated', 'info'], wip: ['In progress', 'warn'], done: ['Completed', 'ok'], cancelled: ['Cancelled', 'bad'] };

  /* ---------- raw materials ---------- */
  const unitOf = m => E.masters.name('units', m.unitId);
  /** Name and size, because the same material can be kept in several sizes. */
  const labelOf = m => [m.name, m.measurement].filter(Boolean).join(', ');
  const full = (m, held) => Object.assign({}, m, { measurement: m.measurement || '', sellingPrice: m.sellingPrice ?? null, notes: m.notes || '', label: labelOf(m), unit: unitOf(m), barcode: E.barcodes.of(m.id).join(', '), allocated: held, free: U.qty(m.quantity - held) });
  const materials = () => { const b = E.data.list('batches'); return E.data.list('materials').map(m => full(m, reserved(b, m.id))).sort((a, b) => U.natural(a.name, b.name)); };
  const material = id => { const m = E.data.get('materials', id); return m ? full(m, reserved(E.data.list('batches'), id)) : null; };
  /** Quantity set aside for batches that have not started yet. */
  const reserved = (batches, id, exceptBatch) => U.qty(U.sum(batches.filter(b => b.status === 'allocated' && b.id !== exceptBatch), b => U.sum(b.lines.filter(l => l.materialId === id), l => l.required)));

  async function saveMaterial(id, d) {
    E.auth.need('materials.edit');
    const old = id ? E.data.get('materials', id) : null, f = {}, code = String(d.code || '').trim(), name = U.clean(d.name) || code || 'No name', measurement = U.measure(d.measurement === undefined && old ? old.measurement : d.measurement), unit = E.masters.byName('units', d.unit), all = E.data.list('materials');
    if (U.clean(d.name) && all.some(m => m.id !== id && U.key(m.name) === U.key(name) && U.key(m.measurement) === U.key(measurement))) f.name = measurement ? 'This material already exists in this size.' : 'This material already exists.';
    if (code && all.some(m => m.id !== id && m.codeKey === U.codeKey(code))) f.code = 'This code is already used by another material.';
    const kept = (k, blank) => (d[k] === undefined ? (old ? old[k] : undefined) ?? blank : d[k]), had = old ? E.barcodes.of(id) : [], bars = d.barcode === undefined ? had : E.barcodes.read(d.barcode), clash = E.barcodes.problem(bars, id || '');
    if (clash) f.barcode = clash; else if (bars.join(', ') !== had.join(', ') && !E.auth.can('barcodes.manage')) f.barcode = 'Your role cannot change barcodes.';
    const owner = code && E.data.get('barcodes', U.codeKey(code)); if (!f.code && owner && owner.itemId !== id) f.code = 'This is already the barcode of another item.';
    const sell = U.parseNum(kept('sellingPrice', null)), hsn = U.clean(kept('hsn', '')); if (Number.isNaN(sell) || sell < 0) f.sellingPrice = 'Enter zero or a positive number.';
    if (hsn && !/^\d{4,8}$/.test(hsn)) f.hsn = 'An HSN code has 4 to 8 digits.';
    if (!unit && U.clean(d.unit)) f.unit = 'Choose a unit from the list.';
    for (const k of ['rate', 'minLevel', 'quantity']) { const n = U.parseNum(d[k]); if (Number.isNaN(n) || n < 0) f[k] = 'Enter zero or a positive number.'; }
    if (Object.keys(f).length) throw new E.AppError('Check the highlighted fields.', f);
    const open = old ? 0 : U.parseNum(d.quantity) || 0; if (open) E.stock.readQty(open, unit ? unit.id : '', { label: 'Opening quantity' });
    const rec = Object.assign({}, old || { id: U.uid(), quantity: 0, createdAt: U.now() }, { name, measurement, unitId: unit ? unit.id : '', rate: M(U.parseNum(d.rate) || 0), minLevel: U.parseNum(d.minLevel) || 0, sellingPrice: sell === null ? null : M(sell), taxRateId: kept('taxRateId', ''), hsn, notes: String(kept('notes', '')).trim(), rev: ((old && old.rev) || 0) + 1, location: U.clean(d.location), active: d.active === undefined ? true : !!d.active, updatedAt: U.now(), updatedBy: E.auth.user().name });
    E.products.setCode(rec, code);
    await E.run(['materials', 'materialMoves', 'barcodes'], async t => {
      if (old) { const cur = await t.get('materials', id); E.sameRev(cur, d.baseRev, 'raw material'); rec.quantity = cur.quantity; rec.rev = (cur.rev || 0) + 1; }
      await t.put('materials', rec); const bc = bars.join(', ') !== had.join(', ') ? await E.barcodes.write(t, 'materials', rec.id, bars) : [];
      await E.audit.write(t, old ? 'Raw material changed' : 'Raw material added', 'Raw material', name, { entityId: rec.id, changes: old ? E.audit.diff(old, rec, ['name', 'measurement', 'code', 'unitId', 'rate', 'sellingPrice', 'minLevel', 'taxRateId', 'hsn', 'location', 'notes', 'active']).concat(bc) : [] });
      if (open) await E.stock.apply(t, { kind: 'materials', itemId: rec.id, delta: open, type: 'OPENING', rate: rec.rate || null, note: 'Opening stock' });
    });
    return rec;
  }
  /** action: 'receive' | 'issue' | 'adjust'. For 'adjust', qty is the counted quantity. */
  async function moveMaterial(action, { materialId, qty, rate, note }) {
    E.auth.need('materials.edit');
    const m = E.data.get('materials', materialId); if (!m) throw new E.AppError('Choose a raw material.');
    const q = E.stock.readQty(qty, m.unitId, { allowZero: action === 'adjust', label: action === 'adjust' ? 'Counted quantity' : 'Quantity' }), r = U.parseNum(rate);
    if (Number.isNaN(r) || r < 0) throw new E.AppError('The rate must be a number.');
    await E.run(['materials', 'materialMoves', 'batches'], async t => {
      const cur = await t.get('materials', materialId), delta = action === 'receive' ? q : action === 'issue' ? -q : U.qty(q - cur.quantity);
      if (!delta) throw new E.AppError('The counted quantity is the same as the stock on record.');
      const free = U.qty(cur.quantity - reserved(await t.all('batches'), materialId));
      if (action === 'issue' && q > free) throw new E.AppError(`Only ${E.fmt.qty(free)} ${unitOf(m)} of ${labelOf(m)} is free to issue. The rest is allocated to production or not in stock.`);
      const n = await E.stock.apply(t, { kind: 'materials', itemId: materialId, delta, type: { receive: 'RECEIVE', issue: 'ISSUE', adjust: 'ADJUST' }[action], rate: r, note, patch: action === 'receive' && r > 0 ? { rate: M(r) } : undefined });
      await E.audit.write(t, { receive: 'Raw material received', issue: 'Raw material issued', adjust: 'Raw material adjusted' }[action], 'Raw material', `${labelOf(m)}: ${cur.quantity} to ${n.quantity}`, { entityId: materialId });
    });
  }

  /* ---------- bills of materials ---------- */
  function readBomLines(lines) {
    const rows = lines.filter(l => l.materialId); if (!rows.length) throw new E.AppError('Add at least one raw material.');
    if (new Set(rows.map(l => l.materialId)).size !== rows.length) throw new E.AppError('The same raw material is listed twice. Combine the two lines.');
    return rows.map(l => { const m = E.data.get('materials', l.materialId); return { materialId: m.id, qty: E.stock.readQty(l.qty, m.unitId, { label: `Quantity of ${labelOf(m)}` }) }; });
  }
  async function saveBom(id, d) {
    E.auth.need('production.edit');
    const old = id ? E.data.get('boms', id) : null, p = d.productId && E.products.get(d.productId);
    if (!p) throw new E.AppError('Choose the finished product.', { productId: 'Choose a product from the list.' });
    const out = E.stock.readQty(d.outputQty, p.unitId, { label: 'Output quantity' }), lines = readBomLines(d.lines);
    const rec = Object.assign({}, old || { id: U.uid(), createdAt: U.now() }, { productId: p.id, outputQty: out, lines, note: U.clean(d.note), active: d.active === undefined ? true : !!d.active });
    await E.run(['boms'], async t => {
      if (rec.active && (await t.all('boms')).some(b => b.id !== rec.id && b.active && b.productId === p.id)) throw new E.AppError(`${p.name} already has an active bill of materials. Edit that one, or deactivate it first.`);
      await t.put('boms', rec); await E.audit.write(t, old ? 'Bill of materials changed' : 'Bill of materials added', 'Bill of materials', `${p.name}, ${U.plural(lines.length, 'material')}`, { entityId: rec.id });
    });
    return rec;
  }
  /** Materials needed to make `qty`, next to what is in stock. */
  function requirement(bom, qty, exceptBatch) {
    const batches = E.data.list('batches');
    return bom.lines.map(l => { const m = E.data.get('materials', l.materialId), required = U.qty(l.qty * qty / bom.outputQty), free = U.qty(m.quantity - reserved(batches, m.id, exceptBatch)); return { materialId: m.id, name: labelOf(m), unit: unitOf(m), rate: m.rate, required, free, short: Math.max(0, U.qty(required - free)) }; });
  }

  /* ---------- batches ---------- */
  async function plan({ bomId, qty, due, note }) {
    E.auth.need('production.edit');
    const bom = bomId && E.data.get('boms', bomId); if (!bom) throw new E.AppError('Choose a product to make.', { bomId: 'Choose a product with a bill of materials.' });
    const p = E.products.get(bom.productId), q = E.stock.readQty(qty, p.unitId, { label: 'Planned quantity' });
    if (due && !U.validIso(due)) throw new E.AppError('Enter a valid due date.');
    return E.run(['batches'], async t => {
      const rec = { id: U.uid(), no: await E.settings.nextNo(t, 'batch'), at: U.now(), date: U.isoDate(), due: due || '', bomId, productId: p.id, productName: p.name, unit: p.unit, planned: q, produced: 0, status: 'planned', note: U.clean(note), by: E.auth.user().name,
        lines: requirement(bom, q).map(l => ({ materialId: l.materialId, name: l.name, unit: l.unit, rate: l.rate, required: l.required, issued: 0, consumed: 0 })) };
      await t.put('batches', rec); await E.audit.write(t, 'Production planned', 'Production', `${rec.no}, ${q} ${p.unit} of ${p.name}`, { entityId: rec.id });
      return rec;
    });
  }
  const STORES = ['batches', 'materials', 'materialMoves'];
  async function assertFree(t, b) {
    const all = await t.all('batches');
    for (const l of b.lines) { const m = await t.get('materials', l.materialId), free = U.qty(m.quantity - reserved(all, l.materialId, b.id)); if (l.required > free) throw new E.AppError(`Not enough ${l.name}. Needed: ${E.fmt.qty(l.required)} ${l.unit}. Free: ${E.fmt.qty(free)} ${l.unit}.`); }
  }
  async function load(t, id, allowed) { const b = await t.get('batches', id); if (!b || !allowed.includes(b.status)) throw new E.AppError('This batch has already moved on. Reload to see its current state.'); return b; }

  async function allocate(id, on = true) {
    E.auth.need('production.edit');
    await E.run(STORES, async t => {
      const b = await load(t, id, on ? ['planned'] : ['allocated']); if (on) await assertFree(t, b);
      await t.put('batches', Object.assign({}, b, { status: on ? 'allocated' : 'planned' }));
      await E.audit.write(t, on ? 'Material allocated' : 'Material released', 'Production', b.no, { entityId: id });
    });
  }
  async function startBatch(id) {
    E.auth.need('production.edit');
    await E.run(STORES, async t => {
      const b = await load(t, id, ['planned', 'allocated']); await assertFree(t, b);
      const lines = [];
      for (const l of b.lines) { const m = await E.stock.apply(t, { kind: 'materials', itemId: l.materialId, delta: -l.required, type: 'CONSUMED', rate: l.rate, refNo: b.no, refId: id, note: b.productName }); lines.push(Object.assign({}, l, { issued: l.required, consumed: l.required, rate: m.rate })); }
      await t.put('batches', Object.assign({}, b, { status: 'wip', lines, startedAt: U.now() }));
      await E.audit.write(t, 'Production started', 'Production', `${b.no}, material issued`, { entityId: id });
    });
  }
  /** consumed: actual quantity per line. Unused material goes back to stock; extra use is taken from stock. */
  async function complete(id, { produced, consumed, note }) {
    E.auth.need('production.edit');
    const b0 = E.data.get('batches', id), p0 = E.products.get(b0.productId), made = E.stock.readQty(produced, p0.unitId, { allowZero: true, label: 'Finished quantity' });
    await E.run([...STORES, 'products', 'moves'], async t => {
      const b = await load(t, id, ['wip']), lines = [];
      for (const [i, l] of b.lines.entries()) {
        const used = E.stock.readQty(consumed[i], E.data.get('materials', l.materialId).unitId, { allowZero: true, label: `Used quantity of ${l.name}` }), diff = U.qty(l.issued - used);
        if (diff < 0) { const m = await t.get('materials', l.materialId), free = U.qty(m.quantity - reserved(await t.all('batches'), l.materialId)); if (-diff > free) throw new E.AppError(`Only ${E.fmt.qty(free)} ${l.unit} more of ${l.name} is free in stock.`); }
        if (diff) await E.stock.apply(t, { kind: 'materials', itemId: l.materialId, delta: diff, type: diff > 0 ? 'UNUSED' : 'CONSUMED', rate: l.rate, refNo: b.no, refId: id, note: diff > 0 ? 'Not used' : 'Extra material used' });
        lines.push(Object.assign({}, l, { consumed: used }));
      }
      const cost = M(U.sum(lines, l => l.consumed * l.rate));
      if (made > 0) await E.stock.apply(t, { itemId: b.productId, delta: made, type: 'PRODUCED', rate: M(cost / made), refNo: b.no, refId: id, note: 'Production completed' });
      await t.put('batches', Object.assign({}, b, { status: 'done', lines, produced: made, cost, completedAt: U.now(), closingNote: U.clean(note) }));
      await E.audit.write(t, 'Production completed', 'Production', `${b.no}, ${made} of ${b.planned} ${b.unit} made`, { entityId: id });
    });
  }
  async function cancel(id) {
    E.auth.need('production.edit');
    await E.run(STORES, async t => {
      const b = await load(t, id, ['planned', 'allocated', 'wip']);
      if (b.status === 'wip') for (const l of b.lines) if (l.issued > 0) await E.stock.apply(t, { kind: 'materials', itemId: l.materialId, delta: l.issued, type: 'UNUSED', rate: l.rate, refNo: b.no, refId: id, note: 'Batch cancelled' });
      await t.put('batches', Object.assign({}, b, { status: 'cancelled', lines: b.lines.map(l => Object.assign({}, l, { consumed: 0 })) }));
      await E.audit.write(t, 'Production cancelled', 'Production', `${b.no}${b.status === 'wip' ? ', material returned to stock' : ''}`, { entityId: id });
    });
  }

  E.production = { STATUS, materials, material, reserved, labelOf, saveMaterial, moveMaterial, saveBom, requirement, plan, allocate, start: startBatch, complete, cancel, batches: () => E.archive.seen('batches').sort((a, b) => b.at - a.at) };
})(window.ERP);
