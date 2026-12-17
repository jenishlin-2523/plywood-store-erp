/* Units of area: which units measure an area, and changing goods from square feet to square metres or back. A change
 * converts the quantity and every price together, so the stock is worth the same before and after.
 * Bills, receipts, returns and finished production are never rewritten. Their lines remember how often the unit of the item
 * had been converted when they were written (`uv`), so that goods coming back later are counted in the unit used by then. */
'use strict';
(function (E) {
  const U = E.util, SQM = 0.09290304;                      // square metres in one square foot, exactly
  const KINDS = { sqft: 'square feet', sqm: 'square metres' };

  /* ---------- telling units apart ---------- */
  /** "Sq. Ft", "SQFT" and "sq-ft" are one word. */
  const word = n => U.key(n).replace(/²/g, '2').replace(/[\s.\-_/]+/g, '');
  const FEET = /^((sq|sqr|square)(ft|fts|feet|foot)|sft|(ft|feet|foot)2)$/, METRES = /^((sq|sqr|square)(m|mt|mts|mtr|mtrs|met(er|re)s?)|(m|mt|mtr|met(er|re))2)$/;
  const OTHER = /^(box(es)?|kgs?|kilo(gram)?s?|gms?|g|grams?|nos?|numbers?|pcs?|pieces?|sets?|sheets?|pairs?|rolls?|bundles?|packets?|pkts?|m|mts?|mtrs?|met(er|re)s?|rmt|rft|ft|feet|foot|inch(es)?|in|cm|mm|l|ltrs?|lit(er|re)s?|ml|tons?|tonnes?)$/;
  /** What a unit name says: 'sqft', 'sqm' or ''. */
  const guess = name => (FEET.test(word(name)) ? 'sqft' : METRES.test(word(name)) ? 'sqm' : '');
  /** Why a unit called `name` cannot be used as `area`. Blank when it can. Box, Kg, Nos, Sheet and Meter never measure an area. */
  function clash(name, area) {
    if (!area) return ''; const g = guess(name);
    if (OTHER.test(word(name))) return `“${U.clean(name)}” does not measure an area.`;
    return g && g !== area ? `“${U.clean(name)}” means ${KINDS[g]}.` : '';
  }
  /** 'sqft', 'sqm' or '' for a saved unit. A unit that was added as "Sqft" but never marked as an area is recognised by its name. */
  const kindOf = u => (!u || clash(u.name, u.area) ? '' : u.area || guess(u.name));
  const opposite = (a, b) => !!kindOf(a) && !!kindOf(b) && kindOf(a) !== kindOf(b);
  /** Quantities are multiplied by this and prices divided by it. */
  const factor = (from, to) => (opposite(from, to) ? (kindOf(from) === 'sqft' ? SQM : 1 / SQM) : 1);
  /** An area in another unit: area(10, 'sqft', 'sqm') is 0.9290304. */
  const area = (n, from, to) => (from === to ? n : to === 'sqm' ? n * SQM : n / SQM);

  /* ---------- lines written before a change ---------- */
  const log = x => (x && x.unitLog) || [];
  const turn = x => log(x).length;
  /** Kept with each line of a document. Left out for goods whose unit was never converted. */
  const mark = x => (turn(x) ? { uv: turn(x) } : {});
  /** How many of today's units one unit on a line written at `uv` is. */
  const since = (x, uv) => { const k = log(x).slice(uv || 0).reduce((n, c) => n * c.k, 1); return Math.abs(k - 1) < 1e-12 ? 1 : k; };
  /** Stops a save that was filled in before the unit changed. A caller that does not say (`uv` undefined) is taken to mean today's unit. */
  function still(x, uv, name) {
    if (uv === undefined || uv === null || uv === turn(x)) return; const u = E.masters.name('units', x.unitId);
    throw new E.AppError(`The unit of ${name || x.name || 'this item'} was changed to ${u || 'another one'} while this was open, so nothing was saved. Open it again and check the quantity and price.`);
  }

  /* ---------- converting ---------- */
  const PRICES = { products: ['purchasePrice', 'mrp', 'sellingPrice'], materials: ['rate', 'sellingPrice'] }, COST = { products: 'purchasePrice', materials: 'rate' };
  /** Quantity and prices of a product or raw material after a change by `k`. Kept to 8 decimals; screens and bills round as before. */
  function after(store, x, k) {
    const r = { quantity: U.fine(x.quantity * k) };
    for (const f of PRICES[store]) if (x[f] > 0) r[f] = U.fine(x[f] / k, 2);
    if (x.minLevel > 0) r.minLevel = U.fine(x.minLevel * k);
    return r;
  }
  const worth = (store, x) => U.money(Math.max(0, x.quantity) * (x[COST[store]] || 0));

  const STORES = ['products', 'moves', 'stockLevels', 'materials', 'materialMoves', 'boms', 'batches', 'purchaseOrders', 'pieces'];
  /** Changes one item, in the caller's transaction, and records it. Returns the saved item. */
  async function changeItem(t, store, id, from, to) {
    const x = await t.get(store, id), k = factor(from, to), n = after(store, x, k);
    const gap = Math.abs(worth(store, Object.assign({}, x, n)) - worth(store, x)); if (gap > Math.max(0.011, worth(store, x) * 1e-7)) throw new E.AppError(`The stock value of ${x.name || 'a product'} would change by ${E.fmt.money(gap)}, so nothing was converted.`);
    if (store === 'products') { const l = await t.get('stockLevels', id); if (l) await t.put('stockLevels', Object.assign({}, l, { min: U.fine(l.min * k) })); }
    const { quantity, ...rest } = n;
    return E.stock.apply(t, { kind: store, itemId: id, delta: U.fine(quantity - x.quantity), type: 'UNIT', note: `${E.fmt.qty(x.quantity)} ${from.name} is now ${E.fmt.qty(quantity)} ${to.name}`, extra: { unitFrom: from.name, k },
      patch: Object.assign(rest, { unitId: to.id, rev: (x.rev || 0) + 1, unitLog: [...log(x), { at: U.now(), k, from: from.name, to: to.name }] }) });
  }
  /** Brings along what still lies ahead for these items: recipes, unfinished batches, orders not yet received, and cut pieces priced by area. */
  async function changeOpen(t, products, materials, from, to) {
    const k = factor(from, to), q = n => (n ? U.fine(n * k) : n), kind = kindOf(to), done = { boms: 0, batches: 0, orders: 0, pieces: 0 };
    const part = l => Object.assign({}, l, { unit: to.name, rate: U.fine((l.rate || 0) / k, 2), required: q(l.required), issued: q(l.issued), consumed: q(l.consumed) });
    for (const b of await t.all('boms')) {
      const own = products.has(b.productId), uses = b.lines.some(l => materials.has(l.materialId)); if (!own && !uses) continue; done.boms++;
      await t.put('boms', Object.assign({}, b, { outputQty: own ? q(b.outputQty) : b.outputQty, lines: b.lines.map(l => (materials.has(l.materialId) ? Object.assign({}, l, { qty: q(l.qty) }) : l)) }));
    }
    for (const b of await t.all('batches')) {
      const own = products.has(b.productId), uses = b.lines.some(l => materials.has(l.materialId)); if (!['planned', 'allocated', 'wip'].includes(b.status) || (!own && !uses)) continue; done.batches++;
      await t.put('batches', Object.assign({}, b, own ? { planned: q(b.planned), unit: to.name } : {}, { lines: b.lines.map(l => (materials.has(l.materialId) ? part(l) : l)) }));
    }
    for (const o of await t.all('purchaseOrders')) {
      if (!['draft', 'open', 'part'].includes(o.status) || !o.lines.some(l => products.has(l.productId))) continue; done.orders++;
      await t.put('purchaseOrders', Object.assign({}, o, { rev: (o.rev || 0) + 1, lines: o.lines.map(l => (products.has(l.productId) ? Object.assign({}, l, { qty: q(l.qty), received: q(l.received), price: U.fine(l.price / k, 2), unit: to.name }) : l)) }));
    }
    for (const p of await t.all('pieces')) {
      if (p.per !== 1 || !products.has(p.productId) || p.areaUnit === kind) continue; done.pieces++;
      await t.put('pieces', Object.assign({}, p, { each: area(p.each, p.areaUnit, kind), areaUnit: kind, unitName: to.name, cost: U.fine((p.cost || 0) / k, 2) }));
    }
    return done;
  }

  function checkPair(from, to) {
    if (!from) throw new E.AppError('Choose the unit to change from.', { from: 'Choose a unit.' }); if (!to) throw new E.AppError('Choose the unit to change to.', { to: 'Choose a unit.' });
    if (from.id === to.id) throw new E.AppError('Choose two different units.', { to: 'This is the same unit.' });
    for (const [u, f] of [[from, 'from'], [to, 'to']]) if (!kindOf(u)) throw new E.AppError(`${u.name} is not a unit of area, so it cannot be converted.`, { [f]: 'This is not a unit of area.' });
    if (!opposite(from, to)) throw new E.AppError(`${from.name} and ${to.name} both measure ${KINDS[kindOf(to)]}, so there is nothing to convert.`, { to: 'This measures the same as the first unit.' });
    if (!to.active) throw new E.AppError(`${to.name} is inactive. Activate it first.`, { to: 'This unit is inactive.' });
  }
  const using = (list, id) => list.filter(x => !x.deletedAt && x.unitId === id);

  /** What a conversion would do, item by item. Changes nothing. The screen shows this before anyone confirms. */
  function plan(fromId, toId) {
    const from = E.data.get('units', fromId), to = E.data.get('units', toId); checkPair(from, to); const k = factor(from, to);
    const row = store => x => { const n = Object.assign({}, x, after(store, x, k)); return { id: x.id, store, name: x.name || 'No name', code: x.code || '', size: [x.thickness, x.measurement].filter(Boolean).join(', '), was: x, now: n, cost: COST[store], v0: worth(store, x), v1: worth(store, n) }; };
    const sort = l => l.sort((a, b) => U.natural(a.name, b.name) || U.natural(a.size, b.size)), has = (l, set) => l.some(x => set.has(x.materialId || x.productId));
    const products = sort(using(E.data.list('products'), fromId).map(x => E.products.get(x.id)).map(row('products'))), materials = sort(using(E.data.list('materials'), fromId).map(row('materials')));
    const ids = new Set(products.map(p => p.id));
    return { from, to, k, products, materials, orders: E.data.list('purchaseOrders').filter(o => ['draft', 'open', 'part'].includes(o.status) && has(o.lines, ids)).length, noUnit: using(E.data.list('products'), '').length, marks: [from, to].filter(u => !u.area) };
  }

  /**
   * Converts every product on one area unit to the other, and the raw materials too when asked. All of it is saved, or none.
   * expect: { products, materials } as shown in the preview. If the lists changed since, nothing is converted.
   * Doing it twice is harmless: after the first time no item is left on the old unit.
   */
  async function convert({ from: fromId, to: toId, materials = false, expect } = {}) {
    for (const p of ['masters.edit', 'inventory.adjust', 'products.costEdit']) E.auth.need(p); if (materials) E.auth.need('materials.edit');
    checkPair(E.data.get('units', fromId), E.data.get('units', toId));
    return E.run(['units', ...STORES], async t => {
      const from = await t.get('units', fromId), to = await t.get('units', toId); checkPair(from, to);
      const P = using(await t.all('products'), fromId), R = materials ? using(await t.all('materials'), fromId) : [];
      if (!P.length && !R.length) throw new E.AppError(`No product${materials ? ' or raw material' : ''} uses ${from.name} now, so there is nothing to convert.`);
      if (expect && (expect.products !== P.length || expect.materials !== R.length)) throw new E.AppError('Products were added or changed while you were looking at this list, so nothing was converted. Check the list again.');
      for (const u of [from, to]) if (!u.area) {            // recognised by its name, and confirmed by the user in the preview
        const rec = Object.assign({}, u, { area: kindOf(u), decimals: Math.max(2, u.decimals || 0) }); await t.put('units', rec);
        await E.audit.write(t, 'Unit changed', 'Unit', rec.name, { entityId: rec.id, changes: E.audit.diff(u, rec, ['decimals', 'area']) });
      }
      const changes = []; let v0 = 0, v1 = 0;
      for (const [store, list] of [['products', P], ['materials', R]]) for (const x of list) {
        const n = await changeItem(t, store, x.id, from, to), c = COST[store], say = (y, u) => `${E.fmt.qty(y.quantity)} ${u.name} at ${E.fmt.money(y[c])}`; v0 += worth(store, x); v1 += worth(store, n);
        if (changes.length < 200) changes.push({ field: x.name || x.code || 'No name', from: say(x, from), to: say(n, to) });
      }
      const open = await changeOpen(t, new Set(P.map(x => x.id)), new Set(R.map(x => x.id)), from, to);
      const what = [P.length && U.plural(P.length, 'product'), R.length && U.plural(R.length, 'raw material')].filter(Boolean).join(' and ');
      const also = [['orders', 'open order'], ['boms', 'bill of materials', 'bills of materials'], ['batches', 'unfinished batch', 'unfinished batches'], ['pieces', 'cut glass piece']].filter(([n]) => open[n]).map(([n, one, many]) => U.plural(open[n], one, many)).join(', ');
      await E.audit.write(t, 'Unit converted', 'Unit', `${what} from ${from.name} to ${to.name}. Stock value ${E.fmt.money(v0)} before, ${E.fmt.money(v1)} after.${also ? ` Also brought along: ${also}.` : ''}`, { entityId: to.id, changes });
      return { products: P.length, materials: R.length, v0: U.money(v0), v1: U.money(v1) };
    });
  }

  E.units = { SQM, KINDS, guess, clash, kindOf, opposite, factor, area, turn, mark, since, still, after, worth, STORES, changeItem, changeOpen, plan, convert };
})(window.ERP);
