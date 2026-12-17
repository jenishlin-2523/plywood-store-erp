/* Stock ledger. Every quantity change for products and raw materials goes through apply(),
 * which updates the balance and writes the movement in the same transaction. */
'use strict';
(function (E) {
  const U = E.util;
  const TYPES = {
    OPENING: 'Opening stock', PURCHASE: 'Goods receipt', RECEIVE: 'Stock received', SALE: 'Sale', SALE_RETURN: 'Sales return', PURCHASE_RETURN: 'Purchase return',
    DEFECT: 'Defect stock', ISSUE: 'Stock issued', ADJUST: 'Adjustment', TRANSFER: 'Rack transfer', PRODUCED: 'Finished goods', CONSUMED: 'Issued to production', UNUSED: 'Returned from production',
    SALE_CANCEL: 'Bill cancelled', CUT: 'Glass cutting', CUT_CANCEL: 'Cutting cancelled', UNIT: 'Unit converted',
  };
  let seq = 0;

  /* After a change of unit a balance can be finer than the steps of its new unit: 10 Sq Ft is 0.9290304 Sq M, and people type
   * 0.93 or 0.92. Less than half a step then counts as nothing, so that "all of it" can be taken out and leaves zero. */
  const slack = (have, unitId) => { const u = E.data.get('units', unitId); return u && u.area && U.decimalsOf(have) > u.decimals ? 0.499999 * 10 ** -u.decimals : 0; };
  /** Is `need` more than there is? */
  const short = (need, have, unitId) => need > have + slack(have, unitId);

  /**
   * @param t     transaction that includes the item store and its movement store
   * @param opts  { kind?: 'products' | 'materials', itemId, delta, type, rate?, refNo?, refId?, note?, patch?, extra? }
   *              `patch` changes other fields of the item in the same write, for example its rack.
   */
  async function apply(t, { kind = 'products', itemId, delta, type, rate, refNo = '', refId = '', note = '', patch, extra }) {
    const p = await t.get(kind, itemId);
    if (!p || p.deletedAt) throw new E.AppError('This item no longer exists. Reload and try again.');
    const before = p.quantity, unit = E.masters.name('units', (patch && patch.unitId) || p.unitId), name = p.name || 'No name', recount = type === 'UNIT'; let after = U.fine(before + delta);
    if (delta < 0 && !recount && Math.abs(after) < slack(before, p.unitId)) after = 0;
    if (after < 0 && delta < 0 && !recount && !((kind === 'products' || type === 'SALE') && E.settings.get('inventory').allowNegative)) throw new E.AppError(`Not enough stock of ${name}. Available: ${E.fmt.qty(before)} ${unit}.`);
    const me = E.auth.user(), rec = Object.assign({}, p, patch, { quantity: after, updatedAt: U.now(), updatedBy: me ? me.name : 'System' });
    await t.put(kind, rec);
    if (delta < 0 && !recount && (kind === 'products' ? statusOf(rec) !== 'ok' : after <= (p.minLevel || 0))) { t.low = t.low || new Map(); t.low.set(itemId, { kind, id: itemId }); }
    await t.put(kind === 'products' ? 'moves' : 'materialMoves', Object.assign({ id: U.uid(), at: U.now(), seq: ++seq, itemId, name, code: p.code || '', unit, rack: p.rack || p.location || '', type, qty: U.fine(after - before), before, after,
      rate: rate ?? null, refNo, refId, note: U.clean(note), by: me ? me.name : 'System' }, extra));
    return rec;
  }

  /** The product's own low-stock level, or the one for all products. That one was set with the first unit in mind, so it follows a change of unit. */
  const levelOf = p => { const l = E.data.get('stockLevels', p.id); return l ? l.min : defaultLevel(p); };
  const defaultLevel = p => U.fine((+E.settings.get('inventory').lowStock || 0) * E.units.since(p, 0));
  const statusOf = p => (p.quantity <= 0 ? 'out' : p.quantity <= levelOf(p) ? 'low' : 'ok');
  const moves = (itemId, kind = 'products') => E.data.list(kind === 'products' ? 'moves' : 'materialMoves').filter(m => !itemId || m.itemId === itemId).sort((a, b) => b.at - a.at || b.seq - a.seq);

  /**
   * Reads a quantity typed by the user and checks it against the unit's decimal places.
   * was: the number the box was filled with, in the same unit. It is shown rounded, so when it comes back untouched the exact number is kept.
   */
  function readQty(v, unitId, { allowZero = false, label = 'Quantity', was } = {}) {
    const n = U.parseNum(v), u = E.data.get('units', unitId); if (was > 0 && (n === was || n === U.qty(was))) return was;
    if (n === null) throw new E.AppError(`Enter the ${label.toLowerCase()}.`);
    if (Number.isNaN(n)) throw new E.AppError(`${label} must be a number.`);
    if (n < 0) throw new E.AppError(`${label} cannot be negative.`);
    if (!allowZero && n === 0) throw new E.AppError(`${label} must be more than zero.`);
    if (u && U.decimalsOf(n) > u.decimals) throw new E.AppError(u.decimals ? `${u.name} allows up to ${u.decimals} decimal places.` : `${u.name} must be a whole number.`);
    return n;
  }
  /** A count is made in the unit's own steps. When those steps cannot tell it from the record, nothing needs adjusting. */
  const sameCount = (q, x) => { const u = E.data.get('units', x.unitId), s = slack(x.quantity, x.unitId); return s > 0 && q === U.round(x.quantity, u.decimals); };
  const item = id => { const p = E.data.get('products', id); if (!p || p.deletedAt) throw new E.AppError('Choose a product.'); return p; };

  async function receive({ productId, qty, rate, note, updateCost, uv }) {
    E.auth.need('inventory.receive');
    const p = item(productId), q = readQty(qty, p.unitId), r = U.parseNum(rate);
    if (Number.isNaN(r) || r < 0) throw new E.AppError('Purchase price must be a number.');
    if (updateCost && r !== null) E.auth.need('products.costEdit');
    await E.run(['products', 'moves'], async t => {
      E.units.still(await t.get('products', p.id), uv, p.name);
      const n = await apply(t, { itemId: p.id, delta: q, type: 'RECEIVE', rate: r, note, patch: updateCost && r !== null ? { purchasePrice: U.money(r) } : undefined });
      await E.audit.write(t, 'Stock received', 'Inventory', `${p.name}: +${q}, now ${U.qty(n.quantity)}`, { entityId: p.id, changes: E.audit.diff(p, n, ['purchasePrice']) });
    });
  }
  /** Takes damaged or faulty goods out of stock. The permission keeps its first id, because saved roles refer to it. */
  async function defect({ productId, qty, note, uv }) {
    E.auth.need('inventory.issue');
    const p = item(productId), q = readQty(qty, p.unitId);
    await E.run(['products', 'moves'], async t => {
      E.units.still(await t.get('products', p.id), uv, p.name);
      const n = await apply(t, { itemId: p.id, delta: -q, type: 'DEFECT', note });
      await E.audit.write(t, 'Defect stock recorded', 'Inventory', `${p.name}: −${q}, now ${U.qty(n.quantity)}${U.clean(note) ? `. ${U.clean(note)}` : ''}`, { entityId: p.id });
    });
  }
  async function adjust({ productId, actual, reason, note, uv }) {
    E.auth.need('inventory.adjust');
    const p = item(productId), q = readQty(actual, p.unitId, { allowZero: true, label: 'Counted quantity' });
    await E.run(['products', 'moves'], async t => {
      const cur = await t.get('products', p.id), delta = U.fine(q - cur.quantity); E.units.still(cur, uv, p.name);
      if (!delta || sameCount(q, cur)) throw new E.AppError('The counted quantity is the same as the stock on record.');
      await apply(t, { itemId: p.id, delta, type: 'ADJUST', note: [U.clean(reason), U.clean(note)].filter(Boolean).join('. ') });
      await E.audit.write(t, 'Stock adjusted', 'Inventory', `${p.name}: ${U.qty(cur.quantity)} to ${q}${U.clean(reason) ? `. ${U.clean(reason)}` : ''}`, { entityId: p.id });
    });
  }
  /** Moves the whole stock of one or more products to another rack and records where it was. */
  async function transfer({ productIds, toRack, note }) {
    E.auth.need('inventory.transfer');
    const to = U.clean(toRack);
    if (!productIds || !productIds.length) throw new E.AppError('Choose at least one product to move.');
    if (!to) throw new E.AppError('Enter the rack to move to.');
    let done = 0;
    await E.run(['products', 'moves'], async t => {
      for (const id of productIds) {
        const p = await t.get('products', id);
        if (!p || p.deletedAt || p.rack === to) continue;
        await apply(t, { itemId: id, delta: 0, type: 'TRANSFER', note: [`Rack ${p.rack || '(none)'} to ${to}`, U.clean(note)].filter(Boolean).join('. '), patch: { rack: to }, extra: { rackFrom: p.rack, rackTo: to, rack: to, movedQty: p.quantity } });
        await E.audit.write(t, 'Rack changed', 'Inventory', `${p.name}: rack ${p.rack || '(none)'} to ${to}`, { entityId: id });
        done++;
      }
      if (!done) throw new E.AppError(`Already on rack ${to}. Choose a different rack.`);
    });
    return done;
  }
  async function setLevel(productId, min) {
    E.auth.need('inventory.adjust');
    const p = item(productId), n = U.parseNum(min);
    if (Number.isNaN(n) || n < 0) throw new E.AppError('The low-stock level must be zero or more.');
    await E.run(['stockLevels'], async t => {
      if (n === null) await t.remove('stockLevels', p.id); else await t.put('stockLevels', { id: p.id, min: n });
      await E.audit.write(t, 'Low-stock level changed', 'Inventory', `${p.name}: ${n === null ? 'default level' : n}`, { entityId: p.id });
    });
  }

  E.stock = { TYPES, apply, slack, short, sameCount, levelOf, defaultLevel, statusOf, moves, readQty, receive, defect, adjust, transfer, setLevel, valueOf: p => U.money(Math.max(0, p.quantity) * (p.purchasePrice || 0)) };
})(window.ERP);
