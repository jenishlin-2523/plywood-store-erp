/* Excel import and export for the Product Master. */
'use strict';
(function (E) {
  const U = E.util, FIELDS = E.products.FIELDS, MAIN = FIELDS.filter(f => !f.extra);
  // Headings other than the exact field names that are safe to recognise.
  const ALIASES = {
    category: ['product category', 'group'], brand: ['brand name', 'make', 'manufacturer'], name: ['product', 'product name', 'item', 'item name', 'description', 'particulars'],
    quantity: ['qty', 'stock', 'available quantity', 'stock quantity'], unit: ['units', 'uom', 'unit of measure'], rack: ['rack no', 'rack no.', 'rack number', 'location', 'rack location'],
    code: ['product code', 'item code', 'barcode', 'bar code', 'sku'], purchasePrice: ['purchase rate', 'purchase', 'cost', 'cost price', 'buying price', 'purchase price (₹)'], mrp: ['m.r.p', 'm.r.p.', 'mrp (₹)', 'mrp price', 'maximum retail price'],
    measurement: ['measurements', 'size', 'sizes', 'dimension', 'dimensions'], thickness: ['thick', 'thickness (mm)', 'thickness mm', 'thk'],
    sellingPrice: ['selling rate', 'sale price', 'sales price', 'sale rate', 'rate', 'selling price (₹)'], barcode: ['barcodes', 'bar code', 'ean', 'ean code', 'upc'], notes: ['note', 'remarks', 'remark', 'product notes'],
  };
  const headKey = s => U.key(s).replace(/[*:]+$/, '').trim();

  /** Text of a cell, without the damage Excel does to long codes (8.90123E+12) or the loss of leading zeros. */
  function cellText(c) {
    if (!c || c.v === undefined || c.v === null) return '';
    if (c.t === 'n') return /^\d+$/.test(c.w || '') ? c.w : Number.isInteger(c.v) ? BigInt(c.v).toString() : String(c.v);
    if (c.t === 'e') return c.w || '#ERROR';
    return String(c.v).replace(/ /g, ' ').trim();
  }
  /** Excel files start with a known signature. Anything else must be plain text (CSV), or the reader would turn damaged files into rows of rubbish. */
  function looksReadable(bytes) {
    const at = (...sig) => sig.every((b, i) => bytes[i] === b);
    if (at(0x50, 0x4b, 0x03, 0x04) || at(0xd0, 0xcf, 0x11, 0xe0) || at(0xff, 0xfe) || at(0xfe, 0xff)) return true;
    return !bytes.subarray(0, 4096).some(b => b < 9 || (b > 13 && b < 32));
  }
  function readWorkbook(buffer) {
    const unreadable = () => new E.AppError('This file could not be read. Save it as an Excel workbook (.xlsx) without a password and try again.');
    if (!looksReadable(new Uint8Array(buffer))) throw unreadable();
    let wb; try { wb = XLSX.read(buffer, { type: 'array', cellDates: false }); } catch { throw unreadable(); }
    return wb.SheetNames.map(name => {
      const ws = wb.Sheets[name], rows = [];
      if (ws['!ref']) {
        const r = XLSX.utils.decode_range(ws['!ref']);
        for (let y = r.s.r; y <= Math.min(r.e.r, r.s.r + 50000); y++) {
          const cells = [];
          for (let x = r.s.c; x <= Math.min(r.e.c, r.s.c + 60); x++) cells.push(cellText(ws[XLSX.utils.encode_cell({ r: y, c: x })]));
          rows.push({ n: y + 1, cells });
        }
      }
      return { name, rows };
    }).filter(s => s.rows.some(r => r.cells.some(Boolean)));
  }
  /** Finds the heading row and which column holds each field. `all` says that the nine main fields were found; Measurement may be missing. */
  function detect(sheet) {
    let best = { at: 0, map: {}, hits: 0 };
    sheet.rows.slice(0, 25).forEach((row, at) => {
      const map = {}, keys = row.cells.map(headKey);
      for (const f of FIELDS) { const i = keys.indexOf(f.label.toLowerCase()); if (i >= 0) map[f.key] = i; }
      for (const f of FIELDS) if (map[f.key] === undefined) { const i = keys.findIndex((k, j) => ALIASES[f.key].includes(k) && !Object.values(map).includes(j)); if (i >= 0) map[f.key] = i; }
      if (map.code === undefined && map.barcode !== undefined) { map.code = map.barcode; delete map.barcode; }      // a sheet with one code column may call it either name
      const hits = Object.keys(map).length;
      if (hits > best.hits) best = { at, map, hits };
    });
    if (best.hits < 2) best = { at: 0, map: {}, hits: 0 };
    best.main = MAIN.filter(f => best.map[f.key] !== undefined).length; best.all = best.main === MAIN.length;
    return best;
  }
  /** Every row with anything in it, even a single 0. Only completely empty rows are passed over. */
  function toRows(sheet, { at, map }) {
    return sheet.rows.slice(at + 1).filter(r => FIELDS.some(f => map[f.key] !== undefined && r.cells[map[f.key]]))
      .map(r => Object.assign({ n: r.n }, Object.fromEntries(FIELDS.map(f => [f.key, map[f.key] === undefined ? '' : r.cells[map[f.key]] || '']))));
  }

  /** Marks each row with errors (blocks the row), warnings (allowed) and the product it matches, if any. */
  function check(rows) {
    const s = E.settings.get('product'), codes = new Map(), names = new Map(), master = new Map(), byCode = new Map();
    const push = (m, k, x) => { if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); }, 
      same = r => { const name = U.clean(E.products.ownName(r)); return [r.category, r.brand, name, name ? '' : r.rack].map(U.key).join('|'); };      // without a name, the rack helps to tell rows apart
    const thick = x => U.key(U.readThickness(x, s.thicknessUnits[0]).text), twin = r => `${same(r)}|${U.key(U.measure(r.measurement))}|${thick(r.thickness)}`, bars = new Map();
    rows.forEach(r => E.barcodes.read(r.barcode).forEach(c => push(bars, U.codeKey(c), r.n)));
    E.products.list().forEach(p => { push(master, same(p), p); if (p.codeKey) push(byCode, p.codeKey, p); });
    rows.forEach(r => { const k = U.codeKey(r.code); if (k) push(codes, k, r.n); if (U.clean(r.name)) push(names, twin(r), r.n); });
    /* Codes can be shared, so the code alone may not say which product a row is. Prefer the same category, brand and name.
     * Each saved product is matched once, so importing a sheet again finds every product instead of adding it twice. */
    const matchOf = (r, k) => {
      /* Two sizes or thicknesses of one product are two products. A size missing on either side does not count as a difference, but the same size is preferred. */
      const size = U.key(U.measure(r.measurement)), mm = thick(r.thickness), exact = p => U.key(p.measurement) === size && U.key(p.thickness) === mm, could = p => (!size || !p.measurement || U.key(p.measurement) === size) && (!mm || !p.thickness || U.key(p.thickness) === mm);
      const sized = l => [...l.filter(exact), ...l.filter(p => !exact(p) && could(p))];
      const named = !!U.clean(r.name), alike = sized(master.get(same(r)) || []), coded = byCode.get(k) || [], plain = () => alike.find(p => !p.codeKey);
      if (!k) return plain() || (named && alike[0]) || null;
      const one = E.products.allByCode(k).length === 1 && codes.get(k).length === 1;
      return sized(coded).find(p => same(p) === same(r)) || (one && coded[0]) || (named && plain()) || null;
    };
    const take = p => { for (const l of [master.get(same(p)), byCode.get(p.codeKey)]) if (l) l.splice(l.indexOf(p), 1); };
    for (const r of rows) {
      const e = {}, w = {}; r.match = null;
      if (FIELDS.every(f => !U.clean(r[f.key]))) e.name = 'Nothing is filled in';
      for (const [k, label] of [['category', 'Category'], ['brand', 'Brand'], ['name', 'Name'], ['unit', 'Unit'], ['rack', 'Rack']]) if (!U.clean(r[k])) w[k] = `${label} is blank`;
      if (w.rack && s.needRack) e.rack = 'Rack is missing';
      for (const [k, label] of [['quantity', 'Quantity'], ['purchasePrice', 'Purchase price'], ['mrp', 'MRP']]) {
        const n = U.parseNum(r[k]);
        if (n === null) w[k] = `${label} is blank, will be saved as 0`;
        else if (Number.isNaN(n)) e[k] = `${label} is not a number`;
        else if (n < 0) e[k] = `${label} is negative`;
      }
      const sell = U.parseNum(r.sellingPrice); if (Number.isNaN(sell)) e.sellingPrice = 'Selling price is not a number'; else if (sell < 0) e.sellingPrice = 'Selling price is negative';
      const cost = U.parseNum(r.purchasePrice), mrp = U.parseNum(r.mrp);
      if (sell > 0 && mrp > 0 && sell > mrp) w.sellingPrice = 'Selling price is above the MRP';
      if (U.clean(r.thickness) && U.readThickness(r.thickness, s.thicknessUnits[0]).mm === null) w.thickness = 'Thickness is not a size, will be kept as text';
      if (cost > 0 && mrp > 0 && mrp < cost) w.mrp = 'MRP is below the purchase price';
      const u = E.masters.byName('units', r.unit), q = U.parseNum(r.quantity);
      const k = U.codeKey(r.code);
      if (!k) { if (s.autoCode) w.code = 'Code is blank, the next code will be given'; else if (s.needCode) e.code = 'Code is missing'; else w.code = 'Code is blank'; }
      else if (codes.get(k).length > 1) w.code = `Same code on rows ${codes.get(k).join(', ')} of the sheet`;
      r.match = matchOf(r, k); if (r.match) take(r.match);
      const asSaved = r.match && u && r.match.unitId === u.id && (q === r.match.quantity || q === U.qty(r.match.quantity));      // an exported quantity that comes back unchanged
      if (u && q && !e.quantity && !asSaved && U.decimalsOf(q) > u.decimals) e.quantity = u.decimals ? `${u.name} allows up to ${u.decimals} decimal places` : `${u.name} must be a whole number`;
      if (k && !w.code) { const other = E.products.allByCode(k).find(p => same(p) !== same(r)); if (other) w.code = `Code belongs to ${other.name} in the master`; }
      r.bars = E.barcodes.read(r.barcode).filter(c => { const bad = (bars.get(U.codeKey(c)).length > 1 && `Barcode ${c} is on more than one row`) || E.barcodes.problem([c], r.match ? r.match.id : ''); if (bad) w.barcode = `${bad.replace(/\.$/, '')}, will be left out`; return !bad; });
      const twins = U.clean(r.name) ? names.get(twin(r)) : [];
      if (twins.length > 1) w.name = `Same category, brand and name on rows ${twins.join(', ')} of the sheet`;
      else if (!r.match && U.clean(r.name) && !U.clean(r.measurement) && !U.clean(r.thickness) && master.has(same(r))) w.name = 'A product with this name already exists';
      r.errors = e; r.warnings = w;
      r.status = Object.keys(e).length ? 'error' : r.match ? 'exists' : 'new';
    }
    const count = st => rows.filter(r => r.status === st).length;
    const fresh = (kind, key) => [...new Map(rows.filter(r => U.clean(r[key]) && !E.masters.byName(kind, r[key])).map(r => [U.key(r[key]), U.clean(r[key])])).values()];
    // How often each problem occurs, most frequent first: [[text, count]].
    const tally = k => [...rows.reduce((m, r) => { for (const x of Object.values(r[k])) { const t = x.startsWith('Same code') ? 'Code is used by more than one row' : x.startsWith('Same category') ? 'Same product name on more than one row' : x.startsWith('Code belongs') ? 'Code belongs to a product with another name' : x.endsWith('will be left out') ? 'Barcode is already in use, will be left out' : x; m.set(t, (m.get(t) || 0) + 1); } return m; }, new Map())].sort((a, b) => b[1] - a[1]);
    return { errors: tally('errors'), warnings: tally('warnings'), total: rows.length, new: count('new'), exists: count('exists'), error: count('error'), warn: rows.filter(r => ['new', 'exists'].includes(r.status) && Object.keys(r.warnings).length).length,
      masters: { categories: fresh('categories', 'category'), brands: fresh('brands', 'brand'), units: fresh('units', 'unit') } };
  }

  /**
   * Saves the valid rows in one transaction: either all of them are saved or none.
   * mode: 'skip' leaves products with a matching code alone, 'details' updates everything but quantity, 'all' updates quantity too.
   * Blank cells never overwrite a saved value.
   */
  async function commit(rows, { mode = 'skip', source = 'Excel' } = {}) {
    E.auth.need('products.import');
    if (mode !== 'skip') E.auth.need('products.edit');
    if (mode === 'all') E.auth.need('inventory.adjust');
    check(rows);
    const todo = rows.filter(r => r.status === 'new' || (r.status === 'exists' && mode !== 'skip'));
    if (!todo.length) throw new E.AppError('There is nothing to import. Every row is already in the master or needs correction.');
    const count = st => rows.filter(r => r.status === st).length;
    const sum = { added: 0, updated: 0, unchanged: 0, left: mode === 'skip' ? count('exists') : 0, errors: count('error') };
    const me = E.auth.user(), cost = E.auth.can('products.costEdit'), ps = E.settings.get('product'), made = {};
    const inSheet = new Set(rows.map(r => U.codeKey(r.code)).filter(Boolean));
    const canBar = E.auth.can('barcodes.manage'), barsOf = (r, had = '') => (canBar && r.bars.length ? [...new Map([...E.barcodes.read(had), ...r.bars].map(c => [U.codeKey(c), c])).values()] : null);
    await E.run([...new Set(['products', 'moves', 'categories', 'brands', 'units', 'barcodes', ...E.units.STORES])], async t => {
      const c0 = (await t.get('meta', 'counters')) || { id: 'counters', v: {} }; let auto = c0.v.product || 0;
      for (const r of todo) {
        const ids = { categoryId: await E.masters.ensure(t, 'categories', r.category, made), brandId: await E.masters.ensure(t, 'brands', r.brand, made), unitId: await E.masters.ensure(t, 'units', r.unit, made) };
        const num = k => U.parseNum(r[k]);
        if (r.status === 'new') {
          let code = String(r.code).trim();
          if (!code && ps.autoCode) do { code = ps.autoPrefix + String(++auto).padStart(ps.autoDigits, '0'); } while (inSheet.has(U.codeKey(code)) || await t.find('products', 'codeKey', U.codeKey(code)));
          const thick = U.readThickness(r.thickness, ps.thicknessUnits[0]), rec = E.products.setCode(Object.assign({ id: U.uid(), rev: 1, sellingPrice: num('sellingPrice') === null ? null : U.money(num('sellingPrice')), thickness: thick.text, thickMm: thick.mm, notes: String(r.notes || '').trim(), name: U.clean(r.name), quantity: 0, rack: U.clean(r.rack), purchasePrice: cost ? U.money(num('purchasePrice') || 0) : 0, mrp: U.money(num('mrp') || 0), measurement: U.measure(r.measurement),
            createdAt: U.now(), createdBy: me.name, updatedAt: U.now(), updatedBy: me.name }, ids), code);
          await t.put('products', rec); if (barsOf(r)) await E.barcodes.write(t, 'products', rec.id, barsOf(r));
          if (num('quantity') > 0) await E.stock.apply(t, { itemId: rec.id, delta: U.qty(num('quantity')), type: 'OPENING', rate: rec.purchasePrice || null, note: `${source} import` });
          sum.added++;
          continue;
        }
        const was = await t.get('products', r.match.id), from = await t.get('units', was.unitId), to = ids.unitId && await t.get('units', ids.unitId); let cur = was;
        if (E.units.opposite(from, to)) { cur = await E.units.changeItem(t, 'products', was.id, from, to); await E.units.changeOpen(t, new Set([was.id]), new Set(), from, to); }      // the sheet counts it in the other area unit
        const rec = Object.assign({}, cur), money = (k, n) => (cur[k] > 0 && n === U.money(cur[k]) ? cur[k] : U.money(n));
        if (U.clean(r.name)) rec.name = U.clean(r.name);
        if (!cur.codeKey && U.codeKey(r.code)) E.products.setCode(rec, String(r.code).trim());
        for (const k of ['categoryId', 'brandId', 'unitId']) if (ids[k]) rec[k] = ids[k];
        if (U.clean(r.rack)) rec.rack = U.clean(r.rack);
        if (U.clean(r.measurement)) rec.measurement = U.measure(r.measurement);
        if (cost && num('purchasePrice') !== null) rec.purchasePrice = money('purchasePrice', num('purchasePrice'));
        if (num('mrp') !== null) rec.mrp = money('mrp', num('mrp'));
        if (num('sellingPrice') !== null) rec.sellingPrice = money('sellingPrice', num('sellingPrice'));
        if (U.clean(r.thickness)) { const x = U.readThickness(r.thickness, ps.thicknessUnits[0]); rec.thickness = x.text; rec.thickMm = x.mm; }
        if (String(r.notes || '').trim()) rec.notes = String(r.notes).trim();
        const changes = E.audit.diff(was, rec, ['categoryId', 'brandId', 'name', 'unitId', 'rack', 'code', 'purchasePrice', 'mrp', 'sellingPrice', 'measurement', 'thickness', 'notes']).map(c => {
          const kind = { categoryId: 'categories', brandId: 'brands', unitId: 'units' }[c.field], key = c.field.replace('Id', '');
          return kind ? { field: key, from: E.masters.name(kind, c.from), to: U.clean(r[key]) } : c;
        });
        const had = E.barcodes.of(cur.id).join(', '), bc = barsOf(r, had); if (bc && bc.join(', ') !== had) changes.push(...await E.barcodes.write(t, 'products', cur.id, bc));
        const delta = mode === 'all' && num('quantity') !== null && num('quantity') !== U.qty(cur.quantity) ? U.fine(num('quantity') - cur.quantity) : 0;
        if (!changes.length && !delta) { sum.unchanged++; continue; }
        if (changes.length) { rec.rev = (cur.rev || 0) + 1; rec.updatedAt = U.now(); rec.updatedBy = me.name; await t.put('products', rec); }
        if (delta) { await E.stock.apply(t, { itemId: cur.id, delta, type: 'ADJUST', note: `${source} import` }); changes.push({ field: 'quantity', from: String(was.quantity), to: String(num('quantity')) }); }
        await E.audit.write(t, 'Product changed', 'Product', `${rec.name || 'No name'}${rec.code ? ` (${rec.code})` : ''}, from ${source} import`, { entityId: cur.id, changes });
        sum.updated++;
      }
      if (auto !== (c0.v.product || 0)) await t.put('meta', { id: 'counters', v: Object.assign({}, c0.v, { product: auto }) });
      await E.audit.write(t, 'Products imported', 'Product', `${source}: ${sum.added} added, ${sum.updated} updated, ${sum.left + sum.unchanged} left as they were, ${sum.errors} not imported`);
    });
    return sum;
  }

  /** Products from the earlier version of this app, as rows for the same preview. It had no codes or racks, so those stay blank. */
  async function legacyRows() {
    const d = await E.data.readLegacy(); if (!d || !d.products || !d.products.length) return null;
    const area = ((d.meta || []).find(m => m.id === 'settings') || { v: {} }).v.areaUnit === 'sq m' ? 'Sq M' : 'Sq Ft';
    const rows = d.products.filter(p => p.active !== false).map((p, i) => ({ n: i + 1, category: p.category, brand: p.brand || '', name: [p.name, p.thickness ? p.thickness + ' mm' : '', p.size].filter(Boolean).join(' '),
      quantity: String(p.stock ?? 0), unit: p.category === 'Glass' ? area : p.unit || '', rack: '', code: '', purchasePrice: String(p.cost ?? ''), mrp: String(p.rate ?? '') }));
    return { rows, sample: (d.audit || []).some(a => /demo data/i.test(a.detail || '')) };
  }

  /* ---------- writing Excel files ---------- */
  /** columns: [{label, get, type?: 'n', width?}]. Codes and racks are written as text so Excel keeps them intact. */
  function writeSheet(fileName, sheetName, columns, rows, { title } = {}) {
    const cell = (c, r) => { const v = c.get(r); return c.type === 'n' ? (v === '' || v === null || v === undefined ? null : +v) : { t: 's', v: String(v ?? '') }; };
    const ws = XLSX.utils.aoa_to_sheet([...(title || []).map(x => [x]), columns.map(c => c.label), ...rows.map(r => columns.map(c => cell(c, r)))]);
    ws['!cols'] = columns.map(c => ({ wch: c.width || Math.min(48, Math.max(c.label.length, ...rows.slice(0, 200).map(r => String(c.get(r) ?? '').length)) + 2) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    XLSX.writeFile(wb, fileName);
  }
  const productColumns = () => FIELDS.map(f => ({ label: f.label, get: p => (f.key === 'purchasePrice' && !E.auth.can('products.costView') ? '' : f.key === 'name' ? E.products.ownName(p) : f.num && p[f.key] ? (f.money ? U.money : U.qty)(p[f.key]) : p[f.key]), type: f.num ? 'n' : '' }));
  async function exportProducts(rows) {
    E.auth.need('products.export');
    writeSheet(`product-master-${U.isoDate()}.xlsx`, 'Product Master', productColumns(), rows);
    await E.audit.log('Products exported', 'Product', `${rows.length} products to Excel`);
  }
  const template = () => writeSheet('product-master-blank.xlsx', 'Product Master', productColumns(), []);

  E.importer = { KEYS: FIELDS.map(f => f.key), readWorkbook, detect, toRows, check, commit, legacyRows, writeSheet, exportProducts, template };
})(window.ERP);
