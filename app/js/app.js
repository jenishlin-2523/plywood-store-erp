/* Glass & Plywood POS — Inventory + Billing + Stock. Vanilla JS + IndexedDB. */
'use strict';
const DB_NAME = 'gp-pos', DB_VER = 1, STORES = ['users', 'products', 'bills', 'moves', 'audit', 'meta'];
const S = { users: [], products: [], bills: [], moves: [], audit: [], settings: {}, counter: {} };
let db, me = null;
const CATS = ['Glass', 'Plywood', 'Hardware', 'Other'];
const UNITS = ['pcs', 'sheet', 'nos', 'set', 'box', 'kg', 'mtr', 'ltr'];
const SQM = 10.7639;                                   // 1 sq m = 10.7639 sq ft

/* ---------------- IndexedDB ---------------- */
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => { const d = r.result; STORES.forEach(s => { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const store = (s, m = 'readonly') => db.transaction(s, m).objectStore(s);
const getAll = s => new Promise((res, rej) => { const q = store(s).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
const put = (s, v) => new Promise((res, rej) => { const q = store(s, 'readwrite').put(v); q.onsuccess = () => res(v); q.onerror = () => rej(q.error); });
const del = (s, id) => new Promise((res, rej) => { const q = store(s, 'readwrite').delete(id); q.onsuccess = () => res(); q.onerror = () => rej(q.error); });
const clear = s => new Promise((res, rej) => { const q = store(s, 'readwrite').clear(); q.onsuccess = () => res(); q.onerror = () => rej(q.error); });
async function loadAll() {
  for (const s of ['users', 'products', 'bills', 'moves', 'audit']) S[s] = await getAll(s);
  const meta = await getAll('meta');
  S.settings = (meta.find(m => m.id === 'settings') || {}).v || {};
  S.counter = (meta.find(m => m.id === 'counter') || {}).v || { bill: 0 };
}
const saveSettings = () => put('meta', { id: 'settings', v: S.settings });
const saveCounter = () => put('meta', { id: 'counter', v: S.counter });

/* ---------------- helpers ---------------- */
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + (Math.round((+n || 0) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = n => '₹' + Math.round(+n || 0).toLocaleString('en-IN');
const fmtN = (n, d = 2) => (+n || 0).toLocaleString('en-IN', { maximumFractionDigits: d });
const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fmtDT = t => new Date(t).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const fmtD = t => new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const areaU = () => S.settings.areaUnit || 'sq ft';
const isArea = p => p.category === 'Glass';
const unitOf = p => isArea(p) ? areaU() : (p.unit || 'pcs');
const isSA = () => me && me.role === 'Super Admin';
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, 2400); }
async function sha(s) {
  if (window.crypto && crypto.subtle) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  }
  let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return 'x' + h;
}
function status(p) {
  if (p.stock <= 0) return '<span class="pill bad">Out of stock</span>';
  if (p.stock <= (p.reorder || 0)) return '<span class="pill warn">Reorder</span>';
  return '<span class="pill ok">In stock</span>';
}
const specOf = p => [p.category === 'Glass' && p.thickness ? p.thickness + ' mm' : '', p.size, p.brand].filter(Boolean).join(' · ');
const valueOf = p => Math.max(0, p.stock) * (+p.cost || +p.rate || 0);
async function audit(action, entity, detail) {
  const a = { id: uid(), at: Date.now(), user: me ? me.name : 'System', username: me ? me.username : '-', role: me ? me.role : '-', action, entity, detail };
  S.audit.push(a); await put('audit', a);
}
async function saveProduct(p) { const i = S.products.findIndex(x => x.id === p.id); if (i >= 0) S.products[i] = p; else S.products.push(p); await put('products', p); }
async function addMove(m) { m.id = uid(); m.at = m.at || Date.now(); m.by = m.by || me.name; S.moves.push(m); await put('moves', m); }
function download(name, text, type = 'text/plain') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
const csv = rows => rows.map(r => r.map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\n');

/* ---------------- seed ---------------- */
async function seed() {
  const now = Date.now(), H = 3600e3, D = 24 * H;
  S.settings = { bizName: 'Sri Lakshmi Glass & Plywood', address: 'No. 24, Main Road, Chennai', phone: '+91 98400 00000', gstin: '', upiId: 'yourshop@upi', payee: 'Sri Lakshmi Glass & Plywood',
    areaUnit: 'sq ft', gst: 0, lowDefault: 10, footer: 'Thank you for your business!' };
  S.counter = { bill: 0 };
  const users = [
    { id: uid(), name: 'Owner', username: 'owner', role: 'Super Admin', pass: await sha('owner123'), active: true, createdAt: now },
    { id: uid(), name: 'Main Staff', username: 'staff', role: 'Admin', pass: await sha('staff123'), active: true, createdAt: now },
  ];
  const P = (category, name, o) => Object.assign({ id: uid(), category, name, thickness: '', size: '', brand: '', unit: category === 'Glass' ? '' : 'pcs', rate: 0, cost: 0, stock: 0, reorder: 5, active: true,
    createdAt: now - 7 * D, createdBy: 'Owner', updatedAt: now - 7 * D, updatedBy: 'Owner' }, o);
  const products = [
    P('Glass', 'Clear Glass', { thickness: 4, rate: 45, cost: 34, stock: 820, reorder: 200 }),
    P('Glass', 'Clear Glass', { thickness: 5, rate: 55, cost: 42, stock: 640, reorder: 200 }),
    P('Glass', 'Clear Glass', { thickness: 6, rate: 68, cost: 52, stock: 150, reorder: 200 }),
    P('Glass', 'Clear Glass', { thickness: 8, rate: 95, cost: 74, stock: 420, reorder: 150 }),
    P('Glass', 'Toughened Glass', { thickness: 10, rate: 210, cost: 165, stock: 260, reorder: 100 }),
    P('Glass', 'Toughened Glass', { thickness: 12, rate: 260, cost: 205, stock: 0, reorder: 100 }),
    P('Glass', 'Frosted Glass', { thickness: 5, rate: 75, cost: 58, stock: 310, reorder: 100 }),
    P('Glass', 'Mirror', { thickness: 5, rate: 85, cost: 64, stock: 90, reorder: 100 }),
    P('Plywood', 'Commercial Plywood', { size: '8 x 4 ft · 18 mm', unit: 'sheet', rate: 2150, cost: 1780, stock: 64, reorder: 15 }),
    P('Plywood', 'Commercial Plywood', { size: '8 x 4 ft · 12 mm', unit: 'sheet', rate: 1580, cost: 1290, stock: 48, reorder: 15 }),
    P('Plywood', 'BWP Marine Plywood', { size: '8 x 4 ft · 18 mm', unit: 'sheet', rate: 3250, cost: 2700, stock: 22, reorder: 10 }),
    P('Plywood', 'Flush Door', { size: '7 x 3 ft · 32 mm', unit: 'nos', rate: 3400, cost: 2850, stock: 6, reorder: 8 }),
    P('Hardware', 'SS Butt Hinge', { size: '4 inch', brand: 'Hettich', unit: 'pcs', rate: 95, cost: 68, stock: 240, reorder: 50 }),
    P('Hardware', 'Cabinet Handle', { size: '160 mm', brand: 'Ozone', unit: 'pcs', rate: 180, cost: 125, stock: 85, reorder: 30 }),
    P('Hardware', 'Mortise Lock Set', { size: 'Standard', brand: 'Godrej', unit: 'set', rate: 1450, cost: 1150, stock: 12, reorder: 10 }),
    P('Hardware', 'Glass Door Patch Fitting', { size: '10-12 mm', brand: 'Dorma', unit: 'set', rate: 2850, cost: 2250, stock: 4, reorder: 5 }),
    P('Hardware', 'Wood Screws', { size: '1.5 inch (box of 100)', unit: 'box', rate: 120, cost: 85, stock: 60, reorder: 20 }),
    P('Hardware', 'Silicone Sealant', { size: '300 ml', brand: 'Asian Paints', unit: 'nos', rate: 260, cost: 190, stock: 34, reorder: 15 }),
  ];
  const moves = products.map(p => ({ id: uid(), productId: p.id, type: 'IN', qty: p.stock, note: 'Opening stock', by: 'Owner', at: now - 7 * D }));
  // demo bills over the last 6 days
  const bills = [];
  const rnd = (a, b) => a + Math.random() * (b - a);
  for (let d = 6; d >= 0; d--) {
    const n = d === 0 ? 3 : Math.round(rnd(2, 5));
    for (let k = 0; k < n; k++) {
      const at = now - d * D - rnd(1, 8) * H;
      if (at > now) continue;
      const lines = [];
      const g = products[Math.floor(rnd(0, 5))];
      const w = +rnd(2, 6).toFixed(1), h = +rnd(2, 5).toFixed(1), pcs = Math.ceil(rnd(1, 3)), area = +(w * h * pcs).toFixed(2);
      lines.push({ productId: g.id, name: g.name, spec: g.thickness + ' mm', dims: `${w} x ${h} ft x ${pcs} pcs`, qty: area, unit: 'sq ft', rate: g.rate, amount: +(area * g.rate).toFixed(2) });
      if (Math.random() > .4) { const hw = products[12 + Math.floor(rnd(0, 6))], q = Math.ceil(rnd(1, 6)); lines.push({ productId: hw.id, name: hw.name, spec: specOf(hw), qty: q, unit: hw.unit, rate: hw.rate, amount: q * hw.rate }); }
      if (Math.random() > .6) { const pw = products[8 + Math.floor(rnd(0, 3))], q = Math.ceil(rnd(1, 4)); lines.push({ productId: pw.id, name: pw.name, spec: specOf(pw), qty: q, unit: pw.unit, rate: pw.rate, amount: q * pw.rate }); }
      const sub = lines.reduce((s, l) => s + l.amount, 0);
      S.counter.bill++;
      bills.push({ id: uid(), no: 'INV-' + String(S.counter.bill).padStart(4, '0'), at, customer: ['Ravi Kumar', 'Anand Interiors', 'Walk-in', 'Selvam Constructions', 'Priya', 'Walk-in'][Math.floor(rnd(0, 6))], phone: '',
        lines, subtotal: +sub.toFixed(2), discount: 0, gstPct: 0, gst: 0, total: Math.round(sub), mode: ['Cash', 'UPI', 'Card', 'UPI', 'Cash'][Math.floor(rnd(0, 5))], by: k % 2 ? 'Main Staff' : 'Owner', byRole: k % 2 ? 'Admin' : 'Super Admin' });
    }
  }
  bills.sort((a, b) => a.at - b.at); bills.forEach((b, i) => b.no = 'INV-' + String(i + 1).padStart(4, '0')); S.counter.bill = bills.length;
  for (const s of STORES) await clear(s);
  for (const u of users) await put('users', u);
  for (const p of products) await put('products', p);
  for (const m of moves) await put('moves', m);
  for (const b of bills) await put('bills', b);
  await saveSettings(); await saveCounter();
  await put('audit', { id: uid(), at: now - 7 * D, user: 'System', username: '-', role: '-', action: 'Setup', entity: 'System', detail: 'Demo data created (products, opening stock, sample bills)' });
  await loadAll();
}

/* ---------------- auth ---------------- */
async function login(u, p) {
  const user = S.users.find(x => x.username.toLowerCase() === u.trim().toLowerCase() && x.active !== false);
  if (!user || user.pass !== await sha(p)) return false;
  me = user; sessionStorage.setItem('gp-user', user.id);
  user.lastLogin = Date.now(); await put('users', user);
  await audit('Login', 'User', `${user.name} signed in`);
  return true;
}
function showApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  $('#meName').textContent = me.name; $('#meRole').textContent = me.role;
  $('#bizName').textContent = S.settings.bizName || 'Glass & Plywood';
  buildNav(); route();
}
function showLogin() { $('#app').hidden = true; $('#login').hidden = false; $('#loginBiz').textContent = S.settings.bizName || 'Glass & Plywood Traders'; }

/* ---------------- router ---------------- */
const PAGES = [
  { id: 'dashboard', t: 'Dashboard', ico: '▦', fn: viewDashboard },
  { id: 'pos', t: 'POS / Billing', ico: '₹', fn: viewPOS },
  { id: 'products', t: 'Products', ico: '☰', fn: viewProducts },
  { id: 'inventory', t: 'Inventory', ico: '⇅', fn: viewInventory },
  { id: 'bills', t: 'Bills & Accounts', ico: '▤', fn: viewBills },
  { id: 'audit', t: 'Audit Log', ico: '◷', fn: viewAudit, sa: true },
  { id: 'users', t: 'Users & Roles', ico: '☺', fn: viewUsers, sa: true },
  { id: 'settings', t: 'Settings', ico: '⚙', fn: viewSettings, sa: true },
];
function buildNav() {
  $('#nav').innerHTML = PAGES.filter(p => !p.sa || isSA()).map(p => `<a href="#/${p.id}" data-p="${p.id}"><span class="ico">${p.ico}</span>${p.t}</a>`).join('');
}
function route() {
  if (!me) return showLogin();
  let id = (location.hash.replace('#/', '') || 'dashboard');
  let pg = PAGES.find(p => p.id === id) || PAGES[0];
  if (pg.sa && !isSA()) { pg = PAGES[0]; toast('Only the Super Admin can open that page'); }
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.p === pg.id));
  $('#pageTitle').textContent = pg.t; document.title = pg.t + ' · ' + (S.settings.bizName || 'POS');
  closeSide(); pg.fn($('#view')); window.scrollTo(0, 0);
}
function closeSide() { $('#side').classList.remove('open'); $('#scrim').classList.remove('open'); }

/* ---------------- modal ---------------- */
function modal(html, wide) { $('#modalBody').innerHTML = html; $('.modal-card').classList.toggle('wide', !!wide); $('#modal').hidden = false; const f = $('#modalBody input:not([type=hidden]),#modalBody select'); if (f) setTimeout(() => f.focus(), 30); }
function closeModal() { $('#modal').hidden = true; $('#modalBody').innerHTML = ''; }

/* ================= DASHBOARD ================= */
function viewDashboard(v) {
  const today = dayKey(Date.now());
  const tb = S.bills.filter(b => dayKey(b.at) === today);
  const tSales = tb.reduce((s, b) => s + b.total, 0);
  const act = S.products.filter(p => p.active !== false);
  const value = act.reduce((s, p) => s + valueOf(p), 0);
  const low = act.filter(p => p.stock <= (p.reorder || 0)).sort((a, b) => a.stock / (a.reorder || 1) - b.stock / (b.reorder || 1));
  const out = low.filter(p => p.stock <= 0).length;
  const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - (6 - i)); const k = dayKey(d); return { k, lbl: d.toLocaleDateString('en-IN', { weekday: 'short' }), v: S.bills.filter(b => dayKey(b.at) === k).reduce((s, b) => s + b.total, 0) }; });
  const max = Math.max(1, ...days.map(d => d.v));
  const byCat = CATS.map(c => ({ c, v: act.filter(p => p.category === c).reduce((s, p) => s + valueOf(p), 0) })).filter(x => x.v > 0);
  const cmax = Math.max(1, ...byCat.map(x => x.v));
  const modes = ['Cash', 'Card', 'UPI'].map(m => ({ m, v: tb.filter(b => b.mode === m).reduce((s, b) => s + b.total, 0) }));
  const mmax = Math.max(1, ...modes.map(x => x.v));
  const glassArea = act.filter(isArea).reduce((s, p) => s + Math.max(0, p.stock), 0);
  const units = act.filter(p => !isArea(p)).reduce((s, p) => s + Math.max(0, p.stock), 0);
  v.innerHTML = `
  <div class="kpis">
    <div class="card kpi"><div class="lbl">Today's sales</div><div class="val">${inr0(tSales)}</div><div class="sub">${tb.length} bill${tb.length === 1 ? '' : 's'} today</div></div>
    <div class="card kpi"><div class="lbl">Total stock value</div><div class="val">${inr0(value)}</div><div class="sub">at cost price</div></div>
    <div class="card kpi"><div class="lbl">Total stock</div><div class="val">${fmtN(glassArea, 0)} <small class="muted">${areaU()}</small></div><div class="sub">glass · plus ${fmtN(units, 0)} units of other items</div></div>
    <div class="card kpi"><div class="lbl">Low stock alerts</div><div class="val">${low.length}</div><div class="sub">${out} out of stock · ${low.length - out} to reorder</div></div>
  </div>
  <div class="grid2">
    <div class="card"><div class="card-h"><h3>Sales — last 7 days</h3><span class="muted small">${inr0(days.reduce((s, d) => s + d.v, 0))} total</span></div>
      <div class="card-b"><div class="bars">${days.map((d, i) => `<div class="bar ${i === 6 ? 'today' : ''}" title="${d.k}: ${inr0(d.v)}"><b>${d.v ? inr0(d.v / 1000 >= 1 ? Math.round(d.v / 100) / 10 : d.v).replace('₹', '₹') + (d.v >= 1000 ? 'k' : '') : '—'}</b><i style="height:${Math.max(2, d.v / max * 120)}px"></i><span>${i === 6 ? 'Today' : d.lbl}</span></div>`).join('')}</div></div></div>
    <div class="card"><div class="card-h"><h3>Stock value by category</h3></div><div class="card-b hbars">
      ${byCat.map(x => `<div class="hbar"><span>${x.c}</span><div class="track"><div class="fill" style="width:${x.v / cmax * 100}%"></div></div><b class="num">${inr0(x.v)}</b></div>`).join('') || '<div class="empty">No stock yet</div>'}
      <div style="border-top:1px solid var(--line);padding-top:10px;margin-top:4px"><div class="muted small" style="margin-bottom:8px">Today by payment mode</div>
      ${modes.map(x => `<div class="hbar"><span>${x.m}</span><div class="track"><div class="fill" style="width:${x.v / mmax * 100}%;opacity:.75"></div></div><b class="num">${inr0(x.v)}</b></div>`).join('')}</div>
    </div></div>
  </div>
  <div class="grid2e">
    <div class="card"><div class="card-h"><h3>Low stock & reorder</h3><a class="btn sm" href="#/inventory">Open inventory</a></div>
      <div class="table-wrap">${low.length ? `<table><tr><th>Product</th><th class="num">Stock</th><th class="num hide-sm">Reorder at</th><th>Status</th></tr>
      ${low.slice(0, 8).map(p => `<tr><td>${esc(p.name)}<span class="sub">${esc(specOf(p))}</span></td><td class="num">${fmtN(p.stock)} ${unitOf(p)}</td><td class="num hide-sm">${fmtN(p.reorder)}</td><td>${status(p)}</td></tr>`).join('')}</table>` : '<div class="empty">All products are above their reorder level.</div>'}</div></div>
    <div class="card"><div class="card-h"><h3>Recent bills</h3><a class="btn sm" href="#/bills">All bills</a></div>
      <div class="table-wrap">${S.bills.length ? `<table><tr><th>Bill</th><th>Customer</th><th>Mode</th><th class="num">Total</th></tr>
      ${[...S.bills].sort((a, b) => b.at - a.at).slice(0, 6).map(b => `<tr><td>${b.no}<span class="sub">${fmtDT(b.at)}</span></td><td>${esc(b.customer || 'Walk-in')}</td><td><span class="pill">${b.mode}</span></td><td class="num">${inr(b.total)}</td></tr>`).join('')}</table>` : '<div class="empty">No bills yet</div>'}</div></div>
  </div>`;
}

