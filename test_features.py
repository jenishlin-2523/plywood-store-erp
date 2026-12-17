"""Tests for glass cutting, leftovers, barcodes, raw materials on bills, rough bills, final amounts, purchase orders,
drafts, cancelling and the archive. Numbers 1 to 53 follow section 8 of the second brief. 54 to 58 are in test_server.py.

Works like test_app.py: the real app, in Microsoft Edge, through its own screens. Every record is made up.

    python test_features.py              all tests
    python test_features.py --shots DIR  also save screenshots
    python test_features.py --server     the same tests, with the records on the shared server
"""
import re, sys
import openpyxl
from PIL import Image
from playwright.sync_api import sync_playwright
from test_app import App, TMP, check, errors, flat, pdf_text, results, section, serve, watch, workbook

SERVER = '--server' in sys.argv; CODE, PASS = 'test-setup-code', 'secret123'

BAR, BAR2, NEWBAR = '8901234567894', '8907654321005', '8900000000017'


def size_fill(a, name, text, fraction='', scope='.dialog'):
    """Types a size, and picks the fraction from its list when one is given."""
    a.pg.locator(f'{scope} [data-field="{name}"] .size > input').fill(text)
    if fraction: f = a.pg.locator(f'{scope} [data-field="{name}"] .size input[role=combobox]'); f.click(); f.fill(fraction); f.press('Enter')


def cell_size(a, label, text, fraction=''):
    a.pg.fill(f'#view input[aria-label="{label}"]', text)
    if fraction: f = a.pg.locator(f'#view input[aria-label="{label}, fraction of an inch"]'); f.click(); f.fill(fraction); f.press('Enter')


def last_invoice(a): return a.js('ERP.sales.list()[0]')
def material(a, name): return a.js('n => ERP.production.materials().find(m => m.name === n)', name)
def patch(a, code, **more): a.js('async ([c, m]) => { const p = ERP.products.findByCode(c); await ERP.products.update(p.id, Object.assign({}, p, { barcodes: ERP.barcodes.of(p.id) }, m), {}) }', [code, more])
def saved(a): a.pg.wait_for_selector('.dialog .paper', timeout=8000); t = a.pg.inner_text('.dialog .paper'); a.close(); return t


@section
def setup(a):
    a.pg.wait_for_selector('#login [data-field=company]')
    a.js('''async () => { await ERP.auth.setup({ name: "Test Admin", username: "admin", pass: "secret123", code: "test-setup-code" }); await ERP.settings.saveCompany({ name: "Northwind Test Glass", stateCode: "33", gstin: "33ABCDE1234F1Z5", phone: "044 1234 5678" }, {});
      await ERP.tax.saveRates({ enabled: true, mrpInclusive: true, defaultRateId: "g18", rates: [{ id: "g18", name: "GST 18", rate: 18, active: true }, { id: "g5", name: "GST 5", rate: 5, active: true }] }) }''')
    a.pg.reload(); a.pg.wait_for_selector('#pageTitle')


# ---------------------------------------------------------------- 1 to 7, 19: product master
@section
def products(a):
    a.go('products/new')
    for k, v in dict(category='Glass', brand='Delta', name='Clear Glass', quantity='500', unit='Sq Ft', rack='G-01', code='GLS-5', purchasePrice='40', mrp='70', thickness='5', sellingPrice='65', barcode=BAR, notes='Keep upright.\nFragile edges.').items(): a.fill(k, v)
    m = a.pg.locator('[data-field=measurement] .m-part')
    for i, n in enumerate(['72', '48']):
        m.nth(i).locator('input').first.fill(n); u = m.nth(i).locator('input[role=combobox]'); u.click(); u.fill('in'); u.press('Enter')
    a.shot('product-form'); a.act('save'); a.toast(); p = a.product('GLS-5')
    check(1, 'Create a product', p['name'] == 'Clear Glass' and p['quantity'] == 500 and p['measurement'] == '72 in x 48 in' and p['rack'] == 'G-01', str(p))
    a.go(f"products/{p['id']}"); v = a.view(); check(3, 'Product notes are saved and shown on the product', 'Keep upright.' in v and 'Fragile edges.' in v); a.shot('product-detail')
    check(4, 'Thickness is kept as a size with its unit', p['thickness'] == '5 mm' and p['thickMm'] == 5 and 'Thickness' in v, str(p['thickness']))
    a.act('edit'); a.fill('sellingPrice', '66'); a.fill('notes', 'Changed note'); a.act('save'); a.toast(); q = a.product('GLS-5')
    check(2, 'Edit a product', q['sellingPrice'] == 66 and q['notes'] == 'Changed note' and q['quantity'] == 500)
    check(5, 'Cost, selling price and MRP are apart: changing the selling price leaves the cost alone', (q['purchasePrice'], q['sellingPrice'], q['mrp']) == (40, 66, 70), str(q)); patch(a, 'GLS-5', sellingPrice=65)
    check(6, 'A barcode belongs to a product and finds it', a.js('c => ERP.barcodes.find(c).map(x => x.id)', BAR) == [p['id']])
    a.go('products'); a.search(BAR); check('X', 'Products can be searched by barcode', len(a.rows()) == 1 and 'Clear Glass' in a.rows()[0], str(a.rows())); a.search('')
    a.go('products/new'); a.fill('name', 'Second Glass'); a.fill('barcode', BAR); a.act('save'); a.pg.wait_for_timeout(100); e = a.err('barcode'); check(19, 'A barcode cannot be given to two products', 'already belongs to Clear Glass' in e and not a.js('ERP.products.list().some(p => p.name === "Second Glass")'), e)
    a.fill('barcode', ''); a.pg.click('[data-field=barcode] button:has-text("Generate")'); a.pg.wait_for_function('document.querySelector("[data-field=barcode] input").value.length === 13'); g = a.box('barcode').input_value(); a.fill('unit', 'Pcs'); a.act('save'); a.toast()
    check('X', 'A generated barcode is a valid EAN-13 kept for use inside the shop', g.startswith('20') and a.js('c => ERP.barcodes.checkDigit(c.slice(0, 12)) === c[12]', g), g)

    f = workbook('more.xlsx', [['Category', 'Brand', 'Name', 'Quantity', 'Unit', 'Rack', 'Code', 'Purchase price', 'MRP', 'Thickness', 'Selling price', 'Barcode', 'Notes'], ['Plywood', 'Alpha', 'Marine Ply', 50, 'Sheet', 'A-01', 'PLY-18', 1500, 2200, '18 mm', 2000, BAR2, 'Front rows only'], ['Hardware', 'Gamma', 'Soft Hinge', 200, 'Pcs', 'H-11', 'HNG-1', 75, 130, '', '', '', ''], ['Glass', 'Delta', 'Copy of a barcode', 1, 'Pcs', '', 'CPY-1', 1, 2, '', '', BAR, '']])
    a.go('products/import'); a.pg.set_input_files('input[type=file]', str(f)); a.pg.wait_for_selector('#view .import'); heads = a.pg.locator('#view .import thead th').all_inner_texts(); warn = a.view()
    a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("Import finished")'); ply = a.product('PLY-18')
    ok = ply and ply['thickness'] == '18 mm' and ply['sellingPrice'] == 2000 and ply['barcode'] == BAR2 and ply['notes'] == 'Front rows only' and a.product('HNG-1')['sellingPrice'] is None
    csv = TMP / 'plain.csv'; csv.write_text('Category,Brand,Name,Quantity,Unit,Rack,Code,Purchase price,MRP\nGlass,Delta,Mirror Sheet,10,Sheet,G-02,MIR-4,1200,2600\n', 'utf-8')
    a.go('products'); a.go('products/import'); a.pg.set_input_files('input[type=file]', str(csv)); a.pg.wait_for_selector('#view .import'); a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("Import finished")')
    check(7, 'Excel and CSV import, with thickness, selling price, barcode and notes', ok and a.product('MIR-4')['quantity'] == 10 and 'Thickness' in heads and a.js('c => ERP.barcodes.find(c).length', BAR) == 1, f'{heads} {ply}')
    patch(a, 'MIR-4', measurement='72 in x 48 in', thickness='4 mm', sellingPrice=2400)
    a.go('products'); a.combo('Filter by thickness', '18 mm'); check('X', 'Products can be filtered by thickness', len(a.rows()) == 1 and 'Marine Ply' in a.rows()[0], str(a.rows()))
    x = a.download(lambda: a.act('export')); a.clear_combo('Filter by thickness'); rows = list(openpyxl.load_workbook(x).active.iter_rows(values_only=True)); check('X', 'The export carries the new columns', rows[0][10:14] == ('Thickness', 'Selling price', 'Barcode', 'Notes') and any(BAR2 in map(str, r) for r in rows[1:]), str(rows[0]))


