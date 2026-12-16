/* Formatting that follows General Settings (currency, date and number format). */
'use strict';
(function (E) {
  const U = E.util, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const g = () => E.settings.get('general');
  const locale = () => (g().numberFormat === 'international' ? 'en-US' : 'en-IN');
  const cache = {};
  const nf = (min, max) => { const k = locale() + min + '.' + max; return cache[k] || (cache[k] = new Intl.NumberFormat(locale(), { minimumFractionDigits: min, maximumFractionDigits: max })); };
  const p2 = n => String(n).padStart(2, '0');

  const F = E.fmt = {
    DATE_FORMATS: ['DD-MM-YYYY', 'DD/MM/YYYY', 'DD MMM YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'],
    num: (n, d = 0) => nf(0, d).format(+n || 0),
    qty: n => nf(0, 3).format(+n || 0),
    amount: n => nf(2, 2).format(U.money(n)),                 // 1,234.50
    money: n => { const x = U.money(n); return (x < 0 ? '−' : '') + g().currencySymbol + nf(2, 2).format(Math.abs(x)); },
    money0: n => { const x = Math.round(+n || 0); return (x < 0 ? '−' : '') + g().currencySymbol + nf(0, 0).format(Math.abs(x)); },
    pct: n => nf(0, 2).format(+n || 0) + '%',
    date(v) {
      if (!v) return '';
      const iso = typeof v === 'number' ? U.isoDate(v) : v, [y, m, d] = iso.split('-');
      return g().dateFormat.replace('YYYY', y).replace('MMM', MON[m - 1]).replace('MM', m).replace('DD', d);
    },
    time: t => { const d = new Date(t); const h = d.getHours(); return `${h % 12 || 12}:${p2(d.getMinutes())} ${h < 12 ? 'am' : 'pm'}`; },
    dateTime: t => (t ? `${F.date(t)} ${F.time(t)}` : ''),
    /** Reads a typed date in the configured order. Returns 'YYYY-MM-DD', '' for blank, or null if invalid. */
    parseDate(s) {
      const t = U.clean(s); if (!t) return '';
      if (U.validIso(t)) return t;
      const parts = t.split(/[\s\-/.]+/); if (parts.length !== 3) return null;
      const order = g().dateFormat.startsWith('YYYY') ? [0, 1, 2] : g().dateFormat.startsWith('MM/') ? [2, 0, 1] : [2, 1, 0];
      let [y, m, d] = order.map(i => parts[i]);
      const mi = MON.findIndex(x => x.toLowerCase() === String(m).slice(0, 3).toLowerCase());
      if (mi >= 0) m = mi + 1;
      if (String(y).length === 2) y = '20' + y;
      const iso = `${y}-${p2(m)}-${p2(d)}`;
      return U.validIso(iso) ? iso : null;
    },
    MONTHS: MON,
  };

  /* Financial year helpers */
  E.fy = {
    startOf(iso = U.isoDate()) { const [y, m] = iso.split('-').map(Number), s = g().fyStartMonth; return `${m >= s ? y : y - 1}-${p2(s)}-01`; },
    label(iso) { const y = +E.fy.startOf(iso).slice(0, 4); return g().fyStartMonth === 1 ? String(y) : `${y}-${p2((y + 1) % 100)}`; },
  };
})(window.ERP);
