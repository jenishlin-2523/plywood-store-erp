/* Small helpers shared by every layer. No DOM access in this file. */
'use strict';
window.ERP = window.ERP || {};
(function (E) {
  /** An error whose message is safe to show to the user. `fields` maps field names to messages. */
  class AppError extends Error {
    constructor(message, fields) { super(message); this.name = 'AppError'; this.fields = fields || null; }
  }
  E.AppError = AppError;

  const U = E.util = {};

  // `clock` exists so the demo data can be dated in the past. Everything else must use U.now().
  U.clock = () => Date.now();
  U.now = () => U.clock();
  U.uid = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

  /* ---------- numbers ---------- */
  U.round = (n, d = 2) => {
    const x = +n || 0;
    if (Math.abs(x) < 1e-6) return 0;
    return Math.sign(x) * +(Math.round(+(Math.abs(x) + 'e' + d)) + 'e-' + d);
  };
  U.money = n => U.round(n, 2);
  U.qty = n => U.round(n, 3);
  U.sum = (list, pick) => list.reduce((t, x) => t + (+pick(x) || 0), 0);
  /** "1,234.50" or "₹ 45" -> number. Blank -> null. Not a number -> NaN. */
  U.parseNum = v => {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    const s = String(v).trim();
    if (!s) return null;
    const t = s.replace(/^(₹|rs\.?|inr)\s*/i, '').replace(/,/g, '').replace(/\/-$/, '').trim();
    return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? +t : NaN;
  };
  U.decimalsOf = n => { const s = String(n); return s.includes('e-') ? 9 : (s.split('.')[1] || '').length; };

  /* ---------- text ---------- */
  U.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
  U.key = s => U.clean(s).toLowerCase();                    // used to match master names
  U.codeKey = s => String(s ?? '').trim().replace(/\s+/g, ' ').toUpperCase();    // used to match product codes
  U.natural = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
  U.plural = (n, one, many) => `${E.fmt ? E.fmt.num(n) : n} ${n === 1 ? one : many || one + 's'}`;

  /* ---------- measurements: '20 sqft x 40 sqft' ---------- */
  /** Splits a measurement into [{ n, u }]: "20sqft x 40sqft", "8x4 ft" or 8' x 4'. Text without a number is kept whole in n. */
  U.readMeasure = s => U.clean(s).split(/\s+x\s+|\s*[×*]\s*|(?<=\d)\s*x\s*(?=\d|$)|(?<=\S)x(?=\d)/i).filter(Boolean).map(part => {
    const m = /^((?:\d|\.\d)(?:[\d.,/-]*\d)?(?:\s+\d+\/\d+)?)\s*(.*)$/.exec(part.trim());
    return m ? { n: m[1], u: m[2] } : { n: part.trim(), u: '' };
  });
  /** The way a measurement is saved and shown. Sizes left blank are passed over, and a unit is added only to a number. */
  U.writeMeasure = parts => parts.filter(p => U.clean(p.n)).map(p => { const n = U.clean(p.n), u = /^\.?\d/.test(n) ? U.clean(p.u) : ''; return n + (u && !/^['"″′]/.test(u) ? ' ' : '') + u; }).join(' x ');
  U.measure = s => U.writeMeasure(U.readMeasure(s));

  /* ---------- dates: documents use 'YYYY-MM-DD', events use milliseconds ---------- */
  const p2 = n => String(n).padStart(2, '0');
  U.isoDate = t => { const d = t === undefined ? new Date(U.now()) : new Date(t); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
  U.fromIso = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
  U.addDays = (iso, n) => { const d = U.fromIso(iso); d.setDate(d.getDate() + n); return U.isoDate(d.getTime()); };
  U.validIso = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') && U.isoDate(U.fromIso(iso).getTime()) === iso;

  /* ---------- events ---------- */
  const handlers = {};
  E.on = (name, fn) => { (handlers[name] = handlers[name] || []).push(fn); return () => { handlers[name] = handlers[name].filter(f => f !== fn); }; };
  E.emit = (name, data) => (handlers[name] || []).forEach(fn => fn(data));

  /* ---------- validation patterns ---------- */
  U.isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
  U.isPhone = s => /^\+?[\d\s\-()]{6,18}$/.test(s) && s.replace(/\D/g, '').length >= 6;
  U.isGstin = s => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s);
  U.isUpi = s => /^[\w.\-]{2,}@[A-Za-z][\w.\-]+$/.test(s);

  U.STATES = [['01', 'Jammu and Kashmir'], ['02', 'Himachal Pradesh'], ['03', 'Punjab'], ['04', 'Chandigarh'], ['05', 'Uttarakhand'], ['06', 'Haryana'], ['07', 'Delhi'], ['08', 'Rajasthan'],
    ['09', 'Uttar Pradesh'], ['10', 'Bihar'], ['11', 'Sikkim'], ['12', 'Arunachal Pradesh'], ['13', 'Nagaland'], ['14', 'Manipur'], ['15', 'Mizoram'], ['16', 'Tripura'], ['17', 'Meghalaya'],
    ['18', 'Assam'], ['19', 'West Bengal'], ['20', 'Jharkhand'], ['21', 'Odisha'], ['22', 'Chhattisgarh'], ['23', 'Madhya Pradesh'], ['24', 'Gujarat'], ['26', 'Dadra and Nagar Haveli and Daman and Diu'],
    ['27', 'Maharashtra'], ['29', 'Karnataka'], ['30', 'Goa'], ['31', 'Lakshadweep'], ['32', 'Kerala'], ['33', 'Tamil Nadu'], ['34', 'Puducherry'], ['35', 'Andaman and Nicobar Islands'],
    ['36', 'Telangana'], ['37', 'Andhra Pradesh'], ['38', 'Ladakh']];
  U.stateName = code => (U.STATES.find(s => s[0] === code) || [])[1] || '';

  /** Copies only the named fields that exist on the source. */
  U.pick = (src, names) => Object.fromEntries(names.filter(n => src && src[n] !== undefined).map(n => [n, src[n]]));
})(window.ERP);
