/* Form builder and data table. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc;

  /**
   * fields: [{ name, label, type, value, hint, required, span, options, strict, disabled, placeholder, rows, max, onChange, unit, buttons }]
   * type: text (default), num, area, password, check, combo, measure, size, date, static, heading
   * unit: for type size, 'in' shows the fractions. buttons: [{ label, icon, title, onClick }] beside a text field.
   */
  ui.form = (fields, { cols = 2 } = {}) => {
    const el = ui.node(`<div class="form" style="--cols:${cols}"></div>`), parts = {}; let touched = false;
    for (const f of fields.filter(Boolean)) {
      if (f.type === 'heading') { el.append(ui.node(`<h3 class="form-h">${esc(f.label)}</h3>`)); continue; }
      const id = 'f' + U.uid(), changed = v => { touched = true; if (f.onChange) f.onChange(v); };
      const wrap = ui.node(`<div class="f ${f.type === 'check' ? 'check' : ''}" data-field="${f.name}" style="--span:${f.span || 1}"></div>`);
      let get, set, focus, ctl = null;
      if (f.type === 'check') {
        wrap.innerHTML = `<label><input type="checkbox" name="${f.name}" ${f.value ? 'checked' : ''} ${f.disabled ? 'disabled' : ''}><span>${esc(f.label)}</span></label>`;
        const i = ui.$('input', wrap); get = () => i.checked; set = v => { i.checked = !!v; }; focus = () => i.focus(); i.onchange = () => changed(i.checked);
      } else {
        wrap.innerHTML = `<label for="${id}">${esc(f.label)}${f.required ? ' <em title="Required">*</em>' : ''}</label>`;
        if (f.type === 'combo' || f.type === 'date') {
          const c = (f.type === 'combo' ? ui.combo : ui.date)(Object.assign({}, f, { label: undefined, onChange: changed }));
          c.input.id = id; c.input.addEventListener('input', () => { touched = true; }); wrap.append(c.el);
          get = () => c.value; set = v => c.set(v); focus = () => c.focus();
        } else if (f.type === 'measure') {
          const m = ui.measure({ value: f.value ?? '', onChange: changed }); wrap.append(m.el);
          ui.$('label', wrap).onclick = e => { e.preventDefault(); m.focus(); };
          get = () => m.value; set = v => m.set(v ?? ''); focus = () => m.focus();
        } else if (f.type === 'size') {
          ctl = ui.size({ value: f.value ?? '', unit: f.unit || 'in', label: f.label, onChange: changed }); ctl.input.id = id; wrap.append(ctl.el);
          get = () => ctl.value; set = v => ctl.set(v ?? ''); focus = () => ctl.input.focus();
        } else if (f.type === 'static') {
          wrap.append(ui.node(`<div class="static">${f.html || esc(f.value ?? '-')}</div>`)); get = () => f.value; set = () => {}; focus = () => {};
        } else {
          const i = f.type === 'area' ? ui.node(`<textarea rows="${f.rows || 3}"></textarea>`) : ui.node(`<input type="${f.type === 'password' ? 'password' : 'text'}" ${f.type === 'num' ? 'inputmode="decimal" class="num"' : ''}>`);
          i.id = id; i.name = f.name; i.autocomplete = f.type === 'password' ? 'new-password' : 'off'; i.value = f.value ?? ''; i.placeholder = f.placeholder || ''; i.disabled = !!f.disabled; i.dir = f.type === 'num' ? 'ltr' : 'auto';
          if (f.buttons && f.buttons.some(Boolean)) {
            const row = ui.node('<div class="with-btn"></div>'); row.append(i); wrap.append(row);
            for (const b of f.buttons.filter(Boolean)) { const x = ui.node(`<button type="button" class="btn ${b.icon ? 'icon' : ''}" title="${esc(b.title || b.label)}" aria-label="${esc(b.title || b.label)}">${b.icon ? ui.icon(b.icon) : esc(b.label)}</button>`); x.onclick = () => b.onClick(x); row.append(x); }
          } else wrap.append(i);
          i.oninput = () => changed(i.value); get = () => i.value; set = v => { i.value = v ?? ''; }; focus = () => i.focus();
        }
      }
      if (f.hint) wrap.append(ui.node(`<p class="hint">${esc(f.hint)}</p>`));
      wrap.append(ui.node('<p class="err" role="alert"></p>'));
      parts[f.name] = { wrap, get, set, focus, ctl }; el.append(wrap);
    }
    const names = Object.keys(parts);
    return {
      el, input: n => ui.$('input,textarea', parts[n].wrap), part: n => parts[n].wrap, ctl: n => parts[n].ctl,
      read: () => Object.fromEntries(names.map(n => [n, parts[n].get()])), set: (n, v) => parts[n].set(v), get: n => parts[n].get(), show: (n, on) => { parts[n].wrap.hidden = !on; }, focus: n => parts[n].focus(),
      errors(map) {
        for (const n of names) { const m = (map || {})[n]; ui.$('.err', parts[n].wrap).textContent = m || ''; parts[n].wrap.classList.toggle('has-err', !!m); }
        const first = map && names.find(n => map[n]); if (first) parts[first].focus();
      },
      dirty: () => touched, clean: () => { touched = false; }, touch: () => { touched = true; },
    };
  };

  const remembered = {};
  /**
   * columns: [{ key, label, num, width, text(row), html(row, position), sort(row), cls }]. position counts from 0 in the order shown, across pages.
   * rows: function returning the rows to show.
   * mode: 'open' (click opens the row) or 'select' (click selects, double-click or Enter opens).
   */
  ui.table = ({ id, columns, rows, sort = null, pageSize = 50, mode = 'open', onOpen, onSelect, empty, totals, sheet = false, rowClass, grow = true, pager = true }) => {
    const st = (id && remembered[id]) || { sort, page: 0, size: pageSize }; if (id) remembered[id] = st;
    const el = ui.node(`<div class="grid ${sheet ? 'sheet' : ''} ${grow ? 'grow' : ''}"><div class="grid-scroll" tabindex="0" role="region" aria-label="Table"><table style="--min:${Math.round(U.sum(columns, c => c.width || 170) * (columns.every(c => c.width) ? 0.85 : 1))}px"><colgroup>${columns.map(c => `<col ${c.width ? `style="width:${c.width}px"` : ''}>`).join('')}</colgroup><thead><tr></tr></thead><tbody></tbody><tfoot></tfoot></table></div><div class="pager"></div></div>`);
    const body = ui.$('tbody', el), head = ui.$('thead tr', el), scroll = ui.$('.grid-scroll', el);
    let data = [], page = [], sel = null;
    const text = (c, r) => (c.text ? c.text(r) : r[c.key]), blank = x => x === '' || x === null || x === undefined;
    const order = list => {
      const c = st.sort && columns.find(x => x.key === st.sort.key); if (!c) return list;
      const v = c.sort || (r => (r[c.key] !== undefined ? r[c.key] : text(c, r))), dir = st.sort.dir === 'desc' ? -1 : 1;
      return list.map(r => [v(r), r]).sort(([x], [y]) => (blank(x) || blank(y) ? blank(x) - blank(y) : dir * (typeof x === 'number' && typeof y === 'number' ? x - y : U.natural(String(x), String(y))))).map(x => x[1]);
    };
    const size = ui.combo({ label: 'Rows per page', value: st.size, strict: true, clear: false, options: [25, 50, 100, 250].map(n => ({ value: n, label: `${n} rows` })), onChange: v => { st.size = v; st.page = 0; draw(); } });

    function draw() {
      data = order(rows());
      const pages = pager ? Math.max(1, Math.ceil(data.length / st.size)) : 1; st.page = Math.min(st.page, pages - 1);
      page = pager ? data.slice(st.page * st.size, (st.page + 1) * st.size) : data;
      if (sel && !page.some(r => r.id === sel)) { sel = null; if (onSelect) onSelect(null); }
      head.innerHTML = columns.map(c => {
        const on = st.sort && st.sort.key === c.key;
        return `<th class="${c.num ? 'num' : ''} ${c.cls || ''}" ${on ? `aria-sort="${st.sort.dir === 'desc' ? 'descending' : 'ascending'}"` : ''}>${c.label && c.sortable !== false ? `<button type="button" data-sort="${c.key}">${esc(c.label)}<span class="arrow" aria-hidden="true">${on ? (st.sort.dir === 'desc' ? '▼' : '▲') : ''}</span></button>` : esc(c.label || '')}</th>`;
      }).join('');
      const from = pager ? st.page * st.size : 0;
      body.innerHTML = page.map((r, i) => `<tr data-id="${esc(r.id)}" class="${r.id === sel ? 'sel' : ''} ${onOpen ? 'click' : ''} ${rowClass ? rowClass(r) : ''}" ${mode === 'select' ? `aria-selected="${r.id === sel}"` : ''}>${columns.map(c => `<td class="${c.num ? 'num' : ''} ${c.cls || ''}" ${c.num || c.html ? '' : 'dir="auto"'}>${c.html ? c.html(r, from + i) : esc(text(c, r))}</td>`).join('')}</tr>`).join('')
        || `<tr class="none"><td colspan="${columns.length}">${(typeof empty === 'function' ? empty() : empty) || ui.empty('Nothing to show', 'Change the filters to see more.')}</td></tr>`;
      const t = totals && data.length ? totals(data) : null;
      ui.$('tfoot', el).innerHTML = t ? `<tr>${columns.map((c, i) => `<td class="${c.num ? 'num' : ''} ${c.cls || ''}">${t[c.key] !== undefined ? esc(t[c.key]) : i === 0 ? 'Total' : ''}</td>`).join('')}</tr>` : '';
      const bar = ui.$('.pager', el); bar.hidden = !pager || !data.length;
      if (!bar.hidden) {
        bar.innerHTML = `<span>${E.fmt.num(st.page * st.size + 1)} to ${E.fmt.num(Math.min(data.length, (st.page + 1) * st.size))} of ${E.fmt.num(data.length)}</span><span class="gap"></span><i data-slot="size"></i><button type="button" class="btn icon" data-p="-1" aria-label="Previous page" ${st.page ? '' : 'disabled'}>${ui.icon('left')}</button><span>Page ${st.page + 1} of ${pages}</span><button type="button" class="btn icon" data-p="1" aria-label="Next page" ${st.page < pages - 1 ? '' : 'disabled'}>${ui.icon('right')}</button>`;
        ui.fill(bar, { size });
      }
    }
    const row = e => { const tr = e.target.closest('tbody tr[data-id]'); return tr && page.find(r => String(r.id) === tr.dataset.id); };
    const select = r => {
      sel = r ? r.id : null;
      ui.$$('tbody tr', el).forEach(tr => { const on = sel !== null && tr.dataset.id === String(sel); tr.classList.toggle('sel', on); if (mode === 'select') tr.setAttribute('aria-selected', on); });
      if (onSelect) onSelect(r || null);
    };
    el.addEventListener('click', e => {
      const s = e.target.closest('[data-sort]'), p = e.target.closest('[data-p]');
      if (s) { const k = s.dataset.sort; st.sort = { key: k, dir: st.sort && st.sort.key === k && st.sort.dir === 'asc' ? 'desc' : 'asc' }; st.page = 0; draw(); return; }
      if (p) { st.page += +p.dataset.p; draw(); scroll.scrollTop = 0; return; }
      if (e.target.closest('button,a,input,label')) return;
      const r = row(e); if (!r) return; if (mode === 'select') select(r); else if (onOpen) onOpen(r);
    });
    if (mode === 'select' && onOpen) el.addEventListener('dblclick', e => { const r = row(e); if (r && !e.target.closest('button,a,input')) onOpen(r); });
    scroll.addEventListener('keydown', e => {
      if (e.target !== scroll || !page.length) return;
      const i = page.findIndex(r => r.id === sel);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); select(page[Math.max(0, Math.min(page.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]); const tr = ui.$('tr.sel', body); if (tr) tr.scrollIntoView({ block: 'nearest' }); }
      if (e.key === 'Enter' && i >= 0 && onOpen) { e.preventDefault(); onOpen(page[i]); }
    });
    draw();
    return { el, draw, reset: () => { st.page = 0; draw(); }, get data() { return data; }, get selected() { return data.find(r => r.id === sel) || null; }, select };
  };

  /** Search box that waits for a short pause in typing. */
  ui.search = ({ placeholder, value = '', onChange }) => {
    const i = ui.node(`<input type="text" class="search" autocomplete="off" aria-label="${esc(placeholder)}" placeholder="${esc(placeholder)}">`); i.value = value;
    let t; i.oninput = () => { clearTimeout(t); t = setTimeout(() => onChange(i.value), 120); }; return i;
  };
})(window.ERP);
