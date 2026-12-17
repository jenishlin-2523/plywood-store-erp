/* Glass cutting: pieces made to size, reusable leftovers, waste, and the cutting that they came from. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p), G = E.glass;
  const opt = { perm: 'glass.view', nav: 'glass' }, cutOpt = { perm: 'glass.cut', nav: 'glass' };
  const tabs = on => [['Pieces and leftovers', 'glass'], ['Cuttings', 'glass/cuts'], ['History', 'glass/history']].map(([label, h], i) => ({ label, href: `#/${h}`, on: on === i }));
  const CLASS = { cut: G.KINDS.cut, leftover: G.KINDS.leftover, waste: ['Waste', 'bad'] };
  const areaText = (n, u) => `${F.qty(U.round(n, 2))} ${u === 'sqm' ? 'Sq M' : 'Sq Ft'}`, sizeText = p => `${U.sizeText(p.w, p.u)} x ${U.sizeText(p.h, p.u)} ${p.u}`;
  const unitField = extra => Object.assign({ name: 'u', label: 'Measured in', type: 'combo', strict: true, clear: false, value: E.settings.get('glass').measureIn, options: G.UNITS.map(([value, label]) => ({ value, label })) }, extra);
  const convert = (n, from, to) => U.round(n * G.FEET[from] / G.FEET[to], 4);
  const sizeSlot = (form, names) => v => names.forEach(n => form.ctl(n).setUnit(v));

  /* ---------- pieces and leftovers ---------- */
  const filter = { q: '', kind: '', thickness: '', w: '', h: '' };
  E.route('glass', root => {
    const u = E.settings.get('glass').measureIn;
    E.page({ title: 'Glass cutting', tabs: tabs(0), refresh: () => table.draw(), actions: can('glass.cut') ? [{ id: 'leftover', label: 'Add a leftover', onClick: addLeftover }, { id: 'cut', label: 'Cut glass', primary: true, href: '#/glass/new' }] : [] });
    const bar = ui.node(`<div class="toolbar"><i data-slot="q"></i><i data-slot="k"></i><i data-slot="t"></i><span class="fits"><span class="muted">At least</span><i data-slot="w"></i><span class="muted">x</span><i data-slot="h"></i><span class="muted">${esc(u)}</span></span></div>`), set = k => v => { filter[k] = v; table.reset(); };
    const all = () => G.pieces(), thick = () => [...new Set(all().map(p => p.thickness).filter(Boolean))].sort(U.natural);
    ui.fill(bar, { q: ui.search({ placeholder: 'Search glass, piece no., place or note', value: filter.q, onChange: set('q') }), k: ui.combo({ label: 'Kind of piece', strict: true, clear: false, value: filter.kind, options: [{ value: '', label: 'Pieces and leftovers' }, ...Object.entries(G.KINDS).map(([value, x]) => ({ value, label: x[0] }))], onChange: set('kind') }), t: ui.combo({ label: 'Filter by thickness', placeholder: 'Any thickness', value: filter.thickness, options: thick, onChange: set('thickness') }),
      w: ui.size({ label: 'Width of at least', unit: u, value: filter.w, onChange: set('w') }), h: ui.size({ label: 'Height of at least', unit: u, value: filter.h, onChange: set('h') }) });
    const size = v => { const n = U.parseSize(v); return n > 0 ? n * G.FEET[u] : 0; };
    /* A piece can be turned, so it is large enough when it fits either way round. */
    const large = p => { const w = size(filter.w), h = size(filter.h), a = p.w * G.FEET[p.u] + 1e-6, b = p.h * G.FEET[p.u] + 1e-6; return (a >= w && b >= h) || (a >= h && b >= w); };
    const rows = () => { const words = U.key(filter.q).split(' ').filter(Boolean); return all().filter(p => (!filter.kind || p.kind === filter.kind) && (!filter.thickness || U.key(p.thickness) === U.key(filter.thickness)) && large(p) && words.every(w => `${p.name} ${p.no} ${p.size} ${p.thickness} ${p.category} ${p.brand} ${p.location} ${p.note} ${p.cutNo}`.toLowerCase().includes(w))); };
    const table = ui.table({ id: 'pieces', rows, onOpen: p => E.router.go(`#/glass/pieces/${p.id}`), columns: [{ key: 'no', label: 'Piece', width: 82 }, { key: 'name', label: 'Glass', html: p => `<span dir="auto">${esc(p.name)}</span>${p.note ? `<small dir="auto">${esc(p.note)}</small>` : ''}` }, { key: 'thickness', label: 'Thickness', width: 88 }, { key: 'size', label: 'Width x height', width: 150, sort: p => p.each }, { key: 'qty', label: 'In stock', num: true, width: 78 }, { key: 'area', label: 'Area', num: true, width: 100, text: p => areaText(p.each * p.qty, p.areaUnit) }, { key: 'location', label: 'Kept at', width: 80 }, { key: 'cutNo', label: 'From', width: 112, text: p => p.cutNo || 'Added by hand' }, { key: 'at', label: 'Since', width: 98, text: p => F.date(p.at) }, { key: 'kind', label: 'Kind', width: 138, html: p => ui.pill(G.KINDS[p.kind]) }],
      totals: l => ({ qty: F.num(U.sum(l, p => p.qty)), area: areaText(U.sum(l, p => E.units.area(p.each * p.qty, p.areaUnit, l[0].areaUnit)), l[0].areaUnit) }),
      empty: () => (all().length ? ui.empty('No piece matches', 'Change the search or the size.') : ui.empty('No cut pieces or leftovers yet', 'Cut a sheet to make pieces to size. The leftovers that are worth keeping are added here by themselves.', can('glass.cut') ? '<a class="btn primary" href="#/glass/new">Cut glass</a>' : '')) });
    root.append(bar, table.el);
  }, opt);

  async function addLeftover() {
    const form = ui.form([{ name: 'productId', label: 'Glass', type: 'combo', strict: true, required: true, span: 4, minWidth: 420, placeholder: 'Type a name or code', options: () => sheets().map(p => ({ value: p.id, label: p.name, hint: E.products.sizeOf(p), search: E.products.searchText(p) })) }, { name: 'w', label: 'Width', type: 'size', unit: E.settings.get('glass').measureIn }, { name: 'h', label: 'Height', type: 'size', unit: E.settings.get('glass').measureIn }, unitField({ onChange: v => sizeSlot(form, ['w', 'h'])(v) }), { name: 'qty', label: 'Pieces', type: 'num', value: 1 }, { name: 'location', label: 'Kept at', span: 2 }, { name: 'note', label: 'Note', span: 2 }], { cols: 4 });
    const body = ui.node('<div style="display:grid;gap:12px"><p class="muted">For an offcut that is already in the shop. The stock of full sheets does not change.</p></div>'); body.append(form.el);
    const p = await ui.dialog({ title: 'Add a leftover', width: 620, body, form, onSave: () => G.addLeftover(form.read()) }); if (p) { ui.toast(`${p.no} added`, 'ok'); E.router.refresh(); }
  }
  /** Products that can be cut: those with an area unit, a sheet size or a thickness come first. */
  const sheets = () => { const g = p => (G.areaUnitOf(p).byArea || G.sheetOf(p) ? 0 : p.thickness ? 1 : 2); return E.products.list().map((p, i) => [g(p), i, p]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]); };

  /* ---------- one piece ---------- */
  const moveColumns = withItem => [{ key: 'at', label: 'When', width: 160, text: m => F.dateTime(m.at), sort: m => m.at + m.seq / 1e6 }, withItem && { key: 'cls', label: 'Kind', width: 138, sort: m => CLASS[m.cls][0], html: m => ui.pill(CLASS[m.cls]) }, withItem && { key: 'no', label: 'Piece', width: 78 }, withItem && { key: 'name', label: 'Glass and size', html: m => `<span dir="auto">${esc(m.name)}</span>${m.w ? `<small>${esc(sizeText(m))}</small>` : ''}` }, { key: 'type', label: 'What happened', width: 140, text: m => G.MOVES[m.type] }, { key: 'qty', label: 'Pieces', num: true, width: 70, text: m => (m.cls === 'waste' ? (m.qty ? F.num(m.qty) : '') : (m.qty > 0 ? '+' : '−') + F.num(Math.abs(m.qty))) }, { key: 'area', label: 'Area', num: true, width: 100, text: m => (m.area ? areaText(m.area, m.areaUnit) : '') }, !withItem && { key: 'after', label: 'Left', num: true, width: 80 }, { key: 'refNo', label: 'Document', width: 92 }, { key: 'note', label: 'Note' }, { key: 'by', label: 'By', width: 118 }].filter(Boolean);
  const docOf = m => (m.type === 'SALE' || m.type === 'SALE_CANCEL' ? E.data.get('invoices', m.refId) && `#/sales/${m.refId}` : m.type === 'SALE_RETURN' ? `#/sales/returns/${m.refId}` : E.data.get('cuts', m.refId) ? `#/glass/cuts/${m.refId}` : m.cls !== 'waste' && m.itemId ? `#/glass/pieces/${m.itemId}` : E.data.get('pieces', m.refId) ? `#/glass/pieces/${m.refId}` : '');
  E.route('glass/pieces/:id', (root, { id }) => {
    const p = G.piece(id); if (!p) throw new E.AppError('This piece does not exist.'); const has = p.qty > 0, edit = can('glass.cut');
    const change = async () => { const form = ui.form([{ name: 'kind', label: 'Kind', type: 'combo', strict: true, clear: false, value: p.kind, options: Object.entries(G.KINDS).map(([value, x]) => ({ value, label: x[0] })) }, { name: 'location', label: 'Kept at', value: p.location }, { name: 'note', label: 'Note', span: 2, value: p.note }]); if (await ui.dialog({ title: `Edit ${p.no}`, width: 480, body: form, form, onSave: () => G.editPiece(id, form.read()) })) { ui.toast('Piece saved', 'ok'); E.router.refresh(); } };
    const waste = async () => { const form = ui.form([{ name: 'qty', label: 'Pieces to throw away', type: 'num', value: p.qty }, { name: 'reason', label: 'Reason', type: 'combo', options: ['Broken', 'Scratched', 'Too small to use'] }]); if (await ui.dialog({ title: `Throw away ${p.no}`, width: 460, body: form, form, saveLabel: 'Throw away', onSave: () => G.toWaste(id, form.read()) })) { ui.toast('Recorded as waste', 'ok'); E.router.refresh(); } };
    E.page({ title: `${p.no}, ${p.size}`, sub: p.name, back: '#/glass', refresh: () => E.router.refresh(), actions: [edit && has && { id: 'waste', label: 'Throw away', danger: true, onClick: waste }, edit && { id: 'edit', label: 'Edit', onClick: change }, { id: 'label', label: 'Print label', onClick: () => E.views.labels({ name: p.name, detail: [p.thickness, p.size].filter(Boolean).join(', '), codes: [p.no] }) }, has && can('billing.create') && { id: 'bill', label: 'Add to bill', onClick: () => E.views.startBill([{ kind: 'piece', pieceId: id }]) }, edit && has && { id: 'cut', label: 'Cut this piece', primary: true, href: `#/glass/new/${id}` }] });
    const one = G.areaOf({ w: p.w, h: p.h, u: p.u, pcs: 1 }, p.areaUnit).total;
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Kind', ui.pill(G.KINDS[p.kind]), true], ['Glass', can('products.view') && !p.gone ? `<a href="#/products/${p.productId}">${esc(p.name)}</a>` : esc(p.name), true], ['Thickness', p.thickness], ['Width x height', p.size], ['In stock', `${p.qty} of ${U.plural(p.qty0 || p.qty, 'piece')}`], ['Area of one', areaText(p.each, p.areaUnit)], ['Price of one', p.price ? `${F.money(U.money(one * p.price))} (${F.money(p.price)} per ${p.unitName})` : 'No price yet'], can('products.costView') && ['Cost of one', F.money(U.money(p.each * p.cost))], ['Made by', p.cutId && E.data.get('cuts', p.cutId) ? `<a href="#/glass/cuts/${p.cutId}">${esc(p.cutNo)}</a>` : esc(p.cutNo || 'Added by hand'), true], ['Kept at', p.location], ['Note', p.note], ['Since', F.dateTime(p.at)]])}</div></section>`),
      ui.node('<h2>History</h2>'), ui.table({ rows: () => G.moves(id).filter(m => m.cls !== 'waste'), sort: { key: 'at', dir: 'desc' }, columns: moveColumns(false), onOpen: m => { const h = docOf(m); if (h && h !== location.hash) E.router.go(h); } }).el);
  }, opt);

  /* ---------- history ---------- */
  E.route('glass/history', root => {
    const f = { c: '', q: '' }; E.page({ title: 'Glass cutting', tabs: tabs(2), refresh: () => table.draw() });
    const period = ui.period({ value: 'month', onChange: () => table.reset() }), bar = ui.node('<div class="toolbar"><i data-slot="p"></i><i data-slot="c"></i><i data-slot="q"></i></div>');
    ui.fill(bar, { p: period, c: ui.combo({ label: 'Kind', strict: true, clear: false, value: '', options: [{ value: '', label: 'Pieces, leftovers, waste' }, ...Object.entries(CLASS).map(([value, x]) => ({ value, label: x[0] }))], onChange: v => { f.c = v; table.reset(); } }), q: ui.search({ placeholder: 'Search glass, piece or document', onChange: v => { f.q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => G.moves().filter(m => (m.cls !== 'waste' || m.area > 0) && E.views.inPeriod(period, U.isoDate(m.at)) && (!f.c || m.cls === f.c) && (!f.q || `${m.name} ${m.no} ${m.refNo} ${m.thickness} ${m.note}`.toLowerCase().includes(f.q))), sort: { key: 'at', dir: 'desc' }, columns: moveColumns(true), onOpen: m => { const h = docOf(m); if (h) E.router.go(h); }, empty: ui.empty('Nothing in this period', 'Every piece and leftover that is made, sold, cut again or thrown away is listed here, and so is the waste of each cutting.') });
    root.append(bar, table.el);
  }, opt);

  /* ---------- drawing ---------- */
  const key = (w, h) => `${U.round(w, 4)}|${U.round(h, 4)}`;
  /** Draws how the sheets are cut. keep: sizes of the leftovers that are kept, as made by `key`. */
  function drawing({ sheets: list, w, h, u, keep, limit = 4 }) {
    const f = Math.max(w, h) / 30, label = (r, t) => (r.w > f * t.length * 0.62 && r.h > f * 1.4 ? `<text x="${r.x + r.w / 2}" y="${r.y + r.h / 2}" font-size="${f}" text-anchor="middle" dominant-baseline="central">${esc(t)}</text>` : r.h > f * t.length * 0.62 && r.w > f * 1.4 ? `<text transform="translate(${r.x + r.w / 2} ${r.y + r.h / 2}) rotate(90)" font-size="${f}" text-anchor="middle" dominant-baseline="central">${esc(t)}</text>` : '');
    const box = (r, cls, name) => `<g class="${cls}"><title>${esc(name)}</title><rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" vector-effect="non-scaling-stroke"/>${label(r, `${U.sizeText(r.w, u)} x ${U.sizeText(r.h, u)}`)}</g>`;
    return `<div class="plans">${list.slice(0, limit).map((s, i) => `<figure><svg viewBox="0 0 ${w} ${h}" style="aspect-ratio:${w}/${h}" role="img" aria-label="Cutting plan of sheet ${i + 1}">${s.placed.map(p => box(p, 'cut', `Piece ${p.i + 1}${p.turned ? ', turned' : ''}`)).join('')}${s.free.map(r => (keep.has(key(r.w, r.h)) ? box(r, 'keep', 'Leftover to keep') : box(r, 'waste', 'Waste'))).join('')}<rect class="edge" x="0" y="0" width="${w}" height="${h}" vector-effect="non-scaling-stroke"/></svg>${list.length > 1 ? `<figcaption>Sheet ${i + 1} of ${list.length}</figcaption>` : ''}</figure>`).join('')}</div>${list.length > limit ? `<p class="muted">${list.length - limit} more not shown.</p>` : ''}<p class="plan-key"><span class="cut">Piece</span><span class="keep">Leftover to keep</span><span class="waste">Waste</span></p>`;
  }
  const keepKeys = left => new Set(left.filter(l => l.keep).flatMap(l => [key(l.w, l.h), key(l.h, l.w)]));

  /* ---------- cutting ---------- */
  function cutting(root, fromPiece) {
    const cfg = E.settings.get('glass'), start = fromPiece ? G.piece(fromPiece) : null; if (fromPiece && !(start && start.qty > 0)) throw new E.AppError('This piece is no longer in stock.');
    let left = [], touched = false, job = null; const pieces = [{ w: '', h: '', qty: 1, note: '' }], back = fromPiece ? `#/glass/pieces/${fromPiece}` : '#/glass';
    const source = () => { const [kind, id] = String(form.get('source')).split(/:(.*)/s); return id ? { kind, id, piece: kind === 'piece' ? G.piece(id) : null, product: kind === 'product' ? E.products.get(id) : null } : null; };
    const form = ui.form([
      { name: 'source', label: 'Cut from', type: 'combo', strict: true, required: true, span: 4, minWidth: 460, placeholder: 'Choose a sheet or a leftover', value: start ? `piece:${start.id}` : '', hint: 'Sheets come from the Product Master, leftovers from earlier cuttings.', onChange: () => pick(),
        options: () => [...G.pieces().map(p => ({ value: `piece:${p.id}`, label: `${p.name}, ${p.size}`, hint: `${p.kind === 'leftover' ? 'Leftover' : 'Cut piece'} ${p.no}${p.thickness ? `, ${p.thickness}` : ''}, ${p.qty} in stock`, search: p.location })), ...sheets().filter(p => p.quantity > 0 || E.settings.get('inventory').allowNegative).map(p => ({ value: `product:${p.id}`, label: p.name, hint: ['Sheet', E.products.sizeOf(p), p.rack && `Rack ${p.rack}`, `${F.qty(p.quantity)} ${p.unit}`].filter(Boolean).join(', '), search: E.products.searchText(p) }))] },
      { name: 'w', label: 'Sheet width', type: 'size', unit: cfg.measureIn, onChange: () => work() }, { name: 'h', label: 'Sheet height', type: 'size', unit: cfg.measureIn, onChange: () => work() }, unitField({ onChange: v => setUnit(v) }), { name: 'location', label: 'Keep the pieces at', placeholder: 'Optional' },
      { name: 'turn', label: 'Pieces may be turned sideways to save glass', type: 'check', value: cfg.turn, span: 2, onChange: () => work() }, { name: 'note', label: 'Note', span: 2 },
    ], { cols: 4 });
    let unit = cfg.measureIn;
    /* Sizes typed by hand keep their numbers: a wrong unit is the usual reason for changing it. A sheet size from the master is converted. */
    function setUnit(v) {
      const s = source(), k = s && s.product && G.sheetOf(s.product), same = (n, side) => Math.abs((U.parseSize(form.get(n)) || 0) - convert(side, k.u, unit)) < 0.002, own = k && same('w', k.w) && same('h', k.h);
      unit = v; sizeSlot(form, ['w', 'h'])(v); if (own) putSheet(k); drawPieces(); work();
    }
    const putSheet = k => { form.set('w', convert(k.w, k.u, unit)); form.set('h', convert(k.h, k.u, unit)); };
    function pick() {
      const s = source(), fixed = !!(s && s.piece); if (fixed) { unit = s.piece.u; form.set('u', unit); sizeSlot(form, ['w', 'h'])(unit); putSheet(s.piece); if (!form.get('location')) form.set('location', s.piece.location); }
      else if (s) { const k = G.sheetOf(s.product); if (k) putSheet(k); else { form.set('w', ''); form.set('h', ''); } }
      for (const n of ['w', 'h']) form.ctl(n).disable(fixed); form.input('u').disabled = fixed; drawPieces(); work();
    }

    const el = ui.node(`<div class="cols side-r cutting"><div class="stack"><section class="panel"><header><h2>Pieces to cut</h2><span class="muted" id="pieceSum"></span></header><div class="lines"><table class="pieces"><thead><tr><th>Width</th><th>Height</th><th class="num" style="width:84px">Pieces</th><th>Note</th><th class="num" style="width:120px">Area</th><th style="width:44px"></th></tr></thead><tbody></tbody></table></div><div class="pad"><button type="button" class="btn" data-add>Add a size</button></div></section>
      <section class="panel" id="leftPanel" hidden><header><h2>Leftovers</h2><span class="muted">Tick those worth keeping. Correct a size if you measured it.</span></header><div class="lines"><table class="pieces"><thead><tr><th style="width:56px">Keep</th><th>Width</th><th>Height</th><th class="num" style="width:84px">Pieces</th><th class="num" style="width:120px">Area</th><th style="width:44px"></th></tr></thead><tbody></tbody></table></div><div class="pad toolbar"><button type="button" class="btn" data-more>Add a leftover</button><button type="button" class="btn" data-plan hidden>Use the planned leftovers</button></div></section></div>
      <section class="panel"><header><h2>Result</h2></header><div class="pad" id="result"></div></section></div>`);
    const body = $('tbody', el), leftBody = $('#leftPanel tbody', el);
    const areas = () => { const s = source(); if (!s) return null; return s.piece ? { areaUnit: s.piece.areaUnit, per: s.piece.per, sell: s.piece.price, name: s.piece.unitName } : Object.assign(G.areaUnitOf(s.product), { name: G.areaUnitOf(s.product).unitName }); };
    function drawPieces(focus) {
      body.innerHTML = ''; pieces.forEach((p, i) => {
        const tr = ui.node(`<table><tbody><tr data-i="${i}"><td><i data-slot="w"></i></td><td><i data-slot="h"></i></td><td><input type="text" inputmode="numeric" class="num" data-f="qty" aria-label="Number of piece ${i + 1}" autocomplete="off" value="${esc(p.qty)}"></td><td><input type="text" data-f="note" aria-label="Note for piece ${i + 1}" autocomplete="off" value="${esc(p.note)}" placeholder="Optional"></td><td class="num"><span data-area></span></td><td><button type="button" class="btn icon sm" data-rm aria-label="Remove piece ${i + 1}">${ui.icon('x')}</button></td></tr></tbody></table>`).querySelector('tr');
        const put = k => v => { p[k] = v; form.touch(); work(); }; ui.fill(tr, { w: ui.size({ label: `Width of piece ${i + 1}`, unit, value: p.w, onChange: put('w') }), h: ui.size({ label: `Height of piece ${i + 1}`, unit, value: p.h, onChange: put('h') }) }); body.append(tr);
      });
      if (focus !== undefined) { const f = $(`tr[data-i="${focus}"] input`, body); if (f) f.focus(); }
    }
    const addPiece = () => { pieces.push({ w: '', h: '', qty: 1, note: '' }); drawPieces(pieces.length - 1); work(); };
    body.addEventListener('input', e => { const f = e.target.dataset.f; if (f) { pieces[+e.target.closest('tr').dataset.i][f] = e.target.value; form.touch(); work(); } });
    body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.f === 'qty' && +e.target.closest('tr').dataset.i === pieces.length - 1) { e.preventDefault(); addPiece(); } });
    el.addEventListener('click', e => {
      if (e.target.closest('[data-add]')) addPiece(); const rm = e.target.closest('[data-rm]'); if (rm) { pieces.splice(+rm.closest('tr').dataset.i, 1); if (!pieces.length) pieces.push({ w: '', h: '', qty: 1, note: '' }); form.touch(); drawPieces(); work(); }
      if (e.target.closest('[data-more]')) { left.push({ w: '', h: '', qty: 1, keep: true }); touched = true; drawLeft(); result(); } const rl = e.target.closest('[data-rml]'); if (rl) { left.splice(+rl.closest('tr').dataset.i, 1); touched = true; drawLeft(); result(); }
      if (e.target.closest('[data-plan]')) { touched = false; work(); } const use = e.target.closest('[data-use]'); if (use) { form.set('source', `piece:${use.dataset.use}`); pick(); }
    });
    function drawLeft() {
      $('#leftPanel', el).hidden = !job; $('[data-plan]', el).hidden = !touched; leftBody.innerHTML = left.length ? '' : '<tr><td colspan="6" class="muted">Nothing is left over.</td></tr>';
      left.forEach((l, i) => {
        const tr = ui.node(`<table><tbody><tr data-i="${i}"><td><input type="checkbox" data-keep aria-label="Keep leftover ${i + 1}" ${l.keep ? 'checked' : ''}></td><td><i data-slot="w"></i></td><td><i data-slot="h"></i></td><td><input type="text" inputmode="numeric" class="num" data-n aria-label="Number of leftover ${i + 1}" autocomplete="off" value="${esc(l.qty)}"></td><td class="num"><span data-area></span></td><td><button type="button" class="btn icon sm" data-rml aria-label="Remove leftover ${i + 1}">${ui.icon('x')}</button></td></tr></tbody></table>`).querySelector('tr');
        const put = k => v => { l[k] = v; touched = true; $('[data-plan]', el).hidden = false; result(); }; ui.fill(tr, { w: ui.size({ label: `Width of leftover ${i + 1}`, unit, value: l.w, onChange: put('w') }), h: ui.size({ label: `Height of leftover ${i + 1}`, unit, value: l.h, onChange: put('h') }) }); leftBody.append(tr);
      });
    }
    leftBody.addEventListener('input', e => { const l = left[+e.target.closest('tr').dataset.i]; if (e.target.dataset.n !== undefined) { l.qty = e.target.value; touched = true; } if (e.target.dataset.keep !== undefined) { l.keep = e.target.checked; touched = true; } $('[data-plan]', el).hidden = !touched; result(); });

    /** Plans again after anything was typed. Leftovers that were corrected by hand are replaced, because the sheet is now cut another way. */
    let problem = '';
    function work() {
      problem = ''; job = null; const s = source(), d = form.read();
      if (s) { try { job = G.readJob({ u: d.u, w: d.w, h: d.h, turn: d.turn, pieces }); } catch (e) { if (!(e instanceof E.AppError)) throw e; problem = e.message; } }
      left = job ? G.leftovers(job.sheets, job.u) : []; touched = false; drawLeft(); result();
    }
    function result() {
      const s = source(), A = areas(), out = $('#result', el), ar = A && G.areaIn(A, unit), side = v => { const n = U.parseSize(v); return n > 0 ? n : 0; };
      ui.$$('tr[data-i]', body).forEach((tr, i) => { const p = pieces[i], n = U.parseNum(p.qty) || 0; $('[data-area]', tr).textContent = A && side(p.w) && side(p.h) ? areaText(ar(side(p.w), side(p.h), n), A.areaUnit) : ''; });
      ui.$$('tr[data-i]', leftBody).forEach((tr, i) => { const l = left[i]; $('[data-area]', tr).textContent = A && side(l.w) && side(l.h) ? areaText(ar(side(l.w), side(l.h), U.parseNum(l.qty) || 0), A.areaUnit) : ''; });
      if (!s) { out.innerHTML = ui.empty('Choose what to cut', 'Then enter the sizes you need. The plan, the area and the leftovers are worked out as you type.'); btn.save.disabled = true; return; }
      const started = pieces.some(p => U.clean(p.w) || U.clean(p.h)); $('#pieceSum', el).textContent = job ? U.plural(U.sum(job.pieces, p => p.qty), 'piece') : '';
      if (!job) { out.innerHTML = started && problem ? `<p class="note ${/^Enter the/.test(problem) ? '' : 'bad'}" id="problem">${esc(problem)}</p>` : ui.empty('Enter the pieces', 'Width, height and how many of each.'); btn.save.disabled = true; return; }
      const sheet = ar(job.w, job.h), used = U.sum(job.pieces, p => ar(p.w, p.h, p.qty)), free = sheet * job.n - used, kept = U.sum(left.filter(l => l.keep), l => ar(side(l.w), side(l.h), U.parseNum(l.qty) || 0)), P = s.piece || s.product;
      const stock = s.piece ? s.piece.qty : s.product.quantity, need = s.piece ? job.n : A.byArea ? U.round(sheet * job.n, A.decimals) : job.n, uname = s.piece ? 'pieces' : s.product.unit, over = E.stock.short(need, stock, s.piece ? '' : s.product.unitId) && (s.piece || !E.settings.get('inventory').allowNegative), tooMuch = kept > free + Math.max(0.01, sheet * 0.001);
      const perArea = s.piece ? s.piece.price : E.sales.priceOf(s.product) * (A.byArea ? 1 : 1 / sheet), big = [...job.pieces].sort((a, b) => b.w * b.h - a.w * a.h)[0], other = s.product && job.pieces.length ? G.suitable(s.product.id, big.w, big.h, unit)[0] : null;
      out.innerHTML = `${other ? `<p class="note">Leftover <b>${esc(other.no)}</b> (${esc(other.size)}) is large enough for the ${U.sizeText(big.w, unit)} x ${U.sizeText(big.h, unit)} ${unit} piece. <button type="button" class="btn sm" data-use="${other.id}">Cut that instead</button></p>` : ''}
        <dl class="totals wide"><div><dt>${s.piece ? 'Pieces used' : 'Sheets needed'}</dt><dd id="sheets">${job.n}</dd></div><div><dt>Sheet area${job.n > 1 ? `, ${job.n} sheets` : ''}</dt><dd>${areaText(sheet * job.n, A.areaUnit)}</dd></div><div><dt>Pieces to cut</dt><dd id="usedArea">${areaText(used, A.areaUnit)}</dd></div><div><dt>Remaining after cutting</dt><dd id="freeArea">${areaText(free, A.areaUnit)}</dd></div><div><dt>Kept as leftovers</dt><dd id="keptArea">${areaText(kept, A.areaUnit)}</dd></div><div><dt>Waste</dt><dd id="wasteArea">${areaText(Math.max(0, free - kept), A.areaUnit)} (${F.pct(Math.max(0, free - kept) / (sheet * job.n) * 100)})</dd></div>${perArea > 0 ? `<div><dt>Pieces at the selling price</dt><dd>${F.money(U.sum(job.pieces, p => U.money(G.areaOf({ w: p.w, h: p.h, u: unit, pcs: p.qty }, A.areaUnit).total * perArea)))}</dd></div>` : ''}<div class="strong"><dt>Taken out of stock</dt><dd id="takes">${F.qty(need)} ${esc(uname)}</dd></div></dl>
        ${over ? `<p class="note bad" id="problem">Only ${F.qty(stock)} ${esc(uname)} of ${esc(P.name)} in stock.</p>` : ''}${tooMuch ? '<p class="note bad" id="problem">The leftovers add up to more glass than remains. Check their sizes.</p>' : ''}${drawing({ sheets: job.sheets, w: job.w, h: job.h, u: unit, keep: touched ? keepKeys(left.map(l => ({ w: side(l.w), h: side(l.h), keep: l.keep }))) : keepKeys(left) })}`;
      btn.save.disabled = over || tooMuch;
    }
    const btn = E.page({ title: start ? `Cut ${start.no}` : 'Cut glass', sub: 'The sheet leaves stock when you save. The pieces and the leftovers you keep are added by themselves.', back, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, { id: 'save', label: 'Save cutting', primary: true, disabled: true, onClick: b => ui.run(async () => {
      const s = source(), d = form.read(); if (!s) throw new E.AppError('Choose what to cut.', { source: 'Choose a sheet or a leftover from the list.' });
      const c = await G.cut({ source: { kind: s.kind, id: s.id }, u: d.u, w: d.w, h: d.h, turn: d.turn, location: d.location, note: d.note, pieces: pieces.map(p => Object.assign({}, p)), left: touched ? left.map(l => Object.assign({}, l)) : undefined });
      form.clean(); ui.toast(`${c.no} saved. Stock has been updated.`, 'ok'); E.router.go(`#/glass/cuts/${c.id}`);
    }, { form, button: b }) }] });
    const p = ui.node('<section class="panel"><div class="pad"></div></section>'); p.firstElementChild.append(form.el); root.append(p, el);
    drawPieces(); if (start) { pick(); form.clean(); setTimeout(() => { const i = $('tr input', body); if (i) i.focus(); }); } else { work(); form.focus('source'); }
  }
  E.route('glass/new', root => cutting(root, ''), cutOpt);
  E.route('glass/new/:piece', (root, { piece }) => cutting(root, piece), cutOpt);

  /* ---------- saved cuttings ---------- */
  E.route('glass/cuts', root => {
    let q = ''; E.page({ title: 'Glass cutting', tabs: tabs(1), refresh: () => table.draw(), actions: can('glass.cut') ? [{ id: 'cut', label: 'Cut glass', primary: true, href: '#/glass/new' }] : [] });
    const period = ui.period({ value: 'month', onChange: () => table.reset() }), bar = ui.node('<div class="toolbar"><i data-slot="p"></i><i data-slot="q"></i><i data-slot="a"></i></div>'), old = E.views.archived('cuts', () => table.reset()); ui.fill(bar, { p: period, a: old, q: ui.search({ placeholder: 'Search cutting no. or glass', onChange: v => { q = U.key(v); table.reset(); } }) });
    const n = l => U.sum(l, x => x.qty), table = ui.table({ rows: () => G.cuts().filter(c => old.shows(c) && E.archive.seen('cuts').includes(c) && E.views.inPeriod(period, c.date) && (!q || `${c.no} ${c.name} ${c.thickness} ${c.source.no}`.toLowerCase().includes(q))), sort: { key: 'at', dir: 'desc' }, rowClass: c => (c.status === 'cancelled' ? 'off' : ''), onOpen: c => E.router.go(`#/glass/cuts/${c.id}`), columns: [{ key: 'no', label: 'Cutting', width: 110 }, { key: 'at', label: 'Date', width: 160, text: c => F.dateTime(c.at) }, { key: 'name', label: 'Glass', text: c => [c.name, c.thickness].filter(Boolean).join(', ') }, { key: 'from', label: 'Cut from', width: 210, text: c => `${c.source.no ? `Leftover ${c.source.no}` : U.plural(c.n, 'sheet')}, ${sizeText({ w: c.sheet.w, h: c.sheet.h, u: c.u })}` }, { key: 'p', label: 'Pieces', num: true, width: 80, sort: c => n(c.pieces), text: c => n(c.pieces) }, { key: 'l', label: 'Leftovers kept', num: true, width: 118, sort: c => n(c.left.filter(x => x.keep)), text: c => n(c.left.filter(x => x.keep)) }, { key: 'w', label: 'Waste', num: true, width: 110, sort: c => c.area.waste, text: c => areaText(c.area.waste, c.areaUnit) }, { key: 'by', label: 'By', width: 130 }, { key: 'status', label: 'Status', width: 110, html: c => ui.pill(c.status === 'done' ? ['Done', 'ok'] : ['Cancelled', '']) }], empty: () => (E.data.count('cuts') ? ui.empty('No cutting matches', 'Change the dates or the search.') : ui.empty('No glass has been cut yet', 'Each cutting keeps the sheet, the pieces and the leftovers together.')) });
    root.append(bar, table.el);
  }, opt);

  const pieceRows = (c, list) => list.map((x, i) => Object.assign({ id: i, now: x.pieceId ? E.data.get('pieces', x.pieceId) : null }, x));
  E.route('glass/cuts/:id', (root, { id }) => {
    const c = E.data.get('cuts', id); if (!c) throw new E.AppError('This cutting does not exist.'); const live = c.status === 'done', keep = c.left.filter(l => l.keep), gone = c.left.filter(l => !l.keep), toBill = c.pieces.filter(x => (E.data.get('pieces', x.pieceId) || { qty: 0 }).qty > 0);
    const cancel = async () => { const form = ui.form([{ name: 'reason', label: 'Reason', type: 'combo', options: ['Entered by mistake', 'Wrong sheet', 'Wrong sizes'] }], { cols: 1 }), body = ui.node('<div style="display:grid;gap:12px"><p class="note">The sheet goes back into stock, and the pieces and leftovers of this cutting are taken away. This works only while none of them was used.</p></div>'); body.append(form.el); if (await ui.dialog({ title: `Cancel ${c.no}`, width: 460, body, form, saveLabel: 'Cancel cutting', discardLabel: 'Keep it', onSave: () => G.cancelCut(id, form.read()) })) { ui.toast(`${c.no} cancelled. Stock is corrected.`, 'ok'); E.router.refresh(); } };
    E.page({ title: c.no, sub: `${c.name}, ${F.dateTime(c.at)}`, back: '#/glass/cuts', refresh: () => E.router.refresh(), actions: [live && can('glass.cut') && { id: 'cancel', label: 'Cancel cutting', danger: true, onClick: cancel }, { id: 'print', label: 'Print cutting sheet', onClick: () => E.print(sheetHtml(c)) }, live && toBill.length > 0 && can('billing.create') && { id: 'bill', label: 'Bill these pieces', primary: true, onClick: () => E.views.startBill(toBill.map(x => ({ kind: 'piece', pieceId: x.pieceId, pcs: E.data.get('pieces', x.pieceId).qty }))) }] });
    root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Status', ui.pill(live ? ['Done', 'ok'] : ['Cancelled', '']), true], ['Glass', can('products.view') && E.data.get('products', c.productId) && !E.data.get('products', c.productId).deletedAt ? `<a href="#/products/${c.productId}">${esc(c.name)}</a>` : esc(c.name), true], ['Thickness', c.thickness], ['Cut from', c.source.kind === 'piece' ? `<a href="#/glass/pieces/${c.source.id}">${esc(c.source.no)}</a>` : esc(U.plural(c.n, 'full sheet')), true], ['Sheet size', sizeText({ w: c.sheet.w, h: c.sheet.h, u: c.u })], ['Taken out of stock', c.source.kind === 'piece' ? U.plural(c.n, 'leftover') : `${F.qty(c.took)} ${(E.products.get(c.productId) || { unit: '' }).unit}`], ['Sheet area', areaText(c.area.sheet, c.areaUnit)], ['Pieces', areaText(c.area.used, c.areaUnit)], ['Kept as leftovers', areaText(c.area.kept, c.areaUnit)], ['Waste', areaText(c.area.waste, c.areaUnit)], ['Cut by', c.by], ['Note', c.note]])}</div></section>`));
    if (!live) root.append(ui.node(`<p class="note bad">Cancelled on ${F.dateTime(c.cancelledAt)} by ${esc(c.cancelledBy)}.${c.cancelReason ? ` Reason: ${esc(c.cancelReason)}.` : ''}</p>`)); const set = E.views.archivedNote('cuts', c); if (set) root.append(set);
    const tbl = (list, kept) => ui.table({ grow: false, pager: false, rows: () => pieceRows(c, list), onOpen: x => x.pieceId && E.router.go(`#/glass/pieces/${x.pieceId}`), columns: [kept !== false && { key: 'no', label: 'Piece', width: 110 }, { key: 'size', label: 'Width x height', text: x => sizeText({ w: x.w, h: x.h, u: c.u }), sort: x => x.w * x.h }, { key: 'qty', label: 'Cut', num: true, width: 90 }, kept !== false && { key: 'now', label: 'Still in stock', num: true, width: 120, sort: x => (x.now ? x.now.qty : 0), text: x => (x.now ? x.now.qty : 0) }, { key: 'area', label: 'Area', num: true, width: 130, sort: x => x.w * x.h * x.qty, text: x => areaText(G.areaIn({ areaUnit: c.areaUnit }, c.u)(x.w, x.h, x.qty), c.areaUnit) }, { key: 'note', label: 'Note' }].filter(Boolean) }).el;
    const box = ui.node('<div class="cols side-r cutting"><div class="stack"></div><section class="panel"><header><h2>Cutting plan</h2></header><div class="pad"></div></section></div>'), l = box.firstElementChild;
    l.append(ui.node('<h2>Pieces</h2>'), tbl(c.pieces)); if (keep.length) l.append(ui.node('<h2>Reusable leftovers</h2>'), tbl(keep)); if (gone.length) l.append(ui.node('<h2>Not kept</h2>'), tbl(gone, false));
    $('.pad', box).innerHTML = drawing({ sheets: c.plan, w: c.sheet.w, h: c.sheet.h, u: c.u, keep: keepKeys(c.left), limit: 8 }); root.append(box);
  }, opt);

  /** For the person at the cutting table: sizes and drawing only, no prices. */
  function sheetHtml(c) {
    const row = x => `<tr><td>${esc(x.no || '')}</td><td>${esc(sizeText({ w: x.w, h: x.h, u: c.u }))}</td><td class="num">${x.qty}</td><td>${esc(x.note || '')}</td></tr>`, table = (title, l) => (l.length ? `<h3>${title}</h3><table><thead><tr><th>Piece</th><th>Width x height</th><th class="num">Number</th><th>Note</th></tr></thead><tbody>${l.map(row).join('')}</tbody></table>` : '');
    return `<article class="paper cut-sheet"><header><div class="co"><div><h1 dir="auto">${esc(E.settings.displayName())}</h1><p>${esc([c.name, c.thickness].filter(Boolean).join(', '))}</p><p>${esc(c.source.no ? `Leftover ${c.source.no}` : U.plural(c.n, 'sheet'))}, ${esc(sizeText({ w: c.sheet.w, h: c.sheet.h, u: c.u }))}</p></div></div><h2>Cutting sheet ${esc(c.no)}</h2></header><p>${F.dateTime(c.at)}${c.note ? `. ${esc(c.note)}` : ''}</p>${table('Pieces', c.pieces)}${table('Leftovers to keep', c.left.filter(l => l.keep))}${drawing({ sheets: c.plan, w: c.sheet.w, h: c.sheet.h, u: c.u, keep: keepKeys(c.left), limit: 12 })}</article>`;
  }
})(window.ERP);
