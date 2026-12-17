"""Tests for viewing, editing and deleting raw materials, and for converting area units. Numbers 1 to 18 follow section 7 of
the third brief. "X" tests are extra.

Works like test_features.py: the real app, in Microsoft Edge, through its own screens. Every record is made up.

    python test_units.py              all tests
    python test_units.py --shots DIR  also save screenshots
    python test_units.py --server     the same tests, with the records on the shared server
"""
import json, re, sqlite3, sys
import openpyxl
from playwright.sync_api import sync_playwright
from test_app import App, TMP, check, errors, flat, results, section, serve, watch

SERVER = '--server' in sys.argv; CODE, PASS = 'test-setup-code', 'secret123'
K = 0.09290304                                             # square metres in one square foot, exactly
BAR, BAR2, TAKEN = '8901111111110', '8902222222227', '8903333333334'
near = lambda a, b, by=1e-6: a is not None and b is not None and abs(a - b) <= by
SRV = None


# ---------------------------------------------------------------- helpers
def material(a, name): return a.js('n => ERP.production.materials().find(m => m.name === n) || null', name)
def mats(a, name): return a.js('n => ERP.data.list("materialMoves").filter(m => m.itemId === (ERP.data.list("materials").find(x => x.name === n) || {}).id).sort((x, y) => x.seq - y.seq)', name)
def unit(a, name): return a.js('n => ERP.masters.byName("units", n) || null', name)
def audit(a, action): return a.js('x => ERP.data.list("audit").filter(r => r.action === x).sort((p, q) => q.at - p.at || 0)', action)
def worth(a, store='products'): return a.js('''s => ERP.util.money(ERP.util.sum(ERP.data.list(s).filter(x => !x.deletedAt), x => Math.max(0, x.quantity) * ((s === "products" ? x.purchasePrice : x.rate) || 0)))''', store)
def records(a, *stores): return a.js('l => JSON.stringify(Object.fromEntries((l.length ? l : ERP.data.STORES).map(s => [s, [...ERP.data.list(s)].sort((x, y) => (x.id < y.id ? -1 : 1))])))', list(stores))
def tried(a, code, arg=None): return a.js('async x => { try { const r = await (%s)(x); return { ok: true, r: r === undefined ? null : JSON.parse(JSON.stringify(r)) } } catch (e) { return { ok: false, msg: e.message, fields: e.fields || null } } }' % code, arg)
def reload(a): a.pg.reload(); a.pg.wait_for_selector('#pageTitle')
def row(a, name): return a.pg.locator('#view .grid tbody tr[data-id]', has_text=name).first
def dialog(a): return a.pg.inner_text('.dialog')
def options(a, name, scope='.dialog'):
    i = a.box(name, scope); i.click(); a.pg.wait_for_selector('.pop.list'); l = a.pg.locator('.pop.list [role=option]').all_inner_texts(); i.press('Escape'); return [x.split('\n')[0].strip() for x in l]
def facts(a, scope='.dialog'): return a.js('''s => Object.fromEntries([...document.querySelectorAll(s + " dt")].map(d => [d.textContent.trim(), d.nextElementSibling.textContent.trim()]))''', scope)
def level(a, code): return a.js('c => (ERP.data.get("stockLevels", ERP.products.findByCode(c).id) || {}).min', code)
def ids(a): return {n: unit(a, n)['id'] for n in ('Sq Ft', 'Sq M')}
def convert(a, frm='Sq Ft', to='Sq M', materials=True):
    """Through the domain, for the tests that are about something else."""
    u = ids(a); return tried(a, 'x => ERP.units.convert(x)', dict({'from': u[frm], 'to': u[to]}, materials=materials))
def history_ok(a):
    """Every balance is still the sum of its movements."""
    return a.js('''() => { const bad = [], sum = (s, id) => ERP.data.list(s).filter(m => m.itemId === id).reduce((n, m) => n + m.qty, 0);
      for (const [s, m] of [["products", "moves"], ["materials", "materialMoves"]]) for (const x of ERP.data.list(s)) if (Math.abs(sum(m, x.id) - x.quantity) > 1e-6) bad.push([x.name, x.quantity, sum(m, x.id)]); return bad }''')


@section
def setup(a):
    a.pg.wait_for_selector('#login [data-field=company]')
    a.js('''async () => { const E = ERP; await E.auth.setup({ name: "Test Admin", username: "admin", pass: "secret123", code: "test-setup-code" }); await E.settings.saveCompany({ name: "Northwind Test Glass", stateCode: "33" });
      await E.settings.save("billing", Object.assign({}, E.settings.get("billing"), { lineDiscount: true }));
      for (const p of [["Clear Glass", 500, "Sq Ft", "GLS-5", 40, 70, 65, "5 mm"], ["Tinted Glass", 8, "Sq Ft", "GLS-8", 42, 60, null, "8 mm"], ["Empty Glass", 0, "Sq Ft", "GLS-0", 0, null, null, ""], ["Frosted Glass", 12.5, "Sq M", "GLS-M", 300, 500, 480, ""], ["Marine Ply", 50, "Sheet", "PLY-18", 1500, 2200, 2000, "18 mm"], ["Soft Hinge", 200, "Nos", "HNG-1", 75, 130, null, ""], ["Edge Profile", 90, "Meter", "PRF-1", 20, 35, null, ""]])
        await E.products.create({ category: "Goods", name: p[0], quantity: p[1], unit: p[2], code: p[3], purchasePrice: p[4], mrp: p[5], sellingPrice: p[6], thickness: p[7], rack: "R-" + p[3] }); }''')
    reload(a); check('X', 'Both area units come with the app, and no other unit counts as an area', a.js('ERP.masters.all("units").filter(u => ERP.units.kindOf(u)).map(u => u.name).sort()') == ['Sq Ft', 'Sq M'])


