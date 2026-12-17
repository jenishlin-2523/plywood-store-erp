"""Tests of the shared server: several devices on one database, two people saving at the same moment, lost connections,
working offline, installing the app, sign-in, what each role is sent, backups and restarts.

Numbers 54 to 58 follow section 8 of the second brief. "X" tests are extra. Every record is made up, the database is a
temporary one, and nothing leaves this computer.

    python test_server.py              all tests
    python test_server.py --shots DIR  also save screenshots
"""
import concurrent.futures as futures, gzip, http.client, json, os, pathlib, re, shutil, sqlite3, subprocess, sys, tempfile, threading, time, uuid
from playwright.sync_api import Page, TimeoutError as Late, sync_playwright
from test_app import App, TMP, check, errors, results, section, watch

def _ask_again(self, expression, *, arg=None, timeout=30000, **_):
    """Playwright waits with eval(), which the server's security policy rightly forbids. This asks again and again instead."""
    end = time.time() + timeout / 1000
    while not self.evaluate(expression, arg):
        if time.time() > end: raise Late(f'Not true after {timeout} ms: {expression}')
        self.wait_for_timeout(40)
Page.wait_for_function = _ask_again

ROOT = pathlib.Path(__file__).resolve().parent
CODE, PASS = 'test-setup-code', 'secret123'