# ---------------------------------------------------------------- 8 to 13: stock and raw materials
@section
def stock(a):
    a.go('inventory'); a.act('receive'); a.fill('product', 'Soft Hinge', '.dialog'); a.fill('qty', '30', '.dialog'); a.dialog_ok(); a.toast(); up = a.stock('HNG-1')
    a.act('adjust'); a.fill('product', 'Soft Hinge', '.dialog'); a.fill('qty', '210', '.dialog'); a.fill('reason', 'Physical count correction', '.dialog'); a.dialog_ok(); a.toast(); check(8, 'Stock in and stock out', up == 230 and a.stock('HNG-1') == 210, f"{up} {a.stock('HNG-1')}")
    a.act('defect'); a.fill('product', 'Soft Hinge', '.dialog'); a.fill('qty', '10', '.dialog'); a.fill('note', 'Damaged', '.dialog'); a.dialog_ok(); a.toast(); m = a.js('ERP.stock.moves()[0]'); check(9, 'Damaged stock is taken out with its reason', a.stock('HNG-1') == 200 and m['qty'] == -10 and 'Damaged' in m['note'], str(m))
    a.js('async () => { await ERP.products.create({ category: "Hardware", name: "Rare Handle", quantity: 3, unit: "Pcs", code: "RAR-1", purchasePrice: 10, mrp: 30 }) }'); a.go('inventory'); a.combo('Filter by stock status', 'Low or out'); check(10, 'Low-stock alert: list, message and report', any('Rare Handle' in r for r in a.rows()) and 'Rare Handle' in str(a.js('ERP.reports.run("low-stock", {}).rows.map(r => r.name)')), str(a.rows())); a.combo('Filter by stock status', 'Any stock')

    for d in [dict(name='Silicone Tube', unit='Pcs', quantity='40', rate='100', sellingPrice='150', barcode='8901111111110', code='SIL-1'), dict(name='Aluminium Channel', unit='Meter', quantity='100', rate='90', code='ALU-1')]:
        a.go('materials'); a.act('add')
        for k, v in d.items(): a.fill(k, v, '.dialog')
        a.dialog_ok(); a.toast()
    a.go('materials'); a.act('receive'); a.fill('m', 'Silicone', '.dialog'); a.fill('qty', '10', '.dialog'); a.dialog_ok(); a.toast(); s = material(a, 'Silicone Tube'); check(11, 'Raw material stock, apart from products', s['quantity'] == 50 and s['sellingPrice'] == 150 and a.js('ERP.stock.moves(null, "materials").length') == 3, str(s))


