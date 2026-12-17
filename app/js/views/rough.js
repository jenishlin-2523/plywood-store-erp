/* Rough bills, also called dummy bills. Behind their own password, and apart from invoices, stock, GST and every report. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p), R = E.rough;
  const opt = { perm: 'rough.use', nav: 'rough' };
  const ABOUT = 'Rough bills are for working out an amount. They do not change stock and are not part of sales, GST or any report.';

  const passForm = () => ui.form([{ name: 'pass', label: 'Password of the rough bill section', type: 'password' }], { cols: 1 });
  async function changePassword() {
    const had = R.hasPassword(), form = ui.form([had && { name: 'current', label: 'Current password', type: 'password', hint: 'Leave blank if it was forgotten. The change is written to the audit log.' }, { name: 'next', label: 'New password', type: 'password', hint: 'At least 4 characters' }, { name: 'again', label: 'New password again', type: 'password' }], { cols: 1 });
    const ok = await ui.dialog({ title: had ? 'Change the password' : 'Set a password', width: 420, body: form, form, onSave: () => { const d = form.read(); if (d.next !== d.again) throw new E.AppError('Check the highlighted fields.', { again: 'The two passwords are not the same.' }); return R.setPassword({ current: d.current, next: d.next }); } });
    if (ok) { ui.toast('Password saved', 'ok'); E.router.refresh(); }
  }
  /** Shows `view` only while the section is unlocked. Otherwise asks for its password first. */
  const locked = (path, view) => E.route(path, (root, p) => {
    if (R.isOpen()) {
      R.touch(); view(root, p); root.addEventListener('input', () => R.touch()); root.addEventListener('click', () => R.touch());
      const body = root.firstElementChild, t = setInterval(() => { if (!body || !body.isConnected) { clearInterval(t); return; } if (!R.isOpen() && !root.dataset.editing && !ui.dialogOpen()) { clearInterval(t); E.router.refresh(); } }, 5000); return;
    }
    E.page({ title: 'Rough bills', sub: ABOUT });
    if (!R.hasPassword()) { root.append(ui.node(`<section class="panel">${ui.empty('This section needs a password', can('settings.edit') ? 'Set one now. It is asked for each time, on top of the usual sign-in.' : 'Ask an administrator to set it under Settings > Rough bills.', can('settings.edit') ? '<button type="button" class="btn primary" data-set>Set a password</button>' : '')}</section>`)); const b = $('[data-set]', root); if (b) b.onclick = changePassword; return; }
    const form = passForm(), box = ui.node('<section class="panel lock"><div class="pad"></div></section>'), go = ui.node('<button type="button" class="btn primary" id="unlock">Open rough bills</button>');
    box.firstElementChild.append(form.el, go); root.append(box);
    const open = () => ui.run(async () => { await R.unlock(form.get('pass')); E.router.refresh(); }, { form, button: go }); go.onclick = open; form.input('pass').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); open(); } }; form.focus('pass');
  }, opt);
  /** The section locked itself while something was being entered: ask again, so that nothing typed is lost. */
  async function unlockAgain() { const form = passForm(); return ui.dialog({ title: 'The section has locked itself', width: 400, body: form, form, saveLabel: 'Unlock', onSave: () => R.unlock(form.get('pass')) }); }
  const lockBtn = { id: 'lock', label: 'Lock', onClick: () => ui.run(async () => { await R.lock(); E.router.go('#/rough'); }) };

  locked('rough', root => {
    let q = ''; E.page({ title: 'Rough bills', sub: ABOUT, refresh: () => table.draw(), actions: [can('settings.edit') && { id: 'pass', label: 'Change password', onClick: changePassword }, lockBtn, { id: 'add', label: 'New rough bill', primary: true, href: '#/rough/new' }] });
    const bar = ui.node('<div class="toolbar"><i data-slot="q"></i></div>'); ui.fill(bar, { q: ui.search({ placeholder: 'Search number, name or item', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => R.list().filter(b => !q || `${b.no} ${b.customer.name} ${b.customer.phone} ${b.lines.map(l => l.name).join(' ')}`.toLowerCase().includes(q)), sort: { key: 'at', dir: 'desc' }, onOpen: b => E.router.go(`#/rough/${b.id}`), columns: [{ key: 'no', label: 'Rough bill', width: 110 }, { key: 'date', label: 'Date', width: 120, text: b => F.date(b.date) }, { key: 'c', label: 'Name', width: 220, text: b => b.customer.name }, { key: 'items', label: 'Items', sortable: false, text: b => b.lines.map(l => l.name).join(', ') }, { key: 'by', label: 'Made by', width: 150 }, { key: 'at', label: 'Saved', width: 165, text: b => F.dateTime(b.updatedAt || b.at) }, { key: 't', label: 'Amount', num: true, width: 130, sort: b => b.totals.total, text: b => F.money(b.totals.total) }], empty: () => (q ? ui.empty('Nothing matches', 'Try another search.') : ui.empty('No rough bills yet', 'Enter any item by hand, whether or not it is in the Product Master.')) });
    root.append(bar, table.el);
  });

  /** Size of one line. The quantity becomes its area, worked out the same way as on a real bill. Resolves the size or null. */
  async function sizeDialog(line) {
    const was = line.size || {}, u0 = was.u || E.settings.get('glass').measureIn, area = was.area || 'sqft'; let res = null;
    const read = () => { const d = form.read(); return { w: E.glass.readSide(d.w, 'Width', d.u), h: E.glass.readSide(d.h, 'Height', d.u), u: d.u, pcs: E.glass.readCount(U.clean(d.pcs) === '' ? 1 : d.pcs), area: d.area }; };
    const say = () => { try { const s = read(); out.innerHTML = `<ul class="steps">${E.glass.steps(s, { areaUnit: s.area, unitName: s.area === 'sqm' ? 'Sq M' : 'Sq Ft', price: U.parseNum(line.rate) || 0 }).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`; } catch { out.textContent = 'Enter width, height and pieces.'; } };
    const form = ui.form([{ name: 'w', label: 'Width', type: 'size', unit: u0, value: was.w ? U.sizeText(was.w, u0) : '', onChange: () => say() }, { name: 'h', label: 'Height', type: 'size', unit: u0, value: was.h ? U.sizeText(was.h, u0) : '', onChange: () => say() }, { name: 'u', label: 'Measured in', type: 'combo', strict: true, clear: false, value: u0, options: E.glass.UNITS.map(([value, label]) => ({ value, label })), onChange: v => { form.ctl('w').setUnit(v); form.ctl('h').setUnit(v); say(); } }, { name: 'pcs', label: 'Pieces', type: 'num', value: was.pcs || 1, onChange: () => say() }, { name: 'area', label: 'Rate is for one', type: 'combo', strict: true, clear: false, value: area, options: [{ value: 'sqft', label: 'Square foot' }, { value: 'sqm', label: 'Square metre' }], span: 2, onChange: () => say() }], { cols: 4 });
    const body = ui.node('<div style="display:grid;gap:12px"></div>'), out = ui.node('<div class="note" aria-live="polite"></div>'); body.append(form.el, out); say();
    const ok = await ui.dialog({ title: 'Size', width: 600, body, form, saveLabel: 'Use this size', discardLabel: 'Cancel', onSave: async () => { res = read(); } }); return ok ? res : null;
  }

  function editor(root, old) {
    root.dataset.editing = '1'; const back = old ? `#/rough/${old.id}` : '#/rough', blank = () => ({ name: '', detail: '', qty: '', unit: '', rate: '', size: null });
    const lines = old ? old.lines.map(l => ({ name: l.name, detail: l.note, qty: l.qty, unit: l.unit, rate: l.rate, size: l.size })) : [blank()];
    const form = ui.form([{ name: 'name', label: 'Name', value: old && old.customer.name, placeholder: 'Optional' }, { name: 'phone', label: 'Phone', value: old && old.customer.phone }, { name: 'date', label: 'Date', type: 'date', value: old ? old.date : U.isoDate() }, { name: 'address', label: 'Address', type: 'area', rows: 2, value: old && old.customer.address }, { name: 'note', label: 'Note', type: 'area', rows: 2, value: old && old.note, span: 2 }], { cols: 3 });
    const el = ui.node('<section class="panel"><div class="lines"><table class="rough-lines"><thead><tr><th style="min-width:210px">Item</th><th style="min-width:150px">Description</th><th style="width:150px">Size</th><th class="num" style="width:96px">Quantity</th><th style="width:92px">Unit</th><th class="num" style="width:110px">Rate</th><th class="num" style="width:120px">Amount</th><th style="width:44px"></th></tr></thead><tbody></tbody></table></div><div class="pad cols"><div><button type="button" class="btn" data-add>Add item</button></div><div class="stack end"><dl class="totals"></dl><i data-slot="final"></i></div></div></section>'), body = $('tbody', el);
    const final = ui.form([{ name: 'final', label: 'Final amount', type: 'num', value: old && old.hasFinal ? old.totals.total : '', placeholder: 'Same as the subtotal', onChange: () => { form.touch(); total(); } }], { cols: 1 }); ui.fill(el, { final });
    const total = () => { const q = R.calc({ lines, final: final.get('final') }), t = q.totals; ui.$$('tr[data-i]', body).forEach((tr, i) => { $('[data-amt]', tr).textContent = F.amount(q.lines[i].amount); }); $('.totals', el).innerHTML = `<div><dt>Subtotal</dt><dd id="roughSub">${F.money(t.sub)}</dd></div>${t.adjust ? `<div><dt>${t.adjust < 0 ? 'Discount' : 'Added'}</dt><dd>${F.money(t.adjust)}</dd></div>` : ''}<div class="strong"><dt>Final amount</dt><dd id="roughTotal">${F.money(t.total)}</dd></div>`; };
    const draw = focus => {
      body.innerHTML = ''; lines.forEach((l, i) => {
        const tr = ui.node(`<table><tbody><tr data-i="${i}"><td><i data-slot="n"></i></td><td><input type="text" data-f="detail" aria-label="Description ${i + 1}" autocomplete="off" value="${esc(l.detail)}" placeholder="Optional"></td><td><button type="button" class="btn sm" data-size>${l.size ? esc(U.dimsText(l.size)) : 'Enter size'}</button>${l.size ? ` <button type="button" class="btn icon sm" data-nosize aria-label="Remove the size">${ui.icon('x')}</button>` : ''}</td><td><input type="text" inputmode="decimal" class="num" data-f="qty" aria-label="Quantity ${i + 1}" autocomplete="off" value="${esc(l.qty)}" placeholder="1" ${l.size ? 'disabled' : ''}></td><td><i data-slot="u"></i></td><td><input type="text" inputmode="decimal" class="num" data-f="rate" aria-label="Rate ${i + 1}" autocomplete="off" value="${esc(l.rate)}"></td><td class="num"><b data-amt></b></td><td><button type="button" class="btn icon sm" data-rm aria-label="Remove item ${i + 1}">${ui.icon('x')}</button></td></tr></tbody></table>`).querySelector('tr');
        /* Any text is allowed. Choosing a product from the list only copies its name, unit and price: the bill stays apart from the master. */
        ui.fill(tr, { n: ui.combo({ label: `Item ${i + 1}`, value: l.name, minWidth: 380, placeholder: 'Type any item', options: () => (can('products.view') ? E.products.list().map(p => ({ value: p.name, label: p.name, hint: [E.products.sizeOf(p), E.sales.priceOf(p) ? F.money(E.sales.priceOf(p)) : ''].filter(Boolean).join(', '), p })) : []), onChange: (v, o) => { l.name = v; form.touch(); if (o && o.p && !l.rate) { l.rate = E.sales.priceOf(o.p) || ''; l.unit = l.unit || o.p.unit; draw(); } total(); } }), u: ui.combo({ label: `Unit ${i + 1}`, value: l.unit, minWidth: 110, options: () => E.masters.active('units').map(x => x.name), onChange: v => { l.unit = v; form.touch(); } }) });
        body.append(tr);
      });
      total(); if (focus !== undefined) { const f = $(`tr[data-i="${focus}"] input`, body); if (f) f.focus(); }
    };
    const sized = l => (l.size ? Object.assign(l, { qty: E.glass.areaOf(l.size, l.size.area).total, unit: l.size.area === 'sqm' ? 'Sq M' : 'Sq Ft' }) : l);
    const add = () => { lines.push(blank()); draw(lines.length - 1); };
    el.addEventListener('input', e => { const f = e.target.dataset.f; if (f) { lines[+e.target.closest('tr').dataset.i][f] = e.target.value; form.touch(); total(); } });
    el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.f === 'rate' && +e.target.closest('tr').dataset.i === lines.length - 1) { e.preventDefault(); add(); } });
    el.addEventListener('click', async e => {
      if (e.target.closest('[data-add]')) { add(); return; } const tr = e.target.closest('tr[data-i]'), b = e.target.closest('button'); if (!tr || !b) return; const l = lines[+tr.dataset.i];
      if (b.dataset.rm !== undefined) { lines.splice(lines.indexOf(l), 1); if (!lines.length) lines.push(blank()); form.touch(); draw(); }
      if (b.dataset.nosize !== undefined) { l.size = null; l.qty = ''; form.touch(); draw(); }
      if (b.dataset.size !== undefined) { const s = await sizeDialog(l); if (s) { l.size = s; sized(l); form.touch(); draw(); } }
    });
    E.page({ title: old ? `Edit ${old.no}` : 'New rough bill', sub: 'Not a tax invoice. Stock and reports do not change.', back, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, { id: 'save', label: 'Save', primary: true, onClick: b => ui.run(async () => {
      if (!R.isOpen() && !await unlockAgain()) return;
      const r = await R.save(old && old.id, Object.assign(form.read(), { lines: lines.map(l => Object.assign({}, l)), final: final.get('final'), baseRev: old ? old.rev : undefined })); form.clean(); ui.toast(`${r.no} saved`, 'ok'); E.router.go(`#/rough/${r.id}`);
    }, { form, button: b }) }] });
    const p = ui.node('<section class="panel"><div class="pad"></div></section>'); p.firstElementChild.append(form.el); root.append(p, el); draw(old ? undefined : 0);
  }
  const find = id => { const b = E.data.get('roughBills', id); if (!b) throw new E.AppError('This rough bill does not exist.'); return b; };
  locked('rough/new', root => editor(root, null));
  locked('rough/:id/edit', (root, { id }) => editor(root, find(id)));
  locked('rough/:id', (root, { id }) => {
    const b = find(id), paper = E.docs.rough(b);
    E.page({ title: b.no, sub: [b.customer.name, F.date(b.date)].filter(Boolean).join(', '), back: '#/rough', refresh: () => E.router.refresh(), actions: [lockBtn, { id: 'del', label: 'Delete', danger: true, onClick: async () => { if (await ui.confirm({ title: `Delete ${b.no}?`, message: 'The rough bill is removed for good. Stock, sales and reports are not affected.', ok: 'Delete', danger: true })) ui.run(async () => { await R.remove(id); ui.toast('Rough bill deleted', 'ok'); E.router.go('#/rough'); }); } }, { id: 'edit', label: 'Edit', href: `#/rough/${id}/edit` }, { id: 'pdf', label: 'Download PDF', onClick: () => ui.run(() => E.pdf.savePaper(paper)) }, { id: 'print', label: 'Print', primary: true, onClick: () => E.docs.print(paper) }] });
    root.append(ui.node(`<section class="panel preview" id="paper">${E.docs.html(paper)}</section>`), ui.node(`<p class="muted">Made by ${esc(b.by)}, ${F.dateTime(b.at)}. Last changed by ${esc(b.updatedBy)}, ${F.dateTime(b.updatedAt)}.</p>`));
  });
  E.views.roughPassword = changePassword;
})(window.ERP);