class Server:
    """Starts server/index.js on a free port with its own empty database."""
    def __init__(self, code=CODE, data=None, args=(), **env):
        self.data = pathlib.Path(data or tempfile.mkdtemp(prefix='erp-server-')); self.code, self.env, self.port = code, env, 0; self.start(*args)
    def start(self, *args):
        env = {**os.environ, 'HOST': '127.0.0.1', 'PORT': str(self.port), 'ERP_DATA': str(self.data), 'ERP_SETUP_CODE': self.code, 'TZ': 'Asia/Kolkata', **self.env}; self.out = []
        self.p = subprocess.Popen(['node', '--disable-warning=ExperimentalWarning', 'server/index.js', *args], cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8')
        for line in self.p.stdout:
            self.out.append(line); m = re.search(r'http://localhost:(\d+)', line)
            if m: self.port = int(m[1]); break
        else: raise RuntimeError('The server did not start:\n' + ''.join(self.out))
        threading.Thread(target=lambda: [self.out.append(x) for x in self.p.stdout], daemon=True).start(); self.url = f'http://localhost:{self.port}/'
    def kill(self): self.p.kill(); self.p.wait()           # as hard as a power cut can be simulated: no goodbye, no clean-up
    shutdown = kill
    def tool(self, *args): return subprocess.run(['node', '--disable-warning=ExperimentalWarning', 'server/index.js', *args], cwd=ROOT, env={**os.environ, 'ERP_DATA': str(self.data), **self.env}, capture_output=True, text=True, encoding='utf-8', timeout=60)


class Api:
    """Talks to the server without the app, the way someone with technical knowledge could."""
    def __init__(self, srv): self.srv, self.cookie = srv, ''
    def ask(self, path, body=None, method='POST', head=None, raw=None):
        c = http.client.HTTPConnection('127.0.0.1', self.srv.port, timeout=30); h = {'Content-Type': 'application/json', 'X-ERP': '1', 'Accept-Encoding': 'gzip', **({'Cookie': self.cookie} if self.cookie else {}), **(head or {})}
        c.request(method, path, None if method == 'GET' else raw if raw is not None else json.dumps(body or {}), {k: v for k, v in h.items() if v is not None}); r = c.getresponse(); b = r.read(); c.close()
        if r.getheader('Content-Encoding') == 'gzip': b = gzip.decompress(b)
        s = r.getheader('Set-Cookie'); self.cookie = s.split(';')[0] if s and 'Max-Age=0' not in s else self.cookie; self.set_cookie = s or ''
        try: return r.status, json.loads(b), r
        except ValueError: return r.status, b, r
    def login(self, user, pw=PASS): return self.ask('/api/login', {'username': user, 'pass': pw})
    def op(self, name, *args, id=None): s, d, _ = self.ask(f'/api/op/{name}', {'id': id or str(uuid.uuid4()), 'args': list(args)}); return s, d
    def all(self): return self.ask('/api/sync', {})[1]['sync']


def device(b, srv, user=None, **view):
    c = b.new_context(viewport={'width': view.get('w', 1366), 'height': view.get('h', 768)}, accept_downloads=True, **({'has_touch': True, 'is_mobile': True} if view.get('w', 1366) < 500 else {})); pg = c.new_page(); watch(pg); pg.goto(srv.url); a = App(pg, srv.url)
    if user: a.login(user, PASS); pg.wait_for_selector('#pageTitle')
    return a
def until(a, js, arg=None, ms=6000): a.pg.wait_for_function(js, arg=arg, timeout=ms)
def net(a): return a.pg.inner_text('#net')


# ---------------------------------------------------------------- the tests
def first(b, srv):
    a = device(b, srv); a.pg.wait_for_selector('#login [data-field=code]')
    for k, v in dict(code='wrong-code', company='Northwind Test Glass', name='Owner', username='owner', again=PASS, **{'pass': PASS}).items(): a.fill(k, v, '#login')
    a.pg.click('#login button.primary'); a.toast(); e = a.err('code', '#login'); check('X', 'A stranger cannot claim a new server: it asks for the setup code', 'not the setup code' in e, e)
    a.fill('code', CODE, '#login'); a.pg.click('#login button.primary'); a.pg.wait_for_selector('#pageTitle'); check('X', 'First user set up, and the header says that this device is online', net(a) == 'Online' and a.js('ERP.settings.displayName()') == 'Northwind Test Glass')
    a.js('''async () => { for (const [n, u, r] of [["Sales One", "sales1", "sales-staff"], ["Sales Two", "sales2", "sales-staff"], ["Stock Person", "stock1", "inventory-manager"], ["View Only", "viewer1", "viewer"]]) await ERP.auth.saveUser(null, { name: n, username: u, pass: "secret123", roleId: r, active: true });
      await ERP.products.create({ category: "Plywood", name: "Marine Ply", quantity: 50, unit: "Sheet", code: "PLY-18", rack: "A-01", purchasePrice: 1500, mrp: 2200, sellingPrice: 2000 }); await ERP.products.create({ category: "Glass", name: "Last Mirror", quantity: 1, unit: "Sheet", code: "MIR-1", purchasePrice: 1000, mrp: 2600 });
      await ERP.production.saveMaterial(null, { name: "Silicone Tube", unit: "Pcs", quantity: 40, rate: 100, sellingPrice: 150, active: true }) }''')
    return a


def shared(a, b, srv):
    d = device(b, srv, 'sales1', w=390, h=844); d.go('billing'); check('X', 'A phone signs in to the same records', d.js('ERP.products.list().length') == 2 and d.js('ERP.auth.user().name') == 'Sales One')
    a.go('products/new')
    for k, v in dict(category='Hardware', name='Soft Hinge', quantity='200', unit='Pcs', code='HNG-1', purchasePrice='75', mrp='130').items(): a.fill(k, v)
    a.act('save'); a.toast(); until(d, 'ERP.products.findByCode("HNG-1")'); d.pg.focus('#scan'); d.scan('HNG-1'); d.pg.wait_for_selector('#lines tr[data-key]', state='attached'); d.act('save'); d.pg.wait_for_selector('.dialog .paper'); d.shot('phone-bill'); d.close()
    until(a, 'ERP.products.findByCode("HNG-1").quantity === 199'); a.go('sales'); until(a, 'document.querySelectorAll("#view tbody tr[data-id]").length === 1'); row = a.rows()[0]
    s = [x.js('[ERP.data.count("products"), ERP.data.count("invoices"), ERP.products.list().map(p => p.quantity).join()]') for x in (a, d)]; check(54, 'Shared data: a product made on the desktop is billed on the phone, and the desktop shows the bill and the new stock by itself', s[0] == s[1] and 'INV-0001' in row and 'Sales One' in a.js('ERP.sales.list()[0].by'), f'{s} {row}'); a.shot('desktop-sales')
    a.js('''async () => { await ERP.parties.save("customers", null, { name: "Shared Buyer", active: true }); await ERP.parties.save("suppliers", null, { name: "Shared Supplier", active: true }); const s = ERP.parties.all("suppliers")[0], p = ERP.products.findByCode("PLY-18"); await ERP.purchases.saveOrder(null, { supplierId: s.id, lines: [{ productId: p.id, qty: 5, price: 1400, taxRate: 0 }] }) }''')
    e = device(b, srv, 'owner'); n = e.js('["products", "customers", "suppliers", "purchaseOrders", "invoices", "materials", "moves", "audit"].map(s => [s, ERP.data.count(s)])'); same = a.js('["products", "customers", "suppliers", "purchaseOrders", "invoices", "materials", "moves", "audit"].map(s => [s, ERP.data.count(s)])'); until(a, 'n => ERP.data.count("audit") === n', dict(n)['audit']); same = a.js('["products", "customers", "suppliers", "purchaseOrders", "invoices", "materials", "moves", "audit"].map(s => [s, ERP.data.count(s)])')
    check('X', 'A third device gets products, customers, suppliers, orders, bills, materials and history', n == same and all(x[1] for x in n), f'{n} {same}'); kept = e.js('Object.keys(localStorage).length'); check('X', 'Records are not kept in browser storage only: the database file on the server holds them', kept == 0 and sum(f.stat().st_size for f in srv.data.glob('erp.db*')) > 50000); e.pg.context.close()
    return d


def together(a, d, b, srv):
    # two people sell the last sheet at the same moment, through the app
    two = device(b, srv, 'sales2')
    for x in (d, two): x.go('billing'); x.pg.focus('#scan'); x.scan('MIR-1'); x.pg.wait_for_selector('#lines tr[data-key]', state='attached')
    d.act('save'); two.act('save'); out = []
    for x in (d, two): x.pg.wait_for_function('document.querySelector(".dialog .paper") || (!document.getElementById("toast").hidden && document.getElementById("toast").classList.contains("bad"))'); out.append('sold' if x.pg.locator('.dialog .paper').count() else x.pg.inner_text('#toast'))
    until(a, 'ERP.products.findByCode("MIR-1").quantity === 0'); a.pg.wait_for_timeout(150); one = sorted(out, key=lambda x: x != 'sold'); check(55, 'Two people sell the last sheet at the same moment: one bill is saved, the other is told that it is gone', one[0] == 'sold' and one[1] != 'sold' and re.search('stock|left|Available', one[1]) and a.js('ERP.data.list("invoices").filter(i => i.lines[0].name === "Last Mirror").length') == 1, str(out))
    two.close(); two.act('discard'); two.pg.locator('.confirm [data-yes]').count() and two.yes()
    if d.pg.locator('.dialog .paper').count(): d.close()
    else: d.act('discard'); d.pg.locator('.confirm [data-yes]').count() and d.yes()

    # many at once, straight at the server: 40 bills of 2 for a stock of 50
    apis = [Api(srv) for _ in range(4)]; [x.login(u) for x, u in zip(apis, ('sales1', 'sales2', 'owner', 'sales1'))]; pid = a.js('ERP.products.findByCode("PLY-18").id'); was = a.js('ERP.data.count("invoices")')
    bill = lambda i: apis[i % 4].op('sales.createInvoice', {'lines': [{'productId': pid, 'qty': 2, 'price': 2000}], 'mode': 'Cash'})
    with futures.ThreadPoolExecutor(16) as ex: r = list(ex.map(bill, range(40)))
    ok = [x for x in r if x[0] == 200]; nos = [x[1]['result']['no'] for x in ok]; until(a, 'ERP.products.findByCode("PLY-18").quantity === 0'); check('X', '40 bills at the same moment for 50 sheets: exactly 25 are saved, stock ends at 0, every number is different', len(ok) == 25 and len(set(nos)) == 25 and all('Not enough stock' in x[1]['error'] for x in r if x[0] != 200) and a.js('ERP.data.count("invoices")') == was + 25, f'{len(ok)} {len(set(nos))} {[x[1].get("error") for x in r if x[0] != 200][:2]}')

    # the same product open on two devices
    a.js('async () => { const p = ERP.products.findByCode("PLY-18"); await ERP.stock.receive({ productId: p.id, qty: 30 }) }'); o = device(b, srv, 'owner')
    for x in (a, o): x.go(f'products/{pid}/edit')
    a.fill('mrp', '2300'); a.act('save'); a.toast(); o.fill('mrp', '2400'); o.act('save'); t = o.toast(); mrp = a.js('ERP.products.findByCode("PLY-18").mrp'); check('X', 'Two people edit the same product: the second is told, and the first change stays', 'changed this product while you had it open' in t and mrp == 2300, f'{t} {mrp}'); o.pg.context.close(); two.pg.context.close()


def lost(a, d, srv):
    # the server saves the bill, but the answer never arrives
    d.go('billing'); d.pg.focus('#scan'); d.scan('HNG-1'); d.pg.wait_for_selector('#lines tr[data-key]', state='attached'); n = a.js('ERP.data.count("invoices")'); hits = []
    def swallow(route): hits.append(1); route.fetch(); route.abort('connectionreset')
    d.pg.route('**/api/op/sales.createInvoice', swallow); d.act('save'); d.pg.wait_for_selector('#toast.bad:not([hidden])', timeout=20000); t = d.pg.inner_text('#toast'); d.pg.unroute('**/api/op/sales.createInvoice'); until(a, 'n => ERP.data.count("invoices") > n', n); a.pg.wait_for_timeout(200)
    d.pg.wait_for_timeout(2500); told = d.pg.inner_text('#toast'); check('X', 'When the connection is back, the person is told that the save had gone through', 'did reach the server' in told, told)
    mid = a.js('ERP.data.count("invoices")'); d.act('save'); d.pg.wait_for_selector('.dialog .paper', timeout=20000); d.close(); a.pg.wait_for_timeout(300); check('X', 'The answer to a save is lost three times, and Save is pressed again: one bill, not four', len(hits) == 3 and mid == n + 1 and a.js('ERP.data.count("invoices")') == n + 1 and 'will not be saved twice' in t, f'{hits} {n} {mid} {t}')


def pwa(b, srv):
    c = b.new_context(viewport={'width': 1366, 'height': 768}); pg = c.new_page(); watch(pg); pg.goto(srv.url); a = App(pg, srv.url); a.login('owner', PASS); pg.wait_for_selector('#pageTitle'); pg.evaluate('navigator.serviceWorker.ready.then(() => 1)'); pg.reload(); pg.wait_for_selector('#pageTitle')
    cdp = c.new_cdp_session(pg); m = cdp.send('Page.getAppManifest'); why = [e['errorId'] for e in cdp.send('Page.getInstallabilityErrors')['installabilityErrors']]; man = json.loads(m['data']); api = Api(srv); icons = [(i['sizes'], api.ask('/' + i['src'], method='GET')[2].getheader('Content-Type')) for i in man['icons']]
    check(56, 'The app can be installed: manifest, icons, start page, service worker, and the browser finds nothing missing', not m['errors'] and not [w for w in why if w != 'in-incognito'] and man['display'] == 'standalone' and len(icons) == 3 and all(t == 'image/png' for _, t in icons) and a.js('!!navigator.serviceWorker.controller'), f'{m["errors"]} {why} {icons}')
    names = a.js('async () => (await (await caches.open("erp-files-1")).keys()).map(k => new URL(k.url).pathname)'); check('X', 'The files of the app are kept for offline use, and no records are', len(names) > 45 and not any(n.startswith('/api') for n in names) and any('zxing' in n for n in names), str(len(names)))
    return a


def offline(a, p, srv):
    ctx = p.pg.context; p.go('products'); n = len(p.rows()); ctx.set_offline(True); until(p, 'document.getElementById("net").textContent === "Offline"'); bar = p.pg.inner_text('#notice'); p.shot('offline')
    p.go('products/new'); p.fill('name', 'Made offline'); p.act('save'); t = p.toast(); typed = p.box('name').input_value()
    a.js('async () => { const p = ERP.products.findByCode("HNG-1"); await ERP.stock.receive({ productId: p.id, qty: 100 }) }'); want = a.stock('HNG-1')
    refused = 'nothing was saved' in t and 'nothing can be saved' in bar and typed == 'Made offline' and not a.js('ERP.products.list().some(x => x.name === "Made offline")')
    p.pg.evaluate('location.hash = "#/products"'); p.yes(); p.pg.wait_for_timeout(100); q = p.pg.context.new_page(); watch(q); q.goto(srv.url); q.wait_for_selector('#pageTitle', timeout=15000); o = App(q, srv.url); o.go('products'); seen = len(o.rows()); start = net(o); q.close()
    check(57, 'Offline: the app opens and records can be looked up, the header says Offline, and saving is refused without losing what was typed', refused and n > 0 and seen == n and start == 'Offline', f'{t} | {bar} | {typed} {n} {seen} {start}')
    old = p.stock('HNG-1'); ctx.set_offline(False); until(p, 'document.getElementById("net").textContent === "Online"', ms=20000); until(p, 'n => ERP.products.findByCode("HNG-1").quantity === n', want, 10000); p.go('products/new'); p.fill('name', 'Made online'); p.fill('unit', 'Pcs'); p.act('save'); p.toast(); until(a, 'ERP.products.list().some(x => x.name === "Made online")')
    same = [json.dumps(x.js('["products", "invoices", "moves", "customers", "payments"].map(s => ERP.data.list(s).map(r => JSON.stringify(r)).sort())')) for x in (a, p)]; check(58, 'Back online: the device catches up by itself, can save again, and both devices hold exactly the same records', old == want - 100 and same[0] == same[1], f'{old} {want} {len(same[0])} {len(same[1])}')
    return want


def locks(a, srv):
    """What the server refuses, whatever a device asks for."""
    out = Api(srv); s, d, _ = out.ask('/api/sync', {}); s2, d2 = out.op('products.create', {'name': 'X'}); check('X', 'Without signing in nothing is sent and nothing is saved', d.get('out') and 'sync' not in d and s2 == 401, f'{d.keys()} {s2}')
    sale, view, own = Api(srv), Api(srv), Api(srv); [x.login(u) for x, u in ((sale, 'sales1'), (view, 'viewer1'), (own, 'owner'))]; all_ = own.all(); A = all_['put']; inv = A['invoices'][0]['id']; pid = A['products'][0]['id']
    tries = {'viewer makes a bill': view.op('sales.createInvoice', {'lines': [{'productId': pid, 'qty': 1, 'price': 1}], 'mode': 'Cash'}), 'viewer adds a product': view.op('products.create', {'name': 'X'}), 'sales staff change stock': sale.op('stock.adjust', {'productId': pid, 'actual': 999}), 'sales staff cancel a bill': sale.op('sales.cancelInvoice', inv, {'refundMode': 'Cash'}), 'sales staff lower the final amount': sale.op('sales.createInvoice', {'lines': [{'productId': a.js('ERP.products.findByCode("HNG-1").id'), 'qty': 1, 'price': 130}], 'mode': 'Cash', 'finalTotal': 1}),
             'sales staff make themselves admin': sale.op('auth.saveUser', sale.all()['me'], {'name': 'S', 'username': 'sales1', 'roleId': 'super-admin', 'active': True}), 'sales staff take a backup': sale.op('backup.create'), 'sales staff erase everything': sale.op('backup.erase'), 'sales staff change settings': sale.op('settings.save', 'billing', {'maxDiscount': 100})}
    let = [k for k, (s, d) in tries.items() if s != 400 or 'role' not in d['error'].lower()]; check('X', 'Permissions hold on the server, also for requests made without the app', not let, f'{let} {[tries[k] for k in let][:2]}')
    odd = [out.ask(f'/api/op/{n}', {'args': []}, head={'Cookie': own.cookie})[0] for n in ('data.restore', 'auth._hash', 'auth.setup', 'constructor.constructor', '__proto__.x', 'products.list', 'backup')]; check('X', 'Only the listed actions exist', odd == [404] * 7, str(odd)); s, d = own.op('audit.log', 'Bill cancelled', 'Invoice', 'forged'); s3, _ = own.op('settings.save', 'roughLock', {'v': 'x'}); check('X', 'The audit log and internal records cannot be forged', s == 400 and s3 == 400)
    S, V = sale.all()['put'], view.all()['put']; text = json.dumps(S) + json.dumps(V); leaks = [k for k, bad in {'password hashes': 'pbkdf2' in text or 'pbkdf2' in json.dumps(A), 'purchases for sales staff': 'purchaseOrders' in S or 'suppliers' in S, 'audit log': 'audit' in S or 'audit' in V, 'other users': len(S['users']) != 1, 'bills for a viewer': 'invoices' in V}.items() if bad]
    role = own.op('auth.saveRole', None, {'name': 'No cost', 'perms': ['products.view', 'billing.create', 'sales.view', 'inventory.view']}); own.op('auth.saveUser', None, {'name': 'No Cost', 'username': 'nocost', 'pass': PASS, 'roleId': role[1]['result']['id'], 'active': True}); nc = Api(srv); nc.login('nocost'); T = nc.all()['put']; hidden = not any('purchasePrice' in p for p in T['products']) and not any('cost' in l for i in T['invoices'] for l in i['lines']) and not any('rate' in m and m['type'] in ('RECEIVE', 'OPENING') for m in T['moves'])
    made = nc.op('sales.createInvoice', {'lines': [{'productId': a.js('ERP.products.findByCode("HNG-1").id'), 'qty': 1, 'price': 130}], 'mode': 'Cash'}); check('X', 'Each role is sent only what it may see: no password hashes, and no purchase prices without the permission', not leaks and hidden and made[0] == 200 and 'cost' not in json.dumps(made[1]['result']) and own.all()['put']['invoices'][-1]['lines'][0]['cost'] == 75, f'{leaks} {hidden} {made[0]}')
    far = [own.ask('/api/op/masters.save', {'args': ['units', None, {'name': 'Evil'}]}, head={'Origin': 'https://evil.example'})[0], own.ask('/api/op/masters.save', {'args': ['units', None, {'name': 'Evil'}]}, head={'X-ERP': None})[0], own.ask('/api/op/masters.save', raw='args=1', head={'Content-Type': 'application/x-www-form-urlencoded'})[0]]
    paths = [out.ask(x, method='GET')[0] for x in ('/../package.json', '/..%2f..%2fserver/app.js', '/%2e%2e/README.md', '/.vercel/project.json', '/.gitignore', '/js/..%5c..%5cserver/app.js', '/api/backups')]; _, _, r = out.ask('/', method='GET'); csp = r.getheader('Content-Security-Policy') or ''; check('X', 'Requests from other sites and files outside the app are refused, and the security headers are set', far == [403, 403, 415] and all(x in (400, 404, 405) for x in paths) and "script-src 'self';" in csp and r.getheader('X-Frame-Options') == 'DENY', f'{far} {paths}')
    g = Api(srv); s = [g.login('viewer1', f'guess{i}')[0] for i in range(6)]; right = g.login('viewer1')[0]; check('X', 'Guessing passwords is slowed down, and the cookie cannot be read by scripts', s == [400] * 5 + [429] and right == 429 and 'HttpOnly' in own.ask('/api/logout')[2].getheader('Set-Cookie'), f'{s} {right}')


def rough_and_sessions(a, b, srv):
    a.js('async () => { await ERP.rough.setPassword({ next: "r0ugh" }); await ERP.rough.save(null, { name: "Secret Person", lines: [{ name: "Cabinet", qty: 1, rate: 500 }] }) }'); o = device(b, srv, 'owner'); hid = o.js('[ERP.data.count("roughBills"), ERP.rough.hasPassword()]'); raw = Api(srv)
    e = o.js('async () => { try { await ERP.rough.save(null, { lines: [{ name: "x" }] }); return "" } catch (e) { return e.message } }'); o.js('async () => { await ERP.rough.unlock("r0ugh") }'); seen = o.js('ERP.rough.list().length'); disk = o.js('''() => new Promise(r => { const q = indexedDB.open("erp-server-copy"); q.onsuccess = () => { const x = q.result.transaction("roughBills").objectStore("roughBills").count(); x.onsuccess = () => { q.result.close(); r(x.result) } } })'''); o.js('async () => { await ERP.rough.lock() }'); gone = o.js('ERP.data.count("roughBills")')
    check('X', 'Rough bills are sent only while that device has unlocked them, and are never stored on it', hid == [0, True] and 'locked' in e and seen == 1 and disk == 0 and gone == 0, f'{hid} {e} {seen} {disk} {gone}'); o.pg.context.close()
    s = device(b, srv, 'sales2'); s.go('billing'); uid = a.js('ERP.data.list("users").find(u => u.username === "sales2").id'); a.js('async id => { const u = ERP.data.get("users", id); await ERP.auth.saveUser(id, Object.assign({}, u, { active: false })) }', uid); s.pg.wait_for_selector('#login input[name=username]', timeout=8000); left = s.js('ERP.data.count("products") + ERP.data.count("users")'); s.toast(); s.login('sales2', PASS); t = s.toast()
    check('X', 'Deactivating a person signs them out everywhere at once and removes the records from their device', left == 0 and 'deactivated' in t, f'{left} {t}'); s.pg.context.close()
    r = device(b, srv, 'stock1'); can0 = r.js('ERP.auth.can("inventory.adjust")'); a.js('async () => { const r = ERP.data.get("roles", "inventory-manager"); await ERP.auth.saveRole(r.id, { name: r.name, perms: r.perms.filter(p => p !== "inventory.adjust" && p !== "products.costView") }) }'); until(r, '!ERP.auth.can("inventory.adjust")'); cost = r.js('ERP.products.list().some(p => "purchasePrice" in p)'); check('X', 'A change of role reaches the device at once, and hidden fields leave it', can0 and not cost, f'{can0} {cost}')
    r.pg.click('#logout'); r.pg.wait_for_selector('#login input[name=username]'); check('X', 'Signing out removes the records from the device', r.js('ERP.data.count("products")') == 0); r.pg.context.close()


def backups(a, b, srv):
    a.go('settings/data'); a.pg.click('button:has-text("Back up now")'); a.toast(); a.pg.wait_for_timeout(300); a.shot('server-backups'); hold = a.js('ERP.products.list().length'); made = a.js('ERP.server.backups().then(r => r.list.filter(x => x.kind === "manual").map(x => x.name))')
    c = sqlite3.connect(srv.data / 'backups' / made[0]); rows, sess, good = c.execute('SELECT COUNT(*) FROM products').fetchone()[0], c.execute('SELECT COUNT(*) FROM _sessions').fetchone()[0], c.execute('PRAGMA integrity_check').fetchone()[0]; c.close()
    a.js('async () => { const p = ERP.products.findByCode("HNG-1"); await ERP.products.remove(p.id) }'); lost_ = a.js('ERP.products.list().length'); a.go('settings/data'); a.pg.wait_for_selector(f'[data-back="{made[0]}"]'); a.pg.click(f'[data-back="{made[0]}"]'); a.pg.fill('[data-typed]', 'RESTORE'); a.yes(); t = a.toast(); until(a, 'n => ERP.products.list().length === n', hold)
    kinds = a.js('ERP.server.backups().then(r => r.list.map(x => x.kind))'); check('X', 'A backup is made on the server and put back from Settings. The records before that are kept as a backup too', rows >= hold and sess == 0 and good == 'ok' and lost_ == hold - 1 and t == 'Backup restored' and 'before' in kinds, f'{rows} {sess} {good} {lost_} {hold} {t} {kinds}')
    sums = a.js('[ERP.products.list().reduce((n, p) => n + p.quantity, 0), ERP.data.count("invoices"), ERP.data.count("audit")]'); srv.kill(); until(a, 'document.getElementById("net").textContent === "Offline"', ms=15000); srv.start(); until(a, 'document.getElementById("net").textContent === "Online"', ms=25000); n = device(b, srv, 'owner'); now = n.js('[ERP.products.list().reduce((n, p) => n + p.quantity, 0), ERP.data.count("invoices")]'); check('X', 'The server is stopped without warning and started again: nothing saved is missing, and devices reconnect without signing in', now == sums[:2] and a.js('!!ERP.auth.user()'), f'{now} {sums}'); n.pg.context.close()
    two = srv.tool('--check'); check('X', 'A second server on the same database refuses to start', two.returncode == 1 and 'already using' in two.stderr, two.stderr)


def move_in(b, srv):
    """Records from a device that worked on its own are brought to a new server."""
    from test_app import serve
    web, url = serve(); c = b.new_context(); pg = c.new_page(); watch(pg); pg.goto(url); pg.wait_for_selector('#login'); text = pg.evaluate('''async () => { await ERP.auth.setup({ name: "Old Owner", username: "oldowner", pass: "secret1" }); await ERP.products.create({ name: "From one device", quantity: 7, unit: "Pcs", code: "OLD-1", purchasePrice: 5, mrp: 9 }); return (await ERP.backup.create()).text }'''); alone = pg.inner_text('#net') if pg.locator('#net').is_visible() else pg.evaluate('(ERP.router.render(), document.getElementById("net").textContent)'); c.close(); web.shutdown()
    f = TMP / 'one-device.json'; f.write_text(text, 'utf-8'); n = Server(args=('--import', str(f))); x = Api(n); s, d, _ = x.login('oldowner', 'secret1'); n.kill(); chk = n.tool('--check')
    check('X', 'The records of a single device can be moved to a new server, with its users', alone == 'This device only' and s == 200 and d['sync']['put']['products'][0]['code'] == 'OLD-1' and 'All good: 1 products' in chk.stdout, f'{alone} {s} {chk.stdout} {chk.stderr}'); shutil.rmtree(n.data, ignore_errors=True)


def main():
    srv = Server()
    with sync_playwright() as p:
        b = p.chromium.launch(channel='msedge'); a = None; keep = {}
        steps = [('first', lambda: keep.update(a=first(b, srv))), ('shared', lambda: keep.update(d=shared(keep['a'], b, srv))), ('together', lambda: together(keep['a'], keep['d'], b, srv)), ('lost', lambda: lost(keep['a'], keep['d'], srv)), ('pwa', lambda: keep.update(p=pwa(b, srv))), ('offline', lambda: offline(keep['a'], keep['p'], srv)),
                 ('locks', lambda: locks(keep['a'], srv)), ('rough_and_sessions', lambda: rough_and_sessions(keep['a'], b, srv)), ('backups', lambda: backups(keep['a'], b, srv)), ('move_in', lambda: move_in(b, srv))]
        for name, run in steps:
            print(f'\n-- {name}')
            try: run()
            except Exception as e:
                import traceback; traceback.print_exc(limit=-2); check('!!', f'{name} stopped early', False, str(e)[:500])
                for k, x in keep.items():
                    try: x.pg.screenshot(path=str(TMP / f'{name}-{k}.png')); print('screenshot:', TMP / f'{name}-{k}.png')
                    except Exception: pass
        quiet = re.compile('status of (400|401|404|429)|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION|ERR_FAILED|ERR_NETWORK|ERR_ABORTED|EventSource'); bad = [e for e in errors if not quiet.search(str(e))]; check('X', 'No script errors on any device', not bad, str(bad[:4])); b.close()
    srv.kill(); chk = srv.tool('--check'); check('X', 'At the end, every stock figure equals its movements', chk.returncode == 0 and 'All good' in chk.stdout, chk.stdout + chk.stderr); noise = [x for x in srv.out if 'Error ' in x]; check('X', 'The server logged no errors', not noise, ''.join(noise)[:500])
    bad = [r for r in results if not r[2]]; done = {int(r[0]) for r in results if r[0].isdigit()}; print(f'\n{len(results) - len(bad)} of {len(results)} passed. Numbered tests run: {len(done)} of 5.')
    for r in bad: print('FAILED', r[0], r[1], '|', r[3][:700])
    shutil.rmtree(srv.data, ignore_errors=True); sys.exit(1 if bad or done != {54, 55, 56, 57, 58} else 0)


if __name__ == '__main__': main()