# ---------------------------------------------------------------- 20 to 25, 12, 13: glass cutting and leftovers
@section
def glass(a):
    a.go('glass/new'); a.fill('source', 'Clear Glass'); a.pg.wait_for_timeout(60); size = [a.pg.locator(f'#view [data-field="{k}"] .size > input').input_value() for k in 'wh']
    check('X', 'The sheet size comes from the product', size == ['72', '48'], str(size)); before = a.stock('GLS-5')
    cell_size(a, 'Width of piece 1', '24', '1/2'); cell_size(a, 'Height of piece 1', '36'); a.pg.fill('#view input[aria-label="Number of piece 1"]', '2'); a.pg.click('#view [data-add]'); cell_size(a, 'Width of piece 2', '18'); cell_size(a, 'Height of piece 2', '11 3/8'); a.pg.wait_for_timeout(60)
    r = {k: a.pg.inner_text('#' + k) for k in ['sheets', 'usedArea', 'freeArea', 'keptArea', 'wasteArea', 'takes']}; a.shot('glass-cutting')
    frac = a.js('["1/4","3/8","1/2","5/8","3/4"].map(f => ERP.util.parseSize("10 " + f))'); opts = a.js('ERP.util.FRACTIONS.map(f => f[0]).join(" ")')
    check(20, 'Fractions of an inch: ¼ ⅜ ½ ⅝ ¾ can be picked or typed', frac == [10.25, 10.375, 10.5, 10.625, 10.75] and all(x in opts for x in '¼⅜½⅝¾'), f'{frac} {opts}')
    check(21, 'Several sizes in one cutting, with the area worked out', r['sheets'] == '1' and r['usedArea'] == '13.67 Sq Ft' and r['takes'] == '24 Sq Ft', str(r))
    check(23, 'What is left of the sheet is worked out', r['freeArea'] == '10.33 Sq Ft' and r['keptArea'] == '9.79 Sq Ft' and r['wasteArea'].startswith('0.53'), str(r))
    a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("CUT-")'); c = a.js('ERP.glass.cuts()[0]'); a.shot('glass-cut'); ps = a.js('ERP.glass.pieces()')
    check(22, 'Pieces are counted, kept with their sheet, and the sheet leaves stock', before - a.stock('GLS-5') == 24 and [(x['w'], x['h'], x['qty']) for x in c['pieces']] == [(24.5, 36, 2), (18, 11.375, 1)] and all(p['cutNo'] == c['no'] for p in ps), str(c['pieces']))
    left = [p for p in ps if p['kind'] == 'leftover']; check(24, 'Leftovers are saved with size, thickness and glass', sorted((min(p['w'], p['h']), max(p['w'], p['h'])) for p in left) == [(12, 24.5), (23.5, 47.5)] and all(p['thickness'] == '5 mm' and p['name'] == 'Clear Glass' for p in left), str([(p['w'], p['h']) for p in left]))
    ar = c['area']; check('X', 'No glass is lost: pieces + leftovers + waste = the sheet', abs(ar['used'] + ar['kept'] + ar['waste'] - ar['sheet']) < 0.002, str(ar))
    a.go('glass'); a.pg.fill('#view input[aria-label="Width of at least"]', '40'); a.pg.fill('#view input[aria-label="Height of at least"]', '20'); a.pg.wait_for_timeout(80); n = a.rows(); check(12, 'Leftovers can be listed, filtered and found by size', len(n) == 1 and '47 1/2 x 23 1/2' in n[0], str(n)); a.shot('glass-leftovers')
    a.pg.fill('#view input[aria-label="Width of at least"]', ''); a.pg.fill('#view input[aria-label="Height of at least"]', ''); big = next(p for p in left if p['w'] == 47.5 or p['h'] == 47.5)
    a.go(f"glass/new/{big['id']}"); cell_size(a, 'Width of piece 1', '20'); cell_size(a, 'Height of piece 1', '20'); a.pg.wait_for_timeout(50); a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("CUT-0002")'); now = a.js('ERP.glass.pieces()')
    check(25, 'A leftover is cut again: it is used up, and its own leftovers take its place', not any(p['id'] == big['id'] for p in now) and any(p['cutNo'] == 'CUT-0002' and p['kind'] == 'leftover' for p in now) and before - a.stock('GLS-5') == 24, str([(p['no'], p['size'], p['kind']) for p in now]))
    a.go('glass/new'); a.fill('source', 'Mirror Sheet'); cell_size(a, 'Width of piece 1', '40'); cell_size(a, 'Height of piece 1', '40'); a.pg.fill('#view input[aria-label="Number of piece 1"]', '3'); a.pg.wait_for_timeout(50); takes = a.pg.inner_text('#takes'); a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("CUT-0003")')
    check('X', 'Glass counted in sheets: three large pieces need three sheets', takes == '3 Sheet' and a.stock('MIR-4') == 7, f"{takes} {a.stock('MIR-4')}")
    a.act('cancel'); a.fill('reason', 'Wrong sheet', '.dialog'); a.dialog_ok(); a.toast(); check('X', 'Cancelling a cutting puts the sheets back and takes the pieces away', a.stock('MIR-4') == 10 and not a.js('ERP.glass.pieces().some(p => p.cutNo === "CUT-0003")'))
    a.go('glass/new'); a.fill('source', 'Mirror Sheet'); cell_size(a, 'Width of piece 1', '80'); cell_size(a, 'Height of piece 1', '50'); a.pg.wait_for_timeout(50); t = a.pg.inner_text('#problem'); check('X', 'A piece larger than the sheet is refused', 'larger than the sheet' in t, t); a.act('discard')
    small = next(p for p in now if p['kind'] == 'leftover'); a.go(f"glass/pieces/{small['id']}"); a.act('waste'); a.fill('reason', 'Broken', '.dialog'); a.dialog_ok(); a.toast(); check('X', 'A broken leftover becomes waste and is no longer offered', not any(p['id'] == small['id'] for p in a.js('ERP.glass.pieces()')) and a.js('ERP.glass.moves().some(m => m.cls === "waste" && m.note.includes("Broken"))'))
    a.go('glass/history'); h = a.rows(); t = {x['type'] for x in a.js('ERP.stock.moves()')}; check(13, 'Movement history: products, raw materials, pieces and waste each have their own', len(h) >= 8 and any('Waste' in x for x in h) and 'CUT' in t and a.js('ERP.stock.moves(null, "materials").length') == 3, str(t))
    a.go(f"glass/cuts/{c['id']}"); text, _ = a.printed(lambda: a.act('print')); check('X', 'The cutting sheet prints the sizes and no prices', '24 1/2 x 36 in' in text and 'Window' not in text and '₹' not in text, flat(text)[:200])