# ---------------------------------------------------------------- 1 to 6: raw materials
@section
def raw_materials(a):
    for d in [dict(name='Silicone Tube', unit='Pcs', quantity='40', rate='100', sellingPrice='150', barcode=BAR, code='SIL-1', location='S-01', minLevel='5'), dict(name='Board Offer', unit='Sq Ft', quantity='300', rate='12.5', sellingPrice='20', code='BRD-1', location='B-02'), dict(name='Wrong Entry', unit='Kg', code='WRG-1', barcode=TAKEN)]:
        a.go('materials'); a.act('add')
        for k, v in d.items(): a.fill(k, v, '.dialog')
        if d['name'] == 'Board Offer':
            m = a.pg.locator('.dialog [data-field=measurement] .m-part')
            for i, n in enumerate(['8', '4']):
                m.nth(i).locator('input').first.fill(n); u = m.nth(i).locator('input[role=combobox]'); u.click(); u.fill('ft'); u.press('Enter')
        a.dialog_ok(); a.toast()
    a.js('''async () => { const E = ERP, id = n => E.production.materials().find(m => m.name === n).id; await E.production.moveMaterial("receive", { materialId: id("Silicone Tube"), qty: 10, rate: 100, note: "From supplier" }); await E.production.moveMaterial("issue", { materialId: id("Silicone Tube"), qty: 4, note: "Site work" }) }''')
    a.go('materials'); heads = a.pg.locator('#view .grid thead th').all_inner_texts(); r = row(a, 'Silicone Tube'); btns = r.locator('.acts button'); names = [btns.nth(i).get_attribute('aria-label') for i in range(btns.count())]
    check('X', 'Every row has View, Edit and Delete, in an Actions column after Status', [h.strip().lower() for h in heads][-2:] == ['status', 'actions'] and names == ['View', 'Edit', 'Delete'] and a.pg.locator('#view .grid tbody tr[data-id] .acts button svg').count() == 3 * len(a.rows()), f'{heads} {names}')
    btns.nth(1).hover(); a.pg.wait_for_timeout(700); tip = a.js('[...document.querySelectorAll("[role=tooltip], .tip")].filter(x => x.offsetParent !== null || getComputedStyle(x).display !== "none").map(x => x.textContent).join("|")'); check('X', 'The buttons say what they do when the mouse rests on them', 'Edit' in tip, tip); a.pg.mouse.move(5, 5); a.shot('raw-materials')

    # 1: view
    r.locator('[data-view]').click(); a.pg.wait_for_selector('.dialog'); f, t = facts(a), dialog(a); a.shot('raw-material-view')
    want = {'Material name': 'Silicone Tube', 'Code': 'SIL-1', 'Barcode': BAR, 'Rack or location': 'S-01', 'Available stock': '46 Pcs', 'Allocated': '0 Pcs', 'Free': '46 Pcs', 'Status': 'In stock'}
    ok = all(f.get(k) == v for k, v in want.items()) and '4,600.00' in f.get('Total stock value', '') and '100.00' in f.get('Purchase cost per unit', '') and '150.00' in f.get('Selling price per unit', '') and f.get('Created') and 'Test Admin' in f.get('Last updated', '') and f.get('Measurement unit') == 'Pcs'
    hist = all(x in t for x in ['Stock movement history', 'Opening stock', 'From supplier', 'Site work']); still = a.pg.locator('.dialog .field input, .dialog textarea, .dialog [data-ok]').count(); a.pg.click('.dialog [data-x]:has-text("Close")'); shut = a.pg.locator('.dialog').count() == 0
    row(a, 'Board Offer').locator('[data-view]').click(); g = facts(a); a.close()
    check(1, 'View shows the correct material, its history, and nothing that can be changed', ok and hist and still == 0 and shut and (g['Length'], g['Width']) == ('8 ft', '4 ft') and g['Total measurement'].startswith('300 Sq Ft (27.871 Sq M'), f'{f} {g} {still}')

    # 2 and 3: edit
    before = material(a, 'Silicone Tube'); moves = mats(a, 'Silicone Tube'); row(a, 'Silicone Tube').locator('[data-edit]').click(); a.pg.wait_for_selector('.dialog'); had = {k: a.box(k, '.dialog').input_value() for k in ['name', 'code', 'unit', 'location', 'rate', 'sellingPrice', 'barcode']}
    words = a.pg.locator('.dialog footer button, .dialog .foot button, .dialog [data-ok], .dialog [data-x]').all_inner_texts(); no_stock = a.pg.locator('.dialog [data-field=quantity]').count() == 0 and 'Adjust material' in dialog(a); a.shot('raw-material-edit')
    for k, v in dict(name='Silicone Sealant', code='SIL-9', location='S-04', rate='110', sellingPrice='165', barcode=BAR2).items(): a.fill(k, v, '.dialog')
    a.dialog_ok(); said = a.toast(); m = material(a, 'Silicone Sealant'); line = flat(row(a, 'Silicone Sealant').inner_text())
    check(2, 'Edit opens with the saved values, and Save Changes updates the same material', had == dict(name='Silicone Tube', code='SIL-1', unit='Pcs', location='S-01', rate='100', sellingPrice='150', barcode=BAR) and 'Save Changes' in words and 'Cancel' in words and no_stock and m['id'] == before['id'] and (m['code'], m['location'], m['rate'], m['sellingPrice'], m['barcode'], m['quantity']) == ('SIL-9', 'S-04', 110, 165, BAR2, 46) and 'saved' in said and '5,060' in line, f'{had} {words} {m} {line}')
    reload(a); a.go('materials'); m2 = material(a, 'Silicone Sealant'); row(a, 'Silicone Sealant').locator('[data-view]').click(); f = facts(a); a.close(); drop = {'updatedAt'}
    check(3, 'The edited values are still there after a reload, and the stock value follows the new cost', {k: v for k, v in m.items() if k not in drop} == {k: v for k, v in m2.items() if k not in drop} and '5,060.00' in f['Total stock value'] and 'S-04' in f['Rack or location'] and a.js('c => ERP.barcodes.find(c).length', BAR) == 0, f'{m2} {f}')
    log = audit(a, 'Raw material changed')[0]; check('X', 'The audit log has who changed what', {c['field'] for c in log['changes']} >= {'name', 'code', 'rate', 'sellingPrice', 'location'} and log.get('user', log.get('by', '')) != '', str(log))

    row(a, 'Silicone Sealant').locator('[data-edit]').click(); a.fill('name', '', '.dialog'); a.fill('code', 'BRD-1', '.dialog'); a.fill('barcode', TAKEN, '.dialog'); a.fill('unit', 'Kg', '.dialog'); a.pg.click('.dialog [data-ok]'); a.pg.wait_for_timeout(250); e = {k: a.err(k, '.dialog') for k in ['name', 'code', 'barcode', 'unit']}; a.shot('raw-material-errors'); a.toast(); a.pg.click('.dialog [data-x]:has-text("Cancel")')
    if a.pg.locator('.confirm [data-yes]').count(): a.yes()
    a.pg.wait_for_timeout(100); check('X', 'A missing name, a code or barcode of another item and a unit that would break its history are refused, and Cancel changes nothing', all(e.values()) and 'stock and history' in e['unit'] and records(a, 'materials') == json.dumps(json.loads(records(a, 'materials')), separators=(',', ':'), ensure_ascii=False) and material(a, 'Silicone Sealant')['code'] == 'SIL-9', str(e))
    two = tried(a, '''async () => { const m = ERP.production.materials().find(x => x.name === "Silicone Sealant"), d = { name: m.name, code: m.code, unit: m.unit, rate: 120, sellingPrice: 165, baseRev: m.rev }; await ERP.production.saveMaterial(m.id, d); await ERP.production.saveMaterial(m.id, d) }'''); check('X', 'Two people editing the same material cannot overwrite each other', not two['ok'] and material(a, 'Silicone Sealant')['rate'] == 120, str(two))

    # 4: delete
    n = len(json.loads(records(a, 'materials'))['materials']); row(a, 'Wrong Entry').locator('[data-del]').click(); a.pg.wait_for_selector('.confirm'); t = a.pg.inner_text('.confirm'); a.shot('raw-material-delete'); a.pg.click('.confirm [data-no]'); a.pg.wait_for_timeout(80); stays = material(a, 'Wrong Entry') is not None
    row(a, 'Wrong Entry').locator('[data-del]').click(); a.yes(); said = a.toast(); gone = material(a, 'Wrong Entry') is None and not any('Wrong Entry' in x for x in a.rows())
    check(4, 'Delete asks first, then removes a material that was never used', 'Wrong Entry' in t and 'cannot be undone' in t and 'Cancel' in t and 'Delete' in t and stays and gone and 'deleted' in said and len(json.loads(records(a, 'materials'))['materials']) == n - 1 and a.js('c => ERP.barcodes.find(c).length', TAKEN) == 0 and 'Wrong Entry' in json.dumps(audit(a, 'Raw material deleted')[0]), f'{t} {said}')
    reload(a); check('X', 'It stays deleted after a reload', material(a, 'Wrong Entry') is None)

    # 5 and 6: what cannot be deleted
    moves = records(a, 'materialMoves'); a.go('materials'); row(a, 'Silicone Sealant').locator('[data-del]').click(); a.pg.wait_for_selector('.confirm'); t1 = a.pg.inner_text('.confirm'); a.shot('raw-material-deactivate'); raw1 = tried(a, 'id => ERP.production.removeMaterial(id)', m['id'])
    a.yes(); a.toast(); off = material(a, 'Silicone Sealant'); a.combo('Filter by status', 'Inactive'); listed = a.rows(); a.combo('Filter by status', 'Every status')
    a.js('''async () => { const E = ERP, b = E.production.materials().find(m => m.name === "Board Offer"); await E.products.create({ category: "Made here", name: "Display Panel", quantity: 0, unit: "Sq Ft", code: "MAD-1", mrp: 90 }); const bom = await E.production.saveBom(null, { productId: E.products.findByCode("MAD-1").id, outputQty: 10, lines: [{ materialId: b.id, qty: 12 }] }); const x = await E.production.plan({ bomId: bom.id, qty: 50 }); await E.production.allocate(x.id) }''')
    row(a, 'Board Offer').locator('[data-del]').click(); a.pg.wait_for_selector('.dialog'); t2 = dialog(a); a.shot('raw-material-blocked'); a.close(); b = material(a, 'Board Offer'); raw2 = [tried(a, 'id => ERP.production.removeMaterial(id)', b['id']), tried(a, 'id => ERP.production.setMaterialActive(id, false)', b['id'])]
    check(5, 'A material with stock or a past is only offered to be deactivated, and one set aside for production cannot be touched', 'Deactivate' in t1 and '46 Pcs' in t1 and 'movement' in t1 and not raw1['ok'] and off and off['active'] is False and len(listed) == 1 and '60' in t2 and 'set aside' in t2 and 'bill of materials' in t2 and not raw2[0]['ok'] and not raw2[1]['ok'] and material(a, 'Board Offer')['active'] and b['allocated'] == 60 and (b['quantity'], b['free']) == (300, 240), f'{t1} | {t2} | {raw1} {raw2} {b}')
    check(6, 'Editing, deactivating and refused deletions leave the stock movements exactly as they were', records(a, 'materialMoves') == moves and len(mats(a, 'Silicone Sealant')) == 3 and not history_ok(a), str(history_ok(a)))
    row(a, 'Silicone Sealant').locator('[data-edit]').click(); a.pg.locator('.dialog [data-field=active] input').check(); a.dialog_ok(); a.toast(); check('X', 'An inactive material can be made active again with Edit', material(a, 'Silicone Sealant')['active'] is True)
    g = a.js('ERP.data.list("batches")[0]'); e = tried(a, 'id => { const m = ERP.data.get("materials", id); return ERP.production.saveMaterial(id, { name: m.name, code: m.code, unit: "Sq Ft", rate: m.rate, measurement: "6 ft x 4 ft", baseRev: m.rev }) }', b['id']); check('X', 'The size of a material cannot change while a batch planned with it is unfinished', not e['ok'] and 'measurement' in (e['fields'] or {}) and g['no'] in e['fields']['measurement'], str(e))


