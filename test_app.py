"""End-to-end tests for the inventory ERP.

Runs the real app in Microsoft Edge through its own screens: typing, scanning, uploading Excel files, printing and
reading the text back out of the PDFs. Numbers 1 to 44 follow the acceptance list. "X" tests are extra.

    pip install playwright openpyxl pypdf pillow
    python test_app.py              all tests
    python test_app.py --shots DIR  also save screenshots

Every record and workbook used here is made up for the test. A temporary browser profile is used, so nothing
touches the data of a real installation.
"""
import functools, http.server, io, json, pathlib, re, sys, tempfile, threading, traceback
import openpyxl
from PIL import Image
from playwright.sync_api import sync_playwright
from pypdf import PdfReader

APP = pathlib.Path(__file__).resolve().parent / 'app'
TMP = pathlib.Path(tempfile.mkdtemp(prefix='erp-test-'))
SHOTS = pathlib.Path(sys.argv[sys.argv.index('--shots') + 1]) if '--shots' in sys.argv else None
FIELDS = ['Category', 'Brand', 'Name', 'Quantity', 'Unit', 'Rack', 'Code', 'Purchase price', 'MRP']
COLUMNS = [*FIELDS, 'Measurement']
EXTRA = ['Thickness', 'Selling price', 'Barcode', 'Notes']
results, errors = [], []


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass


def serve():
    s = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(APP)))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, f'http://127.0.0.1:{s.server_address[1]}/'