# ---------------------------------------------------------------- 14 to 19, 26 to 39: billing
@section
def billing(a):
    a.go('billing'); check('X', 'Billing shows a Scan Barcode button', a.pg.locator('#camera:has-text("Scan Barcode")').is_visible())
    a.pg.focus('#scan'); a.scan(BAR2); a.pg.wait_for_selector('#lines tr[data-key]'); box = a.pg.inner_text('#last'); check(14, 'A scanned barcode adds the product and shows its name, code, stock, unit and price', 'Marine Ply' in box and 'PLY-18' in box and '50 Sheet' in box and '₹2,000.00' in box and 'A-01' in box, box)
    a.scan(BAR2); a.pg.wait_for_timeout(350); a.scan(BAR2); a.pg.wait_for_timeout(120); q = a.pg.input_value('#lines [data-f=qty]'); a.pg.focus('[data-field=phone] input'); a.pg.wait_for_timeout(300); a.scan(BAR2); a.pg.wait_for_timeout(120)
    check(17, 'A USB or Bluetooth scanner works from any field, and one label read twice at once counts once', q == '2' and a.pg.input_value('#lines [data-f=qty]') == '3' and a.pg.input_value('[data-field=phone] input') == '', f"{q} {a.pg.input_value('#lines [data-f=qty]')}")
    a.pg.fill('#scan', 'HNG-1'); a.pg.press('#scan', 'Enter'); a.pg.wait_for_timeout(60); check(18, 'A code can be typed by hand', a.pg.locator('#lines tr[data-key]').count() == 2)
    a.pg.focus('#scan'); a.pg.wait_for_timeout(300); a.scan('8900000000000'); a.pg.wait_for_selector('#last [data-unknown=new]'); t = a.pg.inner_text('#last'); a.shot('unknown-barcode'); check(15, 'An unknown barcode gives a clear message and offers to register or link it', 'No product has the code 8900000000000' in t and a.pg.locator('#last [data-unknown=link]').is_visible(), t)
    a.pg.click('#last [data-unknown=link]'); a.fill('item', 'Soft Hinge', '.dialog'); a.dialog_ok(); a.toast(); a.pg.wait_for_timeout(80); check('X', 'An unknown barcode can be linked to a product, which then goes on the bill', a.js('ERP.barcodes.of(ERP.products.findByCode("HNG-1").id)') == ['8900000000000'] and a.pg.input_value('#lines tr:nth-child(2) [data-f=qty]') == '2')
    a.pg.wait_for_timeout(300); a.pg.focus('#scan'); a.scan('8900000000024'); a.pg.click('#last [data-unknown=new]')
    for k, v in dict(name='New Lock', category='Hardware', unit='Pcs', quantity='5', sellingPrice='250').items(): a.fill(k, v, '.dialog')
    a.dialog_ok(); a.toast(); a.pg.wait_for_timeout(80); check('X', 'An unknown barcode can be registered as a new product during billing', a.pg.locator('#lines tr[data-key]').count() == 3 and a.js('ERP.barcodes.find("8900000000024").length') == 1)
    a.pg.click('#lines tr:has-text("New Lock") [data-rm]')

    a.pg.click('#kinds [data-k=material]')
    def mat(name, n): b = a.pg.locator('#findBox input'); b.click(); b.fill(name); a.pg.wait_for_timeout(40); hint = a.pg.inner_text('.pop .opt.on'); b.press('Enter'); a.pg.wait_for_timeout(60); a.pg.keyboard.type(str(n)); a.pg.keyboard.press('Enter'); a.pg.wait_for_timeout(60); return hint
    hint = mat('Silicone', 4); mat('Alumin', 10); rows = a.pg.locator('#lines tr').all_inner_texts()
    check(30, 'Several raw materials on the same bill, found by name, with code, stock and rate', len(rows) == 4 and 'SIL-1' in hint and '50 Pcs' in hint and '₹150.00' in hint and 'Raw material' in rows[2] and 'At cost' in rows[3], f'{hint} {rows}')
    a.pg.click('#kinds [data-k=piece]'); b = a.pg.locator('#findBox input'); b.click(); b.fill('24 1/2 x 36'); b.press('Enter'); a.pg.wait_for_timeout(80); check('X', 'Cut glass goes on the bill with its size', '24 1/2 x 36 in' in a.pg.inner_text('#lines tr:last-child'), a.pg.inner_text('#lines tr:last-child'))
    a.pg.click('#kinds [data-k=product]'); a.pg.focus('#scan'); a.scan(BAR); a.pg.wait_for_selector('.dialog [data-field=w]'); size_fill(a, 'w', '24', '3/8'); size_fill(a, 'h', '36 1/2'); a.fill('pcs', '3', '.dialog'); out = a.pg.inner_text('.dialog .note'); a.shot('glass-size'); a.dialog_ok(); a.pg.wait_for_timeout(80)
    check('X', 'Glass is billed from width x height with fractions: 24 3/8 x 36 1/2 in x 3 = 18.54 Sq Ft', '18.54 Sq Ft' in out and '₹1,205.10' in out and '24 3/8 x 36 1/2 in' in out, out)
    a.pg.fill('#lines tr:has-text("Soft Hinge") [data-f=qty]', '10'); a.pg.keyboard.press('Enter'); a.pg.fill('#lines tr:has-text("Soft Hinge") [data-f=price]', '120'); a.pg.keyboard.press('Enter'); a.pg.wait_for_timeout(60)
    amounts = {k: a.pg.inner_text(f'#lines tr:has-text("{k}") [data-amt]') for k in ['Marine Ply', 'Soft Hinge', 'Silicone', 'Aluminium']}; check(32, 'Quantity and rate can be changed on the bill, and the amount follows', amounts == {'Marine Ply': '6,000.00', 'Soft Hinge': '1,200.00', 'Silicone': '600.00', 'Aluminium': '900.00'}, str(amounts))
    check(29, 'Several products on one bill', a.pg.locator('#lines tr[data-key]').count() == 6); check(31, 'Scanning works together with everything else on the bill', 'Clear Glass' in a.pg.inner_text('#lines') and 'Marine Ply' in a.pg.inner_text('#lines'))
    total = a.pg.inner_text('#total'); check('X', 'Subtotal: 6,000 + 1,200 + 600 + 900 + 398.45 + 1,205.10, rounded to the rupee', total == '₹10,304.00', total)
    a.fill('final', '10000'); a.fill('why', 'Agreed with the customer'); a.pg.wait_for_timeout(50); auto, adj, total = a.pg.inner_text('#autoTotal'), a.pg.inner_text('#adjust'), a.pg.inner_text('#total'); a.shot('billing')
    check(33, 'A final amount can be agreed: the difference is worked out and the rates stay', auto == '₹10,304.00' and adj == '−₹304.00' and total == '₹10,000.00' and a.pg.input_value('#lines tr:has-text("Soft Hinge") [data-f=price]') == '120', f'{auto} {adj} {total}')
    was = {'ply': a.stock('PLY-18'), 'hng': a.stock('HNG-1'), 'gls': a.stock('GLS-5'), 'sil': material(a, 'Silicone Tube')['quantity'], 'alu': material(a, 'Aluminium Channel')['quantity']}
    a.act('save'); paper = saved(a); inv = last_invoice(a); t = inv['totals']
    now = {'ply': a.stock('PLY-18'), 'hng': a.stock('HNG-1'), 'gls': a.stock('GLS-5'), 'sil': material(a, 'Silicone Tube')['quantity'], 'alu': material(a, 'Aluminium Channel')['quantity']}; gone = {k: round(was[k] - now[k], 3) for k in was}
    check(34, 'A confirmed bill takes every line out of the right stock', gone == {'ply': 3, 'hng': 10, 'gls': 18.54, 'sil': 4, 'alu': 10} and a.js('ERP.glass.pieces().find(p => p.no === "GL-0001").qty') == 1, str(gone))
    check(26, 'A regular bill is saved with its number, items and payment', inv['no'] == 'INV-0001' and len(inv['lines']) == 6 and inv['paid'] == 10000 and inv['mode'] == 'Cash', str(t))
    check(27, 'GST bill: the tax is worked out on what is charged', inv['taxOn'] and abs(t['taxable'] + t['tax'] + t['round'] - 10000) < 0.005 and t['cgst'] == t['sgst'] and abs(t['tax'] - 10000 * 18 / 118) < 0.1 and 'CGST' in paper, str(t))
    a.go(f"sales/{inv['id']}"); text, r = a.printed(lambda: a.act('print')); pdf = pdf_text(a.download(lambda: a.act('pdf'))); leaks = [x for x in ['G-01', 'A-01', 'H-11', 'Rack', 'HNG-1', 'PLY-18', 'SIL-1', 'Keep upright', '1,500.00'] if x in text + pdf]
    check(39, 'The bill prints with sizes, calculated total, adjustment and final amount, and without rack, code or cost', all('24 3/8 x 36 1/2 in, 3 pieces' in flat(x) and '₹10,304.00' in x and '₹10,000.00' in x and 'Further discount' in x for x in (text, pdf)) and not leaks, f'{leaks} {flat(pdf)[:400]}'); a.shot('invoice')
    log = a.js('ERP.data.list("audit").filter(x => x.action === "Final amount changed").map(x => x.detail)'); check('X', 'The change of the final amount is in the audit log', len(log) == 1 and '₹10,304.00 to ₹10,000.00' in log[0], str(log))

    a.go('billing'); a.pg.focus('#scan'); a.scan('HNG-1'); a.pg.wait_for_selector('#lines tr[data-key]'); a.pg.click('#taxMode [data-t=none]'); a.act('save'); paper = saved(a); plain = last_invoice(a)
    check(28, 'A bill without GST has no tax on it, on screen or on paper', not plain['taxOn'] and plain['totals']['tax'] == 0 and plain['totals']['total'] == 130 and 'CGST' not in paper and 'GST' not in re.sub('GSTIN', '', paper), flat(paper))
    a.js('async () => { const t = ERP.tax.cfg(); await ERP.tax.saveRates(Object.assign({}, t, { rates: t.rates.map(r => Object.assign({}, r, r.id === "g18" ? { rate: 28 } : {})) })) }'); same = a.js('i => ERP.data.get("invoices", i)', inv['id']); check('X', 'Changing the GST settings leaves saved bills as they were', same['totals'] == t and a.js('i => ERP.data.get("invoices", i).taxOn', plain['id']) is False)
    a.js('async () => { const t = ERP.tax.cfg(); await ERP.tax.saveRates(Object.assign({}, t, { rates: t.rates.map(r => Object.assign({}, r, r.id === "g18" ? { rate: 18 } : {})) })) }')

    r = a.js('''async () => { const m = ERP.production.materials().find(x => x.name === "Silicone Tube"), L = q => ({ kind: "material", materialId: m.id, qty: q, price: 150 }), left = () => ERP.production.material(m.id).quantity, a = left(); let msg = "";
      await ERP.sales.createInvoice({ lines: [L(3), L(4)], mode: "Cash" }); const b = left(); try { await ERP.sales.createInvoice({ lines: [L(30), L(30)], mode: "Cash" }) } catch (e) { msg = e.message } return [a - b, b - left(), msg, ERP.stock.moves(null, "materials").filter(x => x.type === "SALE").length] }''')
    check('X', 'The same raw material on two lines is taken out for both; too much of it in all is refused as a whole', r[0] == 7 and r[1] == 0 and ('can be billed' in r[2] or 'in stock' in r[2]), str(r))