/* ================= PRODUCTS (master data) ================= */
let pFilter = { q: '', cat: 'All', showInactive: false };
function viewProducts(v) {
  v.innerHTML = `<div class="card"><div class="card-h"><div class="toolbar" style="flex:1">
      <input type="search" id="pq" placeholder="Search name, size, brand" value="${esc(pFilter.q)}">
      <select id="pc">${['All', ...CATS].map(c => `<option ${c === pFilter.cat ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <label style="display:flex;gap:6px;align-items:center;font-weight:500"><input type="checkbox" id="pin" style="width:auto" ${pFilter.showInactive ? 'checked' : ''}> Show inactive</label>
      <span class="spacer"></span><button class="btn primary" id="addP">+ Add product</button></div></div>
    <div class="note" style="margin:12px 16px 0">Glass is added once per thickness with a rate per ${areaU()}; the bill amount is rate × area. Plywood and hardware can be added size-wise — each size becomes its own product with its own rate and stock.</div>
    <div class="table-wrap" id="ptable" style="margin-top:8px"></div></div>`;
  const draw = () => {
    const q = pFilter.q.toLowerCase();
    const list = S.products.filter(p => (pFilter.showInactive || p.active !== false) && (pFilter.cat === 'All' || p.category === pFilter.cat) && (!q || (p.name + ' ' + specOf(p)).toLowerCase().includes(q)))
      .sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.name.localeCompare(b.name) || (+a.thickness || 0) - (+b.thickness || 0));
    $('#ptable').innerHTML = list.length ? `<table><tr><th>Product</th><th>Category</th><th class="num">Rate</th><th class="num hide-sm">Cost</th><th class="num">Stock</th><th class="hide-sm">Last changed</th><th></th></tr>
      ${list.map(p => `<tr${p.active === false ? ' style="opacity:.55"' : ''}><td><b>${esc(p.name)}</b><span class="sub">${esc(specOf(p)) || '—'}</span></td><td><span class="pill">${p.category}</span></td>
      <td class="num">${inr(p.rate)}<span class="sub">per ${unitOf(p)}</span></td><td class="num hide-sm">${inr(p.cost)}</td><td class="num">${fmtN(p.stock)} ${unitOf(p)}<span class="sub">${status(p)}</span></td>
      <td class="hide-sm">${esc(p.updatedBy)}<span class="sub">${fmtDT(p.updatedAt)}</span></td>
      <td><div class="row-actions"><button class="btn sm" data-edit="${p.id}">Edit</button><button class="btn sm" data-in="${p.id}">Stock in</button></div></td></tr>`).join('')}</table>`
      : '<div class="empty">No products match. Use “+ Add product”.</div>';
  };
  draw();
  $('#pq').oninput = e => { pFilter.q = e.target.value; draw(); };
  $('#pc').onchange = e => { pFilter.cat = e.target.value; draw(); };
  $('#pin').onchange = e => { pFilter.showInactive = e.target.checked; draw(); };
  $('#addP').onclick = () => productForm();
  $('#ptable').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.edit) productForm(S.products.find(p => p.id === b.dataset.edit)); if (b.dataset.in) stockForm(b.dataset.in, 'IN'); };
}
function productForm(p) {
  const edit = !!p; p = p || { category: 'Glass', unit: 'pcs', reorder: S.settings.lowDefault || 10 };
  modal(`<form id="pf"><div class="m-h"><h3>${edit ? 'Edit product' : 'Add product'}</h3><button type="button" class="btn ghost sm" data-close>✕</button></div>
  <div class="m-b">
    <div class="form-grid">
      <label>Category<select name="category">${CATS.map(c => `<option ${c === p.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
      <label>Product name<input name="name" required value="${esc(p.name || '')}" placeholder="e.g. Clear Glass, Commercial Plywood"></label>
    </div>
    <div id="glassF" class="form-grid">
      <label>Thickness (mm)<input name="thickness" type="number" step="0.5" min="0" value="${esc(p.thickness || '')}" placeholder="e.g. 5"></label>
      <label>Size note <span class="muted">(optional)</span><input name="gsize" value="${esc(p.category === 'Glass' ? p.size || '' : '')}" placeholder="e.g. sheets up to 10 ft"></label>
      <label>Selling rate per ${areaU()}<input name="grate" type="number" step="0.01" min="0" value="${p.category === 'Glass' ? p.rate ?? '' : ''}"></label>
      <label>Cost per ${areaU()}<input name="gcost" type="number" step="0.01" min="0" value="${p.category === 'Glass' ? p.cost ?? '' : ''}"></label>
      ${edit ? '' : `<label>Opening stock (${areaU()})<input name="gstock" type="number" step="0.01" min="0" value="0"></label>`}
      <label>Reorder level (${areaU()})<input name="greorder" type="number" step="0.01" min="0" value="${p.reorder ?? ''}"></label>
    </div>
    <div id="otherF" class="form-grid">
      <label>Brand <span class="muted">(optional)</span><input name="brand" value="${esc(p.brand || '')}"></label>
      <label>Unit<select name="unit">${UNITS.map(u => `<option ${u === p.unit ? 'selected' : ''}>${u}</option>`).join('')}</select></label>
      <label>Reorder level<input name="reorder" type="number" step="1" min="0" value="${p.reorder ?? ''}"></label>
      ${edit ? `<label>Size<input name="size" value="${esc(p.size || '')}"></label><label>Selling rate<input name="rate" type="number" step="0.01" min="0" value="${p.rate ?? ''}"></label><label>Cost<input name="cost" type="number" step="0.01" min="0" value="${p.cost ?? ''}"></label>` : ''}
      ${edit ? '' : `<div class="full"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b style="font-size:12.5px;color:var(--ink2)">Sizes — one row per size</b><button type="button" class="btn sm" id="addSize">+ Add size</button></div>
        <div class="table-wrap"><table id="sizes"><tr><th>Size</th><th>Selling rate</th><th>Cost</th><th>Opening stock</th><th></th></tr></table></div></div>`}
    </div>
    ${edit ? `<label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="active" style="width:auto" ${p.active !== false ? 'checked' : ''}> Active (shown in POS)</label>
      <p class="muted small" style="margin:0">Created by ${esc(p.createdBy)} on ${fmtDT(p.createdAt)} · last changed by ${esc(p.updatedBy)} on ${fmtDT(p.updatedAt)}. Stock is changed from Inventory.</p>` : ''}
    <p class="err" id="pfErr"></p>
  </div>
  <div class="m-f"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${edit ? 'Save changes' : 'Add product'}</button></div></form>`);
  const f = $('#pf');
  const sizeRow = (s = {}) => { const tr = document.createElement('tr'); tr.innerHTML = `<td><input data-k="size" value="${esc(s.size || '')}" placeholder="e.g. 8 x 4 ft · 18 mm"></td><td><input data-k="rate" type="number" step="0.01" min="0" value="${s.rate ?? ''}"></td><td><input data-k="cost" type="number" step="0.01" min="0" value="${s.cost ?? ''}"></td><td><input data-k="stock" type="number" step="1" min="0" value="${s.stock ?? 0}"></td><td><button type="button" class="btn sm ghost" data-rm>✕</button></td>`; $('#sizes').appendChild(tr); };
  if (!edit) { sizeRow(); $('#addSize').onclick = () => sizeRow(); $('#sizes').onclick = e => { if (e.target.dataset.rm !== undefined && $$('#sizes tr').length > 2) e.target.closest('tr').remove(); }; }
  const sync = () => { const g = f.category.value === 'Glass'; $('#glassF').hidden = !g; $('#otherF').hidden = g; };
  f.category.onchange = sync; sync();
  f.onsubmit = async e => {
    e.preventDefault(); const err = m => $('#pfErr').textContent = m;
    const cat = f.category.value, name = f.name.value.trim(); if (!name) return err('Enter a product name.');
    const now = Date.now();
    if (cat === 'Glass') {
      const rate = +f.grate.value, th = f.thickness.value;
      if (!th) return err('Enter the glass thickness in mm.'); if (!(rate > 0)) return err('Enter the selling rate per ' + areaU() + '.');
      const dup = S.products.find(x => x.category === 'Glass' && x.name.toLowerCase() === name.toLowerCase() && +x.thickness === +th && x.id !== p.id);
      if (dup) return err(`${name} ${th} mm already exists.`);
      const np = Object.assign({}, p, { category: 'Glass', name, thickness: +th, size: f.gsize.value.trim(), brand: '', unit: '', rate, cost: +f.gcost.value || 0, reorder: +f.greorder.value || 0, updatedAt: now, updatedBy: me.name });
      if (!edit) Object.assign(np, { id: uid(), stock: 0, active: true, createdAt: now, createdBy: me.name });
      else np.active = f.active.checked;
      await saveProduct(np);
      const os = edit ? 0 : +f.gstock.value || 0;
      if (os > 0) { np.stock = os; await saveProduct(np); await addMove({ productId: np.id, type: 'IN', qty: os, note: 'Opening stock' }); }
      await audit(edit ? 'Updated product' : 'Created product', 'Product', `${name} ${th} mm · rate ${inr(rate)}/${areaU()}${os ? ` · opening stock ${os} ${areaU()}` : ''}`);
    } else if (edit) {
      const rate = +f.rate.value; if (!(rate > 0)) return err('Enter the selling rate.');
      const np = Object.assign({}, p, { category: cat, name, brand: f.brand.value.trim(), unit: f.unit.value, size: f.size.value.trim(), rate, cost: +f.cost.value || 0, reorder: +f.reorder.value || 0, active: f.active.checked, updatedAt: now, updatedBy: me.name, thickness: '' });
      await saveProduct(np); await audit('Updated product', 'Product', `${name}${np.size ? ' · ' + np.size : ''} · rate ${inr(rate)}`);
    } else {
      const rows = $$('#sizes tr').slice(1).map(tr => Object.fromEntries($$('input', tr).map(i => [i.dataset.k, i.value.trim()]))).filter(r => r.size || r.rate);
      if (!rows.length) return err('Add at least one size with a rate.');
      if (rows.some(r => !(+r.rate > 0))) return err('Every size needs a selling rate.');
      for (const r of rows) {
        const np = { id: uid(), category: cat, name, thickness: '', size: r.size, brand: f.brand.value.trim(), unit: f.unit.value, rate: +r.rate, cost: +r.cost || 0, stock: +r.stock || 0, reorder: +f.reorder.value || 0, active: true, createdAt: now, createdBy: me.name, updatedAt: now, updatedBy: me.name };
        await saveProduct(np); if (np.stock > 0) await addMove({ productId: np.id, type: 'IN', qty: np.stock, note: 'Opening stock' });
      }
      await audit('Created product', 'Product', `${name} · ${rows.length} size${rows.length > 1 ? 's' : ''}: ${rows.map(r => r.size || '—').join(', ')}`);
    }
    closeModal(); toast(edit ? 'Product updated' : 'Product added'); route();
  };
}

/* ================= INVENTORY ================= */
let iFilter = { q: '', cat: 'All', st: 'All' };
function viewInventory(v) {
  v.innerHTML = `<div class="card"><div class="card-h"><div class="toolbar" style="flex:1">
      <input type="search" id="iq" placeholder="Search products" value="${esc(iFilter.q)}">
      <select id="ic">${['All', ...CATS].map(c => `<option ${c === iFilter.cat ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <select id="is">${['All', 'In stock', 'Reorder', 'Out of stock'].map(c => `<option ${c === iFilter.st ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <span class="spacer"></span><button class="btn primary" id="inBtn">+ Stock in</button></div></div>
    <div class="table-wrap" id="itable"></div></div>
  <div class="card"><div class="card-h"><h3>Stock movements</h3><span class="muted small">Latest 60 · stock in, sales and adjustments</span></div><div class="table-wrap" id="mtable"></div></div>`;
  const draw = () => {
    const q = iFilter.q.toLowerCase();
    const st = p => p.stock <= 0 ? 'Out of stock' : p.stock <= (p.reorder || 0) ? 'Reorder' : 'In stock';
    const list = S.products.filter(p => p.active !== false && (iFilter.cat === 'All' || p.category === iFilter.cat) && (iFilter.st === 'All' || st(p) === iFilter.st) && (!q || (p.name + ' ' + specOf(p)).toLowerCase().includes(q)))
      .sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.name.localeCompare(b.name) || (+a.thickness || 0) - (+b.thickness || 0));
    const tv = list.reduce((s, p) => s + valueOf(p), 0);
    $('#itable').innerHTML = list.length ? `<table><tr><th>Product</th><th class="num">In stock</th><th class="num hide-sm">Reorder at</th><th class="num">Value</th><th>Status</th><th></th></tr>
      ${list.map(p => `<tr><td><b>${esc(p.name)}</b><span class="sub">${p.category}${specOf(p) ? ' · ' + esc(specOf(p)) : ''}</span></td><td class="num"><b>${fmtN(p.stock)}</b> ${unitOf(p)}</td><td class="num hide-sm">${fmtN(p.reorder)}</td><td class="num">${inr0(valueOf(p))}</td><td>${status(p)}</td>
      <td><div class="row-actions"><button class="btn sm" data-in="${p.id}">Stock in</button><button class="btn sm" data-adj="${p.id}">Adjust</button></div></td></tr>`).join('')}
      <tr><td><b>Total</b></td><td></td><td class="hide-sm"></td><td class="num"><b>${inr0(tv)}</b></td><td colspan="2"></td></tr></table>` : '<div class="empty">No products match.</div>';
    const pm = Object.fromEntries(S.products.map(p => [p.id, p]));
    const mv = [...S.moves].sort((a, b) => b.at - a.at).slice(0, 60);
    $('#mtable').innerHTML = mv.length ? `<table><tr><th>When</th><th>Product</th><th>Type</th><th class="num">Qty</th><th class="hide-sm">Note</th><th>By</th></tr>
      ${mv.map(m => { const p = pm[m.productId] || { name: '(deleted)', category: '' }; const sign = m.type === 'SALE' ? '−' : m.qty < 0 ? '−' : '+';
        return `<tr><td>${fmtDT(m.at)}</td><td>${esc(p.name)}<span class="sub">${esc(specOf(p))}</span></td><td><span class="pill ${m.type === 'IN' ? 'ok' : m.type === 'SALE' ? 'acc' : 'warn'}">${m.type === 'IN' ? 'Stock in' : m.type === 'SALE' ? 'Sale' : 'Adjust'}</span></td>
        <td class="num">${sign}${fmtN(Math.abs(m.qty))} ${p.id ? unitOf(p) : ''}</td><td class="hide-sm">${esc(m.note || '')}</td><td>${esc(m.by)}</td></tr>`; }).join('')}</table>` : '<div class="empty">No movements yet.</div>';
  };
  draw();
  $('#iq').oninput = e => { iFilter.q = e.target.value; draw(); };
  $('#ic').onchange = e => { iFilter.cat = e.target.value; draw(); };
  $('#is').onchange = e => { iFilter.st = e.target.value; draw(); };
  $('#inBtn').onclick = () => stockForm(null, 'IN');
  $('#itable').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.in) stockForm(b.dataset.in, 'IN'); if (b.dataset.adj) stockForm(b.dataset.adj, 'ADJ'); };
}
function stockForm(pid, kind) {
  const list = S.products.filter(p => p.active !== false).sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.name.localeCompare(b.name));
  const opt = p => `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}${specOf(p) ? ' — ' + esc(specOf(p)) : ''} (${fmtN(p.stock)} ${unitOf(p)})</option>`;
  modal(`<form id="sf"><div class="m-h"><h3>${kind === 'IN' ? 'Stock in — new stock arrived' : 'Adjust stock'}</h3><button type="button" class="btn ghost sm" data-close>✕</button></div>
  <div class="m-b">
    <label>Product<select name="pid">${list.map(opt).join('')}</select></label>
    <div id="sheetCalc" class="note"><b>Glass sheets helper</b> — enter sheets and size to calculate the area
      <div class="form-grid" style="margin-top:8px;grid-template-columns:repeat(3,1fr)"><label>Sheets<input name="sh" type="number" min="0" step="1"></label><label>Width (ft)<input name="sw" type="number" min="0" step="0.01"></label><label>Height (ft)<input name="shh" type="number" min="0" step="0.01"></label></div></div>
    <div class="form-grid">
      ${kind === 'IN' ? `<label>Quantity received <span id="uLbl" class="muted"></span><input name="qty" type="number" step="0.01" min="0" required></label><label>Cost per unit <span class="muted">(optional, updates cost)</span><input name="cost" type="number" step="0.01" min="0"></label>`
        : `<label>Actual stock now <span id="uLbl" class="muted"></span><input name="qty" type="number" step="0.01" min="0" required></label><label>Reason<select name="reason"><option>Breakage / damage</option><option>Physical count correction</option><option>Returned by customer</option><option>Other</option></select></label>`}
      <label class="full">Note <span class="muted">(supplier, invoice no., remarks)</span><input name="note"></label>
    </div>
    <p class="muted small" id="curStock" style="margin:0"></p><p class="err" id="sfErr"></p>
  </div><div class="m-f"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${kind === 'IN' ? 'Add to stock' : 'Save adjustment'}</button></div></form>`);
  const f = $('#sf');
  const cur = () => S.products.find(p => p.id === f.pid.value);
  const sync = () => { const p = cur(); $('#uLbl').textContent = '(' + unitOf(p) + ')'; $('#sheetCalc').hidden = !isArea(p) || kind !== 'IN'; $('#curStock').textContent = `Current stock: ${fmtN(p.stock)} ${unitOf(p)} · reorder level ${fmtN(p.reorder)}`; };
  const calc = () => { const a = (+f.sh.value || 0) * (+f.sw.value || 0) * (+f.shh.value || 0); if (a > 0) f.qty.value = +(areaU() === 'sq m' ? a / SQM : a).toFixed(2); };
  f.pid.onchange = sync; sync(); [f.sh, f.sw, f.shh].forEach(i => i.oninput = calc);
  f.onsubmit = async e => {
    e.preventDefault(); const p = cur(), q = +f.qty.value;
    if (!(q >= 0) || (kind === 'IN' && !(q > 0))) return $('#sfErr').textContent = 'Enter a valid quantity.';
    const np = Object.assign({}, p, { updatedAt: Date.now(), updatedBy: me.name });
    if (kind === 'IN') {
      np.stock = +(p.stock + q).toFixed(3); if (+f.cost.value > 0) np.cost = +f.cost.value;
      await saveProduct(np); await addMove({ productId: p.id, type: 'IN', qty: q, note: f.note.value.trim() || 'Stock received' });
      await audit('Stock in', 'Inventory', `${p.name} ${specOf(p)} +${fmtN(q)} ${unitOf(p)} (now ${fmtN(np.stock)})${f.note.value ? ' · ' + f.note.value : ''}`);
    } else {
      const diff = +(q - p.stock).toFixed(3); np.stock = q;
      await saveProduct(np); await addMove({ productId: p.id, type: 'ADJ', qty: diff, note: f.reason.value + (f.note.value ? ' · ' + f.note.value : '') });
      await audit('Stock adjusted', 'Inventory', `${p.name} ${specOf(p)} ${fmtN(p.stock)} → ${fmtN(q)} ${unitOf(p)} · ${f.reason.value}`);
    }
    closeModal(); toast(kind === 'IN' ? 'Stock added' : 'Stock adjusted'); route();
  };
}

/* ================= POS ================= */
const cart = { lines: [], customer: '', phone: '', discount: 0, mode: 'Cash', recv: '', ref: '' };
let posCat = 'All', posQ = '';
function cartTotals() {
  const sub = cart.lines.reduce((s, l) => s + l.amount, 0);
  const disc = Math.min(sub, Math.max(0, +cart.discount || 0));
  const gstPct = +S.settings.gst || 0;
  const gst = (sub - disc) * gstPct / 100;
  const raw = sub - disc + gst, total = Math.round(raw);
  return { sub, disc, gstPct, gst, round: total - raw, total };
}
function viewPOS(v) {
  v.innerHTML = `<div class="pos">
    <div class="card"><div class="card-h" style="flex-wrap:wrap"><input type="search" id="sq" placeholder="Search product, thickness, size" value="${esc(posQ)}" style="max-width:320px">
      <div class="cats" id="cats">${['All', ...CATS].map(c => `<button class="chip ${c === posCat ? 'on' : ''}" data-c="${c}">${c}</button>`).join('')}</div></div>
      <div class="card-b"><div class="pgrid" id="pgrid"></div></div></div>
    <div class="card cart" id="cartBox"></div></div>
    <div class="mobile-bar"><b id="mbTotal"></b><button class="btn primary" id="mbGo">View bill</button></div>`;
  const drawGrid = () => {
    const q = posQ.toLowerCase();
    const list = S.products.filter(p => p.active !== false && (posCat === 'All' || p.category === posCat) && (!q || (p.name + ' ' + specOf(p)).toLowerCase().includes(q)))
      .sort((a, b) => CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.name.localeCompare(b.name) || (+a.thickness || 0) - (+b.thickness || 0));
    $('#pgrid').innerHTML = list.map(p => `<button class="pcard" data-p="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}><span class="nm">${esc(p.name)}</span><span class="sp">${esc(specOf(p)) || p.category}</span>
      <span class="rt">${inr(p.rate)} <small class="muted">/ ${unitOf(p)}</small></span><span class="st ${p.stock <= 0 ? '' : ''}">${p.stock <= 0 ? '<span class="pill bad">Out of stock</span>' : `<span class="muted">${fmtN(p.stock)} ${unitOf(p)} left</span>`}</span></button>`).join('') || '<div class="empty">No products found</div>';
  };
  drawGrid(); drawCart();
  $('#sq').oninput = e => { posQ = e.target.value; drawGrid(); };
  $('#cats').onclick = e => { const b = e.target.closest('button'); if (!b) return; posCat = b.dataset.c; $$('#cats .chip').forEach(c => c.classList.toggle('on', c === b)); drawGrid(); };
  $('#pgrid').onclick = e => { const b = e.target.closest('.pcard'); if (b) addItem(S.products.find(p => p.id === b.dataset.p)); };
  $('#mbGo').onclick = () => $('#cartBox').scrollIntoView({ behavior: 'smooth' });
}
function inCart(pid) { return cart.lines.filter(l => l.productId === pid).reduce((s, l) => s + l.qty, 0); }
function addItem(p) {
  const avail = p.stock - inCart(p.id);
  if (isArea(p)) {
    modal(`<form id="af"><div class="m-h"><div><h3>${esc(p.name)} · ${p.thickness} mm</h3><span class="muted small">${inr(p.rate)} per ${areaU()} · ${fmtN(avail)} ${areaU()} available</span></div><button type="button" class="btn ghost sm" data-close>✕</button></div>
    <div class="m-b">
      <div class="seg" id="am"><button type="button" class="on" data-m="dim">Enter size</button><button type="button" data-m="area">Enter area</button></div>
      <div id="dimF" class="form-grid" style="grid-template-columns:repeat(4,1fr)">
        <label>Width<input name="w" type="number" step="0.01" min="0"></label><label>Height<input name="h" type="number" step="0.01" min="0"></label>
        <label>Unit<select name="du"><option value="ft">feet</option><option value="in">inches</option><option value="mm">mm</option></select></label><label>Pieces<input name="pcs" type="number" step="1" min="1" value="1"></label></div>
      <div id="areaF" hidden><label>Area (${areaU()})<input name="area" type="number" step="0.01" min="0"></label></div>
      <div class="note" id="calc">Enter the glass size to calculate area and amount.</div><p class="err" id="afErr"></p>
    </div><div class="m-f"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Add to bill</button></div></form>`);
    const f = $('#af'); let mode = 'dim';
    const area = () => {
      if (mode === 'area') return +f.area.value || 0;
      const k = { ft: 1, in: 1 / 12, mm: 1 / 304.8 }[f.du.value];
      const sqft = (+f.w.value || 0) * k * (+f.h.value || 0) * k * (+f.pcs.value || 0);
      return areaU() === 'sq m' ? sqft / SQM : sqft;
    };
    const upd = () => { const a = +area().toFixed(2); $('#calc').innerHTML = a > 0 ? `Area <b>${fmtN(a)} ${areaU()}</b> × ${inr(p.rate)} = <b>${inr(a * p.rate)}</b>${a > avail ? ' <span class="pill bad">More than stock</span>' : ''}` : 'Enter the glass size to calculate area and amount.'; };
    $('#am').onclick = e => { const b = e.target.closest('button'); if (!b) return; mode = b.dataset.m; $$('#am button').forEach(x => x.classList.toggle('on', x === b)); $('#dimF').hidden = mode !== 'dim'; $('#areaF').hidden = mode !== 'area'; upd(); };
    f.oninput = upd;
    f.onsubmit = e => {
      e.preventDefault(); const a = +area().toFixed(2);
      if (!(a > 0)) return $('#afErr').textContent = 'Enter the size or area.';
      if (a > avail + 1e-6) return $('#afErr').textContent = `Only ${fmtN(avail)} ${areaU()} in stock.`;
      const dims = mode === 'dim' ? `${f.w.value} × ${f.h.value} ${f.du.value} × ${f.pcs.value} pc${+f.pcs.value > 1 ? 's' : ''}` : '';
      cart.lines.push({ key: uid(), productId: p.id, name: p.name, spec: p.thickness + ' mm', dims, qty: a, unit: areaU(), rate: p.rate, amount: +(a * p.rate).toFixed(2), area: true });
      closeModal(); drawCart(); toast('Added to bill');
    };
  } else {
    modal(`<form id="af"><div class="m-h"><div><h3>${esc(p.name)}</h3><span class="muted small">${esc(specOf(p))} · ${inr(p.rate)} per ${unitOf(p)} · ${fmtN(avail)} available</span></div><button type="button" class="btn ghost sm" data-close>✕</button></div>
    <div class="m-b"><label>Quantity (${unitOf(p)})<input name="q" type="number" step="1" min="1" value="1"></label><div class="note" id="calc"></div><p class="err" id="afErr"></p></div>
    <div class="m-f"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Add to bill</button></div></form>`);
    const f = $('#af'); const upd = () => $('#calc').innerHTML = `${fmtN(+f.q.value || 0)} × ${inr(p.rate)} = <b>${inr((+f.q.value || 0) * p.rate)}</b>`; f.oninput = upd; upd(); f.q.select();
    f.onsubmit = e => {
      e.preventDefault(); const q = +f.q.value;
      if (!(q > 0)) return $('#afErr').textContent = 'Enter a quantity.';
      if (q > avail) return $('#afErr').textContent = `Only ${fmtN(avail)} ${unitOf(p)} in stock.`;
      const ex = cart.lines.find(l => l.productId === p.id && !l.area);
      if (ex) { ex.qty += q; ex.amount = +(ex.qty * ex.rate).toFixed(2); }
      else cart.lines.push({ key: uid(), productId: p.id, name: p.name, spec: specOf(p), qty: q, unit: unitOf(p), rate: p.rate, amount: +(q * p.rate).toFixed(2) });
      closeModal(); drawCart(); toast('Added to bill');
    };
  }
}
function drawCart() {
  const box = $('#cartBox'); if (!box) return;
  const t = cartTotals();
  box.innerHTML = `<div class="card-h"><h3>Current bill</h3>${cart.lines.length ? '<button class="btn sm ghost" id="clr">Clear</button>' : ''}</div>
  <div class="cart-lines">${cart.lines.length ? cart.lines.map(l => `<div class="cline"><div><b>${esc(l.name)}</b><div class="d">${esc(l.spec)}${l.dims ? ' · ' + esc(l.dims) : ''}</div></div><b class="num">${inr(l.amount)}</b>
    <div class="q">${l.area ? `<span class="muted small">${fmtN(l.qty)} ${l.unit} × ${inr(l.rate)}</span>` : `<input type="number" min="1" step="1" value="${l.qty}" data-q="${l.key}"><span class="muted small">${l.unit} × ${inr(l.rate)}</span>`}</div>
    <button class="btn sm ghost danger" data-rm="${l.key}">Remove</button></div>`).join('') : '<div class="empty">Tap a product to add it to the bill.</div>'}</div>
  <div class="pay">
    <div class="form-grid"><label>Customer name<input id="cName" value="${esc(cart.customer)}" placeholder="Walk-in"></label><label>Phone<input id="cPhone" value="${esc(cart.phone)}" inputmode="tel"></label></div>
    <label>Discount (₹)<input id="cDisc" type="number" min="0" step="1" value="${cart.discount || ''}" placeholder="0"></label>
  </div>
  <div class="tot"><div><span>Subtotal</span><span class="num">${inr(t.sub)}</span></div>
    ${t.disc ? `<div><span>Discount</span><span class="num">− ${inr(t.disc)}</span></div>` : ''}
    ${t.gstPct ? `<div><span>GST ${t.gstPct}%</span><span class="num">${inr(t.gst)}</span></div>` : ''}
    ${Math.abs(t.round) >= 0.005 ? `<div class="muted small"><span>Round off</span><span class="num">${t.round > 0 ? '+' : '−'} ${inr(Math.abs(t.round))}</span></div>` : ''}
    <div class="grand"><span>Total</span><span class="num">${inr(t.total)}</span></div></div>
  <div class="pay"><div class="seg" id="modeSeg" style="width:100%">${['Cash', 'Card', 'UPI'].map(m => `<button type="button" style="flex:1" class="${cart.mode === m ? 'on' : ''}" data-m="${m}">${m}</button>`).join('')}</div>
    <div id="modeBox"></div>
    <button class="btn primary block" id="closeBill" ${cart.lines.length ? '' : 'disabled'}>Close bill · ${inr(t.total)}</button></div>`;
  const mb = $('#mbTotal'); if (mb) mb.textContent = `${cart.lines.length} item${cart.lines.length === 1 ? '' : 's'} · ${inr(t.total)}`;
  drawMode(t.total);
  $('#modeSeg').onclick = e => { const b = e.target.closest('button'); if (!b) return; cart.mode = b.dataset.m; $$('#modeSeg button').forEach(x => x.classList.toggle('on', x === b)); drawMode(cartTotals().total); };
  box.oninput = e => {
    if (e.target.id === 'cName') cart.customer = e.target.value;
    if (e.target.id === 'cPhone') cart.phone = e.target.value;
  };
  box.onchange = e => {
    if (e.target.id === 'cDisc') { cart.discount = +e.target.value || 0; drawCart(); }
    if (e.target.dataset.q) {
      const l = cart.lines.find(x => x.key === e.target.dataset.q), p = S.products.find(x => x.id === l.productId);
      let q = Math.max(1, Math.floor(+e.target.value || 1)); const avail = p.stock - inCart(p.id) + l.qty;
      if (q > avail) { q = avail; toast(`Only ${fmtN(avail)} ${unitOf(p)} in stock`); }
      l.qty = q; l.amount = +(q * l.rate).toFixed(2); drawCart();
    }
  };
  box.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.rm) { cart.lines = cart.lines.filter(l => l.key !== b.dataset.rm); drawCart(); }
    if (b.id === 'clr') { if (confirm('Clear this bill?')) { Object.assign(cart, { lines: [], customer: '', phone: '', discount: 0, recv: '', ref: '' }); drawCart(); } }
    if (b.id === 'closeBill') closeBill();
  };
}
function upiLink(amount, note) {
  const s = S.settings; return `upi://pay?pa=${encodeURIComponent(s.upiId || '')}&pn=${encodeURIComponent(s.payee || s.bizName || '')}&am=${amount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(note || 'Bill payment')}`;
}
function renderQR(el, text) {
  el.innerHTML = '';
  if (window.QRCode) new QRCode(el, { text, width: 180, height: 180, correctLevel: QRCode.CorrectLevel.M });
  else el.innerHTML = `<div class="note small">QR library not loaded (offline). UPI link: ${esc(text)}</div>`;
}
function drawMode(total) {
  const box = $('#modeBox'); if (!box) return;
  if (cart.mode === 'Cash') {
    box.innerHTML = `<div class="form-grid"><label>Cash received<input id="recv" type="number" min="0" step="1" value="${esc(cart.recv)}"></label><div><span class="muted small">Change to return</span><div style="font-size:18px;font-weight:700;margin-top:8px" id="chg">${inr(Math.max(0, (+cart.recv || 0) - total))}</div></div></div>`;
    $('#recv').oninput = e => { cart.recv = e.target.value; $('#chg').textContent = inr(Math.max(0, (+cart.recv || 0) - total)); };
  } else if (cart.mode === 'Card') {
    box.innerHTML = `<label>Card / transaction reference <span class="muted">(optional)</span><input id="ref" value="${esc(cart.ref)}"></label>`;
    $('#ref').oninput = e => cart.ref = e.target.value;
  } else {
    if (!S.settings.upiId) { box.innerHTML = `<div class="note">No UPI ID saved. ${isSA() ? '<a href="#/settings">Add it in Settings</a>' : 'Ask the Super Admin to add it in Settings'} to show the payment QR.</div>`; return; }
    box.innerHTML = `<div class="qr"><div id="qrEl"></div><b>${inr(total)}</b><span class="muted small">Scan with any UPI app · ${esc(S.settings.upiId)}</span></div>`;
    if (total > 0) renderQR($('#qrEl'), upiLink(total, 'Bill ' + nextBillNo()));
    else $('#qrEl').innerHTML = '<span class="muted small">Add items to generate the QR</span>';
  }
}
const nextBillNo = () => 'INV-' + String((S.counter.bill || 0) + 1).padStart(4, '0');
async function closeBill() {
  if (!cart.lines.length) return;
  for (const l of cart.lines) {
    const p = S.products.find(x => x.id === l.productId);
    if (!p || p.stock + 1e-6 < inCart(p.id)) return toast(`Not enough stock for ${l.name}`);
  }
  const t = cartTotals();
  if (cart.mode === 'Cash' && cart.recv && +cart.recv < t.total) return toast('Cash received is less than the total');
  S.counter.bill = (S.counter.bill || 0) + 1; await saveCounter();
  const bill = { id: uid(), no: 'INV-' + String(S.counter.bill).padStart(4, '0'), at: Date.now(), customer: cart.customer.trim() || 'Walk-in', phone: cart.phone.trim(),
    lines: cart.lines.map(({ key, ...l }) => l), subtotal: +t.sub.toFixed(2), discount: +t.disc.toFixed(2), gstPct: t.gstPct, gst: +t.gst.toFixed(2), round: +t.round.toFixed(2), total: t.total,
    mode: cart.mode, recv: cart.mode === 'Cash' ? +cart.recv || t.total : null, ref: cart.mode === 'Card' ? cart.ref : '', upiId: cart.mode === 'UPI' ? S.settings.upiId : '', by: me.name, byRole: me.role };
  S.bills.push(bill); await put('bills', bill);
  for (const l of bill.lines) {                                    // bill closing triggers stock deduction
    const p = S.products.find(x => x.id === l.productId);
    await saveProduct(Object.assign({}, p, { stock: +(p.stock - l.qty).toFixed(3), updatedAt: Date.now(), updatedBy: me.name }));
    await addMove({ productId: p.id, type: 'SALE', qty: l.qty, note: bill.no, ref: bill.id });
  }
  await audit('Bill closed', 'Sale', `${bill.no} · ${bill.customer} · ${bill.lines.length} item${bill.lines.length > 1 ? 's' : ''} · ${inr(bill.total)} · ${bill.mode}`);
  Object.assign(cart, { lines: [], customer: '', phone: '', discount: 0, recv: '', ref: '' });
  route(); showReceipt(bill, true);
}
function receiptHTML(b) {
  const s = S.settings;
  return `<div class="receipt"><div class="rh"><h3>${esc(s.bizName)}</h3><div>${esc(s.address || '')}</div><div>${esc(s.phone || '')}${s.gstin ? ' · GSTIN ' + esc(s.gstin) : ''}</div></div>
  <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;margin-bottom:6px"><span><b>Bill ${b.no}</b></span><span>${fmtDT(b.at)}</span></div>
  <div style="margin-bottom:6px">Customer: ${esc(b.customer)}${b.phone ? ' · ' + esc(b.phone) : ''}</div>
  <table><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Amount</th></tr>
  ${b.lines.map(l => `<tr><td>${esc(l.name)} <span style="color:#555">${esc(l.spec || '')}</span>${l.dims ? `<div style="color:#555;font-size:11.5px">${esc(l.dims)}</div>` : ''}</td><td class="num">${fmtN(l.qty)} ${esc(l.unit)}</td><td class="num">${inr(l.rate)}</td><td class="num">${inr(l.amount)}</td></tr>`).join('')}</table>
  <div class="rt"><div><span>Subtotal</span><span>${inr(b.subtotal)}</span></div>${b.discount ? `<div><span>Discount</span><span>− ${inr(b.discount)}</span></div>` : ''}${b.gstPct ? `<div><span>GST ${b.gstPct}%</span><span>${inr(b.gst)}</span></div>` : ''}
  ${b.round ? `<div><span>Round off</span><span>${inr(b.round)}</span></div>` : ''}<div class="g"><span>Total</span><span>${inr(b.total)}</span></div>
  <div><span>Paid by</span><span>${b.mode}${b.mode === 'Cash' && b.recv > b.total ? ` · received ${inr(b.recv)}, change ${inr(b.recv - b.total)}` : ''}${b.ref ? ' · ref ' + esc(b.ref) : ''}</span></div></div>
  <div class="rf">Billed by ${esc(b.by)} · ${esc(s.footer || '')}</div></div>`;
}
function showReceipt(b, fresh) {
  modal(`<div class="m-h"><h3>${fresh ? 'Bill closed — ' + b.no : 'Bill ' + b.no}</h3><button type="button" class="btn ghost sm" data-close>✕</button></div>
  <div class="m-b">${fresh ? `<div class="note">Payment recorded (${b.mode}) and stock reduced automatically.</div>` : ''}${receiptHTML(b)}</div>
  <div class="m-f"><button class="btn" data-close>${fresh ? 'New bill' : 'Close'}</button><button class="btn primary" id="prt">Print bill</button></div>`);
  $('#prt').onclick = () => { $('#printArea').innerHTML = receiptHTML(b); window.print(); };
}

