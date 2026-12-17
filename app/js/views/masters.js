/* Categories, brands and units. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, can = p => E.auth.can(p);
  const TITLES = { categories: ['Categories', 'category'], brands: ['Brands', 'brand'], units: ['Units', 'unit'] };
  const AREA = { '': 'Count, weight or length', sqft: 'Area in square feet', sqm: 'Area in square metres' };
  const rateName = id => { const r = E.tax.rateById(id); return r ? `${r.name} (${F.pct(r.rate)})` : 'Default rate'; };

  async function edit(kind, rec) {
    const one = TITLES[kind][1]; let chosen = !!rec, auto = false;          // a new unit called “Sqft” is offered as square feet, until the user chooses
    const suggest = v => { if (kind !== 'units' || chosen) return; const g = E.units.guess(v); auto = true; form.set('area', g); if (g && +form.get('decimals') < 2) form.set('decimals', 2); auto = false; };
    const form = ui.form([
      { name: 'name', label: `${E.masters.KINDS[kind].one} name`, required: true, value: rec && rec.name, span: 2, onChange: suggest },
      kind === 'categories' && { name: 'taxRateId', label: 'GST rate', type: 'combo', strict: true, clear: false, value: (rec && rec.taxRateId) || '', options: () => [{ value: '', label: 'Default rate' }, ...E.tax.rates().map(r => ({ value: r.id, label: `${r.name} (${F.pct(r.rate)})` }))], hint: E.tax.cfg().enabled ? 'Used on bills for products in this category.' : 'GST is off. Turn it on in Settings > Tax.' },
      kind === 'categories' && { name: 'hsn', label: 'HSN code', value: rec && rec.hsn, hint: 'Optional. Printed on tax invoices.' },
      kind === 'units' && { name: 'decimals', label: 'Decimal places', type: 'combo', strict: true, clear: false, value: rec ? rec.decimals : 0, options: [0, 1, 2, 3].map(n => ({ value: n, label: n ? `${n} (${(1.2345).toFixed(n)})` : 'Whole numbers only' })) },
      kind === 'units' && { name: 'area', label: 'Measured as', type: 'combo', strict: true, clear: false, value: (rec && rec.area) || '', options: Object.entries(AREA).map(([value, label]) => ({ value, label })), onChange: () => { if (!auto) chosen = true; }, hint: rec && !rec.area && E.units.kindOf(rec) ? `The name means ${E.units.KINDS[E.units.kindOf(rec)]}. Choose that to bill it by size.` : 'Area units ask for width and height when billing.' },
      { name: 'active', label: 'Active. Can be chosen for products.', type: 'check', value: rec ? rec.active : true, span: 2 },
    ]);
    const ok = await ui.dialog({ title: rec ? `Edit ${one}` : `Add ${one}`, width: 480, body: form, form, onSave: () => E.masters.save(kind, rec && rec.id, form.read()) });
    if (ok) { ui.toast(`${E.masters.KINDS[kind].one} saved`, 'ok'); E.router.refresh(); }
  }
  /* ---------- square feet to square metres, or back ---------- */
  const inUse = id => ({ products: E.masters.usage('units', id).length, materials: E.data.list('materials').filter(m => m.unitId === id).length });
  const usedBy = n => [n.products && U.plural(n.products, 'product'), n.materials && U.plural(n.materials, 'raw material')].filter(Boolean).join(', ');
  /** Every item with its numbers now and after, so that the change can be checked before it is made. */
  function compare(rows, from, to) {
    const cost = can('products.costView'), money = v => (v > 0 ? F.amount(v) : '-'), most = 500, groups = [['Quantity', x => F.qty(x.was.quantity), x => F.qty(x.now.quantity)], cost && ['Purchase price', x => money(x.was[x.cost]), x => money(x.now[x.cost])], ['Selling price', x => money(x.was.sellingPrice), x => money(x.now.sellingPrice)], ['MRP', x => money(x.was.mrp), x => money(x.now.mrp)], cost && ['Stock value', x => F.amount(x.v0), x => F.amount(x.v1)]].filter(Boolean);
    const foot = cost ? `<tfoot><tr><td>Total</td><td colspan="${groups.length * 2 - 2}"></td><td class="num" data-v0>${F.amount(U.sum(rows, x => x.v0))}</td><td class="num" data-v1>${F.amount(U.sum(rows, x => x.v1))}</td></tr></tfoot>` : '';
    return `<div class="compare" tabindex="0" role="region" aria-label="Items now and after the change"><table><thead><tr><th rowspan="2">Item</th>${groups.map(g => `<th colspan="2">${g[0]}</th>`).join('')}</tr><tr>${groups.map(() => `<th class="num">${esc(from.name)}</th><th class="num">${esc(to.name)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, most).map(x => `<tr data-id="${esc(x.id)}"><td dir="auto">${esc(x.name)}<small>${esc([x.store === 'materials' && 'Raw material', x.size, x.code].filter(Boolean).join(', '))}</small></td>${groups.map(g => `<td class="num">${g[1](x)}</td><td class="num"><b>${g[2](x)}</b></td>`).join('')}</tr>`).join('')}</tbody>${foot}</table></div>${rows.length > most ? `<p class="muted">The first ${F.num(most)} of ${F.num(rows.length)} items are listed. The total covers all of them.</p>` : ''}`;
  }
  async function convert() {
    const K = E.units, units = E.masters.all('units').filter(u => K.kindOf(u)), size = u => { const n = inUse(u.id); return n.products + n.materials; };
    const opt = u => ({ value: u.id, label: u.name, hint: [usedBy(inUse(u.id)) || 'Not used', !u.active && 'inactive'].filter(Boolean).join(', ') }), others = from => units.filter(u => u.active && K.opposite(from, u));
    const start = [...units].filter(u => others(u).length).sort((a, b) => size(b) - size(a))[0]; let plan = null, ok = null, from = start ? start.id : '';
    const form = ui.form([
      { name: 'from', label: 'Goods now in', type: 'combo', strict: true, clear: false, value: from, options: () => units.filter(u => u.active || size(u)).map(opt), onChange: v => { from = v; const l = others(E.data.get('units', from)); if (!l.some(u => u.id === form.get('to'))) form.set('to', l.length ? l[0].id : ''); draw(); } },
      { name: 'to', label: 'Change to', type: 'combo', strict: true, clear: false, value: start ? others(start)[0].id : '', options: () => others(E.data.get('units', from)).map(opt), onChange: () => draw() },
      { name: 'materials', label: 'Convert the raw materials on this unit too', type: 'check', value: can('materials.edit'), span: 2, onChange: () => draw() },
    ]);
    const body = ui.node('<div class="stack"></div>'), out = ui.node('<div class="stack" aria-live="polite"></div>'); body.append(form.el, out);
    const rows = () => (plan ? [...plan.products, ...(form.get('materials') ? plan.materials : [])] : []);
    function draw() {
      plan = null; let problem = ''; form.errors(null);
      if (!units.some(u => K.kindOf(u) === 'sqft') || !others({ name: 'Sq Ft', area: 'sqft' }).length) problem = 'This needs one unit measured in square feet and one in square metres. Add the missing one under Units first.';
      else try { plan = K.plan(from, form.get('to')); } catch (e) { if (!(e instanceof E.AppError)) throw e; problem = e.message; }
      const mats = plan ? plan.materials.length : 0; form.show('materials', mats > 0 && can('materials.edit')); const list = rows(), one = plan && K.kindOf(plan.from) === 'sqft' ? [plan.from, plan.to] : plan && [plan.to, plan.from];
      if (plan && !list.length) problem = `No product${mats ? '' : ' or raw material'} uses ${plan.from.name}, so there is nothing to convert.${mats ? ` ${U.plural(mats, 'raw material')} ${mats === 1 ? 'does' : 'do'}${can('materials.edit') ? ', and can be ticked above' : ', but your role cannot change raw materials'}.` : ''}${plan.noUnit ? ` ${U.plural(plan.noUnit, 'product')} ${plan.noUnit === 1 ? 'has' : 'have'} no unit yet. Give the goods you count by area the unit ${plan.from.name} or ${plan.to.name} in the Product Master, by hand or with an Excel import.` : ''}`;
      const n = list.length && [plan.products.length && U.plural(plan.products.length, 'product'), list.length > plan.products.length && U.plural(mats, 'raw material')].filter(Boolean).join(' and ');
      out.innerHTML = problem ? `<p class="note warn" data-problem>${esc(problem)}</p>` : `<p data-sum><b>${esc(n)}</b> will change from ${esc(plan.from.name)} to ${esc(plan.to.name)}. 1 ${esc(one[0].name)} is 0.09290304 ${esc(one[1].name)}. Quantities and prices change together, so the stock value stays the same.</p>${compare(list, plan.from, plan.to)}
        <ul class="steps"><li>Bills, receipts and finished production already saved keep ${esc(plan.from.name)}.</li>${plan.orders ? `<li>${U.plural(plan.orders, 'purchase order')} not fully received ${plan.orders === 1 ? 'is' : 'are'} changed to ${esc(plan.to.name)}, for the same amounts.</li>` : ''}${plan.marks.map(u => `<li>${esc(u.name)} was not marked as an area. It becomes “${esc(AREA[K.kindOf(u)])}” with ${Math.max(2, u.decimals || 0)} decimal places.</li>`).join('')}${mats && list.length === plan.products.length ? `<li>${U.plural(mats, 'raw material')} ${mats === 1 ? 'stays' : 'stay'} in ${esc(plan.from.name)}.</li>` : ''}</ul>`;
      if (ok) ok.disabled = !!problem;
    }
    draw();
    const done = await ui.dialog({ title: 'Convert area units', width: 1080, body, form, saveLabel: 'Convert', discardLabel: 'Cancel', ready: el => { ok = ui.$('[data-ok]', el); ok.disabled = !rows().length; }, onSave: async () => {
      const list = rows(), { from, to, products } = plan, materials = list.length > products.length, what = usedBy({ products: products.length, materials: list.length - products.length }), value = can('products.costView') ? ` Stock value: ${F.money(U.sum(list, x => x.v0))} before, ${F.money(U.sum(list, x => x.v1))} after.` : '';
      if (!await ui.confirm({ title: `Convert ${what.replace(', ', ' and ')} from ${from.name} to ${to.name}?`, message: `Quantities, purchase prices, selling prices and MRP are all converted in one step.${value} You can convert back later.`, ok: 'Convert', cancel: 'Go back' })) return false;
      ok.textContent = 'Converting…';
      try { const r = await K.convert({ from: from.id, to: to.id, materials, expect: { products: products.length, materials: list.length - products.length } }); return Object.assign(r, { from, to }); } catch (e) { draw(); throw e; } finally { ok.textContent = 'Convert'; }
    } });
    if (done) { ui.toast(`${usedBy(done).replace(', ', ' and ')} converted from ${done.from.name} to ${done.to.name}`, 'ok'); E.router.refresh(); }
  }

  for (const kind of Object.keys(TITLES)) {
    const [title, one] = TITLES[kind];
    E.route(`masters/${kind}`, root => {
      let q = '', st = '';
      E.page({ title, sub: kind === 'units' ? '' : 'Renaming one updates the Product Master. Past bills keep the old name.', refresh: () => table.draw(), tabs: Object.entries(TITLES).map(([k, t]) => ({ label: t[0], href: `#/masters/${k}`, on: k === kind })),
        actions: can('masters.edit') ? [kind === 'units' && can('inventory.adjust') && can('products.costEdit') && { label: 'Convert area units', onClick: convert }, { id: 'add', label: `Add ${one}`, primary: true, onClick: () => edit(kind) }] : [] });
      const bar = ui.node('<div class="toolbar"><i data-slot="q"></i><i data-slot="s"></i></div>');
      ui.fill(bar, { q: ui.search({ placeholder: `Search ${title.toLowerCase()}`, onChange: v => { q = U.key(v); table.reset(); } }), s: ui.combo({ label: 'Status', strict: true, clear: false, value: '', options: [{ value: '', label: 'Active and inactive' }, { value: 'a', label: 'Active' }, { value: 'i', label: 'Inactive' }], onChange: v => { st = v; table.reset(); } }) });
      const count = x => E.masters.usage(kind, x.id).length;
      const table = ui.table({ id: 'm-' + kind, rows: () => E.masters.all(kind).filter(x => (!q || U.key(x.name).includes(q)) && (!st || x.active === (st === 'a'))), onOpen: x => E.router.go(`#/masters/${kind}/${x.id}`),
        columns: [{ key: 'name', label: 'Name' }, kind === 'categories' && { key: 'taxRateId', label: 'GST rate', width: 180, text: x => rateName(x.taxRateId) }, kind === 'categories' && { key: 'hsn', label: 'HSN code', width: 110 }, kind === 'units' && { key: 'decimals', label: 'Decimal places', width: 130, num: true }, kind === 'units' && { key: 'area', label: 'Measured as', width: 190, sort: x => AREA[x.area || ''], html: x => `${AREA[x.area || '']}${!x.area && E.units.kindOf(x) ? `<small>The name means ${E.units.KINDS[E.units.kindOf(x)]}</small>` : ''}` }, { key: 'used', label: 'Products', num: true, width: 100, sort: count, text: x => F.num(count(x)) }, kind === 'units' && E.settings.moduleOn('materials') && { key: 'mats', label: 'Raw materials', num: true, width: 120, sort: x => inUse(x.id).materials, text: x => F.num(inUse(x.id).materials) },
          { key: 'active', label: 'Status', width: 100, sort: x => +x.active, html: x => ui.pill(x.active ? ['Active', 'ok'] : ['Inactive', '']) }, can('masters.edit') && { key: 'b', label: '', width: 190, sortable: false, html: x => `<div class="row-btns"><button type="button" class="btn sm" data-edit="${x.id}">Edit</button><button type="button" class="btn sm" data-flip="${x.id}">${x.active ? 'Deactivate' : 'Activate'}</button></div>` }].filter(Boolean),
        empty: ui.empty(`No ${title.toLowerCase()} yet`, `They are added here, or while importing and adding products.`) });
      table.el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.edit) edit(kind, E.data.get(kind, b.dataset.edit)); if (b.dataset.flip) { const x = E.data.get(kind, b.dataset.flip); ui.run(async () => { await E.masters.setActive(kind, x.id, !x.active); ui.toast(`${x.name} is now ${x.active ? 'inactive' : 'active'}`, 'ok'); table.draw(); }, { button: b }); } });
      root.append(bar, table.el);
    }, { perm: 'masters.view', nav: 'masters' });

    E.route(`masters/${kind}/:id`, (root, { id }) => {
      const x = E.data.get(kind, id); if (!x) throw new E.AppError('This record no longer exists.');
      const items = E.masters.usage(kind, id);
      E.page({ title: x.name, back: `#/masters/${kind}`, refresh: () => E.router.refresh(), actions: can('masters.edit') ? [{ id: 'edit', label: 'Edit', primary: true, onClick: () => edit(kind, x) }] : [] });
      root.append(ui.node(`<section class="panel"><div class="pad">${ui.facts([['Status', ui.pill(x.active ? ['Active', 'ok'] : ['Inactive', '']), true], kind === 'categories' && ['GST rate', rateName(x.taxRateId)], kind === 'categories' && ['HSN code', x.hsn], kind === 'units' && ['Decimal places', x.decimals], kind === 'units' && ['Measured as', AREA[x.area || '']], ['Products', F.num(items.length)], ['Low or out of stock', F.num(items.filter(p => E.stock.statusOf(p) !== 'ok').length)]])}</div></section>`));
      root.append(ui.table({ rows: () => items, onOpen: p => E.router.go(`#/products/${p.id}`), columns: [{ key: 'name', label: 'Product' }, { key: 'code', label: 'Code', width: 140 }, { key: 'rack', label: 'Rack', width: 84 }, { key: 'quantity', label: 'In stock', num: true, width: 130, text: p => `${F.qty(p.quantity)} ${p.unit}` }, { key: 'mrp', label: 'MRP', num: true, width: 110, text: p => F.amount(p.mrp) }], empty: ui.empty('Not used yet', `No product uses this ${esc(one)}.`) }).el);
    }, { perm: 'masters.view', nav: 'masters' });
  }
})(window.ERP);