# ---------------------------------------------------------------- 7 to 17: converting
DONE = ['invoices', 'grns', 'purchaseReturns', 'salesReturns']
@section
def documents(a):
    """Saved before anything is converted, to see that they stay as they are and that open ones follow."""
    r = tried(a, '''async () => { const E = ERP, p = c => E.products.findByCode(c), G = p("GLS-5"), o = {}; const s = await E.parties.save("suppliers", null, { name: "Glass Supplier", active: true }), c = await E.parties.save("customers", null, { name: "Regular Buyer", active: true });
      const sell = (qty, more) => E.sales.createInvoice(Object.assign({ lines: [{ productId: G.id, qty, price: 65 }, { productId: p("HNG-1").id, qty: 2, price: 130 }], mode: "Cash" }, more)); o.keep = (await sell(10)).id; o.cancel = (await sell(2)).id; o.ret = (await sell(20)).id;
      const buy = qty => E.purchases.createReceipt({ supplierId: s.id, lines: [{ productId: G.id, qty, price: 40 }] }); o.grn = (await buy(30)).id;
      o.po = (await E.purchases.saveOrder(null, { supplierId: s.id, lines: [{ productId: G.id, qty: 100, price: 40 }, { productId: p("PLY-18").id, qty: 5, price: 1500 }] })).id; await E.purchases.createReceipt({ supplierId: s.id, poId: o.po, lines: [{ productId: G.id, qty: 25, price: 40, poLine: 0 }] });
      o.draft = (await E.sales.saveDraft(null, { lines: [{ key: "a", productId: G.id, qty: "5", price: 65, discPct: "" }], customerName: "Waiting" })).id; o.unitSq = ERP.masters.byName("units", "Sq Ft").id;
      await E.stock.setLevel(G.id, 50); return o }''')
    check('X', 'Bills, receipts, an order, a draft and a batch are in place before the change', r['ok'], str(r)); a.ids = r.get('r') or {}
    a.go('billing'); a.pg.focus('#scan'); a.scan('GLS-5'); a.fill('area', '3', '.dialog'); a.dialog_ok(); a.pg.wait_for_selector('#lines tr[data-key]'); check('X', 'A bill for 3 Sq Ft is open and not yet saved', '65.00' in a.pg.inner_text('#lines') or '65' in a.pg.inner_html('#lines'), a.pg.inner_text('#lines'))
    a.old = records(a, *DONE); a.paper = a.js('id => ERP.docs.html(ERP.docs.invoice(ERP.data.get("invoices", id)))', a.ids['keep'])