/* ================= BILLS & ACCOUNTS ================= */
let bFilter = { range: 'today', mode: 'All', user: 'All', q: '' };
function viewBills(v) {
  const users = [...new Set(S.bills.map(b => b.by))];
  v.innerHTML = `<div class="card"><div class="card-h"><div class="toolbar" style="flex:1">
      <select id="br"><option value="today">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="all">All time</option></select>
      <select id="bm">${['All', 'Cash', 'Card', 'UPI'].map(m => `<option>${m}</option>`).join('')}</select>
      <select id="bu"><option value="All">All users</option>${users.map(u => `<option>${esc(u)}</option>`).join('')}</select>
      <input type="search" id="bq" placeholder="Bill no. or customer" value="${esc(bFilter.q)}"><span class="spacer"></span><button class="btn" id="bx">Export CSV</button></div></div>
    <div class="kpis" style="padding:16px;padding-bottom:0" id="bk"></div><div class="table-wrap" id="btable" style="margin-top:12px"></div></div>`;
  $('#br').value = bFilter.range; $('#bm').value = bFilter.mode; $('#bu').value = bFilter.user;
  let list = [];
  const draw = () => {
    const now = Date.now(), q = bFilter.q.toLowerCase(), today = dayKey(now);
    list = S.bills.filter(b => (bFilter.range === 'all' || (bFilter.range === 'today' ? dayKey(b.at) === today : b.at >= now - (+bFilter.range) * 864e5)) && (bFilter.mode === 'All' || b.mode === bFilter.mode)
      && (bFilter.user === 'All' || b.by === bFilter.user) && (!q || (b.no + ' ' + b.customer).toLowerCase().includes(q))).sort((a, b) => b.at - a.at);
    const sum = m => list.filter(b => !m || b.mode === m).reduce((s, b) => s + b.total, 0);
    $('#bk').innerHTML = [['Total sales', sum(), list.length + ' bills'], ['Cash', sum('Cash'), list.filter(b => b.mode === 'Cash').length + ' bills'], ['Card', sum('Card'), list.filter(b => b.mode === 'Card').length + ' bills'], ['UPI', sum('UPI'), list.filter(b => b.mode === 'UPI').length + ' bills']]
      .map(([l, v, s]) => `<div class="card kpi"><div class="lbl">${l}</div><div class="val">${inr0(v)}</div><div class="sub">${s}</div></div>`).join('');
    $('#btable').innerHTML = list.length ? `<table><tr><th>Bill</th><th>Customer</th><th class="hide-sm">Items</th><th>Mode</th><th class="hide-sm">Billed by</th><th class="num">Total</th><th></th></tr>
      ${list.map(b => `<tr><td><b>${b.no}</b><span class="sub">${fmtDT(b.at)}</span></td><td>${esc(b.customer)}${b.phone ? `<span class="sub">${esc(b.phone)}</span>` : ''}</td><td class="hide-sm">${b.lines.length}</td><td><span class="pill">${b.mode}</span></td><td class="hide-sm">${esc(b.by)}</td><td class="num"><b>${inr(b.total)}</b></td><td><div class="row-actions"><button class="btn sm" data-v="${b.id}">View</button></div></td></tr>`).join('')}</table>`
      : '<div class="empty">No bills for this filter.</div>';
  };
  draw();
  $('#br').onchange = e => { bFilter.range = e.target.value; draw(); };
  $('#bm').onchange = e => { bFilter.mode = e.target.value; draw(); };
  $('#bu').onchange = e => { bFilter.user = e.target.value; draw(); };
  $('#bq').oninput = e => { bFilter.q = e.target.value; draw(); };
  $('#btable').onclick = e => { const b = e.target.closest('button'); if (b && b.dataset.v) showReceipt(S.bills.find(x => x.id === b.dataset.v)); };
  $('#bx').onclick = () => {
    download('bills.csv', csv([['Bill no', 'Date', 'Customer', 'Phone', 'Items', 'Subtotal', 'Discount', 'GST', 'Total', 'Mode', 'Billed by'], ...list.map(b => [b.no, new Date(b.at).toLocaleString('en-IN'), b.customer, b.phone, b.lines.map(l => `${l.name} ${l.spec || ''} ${fmtN(l.qty)} ${l.unit}`).join('; '), b.subtotal, b.discount, b.gst, b.total, b.mode, b.by])]), 'text/csv');
    audit('Exported bills', 'Sale', `${list.length} bills exported to CSV`);
  };
}