@section
def drafts_and_changes(a):
    s0 = a.stock('PLY-18'); a.go('billing'); a.pg.focus('#scan'); a.scan(BAR2); a.pg.wait_for_selector('#lines tr[data-key]'); a.fill('name', 'Draft Person'); a.act('draft'); a.toast(); n = a.js('[ERP.sales.drafts().length, ERP.sales.list().length]')
    ok = a.stock('PLY-18') == s0 and n[0] == 1 and a.pg.locator('#lines tr[data-key]').count() == 0; a.go('billing/drafts'); a.shot('drafts'); a.pg.click('#view [data-open]'); a.pg.wait_for_selector('#lines tr[data-key]'); who = a.box('name').input_value(); a.act('save'); saved(a)
    check(35, 'A draft keeps the bill without touching stock, and is used up when it is billed', ok and who == 'Draft Person' and a.stock('PLY-18') == s0 - 1 and a.js('ERP.sales.drafts().length') == 0 and a.js('ERP.sales.list().length') == n[1] + 1, f'{n} {who}')

    inv = last_invoice(a); a.go(f"sales/{inv['id']}"); a.act('change'); a.pg.wait_for_selector('#changing'); a.pg.fill('#lines [data-f=qty]', '4'); a.pg.keyboard.press('Enter'); a.fill('why', 'Wrong quantity', '#changing'); a.act('save'); a.yes(); a.pg.wait_for_selector('.dialog .paper'); a.close(); new = last_invoice(a); was = a.js('i => ERP.data.get("invoices", i)', inv['id'])
    check('X', 'Changing a saved bill makes a new one in its place and corrects stock by the difference', a.stock('PLY-18') == s0 - 4 and was['cancelledAt'] and was['replacedBy']['no'] == new['no'] and new['replaces']['no'] == inv['no'] and new['paid'] == 8000 and was['paid'] == 0, f"{a.stock('PLY-18')} {s0} {new['paid']}")
    full = a.js('ERP.data.list("invoices").find(i => i.no === "INV-0001")'); before = (a.stock('HNG-1'), a.stock('GLS-5'), material(a, 'Silicone Tube')['quantity'], material(a, 'Aluminium Channel')['quantity']); a.go(f"sales/{full['id']}"); a.act('cancel'); a.fill('reason', 'Order withdrawn', '.dialog'); a.fill('refundMode', 'Cash', '.dialog'); a.shot('cancel-bill'); a.dialog_ok(); a.toast(); a.pg.wait_for_timeout(80)
    now = (a.stock('HNG-1'), a.stock('GLS-5'), material(a, 'Silicone Tube')['quantity'], material(a, 'Aluminium Channel')['quantity']); d = tuple(round(x - y, 3) for x, y in zip(now, before)); text = a.pg.inner_text('#paper'); i = a.js('i => ERP.data.get("invoices", i)', full['id'])
    check(38, 'Cancelling a bill puts everything back, keeps the bill marked as cancelled, and pays the money back', d == (10, 18.54, 4, 10) and a.js('ERP.glass.pieces().find(p => p.no === "GL-0001").qty') == 2 and 'CANCELLED' in text and i['refunded'] == 10000 and a.js('i => ERP.sales.balance(ERP.data.get("invoices", i))', full['id']) == 0, f'{d} {text[:80]}')
    m = a.js('async i => { try { await ERP.sales.cancelInvoice(i, {}); return "done twice" } catch (e) { return e.message } }', full['id']); check('X', 'A bill cannot be cancelled twice', 'already cancelled' in m, m)