@section
def to_metres(a):
    v0, m0, before, other = worth(a), worth(a, 'materials'), a.product('GLS-5'), records(a, 'units'); rest = {c: a.product(c) for c in ['GLS-M', 'PLY-18', 'HNG-1', 'PRF-1']}; board = material(a, 'Board Offer'); bom = a.js('ERP.data.list("boms")[0]'); batch = a.js('ERP.data.list("batches")[0]')
    a.go('masters/units'); cells = lambda n: [x.strip() for x in row(a, n).locator('td').all_inner_texts()]; feet, metres = cells('Sq Ft'), cells('Sq M'); a.shot('units-before')
    a.pg.click('#pageHead button:has-text("Convert area units")'); a.pg.wait_for_selector('.dialog .compare'); a.shot('convert-preview'); t = flat(dialog(a)); frm, to = options(a, 'from'), options(a, 'to')
    check('X', 'Only units of area are offered, and the second list never holds the first unit', frm == ['Sq Ft', 'Sq M'] and to == ['Sq M'], f'{frm} {to}')
    got = {x.split('\n')[0].split('\t')[0].strip(): flat(x) for x in a.pg.locator('.dialog .compare tbody tr').all_inner_texts()}; g = got.get('Clear Glass', ''); v = (a.pg.inner_text('.dialog [data-v0]'), a.pg.inner_text('.dialog [data-v1]'))
    check('X', 'The preview lists each item with its quantity, prices and value before and after, and changes nothing', '4 products and 1 raw material' in t and all(x in got for x in ['Clear Glass', 'Tinted Glass', 'Empty Glass', 'Display Panel', 'Board Offer']) and all(x in g for x in ['523', '48.588', '40.00', '430.56', '65.00', '699.65', '70.00', '753.47', '20,920.00']) and v[0] == v[1] and 'Marine Ply' not in t and '1 purchase order' in t and records(a, 'units') == other and a.product('GLS-5') == before, f'{g} {v} {t[:600]}')
    a.pg.click('.dialog [data-ok]'); a.pg.wait_for_selector('.confirm'); t = a.pg.inner_text('.confirm'); a.shot('convert-confirm'); a.pg.click('.confirm [data-no]'); a.pg.wait_for_timeout(80); asked = a.product('GLS-5') == before and a.pg.locator('.dialog [data-ok]').count() == 1
    a.pg.click('.dialog [data-ok]'); a.pg.wait_for_selector('.confirm'); a.pg.locator('.confirm [data-yes]').dblclick(); a.pg.wait_for_selector('.dialog', state='detached', timeout=8000); said = a.toast(); p, w = a.product('GLS-5'), a.product('GLS-8')
    check('X', 'Nothing happens before the second confirmation', asked and 'Stock value' in t, t)
    check(7, 'Square feet become square metres: every quantity is multiplied by 0.09290304', p['unit'] == 'Sq M' and near(p['quantity'], 523 * K) and w['unit'] == 'Sq M' and near(w['quantity'], 0.74322432) and a.product('GLS-0')['unit'] == 'Sq M' and a.product('GLS-0')['quantity'] == 0 and '4 products and 1 raw material converted' in said, f'{p} {w} {said}')
    ft = {'purchasePrice': 40, 'mrp': 70, 'sellingPrice': 65}; check(9, 'Purchase, selling and MRP rates are divided by the same factor', all(near(p[f], n / K) for f, n in ft.items()) and near(w['purchasePrice'], 42 / K) and w.get('sellingPrice') is None and near(level(a, 'GLS-5'), 50 * K), str(p))
    check(11, 'Stock values are the same before and after, to the paisa', near(worth(a), v0, 0.011) and near(worth(a, 'materials'), m0, 0.011) and near(p['quantity'] * p['purchasePrice'], 523 * 40, 0.001) and near(w['quantity'] * w['purchasePrice'], 336, 0.001), f'{v0} {worth(a)} {m0} {worth(a, "materials")}')
    n = cells('Sq Ft'), cells('Sq M'); a.shot('units-after'); check(12, 'The Units table counts the products and raw materials on their new unit at once', feet[3:5] == ['4', '1'] and metres[3:5] == ['1', '0'] and n[0][3:5] == ['0', '0'] and n[1][3:5] == ['5', '1'], f'{feet} {metres} {n}')
    b = material(a, 'Board Offer'); B, X = a.js('ERP.data.list("boms")[0]'), a.js('ERP.data.list("batches")[0]')
    check('X', 'A raw material, its recipe and an unfinished batch are converted with it, so available, allocated and free still agree', b['unit'] == 'Sq M' and near(b['quantity'], 300 * K) and near(b['allocated'], 60 * K) and near(b['free'], 240 * K) and near(b['rate'], 12.5 / K) and near(b['sellingPrice'], 20 / K) and b['measurement'] == board['measurement'] and near(B['lines'][0]['qty'], 12 * K) and near(B['outputQty'], 10 * K) and near(X['planned'], 50 * K) and near(X['lines'][0]['required'], 60 * K) and X['unit'] == X['lines'][0]['unit'] == 'Sq M', f'{b} {B} {X}')
    check('X', 'Products in Sq M, Sheet, Nos and Meter are not touched', all(a.product(c) == x for c, x in rest.items()))
    x = audit(a, 'Unit converted'); check(17, 'The conversion is in the audit log once, with each item, its old and new figures and the value before and after', len(x) == 1 and '4 products and 1 raw material from Sq Ft to Sq M' in x[0]['detail'] if 'detail' in x[0] else len(x) == 1 and 'from Sq Ft to Sq M' in json.dumps(x[0]), json.dumps(x)[:900]); say = json.dumps(x[0], ensure_ascii=False); check('X', 'The entry names the products', 'Clear Glass' in say and '523 Sq Ft' in say and '48.588 Sq M' in say, say[:900])
    reload(a); q = a.product('GLS-5'); a.go('products'); shown = flat(row(a, 'Clear Glass').inner_text()); a.go('inventory'); inv = flat(row(a, 'Clear Glass').inner_text()); a.shot('inventory-after')
    check(14, 'It is all still there after a reload, in the Product Master and in Inventory', q == p and 'Sq M' in shown and '48.5' in shown and 'Sq M' in inv and '48.5' in inv, f'{shown} | {inv}')
    check(15, 'Bills, receipts and returns saved earlier are unchanged, and print the same', records(a, *DONE) == a.old and a.js('id => ERP.docs.html(ERP.docs.invoice(ERP.data.get("invoices", id)))', a.ids['keep']) == a.paper and '10 Sq Ft' in flat(re.sub('<[^>]+>', ' ', a.paper)))
    mv = a.js('c => ERP.stock.moves(ERP.products.findByCode(c).id)[0]', 'GLS-5'); check('X', 'The stock history shows the change, with the unit of each side', mv['type'] == 'UNIT' and '523 Sq Ft' in mv['note'] and 'Sq M' in mv['note'] and not history_ok(a), str(mv))
    a.go(f"products/{p['id']}"); t = flat(a.view()); check('X', 'The product page says Unit converted', 'Unit converted' in t, t[:800]); a.shot('product-after')


