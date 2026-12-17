/* Document totals and GST. Rates come only from Settings > Tax; with GST switched off everything is 0%. */
'use strict';
(function (E) {
  const U = E.util, M = U.money;
  const cfg = () => E.settings.get('tax');
  const rates = () => cfg().rates.filter(r => r.active !== false);
  const rateById = id => cfg().rates.find(r => r.id === id);
  /** GST percentage for a raw material: its own rate, otherwise the default rate. */
  const rateForMaterial = m => { if (!cfg().enabled || !m) return 0; const r = rateById(m.taxRateId) || rateById(cfg().defaultRateId); return r ? +r.rate : 0; };

  /** GST percentage for a product: its category's rate, otherwise the default rate, otherwise 0. */
  function rateFor(product) {
    if (!cfg().enabled || !product) return 0;
    const cat = E.data.get('categories', product.categoryId), r = rateById(cat && cat.taxRateId) || rateById(cfg().defaultRateId);
    return r ? +r.rate : 0;
  }
  const hsnFor = product => ((product && E.data.get('categories', product.categoryId)) || {}).hsn || '';
  /** IGST applies only when both states are known and differ. A walk-in sale is always within the state. */
  const isInterState = partyState => { const own = E.settings.company().stateCode; return !!own && !!partyState && own !== partyState; };

  /**
   * lines: [{ qty, price, discPct, taxRate }]
   * Returns the same lines with amounts added, document totals, and a summary per tax rate.
   * CGST and SGST are always equal halves.
   * finalTotal: the amount agreed with the customer, when it is not the worked-out total. The difference is spread over the lines
   * like a bill discount, so the tax is worked out on what is really charged. Rates and quantities are not touched.
   */
  function calc(lines, { inclusive = false, interState = false, billDiscount = 0, roundOff = false, finalTotal = null } = {}) {
    const out = lines.map(l => { const gross = M(l.qty * l.price), disc = M(gross * (l.discPct || 0) / 100); return Object.assign({}, l, { gross, disc, billDisc: 0, net: M(gross - disc) }); });
    const sub = M(U.sum(out, l => l.net)), bd = Math.min(sub, Math.max(0, M(billDiscount)));
    let left = bd;
    if (bd > 0) out.forEach((l, i) => { const share = i === out.length - 1 ? left : Math.min(left, M(bd * l.net / sub)); l.billDisc = Math.min(share, l.net); left = M(left - l.billDisc); l.net = M(l.net - l.billDisc); });
    const t = { gross: M(U.sum(out, l => l.gross)), lineDisc: M(U.sum(out, l => l.disc)), billDisc: bd, sub };
    const work = () => { for (const l of out) {
      const r = (+l.taxRate || 0) / 100;
      const tax = interState ? M(inclusive ? l.net - l.net / (1 + r) : l.net * r) : 2 * M((inclusive ? l.net - l.net / (1 + r) : l.net * r) / 2);
      l.taxable = inclusive ? M(l.net - tax) : l.net;
      l.igst = interState ? M(tax) : 0; l.cgst = interState ? 0 : M(tax / 2); l.sgst = l.cgst;
      l.tax = M(tax); l.total = M(l.taxable + l.tax);
    } for (const k of ['taxable', 'cgst', 'sgst', 'igst', 'tax']) t[k] = M(U.sum(out, l => l[k])); return M(t.taxable + t.tax); };
    const exact = work(); t.total = roundOff ? Math.round(exact) : exact; t.round = M(t.total - exact); t.auto = t.total; t.adjust = 0;
    if (finalTotal !== null && M(finalTotal) !== t.total && exact > 0) {
      const f = M(finalTotal) / exact; let rest = M(U.sum(out, l => l.net) * f);
      out.forEach((l, i) => { const n = i === out.length - 1 ? rest : Math.min(rest, M(l.net * f)); l.adj = M(n - l.net); l.net = n; rest = M(rest - n); });
      const now = work(); t.total = M(finalTotal); t.adjust = M(t.total - t.auto); t.round = M(t.total - now);
    }
    const by = new Map();
    for (const l of out) { const k = +l.taxRate || 0, s = by.get(k) || { rate: k, taxable: 0, cgst: 0, sgst: 0, igst: 0, tax: 0 }; for (const f of ['taxable', 'cgst', 'sgst', 'igst', 'tax']) s[f] = M(s[f] + l[f]); by.set(k, s); }
    return { lines: out, totals: t, byRate: [...by.values()].sort((a, b) => a.rate - b.rate), inclusive, interState };
  }
  /** Share of a document line for a part return. Works from running totals, so part returns add up to the line exactly. */
  function share(line, already, qty) {
    const at = (v, q) => M(v * q / line.qty), o = {};
    for (const k of ['taxable', 'cgst', 'sgst', 'igst']) o[k] = M(at(line[k], already + qty) - at(line[k], already));
    o.tax = M(o.cgst + o.sgst + o.igst); o.total = M(o.taxable + o.tax);
    return o;
  }

  async function saveRates(d) {
    for (const r of d.rates) {
      if (!U.clean(r.name)) throw new E.AppError('Every tax rate needs a name.');
      const n = U.parseNum(r.rate); if (n === null || Number.isNaN(n) || n < 0 || n > 100) throw new E.AppError(`Enter a percentage between 0 and 100 for “${r.name}”.`);
    }
    if (d.enabled && !d.rates.some(r => r.active !== false)) throw new E.AppError('Add at least one tax rate before turning GST on.');
    const gone = cfg().rates.find(o => !d.rates.some(r => r.id === o.id) && [...E.data.list('categories'), ...E.data.list('materials')].some(c => c.taxRateId === o.id));
    if (gone) throw new E.AppError(`“${gone.name}” is used by a category or a raw material. Give it another rate first.`);
    await E.settings.save('tax', { enabled: !!d.enabled, mrpInclusive: !!d.mrpInclusive, defaultRateId: d.rates.some(r => r.id === d.defaultRateId) ? d.defaultRateId : '', rates: d.rates.map(r => ({ id: r.id || U.uid(), name: U.clean(r.name), rate: U.parseNum(r.rate), active: r.active !== false })) });
  }

  E.tax = { cfg, rates, rateById, rateFor, rateForMaterial, hsnFor, isInterState, calc, share, saveRates };
})(window.ERP);
