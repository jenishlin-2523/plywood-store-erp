/* Settings, users, roles, backup and the audit log. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, can = p => E.auth.can(p);
  const SECTIONS = [
    ['company', 'Company profile', 'company.edit'], ['general', 'General', 'settings.edit'], ['product', 'Products', 'settings.edit'], ['inventory', 'Inventory', 'settings.edit'], ['glass', 'Glass cutting', 'settings.edit'], ['billing', 'Billing', 'settings.edit'], ['rough', 'Rough bills', 'settings.edit'], ['tax', 'Tax (GST)', 'settings.edit'], ['scanner', 'Barcode scanner', 'settings.edit'], ['numbering', 'Document numbers', 'settings.edit'],
    ['users', 'Users', 'users.manage'], ['roles', 'Roles and permissions', 'roles.manage'], ['archive', 'Archive', 'settings.edit'], ['data', 'Backup and data', ['data.backup', 'data.erase']],
  ];
  const mine = () => SECTIONS.filter(s => [].concat(s[2]).some(can));
  const layout = (root, id) => { const el = ui.node(`<div class="set"><nav class="subnav" aria-label="Settings">${mine().map(([k, label]) => `<a href="#/settings/${k}" class="${k === id ? 'on' : ''}" ${k === id ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav><div class="set-body"></div></div>`); root.append(el); return $('.set-body', el); };
  const route = (id, view) => { const s = SECTIONS.find(x => x[0] === id); E.route(`settings/${id}`, root => view(layout(root, id), s[1]), { nav: 'settings', perm: s[2] }); };
  const box = (body, title, ...els) => { const p = ui.node(`<section class="panel">${title ? `<header><h2>${esc(title)}</h2></header>` : ''}<div class="pad" style="display:grid;gap:12px"></div></section>`); p.lastElementChild.append(...els.map(e => e.el || e)); body.append(p); return p; };
  E.route('settings', () => { const f = mine()[0]; history.replaceState(null, '', `#/settings/${f[0]}`); E.router.render(); }, { nav: 'settings', perm: SECTIONS.flatMap(s => s[2]) });

  /** Header with Save and Discard. `save` writes the form; the page is redrawn from saved values afterwards. */
  const page = (title, form, save) => E.page({ title, guard: () => form.dirty(), actions: [{ id: 'discard', label: 'Discard', onClick: () => { form.clean(); E.router.refresh(); } }, { id: 'save', label: 'Save', primary: true, onClick: b => ui.run(async () => { await save(form.read()); form.clean(); ui.toast('Settings saved', 'ok'); E.router.refresh(); }, { form, button: b }) }] });
  /** Reads a number from a form value, or throws with the message next to that field. */
  function number(d, name, label, min, max, whole = true) {
    const n = U.parseNum(d[name]), bad = n === null || Number.isNaN(n) || n < min || n > max || (whole && !Number.isInteger(n));
    if (bad) throw new E.AppError('Check the highlighted fields.', { [name]: `${label} must be ${whole ? 'a whole number ' : ''}between ${F.num(min)} and ${F.num(max)}.` });
    return n;
  }

  /* ---------- company profile ---------- */
  /** Redraws any picture as a PNG no larger than needed, so it prints sharply and stays small in storage. */
  async function readLogo(file) {
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw new E.AppError('Use a PNG, JPG, WebP or SVG picture.');
    if (file.size > 5 * 1024 * 1024) throw new E.AppError('This picture is larger than 5 MB. Use a smaller one.');
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new E.AppError('This picture could not be read. Try another file.')); i.src = url; });
      const w = img.naturalWidth || 600, h = img.naturalHeight || 300, vector = file.type === 'image/svg+xml', k = Math.min(vector ? Infinity : 1, 640 / w, 320 / h), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    } finally { URL.revokeObjectURL(url); }
  }
  const CURRENCIES = [['INR', '₹', 'Indian rupee'], ['USD', '$', 'US dollar'], ['EUR', '€', 'Euro'], ['GBP', '£', 'Pound sterling'], ['AED', 'AED', 'UAE dirham'], ['SGD', 'S$', 'Singapore dollar'], ['LKR', 'Rs', 'Sri Lankan rupee'], ['BDT', '৳', 'Bangladeshi taka'], ['NPR', 'Rs', 'Nepalese rupee']];
  route('company', (body, title) => {
    const c = E.settings.company(), g = E.settings.get('general'); let logo = c.logo;
    const form = ui.form([
      { name: 'name', label: 'Company name', value: c.name, span: 2, placeholder: 'Your Company', hint: 'Shown on the sign-in page, menu, documents and reports. “Your Company” is shown while this is blank.' },
      { name: 'address', label: 'Address', type: 'area', value: c.address, span: 2 }, { name: 'stateCode', label: 'State', type: 'combo', strict: true, value: c.stateCode, options: E.views.stateOptions(), hint: 'Decides between CGST + SGST and IGST.' }, { name: 'gstin', label: 'GSTIN', value: c.gstin },
      { name: 'phone', label: 'Phone', value: c.phone }, { name: 'email', label: 'Email', value: c.email }, { name: 'website', label: 'Website', value: c.website }, { name: 'currencyCode', label: 'Currency', type: 'combo', strict: true, clear: false, value: g.currencyCode, options: CURRENCIES.map(([value, s, n]) => ({ value, label: `${value} (${s})`, hint: n })) },
      { name: 'fyStartMonth', label: 'Financial year starts in', type: 'combo', strict: true, clear: false, value: g.fyStartMonth, options: F.MONTHS.map((m, i) => ({ value: i + 1, label: m })) }, { name: 'otherDetails', label: 'Other details', type: 'area', rows: 2, value: c.otherDetails, span: 2, hint: 'Printed on documents. For example, bank details or a licence number.' },
    ]);
    const pick = ui.node('<div class="logo-pick"><div class="logo-box"></div><div style="display:grid;gap:8px"><div style="display:flex;gap:8px"><button type="button" class="btn" data-up>Choose logo</button><button type="button" class="btn" data-rm>Remove</button></div><p class="muted">PNG, JPG, WebP or SVG, up to 5 MB.</p></div><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" aria-label="Logo file" hidden></div>'), file = $('input', pick);
    const draw = () => { $('.logo-box', pick).innerHTML = logo ? `<img src="${esc(logo)}" alt="Company logo">` : 'No logo'; $('[data-up]', pick).textContent = logo ? 'Replace logo' : 'Choose logo'; $('[data-rm]', pick).hidden = !logo; }; draw();
    $('[data-up]', pick).onclick = () => file.click(); $('[data-rm]', pick).onclick = () => { logo = ''; form.touch(); draw(); };
    file.onchange = () => { const f = file.files[0]; file.value = ''; if (f) ui.run(async () => { logo = await readLogo(f); form.touch(); draw(); }); };
    page(title, form, d => { const cur = CURRENCIES.find(x => x[0] === d.currencyCode); return E.settings.saveCompany(Object.assign({}, d, { logo }), { fyStartMonth: d.fyStartMonth, currencyCode: cur[0], currencySymbol: cur[1] }); });
    box(body, 'Logo', pick); box(body, 'Company details', form);
    body.append(ui.node('<p class="note">Changes apply to new documents and reports. Invoices, orders and receipts already saved keep the details they were made with.</p>'));
  });

  /* ---------- simple sections ---------- */
  route('general', (body, title) => {
    const g = E.settings.get('general'), form = ui.form([
      { name: 'dateFormat', label: 'Date format', type: 'combo', strict: true, clear: false, value: g.dateFormat, options: F.DATE_FORMATS }, { name: 'numberFormat', label: 'Number format', type: 'combo', strict: true, clear: false, value: g.numberFormat, options: [{ value: 'indian', label: '12,34,567.00 (Indian)' }, { value: 'international', label: '1,234,567.00 (International)' }] },
      { type: 'heading', label: 'Modules' }, { name: 'materials', label: 'Raw materials', type: 'check', value: g.materials }, { name: 'production', label: 'Production. Needs Raw materials.', type: 'check', value: g.production }]);
    page(title, form, d => E.settings.save('general', d)); box(body, '', form);
    body.append(ui.node(`<p class="note">Turning a module off hides it from the menu. Its records are kept. Company name, currency and financial year are in ${can('company.edit') ? '<a href="#/settings/company">Company profile</a>' : 'Company profile'}.</p>`));
  });
  route('product', (body, title) => {
    const s = E.settings.get('product'), form = ui.form([
      { name: 'needCode', label: 'Code is required', type: 'check', value: s.needCode, span: 2, hint: 'Off by default. Products without a code cannot be scanned.' }, { name: 'needRack', label: 'Rack is required', type: 'check', value: s.needRack, span: 2, hint: 'Off by default.' }, { type: 'heading', label: 'Automatic codes' },
      { name: 'autoCode', label: 'Create a code when it is left blank', type: 'check', value: s.autoCode, span: 2, hint: 'Off by default. Codes already in your sheet are never changed.' }, { name: 'autoPrefix', label: 'Starts with', value: s.autoPrefix }, { name: 'autoDigits', label: 'Number of digits', type: 'num', value: s.autoDigits },
      { type: 'heading', label: 'Measurement box, in products and raw materials' }, { name: 'sizeUnits', label: 'Units to choose from', type: 'area', rows: 7, value: s.sizeUnits.join('\n'), hint: 'One on each line. The first one is filled in for you. Any other unit can still be typed.' }, { name: 'sizeBoxes', label: 'Sizes to start with', type: 'num', value: s.sizeBoxes, hint: '2 gives 20 sqft x 40 sqft. 3 adds a place for thickness. More can be added on each item.' },
      { type: 'heading', label: 'Thickness' }, { name: 'thicknessUnit', label: 'Unit when only a number is typed', type: 'combo', strict: true, clear: false, value: s.thicknessUnits[0], options: ['mm', 'cm', 'in'], hint: 'Typing 5 then means 5 mm. Any unit can still be typed.' }]);
    page(title, form, async d => { if (/\s/.test(d.autoPrefix.trim())) throw new E.AppError('Check the highlighted fields.', { autoPrefix: 'A code cannot contain spaces.' }); const thick = d.thicknessUnit; delete d.thicknessUnit; await E.settings.save('product', Object.assign(d, { thicknessUnits: [thick, ...s.thicknessUnits.filter(x => x !== thick)], autoPrefix: d.autoPrefix.trim(), autoDigits: number(d, 'autoDigits', 'Digits', 3, 10), sizeUnits: d.sizeUnits.split('\n').map(U.clean).filter((x, i, l) => x && l.findIndex(y => U.key(y) === U.key(x)) === i), sizeBoxes: number(d, 'sizeBoxes', 'Sizes', 1, 6) })); });
    box(body, '', form); body.append(ui.node('<p class="note">The Product Master always has the same columns: Category, Brand, Name, Quantity, Unit, Rack, Code, Purchase price and MRP, then Measurement, Thickness, Selling price, Barcode and Notes.</p>'));
  });
  route('inventory', (body, title) => {
    const s = E.settings.get('inventory'), form = ui.form([
      { name: 'lowStock', label: 'Low-stock level for all products', type: 'num', value: s.lowStock, hint: 'You can set a different level for one product on its page.' }, { name: 'reasons', label: 'Reasons for adjusting stock', type: 'area', rows: 5, value: s.reasons.join('\n'), hint: 'One on each line.' },
      { name: 'lowStockMessage', label: 'Show a message when stock is low', type: 'check', value: s.lowStockMessage, span: 2, hint: 'While billing, after stock goes out, and when the app is opened.' }, { name: 'allowNegative', label: 'Allow stock to go below zero', type: 'check', value: s.allowNegative, span: 2, hint: 'Off means a bill cannot sell more than the recorded stock.' }, { name: 'updateCostOnReceipt', label: 'Goods receipts update the Purchase price', type: 'check', value: s.updateCostOnReceipt, span: 2, hint: 'This is the starting choice on a receipt. It can be changed each time.' }]);
    page(title, form, d => { const reasons = [...new Set(d.reasons.split('\n').map(U.clean).filter(Boolean))]; return E.settings.save('inventory', Object.assign(d, { reasons, lowStock: number(d, 'lowStock', 'Low-stock level', 0, 1e6, false) })); }); box(body, '', form);
    const who = p => E.data.list('roles').filter(r => r.locked || r.perms.includes(p)).map(r => r.name).join(', ');
    box(body, 'Who can change stock', ui.node(`<div>${ui.facts([['Adjust', who('inventory.adjust')], ['Receive', who('inventory.receive')], ['Record defect stock', who('inventory.issue')], ['Move between racks', who('inventory.transfer')]])}</div>`), ui.node(`<p class="muted">${can('roles.manage') ? 'Change this in <a href="#/settings/roles">Roles and permissions</a>.' : 'An administrator can change this in Roles and permissions.'}</p>`));
  });
  route('glass', (body, title) => {
    const g = E.settings.get('glass'), form = ui.form([
      { name: 'measureIn', label: 'Sizes are measured in', type: 'combo', strict: true, clear: false, value: g.measureIn, options: E.glass.UNITS.map(([value, label]) => ({ value, label })), hint: 'The starting choice wherever a size is entered. It can be changed each time.' },
      { name: 'roundSide', label: 'Bill each side up to the next', type: 'combo', strict: true, clear: false, value: g.roundSide, options: [{ value: 0, label: 'No rounding, bill as measured' }, { value: 1, label: '1 inch' }, { value: 3, label: '3 inches' }, { value: 6, label: '6 inches' }, { value: 12, label: '1 foot' }], hint: 'Changes the area that is billed from now on. Saved bills stay as they are.' },
      { type: 'heading', label: 'Leftovers worth keeping' }, { name: 'minSide', label: 'Shortest side, in inches', type: 'num', value: g.minSide }, { name: 'minArea', label: 'Smallest area, in square feet', type: 'num', value: g.minArea, hint: 'Anything smaller is counted as waste, unless it is ticked by hand.' },
      { type: 'heading', label: 'Cutting plan' }, { name: 'turn', label: 'Pieces may be turned sideways to save glass', type: 'check', value: g.turn, span: 2, hint: 'Turn this off if most of your glass has a pattern. It can be changed for each cutting.' }]);
    page(title, form, d => E.settings.save('glass', Object.assign(d, { minSide: number(d, 'minSide', 'The side', 0, 200, false), minArea: number(d, 'minArea', 'The area', 0, 200, false) }))); box(body, '', form);
    body.append(ui.node('<p class="note">Area is width x height x pieces, rounded to the decimals of the unit. The amount is that area x the rate.</p>'));
  });
  route('rough', (body, title) => {
    const r = E.settings.get('rough'), form = ui.form([
      { name: 'lockMinutes', label: 'Lock again after (minutes)', type: 'num', value: r.lockMinutes, hint: 'Counted from the last time the section was used.' }, { name: 'terms', label: 'Text at the end of a rough bill', type: 'area', rows: 3, value: r.terms, span: 2 }]);
    page(title, form, d => E.settings.save('rough', { lockMinutes: number(d, 'lockMinutes', 'The time', 1, 240), terms: d.terms.trim() })); box(body, '', form);
    const had = E.rough.hasPassword(), b = ui.node(`<div><button type="button" class="btn" id="roughPass">${had ? 'Change password' : 'Set a password'}</button></div>`); b.firstElementChild.onclick = E.views.roughPassword;
    if (can('rough.use')) box(body, 'Password', ui.node(`<p>${had ? 'A password is set. It is asked for each time the section is opened.' : 'No password is set yet, so rough bills cannot be opened.'}</p>`), b);
    body.append(ui.node('<p class="note">Rough bills never change stock and are never part of sales, GST or reports. Each print says that it is not a tax invoice.</p>'));
  });
  route('archive', (body, title) => {
    const a = E.settings.get('archive'), form = ui.form([
      { name: 'months', label: 'Keep finished records in daily lists for (months)', type: 'num', value: a.months, hint: 'Older ones can be archived.' }, { name: 'auto', label: 'Archive them automatically, once a day', type: 'check', value: a.auto, span: 2, hint: 'Off means someone starts it on the Archive page.' }]);
    page(title, form, d => E.settings.save('archive', { months: number(d, 'months', 'The time', 1, 120), auto: d.auto })); box(body, '', form);
    body.append(ui.node(`<p class="note">Archiving deletes nothing. Archived records stay complete, still count in reports, and can be brought back. Unpaid bills and open orders are never archived.${can('archive.view') ? ' <a href="#/archive">Open the archive</a>' : ''}</p>`));
  });
  route('billing', (body, title) => {
    const b = E.settings.get('billing'), form = ui.form([
      { type: 'heading', label: 'Price and discount' }, { name: 'mrpDiscount', label: 'Standard discount on MRP (%)', type: 'num', value: b.mrpDiscount, hint: 'Used for products without their own Selling price, which then sell at MRP less this. 0 sells at MRP.' }, { name: 'maxDiscount', label: 'Highest discount allowed (%)', type: 'num', value: b.maxDiscount, hint: 'On top of the standard discount. A lower final amount counts as a discount too.' },
      { name: 'lineDiscount', label: 'Allow a discount on each item', type: 'check', value: b.lineDiscount }, { name: 'billDiscount', label: 'Allow a discount on the whole bill', type: 'check', value: b.billDiscount }, { name: 'roundOff', label: 'Round the total to the nearest rupee', type: 'check', value: b.roundOff, span: 2 },
      { type: 'heading', label: 'Invoice layout' }, { name: 'layout', label: 'Paper', type: 'combo', strict: true, clear: false, value: b.layout, options: [{ value: 'a4', label: 'A4 invoice' }, { value: 'thermal', label: '80 mm receipt' }] }, { name: 'title', label: 'Title', value: b.title, placeholder: 'Invoice', hint: 'For example, Invoice or Tax Invoice.' }, { name: 'titleNoGst', label: 'Title of a bill without GST', value: b.titleNoGst, placeholder: 'Same title', hint: 'For example, Bill of Supply. Ask your accountant which title applies.' }, { name: 'defaultTax', label: 'New bills start', type: 'combo', strict: true, clear: false, value: b.defaultTax, options: [{ value: 'gst', label: 'With GST' }, { value: 'none', label: 'Without GST' }], hint: 'Used only while GST is on in Tax settings. It can be changed on each bill.' }, { name: 'terms', label: 'Terms', type: 'area', rows: 3, value: b.terms }, { name: 'footer', label: 'Closing line', type: 'area', rows: 3, value: b.footer },
      { name: 'showTax', label: 'Show tax details', type: 'check', value: b.showTax }, { name: 'showSignature', label: 'Show a place for the signature', type: 'check', value: b.showSignature }, { name: 'printAfterSave', label: 'Open the print window after saving a bill', type: 'check', value: b.printAfterSave, span: 2 },
      { type: 'heading', label: 'UPI' }, { name: 'upiId', label: 'UPI ID', value: b.upiId, hint: 'Billing then shows a QR code for the exact amount.' }, { name: 'payee', label: 'Name shown to the payer', value: b.payee, hint: 'Leave blank to use the company name.' }]);
    page(title, form, d => { const upiId = d.upiId.trim(); if (upiId && !U.isUpi(upiId)) throw new E.AppError('Check the highlighted fields.', { upiId: 'A UPI ID looks like name@bank.' });
      return E.settings.save('billing', Object.assign(d, { upiId, payee: U.clean(d.payee), title: U.clean(d.title) || 'Invoice', titleNoGst: U.clean(d.titleNoGst), terms: d.terms.trim(), footer: d.footer.trim(), mrpDiscount: number(d, 'mrpDiscount', 'Discount', 0, 100, false), maxDiscount: number(d, 'maxDiscount', 'Highest discount', 0, 100, false) })); });
    box(body, '', form); body.append(ui.node('<p class="note">Rack numbers, product codes and purchase prices never appear on invoices, PDFs or messages to customers.</p>'));
  });

  /* ---------- tax ---------- */
  route('tax', (body, title) => {
    const t = E.tax.cfg(), rates = t.rates.map(r => Object.assign({}, r)); let def = t.defaultRateId;
    const form = ui.form([{ name: 'enabled', label: 'Charge GST on bills', type: 'check', value: t.enabled, span: 2 }, { name: 'mrpInclusive', label: 'Selling prices already include GST', type: 'check', value: t.mrpInclusive, span: 2, hint: 'MRP normally includes tax. When this is off, GST is added on top of the price.' }]);
    const el = ui.node('<div style="display:grid;gap:12px"><div class="lines"><table style="min-width:520px"><thead><tr><th>Name</th><th class="num" style="width:120px">Rate (%)</th><th style="width:90px">In use</th><th style="width:110px">Default</th><th style="width:44px"></th></tr></thead><tbody></tbody></table></div><div><button type="button" class="btn" data-add>Add rate</button></div></div>');
    const draw = () => { $('tbody', el).innerHTML = rates.map((r, i) => `<tr data-i="${i}"><td><input type="text" data-k="name" aria-label="Rate name" autocomplete="off" value="${esc(r.name)}"></td><td><input type="text" inputmode="decimal" class="num" data-k="rate" aria-label="Rate" autocomplete="off" value="${esc(r.rate)}"></td><td><input type="checkbox" data-k="active" aria-label="In use" ${r.active !== false ? 'checked' : ''}></td><td><input type="radio" name="defRate" data-k="def" aria-label="Default rate" ${r.id === def ? 'checked' : ''}></td><td><button type="button" class="btn icon sm" data-rm aria-label="Remove rate">${ui.icon('x')}</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No rates yet. Add the GST rates that apply to what you sell.</td></tr>'; }; draw();
    el.addEventListener('input', e => { const k = e.target.dataset.k; if (!k) return; const r = rates[+e.target.closest('tr').dataset.i]; if (k === 'def') def = r.id; else r[k] = k === 'active' ? e.target.checked : e.target.value; form.touch(); });
    el.addEventListener('click', e => { if (e.target.closest('[data-add]')) { rates.push({ id: U.uid(), name: '', rate: '', active: true }); form.touch(); draw(); const i = $('tbody tr:last-child input', el); if (i) i.focus(); } const x = e.target.closest('[data-rm]'); if (x) { rates.splice(+x.closest('tr').dataset.i, 1); form.touch(); draw(); } });
    page(title, form, d => E.tax.saveRates(Object.assign(d, { rates, defaultRateId: def }))); box(body, '', form); box(body, 'GST rates', el);
    body.append(ui.node('<p class="note">Each category can have its own rate and HSN code. Categories without one use the default rate. Each raw material can have its own too. Bills already saved are not changed. Confirm the rates with your accountant.</p>'));
  });

  /* ---------- scanner ---------- */
  route('scanner', (body, title) => {
    const s = E.settings.get('scanner'), form = ui.form([
      { name: 'suffix', label: 'Key sent after each scan', type: 'combo', strict: true, clear: false, value: s.suffix, options: [{ value: 'Enter', label: 'Enter (most scanners)' }, { value: 'Tab', label: 'Tab' }, { value: 'None', label: 'None' }] }, { name: 'minLength', label: 'Shortest code', type: 'num', value: s.minLength, hint: 'Characters' },
      { name: 'maxGapMs', label: 'Longest gap between characters (ms)', type: 'num', value: s.maxGapMs, hint: 'Tells a scanner from typing. Raise it if scans are missed.' }, { name: 'repeatMs', label: 'Ignore the same code again within (ms)', type: 'num', value: s.repeatMs, hint: 'Stops one label being read twice. 0 turns this off.' },
      { name: 'stripPrefix', label: 'Remove from the start', value: s.stripPrefix, hint: 'Only if your scanner adds extra characters.' }, { name: 'stripSuffix', label: 'Remove from the end', value: s.stripSuffix }, { name: 'sound', label: 'Beep after each scan', type: 'check', value: s.sound, span: 2 }]);
    page(title, form, d => E.settings.save('scanner', Object.assign(d, { minLength: number(d, 'minLength', 'Shortest code', 1, 30), maxGapMs: number(d, 'maxGapMs', 'The gap', 10, 500), repeatMs: number(d, 'repeatMs', 'The wait', 0, 5000) }))); box(body, '', form);
    const test = ui.node('<div style="display:grid;gap:10px"><input type="text" autocomplete="off" aria-label="Scan here to test" placeholder="Click here and scan a label"><p class="muted" data-out>The code the scanner sends will show here. Nothing is added to a bill.</p></div>'), i = $('input', test); let t0 = 0, n = 0;
    const show = () => { const v = i.value.trim(), out = $('[data-out]', test); i.value = ''; if (!v) return; const gap = n > 1 ? Math.round((performance.now() - t0) / n) : 0, found = E.products.allByCode(v), p = found[0]; n = 0; out.innerHTML = `Read <b>${esc(v)}</b> (${v.length} characters${gap ? `, about ${gap} ms apart` : ''}). ${found.length > 1 ? `${found.length} products share this code. Billing will ask which one.` : p ? `This is <b dir="auto">${esc(p.name)}</b>. ${ui.rack(p.rack)}` : 'No product has this code.'}`; ui.beep(!!p); };
    i.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Tab' && i.value) { e.preventDefault(); show(); } else if (e.key.length === 1) { if (!n) t0 = performance.now(); n++; } }); box(body, 'Test the scanner', test);
    body.append(ui.node('<p class="note">USB and Bluetooth scanners that act as a keyboard work without any driver.</p>'));
  });

  /* ---------- numbering ---------- */
  route('numbering', (body, title) => {
    const types = Object.keys(E.settings.DEFAULTS.numbering), rows = types.map(t => Object.assign({ t, n: E.settings.nextCount(t), n0: E.settings.nextCount(t) }, E.settings.numbering(t))), form = ui.form([]);
    const el = ui.node(`<div class="lines"><table><thead><tr><th>Document</th><th style="width:130px">Starts with</th><th class="num" style="width:90px">Digits</th><th style="width:130px">Financial year</th><th class="num" style="width:120px">Next number</th><th style="width:170px">Looks like</th></tr></thead><tbody>${rows.map((r, i) => `<tr data-i="${i}"><td><b>${esc(r.label)}</b></td><td><input type="text" data-k="prefix" aria-label="${esc(r.label)} prefix" autocomplete="off" value="${esc(r.prefix)}"></td><td><input type="text" inputmode="numeric" class="num" data-k="digits" aria-label="Digits" autocomplete="off" value="${r.digits}"></td><td><label><input type="checkbox" data-k="fy" ${r.fy ? 'checked' : ''}> Include</label></td><td><input type="text" inputmode="numeric" class="num" data-k="n" aria-label="Next number" autocomplete="off" value="${r.n}"></td><td data-out></td></tr>`).join('')}</tbody></table></div>`);
    const show = () => ui.$$('tbody tr', el).forEach((tr, i) => { const r = rows[i]; $('[data-out]', tr).textContent = E.settings.formatNo({ prefix: r.prefix, digits: +r.digits || 1, fy: r.fy }, +r.n || 1, U.isoDate()); }); show();
    el.addEventListener('input', e => { const k = e.target.dataset.k; if (!k) return; const r = rows[+e.target.closest('tr').dataset.i]; r[k] = k === 'fy' ? e.target.checked : e.target.value.trim(); form.touch(); show(); });
    page(title, form, () => {
      const all = {}, next = {};
      for (const r of rows) {
        const d = +r.digits, n = +r.n; if (!Number.isInteger(d) || d < 1 || d > 8) throw new E.AppError(`${r.label}: use 1 to 8 digits.`); if (!Number.isInteger(n) || n < 1) throw new E.AppError(`${r.label}: the next number must be 1 or more.`);
        all[r.t] = { prefix: r.prefix, digits: d, fy: r.fy }; if (n !== r.n0 || r.fy !== E.settings.numbering(r.t).fy) next[r.t] = n;      // a changed year setting starts a new count, so carry on from the number shown
      }
      return E.settings.saveNumbering(all, next);
    }); const p = ui.node('<section class="panel"></section>'); p.append(el); body.append(p);
    body.append(ui.node('<p class="note">A number that has already been used is skipped, so two documents never share one. With the financial year included, counting starts again each year.</p>'));
  });

  /* ---------- users ---------- */
  async function editUser(u) {
    const roles = E.data.list('roles').filter(r => E.auth.isSuper() || (!r.locked && r.perms.every(can)) || (u && u.roleId === r.id));
    const form = ui.form([{ name: 'name', label: 'Name', value: u && u.name, hint: 'The username is shown if this is blank.' }, { name: 'username', label: 'Username', required: true, value: u && u.username }, { name: 'roleId', label: 'Role', type: 'combo', strict: true, clear: false, required: true, value: u ? u.roleId : '', options: roles.map(r => ({ value: r.id, label: r.name })) }, { name: 'pass', label: u ? 'New password' : 'Password', type: 'password', required: !u, hint: u ? 'Leave blank to keep the current one.' : `At least ${E.auth.minPass()} characters.` }, { name: 'active', label: 'Active. Can sign in.', type: 'check', value: u ? u.active : true, span: 2 }]);
    if (await ui.dialog({ title: u ? 'Edit user' : 'Add user', body: form, form, onSave: () => E.auth.saveUser(u && u.id, form.read()) })) { ui.toast('User saved', 'ok'); E.router.refresh(); }
  }
  route('users', (body, title) => {
    E.page({ title, refresh: () => table.draw(), actions: [{ id: 'add', label: 'Add user', primary: true, onClick: () => editUser() }] });
    const table = ui.table({ grow: false, pager: false, rows: () => E.data.list('users'), sort: { key: 'name', dir: 'asc' }, onOpen: editUser, columns: [{ key: 'name', label: 'Name' }, { key: 'username', label: 'Username', width: 150 }, { key: 'role', label: 'Role', width: 190, text: E.auth.roleName }, { key: 'lastLogin', label: 'Last sign-in', width: 170, text: u => (u.lastLogin ? F.dateTime(u.lastLogin) : 'Never') }, { key: 'active', label: 'Status', width: 100, sort: u => +u.active, html: u => ui.pill(u.active ? ['Active', 'ok'] : ['Inactive', '']) }] });
    body.append(table.el, ui.node('<p class="note">Users cannot be deleted, because bills and the audit log refer to them. Deactivate a person who has left. ' + (E.server ? 'Deactivating someone, or giving them a new password, signs them out on every device at once.' : 'Sign-in here keeps staff to their own work on this device. It is not protection against someone with technical knowledge and access to the computer.') + '</p>'));
  });

  /* ---------- roles ---------- */
  route('roles', (body, title) => {
    E.page({ title, refresh: () => E.router.refresh(), actions: [{ id: 'add', label: 'Add role', primary: true, href: '#/settings/roles/new' }] });
    const count = r => E.data.list('users').filter(u => u.roleId === r.id).length, order = E.permissions.DEFAULT_ROLES.map(r => r.id);
    body.append(ui.table({ grow: false, pager: false, rows: () => E.data.list('roles').sort((a, b) => ((order.indexOf(a.id) + 1) || 99) - ((order.indexOf(b.id) + 1) || 99)), onOpen: r => E.router.go(`#/settings/roles/${r.id}`), columns: [{ key: 'name', label: 'Role' }, { key: 'p', label: 'Permissions', width: 160, sortable: false, text: r => (r.locked ? 'Everything' : `${r.perms.length} of ${E.permissions.ALL.length}`) }, { key: 'u', label: 'Users', num: true, width: 90, sort: count, text: count }] }).el);
  });
  function roleForm(root, r) {
    const body = layout(root, 'roles'), back = '#/settings/roles', locked = !!r && r.locked, had = new Set(r ? (locked ? E.permissions.ALL : r.perms) : []);
    const form = ui.form([{ name: 'name', label: 'Role name', required: true, value: r && r.name, disabled: locked }]);
    const el = ui.node(`<div class="perms">${E.permissions.GROUPS.map(([g, list]) => `<fieldset><legend>${esc(g)}</legend>${list.map(([id, label]) => `<label><input type="checkbox" value="${id}" ${had.has(id) ? 'checked' : ''} ${locked || (!can(id) && !had.has(id)) ? 'disabled' : ''}><span>${esc(label)}</span></label>`).join('')}</fieldset>`).join('')}</div>`);
    el.addEventListener('change', () => form.touch());
    const save = b => ui.run(async () => { await E.auth.saveRole(r && r.id, { name: form.get('name'), perms: ui.$$('input:checked', el).map(i => i.value) }); form.clean(); ui.toast('Role saved', 'ok'); E.router.go(back); }, { form, button: b });
    const del = async () => { if (await ui.confirm({ title: `Delete the role “${r.name}”?`, message: 'This cannot be undone.', ok: 'Delete role', danger: true })) ui.run(async () => { await E.auth.removeRole(r.id); form.clean(); ui.toast('Role deleted', 'ok'); E.router.go(back); }); };
    E.page({ title: r ? r.name : 'Add role', back, guard: () => form.dirty(), actions: locked ? [] : [r && { id: 'delete', label: 'Delete role', danger: true, onClick: del }, { id: 'discard', label: 'Discard', onClick: () => E.router.leave(back) }, { id: 'save', label: 'Save', primary: true, onClick: save }] });
    if (locked) body.append(ui.node('<p class="note">Super Admin always has every permission, so nobody can be locked out.</p>')); box(body, '', form); box(body, 'Permissions', el);
  }
  E.route('settings/roles/new', root => roleForm(root, null), { nav: 'settings', perm: 'roles.manage' });
  E.route('settings/roles/:id', (root, { id }) => { const r = E.data.get('roles', id); if (!r) throw new E.AppError('This role no longer exists.'); roleForm(root, r); }, { nav: 'settings', perm: 'roles.manage' });

  /* ---------- backup and data ---------- */
  function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
  route('data', (body, title) => {
    E.page({ title }); const back = b => ui.run(async () => { const f = await E.backup.create(); download(f.name, f.text); ui.toast('Backup downloaded', 'ok'); }, { button: b });
    const here = E.server ? 'on the server' : 'on this device', btn = (label, fn, cls = '') => { const b = ui.node(`<div><button type="button" class="btn ${cls}">${label}</button></div>`); b.firstElementChild.onclick = () => fn(b.firstElementChild); return b; }, say = t => ui.node(`<p>${esc(t)}</p>`);
    if (can('data.backup')) box(body, 'Back up', say(E.server ? 'All records are kept on the shared server. Download a copy now and then, and keep it somewhere else: it also opens in the version of this app that works without a server.' : 'All records are kept in this browser on this device only. Clearing the browser data deletes them. Download a backup regularly and keep it somewhere else.'), btn('Download backup', back, 'primary'));
    if (E.server && can('data.backup')) saved(body);
    if (!can('data.erase')) return;
    const file = ui.node('<input type="file" accept=".json,application/json" aria-label="Backup file" hidden>');
    file.onchange = () => { const f = file.files[0]; file.value = ''; if (f) ui.run(async () => {
      const d = E.backup.inspect(await f.text()), n = k => (d.data[k] || []).length;
      if (!await ui.confirm({ title: 'Replace everything with this backup?', message: `Backup of ${d.company || 'Your Company'} from ${F.dateTime(d.at)}: ${U.plural(n('products'), 'product')}, ${U.plural(n('invoices'), 'invoice')}, ${U.plural(n('users'), 'user')}. All records now ${here} will be replaced.`, ok: 'Restore backup', danger: true, typed: 'RESTORE' })) return;
      const same = await E.backup.restore(d); if (!same) await E.auth.logout().catch(() => {}); E.auth.resume(); ui.toast(same ? 'Backup restored' : 'Backup restored. Sign in with a user from the backup.', 'ok'); E.router.render();
    }); };
    box(body, 'Restore', say(E.server ? 'Replaces all records on the server with the ones in a backup file. The server first saves a copy of the present records, and everyone else is signed out. Use this once to bring in the records of a device that worked on its own.' : 'Replaces all records on this device with the ones in a backup file. Download a backup of the current records first.'), btn('Choose backup file', () => file.click()), file);
    box(body, 'Delete all records', say('Deletes every product, stock movement, customer, supplier, bill and other document, so you can start again with a new sheet. Your company profile, settings, users and audit log stay.'), btn('Delete all records', async b => {
      const n = k => E.data.count(k);
      if (!await ui.confirm({ title: 'Delete all records?', message: `${U.plural(E.products.list().length, 'product')}, ${U.plural(n('invoices'), 'bill')}, ${U.plural(n('customers'), 'customer')} and ${U.plural(n('suppliers'), 'supplier')} will be deleted, with all their stock and documents. This cannot be undone without a backup file.`, ok: 'Delete all records', danger: true, typed: 'DELETE' })) return;
      ui.run(async () => { await E.backup.clearRecords(); ui.toast('All records deleted', 'ok'); }, { button: b });
    }, 'danger'));
    box(body, 'Erase all data', say(`Deletes every product, document, user and setting ${here}. Only a backup can bring them back.`), btn('Erase all data', async b => {
      if (!await ui.confirm({ title: 'Erase all data?', message: `Every record ${here} will be deleted. This cannot be undone without a backup.`, ok: 'Erase everything', danger: true, typed: 'ERASE' })) return;
      ui.run(async () => { await E.backup.erase(); E.auth.resume(); if (E.data.name() === E.DEMO_DB) { location.reload(); return; } ui.toast('All data erased', 'ok'); history.replaceState(null, '', '#/'); E.router.render(); }, { button: b });
    }, 'danger'));
  });

  /** Copies the server has made: one a day, one before anything is replaced or deleted, and any made by hand. */
  function saved(body) {
    const KIND = { daily: 'Every day', manual: 'Made by hand', before: 'Before a restore or deletion' }, size = n => (n < 2 ** 20 ? `${Math.ceil(n / 1024)} KB` : `${F.num(Math.round(n / 2 ** 20 * 10) / 10)} MB`);
    const p = ui.node('<section class="panel"><header><h2>Backups on the server</h2><button type="button" class="btn sm">Back up now</button></header><div class="pad"></div></section>'), pad = $('.pad', p); let list = null;
    const table = ui.table({ grow: false, rows: () => list || [], sort: { key: 'at', dir: 'desc' }, empty: ui.empty('No backups yet', 'The server makes one every day.'), columns: [{ key: 'at', label: 'Made on', width: 180, text: b => F.dateTime(b.at) }, { key: 'kind', label: 'Reason', text: b => KIND[b.kind] }, { key: 'size', label: 'Size', num: true, width: 100, text: b => size(b.size) },
      can('data.erase') && { key: 'x', label: '', width: 100, sortable: false, html: b => `<button type="button" class="btn sm" data-back="${esc(b.name)}">Restore</button>` }].filter(Boolean) });
    const load = async () => { const r = await E.server.backups(); list = r.list.map(b => Object.assign({ id: b.name }, b)); pad.textContent = `The server saves a copy every day and keeps the last ${r.keep} of each kind. Copy that folder to another computer or drive as well, so that a broken server does not take the backups with it.`; table.reset(); };
    $('button', p).onclick = e => ui.run(async () => { await E.server.backupNow(); await load(); ui.toast('Backup saved on the server', 'ok'); }, { button: e.currentTarget });
    table.el.addEventListener('click', async e => {
      const b = e.target.closest('[data-back]'), x = b && list.find(i => i.name === b.dataset.back); if (!x) return; e.stopPropagation();
      if (!await ui.confirm({ title: 'Replace everything with this backup?', message: `All records on the server will go back to how they were on ${F.dateTime(x.at)}. The present records are saved as a backup first, and everyone else is signed out.`, ok: 'Restore backup', danger: true, typed: 'RESTORE' })) return;
      ui.run(async () => { const same = await E.server.restoreBackup(x.name); ui.toast(same ? 'Backup restored' : 'Backup restored. Sign in with a user from the backup.', 'ok'); E.router.render(); }, { button: b });
    });
    p.append(table.el); body.append(p); ui.run(load);
  }

  /* ---------- audit log ---------- */
  const words = k => ((E.products.FIELDS.find(f => f.key === k) || {}).label || ({ gstin: 'GSTIN', stateCode: 'State', roleId: 'Role', taxRateId: 'GST rate', hsn: 'HSN code', upiId: 'UPI ID', fyStartMonth: 'Financial year starts in month' })[k] || (/^[a-z]+([A-Z][a-z]*)*$/.test(k) ? (k[0].toUpperCase() + k.slice(1)).replace(/[A-Z]/g, (c, i) => (i ? ' ' + c.toLowerCase() : c)) : k));
  const value = (k, v) => (v === '' ? '(blank)' : v === 'true' ? 'Yes' : v === 'false' ? 'No' : k === 'roleId' ? (E.data.get('roles', v) || { name: v }).name : k === 'taxRateId' ? (E.tax.rateById(v) || { name: v }).name : k === 'stateCode' ? U.stateName(v) || v : v);
  const changes = a => (a.changes || []).map(c => `${words(c.field)}: ${value(c.field, c.from)} → ${value(c.field, c.to)}`);
  E.route('audit', root => {
    let q = '', what = '', who = '';
    const rows = () => E.data.list('audit').filter(a => E.views.inPeriod(period, U.isoDate(a.at)) && (!what || a.entity === what) && (!who || a.user === who) && (!q || `${a.action} ${a.entity} ${a.detail} ${a.user} ${changes(a).join(' ')}`.toLowerCase().includes(q)));
    const excel = b => ui.run(async () => { const l = table.data; if (!l.length) throw new E.AppError('There is nothing to export with these filters.'); E.importer.writeSheet(`audit-log-${U.isoDate()}.xlsx`, 'Audit log', [{ label: 'When', get: a => F.dateTime(a.at) }, { label: 'User', get: a => a.user }, { label: 'Role', get: a => a.role }, { label: 'Action', get: a => a.action }, { label: 'Type', get: a => a.entity }, { label: 'Record', get: a => a.detail }, { label: 'Changes', get: a => changes(a).join('; ') }], l); await E.audit.log('Audit log exported', 'System', `${l.length} entries`); }, { button: b });
    E.page({ title: 'Audit log', sub: 'Who did what, and when. Entries cannot be edited.', refresh: () => table.draw(), actions: [can('reports.export') && { id: 'excel', label: 'Export to Excel', onClick: excel }] });
    const period = ui.period({ value: 'month', onChange: () => table.reset() }), uniq = k => [...new Set(E.data.list('audit').map(a => a[k]).filter(Boolean))].sort(U.natural), bar = ui.node('<div class="toolbar"><i data-slot="p"></i><i data-slot="e"></i><i data-slot="u"></i><i data-slot="q"></i></div>');
    ui.fill(bar, { p: period, e: ui.combo({ label: 'Type', strict: true, placeholder: 'Any type', options: () => uniq('entity'), onChange: v => { what = v; table.reset(); } }), u: ui.combo({ label: 'User', strict: true, placeholder: 'Any user', options: () => uniq('user'), onChange: v => { who = v; table.reset(); } }), q: ui.search({ placeholder: 'Search action, record or change', onChange: v => { q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows, sort: { key: 'at', dir: 'desc' }, onOpen: a => ui.dialog({ title: a.action, width: 560, body: `<div>${ui.facts([['When', F.dateTime(a.at)], ['User', a.role ? `${a.user}, ${a.role}` : a.user], ['Type', a.entity], ['Record', a.detail]])}</div>${a.changes && a.changes.length ? `<div class="lines"><table style="min-width:0"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead><tbody>${a.changes.map(c => `<tr><td>${esc(words(c.field))}</td><td dir="auto" style="overflow-wrap:anywhere">${esc(value(c.field, c.from))}</td><td dir="auto" style="overflow-wrap:anywhere">${esc(value(c.field, c.to))}</td></tr>`).join('')}</tbody></table></div>` : ''}` }),
      columns: [{ key: 'at', label: 'When', width: 170, text: a => F.dateTime(a.at) }, { key: 'user', label: 'User', width: 140 }, { key: 'action', label: 'Action', width: 190 }, { key: 'detail', label: 'Record' }, { key: 'c', label: 'Changes', sortable: false, text: a => { const c = changes(a); return c.length > 2 ? `${c.slice(0, 2).join('; ')}; ${c.length - 2} more` : c.join('; '); } }], empty: ui.empty('No entries match', 'Change the dates or filters.') });
    root.append(bar, table.el);
  }, { nav: 'audit', perm: 'audit.view' });
})(window.ERP);
