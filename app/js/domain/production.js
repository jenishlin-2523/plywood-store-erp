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
  const full = (m, held) => Object.assign({}, m, { measurement: m.measurement || '', sellingPrice: m.sellingPrice ?? null, notes: m.notes || '', label: labelOf(m), unit: unitOf(m), barcode: E.barcodes.of(m.id).join(', '), allocated: held, free: U.fine(m.quantity - held) });
  const materials = () => { const b = E.data.list('batches'); return E.data.list('materials').map(m => full(m, reserved(b, m.id))).sort((a, b) => U.natural(a.name, b.name)); };
  const material = id => { const m = E.data.get('materials', id); return m ? full(m, reserved(E.data.list('batches'), id)) : null; };
  /** Quantity set aside for batches that have not started yet. */
  const reserved = (batches, id, exceptBatch) => U.fine(U.sum(batches.filter(b => b.status === 'allocated' && b.id !== exceptBatch), b => U.sum(b.lines.filter(l => l.materialId === id), l => l.required)));

  async function saveMaterial(id, d) {
    E.auth.need('materials.edit');
    const old = id ? E.data.get('materials', id) : null, f = {}, code = String(d.code || '').trim(), name = U.clean(d.name) || code || 'No name', measurement = U.measure(d.measurement === undefined && old ? old.measurement : d.measurement), unit = E.masters.byName('units', d.unit), all = E.data.list('materials');
    if (old && U.clean(old.name) && !U.clean(d.name)) f.name = 'Enter the material name.';
    if (U.clean(d.name) && all.some(m => m.id !== id && U.key(m.name) === U.key(name) && U.key(m.measurement) === U.key(measurement))) f.name = measurement ? 'This material already exists in this size.' : 'This material already exists.';
    if (code && all.some(m => m.id !== id && m.codeKey === U.codeKey(code))) f.code = 'This code is already used by another material.';
    const kept = (k, blank) => (d[k] === undefined ? (old ? old[k] : undefined) ?? blank : d[k]), had = old ? E.barcodes.of(id) : [], bars = d.barcode === undefined ? had : E.barcodes.read(d.barcode), clash = E.barcodes.problem(bars, id || '');
    if (clash) f.barcode = clash; else if (bars.join(', ') !== had.join(', ') && !E.auth.can('barcodes.manage')) f.barcode = 'Your role cannot change barcodes.';
    const owner = code && E.data.get('barcodes', U.codeKey(code)); if (!f.code && owner && owner.itemId !== id) f.code = 'This is already the barcode of another item.';
    const sell = U.parseNum(kept('sellingPrice', null)), hsn = U.clean(kept('hsn', '')); if (Number.isNaN(sell) || sell < 0) f.sellingPrice = 'Enter zero or a positive number.';
    if (hsn && !/^\d{4,8}$/.test(hsn)) f.hsn = 'An HSN code has 4 to 8 digits.';
    if (!unit && U.clean(d.unit)) f.unit = 'Choose a unit from the list.'; else if (old) Object.assign(f, lockedBy(old, unit, measurement));
    if (old && old.active && d.active === false) { const u = await usesOf(id); if (u.stop.length) f.active = u.stop[0]; }
    for (const k of ['rate', 'minLevel', 'quantity']) { const n = U.parseNum(d[k]); if (Number.isNaN(n) || n < 0) f[k] = 'Enter zero or a positive number.'; }
    if (Object.keys(f).length) throw new E.AppError('Check the highlighted fields.', f);
    /* Costs and levels are shown rounded. One that comes back as it was shown keeps its exact value. */
    const exact = (k, n, round) => (old && old[k] > 0 && n === round(old[k]) ? old[k] : round(n));
    const open = old ? 0 : U.parseNum(d.quantity) || 0; if (open) E.stock.readQty(open, unit ? unit.id : '', { label: 'Opening quantity' });
    const rec = Object.assign({}, old || { id: U.uid(), quantity: 0, createdAt: U.now() }, { name, measurement, unitId: unit ? unit.id : '', rate: exact('rate', U.parseNum(d.rate) || 0, M), minLevel: exact('minLevel', U.parseNum(d.minLevel) || 0, U.qty), sellingPrice: sell === null ? null : exact('sellingPrice', sell, M), taxRateId: kept('taxRateId', ''), hsn, notes: String(kept('notes', '')).trim(), rev: ((old && old.rev) || 0) + 1, location: U.clean(d.location), active: d.active === undefined ? true : !!d.active, updatedAt: U.now(), updatedBy: E.auth.user().name });
    E.products.setCode(rec, code);
    await E.run(['materials', 'materialMoves', 'barcodes'], async t => {
      if (old) { const cur = await t.get('materials', id); if (!cur) throw new E.AppError('This raw material was deleted while you had it open.'); E.sameRev(cur, d.baseRev, 'raw material'); rec.quantity = cur.quantity; rec.rev = (cur.rev || 0) + 1; }
      await t.put('materials', rec); const bc = bars.join(', ') !== had.join(', ') ? await E.barcodes.write(t, 'materials', rec.id, bars) : [];
      await E.audit.write(t, old ? 'Raw material changed' : 'Raw material added', 'Raw material', name, { entityId: rec.id, changes: old ? E.audit.diff(Object.assign({ unit: unitOf(old) }, old), Object.assign({ unit: unitOf(rec) }, rec), ['name', 'measurement', 'code', 'unit', 'rate', 'sellingPrice', 'minLevel', 'taxRateId', 'hsn', 'location', 'notes', 'active']).concat(bc) : [] });
      if (open) await E.stock.apply(t, { kind: 'materials', itemId: rec.id, delta: open, type: 'OPENING', rate: rec.rate || null, note: 'Opening stock' });
    });
    return rec;
  }
  /** action: 'receive' | 'issue' | 'adjust'. For 'adjust', qty is the counted quantity. */
  async function moveMaterial(action, { materialId, qty, rate, note, uv }) {
    E.auth.need('materials.edit');
    const m = E.data.get('materials', materialId); if (!m) throw new E.AppError('Choose a raw material.');
    const q = E.stock.readQty(qty, m.unitId, { allowZero: action === 'adjust', label: action === 'adjust' ? 'Counted quantity' : 'Quantity' }), r = U.parseNum(rate);
    if (Number.isNaN(r) || r < 0) throw new E.AppError('The rate must be a number.');
    await E.run(['materials', 'materialMoves', 'batches'], async t => {
      const cur = await t.get('materials', materialId), delta = action === 'receive' ? q : action === 'issue' ? -q : U.fine(q - cur.quantity); E.units.still(cur, uv, labelOf(m));
      if (!delta || (action === 'adjust' && E.stock.sameCount(q, cur))) throw new E.AppError('The counted quantity is the same as the stock on record.');
      const free = U.fine(cur.quantity - reserved(await t.all('batches'), materialId));
      if (action === 'issue' && E.stock.short(q, free, cur.unitId)) throw new E.AppError(`Only ${E.fmt.qty(free)} ${unitOf(m)} of ${labelOf(m)} is free to issue. The rest is allocated to production or not in stock.`);
      const n = await E.stock.apply(t, { kind: 'materials', itemId: materialId, delta, type: { receive: 'RECEIVE', issue: 'ISSUE', adjust: 'ADJUST' }[action], rate: r, note, patch: action === 'receive' && r > 0 ? { rate: M(r) } : undefined });
      await E.audit.write(t, { receive: 'Raw material received', issue: 'Raw material issued', adjust: 'Raw material adjusted' }[action], 'Raw material', `${labelOf(m)}: ${U.qty(cur.quantity)} to ${U.qty(n.quantity)}`, { entityId: materialId });
    });
  }

  /** In stock, low, out of stock, or not in use any more. */
  const statusOf = m => (!m.active ? ['Inactive', ''] : m.quantity <= 0 ? ['Out of stock', 'bad'] : m.free <= m.minLevel && m.minLevel ? ['Low', 'warn'] : ['In stock', 'ok']);
  /**
   * Length, width and area of one piece, read from the Measurement when it holds two sizes, such as 8 ft x 4 ft.
   * Returns { length, width, sqft } or null. sqft is null when the unit of the sizes is not known.
   */
  function sizeOf(m) {
    const p = U.readMeasure(m.measurement || ''); if (p.length < 2 || !p[0].n || !p[1].n) return null;
    const s = E.glass.sheetOf(m), show = (x, o) => U.writeMeasure([{ n: x.n, u: x.u || o.u }]);
    return { length: show(p[0], p[1]), width: show(p[1], p[0]), sqft: s ? s.w * E.glass.FEET[s.u] * s.h * E.glass.FEET[s.u] : null };
  }

  /* ---------- taking a raw material out of use ---------- */
  const STAGES = ['planned', 'allocated', 'wip'];
  /** Where a raw material is used. `from(store)` lists the records: those on this device, or those inside a transaction. */
  async function usesIn(from, m) {
    const on = l => l.materialId === m.id, all = await from('batches'), boms = (await from('boms')).filter(b => b.lines.some(on));
    const open = all.filter(b => STAGES.includes(b.status) && b.lines.some(on)), drafts = (await from('drafts')).filter(d => d.lines.some(on));
    const n = { moves: (await from('materialMoves')).filter(x => x.itemId === m.id).length, batches: all.filter(b => b.lines.some(on)).length, bills: (await from('invoices')).filter(i => i.lines.some(on)).length, boms: boms.length };
    return { quantity: m.quantity, allocated: reserved(all, m.id), open: open.map(b => b.no), recipes: boms.filter(b => b.active).map(b => (E.products.get(b.productId) || { name: 'a product' }).name), drafts: drafts.map(d => d.no), n };
  }
  /** What stands in the way. `stop` blocks everything; `keep` means it has a past, so it can be deactivated but not deleted. */
  function verdict(m, u) {
    const unit = unitOf(m), some = l => `${l.slice(0, 3).join(', ')}${l.length > 3 ? ` and ${l.length - 3} more` : ''}`, stop = [], keep = [];
    if (u.allocated > 0) stop.push(`${E.fmt.qty(u.allocated)} ${unit} is set aside for production.`);
    if (u.open.length) stop.push(`It is used by ${U.plural(u.open.length, 'unfinished batch', 'unfinished batches')}: ${some(u.open)}. Complete or cancel ${u.open.length === 1 ? 'it' : 'them'} first.`);
    if (u.recipes.length) stop.push(`It is part of the active bill of materials of ${some(u.recipes)}. Change or deactivate that first.`);
    if (u.drafts.length) stop.push(`It is on ${U.plural(u.drafts.length, 'draft bill')}: ${some(u.drafts)}. Bill or remove ${u.drafts.length === 1 ? 'it' : 'them'} first.`);
    if (u.quantity !== 0) keep.push(`${E.fmt.qty(u.quantity)} ${unit} is in stock`);
    const past = [[u.n.moves, 'stock movement'], [u.n.bills, 'bill'], [u.n.batches, 'production batch', 'production batches'], [u.n.boms, 'bill of materials', 'bills of materials']].filter(x => x[0]).map(x => U.plural(...x));
    if (past.length) keep.push(`it has ${past.join(', ')} on record`);
    return { stop, keep, can: stop.length ? 'nothing' : keep.length ? 'deactivate' : 'delete' };
  }
  /** Can this raw material be deleted? For the screen, from the records on this device. The same check runs again when it is saved. */
  async function usesOf(id) { const m = E.data.get('materials', id); if (!m) throw new E.AppError('This raw material no longer exists.'); const u = await usesIn(s => E.data.list(s), m); return Object.assign(u, verdict(m, u)); }
  const USES = ['materials', 'materialMoves', 'boms', 'batches', 'invoices', 'drafts'];
  const readUses = async (t, id) => { const m = await t.get('materials', id); if (!m) throw new E.AppError('This raw material no longer exists.'); return { m, v: verdict(m, await usesIn(s => t.all(s), m)) }; };

  /** Deletes a raw material that was never used: no stock, no movements, not on any bill, batch or recipe. Nothing else is deleted with it. */
  async function removeMaterial(id) {
    E.auth.need('materials.delete');
    await E.run([...USES, 'barcodes'], async t => {
      const { m, v } = await readUses(t, id), name = labelOf(m);
      if (v.stop.length) throw new E.AppError(`${name} cannot be deleted. ${v.stop.join(' ')}`);
      if (v.keep.length) throw new E.AppError(`${name} cannot be deleted, because ${v.keep.join(' and ')}. Deactivate it instead.`);
      const bars = E.barcodes.of(id); await E.barcodes.write(t, 'materials', id, []); await t.remove('materials', id);
      await E.audit.write(t, 'Raw material deleted', 'Raw material', [name, m.code && `code ${m.code}`, bars.length && `barcode ${bars.join(', ')}`].filter(Boolean).join(', '), { entityId: id });
    });
  }
  /** Takes a raw material out of the lists staff choose from, or puts it back. Its stock and its whole history stay. */
  async function setMaterialActive(id, on) {
    E.auth.need('materials.edit');
    await E.run(USES, async t => {
      const { m, v } = await readUses(t, id), name = labelOf(m); if (!!m.active === !!on) throw new E.AppError(`${name} is already ${on ? 'active' : 'inactive'}.`);
      if (!on && v.stop.length) throw new E.AppError(`${name} cannot be deactivated. ${v.stop.join(' ')}`);
      await t.put('materials', Object.assign({}, m, { active: !!on, rev: (m.rev || 0) + 1, updatedAt: U.now(), updatedBy: E.auth.user().name }));
      await E.audit.write(t, on ? 'Raw material activated' : 'Raw material deactivated', 'Raw material', name, { entityId: id, changes: [{ field: 'active', from: String(!!m.active), to: String(!!on) }] });
    });
  }
  /**
   * Changes that would make saved quantities wrong. The unit is fixed once there is stock or history in it, unless it was blank
   * or the new name means the same area. The size is fixed while a batch that was planned with it is unfinished.
   */
  function lockedBy(old, unit, measurement) {
    const f = {}, from = E.data.get('units', old.unitId), on = l => l.materialId === old.id, open = E.data.list('batches').find(b => STAGES.includes(b.status) && b.lines.some(on));
    const same = (from ? from.id : '') === (unit ? unit.id : ''), alias = from && unit && E.units.kindOf(from) && E.units.kindOf(from) === E.units.kindOf(unit);
    const used = old.quantity !== 0 || E.data.list('materialMoves').some(x => x.itemId === old.id) || E.data.list('boms').some(b => b.lines.some(on)) || E.data.list('batches').some(b => b.lines.some(on)) || E.data.list('invoices').some(i => i.lines.some(on));
    if (!same && from && !alias && used) f.unit = E.units.opposite(from, unit) ? `Its stock and history are in ${from.name}. Use Convert area units under Categories, brands and units.` : `Its stock and history are in ${from.name}, so the unit cannot change. Add a new raw material for another unit.`;
    if (U.key(old.measurement) !== U.key(measurement) && open) f.measurement = `The size cannot change while batch ${open.no} is unfinished.`;
    return f;
  }

  /* ---------- bills of materials ---------- */
  function readBomLines(lines, was = []) {
    const rows = lines.filter(l => l.materialId); if (!rows.length) throw new E.AppError('Add at least one raw material.');
    if (new Set(rows.map(l => l.materialId)).size !== rows.length) throw new E.AppError('The same raw material is listed twice. Combine the two lines.');
    return rows.map(l => { const m = E.data.get('materials', l.materialId); E.units.still(m, l.uv, labelOf(m)); return { materialId: m.id, qty: E.stock.readQty(l.qty, m.unitId, { label: `Quantity of ${labelOf(m)}`, was: (was.find(x => x.materialId === m.id) || {}).qty }) }; });
  }
  async function saveBom(id, d) {
    E.auth.need('production.edit');
    const old = id ? E.data.get('boms', id) : null, p = d.productId && E.products.get(d.productId);
    if (!p) throw new E.AppError('Choose the finished product.', { productId: 'Choose a product from the list.' });
    E.units.still(p, d.uv, p.name);
    const out = E.stock.readQty(d.outputQty, p.unitId, { label: 'Output quantity', was: old && old.productId === p.id ? old.outputQty : undefined }), lines = readBomLines(d.lines, old ? old.lines : []);
    const rec = Object.assign({}, old || { id: U.uid(), createdAt: U.now() }, { productId: p.id, outputQty: out, lines, note: U.clean(d.note), active: d.active === undefined ? true : !!d.active });
    await E.run(['boms'], async t => {
      if (rec.active && (await t.all('boms')).some(b => b.id !== rec.id && b.active && b.productId === p.id)) throw new E.AppError(`${p.name} already has an active bill of materials. Edit that one, or deactivate it first.`);
      await t.put('boms', rec); await E.audit.write(t, old ? 'Bill of materials changed' : 'Bill of materials added', 'Bill of materials', `${p.name}, ${U.plural(lines.length, 'material')}`, { entityId: rec.id });
    });
    return rec;
  }
  /** Materials needed to make `qty`, next to what is in stock. */
  function requirement(bom, qty, exceptBatch) {
    const batches = E.data.list('batches'), long = n => U.decimalsOf(n) > 3;
    return bom.lines.map(l => { const m = E.data.get('materials', l.materialId), required = (long(l.qty) || long(bom.outputQty) || long(qty) ? U.fine : U.qty)(l.qty * qty / bom.outputQty), free = U.fine(m.quantity - reserved(batches, m.id, exceptBatch)); return { materialId: m.id, name: labelOf(m), unit: unitOf(m), rate: m.rate, required, free, short: E.stock.short(required, free, m.unitId) ? U.fine(required - free) : 0 }; });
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
    for (const l of b.lines) { const m = await t.get('materials', l.materialId), free = U.fine(m.quantity - reserved(all, l.materialId, b.id)); if (E.stock.short(l.required, free, m.unitId)) throw new E.AppError(`Not enough ${l.name}. Needed: ${E.fmt.qty(l.required)} ${l.unit}. Free: ${E.fmt.qty(free)} ${l.unit}.`); }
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
  /** The units a batch is counted in, finished goods first. A form passes back the ones it showed. */
  const unitsOf = b => [b.unit, ...b.lines.map(l => l.unit)];
  /** consumed: actual quantity per line. Unused material goes back to stock; extra use is taken from stock. */
  async function complete(id, { produced, consumed, note, units }) {
    E.auth.need('production.edit');
    const b0 = E.data.get('batches', id), p0 = E.products.get(b0.productId), made = E.stock.readQty(produced, p0.unitId, { allowZero: true, label: 'Finished quantity', was: b0.planned });
    await E.run([...STORES, 'products', 'moves'], async t => {
      const b = await load(t, id, ['wip']), lines = [];
      if (units && units.join('|') !== unitsOf(b).join('|')) throw new E.AppError('A unit of this batch was converted while this was open, so nothing was saved. Open it again and check the quantities.');
      for (const [i, l] of b.lines.entries()) {
        const used = E.stock.readQty(consumed[i], E.data.get('materials', l.materialId).unitId, { allowZero: true, label: `Used quantity of ${l.name}`, was: l.issued }), diff = U.fine(l.issued - used);
        if (diff < 0) { const m = await t.get('materials', l.materialId), free = U.fine(m.quantity - reserved(await t.all('batches'), l.materialId)); if (E.stock.short(-diff, free, m.unitId)) throw new E.AppError(`Only ${E.fmt.qty(free)} ${l.unit} more of ${l.name} is free in stock.`); }
        if (diff) await E.stock.apply(t, { kind: 'materials', itemId: l.materialId, delta: diff, type: diff > 0 ? 'UNUSED' : 'CONSUMED', rate: l.rate, refNo: b.no, refId: id, note: diff > 0 ? 'Not used' : 'Extra material used' });
        lines.push(Object.assign({}, l, { consumed: used }));
      }
      const cost = M(U.sum(lines, l => l.consumed * l.rate));
      if (made > 0) await E.stock.apply(t, { itemId: b.productId, delta: made, type: 'PRODUCED', rate: M(cost / made), refNo: b.no, refId: id, note: 'Production completed' });
      await t.put('batches', Object.assign({}, b, { status: 'done', lines, produced: made, cost, completedAt: U.now(), closingNote: U.clean(note) }));
      await E.audit.write(t, 'Production completed', 'Production', `${b.no}, ${U.qty(made)} of ${U.qty(b.planned)} ${b.unit} made`, { entityId: id });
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

  E.production = { STATUS, materials, material, reserved, labelOf, unitsOf, sizeOf, statusOf, usesOf, saveMaterial, moveMaterial, setMaterialActive, removeMaterial, saveBom, requirement, plan, allocate, start: startBatch, complete, cancel, batches: () => E.archive.seen('batches').sort((a, b) => b.at - a.at) };
})(window.ERP);
