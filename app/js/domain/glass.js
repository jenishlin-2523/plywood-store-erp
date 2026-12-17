/* Glass: working out areas, planning how pieces are cut from a sheet, and keeping the pieces and leftovers that come out.
 *
 * Cutting takes whole sheets out of stock once, when the cutting is saved. What comes out is kept in its own store:
 *   'cut'       a piece made to size, waiting to be billed or used
 *   'leftover'  a reusable offcut, which can be cut again or billed as it is
 * Waste is never stock. It is only recorded, as an area, in the same history. Billing a piece takes it from this store and
 * does not touch the sheet stock again. */
'use strict';
(function (E) {
  const U = E.util, EPS = 1e-6;
  const FEET = { ft: 1, in: 1 / 12, mm: 1 / 304.8, cm: 1 / 30.48, m: 1 / 0.3048 };      // feet in one of each unit
  const UNITS = [['in', 'Inches'], ['ft', 'Feet'], ['mm', 'mm'], ['cm', 'cm'], ['m', 'Metres']];
  const KINDS = { cut: ['Cut to size', 'info'], leftover: ['Reusable leftover', 'ok'] };
  const MOVES = { MADE: 'Made by cutting', ADDED: 'Added by hand', CUT: 'Cut again', SALE: 'Sold', SALE_RETURN: 'Returned by customer', SALE_CANCEL: 'Bill cancelled', WASTE: 'Thrown away', CUT_CANCEL: 'Cutting cancelled', OFFCUT: 'Waste from cutting' };
  const cfg = () => E.settings.get('glass');

  /* ---------- area ---------- */
  const sqft = (w, h, u) => w * FEET[u] * h * FEET[u];
  const inUnit = (ft2, areaUnit) => E.units.area(ft2, 'sqft', areaUnit === 'sqm' ? 'sqm' : 'sqft');
  /** A side as it is billed: as measured, or up to the next 1, 2, 3 or 6 inches when Settings say so. */
  function billedSide(n, u) { const r = +cfg().roundSide || 0; if (!r) return n; const inch = n * FEET[u] * 12; return Math.ceil(inch / r - EPS) * r / 12 / FEET[u]; }
  /**
   * Area of some pieces of one size, the same way everywhere: billing, rough bills, cutting and reports.
   * size: { w, h, u, pcs }. Returns { each, total, bw, bh } where total is rounded once, to the decimals of the area unit.
   */
  function areaOf({ w, h, u = 'in', pcs = 1 }, areaUnit = 'sqft', decimals = 2) {
    const bw = billedSide(w, u), bh = billedSide(h, u), each = inUnit(sqft(bw, bh, u), areaUnit);
    return { each, total: U.round(each * pcs, decimals), bw, bh };
  }
  /** How the amount was reached, in steps that can be read out to a customer. */
  function steps(size, { areaUnit = 'sqft', decimals = 2, unitName = 'Sq Ft', price = 0 } = {}) {
    const a = areaOf(size, areaUnit, decimals), { w, h, u, pcs = 1 } = size, out = [`Size: ${U.sizeText(w, u)} x ${U.sizeText(h, u)} ${u}`];
    if (Math.abs(a.bw - w) > EPS || Math.abs(a.bh - h) > EPS) out.push(`Billed as: ${U.sizeText(a.bw, u)} x ${U.sizeText(a.bh, u)} ${u}`);
    out.push(`One piece: ${E.fmt.qty(a.each)} ${unitName}`); if (pcs > 1) out.push(`${pcs} pieces: ${E.fmt.qty(a.total)} ${unitName}`);
    if (price) out.push(`${E.fmt.qty(a.total)} ${unitName} x ${E.fmt.money(price)} = ${E.fmt.money(a.total * price)}`);
    return out;
  }
  function readSide(v, label, u) {
    const n = U.parseSize(v); if (n === null) throw new E.AppError(`Enter the ${label.toLowerCase()}.`);
    if (Number.isNaN(n) || n <= 0) throw new E.AppError(`${label} must be a size above zero, such as ${u === 'in' ? '24 3/8' : '24.5'}.`);
    if (n * FEET[u] > 100) throw new E.AppError(`${label} is larger than 100 feet. Check the unit.`);
    return U.round(n, 5);
  }
  function readCount(v, label = 'Pieces') { const n = U.parseNum(v); if (n === null || !Number.isInteger(n) || n < 1 || n > 500) throw new E.AppError(`${label} must be a whole number from 1 to 500.`); return n; }

  /* ---------- planning the cuts ---------- */
  const fits = (w, h, W, H) => w <= W + EPS && h <= H + EPS;
  /** Puts together free areas that share a whole side, so that a leftover is as large as it can be. */
  function join(free) {
    for (let again = true; again;) {
      again = false;
      for (let i = 0; i < free.length && !again; i++) for (let j = 0; j < free.length && !again; j++) {
        const a = free[i], b = free[j]; if (i === j) continue;
        if (Math.abs(a.x - b.x) < EPS && Math.abs(a.w - b.w) < EPS && Math.abs(a.y + a.h - b.y) < EPS) { a.h += b.h; free.splice(j, 1); again = true; }
        else if (Math.abs(a.y - b.y) < EPS && Math.abs(a.h - b.h) < EPS && Math.abs(a.x + a.w - b.x) < EPS) { a.w += b.w; free.splice(j, 1); again = true; }
      }
    }
    return free;
  }
  function attempt(W, H, items, turn, choose, split) {
    const sheets = [];
    for (const it of items) {
      let best = null;
      const look = (s, r, k) => {
        for (const t of turn && Math.abs(it.w - it.h) > EPS ? [0, 1] : [0]) {
          const w = t ? it.h : it.w, h = t ? it.w : it.h; if (!fits(w, h, r.w, r.h)) continue;
          const score = choose(r, w, h) + k * 1e9; if (!best || score < best.score - EPS) best = { s, r, w, h, t: !!t, score };
        }
      };
      sheets.forEach((s, k) => s.free.forEach(r => look(s, r, k)));
      if (!best) { const s = { placed: [], free: [{ x: 0, y: 0, w: W, h: H }] }; look(s, s.free[0], sheets.length); if (!best) return null; sheets.push(s); }
      const { s, r, w, h } = best, rw = r.w - w, rh = r.h - h;
      s.placed.push({ i: it.i, x: r.x, y: r.y, w, h, turned: best.t }); s.free.splice(s.free.indexOf(r), 1);
      const across = split === 'short' ? rw <= rh : split === 'long' ? rw > rh : w * rh > h * rw;      // which side the first full cut runs along
      const parts = across ? [{ x: r.x + w, y: r.y, w: rw, h }, { x: r.x, y: r.y + h, w: r.w, h: rh }] : [{ x: r.x + w, y: r.y, w: rw, h: r.h }, { x: r.x, y: r.y + h, w, h: rh }];
      s.free.push(...parts.filter(p => p.w > EPS && p.h > EPS));
    }
    sheets.forEach(s => join(s.free)); return sheets;
  }
  /**
   * Plans straight edge-to-edge cuts, the way glass is scored. Tries many orders and keeps the plan that uses the fewest
   * sheets, then the one that leaves the largest single leftover. pieces: [{ w, h, qty }], all in the unit of the sheet.
   * Returns { sheets: [{ placed: [{ i, x, y, w, h, turned }], free: [{ x, y, w, h }] }] } or { tooLarge: index }.
   */
  function plan(W, H, pieces, { turn = true } = {}) {
    const big = pieces.findIndex(p => !fits(p.w, p.h, W, H) && !(turn && fits(p.h, p.w, W, H))); if (big >= 0) return { tooLarge: big };
    const items = pieces.flatMap((p, i) => Array.from({ length: p.qty }, () => ({ i, w: p.w, h: p.h })));
    const orders = [(a, b) => b.w * b.h - a.w * a.h, (a, b) => Math.max(b.w, b.h) - Math.max(a.w, a.h), (a, b) => Math.min(b.w, b.h) - Math.min(a.w, a.h), (a, b) => b.h - a.h || b.w - a.w, (a, b) => b.w - a.w || b.h - a.h];
    const chooses = [(r, w, h) => r.w * r.h - w * h, (r, w, h) => Math.min(r.w - w, r.h - h), (r, w, h) => Math.max(r.w - w, r.h - h)];
    const large = s => Math.max(0, ...s.flatMap(x => x.free.map(f => f.w * f.h))); let best = null;
    for (const o of orders) {
      const list = [...items].sort((a, b) => o(a, b) || a.i - b.i);
      for (const c of chooses) for (const sp of ['short', 'long', 'area']) { const s = attempt(W, H, list, turn, c, sp); if (s && (!best || s.length < best.length || (s.length === best.length && large(s) > large(best) + EPS))) best = s; }
    }
    return { sheets: best };
  }
  /** Is an offcut of this size worth keeping? Settings decide; staff can change it for each one. */
  const worthKeeping = (w, h, u) => Math.min(w, h) * FEET[u] * 12 >= (+cfg().minSide || 0) - EPS && sqft(w, h, u) >= (+cfg().minArea || 0) - EPS;
  /** The free areas of a plan as a list of sizes: [{ w, h, qty, keep }], largest first. */
  function leftovers(sheets, u) {
    const m = new Map();
    for (const f of sheets.flatMap(s => s.free)) {
      const w = U.round(f.w, 4), h = U.round(f.h, 4); if (w <= 0.01 || h <= 0.01) continue;
      const k = `${w}|${h}`, x = m.get(k) || { w, h, qty: 0, keep: worthKeeping(w, h, u) }; x.qty++; m.set(k, x);
    }
    return [...m.values()].sort((a, b) => b.w * b.h - a.w * a.h);
  }

  /* ---------- pieces and leftovers ---------- */
  /** One piece with its current product details. `per` is how many product units make one area unit: 1 when the product is counted by area. */
  function withDetails(p) {
    const x = E.products.get(p.productId), gone = !x || !!x.deletedAt, sell = gone ? 0 : E.sales.priceOf(x);
    return Object.assign({}, p, { name: gone ? p.name : x.name, thickness: gone ? p.thickness || '' : x.thickness, category: gone ? '' : x.category, brand: gone ? '' : x.brand, size: `${U.sizeText(p.w, p.u)} x ${U.sizeText(p.h, p.u)} ${p.u}`, area: U.round(p.each * p.qty, 2),
      price: U.money(sell * p.per), mrp: gone ? 0 : U.money((x.mrp || 0) * p.per), cost: gone ? p.cost || 0 : U.money((x.purchasePrice || 0) * p.per), gone });
  }
  const pieces = ({ all = false } = {}) => E.data.list('pieces').filter(p => all || p.qty > 0).map(withDetails).sort((a, b) => b.at - a.at || U.natural(b.no, a.no));
  const piece = id => { const p = E.data.get('pieces', id); return p ? withDetails(p) : null; };
  const moves = id => E.data.list('pieceMoves').filter(m => !id || m.itemId === id).sort((a, b) => b.at - a.at || b.seq - a.seq);
  let seq = 0;
  const who = () => { const me = E.auth.user(); return me ? me.name : 'System'; };
  const history = (t, p, type, delta, before, o = {}) => t.put('pieceMoves', { id: U.uid(), at: U.now(), seq: ++seq, itemId: p.id, no: p.no || '', cls: p.kind, productId: p.productId, name: p.name, thickness: p.thickness || '', w: p.w, h: p.h, u: p.u, type, qty: delta, before, after: before + delta, area: U.round(p.each * Math.abs(delta), 3), areaUnit: p.areaUnit, refNo: o.refNo || '', refId: o.refId || '', note: U.clean(o.note), by: who() });
  /** Every change of a piece's count goes through here, in the caller's transaction (stores: pieces, pieceMoves). */
  async function move(t, { pieceId, delta, type, refNo, refId, note }) {
    const p = await t.get('pieces', pieceId); if (!p) throw new E.AppError('This glass piece no longer exists. Reload and try again.');
    if (p.qty + delta < 0) throw new E.AppError(`Only ${p.qty} of ${p.no} (${U.sizeText(p.w, p.u)} x ${U.sizeText(p.h, p.u)} ${p.u}) ${p.qty === 1 ? 'is' : 'are'} left.`);
    const rec = Object.assign({}, p, { qty: p.qty + delta, updatedAt: U.now() }); await t.put('pieces', rec); await history(t, p, type, delta, p.qty, { refNo, refId, note }); return rec;
  }
  async function make(t, d, type, o) {
    const rec = Object.assign({ id: U.uid(), no: await E.settings.nextNo(t, 'piece'), at: U.now(), by: who() }, d, { qty0: d.qty });
    await t.put('pieces', rec); await history(t, rec, type, rec.qty, 0, o); return rec;
  }

  /** What a product says about its sheets: the size from its Measurement, when that is width x height. */
  function sheetOf(p) {
    const name = { ft: 'ft', feet: 'ft', foot: 'ft', sqft: 'ft', "'": 'ft', in: 'in', inch: 'in', inches: 'in', '"': 'in', mm: 'mm', cm: 'cm', m: 'm' };
    const s = U.readMeasure(p.measurement || '').map(x => ({ n: U.parseSize(x.n), u: name[U.key(x.u)] || name[U.key(x.u).replace(/\./g, '')] }));
    if (s.length < 2 || !(s[0].n > 0) || !(s[1].n > 0)) return null;
    const u = s[0].u || s[1].u; if (!u) return null;
    return { w: s[0].n, h: U.round(s[1].n * FEET[s[1].u || u] / FEET[u], 5), u };
  }
  const areaUnitOf = p => { const u = E.data.get('units', p.unitId); return u && u.area ? { areaUnit: u.area, unitName: u.name, decimals: u.decimals, byArea: true } : { areaUnit: 'sqft', unitName: 'Sq Ft', decimals: 2, byArea: false }; };

  /** Reads and checks a cutting as typed, and plans it. Used by the screen while typing and again when it is saved. */
  function readJob(d) {
    const u = d.u; if (!FEET[u]) throw new E.AppError('Choose the unit of the sizes.');
    const w = readSide(d.w, 'Sheet width', u), h = readSide(d.h, 'Sheet height', u);
    const list = (d.pieces || []).filter(p => U.clean(p.w) || U.clean(p.h)); if (!list.length) throw new E.AppError('Enter at least one piece to cut.');
    const ps = list.map((p, i) => ({ w: readSide(p.w, `Width of piece ${i + 1}`, u), h: readSide(p.h, `Height of piece ${i + 1}`, u), qty: readCount(p.qty === undefined || p.qty === '' ? 1 : p.qty, `Number of piece ${i + 1}`), note: U.clean(p.note) }));
    if (U.sum(ps, p => p.qty) > 500) throw new E.AppError('A cutting can have up to 500 pieces. Split it into two.');
    const r = plan(w, h, ps, { turn: d.turn !== false });
    if (r.tooLarge !== undefined) { const p = ps[r.tooLarge]; throw new E.AppError(`Piece ${r.tooLarge + 1} (${U.sizeText(p.w, u)} x ${U.sizeText(p.h, u)} ${u}) is larger than the sheet.`); }
    return { u, w, h, pieces: ps, sheets: r.sheets, n: r.sheets.length };
  }
  const areaIn = (A, u) => (w, h, n = 1) => inUnit(sqft(w, h, u), A.areaUnit) * n;

  const CUT_STORES = ['cuts', 'products', 'moves', 'pieces', 'pieceMoves'];
  /**
   * Cuts glass. d: { source: { kind: 'product' | 'piece', id }, w, h, u, pieces: [{ w, h, qty, note }], left?, turn, location, note }
   * left: [{ w, h, qty, keep }] when staff measured the leftovers themselves; otherwise the plan's own leftovers are used.
   */
  async function cut(d) {
    E.auth.need('glass.cut');
    const src = d.source || {}, from = src.kind === 'piece' ? piece(src.id) : null, p = E.products.get(from ? from.productId : src.id), live = !!p && !p.deletedAt;
    if (src.kind === 'piece' && !from) throw new E.AppError('Choose the leftover to cut.');
    if (!from && !live) throw new E.AppError('Choose the sheet to cut.', { source: 'Choose a sheet from the list.' });
    if (from) d = Object.assign({}, d, { w: from.w, h: from.h, u: from.u });
    const j = readJob(d), A = from ? { areaUnit: from.areaUnit, unitName: from.unitName, decimals: 2, byArea: from.per === 1 } : areaUnitOf(p), ar = areaIn(A, j.u);
    const sheet = ar(j.w, j.h), used = U.sum(j.pieces, x => ar(x.w, x.h, x.qty)), free = Math.max(0, sheet * j.n - used);
    const left = (d.left || leftovers(j.sheets, j.u)).filter(x => U.clean(x.w) && U.clean(x.h)).map((x, i) => ({ w: readSide(x.w, `Width of leftover ${i + 1}`, j.u), h: readSide(x.h, `Height of leftover ${i + 1}`, j.u), qty: readCount(x.qty === undefined || x.qty === '' ? 1 : x.qty, `Number of leftover ${i + 1}`), keep: !!x.keep }));
    for (const x of left) if (!fits(x.w, x.h, j.w, j.h) && !fits(x.h, x.w, j.w, j.h)) throw new E.AppError(`A leftover of ${U.sizeText(x.w, j.u)} x ${U.sizeText(x.h, j.u)} ${j.u} is larger than the sheet.`);
    if (U.sum(left, x => ar(x.w, x.h, x.qty)) > free + Math.max(0.01, sheet * 0.001)) throw new E.AppError(`The leftovers add up to more glass than the sheet has left (${E.fmt.qty(free)} ${A.unitName}). Check their sizes.`);
    const keep = left.filter(x => x.keep), kept = U.sum(keep, x => ar(x.w, x.h, x.qty)), per = from ? from.per : A.byArea ? 1 : 1 / sheet, waste = Math.max(0, U.round(free - kept, 3));
    const base = { productId: from ? from.productId : p.id, name: live ? p.name : from.name, thickness: live ? p.thickness : from.thickness, u: j.u, areaUnit: A.areaUnit, unitName: A.unitName, per, cost: from ? from.cost : U.money((p.purchasePrice || 0) * per), location: U.clean(d.location) };
    return E.run(CUT_STORES, async t => {
      const id = U.uid(), no = await E.settings.nextNo(t, 'cut'), ref = { refNo: no, refId: id }, dims = `${j.n} x ${U.sizeText(j.w, j.u)} x ${U.sizeText(j.h, j.u)} ${j.u}`;
      let took = j.n;
      if (from) await move(t, Object.assign({ pieceId: from.id, delta: -j.n, type: 'CUT' }, ref));
      else { took = A.byArea ? U.round(sheet * j.n, A.decimals) : j.n; await E.stock.apply(t, Object.assign({ itemId: p.id, delta: -took, type: 'CUT', rate: p.purchasePrice || null, note: dims }, ref)); }
      const made = async (x, kind) => {
        const m = await make(t, Object.assign({ kind, w: x.w, h: x.h, each: ar(x.w, x.h), qty: x.qty, cutId: id, cutNo: no, note: x.note || '' }, base), 'MADE', Object.assign({ note: `From ${from ? from.no : dims}` }, ref));
        return { w: x.w, h: x.h, qty: x.qty, note: x.note || '', pieceId: m.id, no: m.no };
      };
      const outP = [], outL = [];
      for (const x of j.pieces) outP.push(await made(x, 'cut'));
      for (const x of left) outL.push(Object.assign(x.keep ? await made(x, 'leftover') : { w: x.w, h: x.h, qty: x.qty, note: '' }, { keep: x.keep }));
      if (waste > 0) await t.put('pieceMoves', { id: U.uid(), at: U.now(), seq: ++seq, itemId: id, no: '', cls: 'waste', productId: base.productId, name: base.name, thickness: base.thickness || '', type: 'OFFCUT', qty: 0, before: 0, after: 0, area: waste, areaUnit: A.areaUnit, refNo: no, refId: id, note: '', by: who() });
      const rec = { id, no, at: U.now(), date: U.isoDate(), status: 'done', source: from ? { kind: 'piece', id: from.id, no: from.no } : { kind: 'product', id: p.id, no: '' }, productId: base.productId, name: base.name, thickness: base.thickness || '', u: j.u, sheet: { w: j.w, h: j.h }, n: j.n, took, areaUnit: A.areaUnit, unitName: A.unitName, ...(from ? {} : E.units.mark(p)),
        area: { sheet: U.round(sheet * j.n, 3), used: U.round(used, 3), free: U.round(free, 3), kept: U.round(kept, 3), waste }, pieces: outP, left: outL, plan: j.sheets, note: U.clean(d.note), by: who() };
      await t.put('cuts', rec);
      await E.audit.write(t, 'Glass cut', 'Glass cutting', `${no}, ${base.name}, ${from ? `leftover ${from.no}` : U.plural(j.n, 'sheet')}, ${U.plural(U.sum(outP, x => x.qty), 'piece')}, ${U.plural(U.sum(keep, x => x.qty), 'leftover')} kept, waste ${E.fmt.qty(waste)} ${A.unitName}`, { entityId: id });
      return rec;
    });
  }
  /** Takes back a cutting that was entered by mistake: the sheet returns to stock. Not possible once a piece has been sold or cut again. */
  async function cancelCut(id, { reason } = {}) {
    E.auth.need('glass.cut');
    return E.run(CUT_STORES, async t => {
      const c = await t.get('cuts', id); if (!c || c.status !== 'done') throw new E.AppError('This cutting is already cancelled.');
      const ref = { refNo: c.no, refId: id, note: reason };
      for (const x of [...c.pieces, ...c.left.filter(l => l.keep)]) {
        const p = await t.get('pieces', x.pieceId); if (!p || p.qty !== x.qty) throw new E.AppError(`${x.no} has already been sold, cut again or thrown away, so this cutting cannot be cancelled.`);
        await move(t, Object.assign({ pieceId: p.id, delta: -p.qty, type: 'CUT_CANCEL' }, ref));
      }
      for (const m of (await t.all('pieceMoves')).filter(x => x.refId === id && x.cls === 'waste')) await t.put('pieceMoves', Object.assign({}, m, { area: 0, note: 'Cutting cancelled' }));
      if (c.source.kind === 'piece') await move(t, Object.assign({ pieceId: c.source.id, delta: c.n, type: 'CUT_CANCEL' }, ref)); else await E.stock.apply(t, Object.assign({ itemId: c.source.id, delta: U.fine(c.took * E.units.since(await t.get('products', c.source.id), c.uv)), type: 'CUT_CANCEL' }, ref));
      await t.put('cuts', Object.assign({}, c, { status: 'cancelled', cancelledAt: U.now(), cancelledBy: who(), cancelReason: U.clean(reason) }));
      await E.audit.write(t, 'Cutting cancelled', 'Glass cutting', `${c.no}, ${c.name}${U.clean(reason) ? `. ${U.clean(reason)}` : ''}`, { entityId: id });
    });
  }
  /** Records an offcut that is already in the shop. Sheet stock does not change. */
  async function addLeftover(d) {
    E.auth.need('glass.cut');
    const p = E.products.get(d.productId); if (!p || p.deletedAt) throw new E.AppError('Choose the glass.', { productId: 'Choose a product from the list.' });
    if (!FEET[d.u]) throw new E.AppError('Choose the unit of the size.');
    const w = readSide(d.w, 'Width', d.u), h = readSide(d.h, 'Height', d.u), qty = readCount(d.qty === '' || d.qty === undefined ? 1 : d.qty), A = areaUnitOf(p), s = sheetOf(p);
    if (!A.byArea && !s) throw new E.AppError(`${p.name} is counted in ${p.unit || 'pieces'}. Add the sheet size to its Measurement first, such as 8 ft x 4 ft, so that a leftover can be priced.`);
    const per = A.byArea ? 1 : 1 / inUnit(sqft(s.w, s.h, s.u), A.areaUnit);
    return E.run(['pieces', 'pieceMoves'], async t => {
      const m = await make(t, { kind: 'leftover', productId: p.id, name: p.name, thickness: p.thickness, w, h, u: d.u, each: inUnit(sqft(w, h, d.u), A.areaUnit), areaUnit: A.areaUnit, unitName: A.unitName, per, cost: U.money((p.purchasePrice || 0) * per), qty, cutId: '', cutNo: '', location: U.clean(d.location), note: U.clean(d.note) }, 'ADDED', { note: d.note });
      await E.audit.write(t, 'Leftover added', 'Glass leftover', `${m.no}, ${p.name}, ${U.dimsText({ w, h, u: d.u, pcs: qty })}`, { entityId: m.id }); return m;
    });
  }
  /** Where a piece is kept, its note, and whether it counts as a leftover. The size never changes: cutting it makes new pieces. */
  async function editPiece(id, d) {
    E.auth.need('glass.cut');
    await E.run(['pieces'], async t => {
      const p = await t.get('pieces', id); if (!p) throw new E.AppError('This piece no longer exists.');
      const rec = Object.assign({}, p, { location: U.clean(d.location), note: U.clean(d.note), kind: KINDS[d.kind] ? d.kind : p.kind, updatedAt: U.now() });
      await t.put('pieces', rec); await E.audit.write(t, 'Glass piece changed', 'Glass leftover', p.no, { entityId: id, changes: E.audit.diff(p, rec, ['kind', 'location', 'note']) });
    });
  }
  /** A piece that broke or is not worth keeping leaves the list and is counted as waste. */
  async function toWaste(id, { qty, reason } = {}) {
    E.auth.need('glass.cut');
    await E.run(['pieces', 'pieceMoves'], async t => {
      const p = await t.get('pieces', id); if (!p) throw new E.AppError('This piece no longer exists.');
      const n = readCount(qty === undefined || qty === '' ? p.qty : qty, 'Pieces to throw away');
      await move(t, { pieceId: id, delta: -n, type: 'WASTE', note: reason });
      await t.put('pieceMoves', { id: U.uid(), at: U.now(), seq: ++seq, itemId: id, no: p.no, cls: 'waste', productId: p.productId, name: p.name, thickness: p.thickness || '', w: p.w, h: p.h, u: p.u, type: 'WASTE', qty: n, before: 0, after: 0, area: U.round(p.each * n, 3), areaUnit: p.areaUnit, refNo: p.no, refId: id, note: U.clean(reason), by: who() });
      await E.audit.write(t, 'Glass thrown away', 'Glass leftover', `${p.no}, ${p.name}, ${U.dimsText({ w: p.w, h: p.h, u: p.u, pcs: n })}${U.clean(reason) ? `. ${U.clean(reason)}` : ''}`, { entityId: id });
    });
  }
  /** Leftovers of the same glass that are large enough for a piece, smallest first. */
  const suitable = (productId, w, h, u) => pieces().filter(p => p.kind === 'leftover' && p.productId === productId && [[w, h], [h, w]].some(([a, b]) => fits(a * FEET[u], b * FEET[u], p.w * FEET[p.u], p.h * FEET[p.u]))).sort((a, b) => a.each - b.each);

  E.glass = { UNITS, KINDS, MOVES, FEET, areaOf, steps, plan, leftovers, readJob, readSide, readCount, sheetOf, areaUnitOf, areaIn, pieces, piece, moves, move, cut, cancelCut, addLeftover, editPiece, toWaste, suitable, cuts: () => E.data.list('cuts').sort((a, b) => b.at - a.at) };
})(window.ERP);
