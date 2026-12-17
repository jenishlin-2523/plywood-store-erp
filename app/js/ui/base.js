/* DOM helpers, icons, messages and dialogs. The app never uses alert(), confirm(), <select> or <datalist>. */
'use strict';
(function (E) {
  const esc = E.util.esc, ui = E.ui = {};
  const $ = ui.$ = (q, el = document) => el.querySelector(q);
  ui.$$ = (q, el = document) => [...el.querySelectorAll(q)];
  ui.node = html => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  /** Replaces <i data-slot="name"> inside root with a live element. */
  ui.fill = (root, map) => { for (const [k, el] of Object.entries(map)) { const s = $(`[data-slot="${k}"]`, root); if (s && el) s.replaceWith(el.el || el); } return root; };

  const ICONS = {
    dashboard: '<path d="M4 13h7V4H4zM13 20h7v-9h-7zM4 20h7v-4H4zM13 8h7V4h-7z"/>',
    bill: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
    sales: '<path d="M4 20h16M6 16V9M11 16V5M16 16v-5"/>',
    customer: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.6-4 3.4-6 7-6s6.4 2 7 6"/>',
    product: '<path d="M4 5h16v14H4zM4 10h16M10 10v9"/>',
    stock: '<path d="M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8"/>',
    rack: '<path d="M5 3v18M19 3v18M5 8h14M5 14h14M5 19h14M8 8V5M12 8V5M9 14v-3M15 14v-3"/>',
    purchase: '<path d="M3 7h11v9H3zM14 10h4l3 3v3h-7"/><circle cx="7" cy="17.500" r="1.800"/><circle cx="17" cy="17.500" r="1.800"/>',
    supplier: '<path d="M4 20V9l8-5 8 5v11zM9 20v-6h6v6"/>',
    material: '<path d="M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4"/>',
    production: '<path d="M3 20V10l6 4v-4l6 4V5h5v15zM7 17h2M12 17h2"/>',
    money: '<path d="M3 6h18v12H3zM6 9v.01M18 15v.01"/><circle cx="12" cy="12" r="3"/>',
    report: '<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/>',
    tag: '<path d="M4 4h8l8 8-8 8-8-8zM8 8v.01"/>',
    log: '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3 2"/>',
    settings: '<path d="M4 7h9M18 7h2M4 17h2M11 17h9"/><circle cx="15.500" cy="7" r="2.500"/><circle cx="8.500" cy="17" r="2.500"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    down: '<path d="M6 9l6 6 6-6"/>', left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
    calendar: '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>',
    scan: '<path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M8 9v6M11 9v6M13.500 9v6M16 9v6"/>',
    out: '<path d="M14 4h5v16h-5M4 12h11M11 8l4 4-4 4"/>',
    camera: '<path d="M4 8h4l1.500-2.500h5L16 8h4v11H4z"/><circle cx="12" cy="13" r="3.500"/>',
    glass: '<path d="M4 4h16v16H4zM4 14h9M13 4v16M13 9h7"/>',
    rough: '<path d="M5 3h14v18H5zM9 8h6M9 12h6M9 16h3"/>',
    eye: '<path d="M2.500 12c2-4 5.500-6.500 9.500-6.500s7.500 2.500 9.500 6.500c-2 4-5.500 6.500-9.500 6.500s-7.500-2.500-9.500-6.500z"/><circle cx="12" cy="12" r="3"/>',
    pencil: '<path d="M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19zM13.500 7l3.500 3.500"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    archive: '<path d="M3 5h18v4H3zM5 9v10h14V9M10 13h4"/>',
  };
  ui.icon = n => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  ui.pill = ([text, tone]) => `<span class="pill ${tone || ''}">${esc(text)}</span>`;
  ui.rack = r => (r ? `<span class="rack" title="Staff only. Not printed on customer bills.">Rack <b>${esc(r)}</b></span>` : '<span class="rack none">No rack</span>');
  ui.stockPill = p => ui.pill({ ok: ['In stock', 'ok'], low: ['Low', 'warn'], out: ['Out of stock', 'bad'] }[E.stock.statusOf(p)]);

  /* ---------- tooltips ---------- */
  /** Small icon button. Its name shows as a tooltip for the mouse and the keyboard, and is read out to screen readers. */
  ui.iconButton = (icon, label, attr, tone = '') => `<button type="button" class="btn icon sm ${tone}" data-hint="${esc(label)}" aria-label="${esc(label)}" ${attr}>${ui.icon(icon)}</button>`;
  let hint = null; const hideHint = () => { if (hint) hint.remove(); hint = null; };
  const showHint = e => {
    const t = e.target.closest && e.target.closest('[data-hint]'); hideHint(); if (!t || (e.type === 'focusin' && !t.matches(':focus-visible'))) return;
    hint = ui.node('<div class="tip"></div>'); hint.textContent = t.dataset.hint; document.body.append(hint); const r = t.getBoundingClientRect(), up = r.top - hint.offsetHeight - 6;
    hint.style.left = `${Math.max(6, Math.min(innerWidth - hint.offsetWidth - 6, r.left + r.width / 2 - hint.offsetWidth / 2))}px`; hint.style.top = `${up > 6 ? up : r.bottom + 6}px`;
  };
  for (const n of ['mouseover', 'focusin']) document.addEventListener(n, showHint); for (const n of ['focusout', 'click', 'scroll', 'keydown']) document.addEventListener(n, hideHint, true); addEventListener('hashchange', hideHint);

  /* ---------- messages ---------- */
  let timer;
  ui.toast = (msg, tone = '') => { const t = $('#toast'); t.textContent = msg; t.className = 'toast ' + tone; t.hidden = false; clearTimeout(timer); timer = setTimeout(() => { t.hidden = true; }, tone === 'bad' ? 6000 : 3000); };
  /** Runs a save. Shows problems next to the fields when possible, and locks the button so nothing is saved twice. */
  ui.run = async (fn, { form, button } = {}) => {
    if (button && button.disabled) return undefined;
    if (button) button.disabled = true;
    if (form) form.errors(null);
    try { return (await fn()) ?? true; } catch (e) {
      if (!(e instanceof E.AppError)) console.error(e);
      if (form && e.fields) form.errors(e.fields);
      ui.toast(e instanceof E.AppError ? e.message : 'Something went wrong, so nothing was saved. Reload the page and try again.', 'bad');
      return undefined;
    } finally { if (button && button.isConnected) button.disabled = false; }
  };

  /* ---------- dialogs ---------- */
  const open = [];
  function mount(el, back) {
    document.body.append(el); open.push(el);
    return () => { open.splice(open.indexOf(el), 1); el.remove(); if (back && back.isConnected) back.focus(); E.emit('dialog:closed'); };
  }
  function trap(e, el) {
    const f = ui.$$('button:not([disabled]),input:not([disabled]),textarea:not([disabled]),a[href]', el).filter(x => x.offsetParent !== null); if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
  /**
   * Entry dialog. Save and Discard sit in its header.
   * onSave may return false to stay open. Resolves with the save result, or null if discarded.
   */
  ui.dialog = ({ title, body, width = 560, saveLabel = 'Save', discardLabel = 'Discard', onSave, form, ready }) => new Promise(resolve => {
    const el = ui.node(`<div class="modal"><section class="dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}" style="width:min(${width}px,100%)">
      <header><h2>${esc(title)}</h2><button type="button" class="btn" data-x>${onSave ? esc(discardLabel) : 'Close'}</button>${onSave ? `<button type="button" class="btn primary" data-ok>${esc(saveLabel)}</button>` : ''}</header><div class="dialog-body"></div></section></div>`);
    const box = $('.dialog-body', el); if (typeof body === 'string') box.innerHTML = body; else box.append(body.el || body);
    const unmount = mount(el, document.activeElement), close = v => { if (el.isConnected) { unmount(); resolve(v); } };
    const save = () => ui.run(async () => { const r = await onSave(); if (r !== false) close(r ?? true); }, { form, button: $('[data-ok]', el) });
    el.addEventListener('click', e => { if (e.target.closest('[data-x]')) close(null); else if (e.target.closest('[data-ok]')) save(); });
    el.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && onSave && e.target.matches('input') && !e.defaultPrevented) { e.preventDefault(); save(); }
      if (e.key === 'Tab') trap(e, el);
    });
    if (ready) ready(el, close);
    const first = [...el.querySelectorAll('.dialog-body input:not([disabled]),.dialog-body textarea')].find(x => !x.closest('.pager')) || $('header .btn:last-child', el);
    first.focus(); if (first.select) first.select();
  });
  ui.confirm = ({ title, message, ok = 'Continue', cancel = 'Go back', danger = false, typed }) => new Promise(resolve => {
    const el = ui.node(`<div class="modal"><section class="dialog confirm" role="alertdialog" aria-modal="true" aria-label="${esc(title)}"><div class="dialog-body"><h2>${esc(title)}</h2><p>${esc(message)}</p>${typed ? `<div class="f"><label for="typed">Type ${esc(typed)} to confirm</label><input id="typed" autocomplete="off" data-typed></div>` : ''}</div>
      <footer><button type="button" class="btn" data-no>${esc(cancel)}</button><button type="button" class="btn ${danger ? 'danger solid' : 'primary'}" data-yes ${typed ? 'disabled' : ''}>${esc(ok)}</button></footer></section></div>`);
    const unmount = mount(el, document.activeElement), done = v => { if (el.isConnected) { unmount(); resolve(v); } };
    el.addEventListener('click', e => { if (e.target.closest('[data-no]')) done(false); if (e.target.closest('[data-yes]')) done(true); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } if (e.key === 'Tab') trap(e, el); });
    if (typed) $('[data-typed]', el).oninput = e => { $('[data-yes]', el).disabled = e.target.value.trim() !== typed; };
    $(typed ? '[data-typed]' : danger ? '[data-no]' : '[data-yes]', el).focus();
  });
  ui.dialogOpen = () => open.length > 0;
  /** Closes every dialog as if Discard was pressed in each. */
  ui.closeAll = () => [...open].reverse().forEach(el => ($('[data-no]', el) || $('[data-x]', el)).click());
  /** The dialog on top, if any. The camera pauses while another dialog covers it. */
  ui.topDialog = () => open[open.length - 1] || null;

  ui.empty = (title, text, action = '') => `<div class="empty"><b>${esc(title)}</b><p>${esc(text)}</p>${action}</div>`;
  /** rows: [label, value, isHtml?] */
  ui.facts = rows => `<dl class="facts">${rows.filter(Boolean).map(([k, v, html]) => `<div><dt>${esc(k)}</dt><dd dir="auto">${html ? v : esc(v === '' || v === null || v === undefined ? '-' : v)}</dd></div>`).join('')}</dl>`;

  let audio;
  ui.beep = ok => {
    if (!E.settings.get('scanner').sound) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = ok ? 1350 : 240; g.gain.value = 0.06;
      o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + (ok ? 0.07 : 0.28));
    } catch { /* no audio device */ }
  };
})(window.ERP);