@section
def open_documents(a):
    """What was started in square feet and finished after the change."""
    stock = lambda: a.product('GLS-5')['quantity']; s0 = stock()
    r = tried(a, 'id => ERP.sales.cancelInvoice(id, { refundMode: "Cash", reason: "Test" })', a.ids['cancel']); s1 = stock(); check('X', 'Cancelling a bill of 2 Sq Ft puts back 0.186 Sq M, not 2', r['ok'] and near(s1 - s0, 2 * K), f'{r} {s1 - s0}')
    r = tried(a, 'id => ERP.sales.createReturn(id, { qtys: { 0: 4 }, refundMode: "Cash", reason: "Test" })', a.ids['ret']); s2 = stock(); x = (r.get('r') or {}); check('X', 'A return of 4 Sq Ft on an old bill is refunded at the old price and put back as 0.372 Sq M', r['ok'] and near(s2 - s1, 4 * K) and near(x['totals']['total'] if 'totals' in x else x['refund'], 260), f'{str(r)[:500]} {s2 - s1}')
    r = tried(a, 'id => ERP.purchases.createReturn(id, { qtys: { 0: 10 }, reason: "Test" })', a.ids['grn']); s3 = stock(); check('X', 'Sending back 10 Sq Ft of an old receipt takes out 0.929 Sq M', r['ok'] and near(s2 - s3, 10 * K), f'{str(r)[:300]} {s2 - s3}')
    o = a.js('id => ERP.data.get("purchaseOrders", id)', a.ids['po']); l = o['lines'][0]; check('X', 'An open order is for the same goods and the same money in the new unit', near(l['qty'], 100 * K) and near(l['received'], 25 * K) and near(l['price'], 40 / K) and l['unit'] == 'Sq M' and (o['lines'][1]['qty'], o['lines'][1]['unit']) == (5, 'Sheet'), str(l))
    a.go(f"purchases/receipts/new/{a.ids['po']}"); a.pg.wait_for_timeout(120); t = a.js('JSON.stringify([...document.querySelectorAll("#view tbody input")].map(i => i.value))'); shown = a.pg.inner_text('#docTotal'); a.shot('receive-after'); a.act('save'); a.toast(); s4 = stock(); o = a.js('id => ERP.data.get("purchaseOrders", id)', a.ids['po'])
    check('X', 'Receiving the rest of it on its own screen adds 6.97 Sq M, not 75, and closes the order', near(s4 - s3, 75 * K, 1e-6) and o['status'] == 'received', f'{t} {s4 - s3} {o}')
    g = a.js('ERP.data.list("grns").sort((x, y) => y.at - x.at)[0]'); check('X', 'It costs what was ordered, and the screen showed the same total that was saved', '10,500.00' in shown and g['totals']['total'] == 10500, f'{shown} {g["totals"]}')
    a.go('billing'); a.pg.wait_for_selector('#lines tr[data-key]'); t = a.js('JSON.stringify([...document.querySelectorAll("#lines input")].map(i => i.value))') + flat(a.pg.inner_text('#lines')); check('X', 'The bill that was open now has 0.28 Sq M at the new rate', '0.28' in t and '699.65' in t and 'Sq M' in t, t); a.shot('bill-in-progress'); a.act('discard'); a.yes()
    r = tried(a, '''id => { const d = ERP.data.get("drafts", id), l = ERP.sales.inUnitNow(d.lines[0]); return { qty: l.qty, price: l.price, uv: l.uv } }''', a.ids['draft']); check('X', 'A draft bill of 5 Sq Ft opens as 0.465 Sq M at the new price', r['ok'] and near(float(r['r']['qty']), 5 * K, 0.006) and near(float(r['r']['price']), 65 / K, 0.006), str(r))
    r = tried(a, 'id => ERP.sales.createInvoice({ lines: ERP.data.get("drafts", id).lines.map(l => Object.assign({ uv: 0 }, l)), mode: "Cash", draftId: id })', a.ids['draft']); check('X', 'A bill typed before the change is refused, with the reason, instead of selling 5 Sq M', not r['ok'] and 'unit' in r['msg'].lower(), str(r))
    old = json.loads(a.old)['invoices']; now = json.loads(records(a, 'invoices'))['invoices']; money = lambda l: [(i['no'], i['totals'], [(x['qty'], x['unit'], x['price'], x['total']) for x in i['lines']]) for i in l if i['id'] == a.ids['keep']]; check('X', 'Old bills still show the old unit, quantity, rate and total', money(old) == money(now)); check('X', 'Every balance is still the sum of its movements', not history_ok(a), str(history_ok(a)))


@section
def still_works(a):
    """18: billing, purchasing, glass cutting and production in the new unit."""
    s0 = a.stock('GLS-5'); a.go('billing'); a.pg.focus('#scan'); a.scan('GLS-5'); a.fill('area', '1.5', '.dialog'); a.dialog_ok(); a.pg.wait_for_selector('#lines tr[data-key]'); t = flat(a.pg.inner_text('#lines')); a.shot('billing-after'); a.act('save'); a.pg.wait_for_selector('.dialog .paper', timeout=8000); paper = flat(a.pg.inner_text('.dialog .paper')); a.shot('bill-after'); a.close(); r = {'ok': True, 'r': a.js('ERP.sales.list()[0]')}; s1 = a.stock('GLS-5'); l = r['r']['lines'][0]
    bill = r['ok'] and 'Sq M' in t and l['unit'] == 'Sq M' and l['price'] == 699.65 and near(s0 - s1, 1.5) and near(r['r']['totals']['total'], 1049.475, 0.6) and 'Sq M' in paper and '699.65' in paper and 'R-GLS-5' not in paper
    r2 = tried(a, '() => { const p = ERP.products.findByCode("GLS-5"); return ERP.purchases.createReceipt({ supplierId: "", lines: [{ productId: p.id, qty: 2.25, price: 431 }] }) }'); s2 = a.stock('GLS-5'); buy = r2['ok'] and near(s2 - s1, 2.25) and r2['r']['lines'][0]['unit'] == 'Sq M'
    r3 = tried(a, '''async () => { const E = ERP, b = E.data.list("batches")[0]; await E.production.start(b.id); const x = E.data.get("batches", b.id); await E.production.complete(b.id, { produced: E.util.qty(x.planned), consumed: [E.util.qty(x.lines[0].issued)], note: "", units: E.production.unitsOf(x) }); return E.data.get("batches", b.id) }'''); made, left = a.product('MAD-1'), material(a, 'Board Offer')
    make = r3['ok'] and r3['r']['status'] == 'done' and near(made['quantity'], 50 * K) and near(left['quantity'], 240 * K) and left['allocated'] == 0 and near(r3['r']['cost'], 750, 0.01)
    g = tried(a, '''async () => { const E = ERP, p = E.products.findByCode("GLS-5"), c = await E.glass.cut({ source: { kind: "product", id: p.id }, w: "48", h: "24", u: "in", n: 1, pieces: [{ w: "20", h: "20", qty: 2 }] }); return [c, E.glass.pieces()] }'''); s3 = a.stock('GLS-5'); cut = g['ok'] and near(s2 - s3, round(8 * K, 2), 1e-6) and g['r'][0]['areaUnit'] == 'sqm'
    check(18, 'Billing, purchases, production and glass cutting work in the new unit', bill and buy and make and cut and not history_ok(a), f'bill {bill} {str(r)[:500]} | buy {buy} {str(r2)[:300]} | make {make} {str(r3)[:500]} {made["quantity"]} {left} | cut {cut} {str(g)[:400]} {s2 - s3} | {history_ok(a)}')
    a.cut_id = g['r'][0]['id'] if g['ok'] else None
    rep = a.js('''() => { const out = {}; for (const r of ERP.reports.LIST) { try { const x = ERP.reports.run(r.id, {}); out[r.id] = x.rows.length } catch (e) { out[r.id] = "ERROR " + e.message } } return out }'''); check('X', 'Every report opens after the change', not [x for x in rep.values() if isinstance(x, str)], str(rep))
    a.after_docs = records(a, *DONE)