# ---------------------------------------------------------------- 36, 37: rough bills
@section
def rough(a):
    snap = lambda: a.js('''() => JSON.stringify([ERP.products.list().map(p => p.quantity), ERP.production.materials().map(m => m.quantity), ERP.glass.pieces().map(p => p.qty), ["invoices", "payments", "moves", "materialMoves", "pieceMoves", "customers"].map(s => ERP.data.count(s)), ERP.reports.available().map(r => [r.id, ERP.reports.run(r.id, {}).rows])])''')
    before = snap(); a.go('rough'); a.pg.click('#view [data-set]'); a.fill('next', 'r0ugh', '.dialog'); a.fill('again', 'r0ugh', '.dialog'); a.dialog_ok(); a.toast(); a.act('lock'); a.pg.wait_for_selector('#unlock'); a.fill('pass', 'nope'); a.pg.click('#unlock'); t = a.toast(); hidden = a.js('ERP.rough.list().length') == 0 and not a.pg.locator('#pageHead [data-act=add]').count(); a.fill('pass', 'r0ugh'); a.pg.click('#unlock'); a.pg.wait_for_selector('#pageHead [data-act=add]')
    check('X', 'Rough bills are behind their own password', 'Wrong password' in t and hidden, t)
    a.act('add'); a.fill('name', 'Rough Person'); a.pg.locator('#view tr[data-i="0"] input[role=combobox]').first.click(); a.pg.keyboard.type('Hand-made cabinet'); a.pg.keyboard.press('Tab'); a.pg.fill('#view tr[data-i="0"] [data-f=detail]', 'Teak finish'); a.pg.fill('#view tr[data-i="0"] [data-f=qty]', '2'); a.pg.fill('#view tr[data-i="0"] [data-f=rate]', '1500')
    a.pg.click('#view [data-add]'); a.pg.locator('#view tr[data-i="1"] input[role=combobox]').first.click(); a.pg.keyboard.type('Glass top'); a.pg.keyboard.press('Tab'); a.pg.click('#view tr[data-i="1"] [data-size]'); size_fill(a, 'w', '24', '1/4'); size_fill(a, 'h', '36'); a.dialog_ok(); a.pg.fill('#view tr[data-i="1"] [data-f=rate]', '100'); a.pg.wait_for_timeout(50)
    sub = a.pg.inner_text('#roughSub'); a.pg.fill('#view [data-field=final] input', '3500'); a.pg.wait_for_timeout(50); tot = a.pg.inner_text('#roughTotal'); a.shot('rough-edit'); a.act('save'); a.toast(); b = a.js('ERP.rough.list()[0]'); text, _ = a.printed(lambda: a.act('print')); pdf = pdf_text(a.download(lambda: a.act('pdf'))); a.shot('rough-bill')
    check(36, 'A rough bill takes any item by hand, adds up, and every print says what it is', sub == '₹3,606.00' and tot == '₹3,500.00' and b['no'] == 'RB-0001' and all('Rough Bill / Dummy Bill' in x and 'Not a tax invoice' in x and 'Hand-made cabinet' in x and '₹3,500.00' in x for x in (text, pdf)), f'{sub} {tot} {flat(pdf)[:300]}')
    a.act('edit'); a.pg.click('#view tr[data-i="0"] [data-rm]'); a.pg.fill('#view [data-field=final] input', ''); a.act('save'); a.toast(); e = a.js('ERP.rough.list()[0]'); after = snap()
    check(37, 'Rough bills change no stock, sales, GST or report, also after editing', before == after and len(e['lines']) == 1 and e['totals']['total'] == 606, f"{e['totals']}"); a.act('lock'); a.pg.wait_for_selector('#unlock')


# ---------------------------------------------------------------- 40 to 44: purchase orders
@section
def purchase_orders(a):
    a.js('async () => { await ERP.parties.save("suppliers", null, { name: "Test Supplier", active: true, stateCode: "33" }) }'); a.go('purchases/orders/new'); a.fill('supplier', 'Test Supplier'); a.fill('expected', '31-12-2030'); a.fill('ref', 'QT-77')
    def line(i, name, qty, price): a.pg.locator(f'#view tr[data-i="{i}"] input[role=combobox]').first.click(); a.pg.keyboard.type(name); a.pg.keyboard.press('Enter'); a.pg.fill(f'#view tr[data-i="{i}"] [data-f=qty]', str(qty)); a.pg.fill(f'#view tr[data-i="{i}"] [data-f=price]', str(price))
    line(0, 'Marine Ply', 20, 1400); a.pg.click('#view [data-add]'); line(1, 'Soft Hinge', 100, 70); a.pg.click('#view [data-charge]'); c = a.pg.locator('#view .charge input'); c.nth(0).fill('Transport'); c.nth(0).press('Tab'); a.pg.fill('#view .charge [data-a]', '500'); a.pg.wait_for_timeout(50); total = a.pg.inner_text('#docTotal'); a.shot('purchase-order'); a.act('save'); a.toast(); po = a.js('ERP.purchases.orders()[0]')
    check(40, 'A purchase order has supplier, number, dates, items, rates, GST, charges and total', total == '₹41,800.00' and po['no'] == 'PO-0001' and po['ref'] == 'QT-77' and po['expected'] == '2030-12-31' and po['totals']['charges'] == 500 and po['status'] == 'open', f"{total} {po['totals']}")
    s = (a.stock('PLY-18'), a.stock('HNG-1')); a.act('receive'); a.pg.wait_for_selector('#view .lines'); a.pg.fill('#view tr[data-i="0"] [data-f=qty]', '12'); a.pg.fill('#view tr[data-i="1"] [data-f=qty]', '0'); a.fill('billNo', 'SB-9'); a.act('save'); a.toast(); get = lambda: a.js('i => ERP.data.get("purchaseOrders", i)', po['id'])
    check(42, 'Receiving a part raises stock by that part and does not complete the order', a.stock('PLY-18') == s[0] + 12 and a.stock('HNG-1') == s[1] and get()['status'] == 'part', get()['status'])
    a.go('purchases/pending'); r = a.rows(); a.shot('pending'); rep = a.js('ERP.reports.run("po-pending", {}).rows.map(x => [x.name, x.ordered, x.received, x.pending])'); check(43, 'Ordered, received and pending are shown apart', len(r) == 2 and any('Marine Ply' in x and '20' in x and '12' in x and '8' in x for x in r) and sorted(rep) == [['Marine Ply', 20, 12, 8], ['Soft Hinge', 100, 0, 100]], f'{r} {rep}')
    a.go(f"purchases/orders/{po['id']}"); a.act('receive'); a.pg.wait_for_selector('#view .lines'); a.fill('billNo', 'SB-10'); a.act('save'); a.toast(); o = get(); check(41, 'Receiving the rest completes the order', o['status'] == 'received' and all(l['received'] == l['qty'] for l in o['lines']) and not a.js('ERP.purchases.pending().length'), o['status'])
    g = a.js('ERP.purchases.receipts()'); check(44, 'Stock matches what was received, and the charge is billed once', a.stock('PLY-18') == s[0] + 20 and a.stock('HNG-1') == s[1] + 100 and sum(x['totals'].get('charges', 0) for x in g) == 500 and abs(sum(x['totals']['total'] for x in g) - 41800) < 0.02, str([x['totals'] for x in g]))
    a.go(f"products/{a.product('PLY-18')['id']}"); v = a.view(); check('X', 'The product shows its purchase history, with supplier and rate', 'Purchase history' in v and 'SB-9' in v and 'Test Supplier' in v); a.go(f"purchases/orders/{po['id']}"); text = pdf_text(a.download(lambda: a.act('pdf'))); check('X', 'The printed order shows the charge and the supplier reference', 'Transport' in text and 'QT-77' in text and '₹41,800.00' in text, flat(text)[:300])
    a.js('async s => { const p = ERP.products.findByCode("MIR-4"); await ERP.purchases.saveOrder(null, { supplierId: s, date: ERP.util.isoDate(), lines: [{ productId: p.id, qty: 5, price: 1200, taxRate: 18 }], note: "" }) }', po['supplierId'])


