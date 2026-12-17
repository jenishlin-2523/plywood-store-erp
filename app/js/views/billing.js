/* Billing. One screen for every kind of line: finished products, raw materials, cut glass and reusable leftovers.
 * Staff see the rack here; the customer's bill is built separately and never includes it. Nothing leaves stock before the bill is saved. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p), S = E.sales;
  const blank = () => ({ lines: [], customerId: '', customerName: '', customerPhone: '', saveCustomer: false, billDiscount: '', taxMode: '', finalTotal: '', finalReason: '', mode: 'Cash', received: '', ref: '', draftId: '', draftNo: '', replaces: '', changeReason: '' });
  let bill = null, last = null, toAdd = [];

  /* The bill in progress survives a reload and moving to another page, until it is saved or discarded. */
  const KEY = () => `erp-bill:${E.data.name()}:${E.auth.user().id}`;
  const keep = () => { try { sessionStorage.setItem(KEY(), JSON.stringify(bill)); } catch { /* storage full: the bill stays in memory */ } };
  const usable = l => { const it = S.itemOf(l); return it && !it.gone; };
  /** Brings the lines to the units their items have today, for a bill begun before a unit was converted. */
  const inUnits = said => { const was = bill.lines; bill.lines = was.map(S.inUnitNow); const n = bill.lines.filter((l, i) => l !== was[i]); if (n.length && said) ui.toast(`The unit of ${[...new Set(n.map(l => S.itemOf(l).name))].join(', ')} was changed, so the quantity and price on this bill were converted.`); if (n.length) keep(); return n.length; };
  const load = () => { let b = null; try { b = JSON.parse(sessionStorage.getItem(KEY())); } catch { /* ignore */ } bill = Object.assign(blank(), b); bill.lines = bill.lines.filter(usable).map(l => Object.assign({ uv: 0 }, l)); inUnits(); if (bill.replaces) { const o = E.data.get('invoices', bill.replaces); if (!o || o.cancelledAt) bill = blank(); } if (bill.draftId && !E.data.get('drafts', bill.draftId)) bill.draftId = bill.draftNo = ''; };

  /* ---------- items ---------- */
  const refOf = { product: 'productId', material: 'materialId', piece: 'pieceId' };
  const PILL = { material: ['Raw material', 'info'], piece: ['Cut glass', 'info'] };
  const pillOf = it => (it.kind === 'product' ? '' : ui.pill(it.kind === 'piece' && it.piece.kind === 'leftover' ? ['Leftover', 'info'] : PILL[it.kind]));
  const decimalsOf = it => (E.data.get('units', it.unitId) || { decimals: 0 }).decimals;
  const areaOf = it => it.kind === 'product' && (E.data.get('units', it.unitId) || {}).area;
  const countOf = l => (l.kind === 'piece' ? l.pcs : l.qty), unitOf = it => (it.kind === 'piece' ? 'pieces' : it.unit);
  const sizeOf = it => (it.kind === 'product' ? E.products.sizeOf(it.product) : it.kind === 'piece' ? [it.thickness, it.piece.size].filter(Boolean).join(', ') : '');
  const inBill = (it, except) => U.qty(U.sum(bill.lines.filter(l => l.kind === it.kind && S.idOf(l) === it.id && l.key !== except), countOf));
  /** Stock given back by the saved bill that this one replaces. */
  const backFrom = it => { const o = bill.replaces && E.data.get('invoices', bill.replaces); return o ? U.fine(U.sum(o.lines.filter(l => S.kindOf(l) === it.kind && S.idOf(l) === it.id), l => S.soldOf(l) * (it.kind === 'piece' ? 1 : E.units.since(S.holder(l), l.uv)))) : 0; };
  const stockOf = it => U.fine(it.stock + backFrom(it));
  const free = (it, except) => (it.kind !== 'piece' && E.settings.get('inventory').allowNegative ? Infinity : U.fine(stockOf(it) - inBill(it, except)));
  const short = (n, left, it) => E.stock.short(n, left, it.unitId);
  const fillPiece = l => { const p = E.glass.piece(l.pieceId); l.size = { w: p.w, h: p.h, u: p.u, pcs: l.pcs }; l.qty = E.glass.areaOf(l.size, p.areaUnit).total; l.dims = U.dimsText(l.size); return l; };

  E.views.upiLink = (amount, note) => { const b = E.settings.get('billing'); return `upi://pay?pa=${encodeURIComponent(b.upiId)}&pn=${encodeURIComponent(b.payee || E.settings.displayName())}&am=${amount.toFixed(2)}&cu=${E.settings.get('general').currencyCode}&tn=${encodeURIComponent(note)}`; };
  E.views.qr = (el, text) => { el.innerHTML = ''; new QRCode(el, { text, width: 168, height: 168, correctLevel: QRCode.CorrectLevel.M }); };

  /** Opens Billing and puts these items on the bill in progress. items: [{ kind, productId | materialId | pieceId, pcs? }] */
  E.views.startBill = items => { toAdd = items; E.router.go('#/billing'); };
  const mayReplace = async what => { load(); return !bill.lines.length || ui.confirm({ title: 'Replace the bill in progress?', message: `Billing already holds an unsaved bill with ${U.plural(bill.lines.length, 'item')}. ${what} removes it. Stock is not affected.`, ok: 'Replace it', danger: true }); };
  async function openDraft(id) {
    const d = E.data.get('drafts', id); if (!d || !await mayReplace('Opening the draft')) return;
    bill = Object.assign(blank(), U.pick(d, Object.keys(blank())), { lines: d.lines.map(l => Object.assign({}, l, { key: l.key || U.uid(), uv: l.uv || 0 })), draftId: d.id, draftNo: d.no });
    const lost = bill.lines.filter(l => !usable(l)); bill.lines = bill.lines.filter(usable); if (lost.length) ui.toast(`No longer available, so left out: ${lost.map(l => l.name).join(', ')}`, 'bad'); if (inUnits(true)) bill.finalTotal = '';
    keep(); E.router.go('#/billing');
  }
  /** Puts a saved bill back on the billing screen, to correct it. Saving makes a new bill and cancels the old one in the same step. */
  E.views.changeBill = async inv => {
    if (!await mayReplace('Changing another bill')) return;
    bill = Object.assign(blank(), { lines: inv.lines.map(l => Object.assign(U.pick(l, ['productId', 'materialId', 'pieceId', 'pcs', 'size', 'qty', 'price', 'discPct', 'dims']), { key: U.uid(), kind: S.kindOf(l), uv: l.uv || 0 })), customerId: inv.customerId, customerName: inv.customerId || inv.customer.name !== 'Walk-in customer' ? inv.customer.name : '', customerPhone: inv.customer.phone, billDiscount: inv.totals.billDisc || '', taxMode: inv.taxOn ? 'gst' : 'none', finalTotal: inv.totals.adjust ? inv.totals.total : '', finalReason: inv.finalReason || '', mode: inv.mode, ref: inv.ref, replaces: inv.id });
    const lost = inv.lines.filter(l => !usable(l)); bill.lines = bill.lines.filter(usable); if (lost.length) ui.toast(`No longer available, so left out: ${lost.map(l => l.name).join(', ')}`, 'bad'); if (inUnits(true)) bill.finalTotal = '';
    keep(); E.router.go('#/billing');
  };
  const tabs = on => { const n = E.data.count('drafts'); return [{ label: 'Bill', href: '#/billing', on: on === 0 }, { label: n ? `Drafts (${n})` : 'Drafts', href: '#/billing/drafts', on: on === 1 }]; };

  E.route('billing', root => {
    load(); last = null;
    const cfg = E.settings.get('billing'), sc = E.settings.get('scanner'), editPrice = can('billing.priceEdit'), gstOn = E.tax.cfg().enabled, old = bill.replaces ? E.data.get('invoices', bill.replaces) : null, kept = old ? U.money(old.paid - old.refunded) : 0;
    const forget = () => { bill = blank(); last = null; keep(); };
    const btn = E.page({ title: old ? `Change ${old.no}` : bill.draftNo ? `Billing, draft ${bill.draftNo}` : 'Billing', sub: 'F2 goes to the scan box. F9 saves the bill.', tabs: tabs(0), refresh: () => { drawCart(); },
      actions: [{ id: 'discard', label: 'Discard', onClick: async () => { if (!bill.lines.length || await ui.confirm({ title: old ? 'Stop changing this bill?' : 'Discard this bill?', message: old ? `${old.no} stays as it was.` : `${U.plural(bill.lines.length, 'item')} will be removed from the bill. Stock is not affected.${bill.draftNo ? ` The saved draft ${bill.draftNo} is kept.` : ''}`, ok: old ? 'Stop changing' : 'Discard bill', danger: true })) { forget(); if (old) E.router.go(`#/sales/${old.id}`); else E.router.refresh(); } } },
        !old && { id: 'draft', label: 'Save draft', onClick: b => ui.run(async () => { blur(); const d = await S.saveDraft(bill.draftId, bill); forget(); E.router.refresh(); ui.toast(`${d.no} saved as a draft. Stock has not changed.`, 'ok'); }, { button: b }) },
        { id: 'print', label: 'Save and print', onClick: b => save(b, true) }, { id: 'save', label: 'Save bill', primary: true, onClick: b => save(b) }] });
    const blur = () => { if (document.activeElement && root.contains(document.activeElement)) document.activeElement.blur(); };      // take in a value still being typed

    /* What can be added: raw materials and cut glass show only where the shop uses them. */
    const KINDS = [['product', 'Products', 'Find a product by name'], E.settings.moduleOn('materials') && ['material', 'Raw materials', 'Find a raw material by name'], ['piece', 'Cut glass', 'Find cut glass or a leftover']].filter(Boolean);
    let kind = 'product', group = '';
    root.append(ui.node(`<div class="pos"><div class="pos-main">${old ? `<div class="note warn" id="changing"><p>You are changing ${esc(old.no)}. Saving makes a new bill in its place, puts the old quantities back into stock and takes out the new ones.</p><i data-slot="why"></i></div>` : ''}
      <section class="panel"><div class="scan-row"><div class="scan">${ui.icon('scan')}<input type="text" id="scan" autocomplete="off" spellcheck="false" aria-label="Scan barcode or type a code" placeholder="Scan barcode or type a code"></div><button type="button" class="btn primary" id="camera">${ui.icon('camera')} Scan Barcode</button></div>
        <div class="find-row"><div class="seg" id="kinds" role="group" aria-label="What to add">${KINDS.map(([k, l]) => `<button type="button" data-k="${k}">${l}</button>`).join('')}</div><div id="findBox"></div><button type="button" class="btn" id="browse" aria-expanded="false">Browse</button></div><div id="last" aria-live="assertive"></div><div id="browseBox" hidden></div></section>
      <section class="panel cart"><header><h2>Items</h2><span class="muted" id="count"></span></header><div class="grid"><div class="grid-scroll"><table><thead><tr><th>Item</th><th>Rack</th><th>Quantity</th><th class="num">Price</th>${cfg.lineDiscount ? '<th class="num">Discount %</th>' : ''}<th class="num">Amount</th><th></th></tr></thead><tbody id="lines"></tbody></table></div></div></section></div>
      <section class="panel"><header><h2>Customer and payment</h2></header><div class="pad pay"><i data-slot="cust"></i>${gstOn ? `<div class="f"><label id="taxLabel">GST on this bill</label><div class="seg" id="taxMode" role="group" aria-labelledby="taxLabel"><button type="button" data-t="gst">With GST</button><button type="button" data-t="none">Without GST</button></div></div>` : ''}<div id="totals"></div><i data-slot="final"></i><div id="settle"></div><div class="seg" id="modes" role="group" aria-label="Payment mode">${S.MODES.map(m => `<button type="button" data-m="${m}">${m}</button>`).join('')}</div><div id="modeBox"></div></div></section></div>`));
    if (old) { const why = ui.form([{ name: 'why', label: 'Reason for the change', type: 'combo', value: bill.changeReason, options: ['Wrong item', 'Wrong quantity', 'Wrong price', 'Customer changed the order'], onChange: v => { bill.changeReason = v; keep(); } }], { cols: 1 }); ui.fill(root, { why }); }

    /* ---------- finding items ---------- */
    const price_ = p => (S.priceOf(p) ? F.money(S.priceOf(p)) : 'No price');
    const LIST = {
      product: () => E.products.list().map(p => ({ id: p.id, name: p.name, size: E.products.sizeOf(p), rack: p.rack, stock: `${F.qty(p.quantity)} ${p.unit}`, price: price_(p), group: p.category, search: E.products.searchText(p) })),
      material: () => E.production.materials().filter(m => m.active).map(m => ({ id: m.id, name: m.name, size: m.measurement, rack: m.location, stock: `${F.qty(m.free)} ${m.unit}`, price: F.money(m.sellingPrice > 0 ? m.sellingPrice : m.rate), code: m.code, group: '', search: `${m.code} ${m.barcode} ${m.location}` })),
      piece: () => E.glass.pieces().map(p => ({ id: p.id, name: p.name, size: [p.thickness, p.size].filter(Boolean).join(', '), rack: p.location, stock: U.plural(p.qty, 'piece'), price: F.money(U.money(E.glass.areaOf({ w: p.w, h: p.h, u: p.u, pcs: 1 }, p.areaUnit).total * p.price)), code: p.no, group: E.glass.KINDS[p.kind][0], search: `${p.no} ${p.note} ${p.location}` })),
    };
    const lineFor = (k, id) => ({ kind: k, [refOf[k]]: id });
    function drawKinds() {
      ui.$$('#kinds button', root).forEach(b => { const on = b.dataset.k === kind; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }); $('#kinds', root).hidden = KINDS.length < 2;
      const find = ui.combo({ label: KINDS.find(k => k[0] === kind)[2], placeholder: kind === 'product' ? 'Find by name' : kind === 'material' ? 'Find a raw material' : 'Find by glass, size or piece no.', strict: true, minWidth: 440, options: () => LIST[kind]().map(x => ({ value: x.id, label: x.name, hint: [x.code, x.size, x.rack && `Rack ${x.rack}`, x.stock, kind !== 'product' && x.price].filter(Boolean).join(', '), search: x.search })), onChange: id => { if (id) { find.set(''); add(lineFor(kind, id)); } } });
      const box = $('#findBox', root); box.innerHTML = ''; box.append(find.el);
    }
    $('#kinds', root).onclick = e => { const b = e.target.closest('button'); if (!b || b.dataset.k === kind) return; kind = b.dataset.k; group = ''; drawKinds(); if (!$('#browseBox', root).hidden) drawBrowse(); };
    const scanBox = $('#scan', root), focusScan = () => { if (scanBox.isConnected && !ui.dialogOpen()) scanBox.focus(); };
    const drawBrowse = () => {
      const all = LIST[kind](), groups = [...new Set(all.map(x => x.group).filter(Boolean))], list = all.filter(x => !group || x.group === group).slice(0, 300);
      $('#browseBox', root).innerHTML = `${groups.length > 1 ? `<div class="chips"><button type="button" data-c="" class="${group ? '' : 'on'}">All</button>${groups.map(c => `<button type="button" data-c="${esc(c)}" class="${group === c ? 'on' : ''}">${esc(c)}</button>`).join('')}</div>` : ''}<div class="browse grid" style="border-radius:0;border-inline:0;border-bottom:0"><table><tbody>${list.map(x => `<tr class="click" data-id="${x.id}"><td dir="auto">${esc(x.name)}${x.size || x.code ? `<small>${esc([x.code, x.size].filter(Boolean).join(', '))}</small>` : ''}</td><td>${x.rack || kind === 'product' ? ui.rack(x.rack) : ''}</td><td class="num">${esc(x.stock)}</td><td class="num">${esc(x.price)}</td></tr>`).join('') || `<tr class="none"><td>${{ product: 'No products yet', material: 'No raw materials yet. Add them under Raw materials.', piece: 'No cut glass or leftovers yet. They come from Glass cutting.' }[kind]}</td></tr>`}</tbody></table></div>`;
    };
    $('#browse', root).onclick = e => { const b = $('#browseBox', root); b.hidden = !b.hidden; e.target.setAttribute('aria-expanded', !b.hidden); e.target.textContent = b.hidden ? 'Browse' : 'Hide list'; if (!b.hidden) drawBrowse(); };
    $('#browseBox', root).onclick = e => { const c = e.target.closest('[data-c]'), r = e.target.closest('[data-id]'); if (c) { group = c.dataset.c; drawBrowse(); } else if (r) add(lineFor(kind, r.dataset.id)); };

    /* ---------- scanning ---------- */
    const waiting = []; let lastCode = '', lastAt = 0, refused = [];
    /* When items are scanned quickly, the next one replaces a refused one on screen. Keep the refused ones in a message so they are not missed. */
    const stillShow = () => { refused = refused.filter(r => performance.now() - r.at < 5000); if (refused.length) ui.toast(`Not added: ${refused.map(r => r.text).join('; ')}`, 'bad'); };
    const refuse = (text, code) => refused.push({ text, code, at: performance.now() });
    const unknown = code => { stillShow(); last = { code }; refuse(`code ${code} is unknown`, code); ui.beep(false); drawLast(); };
    const KIND_OF = { products: 'product', materials: 'material', pieces: 'piece' };
    function lookUp(code) {
      const found = E.barcodes.find(code).map(x => lineFor(KIND_OF[x.kind], x.id));
      if (!found.length) unknown(code); else if (found.length === 1) add(found[0], true); else choose(code, found);
    }
    /* Several products can share a code. Staff pick the right one here, with those in stock first. */
    async function choose(code, found) {
      ui.beep(true); const list = found.map(l => ({ l, it: S.itemOf(l) })).sort((a, b) => (b.it.stock > 0) - (a.it.stock > 0));
      const i = await ui.dialog({ title: `${list.length} products have the code ${code}`, width: 720,
        body: `<p class="muted" style="margin-bottom:10px">Choose the one to add. Use ↑ ↓ and Enter, or click it.</p><div class="pick">${list.map(({ it }, n) => `<button type="button" data-pick="${n}"><span><b dir="auto">${esc(it.name)}</b><small dir="auto">${esc([it.product ? it.product.brand : S.KINDS[it.kind], it.product && it.product.category, sizeOf(it)].filter(Boolean).join(', '))}</small></span><span>${ui.rack(it.rack)}</span><span class="num">${it.stock > 0 ? `${F.qty(it.stock)} ${esc(unitOf(it))}` : 'Out of stock'}</span><span class="num">${it.sell ? F.money(it.sell) : 'No price'}</span></button>`).join('')}</div>`,
        ready: (el, close) => {
          const rows = ui.$$('[data-pick]', el); setTimeout(() => rows[0].focus());
          el.addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) close(b.dataset.pick); });
          el.addEventListener('keydown', e => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(document.activeElement) + d))].focus(); } });
        } });
      if (i !== null) add(list[+i].l);
    }
    const strip = raw => { let code = String(raw).trim(); if (sc.stripPrefix && code.startsWith(sc.stripPrefix)) code = code.slice(sc.stripPrefix.length); if (sc.stripSuffix && code.endsWith(sc.stripSuffix)) code = code.slice(0, -sc.stripSuffix.length); return code; };
    function scan(raw) {
      const code = strip(raw); if (!code) return;
      const now = performance.now(), again = code === lastCode && now - lastAt < +sc.repeatMs; lastCode = code; lastAt = now;
      if (again) return;                                                 // the scanner read the same label twice
      if (ui.dialogOpen()) { waiting.push(code); return; }                // finish the open size box first, then carry on
      lookUp(code);
    }
    const offClosed = E.on('dialog:closed', () => setTimeout(() => { while (waiting.length && !ui.dialogOpen()) { lookUp(waiting.shift()); } focusScan(); }));
    const take = () => { const v = scanBox.value; scanBox.value = ''; scan(v); };
    let timer; scanBox.addEventListener('input', () => { if (sc.suffix !== 'None') return; clearTimeout(timer); if (scanBox.value.length >= sc.minLength) timer = setTimeout(take, +sc.maxGapMs * 4); });
    scanBox.addEventListener('keydown', e => { if (e.key === 'Enter' || (e.key === 'Tab' && sc.suffix === 'Tab' && scanBox.value)) { e.preventDefault(); clearTimeout(timer); take(); } });
    $('#camera', root).onclick = () => { last = null; E.views.scanDialog({ title: 'Scan Barcode', onCode: code => lookUp(strip(code)) }).then(() => drawLast()); drawLast(); };
    /* A scanner types far faster than a person. Codes scanned while another field has the cursor are caught here and that field is put back as it was. */
    let buf = '', at = 0, target = null, before = null;
    const onKey = e => {
      if (!scanBox.isConnected) { document.removeEventListener('keydown', onKey, true); offClosed(); return; }
      if (e.key === 'F2') { e.preventDefault(); focusScan(); scanBox.select(); return; }
      if (e.key === 'F9') { e.preventDefault(); if (!ui.dialogOpen()) save(btn.save); return; }
      if (e.target === scanBox || e.ctrlKey || e.altKey || e.metaKey) return;
      const now = performance.now(), quick = now - at <= +sc.maxGapMs;
      if (e.key === ' ' && quick && buf && e.target.tagName === 'BUTTON') e.preventDefault();      // a space inside a scanned code must not press the button
      if (e.key.length === 1) { if (!quick || !buf) { buf = ''; target = e.target; before = 'value' in target ? target.value : null; } buf += e.key; at = now; return; }
      if ((e.key === 'Enter' || e.key === sc.suffix) && now - at <= +sc.maxGapMs * 2 && buf.length >= Math.max(4, +sc.minLength)) {
        e.preventDefault(); e.stopPropagation(); const code = buf; buf = '';
        if (before !== null && target.isConnected) { if (target.getAttribute('role') === 'combobox') target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); else { target.value = before; target.dispatchEvent(new Event('input', { bubbles: true })); } }
        scan(code); return;
      }
      if (e.key !== 'Shift') buf = '';
    };
    document.addEventListener('keydown', onKey, true);

    /* ---------- a code that is not known yet ---------- */
    async function register(code) {
      const s = E.settings.get('product'), names = k => () => E.masters.active(k).map(x => x.name), add_ = (k, w) => ({ type: 'combo', options: names(k), newLabel: can('masters.edit') ? t => `Add ${w} “${t}”` : undefined }), cost = can('products.costEdit') && can('products.costView');
      const form = ui.form([{ name: 'barcode', label: 'Barcode', value: code, span: 2 }, { name: 'name', label: 'Name', span: 2 }, Object.assign({ name: 'category', label: 'Category' }, add_('categories', 'category')), Object.assign({ name: 'unit', label: 'Unit' }, add_('units', 'unit')), { name: 'thickness', label: 'Thickness', type: 'combo', options: () => E.products.thicknesses(), newLabel: t => `Use ${U.readThickness(t, s.thicknessUnits[0]).text}` }, { name: 'quantity', label: 'Quantity in stock', type: 'num', hint: 'Needed before it can be billed' }, { name: 'sellingPrice', label: 'Selling price', type: 'num' }, { name: 'mrp', label: 'MRP', type: 'num' }, cost && { name: 'purchasePrice', label: 'Purchase price', type: 'num' }, { name: 'rack', label: 'Rack', type: 'combo', required: s.needRack, options: () => E.products.racks(), newLabel: t => `Use rack ${t}` }]);
      const rec = await ui.dialog({ title: 'Register a new product', width: 600, body: form, form, saveLabel: 'Save and add to bill', onSave: () => E.products.create(form.read()), ready: () => setTimeout(() => form.focus('name')) });
      if (rec) { ui.toast(`${E.products.get(rec.id).name} added to the Product Master`, 'ok'); add(lineFor('product', rec.id)); }
    }
    async function link(code) {
      const mats = E.settings.moduleOn('materials') ? E.production.materials().filter(m => m.active) : [];
      const form = ui.form([{ name: 'barcode', label: 'Barcode', value: code }, { name: 'item', label: 'Belongs to', type: 'combo', strict: true, minWidth: 420, placeholder: 'Type a name or code', options: () => [...E.products.list().map(p => ({ value: `products:${p.id}`, label: p.name, hint: [E.products.sizeOf(p), p.code].filter(Boolean).join(', '), search: E.products.searchText(p) })), ...mats.map(m => ({ value: `materials:${m.id}`, label: m.name, hint: ['Raw material', m.measurement, m.code].filter(Boolean).join(', ') }))] }], { cols: 1 });
      const ok = await ui.dialog({ title: 'Link to an existing product', width: 480, body: form, form, saveLabel: 'Link and add to bill', onSave: () => { const d = form.read(), [k, id] = String(d.item).split(/:(.*)/s); return E.barcodes.add({ code: d.barcode, kind: k || 'products', itemId: id }); }, ready: () => setTimeout(() => form.focus('item')) });
      if (ok) { const [k, id] = form.get('item').split(/:(.*)/s); ui.toast(`Barcode ${ok} linked to ${S.itemOf(lineFor(KIND_OF[k], id)).name}`, 'ok'); add(lineFor(KIND_OF[k], id)); }
    }
    const onAct = e => { const b = e.target.closest('[data-unknown]'); if (!b || !last || !last.code) return; refused = refused.filter(r => r.code !== last.code); (b.dataset.unknown === 'new' ? register : link)(last.code); };
    $('#last', root).addEventListener('click', onAct);

    /* ---------- cart ---------- */
    async function add(ref, scanned) {
      stillShow(); const it = S.itemOf(ref); if (!it || it.gone) { ui.toast('This item is no longer available.', 'bad'); return; }
      const left = free(it), have = inBill(it); last = { ref, price: it.sell };
      if (it.kind === 'product' && it.stock <= 0 && left <= 0) E.lowStock.show([{ id: it.id, name: it.name, left: it.stock, unit: it.unit }]);
      if (left <= 0) { last.problem = have ? 'All the stock is already on this bill' : 'Out of stock'; refuse(`${it.name}, ${have ? 'no more in stock' : 'out of stock'}`); ui.beep(false); drawLast(); return; }
      const line = Object.assign({ key: U.uid(), price: it.sell, discPct: 0, dims: '', uv: it.uv }, ref); let key = line.key;
      if (areaOf(it)) {
        drawLast(); if (scanned) ui.beep(true);
        const a = await E.views.areaDialog(it.product, { title: 'Size to bill', confirm: 'Add to bill', price: it.sell, rates: editPrice, max: left === Infinity ? undefined : left }); if (!a) return;
        bill.lines.push(Object.assign(line, { qty: a.qty, price: a.price, dims: a.dims }, a.size ? { size: a.size } : {}));
      } else {
        const ex = bill.lines.find(l => l.kind === it.kind && S.idOf(l) === it.id && !(it.kind === 'product' && l.dims)), n = it.kind === 'piece' ? Math.min(ref.pcs || 1, left) : left < 1 && U.decimalsOf(left) > 3 ? U.round(left, decimalsOf(it)) : Math.min(1, left);
        if (ex) { key = ex.key; if (it.kind === 'piece') { ex.pcs += n; fillPiece(ex); } else ex.qty = U.qty(ex.qty + n); }
        else bill.lines.push(it.kind === 'piece' ? fillPiece(Object.assign(line, { pcs: n })) : Object.assign(line, { qty: n }));
        if (scanned) ui.beep(true);
      }
      changed(); drawLast(); drawCart(key);
      if (it.kind === 'material' && !scanned && !ui.dialogOpen()) { const q = $(`tr[data-key="${key}"] [data-f=qty]`, root); if (q) { q.focus(); q.select(); } }      // raw materials are rarely sold one at a time
      if (it.kind === 'product') { const rest = U.fine(stockOf(it) - inBill(it)); if (rest <= E.stock.levelOf(it.product)) E.lowStock.show([{ id: it.id, name: it.name, left: rest, unit: it.unit }]); }
    }
    /** The items on the bill changed: an amount that was agreed for the old items no longer holds. */
    function changed() { if (bill.finalTotal !== '') { bill.finalTotal = ''; final.set('final', ''); ui.toast('The final amount was cleared because the bill changed. Enter it again if it still holds.'); } keep(); }
    const lastHtml = () => {
      if (!last) return '<div class="last idle">Scan a product to see its rack here. The rack is for staff only and is never printed on the bill.</div>';
      if (last.code) return `<div class="last bad" style="display:block"><h2>No product has the code ${esc(last.code)}</h2><p>Check the label, or find the product by name.</p>${can('products.create') || can('barcodes.manage') ? `<p class="row-btns">${can('products.create') ? '<button type="button" class="btn" data-unknown="new">Register as a new product</button>' : ''}${can('barcodes.manage') ? '<button type="button" class="btn" data-unknown="link">Link to an existing product</button>' : ''}</p>` : '<p>Ask someone who looks after the Product Master to add it.</p>'}</div>`;
      const it = S.itemOf(last.ref); if (!it) return '';
      return `<div class="last ${last.problem ? 'bad' : ''}" data-last="${it.id}"><div class="big-rack"><small>${it.kind === 'product' ? 'Rack' : 'Kept at'}</small><b id="lastRack">${esc(it.rack || '-')}</b></div><div><h2 dir="auto">${esc(it.name)} ${pillOf(it)}</h2><p>${last.problem ? `<b>${last.problem}</b>` : esc([it.product && it.product.brand, sizeOf(it), it.code].filter(Boolean).join(', '))}</p><p>${F.qty(stockOf(it))} ${esc(unitOf(it))} in stock</p></div><div class="price">${F.money(it.sell)}${it.unit ? `<small> / ${esc(it.unit)}</small>` : ''}</div></div>`;
    };
    function drawLast() { const html = lastHtml(); $('#last', root).innerHTML = html; const cam = $('[data-scan-result]'); if (cam) { cam.innerHTML = last ? html.replace('id="lastRack"', '') : ''; cam.onclick = onAct; } }
    const step = it => (decimalsOf(it) ? 0.5 : 1), tooMuch = it => `Only ${F.qty(stockOf(it))} ${unitOf(it)} of ${it.name} in stock.`;
    function drawCart(flash) {
      const el = $('#lines', root), cols = cfg.lineDiscount ? 7 : 6; bill.lines = bill.lines.filter(S.itemOf); if (inUnits(true) && bill.finalTotal !== '') changed();
      el.innerHTML = bill.lines.map(l => { const it = S.itemOf(l), name = esc(it.name), sub = [it.kind === 'product' ? sizeOf(it) : it.thickness, l.dims || it.code, l.kind === 'piece' && it.code].filter(Boolean).join(', ');
        return `<tr data-key="${l.key}" class="${l.key === flash ? 'flash' : ''}"><td class="item"><b dir="auto">${name}</b>${pillOf(it)}<small>${esc(sub)}</small></td><td>${it.rack || it.kind === 'product' ? ui.rack(it.rack) : ''}</td>
          <td><span class="qty">${areaOf(it) ? `<button type="button" class="btn sm" data-size title="Change the size">${F.qty(l.qty)}</button>` : `<button type="button" class="btn icon sm" data-less aria-label="One less">−</button><input type="text" inputmode="decimal" class="num" data-f="qty" aria-label="${l.kind === 'piece' ? 'Pieces' : 'Quantity'} of ${name}" autocomplete="off" value="${countOf(l)}"><button type="button" class="btn icon sm" data-more aria-label="One more">+</button>`} <span class="muted">${l.kind === 'piece' ? 'pcs' : esc(it.unit)}</span></span><small class="left">${[l.kind === 'piece' && `${F.qty(l.qty)} ${esc(it.unit)}`, free(it) !== Infinity && `${F.qty(Math.max(0, free(it)))} left`].filter(Boolean).join(', ')}</small></td>
          <td class="num">${editPrice ? `<input type="text" inputmode="decimal" class="num" data-f="price" aria-label="Price of ${name}" autocomplete="off" value="${l.price}">` : F.amount(l.price)}${it.kind === 'material' && !it.ownPrice ? '<small title="This raw material has no selling price, so its purchase rate is offered.">At cost</small>' : ''}</td>${cfg.lineDiscount ? `<td class="num"><input type="text" inputmode="decimal" class="num" style="width:62px" data-f="discPct" aria-label="Discount on ${name}" autocomplete="off" value="${l.discPct || ''}" placeholder="0"></td>` : ''}<td class="num"><b data-amt></b></td><td class="num"><button type="button" class="btn icon sm" data-rm aria-label="Remove ${name}">${ui.icon('x')}</button></td></tr>`; }).join('') || `<tr class="none"><td colspan="${cols}">${ui.empty('No items yet', 'Scan a barcode, find a product by name, or browse the list.')}</td></tr>`;
      $('#count', root).textContent = bill.lines.length ? U.plural(bill.lines.length, 'item') : ''; drawTotals();
      if (!$('#browseBox', root).hidden) drawBrowse();
    }
    $('#lines', root).addEventListener('click', async e => {
      const tr = e.target.closest('tr[data-key]'), b = e.target.closest('button'); if (!tr || !b) return; const l = bill.lines.find(x => x.key === tr.dataset.key), it = S.itemOf(l), left = free(it, l.key);
      if (b.dataset.rm !== undefined) bill.lines = bill.lines.filter(x => x !== l);
      else if (b.dataset.size !== undefined) { const a = await E.views.areaDialog(it.product, { title: 'Change the size', price: l.price, rates: editPrice, size: l.size, max: left === Infinity ? undefined : left }); if (!a) return; Object.assign(l, { qty: a.qty, dims: a.dims, price: a.price }); if (a.size) l.size = a.size; else delete l.size; }
      else {
        const d = step(it), n = U.qty(countOf(l) + (b.dataset.more !== undefined ? d : -d));
        if (n <= 0) bill.lines = bill.lines.filter(x => x !== l); else if (short(n, left, it)) { ui.toast(tooMuch(it), 'bad'); return; } else if (l.kind === 'piece') { l.pcs = n; fillPiece(l); } else l.qty = n;
      }
      changed(); drawCart(); focusScan();
    });
    $('#lines', root).addEventListener('change', e => {
      const i = e.target, f = i.dataset.f; if (!f) return; const l = bill.lines.find(x => x.key === i.closest('tr').dataset.key), it = S.itemOf(l), n = U.parseNum(i.value), was = JSON.stringify(l);
      try {
        if (f === 'qty') { const q = l.kind === 'piece' ? E.glass.readCount(i.value) : E.stock.readQty(i.value, it.unitId); if (short(q, free(it, l.key), it)) throw new E.AppError(tooMuch(it)); if (l.kind === 'piece') { l.pcs = q; fillPiece(l); } else l.qty = q; }
        else if (f === 'price') { if (n === null || Number.isNaN(n) || n <= 0) throw new E.AppError('Enter a price above zero.'); if (it.mrp > 0 && n > it.mrp) throw new E.AppError(`The price cannot be above the MRP of ${F.money(it.mrp)}.`); l.price = U.money(n); }
        else { if (Number.isNaN(n) || n < 0 || n > 100) throw new E.AppError('Enter a discount between 0 and 100%.'); if (n > +cfg.maxDiscount && !can('billing.discountOverride')) throw new E.AppError(`The discount limit is ${cfg.maxDiscount}%.`); l.discPct = n || 0; }
      } catch (err) { if (!(err instanceof E.AppError)) throw err; ui.toast(err.message, 'bad'); }
      i.value = f === 'discPct' ? l.discPct || '' : f === 'qty' ? countOf(l) : l[f]; if (JSON.stringify(l) !== was) changed(); if (f === 'qty') setTimeout(() => { if (!root.contains(document.activeElement) || !document.activeElement.dataset.f) drawCart(); else drawTotals(); }); else drawTotals();
    });
    $('#lines', root).addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.f) { e.preventDefault(); e.target.blur(); focusScan(); } });

    /* ---------- customer, tax and payment ---------- */
    const stateOf = () => (bill.customerId ? (E.data.get('customers', bill.customerId) || {}).stateCode : '');
    const cust = ui.form([
      { name: 'name', label: 'Customer', type: 'combo', value: bill.customerId || bill.customerName, placeholder: 'Walk-in customer', options: () => (can('customers.view') ? E.parties.active('customers').map(c => ({ value: c.id, label: c.name, hint: c.phone })) : []), onChange: v => { const c = E.data.get('customers', v); bill.customerId = c ? c.id : ''; bill.customerName = c ? c.name : v; if (c) bill.customerPhone = c.phone; syncCust(); keep(); drawTotals(); } },
      { name: 'phone', label: 'Phone', value: bill.customerPhone, onChange: v => { bill.customerPhone = v; keep(); } }, { name: 'save', label: 'Save as a customer', type: 'check', value: bill.saveCustomer, onChange: v => { bill.saveCustomer = v; keep(); } },
      cfg.billDiscount && { name: 'disc', label: 'Discount on the bill', type: 'num', value: bill.billDiscount, placeholder: '0', onChange: v => { bill.billDiscount = v; changed(); drawTotals(); } },
    ], { cols: 1 });
    const syncCust = () => { cust.set('phone', bill.customerPhone); cust.input('phone').disabled = !!bill.customerId; cust.show('save', !bill.customerId && !!bill.customerName && can('customers.edit')); };
    const final = ui.form([{ name: 'final', label: 'Final amount agreed', type: 'num', value: bill.finalTotal, placeholder: 'Same as the total', onChange: v => { bill.finalTotal = v; keep(); drawTotals(); } }, { name: 'why', label: 'Reason for the final amount', type: 'combo', value: bill.finalReason, options: ['Agreed with the customer', 'Rounded for the customer', 'Regular customer', 'Damaged goods'], onChange: v => { bill.finalReason = v; keep(); } }], { cols: 1 });
    ui.fill(root, { cust, final }); syncCust(); final.el.hidden = !can('billing.finalAmount') && bill.finalTotal === '';
    if (gstOn) $('#taxMode', root).onclick = e => { const b = e.target.closest('button'); if (!b || b.disabled || S.taxModeOf(bill) === b.dataset.t) return; bill.taxMode = b.dataset.t; changed(); drawTotals(); };
    let total = 0, owed = 0;
    function drawTotals() {
      const ask = U.parseNum(bill.finalTotal), agreed = ask > 0 ? ask : null, q = S.quote({ lines: bill.lines, billDiscount: U.parseNum(bill.billDiscount) || 0, stateCode: stateOf(), taxMode: bill.taxMode, finalTotal: agreed }), t = q.totals, off = t.lineDisc, gst = S.taxModeOf(bill) === 'gst'; total = t.total; owed = U.money(total - kept);
      if (gstOn) ui.$$('#taxMode button', root).forEach(b => { const on = b.dataset.t === (gst ? 'gst' : 'none'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.disabled = !can('billing.taxMode') && !on; });
      q.lines.forEach(l => { const el = $(`tr[data-key="${l.key}"] [data-amt]`, root); if (el) el.textContent = F.amount(l.gross - l.disc); });
      const tax = q.inclusive ? ' (included)' : '';
      $('#totals', root).innerHTML = `<dl class="totals" style="width:auto"><div><dt>Subtotal</dt><dd>${F.money(t.sub)}</dd></div>${off ? `<div class="muted"><dt>Item discounts given</dt><dd>${F.money(off)}</dd></div>` : ''}${t.billDisc ? `<div><dt>Bill discount</dt><dd>${F.money(-t.billDisc)}</dd></div>` : ''}${t.tax ? (q.interState ? `<div><dt>IGST${tax}</dt><dd>${F.money(t.igst)}</dd></div>` : `<div><dt>CGST${tax}</dt><dd>${F.money(t.cgst)}</dd></div><div><dt>SGST${tax}</dt><dd>${F.money(t.sgst)}</dd></div>`) : ''}${t.round ? `<div class="muted"><dt>Round off</dt><dd>${F.money(t.round)}</dd></div>` : ''}${t.adjust ? `<div><dt>Total worked out</dt><dd id="autoTotal">${F.money(t.auto)}</dd></div><div><dt>${t.adjust < 0 ? 'Further discount' : 'Added'}${t.auto ? ` (${F.pct(Math.abs(t.adjust) / t.auto * 100)})` : ''}</dt><dd id="adjust">${F.money(t.adjust)}</dd></div>` : ''}</dl><div class="due"><span>${t.adjust ? 'Final amount' : 'Total'}</span><b id="total">${F.money(t.total)}</b></div>`;
      final.show('why', !!t.adjust); final.errors(Number.isNaN(ask) || ask < 0 || (ask === 0 && bill.finalTotal !== '') ? { final: 'Enter an amount above zero.' } : null);
      $('#settle', root).innerHTML = old && kept ? `<p class="note">${F.money(kept)} is already paid on ${esc(old.no)}. ${owed > 0 ? `To collect: <b>${F.money(owed)}</b>` : owed < 0 ? `To pay back: <b>${F.money(-owed)}</b>` : 'Nothing more to collect.'}</p>` : '';
      btn.save.textContent = total ? `Save bill ${F.money(total)}` : 'Save bill'; for (const k of ['save', 'print', 'draft']) if (btn[k]) btn[k].disabled = !bill.lines.length; drawMode();
    }
    function drawMode() {
      ui.$$('#modes button', root).forEach(b => { const on = b.dataset.m === bill.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      const due = Math.max(0, owed), box = $('#modeBox', root), change = () => { const r = U.parseNum(bill.received), d = r === null || Number.isNaN(r) ? 0 : U.money(r - due); const el = $('#change', root); if (el) el.innerHTML = d < 0 ? `<span>Still to collect</span><b style="font-size:18px">${F.money(-d)}</b>` : `<span>Change to give</span><b style="font-size:18px">${F.money(d)}</b>`; };
      $('#modes', root).hidden = !!old && !owed && bill.lines.length > 0; box.hidden = $('#modes', root).hidden;
      if (owed < 0) { box.dataset.mode = ''; box.innerHTML = bill.mode === 'Credit' ? '<p class="note">The difference stays with the customer as credit.</p>' : `<p class="note">${F.money(-owed)} is paid back by ${esc(bill.mode === 'UPI' ? 'UPI' : bill.mode.toLowerCase())}.</p>`; return; }
      if (box.dataset.mode === bill.mode && bill.mode === 'Cash') { change(); return; } box.dataset.mode = bill.mode;
      if (bill.mode === 'Cash') { box.innerHTML = `<div class="f"><label for="recv">Cash received</label><input type="text" inputmode="decimal" class="num" id="recv" autocomplete="off" placeholder="Exact amount" value="${esc(bill.received)}"></div><div class="due" id="change" style="border:0"></div>`; $('#recv', box).oninput = e => { bill.received = e.target.value; keep(); change(); }; change(); }
      else if (bill.mode === 'Card') { box.innerHTML = `<div class="f"><label for="ref">Card reference</label><input type="text" id="ref" autocomplete="off" placeholder="Optional" value="${esc(bill.ref)}"></div>`; $('#ref', box).oninput = e => { bill.ref = e.target.value; keep(); }; }
      else if (bill.mode === 'UPI') {
        if (!cfg.upiId) box.innerHTML = `<p class="note">Add the UPI ID in Settings > Billing to show a payment QR here.${can('settings.edit') ? ' <a href="#/settings/billing">Open Billing settings</a>' : ''}</p>`;
        else if (!due) box.innerHTML = '<p class="note">The payment QR appears once the bill has items.</p>';
        else { box.innerHTML = `<div class="qr"><div></div><b>${F.money(due)}</b><span class="muted">${esc(cfg.upiId)}</span></div>`; E.views.qr($('.qr div', box), E.views.upiLink(due, `Bill ${E.settings.peekNo('invoice')}`)); }
      } else box.innerHTML = '<p class="note">The full amount is kept as due from this customer. Choose or save a customer first.</p>';
    }
    $('#modes', root).onclick = e => { const b = e.target.closest('button'); if (b) { bill.mode = b.dataset.m; keep(); drawMode(); } };

    /* ---------- saving ---------- */
    const save = (b, print) => ui.run(async () => {
      blur();
      if (old && !await ui.confirm({ title: `Save the changes to ${old.no}?`, message: `${old.no} (${F.money(old.totals.total)}) is cancelled and a new bill of ${F.money(total)} takes its place. Stock is corrected in the same step.`, ok: 'Save changes' })) return;
      const inv = await S.createInvoice(Object.assign({}, bill, { received: bill.mode === 'Cash' ? bill.received : '' }));
      forget(); if (old) E.router.go(`#/sales/${inv.id}`); else E.router.refresh(); done(inv, print || cfg.printAfterSave);
    }, { button: b, form: final });
    function done(inv, print) {
      const paper = E.docs.invoice(inv); if (print) E.docs.print(paper);
      ui.dialog({ title: `${inv.no} saved`, width: 860, body: `${inv.tendered > inv.paid ? `<div class="due" style="border:0;padding:0"><span>Change to give</span><b>${F.money(inv.tendered - inv.paid)}</b></div>` : ''}<div class="toolbar"><button type="button" class="btn primary" data-a="print">Print</button><button type="button" class="btn" data-a="pdf">Download PDF</button><button type="button" class="btn" data-a="wa">Send on WhatsApp</button></div><div class="panel preview">${E.docs.html(paper)}</div>`,
        ready: el => el.addEventListener('click', e => { const a = e.target.closest('[data-a]'); if (a) E.views.send(a.dataset.a, inv, paper); }) });
    }
    drawKinds(); drawLast(); drawCart(); focusScan();
    const queue = toAdd; toAdd = []; (async () => { for (const x of queue) if (scanBox.isConnected) await add(x); })();
  }, { perm: 'billing.create', nav: 'billing' });

  /* ---------- drafts ---------- */
  E.route('billing/drafts', root => {
    E.page({ title: 'Billing', sub: 'Drafts do not change stock, payments or reports until they are billed', tabs: tabs(1), refresh: () => table.draw(), actions: [{ label: 'New bill', primary: true, href: '#/billing' }] });
    const table = ui.table({ rows: () => S.drafts(), sort: { key: 'at', dir: 'desc' }, onOpen: d => openDraft(d.id), columns: [{ key: 'no', label: 'Draft', width: 110 }, { key: 'at', label: 'Last saved', width: 170, text: d => F.dateTime(d.at) }, { key: 'customerName', label: 'Customer', text: d => d.customerName || 'Walk-in customer' }, { key: 'items', label: 'Items', sortable: false, text: d => d.lines.map(l => l.name).join(', ') }, { key: 'updatedBy', label: 'Saved by', width: 150 }, { key: 'total', label: 'Total', num: true, width: 130, text: d => F.money(d.total) },
      { key: 'x', label: '', width: 190, sortable: false, html: d => `<div class="row-btns"><button type="button" class="btn sm" data-open="${d.id}">Open</button><button type="button" class="btn sm danger" data-del="${d.id}" aria-label="Remove ${esc(d.no)}">Remove</button></div>` }], empty: ui.empty('No drafts', 'Use Save draft in Billing to keep a bill and finish it later, here or on another device.') });
    table.el.addEventListener('click', async e => {
      const o = e.target.closest('[data-open]'), r = e.target.closest('[data-del]'); if (o) openDraft(o.dataset.open); if (!r) return; const d = E.data.get('drafts', r.dataset.del);
      if (await ui.confirm({ title: `Remove ${d.no}?`, message: 'The draft is deleted. Stock is not affected.', ok: 'Remove draft', danger: true })) ui.run(async () => { await S.removeDraft(d.id); ui.toast('Draft removed', 'ok'); E.router.refresh(); });
    });
    root.append(table.el);
  }, { perm: 'billing.create', nav: 'billing' });

  E.views.send = (how, inv, paper) => { if (how === 'print') E.docs.print(paper); if (how === 'pdf') ui.run(() => E.pdf.savePaper(paper)); if (how === 'wa') open(E.docs.whatsapp(inv).url, '_blank', 'noopener'); };
})(window.ERP);