@section
def to_feet(a):
    v0, m0 = worth(a), worth(a, 'materials'); p0, f0, b0 = a.product('GLS-5'), a.product('GLS-M'), material(a, 'Board Offer'); a.go('masters/units'); a.pg.click('#pageHead button:has-text("Convert area units")'); a.pg.wait_for_selector('.dialog'); a.fill('from', 'Sq M', '.dialog'); a.pg.wait_for_timeout(80); to = a.box('to', '.dialog').input_value(); a.shot('convert-back')
    a.dialog_wait = a.pg.click('.dialog [data-ok]'); a.yes(); a.pg.wait_for_selector('.dialog', state='detached', timeout=8000); a.toast(); p, f, w, b = a.product('GLS-5'), a.product('GLS-M'), a.product('GLS-8'), material(a, 'Board Offer')
    check(8, 'Square metres become square feet, and goods converted twice have their first figures back', to == 'Sq Ft' and near(p['quantity'], p0['quantity'] / K, 1e-5) and near(f['quantity'], 12.5 / K, 1e-5) and near(f['purchasePrice'], 300 * K) and near(f['mrp'], 500 * K) and w['quantity'] == 8 and w['purchasePrice'] == 42 and (p['purchasePrice'], p['mrp'], p['sellingPrice'], level(a, 'GLS-5')) == (40, 70, 65, 50) and b['quantity'] == 240 and b['rate'] == 12.5, f'{p} {f} {w} {b}')
    check('X', 'The stock value is the same again', near(worth(a), v0, 0.011) and near(worth(a, 'materials'), m0, 0.011), f'{v0} {worth(a)} {m0} {worth(a, "materials")}')
    check('X', 'Bills of both periods are still as they were printed', records(a, *DONE) == a.after_docs and not history_ok(a))
    if a.cut_id:
        s0 = a.stock('GLS-5'); took = a.js('id => ERP.data.get("cuts", id).took', a.cut_id); r = tried(a, 'id => ERP.glass.cancelCut(id, { reason: "Test" })', a.cut_id); check('X', 'Undoing a cut made in square metres puts back the same glass in square feet', r['ok'] and near(a.stock('GLS-5') - s0, took / K, 1e-5), f'{r} {a.stock("GLS-5") - s0} {took}')


@section
def refused(a):
    """13 and 16: what must not happen."""
    u = ids(a); every = records(a); bad = {}
    a.js('''async () => { for (const [name, area, decimals] of [["Sqft", "", 2], ["sq. ft.", "", 2]]) await ERP.masters.save("units", null, { name, area, decimals, active: true }) }'''); reload(a)
    for n in ['Box', 'Kg', 'Gm', 'Nos', 'Pcs', 'Set', 'Sheet', 'Meter']:
        x = unit(a, n) or tried(a, 'n => ERP.masters.save("units", null, { name: n, decimals: 2, active: true })', n)['r']; bad[n] = [tried(a, 'x => ERP.units.convert(x)', {'from': x['id'], 'to': u['Sq M']}), tried(a, 'x => ERP.units.convert(x)', {'from': u['Sq Ft'], 'to': x['id']}), tried(a, 'x => ERP.masters.save("units", x.id, Object.assign({}, x, { area: "sqft" }))', x)]
    same = tried(a, 'x => ERP.units.convert(x)', {'from': u['Sq Ft'], 'to': u['Sq Ft']}); alias = unit(a, 'Sqft') or {}; a2 = tried(a, 'x => ERP.units.convert(x)', {'from': u['Sq Ft'], 'to': alias.get('id', '')})
    check(13, 'Box, Kg, Gm, Nos, Pcs, Set, Sheet and Meter can never be converted or marked as an area, nor a unit into itself', all(not r['ok'] for l in bad.values() for r in l) and all('area' in r['msg'] for l in bad.values() for r in l[:2]) and not same['ok'] and not a2['ok'], str({n: [r.get('msg') for r in l] for n, l in bad.items()}) + str(same) + str(a2))
    a.go('masters/units'); a.pg.click('#pageHead button:has-text("Convert area units")'); a.pg.wait_for_selector('.dialog'); frm = options(a, 'from'); a.fill('from', 'Sq M', '.dialog'); a.pg.wait_for_timeout(80); t = dialog(a); dis = a.pg.locator('.dialog [data-ok]').is_disabled(); a.shot('convert-nothing'); to = options(a, 'to'); a.close()
    check('X', 'A unit with no goods gives a clear warning, and Convert cannot be pressed', 'nothing to convert' in t and 'Sq M' in t and dis, t); check('X', 'Units typed as “Sqft” or “sq. ft.” are recognised, offered, and left as separate units', set(frm) == {'Sq Ft', 'Sq M', 'Sqft', 'sq. ft.'} and set(to) == {'Sq Ft', 'Sqft', 'sq. ft.'} and unit(a, 'Sqft')['area'] == '', f'{frm} {to}')
    a.js('''async () => { await ERP.products.create({ category: "Goods", name: "Alias Glass", quantity: 100, unit: "Sqft", code: "ALI-1", purchasePrice: 10, mrp: 20 }) }'''); r = tried(a, 'x => ERP.units.convert(x)', {'from': alias['id'], 'to': u['Sq M']}); p = a.product('ALI-1')
    check('X', 'Goods on “Sqft” convert too, and only those', r['ok'] and r['r']['products'] == 1 and near(p['quantity'], 100 * K) and p['unit'] == 'Sq M' and a.product('GLS-5')['unit'] == 'Sq Ft' and unit(a, 'Sqft')['area'] == 'sqft', f'{r} {p}')
    names = a.js('''l => l.map(n => ERP.units.guess(n))''', ['Sqft', 'Sq Ft', 'sqft', 'sq. ft.', 'SFT', 'Square Feet', 'Sq M', 'sqm', 'Sq. Mtr', 'm²', 'Meter', 'M', 'Sheet', 'Box', 'Nos', 'Running Ft']); check('X', 'Spellings are recognised, and lengths and counts are not', names == ['sqft'] * 6 + ['sqm'] * 4 + [''] * 6, str(names))

    # 16: failure half way, and pressing twice
    rest = a.js('ERP.data.STORES.filter(s => s !== "audit" && s !== "users")'); same = lambda: (re.sub(r'\{"id":"_sync".*?\}\}', '', records(a, *rest)), len(audit(a, 'Unit converted')))     # signing in again is logged, and _sync only says how far this browser has read
    before = same()
    if SERVER:
        SRV.kill(); db = sqlite3.connect(SRV.data / 'erp.db'); db.execute("INSERT INTO purchaseOrders (id, data, seq) VALUES ('broken', ?, 0)", (json.dumps({'id': 'broken', 'no': 'PO-BROKEN', 'status': 'open', 'at': 1, 'date': '2026-12-01', 'supplierId': '', 'lines': [None]}),)); db.commit(); db.close(); SRV.start(); api = __import__('test_server').Api(SRV); api.login('admin'); held = api.all()['put']
        s, d = api.op('units.convert', {'from': u['Sq Ft'], 'to': u['Sq M'], 'materials': True}); fail = {'ok': s == 200, 'msg': f'{s} {d}'}; left = api.all()['put']; whole = [x for x in held if held[x] != left[x]] == []; SRV.kill(); db = sqlite3.connect(SRV.data / 'erp.db'); db.execute("DELETE FROM purchaseOrders WHERE id = 'broken'"); db.execute("UPDATE _state SET v = 'fresh' WHERE k = 'epoch'"); db.commit(); db.close(); SRV.start(); a.pg.goto(a.url); a.pg.wait_for_selector('#pageTitle'); a.pg.wait_for_function('!ERP.data.get("purchaseOrders", "broken")')
    else: fail = tried(a, '''async x => { const w = ERP.audit.write; ERP.audit.write = (t, what, ...more) => { if (what === "Unit converted") throw new Error("Made to fail at the last step"); return w(t, what, ...more) }; try { return await ERP.units.convert(x) } finally { ERP.audit.write = w } }''', {'from': u['Sq Ft'], 'to': u['Sq M'], 'materials': True}); whole = True; reload(a)
    back = whole and same() == before; r = a.js('''async x => { const all = await Promise.allSettled([1, 2, 3].map(() => ERP.units.convert(x))); return all.map(r => r.status === "fulfilled" ? "done" : r.reason.message) }''', {'from': u['Sq Ft'], 'to': u['Sq M'], 'materials': True}); p = a.product('GLS-8')
    check(16, 'A failure at the last step leaves every record as it was, and three clicks at once convert once', not fail['ok'] and back and (r == ['done'] * 3 if SERVER else r.count('done') == 1) and len(audit(a, 'Unit converted')) == before[1] + 1 and near(p['quantity'], 8 * K) and len([x for x in a.js('id => ERP.stock.moves(id)', p['id']) if x['type'] == 'UNIT']) == 3, f'{fail} back {back} {r} {p["quantity"]}')
    e = tried(a, 'x => ERP.units.convert(x)', {'from': u['Sq M'], 'to': u['Sq Ft'], 'materials': True, 'expect': {'products': 1, 'materials': 0}}); check('X', 'If goods were added since the preview, nothing is converted', not e['ok'] and a.product('GLS-8')['unit'] == 'Sq M', str(e)); convert(a, 'Sq M', 'Sq Ft')


