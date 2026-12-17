/* Excel import: choose a file, check the columns, correct the rows, confirm, see the result. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, $ = ui.$, ALL = E.products.FIELDS, MAIN = ALL.filter(f => !f.extra);

  E.route('products/import', root => {
    let FIELDS = MAIN;                                 // Measurement, Thickness, Selling price, Barcode and Notes join these when the sheet has them
    let rows = null, source = '', mode = 'skip', show = '', sum = null, fileName = '';
    const back = { id: 'discard', label: 'Discard', onClick: () => E.router.leave('#/products') };

    /* ---------- step 1: file ---------- */
    async function pickFile() {
      rows = null; FIELDS = MAIN; root.innerHTML = '';
      E.page({ title: 'Import products', sub: 'Step 1 of 3: choose the Excel file', back: '#/products', actions: [{ id: 'template', label: 'Download blank sheet', onClick: () => E.importer.template() }] });
      const el = ui.node(`<section class="drop"><h2>Drop your Excel file here</h2><p class="muted">Columns: ${MAIN.map(f => f.label).join(', ')}.<br>${ALL.filter(f => f.extra).map(f => f.label).join(', ').replace(/, ([^,]*)$/, ' and $1')} columns are read too, if the sheet has them.</p><label class="btn primary">Choose file<input type="file" accept=".xlsx,.xls,.xlsm,.csv" hidden></label><p class="muted">Nothing is saved until you confirm in step 3.</p></section>`);
      const input = $('input', el); input.onchange = () => { if (input.files[0]) read(input.files[0]); input.value = ''; };
      el.ondragover = e => { e.preventDefault(); el.classList.add('over'); }; el.ondragleave = () => el.classList.remove('over'); el.ondrop = e => { e.preventDefault(); el.classList.remove('over'); if (e.dataTransfer.files[0]) read(e.dataTransfer.files[0]); };
      root.append(el);
      const old = await E.importer.legacyRows().catch(() => null);
      if (old && el.isConnected) {
        const n = ui.node(`<div class="note"><p>The earlier version of this app has ${U.plural(old.rows.length, 'product')} saved in this browser.${old.sample ? ' It was set up with sample data, so check that these are really yours.' : ''} It did not keep racks or codes, so those stay blank until you add them.</p><button type="button" class="btn" style="margin-top:8px">Review them here</button></div>`);
        $('button', n).onclick = () => { rows = old.rows; source = 'Earlier version'; fileName = 'the earlier version'; review(); }; root.append(n);
      }
    }
    const take = (sheet, d) => { FIELDS = ALL.filter(f => !f.extra || d.map[f.key] !== undefined); return E.importer.toRows(sheet, d); };
    const read = file => ui.run(async () => {
      if (file.size > 25 * 1024 * 1024) throw new E.AppError('This file is larger than 25 MB. Remove pictures or extra sheets and try again.');
      const sheets = E.importer.readWorkbook(await file.arrayBuffer()); if (!sheets.length) throw new E.AppError('This file has no rows.');
      fileName = file.name; source = 'Excel';
      const found = sheets.map(s => ({ s, d: E.importer.detect(s) })).sort((a, b) => b.d.hits - a.d.hits)[0];
      if (sheets.length === 1 && found.d.all) { rows = take(found.s, found.d); if (!rows.length) throw new E.AppError('The sheet has headings but no products below them.'); review(); } else columns(sheets, found.s);
    });

    /* ---------- step 2: columns (only when the headings are not an exact match) ---------- */
    function columns(sheets, sheet) {
      root.innerHTML = ''; let d = E.importer.detect(sheet);
      const next = () => ui.run(async () => {
        if (!Object.keys(d.map).length) throw new E.AppError('Choose at least one column.');
        const used = Object.values(d.map); if (new Set(used).size !== used.length) throw new E.AppError('One Excel column is chosen for two fields.');
        rows = take(sheet, d); if (!rows.length) throw new E.AppError('There are no products below the heading row.'); review();
      });
      E.page({ title: 'Import products', sub: `Step 2 of 3: match the columns of ${fileName}`, guard: () => true, actions: [back, { id: 'next', label: 'Continue', primary: true, onClick: next }] });
      const head = (sheet.rows[d.at] || { cells: [] }).cells, letter = i => XLSX.utils.encode_col(i), width = Math.max(...sheet.rows.slice(0, 50).map(r => r.cells.length));
      const opts = [{ value: '', label: 'Not in this sheet' }, ...Array.from({ length: width }, (_, i) => ({ value: i, label: `Column ${letter(i)}${head[i] ? `: ${head[i]}` : ''}`, hint: (sheet.rows[d.at + 1] || { cells: [] }).cells[i] || '' }))];
      const form = ui.form([
        sheets.length > 1 && { name: 'sheet', label: 'Sheet', type: 'combo', strict: true, clear: false, value: sheet.name, options: sheets.map(s => s.name), span: 2, onChange: v => columns(sheets, sheets.find(s => s.name === v)) },
        ...ALL.map(f => ({ name: f.key, label: f.label, type: 'combo', strict: true, clear: false, value: d.map[f.key] ?? '', options: opts, onChange: v => { if (v === '') delete d.map[f.key]; else d.map[f.key] = v; } })),
      ]);
      const p = ui.node(`<section class="panel narrow"><header><h2>${d.hits ? `${d.main} of ${MAIN.length} columns were recognised` : 'No headings were recognised'}</h2><span class="muted">Headings read from row ${sheet.rows[d.at] ? sheet.rows[d.at].n : 1}</span></header><div class="pad"></div></section>`); $('.pad', p).append(form.el); root.append(p);
    }

    /* ---------- step 3: preview and correct ---------- */
    function review() {
      root.innerHTML = ''; sum = E.importer.check(rows); show = sum.error ? 'error' : '';
      const btn = E.page({ title: 'Import products', sub: `Step 3 of 3: check ${U.plural(rows.length, 'row')} from ${fileName}`, guard: () => !!rows, actions: [back, { id: 'save', label: 'Import', primary: true, onClick: b => run(b) }] });
      const figs = ui.node('<div class="figures"></div>'), info = ui.node('<div></div>'), bar = ui.node('<div class="toolbar"><i data-slot="show"></i><i data-slot="mode"></i><span class="gap"></span><i data-slot="field"></i><i data-slot="val"></i><button type="button" class="btn" data-fill>Fill blanks</button></div>');
      const SHOW = [['', 'All rows'], ['error', 'Needs correction'], ['warn', 'Has a warning'], ['new', 'New products'], ['exists', 'Already in the master']].map(([value, label]) => ({ value, label }));
      const showBox = ui.combo({ label: 'Rows to show', value: show, strict: true, clear: false, options: SHOW, onChange: v => { show = v; table.reset(); } });
      const modeBox = ui.combo({ label: 'Products already in the master', minWidth: 330, value: mode, strict: true, clear: false, options: [{ value: 'skip', label: 'Existing codes: leave as they are' }, { value: 'details', label: 'Existing codes: update all but quantity' }, { value: 'all', label: 'Existing codes: update with quantity' }], onChange: v => { mode = v; draw(); } });
      modeBox.el.style.width = '290px';
      const fieldBox = ui.combo({ label: 'Column to fill', value: 'category', strict: true, clear: false, options: ['category', 'brand', 'unit', 'rack'].map(k => ({ value: k, label: FIELDS.find(f => f.key === k).label })) });
      const valBox = ui.combo({ label: 'Value for blank cells', placeholder: 'Value for blank cells', options: () => { const k = fieldBox.value; return k === 'rack' ? E.products.racks() : E.masters.active({ category: 'categories', brand: 'brands', unit: 'units' }[k]).map(x => x.name); } });
      ui.fill(bar, { show: showBox, mode: modeBox, field: fieldBox, val: valBox });
      $('[data-fill]', bar).onclick = () => { const k = fieldBox.value, v = U.clean(valBox.value); if (!v) { ui.toast('Enter the value to fill in.', 'bad'); return; } const hit = rows.filter(r => !U.clean(r[k])); hit.forEach(r => { r[k] = v; }); redo(); ui.toast(hit.length ? `${U.plural(hit.length, 'blank cell')} filled` : 'There are no blank cells in that column.', hit.length ? 'ok' : ''); };

      const cls = (r, k) => (r.errors[k] ? 'e' : r.warnings[k] ? 'w' : '');
      const cell = f => ({ key: f.key, label: f.label, width: { category: 142, brand: 96, quantity: 80, unit: 56, rack: 62, code: 92, purchasePrice: 114, mrp: 76, measurement: 150, thickness: 92, sellingPrice: 100, barcode: 140, notes: 190 }[f.key], sort: r => (f.num ? U.parseNum(r[f.key]) : r[f.key]), html: (r, i) => `<input type="text" class="cell ${f.num ? 'num' : ''}" data-n="${r.id}" data-k="${f.key}" aria-label="${f.label}, S.NO ${i + 1}" autocomplete="off" value="${esc(r[f.key])}">` });
      rows.forEach((r, i) => { r.id = 'r' + i; });
      const table = ui.table({ sheet: true, pageSize: 100, rows: () => rows.filter(r => !show || (show === 'warn' ? ['new', 'exists'].includes(r.status) && Object.keys(r.warnings).length : r.status === show)),
        columns: [{ key: 'n', label: 'S.NO', width: 62, num: true, html: (r, i) => i + 1 }, ...FIELDS.map(cell)], empty: () => ui.empty('No rows here', show === 'error' ? 'Every row is ready to import.' : 'Choose another group of rows above.') });
      table.el.classList.add('import'); const more = { measurement: 40, thickness: 92, sellingPrice: 100, barcode: 140, notes: 190 }; table.el.style.setProperty('--sheet', `${1066 + U.sum(FIELDS.filter(f => f.extra), f => more[f.key] || 0)}px`);
      const paint = () => ui.$$('tbody tr[data-id]', table.el).forEach(tr => { const r = rows.find(x => x.id === tr.dataset.id); if (!r) return; FIELDS.forEach((f, i) => { const td = tr.children[i + 1]; td.className = `${f.num ? 'num ' : ''}${cls(r, f.key)}`; td.title = r.errors[f.key] || r.warnings[f.key] || ''; }); });
      const draw = () => {
        const n = sum.new + (mode === 'skip' ? 0 : sum.exists), m = sum.masters, list = (a, one, many) => (a.length ? `${U.plural(a.length, one, many)}: ${a.slice(0, 8).join(', ')}${a.length > 8 ? ' and more' : ''}` : '');
        figs.innerHTML = [['Rows', sum.total], ['New products', sum.new], ['Already in the master', sum.exists], ['Need correction', sum.error], ['With warnings', sum.warn]].map(([k, v]) => `<div><span>${k}</span><b>${F.num(v)}</b></div>`).join('');
        const made = [list(m.categories, 'category', 'categories'), list(m.brands, 'brand'), list(m.units, 'unit')].filter(Boolean);
        const why = list => list.map(([text, n]) => `${text} (${F.num(n)})`).join(', ');
        const notes = [made.length && `New in this sheet, and will be added. ${made.join('. ')}.`, sum.errors.length && `Red cells must be corrected before their row can be imported: ${why(sum.errors)}.`, sum.warnings.length && `Yellow cells can be imported as they are: ${why(sum.warnings)}.`].filter(Boolean);
        info.innerHTML = notes.length ? `<div class="note">${notes.map(x => `<p>${esc(x)}</p>`).join('')}</div>` : ''; info.hidden = !notes.length;
        btn.save.textContent = n ? `Import ${U.plural(n, 'product')}` : 'Import'; btn.save.disabled = !n; paint();
      };
      const redo = () => { sum = E.importer.check(rows); table.draw(); draw(); };
      table.el.addEventListener('change', e => { const i = e.target; if (!i.dataset.k) return; rows.find(r => r.id === i.dataset.n)[i.dataset.k] = i.value.trim(); sum = E.importer.check(rows); draw(); });
      table.el.addEventListener('click', e => { if (e.target.closest('[data-sort],[data-p]')) paint(); });
      new MutationObserver(paint).observe($('tbody', table.el), { childList: true });
      root.append(figs, info, bar, table.el); draw();
    }

    async function run(button) {
      if (mode !== 'skip' && sum.exists && !await ui.confirm({ title: `Update ${U.plural(sum.exists, 'existing product')}?`, message: `Products with the same code will take the values in this sheet${mode === 'all' ? ', and their stock will be set to the sheet’s quantity' : '. Their stock stays as it is'}. Blank cells change nothing.`, ok: 'Update and import' })) return;
      if (sum.error && !await ui.confirm({ title: `Import without ${U.plural(sum.error, 'row')}?`, message: 'Rows that need correction will not be imported. You can correct them first, or import them later.', ok: 'Import the rest' })) return;
      const bad = rows.filter(r => r.status === 'error');
      const res = await ui.run(() => E.importer.commit(rows, { mode, source }), { button }); if (!res) return;
      rows = null; root.innerHTML = ''; E.lowStock.summary();
      E.page({ title: 'Import finished', sub: fileName, back: '#/products', actions: [bad.length && { label: 'Download rows not imported', onClick: () => E.importer.writeSheet('rows-not-imported.xlsx', 'Not imported', [...FIELDS.map(f => ({ label: f.label, get: r => r[f.key] })), { label: 'Reason', get: r => Object.values(r.errors).join('. ') }], bad) }, { label: 'Import another file', onClick: pickFile }, { id: 'done', label: 'Open Product Master', primary: true, href: '#/products' }] });
      root.append(ui.node(`<div class="figures">${[['Added', res.added], ['Updated', res.updated], ['Left as they were', res.left + res.unchanged], ['Not imported', res.errors]].map(([k, v]) => `<div><span>${k}</span><b>${F.num(v)}</b></div>`).join('')}</div>`));
      if (bad.length) root.append(ui.node(`<section class="panel"><header><h2>Rows not imported</h2></header><div class="pad">${bad.slice(0, 30).map(r => `<p>Row ${r.n} of the sheet: ${esc(r.name || r.code || 'no name')}. ${esc(Object.values(r.errors).join('. '))}.</p>`).join('')}${bad.length > 30 ? `<p class="muted">And ${bad.length - 30} more in the download.</p>` : ''}</div></section>`));
    }
    pickFile();
  }, { perm: 'products.import', nav: 'products' });
})(window.ERP);