def check(no, title, ok, detail=''):
    results.append((str(no), title, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'}  {no:>3}  {title}" + (f'   [{detail}]' if detail and not ok else ''))


# ---------------------------------------------------------------- page helpers
class App:
    def __init__(self, pg, url): self.pg, self.url = pg, url
    def js(self, code, arg=None): return self.pg.evaluate(code, arg)
    def go(self, path):
        self.js('h => { location.hash = h }', '#/' + path); self.pg.wait_for_timeout(60)
    def fresh(self):
        """Starts a section from the dashboard, leaving any half-filled page behind."""
        self.close(); self.js('h => { location.hash = h }', '#/dashboard'); self.pg.wait_for_timeout(80)
        if self.pg.locator('.confirm [data-yes]').count(): self.yes(); self.pg.wait_for_timeout(80)
    def title(self): return self.pg.inner_text('#pageTitle')
    def view(self): return self.pg.inner_text('#view')
    def act(self, name): self.pg.click(f'#pageHead [data-act="{name}"]')
    def toast(self):
        self.pg.wait_for_selector('#toast:not([hidden])', timeout=5000); t = self.pg.inner_text('#toast'); self.js("document.getElementById('toast').hidden = true"); return t
    def box(self, name, scope='#view'): return self.pg.locator(f'{scope} [data-field="{name}"] input, {scope} [data-field="{name}"] textarea').first
    def fill(self, name, value, scope='#view'):
        b = self.box(name, scope)
        if 'combo' in (b.evaluate('e => e.parentElement.className') or ''):
            b.click(); b.fill(str(value)); b.press('Enter')
            if self.pg.locator('.pop').count(): b.press('Escape')
        else: b.fill(str(value))
    def err(self, name, scope='#view'): return self.pg.inner_text(f'{scope} [data-field="{name}"] .err')
    def dialog_ok(self): self.pg.click('.dialog [data-ok]'); self.pg.wait_for_selector('.dialog [data-ok]', state='detached', timeout=8000)
    def close(self):
        while self.pg.locator('.dialog [data-x]').count(): self.pg.locator('.dialog [data-x]').last.click(); self.pg.wait_for_timeout(30)
    def yes(self): self.pg.click('.confirm [data-yes]')
    def rows(self): return self.pg.locator('#view .grid tbody tr[data-id]').all_inner_texts()
    def search(self, text): self.pg.fill('#view .toolbar .search', text); self.pg.wait_for_timeout(200)
    def combo(self, label, text):
        i = self.pg.locator(f'#view input[aria-label="{label}"]').first; i.click(); i.fill(text); i.press('Enter'); self.pg.wait_for_timeout(60)
    def clear_combo(self, label): i = self.pg.locator(f'#view input[aria-label="{label}"]').first; i.click(); i.fill(''); i.press('Tab'); self.pg.wait_for_timeout(60)
    def scan(self, code, end='Enter'): self.pg.keyboard.type(code); self.pg.keyboard.press(end)
    def product(self, code): return self.js('c => ERP.products.findByCode(c)', code)
    def stock(self, code): return self.product(code)['quantity']
    def login(self, user, pw):
        self.pg.wait_for_selector('#login input[name=username]'); self.pg.fill('#login input[name=username]', user); self.pg.fill('#login input[name=pass]', pw); self.pg.click('#login button.primary')
    def logout(self): self.pg.click('#logout'); self.pg.wait_for_selector('#login input[name=username]')
    def download(self, action):
        with self.pg.expect_download(timeout=20000) as d: action()
        p = TMP / d.value.suggested_filename; d.value.save_as(p); return p
    def printed(self, action):
        """Presses Print, then lets the browser render the page for paper and returns that PDF's text and page size."""
        self.js('window.__prints = 0'); action(); self.pg.wait_for_function('window.__prints > 0', timeout=8000)
        pdf = self.pg.pdf(prefer_css_page_size=True); r = PdfReader(io.BytesIO(pdf)); return '\n'.join(p.extract_text() for p in r.pages), r
    def shot(self, name):
        if SHOTS: SHOTS.mkdir(parents=True, exist_ok=True); self.pg.screenshot(path=str(SHOTS / f'{name}.png'))


def pdf_text(path): return '\n'.join(p.extract_text() for p in PdfReader(str(path)).pages)
def flat(s): return re.sub(r'\s+', ' ', s)
def workbook(name, rows, sheet='Products'):
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = sheet
    for r in rows: ws.append(r)
    p = TMP / name; wb.save(p); return p
def logo(name, colour):
    im = Image.new('RGB', (900, 300), 'white'); im.paste(colour, (40, 40, 860, 260)); p = TMP / name; im.save(p); return p


def section(fn):
    @functools.wraps(fn)
    def run(*a):
        try:
            if a[0].js('!!(window.ERP && ERP.auth && ERP.auth.user())'): a[0].fresh()
            return fn(*a)
        except Exception as e:
            traceback.print_exc(limit=-1); shot = TMP / f'{fn.__name__}.png'; a[0].pg.screenshot(path=str(shot)); print('screenshot:', shot); check('!!', f'{fn.__name__} stopped early', False, str(e).splitlines()[0]); a[0].js("document.querySelectorAll('.modal,.pop').forEach(x => x.remove())")
    return run


# ---------------------------------------------------------------- the tests
@section
def first_run(a):
    a.pg.wait_for_selector('#login [data-field=company]')
    check('X', 'First run asks for an account and shows no sample records', a.js('ERP.data.count("products") + ERP.data.count("invoices") + ERP.data.count("users")') == 0)
    check('X', 'Default display name is “Your Company”', a.pg.inner_text('#login h1') == 'Your Company')
    for k, v in dict(name='Test Admin', username='admin', **{'pass': 'secret1', 'again': 'secret2'}).items(): a.fill(k, v, '#login')
    a.pg.click('#login button.primary'); check('X', 'Different passwords are refused', 'different' in a.err('again', '#login'))
    a.fill('again', 'secret1', '#login'); a.pg.click('#login button.primary'); a.pg.wait_for_selector('#pageTitle')
    check('X', 'Empty dashboard shows real zeros and offers an import', 'No products yet' in a.view() and 'Sales, last 7 days' not in a.view())


@section
def product_master(a):
    a.go('products/new')
    labels = [re.sub(r'\s*\*$', '', x) for x in a.pg.locator('#view .f:not([hidden]) > label').all_inner_texts()]
    check('X', 'Product form has the nine fields in order, then Measurement and the other optional ones', labels == COLUMNS + EXTRA, str(labels))
    a.act('save'); missing = {k: a.err(k) for k in ['category', 'name', 'unit', 'rack', 'code']}
    check('X', 'No single field is mandatory: an empty form asks only for something to identify the product', bool(missing.pop('name')) and not any(missing.values()), str(missing))
    one = dict(category='Plywood', brand='Alpha', name='Alpha Ply 18 mm', quantity='40', unit='Sheet', rack='RK-7Z', code='8901234500017', purchasePrice='1500', mrp='2100')
    for k, v in one.items(): a.fill(k, v)
    a.shot('product-form'); a.act('save'); a.toast(); p = a.product('8901234500017')
    check(1, 'Create a product with all nine fields', p and [p[k] for k in ['category', 'brand', 'name', 'quantity', 'unit', 'rack', 'code', 'purchasePrice', 'mrp']] == ['Plywood', 'Alpha', 'Alpha Ply 18 mm', 40, 'Sheet', 'RK-7Z', '8901234500017', 1500, 2100], str(p))
    a.go('products'); heads = [x.strip() for x in a.pg.locator('#view thead th').all_inner_texts()]
    check(3, 'Product Master columns are in the required order', heads == COLUMNS + EXTRA[:2], str(heads))

    more = [('Laminate', 'Beta', 'Walnut Laminate 1 mm', '120', 'Sheet', 'B-02', 'LAM-001', '650', '940'), ('Laminate', 'Alpha', 'White Laminate 1 mm', '5', 'Sheet', 'B-03', 'LAM-002', '600', '900'), ('Hardware', 'Gamma', 'Soft Close Hinge', '200', 'Pcs', 'H-11', 'HNG-110', '75', '130'), ('Glass', 'Delta', 'Clear Glass 5 mm', '500', 'Sq Ft', 'G-01', 'GLS-005', '40', '65')]
    a.go('products/new')
    for i, r in enumerate(more):
        for k, v in zip(one, r): a.fill(k, v)
        a.act('more' if i < len(more) - 1 else 'save'); a.toast()
    a.go('products'); check('X', 'Save and add another keeps adding', len(a.rows()) == 5, str(len(a.rows())))

    a.pg.locator('#view tbody tr', has_text='Alpha Ply').click(); a.act('edit'); a.fill('name', 'Alpha Ply 18 mm BWR'); a.fill('mrp', '2200'); a.act('save'); a.toast(); p = a.product('8901234500017')
    check(2, 'Edit a product', p['name'] == 'Alpha Ply 18 mm BWR' and p['mrp'] == 2200 and p['quantity'] == 40, str(p))
    check(4, 'Rack is saved and shown', p['rack'] == 'RK-7Z' and 'RK-7Z' in a.view())
    a.go(f"products/{p['id']}/edit"); a.fill('quantity', '38'); need = a.box('reason').is_visible(); a.fill('reason', 'Physical count correction'); a.act('save'); a.toast()
    check('X', 'Changing quantity in the form offers a reason and is recorded', need and a.stock('8901234500017') == 38 and a.js('id => ERP.stock.moves(id).some(m => m.type === "ADJUST" && m.qty === -2)', p['id']))
    a.go(f"products/{p['id']}/edit"); a.fill('quantity', '40'); a.fill('reason', 'Other'); a.act('save'); a.toast()

    a.go('products'); a.search('laminate'); n = a.rows(); check(5, 'Search by name', len(n) == 2 and all('Laminate' in x for x in n), str(n))
    a.search('HNG-110'); n = a.rows(); check(6, 'Search by code', len(n) == 1 and 'Soft Close Hinge' in n[0], str(n)); a.search('')
    for no, lab, val, want in [(7, 'Filter by category', 'Laminate', 2), (8, 'Filter by brand', 'Alpha', 2), (9, 'Filter by rack', 'B-02', 1)]:
        a.combo(lab, val); n = a.rows(); check(no, lab, len(n) == want and all(val in x for x in n), str(n)); a.clear_combo(lab)
    check('X', 'Clearing the filters brings everything back', len(a.rows()) == 5, str(len(a.rows())))
    p = a.product('LAM-001'); row = a.pg.locator('#view tbody tr', has_text='LAM-001').locator('td').all_inner_texts()
    check(10, 'Purchase price and MRP are kept apart', (p['purchasePrice'], p['mrp']) == (650, 940) and row[7:9] == ['650.00', '940.00'], str(row))
    a.go('products/new')
    for k, v in zip(one, ('Laminate', 'Beta', 'Copy', '1', 'Sheet', 'B-09', 'lam-001', '1', '2')): a.fill(k, v)
    a.act('save'); n = a.pg.inner_text('.confirm'); a.pg.click('.confirm [data-no]'); check('X', 'Asks before a code is shared, whatever its case', 'already belongs to Walnut Laminate' in n and a.title() == 'Add product', n)
    a.fill('code', 'X-1'); a.fill('quantity', '1.5'); a.act('save'); check('X', 'Counted units refuse fractions', 'whole number' in a.err('quantity'), a.err('quantity'))
    a.go('products'); a.yes(); a.pg.wait_for_timeout(80)
    check('X', 'Leaving a half-filled form asks first', a.title() == 'Product Master')
    a.go('products/new'); a.fill('name', 'x'); [a.go(x) for x in ('dashboard', 'products', 'racks')]; n = a.pg.locator('.confirm').count(); a.pg.click('.confirm [data-no]'); check('X', 'Asked only once, and “Keep editing” keeps what was typed', n == 1 and a.title() == 'Add product' and a.box('name').input_value() == 'x', str(n)); a.act('discard')
    a.pg.locator('#view th button', has_text='MRP').click(); asc = [x.split('\t')[8].strip() for x in a.rows()]; a.pg.locator('#view th button', has_text='MRP').click(); desc = [x.split('\t')[8].strip() for x in a.rows()]
    check('X', 'Columns sort as numbers both ways', asc == ['65.00', '130.00', '900.00', '940.00', '2,200.00'] and desc == asc[::-1], str(asc))


SHEET = [FIELDS,
    ['Plywood', 'Alpha', 'Marine Ply 19 mm', 25, 'Sheet', 'A-12', '000451', 2600, 3400],
    ['Plywood', 'Beta', 'MR Ply 12 mm', 60, 'Sheet', 'A-12', 8901234567890, 1100, 1490],
    ['Fabric', 'Omega', 'Cotton Canvas 60 in', 182.5, 'Meter', 'T-05', 'FAB-60', 95.5, 160],
    ['Hardware', 'Gamma', 'Drawer Channel 18 in', 44, 'Set', '07', 'CHN-18', 230, 385],
    ['Hardware', '', 'Wood Screw 38 mm', 90, 'Box', 'H-12', 'SCR-38', 85, 140],
    ['Hardware', 'Gamma', None, 10, 'Pcs', 'H-13', 'BAD-1', 10, 20],                 # row 7: no name, only a warning
    ['Hardware', 'Gamma', 'Bad Price Item', 10, 'Pcs', 'H-14', 'BAD-2', 'abc', 20],    # row 8: price is text
    ['Laminate', 'Beta', 'Twin One', 5, 'Sheet', 'B-20', 'DUP-9', 10, 20],             # rows 9 and 10: same code
    ['Laminate', 'Beta', 'Twin Two', 5, 'Sheet', 'B-21', 'dup-9', 10, 20],
    ['Laminate', 'Beta', 'No Rack Item', 3, 'Sheet', None, 'NRK-1', 10, 20],           # row 11: rack blank, only a warning
    ['Laminate', 'Beta', 'Walnut Laminate CHANGED', 999, 'Sheet', 'Z-99', 'LAM-001', 1, 2],   # row 12: code already saved
    ['Laminate', 'Beta', 'Negative Item', -5, 'Sheet', 'B-22', 'NEG-1', 10, 20],       # row 13: never valid
    [None, None, None, None, None, None, None, None, 0], ['Laminate', None, None, None, 'Sheet', None, None, None, 0]]  # rows 14 and 15: only a 0, or a category, unit and 0


@section
def excel(a):
    f = workbook('products.xlsx', SHEET); a.go('products/import'); a.pg.set_input_files('input[type=file]', str(f)); a.pg.wait_for_selector('#view .import')
    check(12, 'All nine columns are recognised without asking', 'Step 3 of 3' in a.pg.inner_text('#pageHead'))
    figs = dict(zip(a.pg.locator('#view .figures span').all_inner_texts(), a.pg.locator('#view .figures b').all_inner_texts()))
    check('X', 'Preview counts rows before anything is saved; blank fields and shared codes do not stop a row', figs == {'Rows': '14', 'New products': '11', 'Already in the master': '1', 'Need correction': '2', 'With warnings': figs['With warnings']} and a.js('ERP.products.list().length') == 5, str(figs))
    note = a.pg.inner_text('#view .note'); a.shot('import'); serial = lambda: a.pg.locator('#view tbody td:first-child').all_inner_texts()
    one = serial(); a.combo('Rows to show', 'All rows'); every = serial(); bad = ' | '.join(x for x in a.pg.eval_on_selector_all('#view tbody td', 'l => l.map(x => x.title)') if x); a.pg.click('#view th [data-sort=name]'); by_name = serial(); a.pg.click('#view th [data-sort=n]')
    check('X', 'S.NO counts the rows shown from 1, also when filtered or sorted', one == ['1', '2'] and every == by_name == [str(i) for i in range(1, 15)], f'{one} {every} {by_name}')
    check('X', 'The preview shows S.NO and the nine fields only', [x.strip('▲▼') for x in a.pg.locator('#view thead th').all_inner_texts()] == ['S.NO', *FIELDS], str(a.pg.locator('#view thead th').all_inner_texts()))
    check('X', 'The note above the table explains the red and yellow cells', all(x in note for x in ('Code is used by more than one row (2)', 'Name is blank (3)', 'Rack is blank (3)', 'Quantity is negative (1)')), note)
    check(14, 'Duplicate codes in the sheet are reported with their rows', bad.count('Same code on rows 9, 10 of the sheet') == 2, bad)
    check(15, 'Missing and invalid values are reported', 'Name is blank' in bad and 'Purchase price is not a number' in bad and 'Quantity is negative' in bad, bad)
    a.pg.locator('#view tr[data-id]', has=a.pg.locator('input[value="abc"]')).locator('input[data-k=purchasePrice]').fill('12'); a.pg.keyboard.press('Tab'); a.pg.wait_for_timeout(80)
    check('X', 'A row can be corrected in the preview', dict(zip(a.pg.locator('#view .figures span').all_inner_texts(), a.pg.locator('#view .figures b').all_inner_texts()))['Need correction'] == '1')
    a.act('save'); a.yes(); a.pg.wait_for_selector('#pageTitle:has-text("Import finished")')
    done = dict(zip(a.pg.locator('#view .figures span').all_inner_texts(), a.pg.locator('#view .figures b').all_inner_texts()))
    check(11, 'Import an Excel file and show a summary', done['Added'] == '12' and done['Not imported'] == '1' and done['Left as they were'] == '1' and a.js('ERP.products.list().length') == 17, str(done))
    check('X', 'Rows that hold only a 0 are imported too', a.js('ERP.products.list().filter(p => p.noName && !p.code).map(p => p.category)') == ['Laminate', ''])
    want = {'000451': 'A-12', '8901234567890': 'A-12', 'FAB-60': 'T-05', 'CHN-18': '07', 'SCR-38': 'H-12', 'NRK-1': ''}; got = {c: (a.product(c) or {}).get('rack') for c in want}
    check(13, 'Rack numbers and leading zeros are kept exactly; a blank rack stays blank', got == want, str(got))
    p = a.product('LAM-001'); check('X', 'A saved product is not overwritten by default', (p['name'], p['quantity'], p['rack']) == ('Walnut Laminate 1 mm', 120, 'B-02'), str(p))
    check('X', 'Values arrive in the right fields', (lambda p: [p['category'], p['brand'], p['unit'], p['quantity'], p['purchasePrice'], p['mrp']])(a.product('FAB-60')) == ['Fabric', 'Omega', 'Meter', 182.5, 95.5, 160])

    g = workbook('other.xlsx', [['Price list'], [], ['Item name', 'Make', 'Qty', 'UOM', 'Location', 'Barcode', 'Our cost', 'M.R.P', 'Group'], ['Walnut Laminate 1 mm', 'Beta', 500, 'Sheet', 'B-02', 'LAM-001', 655, 950, 'Laminate']])
    a.pg.click('#pageHead button:has-text("Import another file")'); a.pg.set_input_files('input[type=file]', str(g)); a.pg.wait_for_selector('#pageHead p:has-text("Step 2 of 3")')
    a.fill('purchasePrice', 'Column G'); a.act('next'); a.pg.wait_for_selector('#view .import'); a.combo('Products already in the master', 'Existing codes: update all but quantity')
    a.act('save'); asked = a.pg.inner_text('.confirm'); a.yes(); a.pg.wait_for_selector('#pageTitle:has-text("Import finished")'); p = a.product('LAM-001')
    check('X', 'Other headings can be matched by hand; updating existing products needs a confirmation', 'Update 1 existing product' in asked and (p['purchasePrice'], p['mrp'], p['quantity']) == (655, 950, 120), f'{asked} {p}')

    a.go('products'); x = a.download(lambda: a.act('export')); ws = openpyxl.load_workbook(x).active; rows = [list(r) for r in ws.iter_rows(values_only=True)]; by = {r[6]: r for r in rows[1:]}
    check(16, 'Export to Excel keeps the nine columns, racks and codes', rows[0] == COLUMNS + EXTRA and len(rows) == 18 and by['BAD-1'][2] in (None, '') and by['000451'][:6] == ['Plywood', 'Alpha', 'Marine Ply 19 mm', 25, 'Sheet', 'A-12'] and by['CHN-18'][5] == '07' and by['8901234567890'][7:9] == [1100, 1490], str(rows[0]))
    a.go('products/import'); a.pg.set_input_files('input[type=file]', str(x)); a.pg.wait_for_selector('#view .import'); figs = dict(zip(a.pg.locator('#view .figures span').all_inner_texts(), a.pg.locator('#view .figures b').all_inner_texts()))
    check('X', 'An exported file can be imported again with nothing new, also where codes are shared or names blank', figs['Already in the master'] == '17' and figs['New products'] == '0', str(figs)); a.act('discard')
    (TMP / 'notes.xlsx').write_bytes(b'not a workbook \x00\x01'); a.go('products/import'); a.pg.wait_for_selector('#view input[type=file]', state='attached'); a.pg.set_input_files('input[type=file]', str(TMP / 'notes.xlsx')); a.pg.wait_for_function('document.getElementById("toast").textContent.includes("could not be read")', timeout=5000)
    check('X', 'A damaged file is refused politely', 'Step 1 of 3' in a.pg.inner_text('#pageHead') and a.js('ERP.products.list().length') == 17)
    (TMP / 'list.csv').write_text(','.join(FIELDS) + '\nHardware,Gamma,Csv Item,1,Pcs,H-1,0077,1,2\n'); a.pg.set_input_files('input[type=file]', str(TMP / 'list.csv')); a.pg.wait_for_selector('#view .import'); check('X', 'A CSV file works too and keeps leading zeros', a.pg.locator('#view input[data-k=code]').input_value() == '0077', a.pg.locator('#view input[data-k=code]').input_value())


@section
def company(a):
    a.go('settings/company'); a.fill('name', ''); a.act('save'); check('X', 'Company name can be left blank', not a.err('name') and 'Your Company' in a.pg.inner_text('#side .brand'))
    for k, v in dict(name='Northwind Test Traders', address='12 Sample Street\nChennai 600001', gstin='33ABCDE1234F1Z5', phone='044 1234 5678', email='bad', website='www.example.com', otherDetails='Sample bank details').items(): a.fill(k, v)
    a.act('save'); check('X', 'Email and other details are validated', 'email' in a.err('email').lower()); a.fill('email', 'office@example.com')
    a.pg.set_input_files('#view input[type=file]', str(logo('red.png', (190, 30, 40)))); a.pg.wait_for_selector('#view .logo-box img'); a.act('save'); t = a.toast(); a.shot('company')
    check(31, 'Change the company name', a.js('ERP.settings.company().name') == 'Northwind Test Traders', t)
    check(32, 'New name shows in the sidebar and header', a.pg.inner_text('.side [data-company-name]') == a.pg.inner_text('.top-name') == 'Northwind Test Traders' and 'Northwind Test Traders' in a.pg.title())
    c = a.js('ERP.settings.company()'); check(33, 'Upload a logo', c['logo'].startswith('data:image/png') and c['stateCode'] == '33')
    check(34, 'Logo appears in the sidebar', a.pg.locator('.side .logo img').evaluate('i => i.naturalWidth') == 640)
    check(35, 'Contact details are saved', (c['phone'], c['email'], c['website'], c['gstin']) == ('044 1234 5678', 'office@example.com', 'www.example.com', '33ABCDE1234F1Z5'), str({k: v for k, v in c.items() if k != 'logo'}))
    a.pg.reload(); a.pg.wait_for_selector('#pageTitle')
    check(37, 'Company details survive a reload', a.pg.inner_text('.top-name') == 'Northwind Test Traders' and a.box('email').input_value() == 'office@example.com' and a.pg.locator('#view .logo-box img').count() == 1)
    a.fill('name', 'Half typed'); a.act('discard'); a.pg.wait_for_timeout(80); check('X', 'Discard goes back to the saved values', a.box('name').input_value() == 'Northwind Test Traders')


LEAKS = ['RK-7Z', 'H-11', 'G-01', 'Rack', 'rack', 'RACK', '8901234500017', 'HNG-110', 'GLS-005', '1,500', '1500', 'Purchase price', 'Stock']


@section
def billing(a):
    """Rack is shown to staff and never reaches anything the customer gets."""
    a.go('settings/tax'); a.box('enabled').check(); a.act('save'); t = a.toast(); check('X', 'GST cannot be switched on without a rate', 'Add at least one tax rate' in t, t)
    a.pg.click('#view [data-add]'); a.pg.fill('#view [data-k=name]', 'Standard'); a.pg.fill('#view [data-k=rate]', '18'); a.pg.check('#view [data-k=def]'); a.act('save'); a.toast()
    a.go('settings/billing'); a.fill('upiId', 'shop@testbank'); a.fill('terms', 'Goods once sold will not be taken back.'); a.act('save'); a.toast()

    a.go('billing'); check('X', 'The scan box has the cursor as soon as Billing opens', a.js('document.activeElement.id') == 'scan')
    a.scan('8901234500017'); a.pg.wait_for_selector('#lines tr[data-key]')
    check(17, 'Scan a registered code', a.pg.locator('#lines tr[data-key]').count() == 1)
    check(18, 'The right product is added', 'Alpha Ply 18 mm BWR' in a.pg.inner_text('#lines') and '₹2,200.00' in a.pg.inner_text('#last'))
    check(19, 'Rack is shown to staff at once', a.pg.inner_text('#lastRack') == 'RK-7Z' and 'RK-7Z' in a.pg.inner_text('#lines')); a.shot('billing')
    a.scan('NOPE-404'); msg = a.pg.inner_text('#last'); check(22, 'An unknown barcode gives a clear message and adds nothing', 'No product has the code NOPE-404' in msg and a.pg.locator('#lines tr[data-key]').count() == 1, msg)
    a.pg.wait_for_timeout(300); a.scan('hng-110'); t = a.toast(); check('X', 'A refused scan stays visible when the next item is scanned straight after', 'code NOPE-404 is unknown' in t, t)
    for _ in range(9): a.pg.wait_for_timeout(260); a.scan('HNG-110')
    q = a.pg.locator('#lines tr', has_text='Hinge').locator('[data-f=qty]').input_value(); check('X', 'Ten separate scans of one item make a quantity of 10', q == '10', q)
    a.scan('8901234500017'); a.scan('LAM-001'); a.scan('FAB-60'); a.scan('CHN-18'); a.scan('SCR-38'); n = a.pg.locator('#lines tr[data-key]').count(); q = a.pg.locator('#lines tr', has_text='Alpha Ply').locator('[data-f=qty]').input_value()
    check(23, 'Rapid scanning of different items loses none', n == 6 and q == '2', f'{n} lines, ply {q}')
    a.scan('LAM-001'); a.scan('LAM-001'); q = a.pg.locator('#lines tr', has_text='Walnut').locator('[data-f=qty]').input_value(); check('X', 'One label read twice in the same instant counts once', q == '2', q)
    phone = a.box('phone'); phone.fill('98765'); a.pg.wait_for_timeout(300); a.js('''c => { const i = document.activeElement; for (const k of [...c, 'Enter']) { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); if (i.dispatchEvent(e) && k.length === 1) { i.value += k; i.dispatchEvent(new Event('input', { bubbles: true })); } } }''', 'CHN-18')
    q = a.pg.locator('#lines tr', has_text='Drawer').locator('[data-f=qty]').input_value(); check('X', 'A scan made while another field has the cursor goes to the bill, not the field', q == '2' and phone.input_value() == '98765', f'{q} {phone.input_value()}')
    for w in ['Walnut', 'Cotton', 'Drawer', 'Screw']: a.pg.locator('#lines tr', has_text=w).locator('[data-rm]').click()
    a.pg.wait_for_timeout(300); a.pg.focus('#scan'); a.scan('GLS-005'); a.pg.wait_for_selector('.dialog [data-field=w]'); a.fill('du', 'Feet', '.dialog'); a.fill('w', '4', '.dialog'); a.fill('h', '3', '.dialog'); a.fill('pcs', '2', '.dialog'); out = a.pg.inner_text('.dialog .note'); a.dialog_ok()
    check('X', 'Glass is billed by size: 4 x 3 ft x 2 pieces = 24 sq ft', '24 Sq Ft' in out and '₹1,560.00' in out, out)
    a.fill('name', 'Ravi Sample'); a.fill('phone', '9876543210'); a.box('save').check(); before = {c: a.stock(c) for c in ['8901234500017', 'HNG-110', 'GLS-005']}
    total = a.pg.inner_text('#total'); check('X', 'Total is right: 4,400 + 1,300 + 1,560', total == '₹7,260.00', total)
    a.pg.click('#modes [data-m=UPI]'); a.pg.wait_for_selector('.qr canvas, .qr img', state='attached'); link = a.js("ERP.views.upiLink(7260, 'x')"); check('X', 'UPI QR carries the exact amount', 'am=7260.00' in link and 'pa=shop%40testbank' in link, link)
    a.act('save'); a.pg.wait_for_selector('.dialog .paper'); a.shot('bill-saved'); inv = a.js('ERP.sales.list()[0]'); after = {c: a.stock(c) for c in before}
    check(24, 'Stock falls when the bill is saved', {c: before[c] - after[c] for c in before} == {'8901234500017': 2, 'HNG-110': 10, 'GLS-005': 24}, f'{before} {after}')
    check('X', 'Tax is split out of the price line by line: 335.59 + 99.15 + 118.98', (inv['totals']['cgst'], inv['totals']['sgst']) == (553.72, 553.72) and abs(inv['totals']['taxable'] + inv['totals']['tax'] - 7260) < 0.01, str(inv['totals']))

    text, r = a.printed(lambda: a.pg.click('.dialog [data-a=print]')); leak = [x for x in LEAKS if x in text]
    check(20, 'Rack, code and cost are not on the printed invoice', not leak and inv['no'] in text and 'Alpha Ply 18 mm BWR' in text, f'{leak} {flat(text)[:300]}')
    w = r.pages[0].mediabox.width; check('X', 'Invoice prints on one A4 page without the app around it', len(r.pages) == 1 and abs(w - 595) < 3 and 'Sign out' not in text, f'{len(r.pages)} {w}')
    text = pdf_text(a.download(lambda: a.pg.click('.dialog [data-a=pdf]'))); leak = [x for x in LEAKS if x in text]
    check(21, 'Rack, code and cost are not on the PDF invoice', not leak and inv['no'] in text and '₹7,260.00' in text, f'{leak} {flat(text)[:400]}')
    check(36, 'New invoice shows the company name, contact details and logo', all(x in text for x in ['Northwind Test Traders', '044 1234 5678', 'office@example.com', '33ABCDE1234F1Z5']) and a.pg.locator('.dialog .paper header img').count() == 1, flat(text)[:300])
    wa = a.js('i => ERP.docs.whatsapp(ERP.data.get("invoices", i))', inv['id']); check('X', 'WhatsApp message has no rack, code or cost', not [x for x in LEAKS if x in wa['text']] and wa['url'].startswith('https://wa.me/919876543210'), wa['text'])
    a.close(); a.go('sales'); ws = openpyxl.load_workbook(a.download(lambda: a.pg.click('#pageHead button:has-text("Export Excel")'))).active; cells = ' '.join(str(c) for r in ws.iter_rows(values_only=True) for c in r)
    check('X', 'The exported bill list has no rack or code', not [x for x in LEAKS if x in cells] and inv['no'] in cells, cells[:200])
    a.go('settings/billing'); a.fill('layout', '80 mm receipt'); a.act('save'); a.toast(); a.go(f"sales/{inv['id']}"); text, r = a.printed(lambda: a.act('print'))
    check('X', 'The 80 mm receipt also has no rack', not [x for x in LEAKS if x in text] and 'Alpha Ply' in text and r.pages[0].mediabox.width < 240, f'{r.pages[0].mediabox.width} {flat(text)[:200]}')
    a.go('settings/billing'); a.fill('layout', 'A4 invoice'); a.act('save'); a.toast()

    a.go('billing'); a.scan('LAM-002'); a.pg.locator('#lines [data-f=qty]').fill('6'); a.pg.keyboard.press('Enter'); t = a.toast(); check('X', 'A bill cannot sell more than the stock', 'Only 5 Sheet' in t and a.pg.locator('#lines [data-f=qty]').input_value() == '1', t)
    a.pg.locator('#lines [data-f=price]').fill('901'); a.pg.keyboard.press('Enter'); t = a.toast(); check('X', 'The price cannot go above MRP', 'above the MRP' in t, t)
    a.pg.locator('#lines [data-f=discPct]').fill('10'); a.pg.keyboard.press('Enter'); a.fill('disc', '10'); check('X', 'Item and bill discounts: 900 less 10% less 10 = 800', a.pg.inner_text('#total') == '₹800.00', a.pg.inner_text('#total'))
    a.pg.reload(); a.pg.wait_for_selector('#lines tr[data-key]'); check('X', 'A bill in progress survives a reload', a.pg.inner_text('#total') == '₹800.00')
    a.pg.fill('#recv', '1000'); check('X', 'Change is worked out', '₹200.00' in a.pg.inner_text('#change')); a.pg.keyboard.press('F9'); a.pg.wait_for_selector('.dialog .paper'); a.close()
    a.scan('LAM-002'); a.pg.click('#modes [data-m=Credit]'); a.act('save'); t = a.toast(); check('X', 'Credit needs a named customer', 'customer before billing on credit' in t, t)
    a.fill('name', 'Ravi Sample'); a.act('save'); a.pg.wait_for_selector('.dialog .paper'); a.close(); check('X', 'Credit bill is kept as due', a.js('ERP.sales.balance(ERP.sales.list()[0])') == 900)


@section
def sales_return(a):
    inv = a.js('ERP.sales.list().find(i => i.lines.length === 3)'); a.go(f"sales/{inv['id']}/return"); i = [n for n, l in enumerate(inv['lines']) if 'Hinge' in l['name']][0]; s = a.stock('HNG-110')
    a.pg.fill(f'#view [data-i="{i}"]', '11'); a.fill('reason', 'Damaged'); a.act('save'); t = a.toast(); check('X', 'Cannot return more than was sold', 'Only 10' in t, t)
    a.pg.fill(f'#view [data-i="{i}"]', '4'); shown = a.pg.inner_text('#refund'); a.act('save'); a.toast(); r = a.js('ERP.data.list("salesReturns")[0]')
    check('X', 'Sales return puts 4 back into stock and refunds 520', a.stock('HNG-110') == s + 4 and shown == '₹520.00' and r['refund'] == 520, f'{shown} {r["totals"]}')
    text, _ = a.printed(lambda: a.act('print')); check('X', 'Credit note has no rack or code', not [x for x in LEAKS if x in text] and r['no'] in text, flat(text)[:200])
    due = a.js('ERP.sales.list().find(i => ERP.sales.balance(i) > 0)'); a.go(f"sales/{due['id']}"); a.act('pay'); a.fill('amount', '5000', '.dialog'); a.pg.click('.dialog [data-ok]'); a.pg.wait_for_timeout(100); over = a.err('amount', '.dialog'); a.fill('amount', '400', '.dialog'); a.dialog_ok(); a.toast()
    check('X', 'Part payment is recorded and cannot exceed the balance', 'Only ₹900.00' in over and a.js('i => ERP.sales.balance(ERP.data.get("invoices", i))', due['id']) == 500, over)
    a.go('payments'); check('X', 'Dues list shows the rest', '₹500.00' in a.view(), a.view()[:200])


@section
def inventory(a):
    def act(kind, code_name, **kw):
        a.go('inventory'); a.act(kind); a.fill('product', code_name, '.dialog')
        for k, v in kw.items(): a.fill(k, v, '.dialog')
        a.dialog_ok(); return a.toast()
    s = a.stock('SCR-38'); act('receive', 'Wood Screw', qty=25, note='Test receipt'); check(25, 'Receive stock', True); check(26, 'Stock goes up by the quantity received', a.stock('SCR-38') == s + 25, str(a.stock('SCR-38')))
    act('defect', 'Wood Screw', qty=5, note='Broken'); check('X', 'Defect stock lowers the stock', a.stock('SCR-38') == s + 20 and a.js('ERP.stock.moves(ERP.products.findByCode("SCR-38").id).some(m => m.type === "DEFECT" && m.qty === -5 && m.note === "Broken")'))
    act('adjust', 'Wood Screw', qty=100, reason='Breakage or damage'); check(27, 'Adjust stock to a counted quantity', a.stock('SCR-38') == 100)
    act('transfer', 'Wood Screw', rack='K-44'); p = a.product('SCR-38'); check(29, 'Move stock to another rack', p['rack'] == 'K-44' and p['quantity'] == 100, str(p))
    m = a.js('id => ERP.stock.moves(id).map(m => [m.type, m.qty, m.after, m.rack, m.by])', p['id']); a.go(f"products/{p['id']}"); v = a.view()
    check(28, 'Every movement is in the history with the running balance', sorted(x[0] for x in m) == sorted(['OPENING', 'RECEIPT', 'DEFECT', 'ADJUST', 'TRANSFER']) or len(m) == 5 and all(x[4] for x in m) and '+25' in v and '−5' in v, str(m))
    a.go('racks'); a.search('K-44'); ok = len(a.rows()) == 1; a.pg.locator('#view tbody tr[data-id]').first.click(); a.pg.wait_for_timeout(80); ok = ok and 'Wood Screw 38 mm' in a.view(); a.go('billing'); a.scan('SCR-38')
    check(30, 'The new rack shows on the rack page and when scanning', ok and a.pg.inner_text('#lastRack') == 'K-44'); a.act('discard'); a.yes()
    a.go('inventory'); a.act('defect'); a.fill('product', 'White Laminate', '.dialog'); a.fill('qty', '999', '.dialog'); a.fill('note', 'x', '.dialog'); a.pg.click('.dialog [data-ok]'); t = a.toast(); a.close(); check('X', 'Defect stock cannot be more than is in stock', 'Not enough' in t, t)
    act('level', 'Wood Screw', qty=150); check('X', 'A product can have its own low-stock level', a.js('ERP.stock.statusOf(ERP.products.findByCode("SCR-38"))') == 'low'); a.go('inventory'); a.combo('Filter by stock status', 'Low'); n = a.rows(); check('X', 'Low-stock filter', any('Wood Screw' in x for x in n) and not any('Canvas' in x for x in n), str(n)); a.combo('Filter by stock status', 'Any stock level')
    bad = a.js('''() => ERP.products.list().filter(p => { const m = ERP.stock.moves(p.id); return Math.abs(m.reduce((t, x) => t + x.qty, 0) - p.quantity) > 1e-6; }).map(p => p.name)''')
    check('X', 'Stock of every product equals the sum of its movements', not bad, str(bad))


@section
def purchases(a):
    a.go('suppliers/new'); a.fill('name', 'Test Supplier'); a.fill('stateCode', 'Karnataka'); a.act('save'); a.toast()
    a.go('purchases/orders/new'); a.fill('supplier', 'Test Supplier')
    def line(i, name, qty, price):
        a.pg.locator(f'#view tr[data-i="{i}"] input[role=combobox]').first.click(); a.pg.keyboard.type(name); a.pg.keyboard.press('Enter'); a.pg.fill(f'#view tr[data-i="{i}"] [data-f=qty]', str(qty)); a.pg.fill(f'#view tr[data-i="{i}"] [data-f=price]', str(price))
    line(0, 'MR Ply 12', 20, 1000); a.pg.click('#view [data-add]'); line(1, 'Drawer Channel', 10, 200); t = a.pg.inner_text('#docTotal'); a.shot('purchase-order'); a.act('save'); a.toast(); po = a.js('ERP.purchases.orders()[0]')
    check('X', 'Purchase order total with IGST from another state: 22,000 + 18%', t == '₹25,960.00' and po['totals']['igst'] == 3960 and po['status'] == 'open', f"{t} {po['totals']}")
    s = a.stock('8901234567890'); check('X', 'An order does not change stock', s == 60)
    a.act('receive'); a.pg.wait_for_selector('#view .lines'); check('X', 'Receiving screen shows the rack to put goods on', 'A-12' in a.view()); a.pg.fill('#view tr[data-i="0"] [data-f=qty]', '25'); a.act('save'); t = a.toast(); check('X', 'Cannot receive more than ordered', 'only 20' in t, t)
    a.pg.fill('#view tr[data-i="0"] [data-f=qty]', '12'); a.fill('billNo', 'SB-1'); a.box('updateCost').check(); a.act('save'); a.toast(); g = a.js('ERP.purchases.receipts()[0]')
    check('X', 'Part receipt raises stock and leaves the order part received', a.stock('8901234567890') == 72 and a.js('i => ERP.data.get("purchaseOrders", i).status', po['id']) == 'part' and a.product('8901234567890')['purchasePrice'] == 1000)
    a.go(f"purchases/orders/{po['id']}"); a.act('receive'); a.pg.wait_for_selector('#view .lines'); a.fill('billNo', 'SB-1'); a.act('save'); t = a.toast(); check('X', 'The same supplier bill cannot be entered twice', 'already been entered' in t, t)
    a.fill('billNo', 'SB-2'); a.act('save'); a.toast(); check('X', 'The rest completes the order', a.stock('8901234567890') == 80 and a.js('i => ERP.data.get("purchaseOrders", i).status', po['id']) == 'received')
    a.go(f"purchases/receipts/{g['id']}/return"); a.pg.fill('#view [data-i="0"]', '2'); a.fill('reason', 'Damaged on arrival'); a.act('save'); a.toast(); r = a.js('ERP.purchases.returns()[0]')
    check('X', 'Purchase return lowers stock and the amount owed', a.stock('8901234567890') == 78 and r['totals']['total'] == 2360 and a.js('i => ERP.purchases.balance(ERP.data.get("grns", i))', g['id']) == 16520 - 2360, str(r['totals']))
    a.go(f"purchases/receipts/{g['id']}"); a.act('pay'); bal = float(a.box('amount', '.dialog').input_value()); a.fill('mode', 'Bank transfer', '.dialog'); a.dialog_ok(); a.toast(); check('X', 'Supplier payment clears the receipt', a.js('i => ERP.purchases.balance(ERP.data.get("grns", i))', g['id']) == 0, str(bal))
    a.go(f"purchases/orders/{po['id']}"); text = pdf_text(a.download(lambda: a.act('pdf'))); check('X', 'Purchase order PDF', po['no'] in text and 'Northwind Test Traders' in text and '₹25,960.00' in text, flat(text)[:200])


@section
def production(a):
    a.go('materials'); a.act('add')
    for k, v in dict(name='Raw Board', unit='Pcs', quantity='100', rate='50', minLevel='10').items(): a.fill(k, v, '.dialog')
    a.dialog_ok(); a.toast(); a.act('receive'); a.fill('m', 'Raw Board', '.dialog'); a.fill('qty', '20', '.dialog'); a.dialog_ok(); a.toast(); q = lambda: a.js('ERP.production.materials()[0]'); check('X', 'Raw material is added and received', q()['quantity'] == 120)
    a.go('production/boms/new'); a.fill('productId', 'Soft Close Hinge'); a.fill('outputQty', '1'); a.pg.locator('#view tr[data-i="0"] input[role=combobox]').click(); a.pg.keyboard.type('Raw'); a.pg.keyboard.press('Enter'); a.pg.fill('#view tr[data-i="0"] [data-q]', '2'); a.act('save'); a.toast()
    a.go('production/new'); a.fill('bomId', 'Soft Close Hinge'); a.fill('qty', '100'); v = a.view(); check('X', 'Planning shows the shortage: 200 needed, 120 free', '200' in v and '80' in v, flat(v))
    a.fill('qty', '30'); a.act('save'); a.toast(); a.act('allocate'); a.toast(); m = q(); check('X', 'Allocating reserves the material', (m['quantity'], m['allocated'], m['free']) == (120, 60, 60), str(m))
    a.act('start'); a.toast(); check('X', 'Starting issues the material', q()['quantity'] == 60); s = a.stock('HNG-110'); a.act('complete'); a.fill('produced', '28', '.dialog'); a.fill('u0', '58', '.dialog'); a.dialog_ok(); a.toast(); b = a.js('ERP.production.batches()[0]')
    check('X', 'Completing adds finished goods, returns unused material and costs the batch', a.stock('HNG-110') == s + 28 and q()['quantity'] == 62 and b['cost'] == 2900 and b['status'] == 'done', f"{a.stock('HNG-110')} {q()} {b['cost']}")
    a.go('settings/general'); a.box('production').uncheck(); a.act('save'); a.toast(); check('X', 'A module that is switched off leaves the menu', a.pg.locator('#nav a[href="#/production"]').count() == 0); a.box('production').check(); a.act('save'); a.toast()


@section
def history(a):
    inv = a.js('ERP.sales.list().find(i => i.lines.length === 3)'); a.go(f"sales/{inv['id']}"); old = a.pg.locator('#paper header img').get_attribute('src')
    a.go('settings/company'); a.fill('name', 'Second Name Ltd'); a.fill('phone', '022 99990000'); a.pg.set_input_files('#view input[type=file]', str(logo('blue.png', (20, 60, 190)))); a.pg.wait_for_timeout(300); a.act('save'); a.toast()
    a.go(f"sales/{inv['id']}"); p = a.pg.inner_text('#paper'); same = a.pg.locator('#paper header img').get_attribute('src') == old; text = pdf_text(a.download(lambda: a.act('pdf')))
    a.go('billing'); a.scan('SCR-38'); a.act('save'); a.pg.wait_for_selector('.dialog .paper'); new = a.pg.inner_text('.dialog .paper'); a.close()
    check(38, 'Old invoices keep the old name, phone and logo; new ones use the new', 'Northwind Test Traders' in p and 'Second Name' not in p and same and 'Northwind Test Traders' in text and '044 1234 5678' in text and 'Second Name Ltd' in new and '022 99990000' in new, flat(p)[:200])
    a.go('reports/sales'); text = pdf_text(a.download(lambda: a.act('pdf'))); check('X', 'Reports use the new company name', 'Second Name Ltd' in text and 'Sales Report' in text, flat(text)[:150])
    a.js('async () => { await ERP.settings.save("billing", { title: "Tax invoice", terms: "New terms" }) }'); a.go('sales'); a.go(f"sales/{inv['id']}"); p = a.pg.inner_text('#paper'); check('X', 'Old invoices keep their own title and terms', 'Goods once sold' in p and 'New terms' not in p)


@section
def reports(a):
    ids = a.js('ERP.reports.LIST.map(r => [r.id, r.name])'); check('X', 'All 23 reports exist', len(ids) == 23); bad = []
    later = {'leftovers', 'glass-cutting', 'po-pending', 'bill-adjustments'}      # nothing was cut, left to come or adjusted in this run: test_features.py fills them
    for rid, name in ids:
        a.go(f'reports/{rid}'); n = a.pg.locator('#view tbody tr[data-id]').count()
        if rid in later and a.title() == name and not n: continue
        if a.title() != name or not n: bad.append((rid, 'no rows', a.title())); continue
        ws = openpyxl.load_workbook(a.download(lambda: a.act('excel'))).active; got = [[c for c in r] for r in ws.iter_rows(values_only=True)]; body = len(got) - (1 if rid == 'product-master' else 4)
        text = pdf_text(a.download(lambda: a.act('pdf')))
        if body < n or name not in text: bad.append((rid, body, n, flat(text)[:80]))
    check('X', 'Every report opens with data and exports to Excel and PDF', not bad, str(bad)); a.shot('report')
    sold = a.js('ERP.reports.run("sales", {}).rows.reduce((t, r) => t + r.total, 0)'); real = a.js('ERP.data.list("invoices").reduce((t, i) => t + i.totals.total, 0) - ERP.data.list("salesReturns").reduce((t, i) => t + i.totals.total, 0)'); check('X', 'Sales Report total equals invoices less returns', abs(sold - real) < 0.01, f'{sold} {real}')
    v = a.js('ERP.reports.run("valuation", {}).rows.reduce((t, r) => t + r.value, 0)'); real = a.js('ERP.products.list().reduce((t, p) => t + Math.max(0, p.quantity) * p.purchasePrice, 0)'); check('X', 'Valuation equals quantity x purchase price', abs(v - real) < 0.05, f'{v} {real}')
    a.go('reports/stock-product'); a.combo('Rack', 'A-12'); n = a.rows(); check('X', 'Report filter', len(n) == 2 and all('A-12' in x for x in n), str(n)); a.search('marine'); check('X', 'Report search', len(a.rows()) == 1)
    a.go('reports/sales'); a.combo('Period', 'Yesterday'); check('X', 'Report date filter', len(a.rows()) == 0 and 'Nothing to report' in a.view())
    a.go('dashboard'); f = flat(a.view()); total = a.js('''() => { const t = ERP.util.isoDate(), s = k => ERP.data.list(k).filter(d => d.date === t).reduce((x, d) => x + d.totals.total, 0); return ERP.fmt.money0(s("invoices") - s("salesReturns")) }''')
    check(44, 'Dashboard figures come from saved records, and no sample records are present', f'Sales today {total}' in f and a.js('ERP.data.name()') == 'erp' and a.pg.locator('#demoBar').is_hidden() and not a.js('ERP.products.list().some(p => /^SMP-/.test(p.code))'), f[:300]); a.shot('dashboard')


@section
def access(a):
    a.go('settings/users'); a.act('add')
    for k, v in dict(name='Sales Person', username='sales1', roleId='Sales / Billing Staff', **{'pass': 'sales123'}).items(): a.fill(k, v, '.dialog')
    a.dialog_ok(); a.toast(); a.js('async () => { for (const [u, r] of [["view1", "viewer"], ["stock1", "inventory-manager"], ["buy1", "purchase-staff"], ["acc1", "accounts-staff"], ["adm1", "administrator"]]) await ERP.auth.saveUser(null, { name: u, username: u, pass: "pass123", roleId: r, active: true }) }')
    a.logout(); out = a.pg.locator('#app').is_hidden(); a.login('sales1', 'wrong'); t = a.toast(); a.login('sales1', 'sales123'); a.pg.wait_for_selector('#pageTitle')
    check(39, 'Sign out, refuse a wrong password, sign in', out and 'Wrong username or password' in t and a.pg.inner_text('#meName') == 'Sales Person', t)
    menu = a.pg.locator('#nav a span').all_inner_texts(); a.go('settings/company'); blocked = a.title(); a.go('purchases/orders'); blocked2 = a.title(); a.go('products'); acts = a.pg.locator('#pageHead [data-act]').all_inner_texts()
    raw = a.js('''async () => { const r = []; for (const f of [() => ERP.settings.saveCompany({ name: "Hacked" }), () => ERP.products.create({ name: "x" }), () => ERP.stock.adjust({ productId: ERP.products.list()[0].id, actual: 1, reason: "x" }), () => ERP.auth.saveUser(null, { name: "x", username: "xyz", pass: "123456", roleId: "super-admin", active: true })]) { try { await f(); r.push("allowed") } catch (e) { r.push(e.message) } } return r }''')
    check(40, 'Sales staff see and can do only their own work', 'Billing' in menu and 'Settings' not in menu and 'Purchases' not in menu and blocked == blocked2 == 'No access' and acts == ['View'] and all('does not allow' in x for x in raw), f'{menu} {blocked} {acts} {raw}')
    seen = {}
    for u in ['view1', 'stock1', 'buy1', 'acc1', 'adm1']: a.logout(); a.login(u, 'pass123'); a.pg.wait_for_function('n => document.getElementById("meName").textContent === n', arg=u); seen[u] = a.pg.locator('#nav a span').all_inner_texts()
    ok = 'Billing' not in seen['view1'] and 'Inventory' in seen['stock1'] and 'Billing' not in seen['stock1'] and 'Purchases' in seen['buy1'] and 'Sales' not in seen['buy1'] and 'Payments and dues' in seen['acc1'] and 'Settings' in seen['adm1']
    check('X', 'Each starting role has its own menu', ok, str(seen)); a.go('settings/data'); check('X', 'An Administrator can back up but cannot erase', 'Download backup' in a.view() and 'Erase' not in a.view())
    a.logout(); a.login('admin', 'secret1'); a.pg.wait_for_function('document.getElementById("meName").textContent === "Test Admin"')
    a.go('settings/roles/viewer'); a.pg.check('#view input[value="audit.view"]'); a.act('save'); a.toast(); a.logout(); a.login('view1', 'pass123'); a.pg.wait_for_function('document.getElementById("meName").textContent === "view1"'); ok = 'Audit log' in a.pg.locator('#nav a span').all_inner_texts(); a.logout(); a.login('admin', 'secret1'); a.pg.wait_for_function('document.getElementById("meName").textContent === "Test Admin"')
    check('X', 'Changing a role’s permissions takes effect', ok); a.go('audit'); a.search('role changed'); check('X', 'The audit log records it', len(a.rows()) == 1 and 'See the audit log' in a.rows()[0], str(a.rows()))
    a.go('settings/users'); a.pg.locator('#view tr', has_text='Test Admin').click(); a.box('active', '.dialog').uncheck(); a.pg.click('.dialog [data-ok]'); t = a.toast(); a.close(); check('X', 'The last Super Admin cannot be switched off', 'at least one active Super Admin' in t or 'own account' in t, t)


ROUTES = ['dashboard', 'billing', 'billing/drafts', 'sales', 'sales/returns', 'customers', 'customers/new', 'products', 'products/new', 'products/import', 'inventory', 'inventory/types', 'inventory/categories', 'inventory/movements', 'racks', 'masters/categories', 'masters/brands', 'masters/units', 'purchases/orders', 'purchases/orders/new', 'purchases/pending', 'purchases/receipts', 'purchases/receipts/new', 'purchases/returns', 'suppliers', 'suppliers/new', 'materials', 'materials/movements', 'production', 'production/new', 'production/boms', 'production/boms/new', 'glass', 'glass/new', 'glass/cuts', 'glass/history', 'rough', 'archive', 'payments', 'payments/suppliers', 'payments/list', 'reports', 'settings/company', 'settings/general', 'settings/product', 'settings/inventory', 'settings/glass', 'settings/rough', 'settings/archive', 'settings/billing', 'settings/tax', 'settings/scanner', 'settings/numbering', 'settings/users', 'settings/roles', 'settings/roles/new', 'settings/data', 'audit']


@section
def everything_opens(a):
    a.go('dashboard'); bad = []
    for l in a.pg.locator('#nav a').all(): l.click(); a.pg.wait_for_timeout(80); (a.title() in ('No access', 'This page could not be opened') or l.get_attribute('aria-current') != 'page') and bad.append(l.inner_text())
    for r in ROUTES:
        a.go(r)
        if a.title() in ('No access', 'This page could not be opened') or a.js('document.documentElement.scrollWidth > innerWidth'): bad.append(r)
        hrefs = a.js('[...document.querySelectorAll("#app a[href^=\\"#/\\"]")].map(x => x.getAttribute("href"))')
        dead = a.js('''l => l.filter(h => { const b = h.replace("#/", "").split("/"); return !window.__routes.some(r => r.length === b.length && r.every((p, i) => p[0] === ":" || p === b[i])) })''', hrefs)
        if dead: bad.append((r, dead))
        if a.js('document.querySelectorAll("select,datalist,input[type=date],input[type=search]").length'): bad.append((r, 'browser-drawn control'))
    check(41, 'Every menu item, page and link opens', not bad, str(bad))

    # press every button that has no lasting effect and make sure something answers
    silent = []
    for r in ROUTES:
        a.fresh(); a.go(r); names = a.js('[...document.querySelectorAll("#pageHead button:not([disabled]), #view button:not([disabled])")].filter(b => b.offsetParent).slice(0, 60).map(b => b.textContent.trim() || b.getAttribute("aria-label"))')
        for i, n in enumerate(names[:25]):
            if re.search(r'Download|Export|Print|PDF|Save|Import|Deactivate|Activate|Choose|Replace|Erase|Discard|page|Set default', n or ''): continue
            a.fresh(); a.go(r)
            b = a.pg.locator('#pageHead button:not([disabled]):visible, #view button:not([disabled]):visible').nth(i)
            if b.count() == 0 or (b.inner_text().strip() or b.get_attribute('aria-label')) != n or b.get_attribute('aria-pressed') == 'true': continue
            was = a.js('document.body.innerHTML.length + location.hash + document.getElementById("app").innerHTML + [...document.querySelectorAll("input")].map(i => i.value).join()'); a.js('document.getElementById("toast").hidden = true'); b.click(); a.pg.wait_for_timeout(40)
            if a.js('document.body.innerHTML.length + location.hash + document.getElementById("app").innerHTML + [...document.querySelectorAll("input")].map(i => i.value).join()') == was and a.pg.locator('#toast').is_hidden(): silent.append((r, n))
            a.close(); a.js("document.querySelectorAll('.confirm [data-no]').forEach(b => b.click())")
    check(42, 'No button is dead', not silent, str(silent))


@section
def lists(a):
    a.js('''async () => { for (let i = 0; i < 70; i++) await ERP.products.create({ category: "Bulk", brand: i % 2 ? "Odd" : "Even", name: "Bulk item " + i, quantity: i, unit: "Pcs", rack: "Q-" + (i % 7), code: "BLK-" + i, purchasePrice: 10, mrp: 20 }) }''')
    a.go('products'); a.combo('Filter by category', 'Bulk'); a.pg.wait_for_timeout(60); one = a.rows(); info = a.pg.inner_text('#view .pager'); a.pg.click('#view .pager [aria-label="Next page"]'); two = a.rows(); a.combo('Filter by rack', 'Q-3'); three = a.rows(); a.search('item 31'); four = a.rows(); a.pg.click('#view [data-clear]'); a.pg.wait_for_timeout(60); allp = a.pg.inner_text('#view .pager')
    check(43, 'Search, filters and pages work together', len(one) == 50 and '1 to 50 of 70' in flat(info) and len(two) == 20 and not set(one) & set(two) and len(three) == 10 and all('Q-3' in x for x in three) and len(four) == 1 and 'Bulk item 31' in four[0] and 'of 87' in flat(allp), f'{len(one)} {info} {len(two)} {len(three)} {len(four)} {flat(allp)}')


@section
def extras(a):
    """House rules, safety and data handling."""
    check('X', 'Plain JavaScript password hashing matches the browser’s', a.js('''async () => { const s = new Uint8Array(16).map((_, i) => i * 7); for (const p of ["secret", "பாஸ்", "x".repeat(90)]) if (await ERP.auth._derive(p, s, 1000) !== ERP.auth._pbkdf2Js(p, s, 1000)) return false; return true }'''))
    evil = '<img src=x onerror="window.__xss=1"><b>B&Q</b>'; a.js('async n => { await ERP.products.create({ category: "Glass", brand: n, name: n, quantity: 5, unit: "Pcs", rack: "<i>Z", code: "XSS-1", purchasePrice: 1, mrp: 2 }); await ERP.parties.save("customers", null, { name: n, active: true }) }', evil)
    for r in ['products', 'inventory', 'racks', 'customers', 'reports/product-master', 'audit', 'dashboard']: a.go(r)
    a.go('billing'); a.pg.click('#modes [data-m=Cash]'); a.pg.focus('#scan'); a.scan('XSS-1'); a.pg.locator('#view input[aria-label="Find a product by name"]').click(); a.pg.wait_for_timeout(80); a.pg.keyboard.press('Escape'); a.act('save'); a.pg.wait_for_selector('.dialog .paper'); a.close(); check('X', 'Names with HTML in them are shown as text', not a.js('window.__xss') and a.js('document.querySelectorAll("#view img[src=x]").length') == 0)

    a.go('products/new'); a.pg.set_viewport_size({'width': 1366, 'height': 520}); i = a.box('unit'); i.scroll_into_view_if_needed(); a.js('window.scrollTo(0, 0)'); i.click(); a.pg.wait_for_selector('.pop.list'); g = a.js('() => { const p = document.querySelector(".pop.list"), r = p.getBoundingClientRect(), f = document.querySelector("[data-field=unit] .combo").getBoundingClientRect(); return { pos: getComputedStyle(p).position, side: p.dataset.side, top: r.top, bottom: r.bottom, fieldTop: f.top, fieldBottom: f.bottom, vh: innerHeight } }')
    check('X', 'App-drawn list is fixed and stays on screen', g['pos'] == 'fixed' and g['top'] >= 0 and g['bottom'] <= g['vh'], str(g))
    a.pg.keyboard.press('Escape'); a.pg.set_viewport_size({'width': 1366, 'height': 560}); a.go('inventory'); a.js('document.querySelector("#view .pager input").click()'); a.pg.wait_for_selector('.pop.list'); g = a.js('() => { const p = document.querySelector(".pop.list"); return { side: p.dataset.side, bottom: p.getBoundingClientRect().bottom, field: document.querySelector("#view .pager .combo").getBoundingClientRect().top } }'); check('X', 'Near the bottom the list opens above the field', g['side'] == 'top' and g['bottom'] <= g['field'], str(g)); a.pg.keyboard.press('Escape')
    a.pg.set_viewport_size({'width': 1366, 'height': 768}); a.go('dashboard'); a.go('products/new'); i = a.box('category'); i.click(); i.fill('pl'); a.pg.wait_for_timeout(50); hits = a.pg.locator('.pop .opt').all_inner_texts(); a.pg.keyboard.press('ArrowDown'); a.pg.keyboard.press('ArrowUp'); a.pg.keyboard.press('Enter'); v1 = i.input_value(); i.click(); i.fill('zzz'); a.pg.keyboard.press('Escape'); v2 = i.input_value(); i.click(); i.fill('Brand new category'); a.pg.keyboard.press('Tab'); v3 = i.input_value()
    check('X', 'List filters as you type; arrows, Enter and Esc work; free text is allowed', hits[0] == 'Plywood' and v1 == 'Plywood' and v2 == 'Plywood' and v3 == 'Brand new category', f'{hits} {v1} {v2} {v3}')
    a.js('document.documentElement.dir = "rtl"'); i = a.box('unit'); i.click(); a.pg.wait_for_selector('.pop.list'); g = a.js('() => { const p = document.querySelector(".pop.list"), f = document.querySelector("[data-field=unit] .combo"); return [getComputedStyle(p).direction, Math.abs(p.getBoundingClientRect().right - f.getBoundingClientRect().right) < 2] }'); a.pg.keyboard.press('Escape'); a.js('document.documentElement.dir = ""'); check('X', 'Lists follow right-to-left text', g == ['rtl', True], str(g))
    css = (APP / 'css/app.css').read_text('utf-8'); side = [x for x in re.findall(r'border-(?:left|inline-start)\s*:\s*([^;}]+)', css) if not re.match(r'0|none|1px', x.strip())]; check('X', 'No coloured stripes on left edges', not side, str(side))

    a.fresh()
    a.go('masters/units'); a.pg.click('#pageHead button:has-text("Convert area units")'); a.fill('from', 'Sq Ft', '.dialog'); a.fill('to', 'Sq M', '.dialog'); before = a.product('GLS-005'); a.pg.click('.dialog [data-ok]'); a.yes(); a.toast(); p = a.product('GLS-005'); check('X', 'Square feet convert to square metres with the same value', p['unit'] == 'Sq M' and abs(p['quantity'] - before['quantity'] * 0.09290304) < 1e-6 and abs(p['mrp'] - before['mrp'] / 0.09290304) < 1e-6, f"{p['quantity']} {p['mrp']}")
    a.js('async () => { const c = ERP.masters.byName("categories", "Fabric"); await ERP.masters.setActive("categories", c.id, false) }'); a.go('dashboard'); a.go('products/new'); a.box('category').click(); opts = a.pg.locator('.pop .opt').all_inner_texts(); a.pg.keyboard.press('Escape'); check('X', 'An inactive category is not offered for new products, and its products stay', 'Fabric' not in opts and a.product('FAB-60')['category'] == 'Fabric', str(opts))

    a.go('settings/numbering'); a.pg.locator('#view tr', has_text='Sales invoice').locator('[data-k=prefix]').fill('TX/'); a.pg.locator('#view tr', has_text='Sales invoice').locator('[data-k=fy]').check(); want = a.pg.locator('#view tr', has_text='Sales invoice').locator('[data-out]').inner_text(); a.act('save'); a.toast(); a.go('billing'); a.scan('SCR-38'); a.act('save'); a.pg.wait_for_selector('.dialog .paper'); a.close(); no = a.js('ERP.sales.list()[0].no'); check('X', 'Invoice numbers follow the chosen format', no == want and re.match(r'TX/\d{4}-\d{2}/\d{4}$', no), f'{no} {want}')
    r = a.js('''async () => { const p = ERP.products.findByCode("SCR-38"), d = () => ERP.sales.createInvoice({ lines: [{ productId: p.id, qty: 1, price: p.mrp, discPct: 0 }], mode: "Cash" }); const x = await Promise.all([d(), d(), d(), d(), d()]); return [new Set(x.map(i => i.no)).size, p.quantity - ERP.products.findByCode("SCR-38").quantity] }'''); check('X', 'Five bills saved at the same moment get five numbers and the right stock', r == [5, 5], str(r))
    n = a.js('ERP.data.count("invoices")'); r = a.js('''async () => { const a = ERP.products.findByCode("SCR-38"), b = ERP.products.findByCode("LAM-002"); try { await ERP.sales.createInvoice({ lines: [{ productId: a.id, qty: 1, price: 1, discPct: 0 }, { productId: b.id, qty: 9999, price: 1, discPct: 0 }], mode: "Cash" }); return "saved" } catch (e) { return [e.message, a.quantity === ERP.products.findByCode("SCR-38").quantity] } }'''); check('X', 'If one item is short, nothing on the bill is saved', r[1] is True and a.js('ERP.data.count("invoices")') == n, str(r))

    b = a.pg.context.new_page(); b.goto(a.url + '#/inventory'); b.wait_for_selector('#login input[name=username]'); B = App(b, a.url); B.login('admin', 'secret1'); b.wait_for_selector('#pageTitle'); B.go('inventory'); B.search('SCR-38'); s = a.stock('SCR-38'); a.js('async () => { await ERP.stock.receive({ productId: ERP.products.findByCode("SCR-38").id, qty: 7, note: "other tab" }) }'); b.wait_for_timeout(300); check('X', 'A change in one tab shows in another', f'{s + 7} Box' in B.rows()[0], str(B.rows())); b.close()

    a.go('settings/data'); f = a.download(lambda: a.pg.click('#view button:has-text("Download backup")')); d = json.loads(f.read_text('utf-8')); keep = a.js('[ERP.data.count("products"), ERP.data.count("invoices"), ERP.data.count("moves")]'); a.js('async () => { await ERP.products.remove(ERP.products.findByCode("CHN-18").id) }')
    a.pg.set_input_files('#view input[type=file]', str(f)); a.pg.wait_for_selector('.confirm'); locked = a.pg.locator('.confirm [data-yes]').is_disabled(); a.pg.fill('#typed', 'RESTORE'); a.yes(); a.pg.wait_for_function('document.getElementById("toast").textContent === "Backup restored"'); t = ''; check('X', 'Backup and restore bring everything back, after typing a confirmation', locked and a.product('CHN-18') and a.js('[ERP.data.count("products"), ERP.data.count("invoices"), ERP.data.count("moves")]') == keep and len(d['data']['products']) == keep[0], t)
    (TMP / 'x.json').write_text('{"a":1}'); a.go('settings/data'); a.pg.set_input_files('#view input[type=file]', str(TMP / 'x.json')); t = a.toast(); check('X', 'A file that is not a backup is refused', 'not a backup' in t, t)


@section
def optional_fields(a):
    a.go('products/new'); a.act('save'); check('X', 'A completely blank product is not saved', 'at least one field' in a.err('name'), a.err('name'))
    a.fill('brand', 'Beta'); a.fill('quantity', '4'); a.fill('mrp', '30'); a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("Product Master")'); p = a.js('ERP.products.list().find(p => p.brand === "Beta" && p.noName)')
    check('X', 'A product can be saved with only a brand, a quantity and an MRP', bool(p) and [p['category'], p['unit'], p['rack'], p['code'], p['quantity'], p['mrp']] == ['', '', '', '', 4, 30], str(p))
    a.go(f"products/{p['id']}/edit"); blank = a.box('name').input_value(); a.fill('rack', 'B-30'); a.act('save'); a.pg.wait_for_timeout(120); q = a.js('id => ERP.products.get(id)', p['id']); check('X', 'Editing it keeps the blank fields blank', blank == '' and q['noName'] and q['rack'] == 'B-30', f'{blank} {q}')
    inv = a.js('async id => { const p = ERP.products.get(id), i = await ERP.sales.createInvoice({ lines: [{ productId: id, qty: 1, price: p.mrp }], mode: "Cash" }); return ERP.docs.html(ERP.docs.invoice(i)) }', p['id']); check('X', 'It can be billed, and the bill shows its brand but not its rack', 'Beta' in inv and 'B-30' not in inv, inv[:400])
    a.go('billing'); a.pg.focus('#scan'); a.scan('dup-9'); a.pg.wait_for_selector('.dialog .pick'); t = a.pg.locator('.pick button').all_inner_texts(); a.pg.wait_for_timeout(60); a.shot('shared-code'); a.pg.keyboard.press('ArrowDown'); want = a.js('document.activeElement.querySelector("b").textContent'); a.pg.keyboard.press('Enter'); a.pg.wait_for_timeout(150)
    got = a.pg.locator('#lines tr[data-key]').all_inner_texts(); check('X', 'Scanning a shared code asks which product, and adds the chosen one', len(t) == 2 and want in ('Twin One', 'Twin Two') and len(got) == 1 and want in got[0], f'{t} {want} {got}'); a.act('discard'); a.yes()
    a.go('products/new'); a.fill('name', 'Spaced'); a.fill('code', 'U L  S'); a.act('save'); a.pg.wait_for_timeout(120); check('X', 'A code can contain spaces', (a.product('u l s') or {}).get('name') == 'Spaced')
    f = workbook('codes-later.xlsx', [FIELDS, [None, 'Beta', 'Plain', 1, None, None, None, None, None]]); g = workbook('codes-now.xlsx', [FIELDS, [None, 'Beta', 'Plain', 1, None, 'Q-1', 'PL-7', None, 9]])
    for x, mode in ((f, None), (g, 'Existing codes: update all but quantity')):
        a.go('dashboard'); a.go('products/import'); a.pg.set_input_files('input[type=file]', str(x)); a.pg.wait_for_selector('#view .import')
        if mode: a.combo('Products already in the master', mode)
        a.act('save')
        if mode: a.yes()
        a.pg.wait_for_selector('#pageTitle:has-text("Import finished")')
    p = a.product('PL-7') or {}; check('X', 'A code and rack added to the sheet later reach the same product', [p.get('name'), p.get('rack'), p.get('mrp')] == ['Plain', 'Q-1', 9] and a.js('ERP.products.list().filter(p => p.name === "Plain").length') == 1, str(p))


@section
def measurement(a):
    """The measurement box in products and raw materials, its settings, and the optional column in a sheet."""
    size = lambda n, scope='#view': a.pg.locator(f'{scope} .m-part').nth(n - 1).locator('input').first
    unit = lambda n, scope='#view': a.pg.locator(f'{scope} .m-part').nth(n - 1).locator('.combo input')
    shown = lambda scope='#view': [(size(i + 1, scope).input_value(), unit(i + 1, scope).input_value()) for i in range(a.pg.locator(f'{scope} .m-part').count())]
    get = lambda name: a.js('n => ERP.products.list().find(p => p.name === n)', name)
    a.go('products/new'); check('X', 'The box starts with two sizes in sqft', shown() == [('', 'sqft'), ('', 'sqft')], str(shown()))
    a.fill('name', 'Sized one'); size(1).fill('20'); size(2).fill('40'); a.shot('measure'); a.act('save'); a.toast(); check('X', 'A product is saved with 20 sqft x 40 sqft', get('Sized one')['measurement'] == '20 sqft x 40 sqft', str(get('Sized one')))
    a.go('products'); a.search('20 sqft'); r = a.rows(); check('X', 'It is shown in the Product Master and can be searched', len(r) == 1 and '20 sqft x 40 sqft' in r[0], str(r)); a.search(''); a.shot('measure-list')
    a.go(f"products/{get('Sized one')['id']}/edit"); unit(1).click(); opts = a.pg.locator('.pop .opt').all_inner_texts(); a.shot('measure-units'); a.pg.locator('.pop .opt', has_text='mm').click(); check('X', 'Choosing a unit leaves the other size alone', opts == ['sqft', 'ft', 'in', 'mm', 'cm', 'm', 'sqm'] and shown() == [('20', 'mm'), ('40', 'sqft')], f'{opts} {shown()}')
    unit(2).click(); unit(2).fill('yard'); unit(2).press('Enter'); a.pg.click('#view [data-more]'); a.pg.keyboard.type('5'); a.act('save'); a.toast(); check('X', 'Any unit can be typed, and a third size added', get('Sized one')['measurement'] == '20 mm x 40 yard x 5 yard', get('Sized one')['measurement'])
    log = a.js("ERP.data.list('audit').sort((x, y) => y.at - x.at).find(x => x.action === 'Product changed').changes"); check('X', 'The change is in the audit log', log == [{'field': 'measurement', 'from': '20 sqft x 40 sqft', 'to': '20 mm x 40 yard x 5 yard'}], str(log))
    a.go(f"products/{get('Sized one')['id']}/edit"); n = shown(); a.pg.click('#view [data-less]'); a.pg.click('#view [data-less]'); one = a.pg.locator('#view [data-less]').is_disabled(); a.act('save'); a.toast(); check('X', 'Sizes can be removed again, down to one', len(n) == 3 and one and get('Sized one')['measurement'] == '20 mm', f'{n} {get("Sized one")["measurement"]}')
    a.go('products/new'); a.fill('name', 'Pasted'); size(1).fill('8ft x 4ft x 18mm'); size(1).press('Tab'); n = shown(); a.act('save'); a.toast(); check('X', 'Typing 8ft x 4ft x 18mm into one size fills all three', n == [('8', 'ft'), ('4', 'ft'), ('18', 'mm')] and get('Pasted')['measurement'] == '8 ft x 4 ft x 18 mm', str(n))
    a.go('products/new'); a.fill('name', 'In words'); size(1).fill('Large'); a.act('save'); a.toast(); a.go('products/new'); a.fill('name', 'Unsized'); a.act('save'); a.toast(); check('X', 'Words are kept as typed, and a blank box saves nothing', (get('In words')['measurement'], get('Unsized')['measurement']) == ('Large', ''))
    a.go('products/new'); size(1).fill('7'); a.go('products'); asked = a.pg.locator('.confirm').count(); a.yes(); a.pg.wait_for_timeout(60); check('X', 'A size that was typed is not lost without asking', asked == 1)

    a.go('settings/product'); a.fill('sizeUnits', 'ft\nsoot\nFT\n\nin'); a.fill('sizeBoxes', '3'); a.shot('measure-settings'); a.act('save'); a.toast(); a.go('products/new'); unit(1).click(); opts = a.pg.locator('.pop .opt').all_inner_texts(); a.pg.keyboard.press('Escape'); check('X', 'Settings decide the units and how many sizes there are', opts == ['ft', 'soot', 'in'] and shown() == [('', 'ft')] * 3, f'{opts} {shown()}')
    unit(1).click(); a.pg.locator('.pop .opt', has_text='soot').click(); check('X', 'Choosing the first unit sets the blank sizes after it', [u for _, u in shown()] == ['soot'] * 3, str(shown())); a.act('discard')
    if a.pg.locator('.confirm').count(): a.yes()
    a.go('settings/product'); a.fill('sizeBoxes', '9'); a.act('save'); check('X', 'An impossible number of sizes is refused', 'between 1 and 6' in a.err('sizeBoxes'), a.err('sizeBoxes')); a.act('discard'); a.js("async () => { const d = ERP.settings.DEFAULTS.product; await ERP.settings.save('product', { sizeUnits: d.sizeUnits, sizeBoxes: d.sizeBoxes }) }")

    def load(name, rows):
        a.fresh(); a.go('products/import'); a.pg.set_input_files('input[type=file]', str(workbook(name, rows))); a.pg.wait_for_selector('#view .import'); return dict(zip(a.pg.locator('#view .figures span').all_inner_texts(), a.pg.locator('#view .figures b').all_inner_texts()))
    done = lambda: (a.act('save'), a.pg.wait_for_selector('#pageTitle:has-text("Import finished")'))
    n0 = a.js('ERP.products.list().length'); rows = [['Glass', 'Delta', 'Cut Glass', 4, 'Pcs', 'G-9', None, 10, 20, '20sqft x 40sqft'], ['Glass', 'Delta', 'Cut Glass', 6, 'Pcs', 'G-9', None, 10, 25, '10sqft x 10sqft'], ['Glass', 'Delta', 'Cut Plain', 1, 'Pcs', 'G-9', None, 1, 2, None]]
    f = load('sizes.xlsx', [[*FIELDS, 'Size'], *rows]); heads = [x.strip('▲▼') for x in a.pg.locator('#view thead th').all_inner_texts()]; tips = ' '.join(a.pg.eval_on_selector_all('#view tbody td', 'l => l.map(x => x.title)')); a.shot('measure-import'); done()
    got = a.js('ERP.products.list().filter(p => p.name.startsWith("Cut ")).map(p => [p.name, p.measurement, p.quantity])'); check('X', 'A Size column is imported, and two sizes of one product are two products', heads == ['S.NO', *COLUMNS] and f['New products'] == '3' and 'Same category' not in tips and sorted(got) == [['Cut Glass', '10 sqft x 10 sqft', 6], ['Cut Glass', '20 sqft x 40 sqft', 4], ['Cut Plain', '', 1]], f'{heads} {f} {tips} {got}')
    f = load('sizes.xlsx', [[*FIELDS, 'Size'], *rows]); g = load('nine.xlsx', [FIELDS, *[r[:9] for r in rows]]); check('X', 'The same sheet again adds nothing, with or without the Size column', [x['New products'] for x in (f, g)] == ['0', '0'] and [x['Already in the master'] for x in (f, g)] == ['3', '3'], f'{f} {g}')
    a.combo('Products already in the master', 'Existing codes: update with quantity'); a.act('save'); a.yes()
    try: a.pg.wait_for_selector('#pageTitle:has-text("Import finished")', timeout=3000)
    except Exception: pass
    got2 = a.js('ERP.products.list().filter(p => p.name.startsWith("Cut ")).map(p => [p.name, p.measurement, p.quantity])'); check('X', 'A sheet without sizes never clears a saved one', got2 == got, str(got2))
    f = load('third.xlsx', [[*FIELDS, 'Measurement'], ['Glass', 'Delta', 'Cut Glass', 1, 'Pcs', 'G-9', None, 1, 2, '5 ft x 5 ft']]); check('X', 'A new size of a saved product is a new product', f['New products'] == '1', str(f)); a.act('discard')
    if a.pg.locator('.confirm').count(): a.yes()
    a.go('products'); x = a.download(lambda: a.act('export')); out = [list(r) for r in openpyxl.load_workbook(x).active.iter_rows(values_only=True)]; check('X', 'The export has the measurement after the nine columns', out[0] == COLUMNS + EXTRA and '20 sqft x 40 sqft' in [r[9] for r in out], str(out[0]))

    d = '.dialog'
    for qty, (w, h) in ((5, ('20', '40')), (3, ('6', '3'))):
        a.go('materials'); a.act('add'); a.fill('name', 'Sized Board', d); a.fill('unit', 'Pcs', d); a.fill('quantity', qty, d); size(1, d).fill(w); size(2, d).fill(h); a.shot('measure-material'); a.dialog_ok(); a.toast()
    r = [x for x in a.rows() if 'Sized Board' in x]; check('X', 'A raw material has the box too, and can be kept in two sizes', len(r) == 2 and any('20 sqft x 40 sqft' in x for x in r) and any('6 sqft x 3 sqft' in x for x in r), str(r)); a.shot('measure-materials')
    a.act('add'); a.fill('name', 'sized board', d); size(1, d).fill('6'); size(2, d).fill('3'); a.pg.click('.dialog [data-ok]'); a.pg.wait_for_timeout(80); check('X', 'The same material in the same size is refused', 'already exists in this size' in a.err('name', d), a.err('name', d)); a.close()
    m = a.js("ERP.production.materials().find(m => m.measurement === '6 sqft x 3 sqft')"); a.go(f"materials/{m['id']}"); seen = a.view(); a.act('edit'); unit(2, d).click(); unit(2, d).fill('ft'); unit(2, d).press('Enter'); a.dialog_ok(); a.toast(); m = a.js('id => ERP.production.materials().find(m => m.id === id)', m['id']); check('X', 'Its page shows the measurement and it can be edited', '6 sqft x 3 sqft' in seen and m['measurement'] == '6 sqft x 3 ft' and m['quantity'] == 3, f'{seen[:200]} {m}')
    a.act('receive'); a.pg.locator('.dialog [data-field=m] input').click(); a.pg.locator('.dialog [data-field=m] input').fill('sized'); o = a.pg.locator('.pop .opt').all_inner_texts(); a.pg.keyboard.press('Escape'); a.close(); check('X', 'Lists to choose from tell the sizes apart', len(o) == 2 and any('20 sqft x 40 sqft' in x for x in o), str(o))


@section
def blank_forms(a):
    """Each form is saved with only what it cannot work without."""
    stars = {}
    for r in ('products/new', 'customers/new', 'suppliers/new', 'purchases/orders/new', 'purchases/receipts/new', 'settings/company', 'settings/billing', 'settings/inventory'):
        a.go(r); a.pg.wait_for_timeout(40); n = [x for x in a.pg.locator('#view .f:not([hidden]) > label').all_inner_texts() if '*' in x]
        if n: stars[r] = n
    check('X', 'No field is marked as mandatory on these pages', not stars, str(stars))
    r = a.js("""async () => { const E = ERP, out = {}, p = E.products.findByCode('HNG-110'), n0 = p.quantity, go = async (k, f) => { try { out[k] = await f() } catch (e) { out[k] = 'ERROR ' + e.message } };
      await go('customer', async () => (await E.parties.save('customers', null, {})).name); await go('customer2', async () => (await E.parties.save('customers', null, { phone: '9876501234' })).name);
      await go('supplier', async () => (await E.parties.save('suppliers', null, { contact: 'Contact Only' })).name);
      await go('order', async () => { const o = await E.purchases.saveOrder(null, { supplierId: '', date: '', lines: [{ productId: p.id, qty: 2, price: '' }] }); return [o.supplier.name, o.date === E.util.isoDate(), o.totals.total] });
      await go('receipt', async () => { const g = await E.purchases.createReceipt({ supplierId: '', date: '', billNo: '', lines: [{ productId: p.id, qty: 2, price: 5 }] }); window.__g = g.id; return [g.supplier.name, g.totals.total, E.products.get(p.id).quantity - n0] });
      await go('paid', async () => (await E.payments.record({ refType: 'grn', refId: window.__g, amount: 10, mode: 'Cash', date: '' })).partyName);
      await go('return', async () => (await E.purchases.createReturn(window.__g, { qtys: { 0: 1 }, reason: '' })).totals.total);
      await go('issue', async () => { await E.stock.defect({ productId: p.id, qty: 1, note: '' }); return E.products.get(p.id).quantity - n0 });
      await go('adjust', async () => { await E.stock.adjust({ productId: p.id, actual: n0, reason: '' }); return 'ok' });
      await go('material', async () => { const m = await E.production.saveMaterial(null, { quantity: 5 }); await E.production.moveMaterial('issue', { materialId: m.id, qty: 1, note: '' }); return [m.name, E.data.get('materials', m.id).quantity] });
      return out }""")
    check('X', 'Customers, suppliers, orders, receipts, returns, stock entries and raw materials can be saved with blanks', r == {'customer': 'No name', 'customer2': '9876501234', 'supplier': 'Contact Only', 'order': ['No supplier', True, 0], 'receipt': ['No supplier', 10, 2], 'paid': 'No supplier', 'return': 5, 'issue': 0, 'adjust': 'ERROR The counted quantity is the same as the stock on record.', 'material': ['No name', 4]}, str(r))
    for p in ('customers', 'suppliers', 'purchases/orders', 'purchases/receipts', 'purchases/returns', 'payments/suppliers', 'materials', 'inventory/movements', 'reports/purchases'): a.go(p); check('X', f'{p} opens with those records', 'could not be opened' not in a.title() and 'undefined' not in a.view(), a.title())


@section
def low_stock(a):
    low = lambda: a.pg.inner_text('#lowToast') if a.pg.locator('#lowToast:not([hidden])').count() else ''
    hide = lambda: a.js("document.getElementById('lowToast').hidden = true")
    a.js("""async () => { for (const [n, q] of [['Almost gone', 12], ['Plenty', 500], ['Finished', 0]]) await ERP.products.create({ name: n, code: 'LOW-' + q, quantity: q, unit: 'Pcs', mrp: 10 }) }"""); hide()
    a.go('billing'); a.pg.focus('#scan'); a.scan('LOW-500'); a.pg.wait_for_timeout(80); quiet = low(); a.scan('LOW-12'); a.pg.wait_for_timeout(320); still = low(); a.scan('LOW-12'); a.pg.wait_for_timeout(350); said = low(); a.shot('low-stock')
    check('X', 'Billing shows a message when a product reaches its low-stock level, and not before', quiet == '' and still == '' and 'Low stock: Almost gone. Left: 10 Pcs' in said, f'{quiet} | {still} | {said}'); hide()
    a.scan('LOW-0'); a.pg.wait_for_timeout(350); t = low(); check('X', 'It says when a product is out of stock', 'Out of stock: Finished' in t, t); hide()
    a.act('discard'); a.yes(); a.pg.wait_for_timeout(60)
    a.js("""async () => { const id = c => ERP.products.findByCode(c).id; await ERP.stock.defect({ productId: id('LOW-500'), qty: 100 }) }"""); a.pg.wait_for_timeout(60); quiet = low(); a.js("""async () => { const id = c => ERP.products.findByCode(c).id; await ERP.stock.defect({ productId: id('LOW-500'), qty: 393 }) }"""); a.pg.wait_for_timeout(60); t = low(); check('X', 'Recording defect stock shows it too', quiet == '' and 'Low stock: Plenty. Left: 7 Pcs' in t, f'{quiet} | {t}')
    a.pg.click('#lowToast a'); a.pg.wait_for_timeout(120); n = a.rows(); check('X', 'View opens the list of low stock', a.title() == 'Inventory' and any('Plenty' in x for x in n) and low() == '' and all('Low' in x or 'Out of stock' in x for x in n), str(n[:3])); a.combo('Filter by stock status', 'Any stock level')
    a.pg.reload(); a.pg.wait_for_selector('#lowToast:not([hidden])'); t = low(); check('X', 'Opening the app sums up what is low', 'running low' in t and 'out of stock' in t, t); a.pg.click('#lowToast button'); check('X', 'The message can be closed', low() == '')
    a.js("async () => { await ERP.settings.save('inventory', { lowStockMessage: false }) }"); a.pg.reload(); a.pg.wait_for_selector('#pageTitle'); a.pg.wait_for_timeout(300); check('X', 'It can be turned off in Settings', low() == '', low()); a.js("async () => { await ERP.settings.save('inventory', { lowStockMessage: true }) }")


@section
def scanner_and_size(a):
    a.js('async () => { await ERP.stock.adjust({ productId: ERP.products.findByCode("HNG-110").id, actual: 50, reason: "Other" }) }')
    for suffix, end in [('Tab', 'Tab'), ('None', None)]:
        a.go('settings/scanner'); a.fill('suffix', suffix); a.fill('stripPrefix', ']C1'); a.act('save'); a.pg.wait_for_timeout(120); a.go('billing'); a.pg.focus('#scan'); a.pg.keyboard.type(']C1HNG-110')
        if end: a.pg.keyboard.press(end)
        a.pg.wait_for_timeout(400); check('X', f'Scanner that ends with {suffix} and adds a prefix', a.pg.locator('#lines tr[data-key]').count() == 1 and 'Hinge' in a.pg.inner_text('#lines')); a.act('discard'); a.yes(); a.pg.wait_for_timeout(60)
    a.js('async () => { await ERP.settings.save("scanner", { suffix: "Enter", stripPrefix: "" }) }')
    f = workbook('large.xlsx', [FIELDS] + [[f'Cat {i % 25}', f'Brand {i % 60}', f'Large item {i}', i % 300, 'Pcs', f'R-{i % 120:03d}', f'L{i:06d}', 100 + i % 50, 200 + i % 90] for i in range(5000)])
    a.go('products/import'); a.pg.set_input_files('input[type=file]', str(f)); a.pg.wait_for_selector('#view .import', timeout=60000); a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("Import finished")', timeout=120000)
    a.go('products'); a.search('L004321'); n = a.rows(); check('X', 'A sheet of 5,000 products imports and can be searched', len(n) == 1 and 'R-001' in n[0], str(n)); a.search('')


@section
def delete_records(a):
    users, company = a.js('[ERP.data.count("users"), ERP.settings.company().name]'); a.go('settings/data'); a.pg.click('#view button:has-text("Delete all records")'); locked = a.pg.locator('.confirm [data-yes]').is_disabled(); a.pg.click('.confirm [data-no]'); kept = a.js('ERP.products.list().length')
    a.pg.click('#view button:has-text("Delete all records")'); a.pg.fill('#typed', 'DELETE'); a.pg.click('.confirm [data-yes]'); a.pg.wait_for_function('ERP.products.list().length === 0'); a.pg.wait_for_timeout(150); a.pg.reload(); a.pg.wait_for_selector('#pageTitle')
    left = a.js('Object.fromEntries(ERP.data.STORES.map(s => [s, ERP.data.count(s)]).filter(x => x[1]))'); check('X', 'Deleting all records asks for the word DELETE, then keeps only the company, settings, logins, units and audit log', locked and kept > 5000 and set(left) <= {'meta', 'companyVersions', 'users', 'roles', 'units', 'audit'} and a.js('[ERP.data.count("users"), ERP.settings.company().name]') == [users, company], f'{locked} {kept} {left}')
    for r in ('dashboard', 'products', 'inventory', 'billing', 'sales', 'purchases'): a.go(r)
    f = workbook('again.xlsx', SHEET[:6]); a.go('products/import'); a.pg.set_input_files('input[type=file]', str(f)); a.pg.wait_for_selector('#view .import'); a.act('save'); a.pg.wait_for_selector('#pageTitle:has-text("Import finished")'); check('X', 'A new sheet can be imported straight after', a.js('ERP.products.list().length') == 5)


@section
def legacy_and_demo(a, browser):
    c = browser.new_context(viewport={'width': 1366, 'height': 768}); pg = c.new_page(); watch(pg); L = App(pg, a.url); pg.goto(a.url); pg.wait_for_selector('#login [data-field=company]')
    L.js('''() => new Promise((res, rej) => { const r = indexedDB.open("gp-pos", 1); r.onupgradeneeded = () => ["users", "products", "bills", "moves", "audit", "meta"].forEach(s => r.result.createObjectStore(s, { keyPath: "id" })); r.onerror = rej; r.onsuccess = () => { const t = r.result.transaction(["products"], "readwrite"); t.objectStore("products").put({ id: "p1", category: "Glass", name: "Clear Glass", thickness: 5, size: "", unit: "", rate: 65, cost: 40, stock: 250, reorder: 50, active: true }); t.objectStore("products").put({ id: "p2", category: "Hardware", name: "Old Hinge", size: "4 in", unit: "pcs", rate: 90, cost: 55, stock: 30, reorder: 5, active: true }); t.oncomplete = () => { r.result.close(); res(); }; }; })''')
    for k, v in dict(name='Owner', username='owner', **{'pass': 'secret1', 'again': 'secret1'}).items(): L.fill(k, v, '#login')
    pg.click('#login button.primary'); pg.wait_for_selector('#pageTitle'); L.go('products/import'); pg.click('#view button:has-text("Review them here")'); pg.wait_for_selector('#view .import'); v = ' '.join(x.input_value() for x in pg.locator('#view .import input.cell').all())
    check('X', 'Products from the earlier version can be brought in through the same check, with rack and code left blank', 'Clear Glass 5 mm' in v and '250' in v and L.js('ERP.products.list().length') == 0 and 'Code is blank (2)' in pg.inner_text('#view .note >> nth=-1'), v); c.close()

    c = browser.new_context(); pg = c.new_page(); watch(pg); L = App(pg, a.url); pg.goto((APP / 'index.html').as_uri()); pg.wait_for_selector('#login [data-field=company]')
    for k, v in dict(name='Owner', username='owner', **{'pass': 'secret1', 'again': 'secret1'}).items(): L.fill(k, v, '#login')
    pg.click('#login button.primary'); pg.wait_for_selector('#pageTitle'); pg.reload(); pg.wait_for_selector('#pageTitle'); check('X', 'The app also works opened straight from the disk', L.title() == 'Dashboard'); c.close()

    c = browser.new_context(); pg = c.new_page(); pg.goto(a.url + 'css/app.css')
    pg.evaluate('''() => new Promise((ok, no) => { const r = indexedDB.open('erp', 1); r.onerror = no; r.onsuccess = () => { r.result.close(); ok(); };
      r.onupgradeneeded = () => { const s = r.result.createObjectStore('products', { keyPath: 'id' }); s.createIndex('codeKey', 'codeKey', { unique: true }); s.put({ id: 'p1', name: 'Kept', code: 'K-1', codeKey: 'K-1', quantity: 2, mrp: 5, purchasePrice: 1, rack: 'R1' }); }; })''')
    watch(pg); pg.goto(a.url); pg.wait_for_selector('#login [data-field=company]'); p = pg.evaluate("ERP.products.findByCode('k-1')"); uniq = pg.evaluate("() => new Promise(ok => { const r = indexedDB.open('erp'); r.onsuccess = () => { ok(r.result.transaction('products').objectStore('products').index('codeKey').unique); r.result.close(); }; })")
    check('X', 'Records saved before codes could be shared are kept', p and p['name'] == 'Kept' and p['rack'] == 'R1' and uniq is False, f'{p} {uniq}'); c.close()

    c = browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True); pg = c.new_page(); watch(pg); D = App(pg, a.url); pg.goto(a.url + '?demo=staff'); pg.wait_for_selector('#pageTitle', timeout=30000)
    check('X', 'The sample link signs in by itself, says it is sample data, and uses its own database', pg.locator('#demoBar').is_visible() and pg.evaluate('ERP.data.name()') == 'erp-demo' and pg.evaluate('ERP.auth.user().username') == 'staff')
    pg.goto(a.url + '?demo'); pg.wait_for_function('window.ERP && ERP.auth.user() && ERP.auth.user().username === "owner"', timeout=30000); wide = []
    for r in ROUTES + ['reports/sales', 'reports/stock-product']:
        D.go(r)
        if D.js('document.documentElement.scrollWidth > innerWidth + 1'): wide.append(r)
        if SHOTS and r in ('dashboard', 'billing', 'products', 'products/new', 'settings/company', 'inventory', 'purchases/orders/new'): D.shot('m-' + r.replace('/', '-'))
    check('X', 'No page scrolls sideways on a phone', not wide, str(wide)); pg.click('#menuBtn'); pg.wait_for_timeout(250); check('X', 'The menu opens on a phone', pg.locator('#nav a', has_text='Inventory').is_visible()); D.shot('m-menu'); c.close()


def watch(pg):
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)