# ---------------------------------------------------------------- 45 to 49: reports
@section
def reports(a):
    R = lambda i, f=None: a.js('([i, f]) => ERP.reports.run(i, f)', [i, f or {}])
    live = a.js('ERP.data.list("invoices").filter(i => !i.cancelledAt)'); s = R('sales'); check(45, 'Sales report equals the live bills; cancelled ones are left out and named', abs(sum(r['total'] for r in s['rows']) - sum(i['totals']['total'] for i in live)) < 0.01 and len(s['rows']) == len(live) and 'cancelled' in s['note'], s['note'])
    k = R('sales', {'billType': 'Without GST'})['rows']; check('X', 'The sales report can show only bills without GST', [r['total'] for r in k] == [130], str(k))
    p = R('purchases'); check(46, 'Purchase report equals the goods receipts, with charges', abs(sum(r['total'] for r in p['rows']) - 41800) < 0.02 and sum(r['charges'] for r in p['rows']) == 500, str(p['rows'])); items = R('purchase-items')['rows']; check('X', 'Purchases by product, with the lowest, highest and last rate', any(r['name'] == 'Marine Ply' and r['q'] == 20 and r['last'] == 1400 for r in items), str(items))
    g = R('gst'); tax = sum(r['tax'] for r in g['rows'] if r['type'] == 'Sales'); want = sum(i['totals']['tax'] for i in live if i['taxOn']); check(47, 'GST report equals the tax on live GST bills, and names the sales without GST', abs(tax - want) < 0.02 and ['Sales billed without GST', '₹130.00'] in g['summary'], f"{tax} {want} {g['summary']}")
    t = {r['type']: r for r in R('stock-types')['rows']}; q = a.js('ERP.products.list().reduce((x, p) => x + p.quantity, 0)'); check(48, 'Stock reports tell finished products, raw materials, cut glass, leftovers and waste apart', len(t) == 5 and abs(t['Finished products']['q'] - q) < 0.01 and t['Unusable glass waste so far']['q'] > 0, str(t))
    m = {r['name']: r for r in R('materials')['rows']}; mv = R('material-moves')['rows']; check(49, 'Raw material stock and movement reports', m['Silicone Tube']['quantity'] == material(a, 'Silicone Tube')['quantity'] and any(r['out'] == 4 for r in mv) and any(r['in'] == 4 for r in mv), str(m.get('Silicone Tube')))
    sold = R('sales-items', {'itemType': 'Raw material'})['rows']; check('X', 'Sales by item can show only raw materials', [r['name'] for r in sold] == ['Silicone Tube'] and sold[0]['q'] == 7, str(sold))
    bad = []
    for rid, name in a.js('ERP.reports.available().map(r => [r.id, r.name])'):
        a.go(f'reports/{rid}')
        if a.title() != name or any(x in a.view() for x in ('undefined', 'NaN')): bad.append(rid); continue
        if a.pg.locator('#view tbody tr[data-id]').count() and name not in pdf_text(a.download(lambda: a.act('pdf'))): bad.append((rid, 'pdf'))
    check('X', 'Every report opens, and downloads as a PDF', not bad, str(bad))
    n = a.js('[ERP.reports.run("glass-cutting", {}).rows.length, ERP.reports.run("leftovers", {}).rows.length]'); check('X', 'Glass reports have rows: cuttings without the cancelled one, and pieces in stock', n[0] == 2 and n[1] == a.js('ERP.glass.pieces().length'), str(n))


# ---------------------------------------------------------------- 50, 51: archive, permissions, audit
@section
def archive(a):
    a.js('''async () => { const p = ERP.products.findByCode("HNG-1"), L = [{ productId: p.id, qty: 1, price: 130 }], c = await ERP.parties.save("customers", null, { name: "Owes Money", active: true }), ids = [(await ERP.sales.createInvoice({ lines: L, mode: "Cash", customerName: "Old Buyer" })).id, (await ERP.sales.createInvoice({ lines: L, mode: "Credit", customerId: c.id })).id];
      const b = JSON.parse((await ERP.backup.create()).text), ago = 130 * 864e5; for (const x of [...b.data.invoices.filter(i => ids.includes(i.id)), ...b.data.payments.filter(y => ids.includes(y.refId))]) { x.at -= ago; x.date = ERP.util.isoDate(x.at) } await ERP.backup.restore(b) }''')      # dated back through a backup, which also tests restoring one
    old, due = [a.js('n => ERP.data.list("invoices").find(i => i.customer.name === n)', n) for n in ('Old Buyer', 'Owes Money')]; count = a.js('ERP.data.count("invoices")'); sum0 = a.js('ERP.reports.run("sales", {}).rows.length')
    a.go('archive'); v = a.view(); a.shot('archive'); a.act('run'); msg = a.pg.inner_text('.confirm'); a.yes(); a.toast(); now = lambda i: a.js('i => ERP.data.get("invoices", i)', i['id'])
    ok = now(old).get('archivedAt') and not now(due).get('archivedAt') and not a.js('ERP.data.list("invoices").some(i => i.archivedAt && i.date > ERP.archive.cutoff())') and a.js('ERP.data.count("invoices")') == count and 'Nothing is deleted' in msg
    a.go('sales'); a.combo('Period', 'All dates'); hidden = not any(old['no'] in r for r in a.rows()); a.pg.check('#view .tick input'); shown = any(old['no'] in r for r in a.rows()); a.go(f"sales/{old['id']}"); note = a.pg.inner_text('[data-archived]')
    check(50, 'Finished records older than three months are archived, not deleted: out of daily lists, still open to authorised users and in reports', ok and hidden and shown and 'Archived on' in note and a.js('ERP.reports.run("sales", {}).rows.length') == sum0, f'{bool(ok)} {hidden} {shown} {note}')
    a.pg.click('[data-archived] button'); a.yes(); a.toast(); check('X', 'An archived record can be brought back', not now(old).get('archivedAt')); a.js('async () => { await ERP.archive.run() }')
    a.go('settings/archive'); a.fill('months', '6'); a.act('save'); a.toast(); check('X', 'The archive period can be changed', a.js('ERP.settings.get("archive").months') == 6 and a.js('ERP.archive.cutoff() === ERP.util.addMonths(ERP.util.isoDate(), -6)'))


@section
def access(a):
    a.js('async () => { await ERP.auth.saveUser(null, { name: "Sales Person", username: "sales1", pass: "sales123", roleId: "sales-staff", active: true }) }'); inv = a.js('ERP.sales.live()[0]'); a.logout(); a.login('sales1', 'sales123'); a.pg.wait_for_function('document.getElementById("meName").textContent === "Sales Person"')
    menu = a.pg.locator('#nav a span').all_inner_texts(); a.go('billing'); a.pg.focus('#scan'); a.scan('HNG-1'); a.pg.wait_for_selector('#lines tr[data-key]'); no_final = not a.pg.locator('[data-field=final]').is_visible()
    raw = a.js('''async inv => { const p = ERP.products.findByCode("HNG-1"), r = []; for (const f of [() => ERP.sales.createInvoice({ lines: [{ productId: p.id, qty: 1, price: 130 }], mode: "Cash", finalTotal: 100 }), () => ERP.sales.cancelInvoice(inv, {}), () => ERP.rough.unlock("r0ugh"), () => ERP.archive.run(), () => ERP.barcodes.add({ code: "1", itemId: p.id })]) { try { await f(); r.push("allowed") } catch (e) { r.push(e.message) } } return r }''', inv['id'])
    a.act('discard'); a.yes(); a.logout(); a.login('admin', PASS); a.pg.wait_for_function('document.getElementById("meName").textContent === "Test Admin"'); acts = set(a.js('ERP.data.list("audit").map(x => x.action)')); need = {'Glass cut', 'Cutting cancelled', 'Bill saved', 'Bill cancelled', 'Bill changed', 'Final amount changed', 'Draft bill saved', 'Rough bill saved', 'Records archived', 'Barcode added', 'Product changed'}
    check(51, 'Staff cannot change final amounts, cancel bills, open rough bills or archive; every such step is in the audit log', 'Rough bills' not in menu and 'Archive' not in menu and no_final and all('does not allow' in x or 'Your role' in x for x in raw) and need <= acts, f'{menu} {raw} missing {need - acts}')