@section
def product_master(a):
    """10: the unit field on the product form."""
    p = a.product('GLS-5'); v = p['quantity'] * p['purchasePrice']; a.go(f"products/{p['id']}/edit"); a.fill('unit', 'Sq M'); a.pg.wait_for_timeout(80); box = lambda: [a.box(k).input_value() for k in ['quantity', 'purchasePrice', 'mrp', 'sellingPrice']]; metres = box(); a.shot('product-unit-switch')
    a.fill('unit', 'Sq Ft'); a.pg.wait_for_timeout(80); feet = box(); a.fill('unit', 'Sq M'); a.act('save'); said = a.toast(); q = a.product('GLS-5'); m = a.js('id => ERP.stock.moves(id)[0]', p['id'])
    check(10, 'Changing the unit of one product on its form converts its quantity and prices, shown before saving', metres[1:] == ['430.56', '753.47', '699.65'] and near(float(metres[0]), p['quantity'] * K, 0.0006) and feet[1:] == ['40', '70', '65'] and q['unit'] == 'Sq M' and near(q['quantity'], p['quantity'] * K) and near(q['purchasePrice'], 40 / K) and near(q['quantity'] * q['purchasePrice'], v, 0.001) and m['type'] == 'UNIT', f'{metres} {feet} {q} {m} {said}')
    a.go(f"products/{p['id']}/edit"); a.fill('notes', 'Only a note'); a.act('save'); a.toast(); z = a.product('GLS-5'); check('X', 'Saving a converted product again keeps its exact figures', (z['quantity'], z['purchasePrice'], z['mrp']) == (q['quantity'], q['purchasePrice'], q['mrp']) and z['notes'] == 'Only a note', f'{z}')
    s = a.product('PLY-18'); a.go(f"products/{s['id']}/edit"); a.fill('unit', 'Nos'); a.pg.wait_for_timeout(80); same = box(); hid = not a.pg.locator('[data-field=convert]').is_visible(); a.act('discard'); a.pg.wait_for_timeout(80); a.pg.locator('.confirm [data-yes]').count() and a.yes(); check('X', 'Between other units no numbers change', same == ['55', '1500', '2200', '2000'] and hid, f'{same}')
    r = tried(a, 'async () => { const u = ERP.masters.byName("units", "Sq Ft"); return ERP.masters.save("units", u.id, Object.assign({}, u, { area: "sqm" })) }'); check('X', 'A unit in use cannot be re-labelled from square feet to square metres', not r['ok'], str(r))


@section
def excel(a):
    """Converted goods out to Excel and back in."""
    def bring(path):
        a.go('products'); a.go('products/import'); a.pg.set_input_files('input[type=file]', str(path)); a.pg.wait_for_selector('#view .import'); a.combo('Products already in the master', 'Existing codes: update with quantity'); a.act('save'); a.yes(); a.pg.wait_for_selector('#pageTitle:has-text("Import finished")'); return flat(a.view())
    every = lambda: (records(a, 'products', 'moves')); before = every(); p = a.product('GLS-5'); a.go('products'); x = a.download(lambda: a.act('export')); said = bring(x)
    check('X', 'Exporting converted goods and importing the same file changes nothing', every() == before and 'Updated 0' in said, said[:200])
    wb = openpyxl.load_workbook(x); ws = wb.active; h = [c.value for c in ws[1]]
    for r in ws.iter_rows(min_row=2):
        if r[h.index('Code')].value == 'GLS-5': r[h.index('Unit')].value = 'Sq Ft'; r[h.index('Quantity')].value = round(p['quantity'] / K, 2); r[h.index('Purchase price')].value = 40; r[h.index('MRP')].value = 70; r[h.index('Selling price')].value = 65
    f = TMP / 'feet.xlsx'; wb.save(f); said = bring(f); q = a.product('GLS-5'); check('X', 'A sheet that has a product in the other area unit converts it, at the same value', 'Updated 1' in said and q['unit'] == 'Sq Ft' and near(q['quantity'], p['quantity'] / K, 0.006) and (q['purchasePrice'], q['mrp'], q['sellingPrice']) == (40, 70, 65) and not history_ok(a), f'{said[:200]} {q}')


# ---------------------------------------------------------------- roles, layout
@section
def roles(a):
    a.js('''async () => { for (const [n, u, r] of [["Stock Person", "stock1", "inventory-manager"], ["View Only", "viewer1", "viewer"]]) await ERP.auth.saveUser(null, { name: n, username: u, pass: "secret123", roleId: r, active: true }) }''')
    b = material(a, 'Silicone Sealant'); u = ids(a); out = {}
    for who, name in [('stock1', 'Stock Person'), ('viewer1', 'View Only')]:
        a.go('dashboard'); a.logout(); a.login(who, PASS); a.pg.wait_for_function('n => document.getElementById("meName").textContent === n', arg=name); a.go('materials'); btn = a.pg.locator('#view .acts button'); labels = sorted({btn.nth(i).get_attribute('aria-label') for i in range(btn.count())})
        out[who] = (labels, tried(a, 'id => ERP.production.removeMaterial(id)', b['id'])['ok'], tried(a, 'x => ERP.units.convert(x)', {'from': u['Sq Ft'], 'to': u['Sq M'], 'materials': True})); a.go('masters/units'); out[who] += (a.pg.locator('#pageHead button:has-text("Convert area units")').count(),)
    a.go('dashboard'); a.logout(); a.login('admin', PASS); a.pg.wait_for_function('document.getElementById("meName").textContent === "Test Admin"')
    s, v = out['stock1'], out['viewer1']; check('X', 'Delete needs its own permission: stock staff see View and Edit, viewers see only View, and the refusal does not depend on the screen', s[0] == ['Edit', 'View'] and s[1] is False and v[0] in (['View'], []) and v[1] is False and not v[2]['ok'] and v[3] == 0, str(out))


