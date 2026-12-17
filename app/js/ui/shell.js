/* Router, navigation, page header and printing. Views register themselves with E.route(). */
'use strict';
(function (E) {
  const ui = E.ui, esc = E.util.esc, $ = ui.$;
  const routes = [];
  let current = '', guard = null, refresh = null;

  /** path: 'products/:id/edit'. opts: { perm, nav, module } */
  E.route = (path, view, opts = {}) => routes.push(Object.assign({ parts: path.split('/'), view }, opts));
  function match(hash) {
    const bits = hash.replace(/^#\/?/, '').split('/').map(x => { try { return decodeURIComponent(x); } catch { return x; } });
    let best = null;                                       // fixed words win over :placeholders, so products/new is not read as an id
    for (const r of routes) {
      if (r.parts.length !== bits.length) continue;
      const params = {}; if (!r.parts.every((p, i) => (p[0] === ':' ? (params[p.slice(1)] = bits[i], true) : p === bits[i]))) continue;
      if (!best || Object.keys(params).length < Object.keys(best.params).length) best = { r, params };
    }
    return best;
  }

  const NAV = [
    ['', [['dashboard', 'Dashboard', 'dashboard', 'dashboard.view']]],
    ['Selling', [['billing', 'Billing', 'bill', 'billing.create'], ['sales', 'Sales', 'sales', 'sales.view'], ['customers', 'Customers', 'customer', 'customers.view'], ['rough', 'Rough bills', 'rough', 'rough.use']]],
    ['Stock', [['products', 'Product Master', 'product', 'products.view'], ['inventory', 'Inventory', 'stock', 'inventory.view'], ['glass', 'Glass cutting', 'glass', 'glass.view'], ['racks', 'Racks', 'rack', 'inventory.view'], ['masters/categories', 'Categories, brands, units', 'tag', 'masters.view']]],
    ['Buying', [['purchases/orders', 'Purchases', 'purchase', 'purchases.view'], ['suppliers', 'Suppliers', 'supplier', 'suppliers.view']]],
    ['Making', [['materials', 'Raw materials', 'material', 'materials.view', 'materials'], ['production', 'Production', 'production', 'production.view', 'production']]],
    ['Accounts', [['payments', 'Payments and dues', 'money', 'payments.view'], ['reports', 'Reports', 'report', ['reports.view', 'finance.view']]]],
    ['Setup', [['settings', 'Settings', 'settings', ['settings.edit', 'company.edit', 'users.manage', 'roles.manage', 'data.backup', 'data.erase']], ['archive', 'Archive', 'archive', 'archive.view'], ['audit', 'Audit log', 'log', 'audit.view']]],
  ];
  const canAny = p => !p || [].concat(p).some(E.auth.can);
  const allowed = n => canAny(n[3]) && (!n[4] || E.settings.moduleOn(n[4]));
  const firstPage = () => (NAV.flatMap(g => g[1]).find(allowed) || [''])[0];

  /* ---------- company identity: read from Settings every time, never stored in the page ---------- */
  function brand() {
    const c = E.server && !E.auth.user() && E.server.brand ? E.server.brand : E.settings.company(), name = E.settings.displayName(c);
    ui.$$('[data-company-name]').forEach(n => { n.textContent = name; n.title = name; });
    ui.$$('[data-company-logo]').forEach(n => { n.innerHTML = c.logo ? `<img src="${esc(c.logo)}" alt="">` : esc(name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()); n.classList.toggle('has-img', !!c.logo); });
    const t = $('#pageTitle'); document.title = (t && t.textContent && E.auth.user() ? t.textContent + ' - ' : '') + name;
  }
  function nav() {
    const on = (match(current) || { r: {} }).r.nav;
    $('#nav').innerHTML = NAV.map(([title, items]) => { const l = items.filter(allowed); return l.length ? `<div class="nav-g">${title ? `<h2>${title}</h2>` : ''}${l.map(([id, label, icon]) => `<a href="#/${id}" class="${on === id.split('/')[0] ? 'on' : ''}" ${on === id.split('/')[0] ? 'aria-current="page"' : ''}>${ui.icon(icon)}<span>${label}</span></a>`).join('')}</div>` : ''; }).join('');
    const me = E.auth.user(); $('#meName').textContent = me.name; $('#meRole').textContent = E.auth.roleName(me);
    $('#fy').textContent = 'FY ' + E.fy.label(); $('#demoBar').hidden = E.data.name() !== E.DEMO_DB; net();
  }
  /** Shows where the records are and whether they can be changed right now. */
  function net() {
    const s = E.server, on = !s || s.online(), p = $('#net'), b = $('#notice');
    p.hidden = E.data.name() === E.DEMO_DB; p.className = `net ${s ? (on ? 'ok' : 'off') : ''}`; p.textContent = s ? (on ? 'Online' : 'Offline') : 'This device only';
    p.title = s ? (on ? 'Connected to the shared server. Changes show on the other devices.' : 'No connection to the shared server.') : 'The records are kept in this browser only. Other devices do not see them.';
    b.hidden = on && !(s && s.updated()); b.innerHTML = on ? '<span>The app was updated. Finish what you are doing, then reload to use the new version.</span><button type="button" class="btn sm">Reload</button>' : '<span>No connection to the server. You can look things up, but nothing can be saved until it is back.</span><button type="button" class="btn sm">Try again</button>';
    $('button', b).onclick = () => (on ? location.reload() : s.pull());
  }

  /**
   * Sets the page header. actions: [{ id, label, onClick, primary, danger, disabled, href }]. Save and Discard go here.
   * guard: function that returns true while there is unsaved work. refresh: called when another tab changes data.
   */
  E.page = ({ title, sub = '', back, tabs = [], actions = [], guard: g = null, refresh: rf = null }) => {
    guard = g; refresh = rf;
    const h = $('#pageHead'); h.innerHTML = `<div class="page-t">${back ? `<a class="btn icon" href="${back}" aria-label="Back">${ui.icon('left')}</a>` : ''}<div><h1 id="pageTitle" dir="auto">${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div></div><div class="actions"></div>`;
    const box = $('.actions', h), map = {};
    for (const a of actions.filter(Boolean)) {
      const b = a.href ? ui.node(`<a class="btn ${a.primary ? 'primary' : ''}" href="${a.href}">${esc(a.label)}</a>`) : ui.node(`<button type="button" class="btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}">${esc(a.label)}</button>`);
      if (a.id) { b.dataset.act = a.id; map[a.id] = b; } if (a.disabled) b.disabled = true; if (a.onClick) b.onclick = () => a.onClick(b); box.append(b);
    }
    const t = $('#tabs'), l = tabs.filter(x => x && x.show !== false); t.hidden = l.length < 2; t.innerHTML = l.map(x => `<a href="${x.href}" class="${x.on ? 'on' : ''}" ${x.on ? 'aria-current="page"' : ''}>${esc(x.label)}</a>`).join('');
    brand(); return map;
  };

  function render() {
    if (!E.auth.user()) { E.views.login(); return; }
    let m = match(location.hash);
    if (!m) { const f = firstPage(); if (f && match('#/' + f)) history.replaceState(null, '', '#/' + f); m = match(location.hash); }
    current = location.hash; guard = null; refresh = null;
    $('#login').hidden = true; $('#app').hidden = false; $('#splash').hidden = true; $('#side').classList.remove('open'); $('#scrim').hidden = true;
    const note = $('#toast'); if (note.classList.contains('bad')) note.hidden = true;      // a problem on the last page says nothing about this one
    const v = $('#view'); v.className = 'view'; v.innerHTML = ''; v.scrollTop = 0;
    if (!m || !canAny(m.r.perm) || (m.r.module && !E.settings.moduleOn(m.r.module))) {
      E.page({ title: 'No access' }); v.innerHTML = ui.empty('You cannot open this page', m && m.r.module && !E.settings.moduleOn(m.r.module) ? 'This module is turned off in Settings.' : 'Your role does not include it. Ask an administrator if you need it.');
    } else {
      try { m.r.view(v, m.params); } catch (e) {
        if (!(e instanceof E.AppError)) console.error(e);
        E.page({ title: 'This page could not be opened' }); v.innerHTML = ui.empty('This page could not be opened', e instanceof E.AppError ? e.message : 'Reload the page and try again.');
      }
    }
    nav(); brand();
  }
  let asking = false;
  async function onHash() {
    if (location.hash === current) return;
    if (guard && guard()) {
      const next = location.hash; history.replaceState(null, '', current);
      if (asking) return;                                  // Back was pressed again while the question is open
      asking = true; const leave = await ui.confirm({ title: 'Leave without saving?', message: 'What you entered on this page will be lost.', ok: 'Discard changes', cancel: 'Keep editing', danger: true }); asking = false;
      if (!leave) return;
      guard = null; location.hash = next; return;
    }
    render();
  }
  E.router = {
    render, brand, go: h => { guard = null; if (location.hash === h) render(); else location.hash = h; }, refresh: () => render(), allowed: canAny,
    /** Discard button: goes back without asking, because pressing Discard is the answer. */
    leave: h => E.router.go(h),
    init() {
      addEventListener('hashchange', onHash);
      addEventListener('beforeunload', e => { if (guard && guard()) e.preventDefault(); });
      E.on('settings:change', brand); E.on('net', () => { if (E.auth.user()) net(); });
      E.on('saved-after-all', () => ui.toast('Your last save did reach the server before the connection was lost. Look at the list before saving it again.', 'bad'));
      E.on('signed-out', () => { ui.closeAll(); E.router.go('#/'); render(); ui.toast('You were signed out. Sign in again.', 'bad'); });
      E.on('data:remote', () => { brand(); if (E.auth.user() && !E.auth.resume()) { render(); return; } if (refresh && !ui.dialogOpen()) refresh(); });
      $('#menuBtn').onclick = () => { $('#side').classList.add('open'); $('#scrim').hidden = false; };
      $('#scrim').onclick = () => { $('#side').classList.remove('open'); $('#scrim').hidden = true; };
      $('#logout').onclick = async () => {
        if (guard && guard() && !await ui.confirm({ title: 'Sign out without saving?', message: 'What you entered on this page will be lost.', ok: 'Sign out', danger: true })) return;
        guard = null; await E.auth.logout(); render();
      };
      $('#me').onclick = () => E.views.password();
    },
  };

  /** Prints HTML on its own, at A4 or 80 mm receipt width. `size` sets another paper, such as '50mm 25mm' for labels. "Save as PDF" in the print window also works. */
  E.print = (html, { thermal = false, landscape = false, size = '' } = {}) => {
    const area = $('#printArea'); area.innerHTML = html; area.className = thermal ? 'thermal' : '';
    const imgs = ui.$$('img', area).map(i => (i.decode ? i.decode().catch(() => {}) : null));
    Promise.all(imgs).then(() => {
      let page = size ? `size:${size};margin:0` : `size:A4 ${landscape ? 'landscape' : 'portrait'};margin:12mm`;
      if (thermal) {                                       // a roll has no fixed length, but browsers need one: use the length of this receipt
        area.classList.add('measure'); const mm = Math.ceil(area.scrollHeight * 25.4 / 96) + 10; area.classList.remove('measure');
        page = `size:80mm ${Math.max(90, mm)}mm;margin:3mm`;
      }
      $('#printPage').textContent = `@page{${page}}`; window.print();
    });
  };
  E.views = E.views || {};
})(window.ERP);
