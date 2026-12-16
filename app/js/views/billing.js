/* Billing. Staff see the rack here; the customer's bill is built separately and never includes it. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p);
  const blank = () => ({ lines: [], customerId: '', customerName: '', customerPhone: '', saveCustomer: false, billDiscount: '', mode: 'Cash', received: '', ref: '' });
  let bill = null, last = null;

  /* The bill in progress survives a reload and moving to another page, until it is saved or discarded. */
  const KEY = () => `erp-bill:${E.data.name()}:${E.auth.user().id}`;
  const keep = () => { try { sessionStorage.setItem(KEY(), JSON.stringify(bill)); } catch { /* storage full: the bill stays in memory */ } };
  const load = () => { let b = null; try { b = JSON.parse(sessionStorage.getItem(KEY())); } catch { /* ignore */ } bill = Object.assign(blank(), b); bill.lines = bill.lines.filter(l => { const p = E.products.get(l.productId); return p && !p.deletedAt; }); };

  const unitOf = p => E.data.get('units', p.unitId) || { decimals: 0, area: '' };
  const inBill = (id, except) => U.qty(U.sum(bill.lines.filter(l => l.productId === id && l.key !== except), l => l.qty));
  const free = (p, except) => (E.settings.get('inventory').allowNegative ? Infinity : U.qty(p.quantity - inBill(p.id, except)));
  E.views.upiLink = (amount, note) => { const b = E.settings.get('billing'); return `upi://pay?pa=${encodeURIComponent(b.upiId)}&pn=${encodeURIComponent(b.payee || E.settings.displayName())}&am=${amount.toFixed(2)}&cu=${E.settings.get('general').currencyCode}&tn=${encodeURIComponent(note)}`; };
  E.views.qr = (el, text) => { el.innerHTML = ''; new QRCode(el, { text, width: 168, height: 168, correctLevel: QRCode.CorrectLevel.M }); };

  E.route('billing', root => {
    load();
    const cfg = E.settings.get('billing'), sc = E.settings.get('scanner'), editPrice = can('billing.priceEdit'); last = null;
    const btn = E.page({ title: 'Billing', sub: 'F2 goes to the scan box. F9 saves the bill.', refresh: () => { drawCart(); },
      actions: [{ id: 'discard', label: 'Discard', onClick: async () => { if (!bill.lines.length || await ui.confirm({ title: 'Discard this bill?', message: `${U.plural(bill.lines.length, 'item')} will be removed from the bill. Stock is not affected.`, ok: 'Discard bill', danger: true })) { bill = blank(); last = null; keep(); E.router.refresh(); } } }, { id: 'print', label: 'Save and print', onClick: b => save(b, true) }, { id: 'save', label: 'Save bill', primary: true, onClick: b => save(b) }] });

    root.append(ui.node(`<div class="pos"><div class="pos-main">
      <section class="panel"><div class="scan-row"><div class="scan">${ui.icon('scan')}<input type="text" id="scan" autocomplete="off" spellcheck="false" aria-label="Scan barcode or type a code" placeholder="Scan barcode or type a code"></div><i data-slot="find"></i><button type="button" class="btn" id="browse" aria-expanded="false">Browse</button></div><div id="last" aria-live="assertive"></div><div id="browseBox" hidden></div></section>
      <section class="panel cart"><header><h2>Items</h2><span class="muted" id="count"></span></header><div class="grid"><div class="grid-scroll"><table><thead><tr><th>Product</th><th>Rack</th><th>Quantity</th><th class="num">Price</th>${cfg.lineDiscount ? '<th class="num">Discount %</th>' : ''}<th class="num">Amount</th><th></th></tr></thead><tbody id="lines"></tbody></table></div></div></section></div>
      <section class="panel"><header><h2>Customer and payment</h2></header><div class="pad pay"><i data-slot="cust"></i><div id="totals"></div><div class="seg" id="modes" role="group" aria-label="Payment mode">${E.sales.MODES.map(m => `<button type="button" data-m="${m}">${m}</button>`).join('')}</div><div id="modeBox"></div></div></section></div>`));

    /* ---------- finding products ---------- */
    const find = ui.combo({ label: 'Find a product by name', placeholder: 'Find by name', strict: true, minWidth: 440, options: () => E.products.list().map(p => ({ value: p.id, label: p.name, hint: [p.measurement, p.rack && `Rack ${p.rack}`, `${F.qty(p.quantity)} ${p.unit}`].filter(Boolean).join(', '), search: `${p.code} ${p.brand} ${p.category}` })), onChange: id => { if (id) { find.set(''); add(E.products.get(id)); } } });
    ui.fill(root, { find });
    const scanBox = $('#scan', root), focusScan = () => { if (scanBox.isConnected && !ui.dialogOpen()) scanBox.focus(); };
    let cat = '';
    const drawBrowse = () => {
      const cats = [...new Set(E.products.list().map(p => p.category).filter(Boolean))], list = E.products.list().filter(p => !cat || p.category === cat).slice(0, 300);
      $('#browseBox', root).innerHTML = `<div class="chips"><button type="button" data-c="" class="${cat ? '' : 'on'}">All</button>${cats.map(c => `<button type="button" data-c="${esc(c)}" class="${cat === c ? 'on' : ''}">${esc(c)}</button>`).join('')}</div><div class="browse grid" style="border-radius:0;border-inline:0;border-bottom:0"><table><tbody>${list.map(p => `<tr class="click" data-id="${p.id}"><td dir="auto">${esc(p.name)}${p.measurement ? `<small>${esc(p.measurement)}</small>` : ''}</td><td>${ui.rack(p.rack)}</td><td class="num">${F.qty(p.quantity)} ${esc(p.unit)}</td><td class="num">${F.money(E.sales.priceOf(p))}</td></tr>`).join('') || '<tr class="none"><td>No products yet</td></tr>'}</tbody></table></div>`;
    };
    $('#browse', root).onclick = e => { const b = $('#browseBox', root); b.hidden = !b.hidden; e.target.setAttribute('aria-expanded', !b.hidden); e.target.textContent = b.hidden ? 'Browse' : 'Hide list'; if (!b.hidden) drawBrowse(); };
    $('#browseBox', root).onclick = e => { const c = e.target.closest('[data-c]'), r = e.target.closest('[data-id]'); if (c) { cat = c.dataset.c; drawBrowse(); } else if (r) add(E.products.get(r.dataset.id)); };

    /* ---------- scanning ---------- */
    const waiting = []; let lastCode = '', lastAt = 0, refused = [];
    /* When items are scanned quickly, the next one replaces a refused one on screen. Keep the refused ones in a message so they are not missed. */
    const stillShow = () => { refused = refused.filter(r => performance.now() - r.at < 5000); if (refused.length) ui.toast(`Not added: ${refused.map(r => r.text).join('; ')}`, 'bad'); };
    const refuse = text => refused.push({ text, at: performance.now() });
    const unknown = code => { stillShow(); last = { code }; refuse(`code ${code} is unknown`); ui.beep(false); drawLast(); };
    function lookUp(code) {
      const found = E.products.allByCode(code);
      if (!found.length) unknown(code); else if (found.length === 1) add(found[0], true); else choose(code, found);
    }
    /* Several products can share a code. Staff pick the right one here, with those in stock first. */
    async function choose(code, found) {
      ui.beep(true); const list = [...found].sort((a, b) => (b.quantity > 0) - (a.quantity > 0));
      const id = await ui.dialog({ title: `${list.length} products have the code ${code}`, width: 720,
        body: `<p class="muted" style="margin-bottom:10px">Choose the one to add. Use ↑ ↓ and Enter, or click it.</p><div class="pick">${list.map(p => `<button type="button" data-pick="${p.id}"><span><b dir="auto">${esc(p.name)}</b><small dir="auto">${esc([p.brand, p.category, p.measurement].filter(Boolean).join(', '))}</small></span><span>${ui.rack(p.rack)}</span><span class="num">${p.quantity > 0 ? `${F.qty(p.quantity)} ${esc(p.unit)}` : 'Out of stock'}</span><span class="num">${E.sales.priceOf(p) ? F.money(E.sales.priceOf(p)) : 'No MRP'}</span></button>`).join('')}</div>`,
        ready: (el, close) => {
          const rows = ui.$$('[data-pick]', el); setTimeout(() => rows[0].focus());
          el.addEventListener('click', e => { const b = e.target.closest('[data-pick]'); if (b) close(b.dataset.pick); });
          el.addEventListener('keydown', e => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (d) { e.preventDefault(); rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(document.activeElement) + d))].focus(); } });
        } });
      if (id) add(E.products.get(id));
    }
    function scan(raw) {
      let code = String(raw).trim(); if (!code) return;
      if (sc.stripPrefix && code.startsWith(sc.stripPrefix)) code = code.slice(sc.stripPrefix.length);
      if (sc.stripSuffix && code.endsWith(sc.stripSuffix)) code = code.slice(0, -sc.stripSuffix.length);
      const now = performance.now(), again = code === lastCode && now - lastAt < +sc.repeatMs; lastCode = code; lastAt = now;
      if (again) return;                                                 // the scanner read the same label twice
      if (ui.dialogOpen()) { waiting.push(code); return; }                // finish the open size box first, then carry on
      lookUp(code);
    }
    const offClosed = E.on('dialog:closed', () => setTimeout(() => { while (waiting.length && !ui.dialogOpen()) { lookUp(waiting.shift()); } focusScan(); }));
    const take = () => { const v = scanBox.value; scanBox.value = ''; scan(v); };
    let timer; scanBox.addEventListener('input', () => { if (sc.suffix !== 'None') return; clearTimeout(timer); if (scanBox.value.length >= sc.minLength) timer = setTimeout(take, +sc.maxGapMs * 4); });
    scanBox.addEventListener('keydown', e => { if (e.key === 'Enter' || (e.key === 'Tab' && sc.suffix === 'Tab' && scanBox.value)) { e.preventDefault(); clearTimeout(timer); take(); } });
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

    /* ---------- cart ---------- */
    async function add(p, scanned) {
      stillShow(); const u = unitOf(p), left = free(p), price = E.sales.priceOf(p); last = { p, price };
      if (p.quantity <= 0) E.lowStock.show([{ id: p.id, name: p.name, left: p.quantity, unit: p.unit }]);
      if (left <= 0) { last.problem = inBill(p.id) ? 'All the stock is already on this bill' : 'Out of stock'; refuse(`${p.name}, ${inBill(p.id) ? 'no more in stock' : 'out of stock'}`); ui.beep(false); drawLast(); return; }
      if (u.area) {
        drawLast(); if (scanned) ui.beep(true);
        const a = await E.views.areaDialog(p, { title: 'Size to bill', confirm: 'Add to bill', price, max: left === Infinity ? undefined : left }); if (!a) return;
        bill.lines.push({ key: U.uid(), productId: p.id, qty: a.qty, price, discPct: 0, dims: a.dims });
      } else {
        const ex = bill.lines.find(l => l.productId === p.id && !l.dims), n = Math.min(1, left);
        if (ex) ex.qty = U.qty(ex.qty + n); else bill.lines.push({ key: U.uid(), productId: p.id, qty: n, price, discPct: 0, dims: '' });
        if (scanned) ui.beep(true);
      }
      keep(); drawLast(); drawCart(p.id); const rest = U.qty(p.quantity - inBill(p.id)); if (rest <= E.stock.levelOf(p)) E.lowStock.show([{ id: p.id, name: p.name, left: rest, unit: p.unit }]);
    }
    function drawLast() {
      const el = $('#last', root);
      if (!last) { el.innerHTML = `<div class="last idle">Scan a product to see its rack here. The rack is for staff only and is never printed on the bill.</div>`; return; }
      if (last.code) { el.innerHTML = `<div class="last bad" style="display:block"><h2>No product has the code ${esc(last.code)}</h2><p>Check the label, or find the product by name.${can('products.create') ? ` <a href="#/products/new/${encodeURIComponent(last.code)}">Add a product with this code</a>` : ''}</p></div>`; return; }
      const p = E.products.get(last.p.id);
      el.innerHTML = `<div class="last ${last.problem ? 'bad' : ''}" data-last="${p.id}"><div class="big-rack"><small>Rack</small><b id="lastRack">${esc(p.rack || '-')}</b></div><div><h2 dir="auto">${esc(p.name)}</h2><p>${last.problem ? `<b>${last.problem}</b>` : esc([p.brand, p.measurement, p.code].filter(Boolean).join(', '))} &nbsp; ${F.qty(p.quantity)} ${esc(p.unit)} in stock</p></div><div class="price">${F.money(last.price)}</div></div>`;
    }
    const step = p => (unitOf(p).decimals ? 0.5 : 1);
    function drawCart(flash) {
      const el = $('#lines', root), cols = cfg.lineDiscount ? 7 : 6;
      el.innerHTML = bill.lines.map(l => { const p = E.products.get(l.productId), area = unitOf(p).area;
        return `<tr data-key="${l.key}" class="${p.id === flash ? 'flash' : ''}"><td class="item"><b dir="auto">${esc(p.name)}</b><small>${esc([p.measurement, l.dims || p.code].filter(Boolean).join(', '))}</small></td><td>${ui.rack(p.rack)}</td>
          <td><span class="qty">${area ? `<button type="button" class="btn sm" data-size>${F.qty(l.qty)}</button>` : `<button type="button" class="btn icon sm" data-less aria-label="One less">−</button><input type="text" inputmode="decimal" class="num" data-f="qty" aria-label="Quantity of ${esc(p.name)}" autocomplete="off" value="${l.qty}"><button type="button" class="btn icon sm" data-more aria-label="One more">+</button>`} <span class="muted">${esc(p.unit)}</span></span></td>
          <td class="num">${editPrice ? `<input type="text" inputmode="decimal" class="num" data-f="price" aria-label="Price of ${esc(p.name)}" autocomplete="off" value="${l.price}">` : F.amount(l.price)}</td>${cfg.lineDiscount ? `<td class="num"><input type="text" inputmode="decimal" class="num" style="width:62px" data-f="discPct" aria-label="Discount on ${esc(p.name)}" autocomplete="off" value="${l.discPct || ''}" placeholder="0"></td>` : ''}<td class="num"><b data-amt></b></td><td class="num"><button type="button" class="btn icon sm" data-rm aria-label="Remove ${esc(p.name)}">${ui.icon('x')}</button></td></tr>`; }).join('') || `<tr class="none"><td colspan="${cols}">${ui.empty('No items yet', 'Scan a barcode, find a product by name, or browse the list.')}</td></tr>`;
      $('#count', root).textContent = bill.lines.length ? U.plural(bill.lines.length, 'item') : ''; drawTotals();
      if (!$('#browseBox', root).hidden) drawBrowse();
    }
    $('#lines', root).addEventListener('click', async e => {
      const tr = e.target.closest('tr[data-key]'), b = e.target.closest('button'); if (!tr || !b) return; const l = bill.lines.find(x => x.key === tr.dataset.key), p = E.products.get(l.productId);
      if (b.dataset.rm !== undefined) bill.lines = bill.lines.filter(x => x !== l);
      else if (b.dataset.size !== undefined) { const left = free(p, l.key), a = await E.views.areaDialog(p, { title: 'Change the size', price: l.price, max: left === Infinity ? undefined : left }); if (!a) return; l.qty = a.qty; l.dims = a.dims; }
      else { const n = U.qty(l.qty + (b.dataset.more !== undefined ? step(p) : -step(p))); if (n <= 0) bill.lines = bill.lines.filter(x => x !== l); else if (n > free(p, l.key)) { ui.toast(`Only ${F.qty(p.quantity)} ${p.unit} of ${p.name} in stock.`, 'bad'); return; } else l.qty = n; }
      keep(); drawCart(); focusScan();
    });
    $('#lines', root).addEventListener('change', e => {
      const i = e.target, f = i.dataset.f; if (!f) return; const l = bill.lines.find(x => x.key === i.closest('tr').dataset.key), p = E.products.get(l.productId), n = U.parseNum(i.value);
      try {
        if (f === 'qty') { const q = E.stock.readQty(i.value, p.unitId); if (q > free(p, l.key)) throw new E.AppError(`Only ${F.qty(p.quantity)} ${p.unit} of ${p.name} in stock.`); l.qty = q; }
        else if (f === 'price') { if (n === null || Number.isNaN(n) || n <= 0) throw new E.AppError('Enter a price above zero.'); if (p.mrp > 0 && n > p.mrp) throw new E.AppError(`The price cannot be above the MRP of ${F.money(p.mrp)}.`); l.price = U.money(n); }
        else { if (Number.isNaN(n) || n < 0 || n > 100) throw new E.AppError('Enter a discount between 0 and 100%.'); if (n > +cfg.maxDiscount && !can('billing.discountOverride')) throw new E.AppError(`The discount limit is ${cfg.maxDiscount}%.`); l.discPct = n || 0; }
      } catch (err) { if (!(err instanceof E.AppError)) throw err; ui.toast(err.message, 'bad'); }
      i.value = f === 'discPct' ? l.discPct || '' : l[f]; keep(); drawTotals();
    });
    $('#lines', root).addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.f) { e.preventDefault(); e.target.blur(); focusScan(); } });

    /* ---------- customer and payment ---------- */
    const stateOf = () => (bill.customerId ? (E.data.get('customers', bill.customerId) || {}).stateCode : '');
    const cust = ui.form([
      { name: 'name', label: 'Customer', type: 'combo', value: bill.customerId || bill.customerName, placeholder: 'Walk-in customer', options: () => (can('customers.view') ? E.parties.active('customers').map(c => ({ value: c.id, label: c.name, hint: c.phone })) : []), onChange: v => { const c = E.data.get('customers', v); bill.customerId = c ? c.id : ''; bill.customerName = c ? c.name : v; if (c) bill.customerPhone = c.phone; syncCust(); keep(); drawTotals(); } },
      { name: 'phone', label: 'Phone', value: bill.customerPhone, onChange: v => { bill.customerPhone = v; keep(); } }, { name: 'save', label: 'Save as a customer', type: 'check', value: bill.saveCustomer, onChange: v => { bill.saveCustomer = v; keep(); } },
      cfg.billDiscount && { name: 'disc', label: 'Discount on the bill', type: 'num', value: bill.billDiscount, placeholder: '0', onChange: v => { bill.billDiscount = v; keep(); drawTotals(); } },
    ], { cols: 1 });
    const syncCust = () => { cust.set('phone', bill.customerPhone); cust.input('phone').disabled = !!bill.customerId; cust.show('save', !bill.customerId && !!bill.customerName && can('customers.edit')); };
    ui.fill(root, { cust }); syncCust();
    const quote = () => E.sales.quote({ lines: bill.lines, billDiscount: U.parseNum(bill.billDiscount) || 0, stateCode: stateOf() });
    let total = 0;
    function drawTotals() {
      const q = quote(), t = q.totals, off = t.lineDisc; total = t.total;
      q.lines.forEach(l => { const el = $(`tr[data-key="${l.key}"] [data-amt]`, root); if (el) el.textContent = F.amount(l.gross - l.disc); });
      $('#totals', root).innerHTML = `<dl class="totals" style="width:auto"><div><dt>Subtotal</dt><dd>${F.money(t.sub)}</dd></div>${off ? `<div class="muted"><dt>Item discounts given</dt><dd>${F.money(off)}</dd></div>` : ''}${t.billDisc ? `<div><dt>Bill discount</dt><dd>${F.money(-t.billDisc)}</dd></div>` : ''}${t.tax ? (q.interState ? `<div><dt>IGST${q.inclusive ? ' (included)' : ''}</dt><dd>${F.money(t.igst)}</dd></div>` : `<div><dt>CGST${q.inclusive ? ' (included)' : ''}</dt><dd>${F.money(t.cgst)}</dd></div><div><dt>SGST${q.inclusive ? ' (included)' : ''}</dt><dd>${F.money(t.sgst)}</dd></div>`) : ''}${t.round ? `<div class="muted"><dt>Round off</dt><dd>${F.money(t.round)}</dd></div>` : ''}</dl><div class="due"><span>Total</span><b id="total">${F.money(t.total)}</b></div>`;
      btn.save.textContent = total ? `Save bill ${F.money(total)}` : 'Save bill'; btn.save.disabled = btn.print.disabled = !bill.lines.length; drawMode();
    }
    function drawMode() {
      ui.$$('#modes button', root).forEach(b => { const on = b.dataset.m === bill.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
      const box = $('#modeBox', root), change = () => { const r = U.parseNum(bill.received), d = r === null || Number.isNaN(r) ? 0 : U.money(r - total); const el = $('#change', root); if (el) el.innerHTML = d < 0 ? `<span>Still to collect</span><b style="font-size:18px">${F.money(-d)}</b>` : `<span>Change to give</span><b style="font-size:18px">${F.money(d)}</b>`; };
      if (box.dataset.mode === bill.mode && bill.mode === 'Cash') { change(); return; } box.dataset.mode = bill.mode;
      if (bill.mode === 'Cash') { box.innerHTML = `<div class="f"><label for="recv">Cash received</label><input type="text" inputmode="decimal" class="num" id="recv" autocomplete="off" placeholder="Exact amount" value="${esc(bill.received)}"></div><div class="due" id="change" style="border:0"></div>`; $('#recv', box).oninput = e => { bill.received = e.target.value; keep(); change(); }; change(); }
      else if (bill.mode === 'Card') { box.innerHTML = `<div class="f"><label for="ref">Card reference</label><input type="text" id="ref" autocomplete="off" placeholder="Optional" value="${esc(bill.ref)}"></div>`; $('#ref', box).oninput = e => { bill.ref = e.target.value; keep(); }; }
      else if (bill.mode === 'UPI') {
        if (!cfg.upiId) box.innerHTML = `<p class="note">Add the UPI ID in Settings > Billing to show a payment QR here.${can('settings.edit') ? ' <a href="#/settings/billing">Open Billing settings</a>' : ''}</p>`;
        else if (!total) box.innerHTML = '<p class="note">The payment QR appears once the bill has items.</p>';
        else { box.innerHTML = `<div class="qr"><div></div><b>${F.money(total)}</b><span class="muted">${esc(cfg.upiId)}</span></div>`; E.views.qr($('.qr div', box), E.views.upiLink(total, `Bill ${E.settings.peekNo('invoice')}`)); }
      } else box.innerHTML = '<p class="note">The full amount is kept as due from this customer. Choose or save a customer first.</p>';
    }
    $('#modes', root).onclick = e => { const b = e.target.closest('button'); if (b) { bill.mode = b.dataset.m; keep(); drawMode(); } };

    /* ---------- saving ---------- */
    const save = (b, print) => ui.run(async () => {
      if (document.activeElement && root.contains(document.activeElement)) document.activeElement.blur();      // take in a value still being typed
      const inv = await E.sales.createInvoice(Object.assign({}, bill, { customerName: bill.customerName, received: bill.mode === 'Cash' ? bill.received : '' }));
      bill = blank(); last = null; keep(); E.router.refresh(); done(inv, print || cfg.printAfterSave);
    }, { button: b });
    function done(inv, print) {
      const paper = E.docs.invoice(inv); if (print) E.docs.print(paper);
      ui.dialog({ title: `${inv.no} saved`, width: 860, body: `${inv.tendered > inv.paid ? `<div class="due" style="border:0;padding:0"><span>Change to give</span><b>${F.money(inv.tendered - inv.paid)}</b></div>` : ''}<div class="toolbar"><button type="button" class="btn primary" data-a="print">Print</button><button type="button" class="btn" data-a="pdf">Download PDF</button><button type="button" class="btn" data-a="wa">Send on WhatsApp</button></div><div class="panel preview">${E.docs.html(paper)}</div>`,
        ready: el => el.addEventListener('click', e => { const a = e.target.closest('[data-a]'); if (a) E.views.send(a.dataset.a, inv, paper); }) });
    }
    drawLast(); drawCart(); focusScan();
  }, { perm: 'billing.create', nav: 'billing' });

  E.views.send = (how, inv, paper) => { if (how === 'print') E.docs.print(paper); if (how === 'pdf') ui.run(() => E.pdf.savePaper(paper)); if (how === 'wa') open(E.docs.whatsapp(inv).url, '_blank', 'noopener'); };
})(window.ERP);