def screens(a, b):
    """The new screens on a desktop, a tablet and a phone: nothing wider than the page, nothing cut off, every button large enough to press."""
    bad = []; st = a.js('JSON.stringify(Object.entries(sessionStorage))')
    for w, h, name in [(1366, 768, 'desktop'), (820, 1180, 'tablet'), (390, 844, 'phone')]:
        a.pg.set_viewport_size({'width': w, 'height': h}); a.close()
        def look(what):
            r = a.js('''() => { const W = document.documentElement.clientWidth, out = []; if (document.documentElement.scrollWidth > W + 1) out.push("page is " + document.documentElement.scrollWidth + " wide"); for (const d of document.querySelectorAll(".dialog, .confirm")) { const b = d.getBoundingClientRect(); if (b.left < -1 || b.right > W + 1 || b.bottom > innerHeight + 1 || b.top < -1) out.push("dialog outside the screen"); }
              for (const x of document.querySelectorAll(".dialog [data-ok], .dialog [data-x], .confirm button")) { const b = x.getBoundingClientRect(); if (b.width && (b.right > W + 1 || b.bottom > innerHeight + 1)) out.push("button cut off: " + x.textContent); } if (document.querySelector("datalist, select")) out.push("native list"); return out }'''); a.shot(f'{what}-{name}'); bad.extend(f'{what} {w}: {x}' for x in r)
        a.go('materials'); a.pg.wait_for_timeout(120); look('materials'); n = a.pg.locator('#view .acts button').first.bounding_box(); bad += [] if n and n['x'] + n['width'] <= w and n['width'] >= 26 else [f'actions not reachable at {w}: {n}']
        for k, what in [('view', 'view'), ('edit', 'edit')]: row(a, 'Board Offer').locator(f'[data-{k}]').click(); a.pg.wait_for_selector('.dialog'); a.pg.wait_for_timeout(120); look(what); a.close(); a.pg.wait_for_timeout(60); a.pg.locator('.confirm [data-yes]').count() and a.yes()
        row(a, 'Silicone Sealant').locator('[data-del]').click(); a.pg.wait_for_selector('.confirm'); a.pg.wait_for_timeout(120); look('delete'); a.pg.click('.confirm [data-no]'); a.pg.wait_for_timeout(60)
        a.go('masters/units'); a.pg.wait_for_timeout(100); look('units'); a.pg.click('#pageHead button:has-text("Convert area units")') if a.pg.locator('#pageHead button:has-text("Convert area units")').is_visible() else (a.pg.locator('#pageHead [data-more], #pageHead button[aria-haspopup]').first.click(), a.pg.click('button:has-text("Convert area units")')); a.pg.wait_for_selector('.dialog'); a.pg.wait_for_timeout(120); look('convert'); a.close()
    a.pg.set_viewport_size({'width': 1366, 'height': 768}); check('X', 'The new screens fit a desktop, a tablet and a phone', not bad, ' | '.join(bad))


# ---------------------------------------------------------------- an older database
def upgrade(a, b):
    """Records saved by the version before this one: the new permission goes only to roles that could already delete products, and no other record changes."""
    if SERVER: return
    c = b.new_context(); g = c.new_page(); watch(g); g.goto(a.url); x = App(g, a.url); g.wait_for_selector('#login [data-field=company]')
    x.js('''async () => { await ERP.auth.setup({ name: "Test Admin", username: "admin", pass: "secret123" }); await ERP.products.create({ name: "Old Glass", quantity: 8, unit: "Sq Ft", code: "OLD-1", purchasePrice: 42 }); await ERP.auth.saveRole(null, { name: "Deleter", perms: ["products.view", "products.delete"] }); await ERP.auth.saveRole(null, { name: "No archive", perms: ["finance.view", "products.view"] });
      await ERP.data.tx(["roles", "meta"], async t => { for (const r of await t.all("roles")) await t.put("roles", Object.assign({}, r, { perms: r.perms.filter(p => p !== "materials.delete") })); await t.put("meta", { id: "schema", v: 3 }) }) }''')
    before = json.loads(records(x)); reload(x); now = json.loads(records(x)); perms = {r['name']: r['perms'] for r in now['roles']}; was = {r['name']: r['perms'] for r in before['roles']}
    check('X', 'Opening records of the last version gives “Delete raw materials” to roles that may delete products, and changes nothing else', 'materials.delete' in perms['Deleter'] and perms['No archive'] == was['No archive'] and all(set(perms[n]) - set(was[n]) <= {'materials.delete'} for n in perms) and all(now[s] == before[s] for s in before if s not in ('roles', 'meta', 'audit')), str({n: sorted(set(perms[n]) - set(was[n])) for n in perms})); c.close()


def main():
    global SRV
    if SERVER: from test_server import Server; SRV = server = Server(CODE); url = server.url
    else: server, url = serve()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge'); ctx = browser.new_context(viewport={'width': 1366, 'height': 768}, accept_downloads=True); ctx.add_init_script('window.print = () => { window.__prints = (window.__prints || 0) + 1 }')
        pg = ctx.new_page(); watch(pg); pg.goto(url); a = App(pg, url)
        for t in [setup, raw_materials, documents, to_metres, open_documents, still_works, to_feet, refused, product_master, excel, roles]: print(f'\n-- {t.__name__}'); t(a)
        for t in [screens, upgrade]:
            print(f'\n-- {t.__name__}')
            try: t(a, browser)
            except Exception as e: check('!!', f'{t.__name__} stopped early', False, str(e)[:600])
        bad = [e for e in errors if not (SERVER and re.search('status of 400|Failed to (load|fetch)|ERR_CONNECTION|NetworkError', str(e)))]; check('X', 'No script errors in any page', not bad, str(bad[:5])); browser.close()
    if SERVER: server.kill(); r = server.tool('--check'); check('X', 'The server’s own check finds every balance equal to its movements', 'All good' in r.stdout, r.stdout + r.stderr)
    else: server.shutdown()
    bad = [r for r in results if not r[2]]; done = {int(r[0]) for r in results if r[0].isdigit()}; missing = sorted(set(range(1, 19)) - done)
    print(f'\n{len(results) - len(bad)} of {len(results)} passed. Numbered tests run: {len(done)} of 18.' + (f' NOT RUN: {missing}' if missing else ''))
    for r in bad: print('FAILED', r[0], r[1], '|', r[3][:900])
    sys.exit(1 if bad or missing else 0)


if __name__ == '__main__': main()