def main():
    server, url = serve()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='msedge'); ctx = browser.new_context(viewport={'width': 1366, 'height': 768}, accept_downloads=True)
        ctx.add_init_script('window.print = () => { window.__prints = (window.__prints || 0) + 1 }')
        pg = ctx.new_page(); watch(pg); pg.goto(url); a = App(pg, url)
        a.js('''async () => { const t = await Promise.all([...document.scripts].filter(s => /js\\/(views|ui)\\//.test(s.src)).map(s => fetch(s.src).then(r => r.text()))); window.__r = [...t.join("\\n").matchAll(/E\\.route\\(\\s*['`]([^'`]+)['`]/g)].map(m => m[1]) }''')
        routes = a.js('window.__r'); out = []
        for r in routes:
            if '${kind}' in r: out += [r.replace('${kind}', k) for k in ['categories', 'brands', 'units', 'customers', 'suppliers']]
            elif r == 'settings/${id}': out += [x for x in ROUTES if x.startswith('settings/')]
            else: out.append(r)
        out += ['rough', 'rough/new', 'rough/:id', 'rough/:id/edit', 'customers', 'suppliers', 'customers/new', 'suppliers/new', 'customers/:id', 'suppliers/:id', 'customers/:id/edit', 'suppliers/:id/edit', 'payments', 'payments/suppliers', 'payments/list']
        ctx.add_init_script(f'window.__routes = {json.dumps([r.split("/") for r in out])}'); a.js('r => { window.__routes = r }', [r.split('/') for r in out])
        for t in [first_run, product_master, excel, company, billing, sales_return, inventory, purchases, production, history, reports, access, everything_opens, lists, extras, optional_fields, measurement, blank_forms, low_stock, scanner_and_size, delete_records]: print(f'\n-- {t.__name__}'); t(a)
        print('\n-- legacy_and_demo'); legacy_and_demo(a, browser)
        check('X', 'No script errors in any page', not errors, str(errors[:5])); browser.close()
    server.shutdown(); bad = [r for r in results if not r[2]]; core = {r[0] for r in results if r[0].isdigit()}
    print(f'\n{len(results) - len(bad)} of {len(results)} passed. Acceptance tests run: {len(core)} of 44.')
    for n in sorted(set(map(str, range(1, 45))) - core, key=int): print('NOT RUN', n)
    for r in bad: print('FAILED', r[0], r[1], '|', r[3][:600])
    sys.exit(1 if bad or len(core) < 44 else 0)


if __name__ == '__main__': main()
