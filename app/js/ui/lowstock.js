/* Low-stock messages. Shown while billing, after anything that takes stock out, and once when the app is opened. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt;
  const AGAIN = 120000;                                    // the same product with the same stock is not announced twice within this time
  const shown = new Map(); let timer;

  function toast(text) {
    const el = ui.$('#lowToast'), view = E.auth.can('inventory.view');
    el.innerHTML = `<span dir="auto">${esc(text)}</span>${view ? '<a href="#/inventory">View</a>' : ''}<button type="button" aria-label="Close">×</button>`;
    if (view) ui.$('a', el).onclick = () => { E.views.onlyLowStock(); hide(); };
    ui.$('button', el).onclick = hide; el.hidden = false; clearTimeout(timer); timer = setTimeout(hide, 7000);
  }
  function hide() { ui.$('#lowToast').hidden = true; }
  const on = () => !!E.auth.user() && E.settings.get('inventory').lowStockMessage;

  /** items: [{ id, name, left, unit }]. The caller has already checked that each one is low. */
  function show(items) {
    if (!on()) return;
    const now = Date.now(), list = items.filter(i => { const s = shown.get(i.id); return !(s && s.left === i.left && now - s.at < AGAIN); });
    if (!list.length) return;
    list.forEach(i => shown.set(i.id, { left: i.left, at: now })); list.sort((a, b) => a.left - b.left);
    const left = i => (i.left > 0 ? `${F.qty(i.left)} ${i.unit}`.trim() : 'none');
    if (list.length === 1) { const i = list[0]; toast(i.left > 0 ? `Low stock: ${i.name}. Left: ${left(i)}` : `Out of stock: ${i.name}`); return; }
    toast(`Low stock: ${list.slice(0, 3).map(i => `${i.name} (left: ${left(i)})`).join(', ')}${list.length > 3 ? ` and ${F.num(list.length - 3)} more` : ''}`);
  }
  /** One line about the whole store. */
  function summary() {
    if (!on() || !E.auth.can('inventory.view')) return;
    const st = E.products.list().map(E.stock.statusOf), n = s => st.filter(x => x === s).length, low = n('low'), out = n('out'), be = x => (x === 1 ? 'is' : 'are');
    if (low && out) toast(`Low stock: ${U.plural(low, 'product')} ${be(low)} running low and ${F.num(out)} ${be(out)} out of stock.`);
    else if (low || out) toast(`Low stock: ${U.plural(low || out, 'product')} ${be(low || out)} ${low ? 'running low' : 'out of stock'}.`);
  }
  E.on('stock:low', list => show(list.map(({ kind, id }) => {
    if (kind === 'products') { const p = E.products.get(id); return p && !p.deletedAt && E.stock.statusOf(p) !== 'ok' && { id, name: p.name, left: p.quantity, unit: p.unit }; }
    const m = E.data.get('materials', id); return m && { id, name: m.name, left: m.quantity, unit: E.masters.name('units', m.unitId) };
  }).filter(Boolean)));
  E.lowStock = { show, summary };
})(window.ERP);
