/* App-drawn pick lists and calendar. They replace the browser's own popups everywhere.
 * Lists: type to filter, up/down, Enter, Esc. They stay on screen by flipping above the field,
 * follow right-to-left text, and accept free text unless the field has a fixed set of choices. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc;
  let shown = null, ids = 0;

  /** Puts `pop` next to `anchor` with a fixed position, above it when there is no room below. */
  function place(pop, anchor, minWidth) {
    const r = anchor.getBoundingClientRect(), gap = 4, vw = document.documentElement.clientWidth, vh = window.innerHeight, w = Math.min(vw - 16, Math.max(r.width, minWidth || 0));
    pop.style.width = w + 'px'; pop.style.maxHeight = 'none'; pop.dir = getComputedStyle(anchor).direction;
    const below = vh - r.bottom - gap - 8, above = r.top - gap - 8, h = pop.scrollHeight + 2, up = below < Math.min(h, 280) && above > below;
    pop.style.maxHeight = Math.max(96, Math.min(330, up ? above : below)) + 'px';
    pop.style.top = up ? 'auto' : r.bottom + gap + 'px'; pop.style.bottom = up ? vh - r.top + gap + 'px' : 'auto';
    pop.style.left = Math.max(8, Math.min(vw - w - 8, pop.dir === 'rtl' ? r.right - w : r.left)) + 'px'; pop.dataset.side = up ? 'top' : 'bottom';
  }
  function popup(pop, anchor, minWidth, onClose) {
    if (shown) shown();
    document.body.append(pop); place(pop, anchor, minWidth);
    const move = e => { if (e.type === 'scroll' && pop.contains(e.target)) return; if (!anchor.isConnected || anchor.getBoundingClientRect().bottom < 0) close(); else place(pop, anchor, minWidth); };
    const away = e => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
    const close = () => { if (shown !== close) return; shown = null; pop.remove(); removeEventListener('scroll', move, true); removeEventListener('resize', move); document.removeEventListener('pointerdown', away, true); onClose(); };
    addEventListener('scroll', move, true); addEventListener('resize', move); document.addEventListener('pointerdown', away, true);
    shown = close; return { close, place: () => place(pop, anchor, minWidth) };
  }

  /**
   * options: array (or function returning one) of strings or { value, label, hint?, search? }
   * strict: only listed values are accepted. Otherwise whatever is typed is kept.
   */
  ui.combo = ({ name = '', value = '', options = [], strict = false, placeholder = '', onChange, disabled = false, newLabel, minWidth, label, limit = 80, clear = true }) => {
    const id = 'cb' + (++ids);
    const el = ui.node(`<div class="combo"><input type="text" role="combobox" autocomplete="off" spellcheck="false" aria-expanded="false" aria-autocomplete="list" aria-controls="${id}" name="${esc(name)}" placeholder="${esc(placeholder)}" ${label ? `aria-label="${esc(label)}"` : ''} ${disabled ? 'disabled' : ''}><span class="combo-btn" aria-hidden="true">${ui.icon('down')}</span></div>`);
    const input = ui.$('input', el);
    const all = () => (typeof options === 'function' ? options() : options).map(o => (typeof o === 'object' ? o : { value: o, label: String(o) }));
    const labelOf = v => { const o = all().find(x => x.value === v); return o ? o.label : strict ? '' : String(v ?? ''); };
    let val = value, pop = null, box = null, items = [], at = -1, typed = false;
    input.value = labelOf(val);

    const mark = () => {
      ui.$$('.opt', box).forEach((o, i) => o.classList.toggle('on', i === at));
      const o = ui.$('.opt.on', box);
      if (o) { input.setAttribute('aria-activedescendant', o.id); o.scrollIntoView({ block: 'nearest' }); } else input.removeAttribute('aria-activedescendant');
    };
    const draw = () => {
      const q = typed ? U.key(input.value) : '', words = q.split(' ').filter(Boolean), list = all();
      let hits = words.length ? list.filter(o => { const s = U.key(`${o.label} ${o.hint || ''} ${o.search || ''}`); return words.every(w => s.includes(w)); }) : list;
      if (q) { const score = o => { const l = U.key(o.label); return l === q ? 0 : l.startsWith(q) ? 1 : 2; }; hits = hits.map((o, i) => [score(o), i, o]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2]); }
      items = hits.slice(0, limit);
      if (!strict && newLabel && q && !list.some(o => U.key(o.label) === q)) items.push({ value: U.clean(input.value), label: newLabel(U.clean(input.value)), fresh: true });
      at = typed ? (items.length && q ? 0 : -1) : items.findIndex(o => o.value === val);
      box.innerHTML = items.map((o, i) => `<div class="opt ${o.fresh ? 'fresh' : ''}" role="option" id="${id}-${i}" data-i="${i}" aria-selected="${o.value === val}" dir="auto"><span>${esc(o.label)}</span>${o.hint ? `<small>${esc(o.hint)}</small>` : ''}</div>`).join('')
        + (hits.length > limit ? `<div class="opt-note">${E.fmt.num(hits.length - limit)} more. Keep typing to narrow the list.</div>` : items.length ? '' : `<div class="opt-note">${strict ? 'No match' : q ? 'No match. Your text will be used.' : 'Nothing saved yet. Type to enter one.'}</div>`);
      mark();
    };
    const show = () => {
      if (pop || input.disabled) return;
      box = ui.node(`<div class="pop list" role="listbox" id="${id}"></div>`); draw();
      pop = popup(box, el, minWidth || 160, () => { pop = null; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); });
      input.setAttribute('aria-expanded', 'true'); mark();
      box.addEventListener('pointerdown', e => e.preventDefault());
      box.addEventListener('mousedown', e => e.preventDefault());        // keeps focus in the field
      box.addEventListener('click', e => { const o = e.target.closest('.opt'); if (o) pick(items[+o.dataset.i]); });
    };
    const set = (v, quiet) => { const changed = v !== val; val = v; typed = false; input.value = labelOf(v); if (changed && !quiet && onChange) onChange(v, all().find(o => o.value === v) || null); };
    const pick = o => { if (pop) pop.close(); set(o.value); };
    const commit = () => {
      if (!typed) { input.value = labelOf(val); return; }
      const t = U.clean(input.value), hit = all().find(o => U.key(o.label) === U.key(t));
      if (hit) set(hit.value); else if (!t) set(strict && !clear ? val : ''); else if (strict) set(val, true); else set(t);
    };
    input.addEventListener('click', () => { if (pop) { if (!typed) pop.close(); } else { input.select(); show(); } });
    ui.$('.combo-btn', el).addEventListener('mousedown', e => { e.preventDefault(); if (pop) pop.close(); else { input.focus(); show(); } });
    input.addEventListener('input', () => { typed = true; if (pop) { draw(); pop.place(); } else show(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); if (!pop) { show(); return; }
        if (items.length) { at = (at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + items.length) % items.length; mark(); }
      } else if (e.key === 'Enter') {
        if (pop) { e.preventDefault(); e.stopPropagation(); if (items[at]) pick(items[at]); else { commit(); if (pop) pop.close(); } } else if (typed) commit();
      } else if (e.key === 'Escape' && (pop || typed)) {
        e.preventDefault(); e.stopPropagation(); typed = false; input.value = labelOf(val); if (pop) pop.close();
      } else if (e.key === 'Tab') { if (pop && typed && strict && items[at]) pick(items[at]); else commit(); if (pop) pop.close(); }
    });
    input.addEventListener('blur', () => { commit(); if (pop) pop.close(); });
    return { el, input, get value() { if (typed) commit(); return val; }, set: (v, quiet = true) => set(v, quiet), focus: () => input.focus(), disable: on => { input.disabled = on; } };
  };

  /**
   * Measurement box: a row of sizes, each with its own unit, such as 20 sqft x 40 sqft. The units come from Settings and any other
   * can be typed. Sizes are added and removed with + and −. Typing or pasting "20sqft x 40sqft" into one size fills them all.
   */
  ui.measure = ({ value = '', onChange }) => {
    const cfg = E.settings.get('product'), MAX = 6, parts = [];
    const el = ui.node('<div class="measure" role="group" aria-label="Measurement"><span class="m-btns"><button type="button" class="btn icon sm" data-less aria-label="Remove the last size" title="Remove the last size">−</button><button type="button" class="btn icon sm" data-more aria-label="Add a size" title="Add a size">+</button></span></div>');
    const read = () => U.writeMeasure(parts.map(p => ({ n: p.input.value, u: p.unit.value }))), changed = () => onChange && onChange(read());
    const sync = () => { ui.$('[data-less]', el).disabled = parts.length < 2; ui.$('[data-more]', el).disabled = parts.length >= MAX; };
    function add({ n, u }) {
      const i = parts.length, box = ui.node(`<span class="m-part">${i ? '<span class="m-x" aria-hidden="true">x</span>' : ''}<input type="text" inputmode="decimal" class="num" dir="ltr" autocomplete="off" aria-label="Size ${i + 1}"><i data-slot="u"></i></span>`), input = ui.$('input', box);
      /* Choosing a unit also sets it for the sizes after it that are still blank. */
      const unit = ui.combo({ label: `Unit of size ${i + 1}`, placeholder: 'Unit', value: u, options: () => cfg.sizeUnits, minWidth: 110, onChange: v => { parts.slice(i + 1).filter(p => !U.clean(p.input.value)).forEach(p => p.unit.set(v)); changed(); } });
      input.value = n; input.oninput = changed; input.onchange = () => { if (spread(i)) changed(); };
      ui.fill(box, { u: unit }); ui.$('.m-btns', el).before(box); parts.push({ box, input, unit }); sync();
    }
    const drop = () => { parts.pop().box.remove(); sync(); };
    /** A size typed together with its unit, or several sizes typed at once, is spread over the boxes. */
    function spread(i) {
      const p = parts[i], typed = U.readMeasure(p.input.value); if (typed.length < 2 && !(typed[0] && typed[0].u)) return false;
      for (let k = typed.length - 1, u = p.unit.value; k >= 0; k--) u = typed[k].u = typed[k].u || u;
      typed.forEach((t, k) => { const q = parts[i + k]; if (q) { q.input.value = t.n; q.unit.set(t.u); } else add(t); }); return true;
    }
    const load = v => { const list = U.readMeasure(v); while (parts.length) drop(); while (list.length < cfg.sizeBoxes) list.push({ n: '', u: list.length ? list[list.length - 1].u : cfg.sizeUnits[0] || '' }); list.forEach(add); };
    el.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.more !== undefined) add({ n: '', u: parts[parts.length - 1].unit.value }); else drop();
      parts[parts.length - 1].input.focus(); changed();
    });
    load(value);
    return { el, get input() { return parts[0].input; }, get value() { for (let i = 0; i < parts.length; i++) spread(i); return read(); }, set: load, focus: () => parts[0].input.focus() };
  };

  /**
   * One side of a piece of glass: a number and, for inches, a list with the fractions ¼ ⅜ ½ ⅝ ¾ beside it. "24 3/8", "24⅜" and
   * "24.375" can also be typed; any other fraction stays in the first box. The value is text that U.parseSize reads.
   */
  ui.size = ({ value = '', unit = 'in', label = 'Size', onChange }) => {
    const el = ui.node(`<span class="size"><input type="text" inputmode="decimal" class="num" dir="ltr" autocomplete="off" aria-label="${esc(label)}"><i data-slot="f"></i></span>`), input = ui.$('input', el);
    const changed = () => onChange && onChange(api.value);
    const frac = ui.combo({ label: `${label}, fraction of an inch`, strict: true, clear: false, value: 0, minWidth: 76, options: [{ value: 0, label: '–' }, ...U.FRACTIONS.map(([g, n]) => ({ value: n, label: g, search: U.sizeText(n) }))], onChange: () => { split(); changed(); } });
    ui.fill(el, { f: frac });
    /** Moves a fraction that was typed into the list, when it is one of those offered. */
    const split = () => {
      if (unit !== 'in') return; const n = U.parseSize(input.value); if (n === null || Number.isNaN(n) || Number.isInteger(n)) return;
      const whole = Math.floor(n), hit = U.FRACTIONS.find(([, f]) => Math.abs(n - whole - f) < 1e-6); frac.set(hit ? hit[1] : 0); if (hit) input.value = whole ? String(whole) : '';
    };
    const api = {
      el, input,
      get value() {
        const n = U.parseSize(input.value), f = unit === 'in' ? +frac.value || 0 : 0; if (!f || Number.isNaN(n)) return input.value.trim();
        return U.sizeText(Number.isInteger(n ?? 0) ? (n || 0) + f : n);
      },
      set(v) { frac.set(0); const n = U.parseSize(v); input.value = typeof v === 'number' && !Number.isNaN(n) ? (unit === 'in' ? U.sizeText(v) : String(U.round(v, 4))) : v; split(); },
      disable(on) { input.disabled = on; frac.disable(on); },
      /** Only inches have fractions. Changing the unit keeps the number that was typed. */
      setUnit(u) { if (u === unit) return; const n = U.parseSize(api.value); unit = u; frac.el.hidden = u !== 'in'; frac.set(0); if (n !== null && !Number.isNaN(n)) api.set(n); },
    };
    input.oninput = changed; input.addEventListener('change', () => { split(); changed(); }); frac.el.hidden = unit !== 'in'; api.set(value); return api;
  };

  /** Date field with a typed value and an app-drawn calendar. Value is 'YYYY-MM-DD', '' or 'invalid'. */
  ui.date = ({ name = '', value = '', onChange, label, max, disabled }) => {
    const el = ui.node(`<div class="combo date"><input type="text" autocomplete="off" name="${esc(name)}" placeholder="${esc(E.settings.get('general').dateFormat)}" ${label ? `aria-label="${esc(label)}"` : ''} ${disabled ? 'disabled' : ''}><span class="combo-btn" aria-hidden="true">${ui.icon('calendar')}</span></div>`);
    const input = ui.$('input', el); let val = value, pop = null, cur = '', box;
    input.value = E.fmt.date(val);
    const set = (v, quiet) => { const ch = v !== val; val = v; input.value = E.fmt.date(v); input.classList.remove('bad'); if (ch && !quiet && onChange) onChange(v); };
    const commit = () => { const v = E.fmt.parseDate(input.value); if (v === null || (max && v > max)) { input.classList.add('bad'); val = 'invalid'; } else set(v); };
    const draw = () => {
      const d = U.fromIso(cur), y = d.getFullYear(), m = d.getMonth(), first = new Date(y, m, 1).getDay(), n = new Date(y, m + 1, 0).getDate(), today = U.isoDate();
      const cell = i => { const iso = U.isoDate(new Date(y, m, i).getTime()); return `<button type="button" tabindex="-1" data-d="${iso}" class="${iso === cur ? 'on' : ''} ${iso === today ? 'today' : ''}" ${max && iso > max ? 'disabled' : ''}>${i}</button>`; };
      box.innerHTML = `<div class="cal-h"><button type="button" class="btn icon" tabindex="-1" data-m="-1" aria-label="Previous month">${ui.icon('left')}</button><b>${E.fmt.MONTHS[m]} ${y}</b><button type="button" class="btn icon" tabindex="-1" data-m="1" aria-label="Next month">${ui.icon('right')}</button></div>
        <div class="cal-g">${['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(x => `<span>${x}</span>`).join('')}${'<i></i>'.repeat(first)}${Array.from({ length: n }, (_, i) => cell(i + 1)).join('')}</div>`;
    };
    const show = () => {
      if (pop || input.disabled) return;
      const typed = E.fmt.parseDate(input.value); cur = typed || (max && U.isoDate() > max ? max : U.isoDate()); box = ui.node('<div class="pop cal"></div>'); draw();
      pop = popup(box, el, 252, () => { pop = null; });
      box.addEventListener('mousedown', e => e.preventDefault());
      box.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.m) { const d = U.fromIso(cur); d.setDate(1); d.setMonth(d.getMonth() + +b.dataset.m); cur = U.isoDate(d.getTime()); draw(); } else { pop.close(); set(b.dataset.d); }
      });
    };
    input.addEventListener('click', show);
    ui.$('.combo-btn', el).addEventListener('mousedown', e => { e.preventDefault(); if (pop) pop.close(); else { input.focus(); show(); } });
    input.addEventListener('input', () => { if (pop) pop.close(); });
    input.addEventListener('keydown', e => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (e.key === 'ArrowDown' && !pop) { e.preventDefault(); show(); }
      else if (pop && step) { e.preventDefault(); const n = U.addDays(cur, step); if (!max || n <= max) cur = n; draw(); }
      else if (pop && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const v = cur; pop.close(); set(v); }
      else if (pop && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.close(); }
    });
    input.addEventListener('blur', () => { commit(); if (pop) pop.close(); });
    return { el, input, get value() { if (input.value !== E.fmt.date(val)) commit(); return val; }, set: (v, quiet = true) => set(v, quiet), focus: () => input.focus() };
  };

  /** Period filter: ready-made periods plus two date fields. */
  ui.period = ({ value = 'month', onChange }) => {
    const t = () => U.isoDate(), monthStart = () => t().slice(0, 8) + '01';
    const P = {
      today: ['Today', () => [t(), t()]], yesterday: ['Yesterday', () => [U.addDays(t(), -1), U.addDays(t(), -1)]], week: ['Last 7 days', () => [U.addDays(t(), -6), t()]], month: ['This month', () => [monthStart(), t()]],
      last: ['Last month', () => { const e = U.addDays(monthStart(), -1); return [e.slice(0, 8) + '01', e]; }], fy: ['This financial year', () => [E.fy.startOf(), t()]], all: ['All dates', () => ['', '']], custom: ['Custom dates', null],
    };
    let [from, to] = P[value][1]();
    const el = ui.node('<div class="period"><i data-slot="p"></i><i data-slot="f"></i><span class="muted">to</span><i data-slot="t"></i></div>'), ok = v => (U.validIso(v) ? v : '');
    const api = { el, get from() { return ok(from); }, get to() { return ok(to); }, get text() { return this.from || this.to ? `${E.fmt.date(this.from) || 'Start'} to ${E.fmt.date(this.to) || 'today'}` : 'All dates'; } };
    const changed = () => onChange && onChange(api);
    const f = ui.date({ label: 'From date', value: from, onChange: v => { from = v; p.set('custom'); changed(); } }), g = ui.date({ label: 'To date', value: to, onChange: v => { to = v; p.set('custom'); changed(); } });
    const p = ui.combo({ label: 'Period', value, strict: true, clear: false, options: Object.entries(P).map(([k, x]) => ({ value: k, label: x[0] })), onChange: v => { if (!P[v][1]) { f.focus(); return; } [from, to] = P[v][1](); f.set(from); g.set(to); changed(); } });
    ui.fill(el, { p, f, t: g });
    return api;
  };
})(window.ERP);
