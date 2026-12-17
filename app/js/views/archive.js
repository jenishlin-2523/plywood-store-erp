/* Archive: setting old, finished records aside, looking at them and bringing them back. Nothing is ever deleted from here. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, F = E.fmt, can = p => E.auth.can(p), A = E.archive;

  /**
   * "Show archived" tick for a list. Archived records stay out of daily lists until it is ticked. The tick is there only for
   * people who may see the archive, and only when the list has archived records.
   */
  E.views.archived = (store, onChange) => {
    const n = can('archive.view') ? E.data.list(store).filter(r => r.archivedAt).length : 0; let on = false;
    const el = ui.node(`<label class="tick" ${n ? '' : 'hidden'}><input type="checkbox"> Show archived (${F.num(n)})</label>`); ui.$('input', el).onchange = e => { on = e.target.checked; onChange(); };
    return { el, shows: r => on || !r.archivedAt };
  };
  async function bringBack(store, r) {
    if (!await ui.confirm({ title: `Bring back ${r.no}?`, message: 'It shows in the daily lists again. If it is still old enough, the next archiving sets it aside once more.', ok: 'Bring back' })) return;
    ui.run(async () => { await A.bringBack(store, r.id); ui.toast(`${r.no} is back in the daily lists`, 'ok'); E.router.refresh(); });
  }
  /** A line on the page of an archived document, or null. */
  E.views.archivedNote = (store, r) => {
    if (!r.archivedAt) return null; const el = ui.node(`<p class="note" data-archived>Archived on ${F.date(U.isoDate(r.archivedAt))} by ${esc(r.archivedBy)}. It is complete and still counts in reports.${can('archive.manage') ? ' <button type="button" class="btn sm">Bring back</button>' : ''}</p>`);
    const b = ui.$('button', el); if (b) b.onclick = () => bringBack(store, r); return el;
  };

  E.route('archive', root => {
    const months = +E.settings.get('archive').months || 3, limit = A.cutoff(), list = A.preview(), ready = U.sum(list, x => x.ready), f = { k: '', q: '' }, manage = can('archive.manage');
    const run = async b => {
      if (!await ui.confirm({ title: `Archive ${U.plural(ready, 'record')}?`, message: `Finished records dated before ${F.date(limit)} are set aside. Nothing is deleted: they stay complete, still count in reports, and can be brought back one by one.`, ok: 'Archive now' })) return;
      ui.run(async () => { const n = await A.run(); ui.toast(`${U.plural(n, 'record')} archived`, 'ok'); E.router.refresh(); }, { button: b });
    };
    E.page({ title: 'Archive', sub: `Finished records older than ${U.plural(months, 'month')}, dated before ${F.date(limit)}`, refresh: () => E.router.refresh(), actions: [can('settings.edit') && { id: 'set', label: 'Archive settings', href: '#/settings/archive' }, manage && { id: 'run', label: ready ? `Archive ${U.plural(ready, 'record')}` : 'Archive now', primary: true, disabled: !ready, onClick: run }] });
    root.append(ui.node(`<section class="panel lines"><table><thead><tr><th>Records</th><th class="num">Ready to archive</th><th>Oldest</th><th class="num">Old but still open</th><th class="num">Archived</th></tr></thead><tbody>${list.map(x => `<tr><td>${esc(x.label)}</td><td class="num">${F.num(x.ready)}</td><td>${F.date(x.oldest)}</td><td class="num">${F.num(x.open)}</td><td class="num">${F.num(x.archived)}</td></tr>`).join('')}</tbody></table></section>`),
      ui.node('<p class="muted">Records that are still open, such as an unpaid bill, are never archived. Stock movements and the audit log always stay where they are. No record is deleted.</p>'), ui.node('<h2>Archived records</h2>'));
    const period = ui.period({ value: 'all', onChange: () => table.reset() }), bar = ui.node('<div class="toolbar"><i data-slot="k"></i><i data-slot="p"></i><i data-slot="q"></i></div>');
    ui.fill(bar, { p: period, k: ui.combo({ label: 'Kind of record', strict: true, clear: false, value: '', options: [{ value: '', label: 'All records' }, ...Object.entries(A.KINDS).map(([value, k]) => ({ value, label: k.label }))], onChange: v => { f.k = v; table.reset(); } }), q: ui.search({ placeholder: 'Search number or name', onChange: v => { f.q = U.key(v); table.reset(); } }) });
    const table = ui.table({ rows: () => A.list().filter(r => (!f.k || r.store === f.k) && E.views.inPeriod(period, r.date) && (!f.q || `${r.no} ${r.who}`.toLowerCase().includes(f.q))), sort: { key: 'date', dir: 'desc' }, onOpen: r => { if (r.href) E.router.go(r.href); }, columns: [{ key: 'label', label: 'Record', width: 160 }, { key: 'no', label: 'Number', width: 120 }, { key: 'date', label: 'Date', width: 120, text: r => F.date(r.date) }, { key: 'who', label: 'Name' }, { key: 'total', label: 'Amount', num: true, width: 130, text: r => (r.total === null ? '' : F.money(r.total)) }, { key: 'at', label: 'Archived on', width: 130, text: r => F.date(U.isoDate(r.at)) }, { key: 'by', label: 'By', width: 140 }, manage && { key: 'x', label: '', width: 130, sortable: false, html: r => `<div class="row-btns"><button type="button" class="btn sm" data-back="${esc(r.id)}">Bring back</button></div>` }].filter(Boolean), empty: () => (A.list().length ? ui.empty('Nothing matches', 'Change the filters.') : ui.empty('Nothing is archived yet', `Finished records can be set aside once they are ${U.plural(months, 'month')} old.`)) });
    table.el.addEventListener('click', e => { const b = e.target.closest('[data-back]'); if (b) { const r = A.list().find(x => x.id === b.dataset.back); bringBack(r.store, r.rec); } });
    root.append(bar, table.el);
  }, { perm: 'archive.view', nav: 'archive' });
})(window.ERP);