# ---------------------------------------------------------------- 16: the camera, with a made-up video of a label
def camera(a, p):
    """Draws a real label with the app, films it, and lets Edge use the film as its camera."""
    pg = a.pg; svg = a.js('c => ERP.labels.svg(c)', NEWBAR); page = pg.context.new_page(); page.set_content(f'<body style="margin:0;background:#fff"><div style="width:440px;height:190px">{svg.replace("<svg ", "<svg style=width:100%;height:100% ")}</div>'); page.screenshot(path=str(TMP / 'label.png'), clip={'x': 0, 'y': 0, 'width': 440, 'height': 190}); page.close()
    im = Image.new('RGB', (640, 480), '#cfd3d6'); im.paste(Image.open(TMP / 'label.png'), (100, 145)); y = im.convert('YCbCr').split()[0].tobytes(); film = TMP / 'label.y4m'
    with open(film, 'wb') as f:
        f.write(b'YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n')
        for _ in range(10): f.write(b'FRAME\n' + y + b'\x80' * (640 * 480 // 2))
    b = p.chromium.launch(channel='msedge', args=['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', f'--use-file-for-fake-video-capture={film}'])
    c = b.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True, permissions=['camera']); g = c.new_page(); watch(g); P = App(g, a.url); g.goto(a.url); g.wait_for_selector('#login'); (P.login('admin', PASS) if SERVER else (P.js('async () => { await ERP.auth.setup({ name: "Phone", username: "phone", pass: "phone1234" }) }'), g.reload())); g.wait_for_selector('#pageTitle')
    P.go('billing'); g.click('#camera'); g.wait_for_selector('.cam [data-unknown=new]', timeout=25000); t = g.inner_text('.cam [data-scan-result]'); P.shot('camera-unknown'); g.click('.cam [data-unknown=new]'); top = g.locator('.modal').last
    for k, v in dict(name='Phone Item', unit='Pcs', quantity='9', sellingPrice='99').items():
        i = top.locator(f'[data-field="{k}"] input').first; i.fill(v); k == 'unit' and i.press('Enter')
    top.locator('[data-ok]').click(); g.wait_for_selector('#lines tr[data-key]', state='attached', timeout=8000); g.wait_for_timeout(1500); r = g.inner_text('.cam [data-scan-result]'); P.shot('camera'); g.locator('.dialog [data-x]').last.click(); n = g.input_value('#lines [data-f=qty]')
    check(16, 'A phone camera reads the label the app printed, finds or registers the product and puts it on the bill once', NEWBAR in t and 'Phone Item' in r and '₹99.00' in r and n == '1' and P.js('!window.ZXing || true'), f'{t} {r} {n}')
    g.wait_for_timeout(200); off = P.js('![...document.querySelectorAll("video")].some(v => v.srcObject)'); check('X', 'The camera is switched off when the window closes', off); b.close()


ROUTES = ['billing', 'billing/drafts', 'glass', 'glass/new', 'glass/cuts', 'glass/history', 'rough', 'archive', 'inventory/types', 'purchases/pending', 'products', 'products/new', 'purchases/orders/new', 'settings/glass', 'settings/rough', 'settings/archive', 'settings/billing', 'settings/product', 'materials', 'sales', 'reports/leftovers', 'reports/sales']


def screens(a, browser):
    """Every new page at two sizes: nothing cut off, nothing sideways."""
    ids = a.js('({ cut: ERP.glass.cuts()[0].id, piece: ERP.glass.pieces()[0].id, inv: ERP.sales.list()[0].id })'); every = ROUTES + [f"glass/cuts/{ids['cut']}", f"glass/pieces/{ids['piece']}", f"glass/new/{ids['piece']}", f"sales/{ids['inv']}"]
    look = '() => document.documentElement.scrollWidth > innerWidth + 1 || document.getElementById("view").scrollWidth > document.getElementById("view").clientWidth + 1'
    for no, name, w, h in [(52, 'desktop', 1366, 768), (53, 'phone', 390, 844)]:
        a.pg.set_viewport_size({'width': w, 'height': h}); bad = []
        for r in every:
            a.go(r); a.pg.wait_for_timeout(40)
            if a.js(look) or a.title() in ('No access', 'This page could not be opened'): bad.append(r)
            if no == 53 and r in ('billing', 'glass/new', 'glass', 'sales'): a.shot('m-' + r.replace('/', '-'))
        a.go('billing'); a.pg.focus('#scan'); a.scan(BAR); a.pg.wait_for_selector('.dialog [data-field=w]'); a.js('document.querySelector(".dialog").scrollWidth > innerWidth') and bad.append('size dialog'); no == 53 and a.shot('m-size'); a.close()
        check(no, f'Every new screen fits on a {name}', not bad, str(bad))
    a.pg.set_viewport_size({'width': 1366, 'height': 768})


def main():
    if SERVER: from test_server import Server; server = Server(CODE); url = server.url
    else: server, url = serve()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge'); ctx = browser.new_context(viewport={'width': 1366, 'height': 768}, accept_downloads=True); ctx.add_init_script('window.print = () => { window.__prints = (window.__prints || 0) + 1 }')
        pg = ctx.new_page(); watch(pg); pg.goto(url); a = App(pg, url)
        for t in [setup, products, stock, glass, billing, drafts_and_changes, rough, purchase_orders, reports, archive, access]: print(f'\n-- {t.__name__}'); t(a)
        for t, x in [(screens, browser), (camera, p)]:
            print(f'\n-- {t.__name__}')
            try: t(a, x)
            except Exception as e: check('!!', f'{t.__name__} stopped early', False, str(e)[:600])
        bad = [e for e in errors if not (SERVER and 'status of 400' in str(e))]; check('X', 'No script errors in any page', not bad, str(bad[:5])); browser.close()
    server.shutdown(); bad = [r for r in results if not r[2]]; done = {int(r[0]) for r in results if r[0].isdigit()}; missing = sorted(set(range(1, 54)) - done)
    print(f'\n{len(results) - len(bad)} of {len(results)} passed. Numbered tests run: {len(done)} of 53.' + (f' NOT RUN: {missing}' if missing else ''))
    for r in bad: print('FAILED', r[0], r[1], '|', r[3][:700])
    sys.exit(1 if bad or missing else 0)


if __name__ == '__main__': main()