/* ================= AUDIT LOG ================= */
let aFilter = { user: 'All', q: '' };
function viewAudit(v) {
  const users = [...new Set(S.audit.map(a => a.user))];
  v.innerHTML = `<div class="card"><div class="card-h"><div class="toolbar" style="flex:1"><select id="au"><option value="All">All users</option>${users.map(u => `<option>${esc(u)}</option>`).join('')}</select>
    <input type="search" id="aq" placeholder="Search action or detail" value="${esc(aFilter.q)}"><span class="spacer"></span><button class="btn" id="ax">Export CSV</button></div></div>
    <div class="note" style="margin:12px 16px 0">Every create, change, stock movement, bill and sign-in is recorded with the user who did it.</div><div class="table-wrap" id="atable" style="margin-top:8px"></div></div>`;
  $('#au').value = aFilter.user; let list = [];
  const draw = () => {
    const q = aFilter.q.toLowerCase();
    list = S.audit.filter(a => (aFilter.user === 'All' || a.user === aFilter.user) && (!q || (a.action + ' ' + a.detail + ' ' + a.entity).toLowerCase().includes(q))).sort((a, b) => b.at - a.at);
    $('#atable').innerHTML = list.length ? `<table><tr><th>When</th><th>User</th><th>Action</th><th>Details</th></tr>${list.slice(0, 400).map(a => `<tr><td style="white-space:nowrap">${fmtDT(a.at)}</td><td>${esc(a.user)}<span class="sub">${esc(a.role)}</span></td><td><span class="pill ${/Bill/.test(a.action) ? 'acc' : /Stock/.test(a.action) ? 'ok' : /Login|Logout/.test(a.action) ? '' : 'warn'}">${esc(a.action)}</span></td><td>${esc(a.detail)}</td></tr>`).join('')}</table>` : '<div class="empty">No entries.</div>';
  };
  draw();
  $('#au').onchange = e => { aFilter.user = e.target.value; draw(); };
  $('#aq').oninput = e => { aFilter.q = e.target.value; draw(); };
  $('#ax').onclick = () => download('audit-log.csv', csv([['When', 'User', 'Role', 'Action', 'Entity', 'Details'], ...list.map(a => [new Date(a.at).toLocaleString('en-IN'), a.user, a.role, a.action, a.entity, a.detail])]), 'text/csv');
}

/* ================= USERS ================= */
function viewUsers(v) {
  v.innerHTML = `<div class="card"><div class="card-h"><h3>Users & roles</h3><button class="btn primary" id="addU">+ Add user</button></div>
    <div class="table-wrap"><table><tr><th>Name</th><th>Username</th><th>Role</th><th class="hide-sm">Last sign-in</th><th>Status</th><th></th></tr>
    ${S.users.map(u => `<tr><td><b>${esc(u.name)}</b></td><td>${esc(u.username)}</td><td><span class="pill ${u.role === 'Super Admin' ? 'acc' : ''}">${u.role}</span></td><td class="hide-sm">${u.lastLogin ? fmtDT(u.lastLogin) : '—'}</td><td>${u.active !== false ? '<span class="pill ok">Active</span>' : '<span class="pill bad">Disabled</span>'}</td><td><div class="row-actions"><button class="btn sm" data-e="${u.id}">Edit</button></div></td></tr>`).join('')}</table></div></div>
  <div class="card"><div class="card-h"><h3>What each role can do</h3></div><div class="table-wrap"><table><tr><th>Role</th><th>User</th><th>Access</th></tr>
    <tr><td><b>Super Admin</b></td><td>Business owner</td><td>Everything: dashboard, POS, products, inventory, bills & accounts, audit log, users and settings (UPI ID)</td></tr>
    <tr><td><b>Admin</b></td><td>Main staff member</td><td>Dashboard, POS / billing, products, inventory, bills & accounts — separate login, no access to audit log, users or settings</td></tr></table></div></div>`;
  $('#addU').onclick = () => userForm();
  v.querySelector('table').onclick = e => { const b = e.target.closest('button'); if (b) userForm(S.users.find(u => u.id === b.dataset.e)); };
}
function userForm(u) {
  const edit = !!u; u = u || { role: 'Admin', active: true };
  modal(`<form id="uf"><div class="m-h"><h3>${edit ? 'Edit user' : 'Add user'}</h3><button type="button" class="btn ghost sm" data-close>✕</button></div><div class="m-b"><div class="form-grid">
    <label>Full name<input name="name" required value="${esc(u.name || '')}"></label><label>Username<input name="username" required value="${esc(u.username || '')}" autocomplete="off"></label>
    <label>Role<select name="role">${['Super Admin', 'Admin'].map(r => `<option ${r === u.role ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
    <label>${edit ? 'New password <span class="muted">(leave blank to keep)</span>' : 'Password'}<input name="pass" type="password" ${edit ? '' : 'required'} minlength="4" autocomplete="new-password"></label>
    <label class="full" style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" name="active" style="width:auto" ${u.active !== false ? 'checked' : ''}> Active (can sign in)</label></div><p class="err" id="ufErr"></p></div>
    <div class="m-f"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">${edit ? 'Save' : 'Add user'}</button></div></form>`);
  const f = $('#uf');
  f.onsubmit = async e => {
    e.preventDefault(); const err = m => $('#ufErr').textContent = m;
    const un = f.username.value.trim().toLowerCase();
    if (S.users.some(x => x.username.toLowerCase() === un && x.id !== u.id)) return err('That username is taken.');
    const sas = S.users.filter(x => x.role === 'Super Admin' && x.active !== false && x.id !== u.id);
    if (!sas.length && (f.role.value !== 'Super Admin' || !f.active.checked)) return err('Keep at least one active Super Admin.');
    const nu = Object.assign({}, u, { name: f.name.value.trim(), username: un, role: f.role.value, active: f.active.checked });
    if (!edit) Object.assign(nu, { id: uid(), createdAt: Date.now() });
    if (f.pass.value) nu.pass = await sha(f.pass.value);
    const i = S.users.findIndex(x => x.id === nu.id); if (i >= 0) S.users[i] = nu; else S.users.push(nu); await put('users', nu);
    await audit(edit ? 'Updated user' : 'Created user', 'User', `${nu.name} (${nu.username}) · ${nu.role}${f.pass.value ? ' · password set' : ''}${nu.active ? '' : ' · disabled'}`);
    if (nu.id === me.id) { me = nu; $('#meName').textContent = me.name; $('#meRole').textContent = me.role; buildNav(); }
    closeModal(); toast('User saved'); route();
  };
}

/* ================= SETTINGS ================= */
function viewSettings(v) {
  const s = S.settings;
  v.innerHTML = `<form id="setf" class="grid2e">
    <div class="card"><div class="card-h"><h3>Business details</h3></div><div class="card-b form-grid">
      <label class="full">Business name<input name="bizName" value="${esc(s.bizName)}" required></label>
      <label class="full">Address<input name="address" value="${esc(s.address)}"></label>
      <label>Phone<input name="phone" value="${esc(s.phone)}"></label><label>GSTIN <span class="muted">(optional)</span><input name="gstin" value="${esc(s.gstin)}"></label>
      <label>GST on bills (%)<input name="gst" type="number" min="0" max="28" step="0.01" value="${s.gst || 0}"></label>
      <label>Default reorder level<input name="lowDefault" type="number" min="0" step="1" value="${s.lowDefault ?? 10}"></label>
      <label class="full">Bill footer note<input name="footer" value="${esc(s.footer)}"></label>
      <div class="full note small">GST, bill format and printing were not discussed in the requirement call — GST is 0% until you set it here.</div>
    </div></div>
    <div class="card"><div class="card-h"><h3>UPI payment QR</h3></div><div class="card-b" style="display:grid;gap:12px">
      <label>UPI ID<input name="upiId" value="${esc(s.upiId)}" placeholder="name@bank"></label>
      <label>Payee name (shown in UPI apps)<input name="payee" value="${esc(s.payee)}"></label>
      <div class="qr"><div id="qrPrev"></div><span class="muted small">Test QR for ₹1 — at billing the exact bill amount is used automatically</span></div>
    </div></div>
    <div class="card"><div class="card-h"><h3>Glass unit of measure</h3></div><div class="card-b" style="display:grid;gap:10px">
      <div class="seg" id="unitSeg">${['sq ft', 'sq m'].map(u => `<button type="button" class="${areaU() === u ? 'on' : ''}" data-u="${u}">${u === 'sq ft' ? 'Square feet' : 'Square metres'}</button>`).join('')}</div>
      <p class="muted small" style="margin:0">Glass rates and stock are kept per ${areaU()}. Switching converts every glass rate, cost, stock and reorder level automatically (1 sq m = 10.7639 sq ft).</p>
    </div></div>
    <div class="card"><div class="card-h"><h3>Data & backup</h3></div><div class="card-b" style="display:grid;gap:10px">
      <p class="muted small" style="margin:0">All data is stored on this device in the browser (IndexedDB). Download a backup regularly.</p>
      <div class="toolbar"><button type="button" class="btn" id="exp">Download backup</button><label class="btn" style="font-weight:600">Restore backup<input type="file" id="imp" accept=".json" hidden></label><button type="button" class="btn danger" id="rst">Reset demo data</button></div>
    </div></div>
    <div style="grid-column:1/-1;display:flex;justify-content:flex-end"><button class="btn primary">Save settings</button></div></form>`;
  const prev = () => { if ($('#qrPrev')) { const id = $('#setf').upiId.value.trim(); if (id) renderQR($('#qrPrev'), `upi://pay?pa=${encodeURIComponent(id)}&pn=${encodeURIComponent($('#setf').payee.value)}&am=1.00&cu=INR&tn=Test`); else $('#qrPrev').innerHTML = '<span class="muted small">Enter a UPI ID</span>'; } };
  setTimeout(prev, 50); $('#setf').upiId.oninput = prev; $('#setf').payee.oninput = prev;
  $('#setf').onsubmit = async e => {
    e.preventDefault(); const f = e.target;
    for (const k of ['bizName', 'address', 'phone', 'gstin', 'upiId', 'payee', 'footer']) s[k] = f[k].value.trim();
    s.gst = +f.gst.value || 0; s.lowDefault = +f.lowDefault.value || 0;
    await saveSettings(); await audit('Settings updated', 'Settings', `UPI ${s.upiId || '—'} · GST ${s.gst}% · ${s.bizName}`);
    $('#bizName').textContent = s.bizName; toast('Settings saved');
  };
  $('#unitSeg').onclick = async e => {
    const b = e.target.closest('button'); if (!b || b.dataset.u === areaU()) return;
    if (!confirm(`Switch glass to ${b.dataset.u}? All glass rates, costs and stock will be converted.`)) return;
    const toM = b.dataset.u === 'sq m';
    for (const p of S.products.filter(isArea)) {
      const np = Object.assign({}, p, toM ? { rate: +(p.rate * SQM).toFixed(2), cost: +(p.cost * SQM).toFixed(2), stock: +(p.stock / SQM).toFixed(3), reorder: +(p.reorder / SQM).toFixed(2) }
        : { rate: +(p.rate / SQM).toFixed(2), cost: +(p.cost / SQM).toFixed(2), stock: +(p.stock * SQM).toFixed(3), reorder: +(p.reorder * SQM).toFixed(2) }, { updatedAt: Date.now(), updatedBy: me.name });
      await saveProduct(np);
    }
    s.areaUnit = b.dataset.u; await saveSettings(); await audit('Settings updated', 'Settings', `Glass unit changed to ${b.dataset.u} (rates and stock converted)`);
    toast('Glass unit changed to ' + b.dataset.u); route();
  };
  $('#exp').onclick = async () => { download(`pos-backup-${dayKey(Date.now())}.json`, JSON.stringify({ users: S.users, products: S.products, bills: S.bills, moves: S.moves, audit: S.audit, settings: S.settings, counter: S.counter }), 'application/json'); await audit('Backup downloaded', 'System', 'Full data backup exported'); };
  $('#imp').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const d = JSON.parse(await file.text()); if (!d.products || !d.users) throw 0;
      if (!confirm('Restore this backup? Current data on this device will be replaced.')) return;
      for (const s_ of STORES) await clear(s_);
      for (const k of ['users', 'products', 'bills', 'moves', 'audit']) for (const x of d[k] || []) await put(k, x);
      await put('meta', { id: 'settings', v: d.settings || {} }); await put('meta', { id: 'counter', v: d.counter || { bill: 0 } });
      await loadAll(); me = S.users.find(u => u.id === me.id) || S.users.find(u => u.role === 'Super Admin');
      await audit('Backup restored', 'System', file.name); toast('Backup restored'); showApp();
    } catch { toast('That file is not a valid backup'); }
  };
  $('#rst').onclick = async () => { if (!confirm('Reset everything to the demo data? All current data on this device will be deleted.')) return; await seed(); me = S.users.find(u => u.username === 'owner'); sessionStorage.setItem('gp-user', me.id); toast('Demo data restored'); showApp(); };
}

/* ---------------- boot ---------------- */
(async function boot() {
  try { db = await openDB(); } catch (e) { document.body.innerHTML = '<p style="padding:30px">This browser blocked local storage (IndexedDB). Please open the app in a normal (non-private) window.</p>'; return; }
  await loadAll();
  if (!S.users.length) await seed();
  const sid = sessionStorage.getItem('gp-user'); me = S.users.find(u => u.id === sid && u.active !== false) || null;
  if (!me && /[?&]demo/.test(location.search)) {          // one-tap demo link for social media visitors
    const role = /demo=staff/.test(location.search) ? 'staff' : 'owner';
    if (await login(role, role + '123')) { history.replaceState(null, '', location.pathname + '#/pos'); }
  }
  const d = new Date(); $('#today').textContent = d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('#loginForm').onsubmit = async e => { e.preventDefault(); const f = e.target; if (await login(f.u.value, f.p.value)) { f.reset(); $('#loginErr').textContent = ''; location.hash = '#/dashboard'; showApp(); } else $('#loginErr').textContent = 'Wrong username or password.'; };
  $$('[data-demo]').forEach(b => b.onclick = () => { const f = $('#loginForm'); f.u.value = b.dataset.demo; f.p.value = b.dataset.demo + '123'; f.requestSubmit(); });
  $('#logout').onclick = async () => { await audit('Logout', 'User', `${me.name} signed out`); me = null; sessionStorage.removeItem('gp-user'); showLogin(); };
  $('#menuBtn').onclick = () => { $('#side').classList.add('open'); $('#scrim').classList.add('open'); };
  $('#scrim').onclick = closeSide;
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });
  window.addEventListener('hashchange', route);
  if (me) showApp(); else showLogin();
})();
