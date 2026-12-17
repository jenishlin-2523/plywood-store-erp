/* Barcode labels. Bars are Code 128, which every scanner and phone camera reads, drawn here as SVG so they print sharp at any size.
 * A label shows the name, size, code and, when asked, the price. Never the rack or the purchase price: labels are seen by customers. */
'use strict';
(function (E) {
  const U = E.util, ui = E.ui, esc = U.esc;
  const BARS = '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
  const START_B = 104, START_C = 105, TO_B = 100, STOP = 106;

  /** Text -> widths of bars and gaps, starting with a bar. Digits are packed in pairs, which keeps long numbers narrow. */
  function code128(text) {
    const s = String(text); if (!s || /[^\x20-\x7e]/.test(s)) throw new E.AppError(`“${s}” has letters that a barcode cannot hold. Use English letters, digits and signs.`);
    const pairs = /^\d{4,}/.test(s), codes = [pairs ? START_C : START_B]; let i = 0;
    if (pairs) { for (; i + 1 < s.length && /^\d\d/.test(s.slice(i)); i += 2) codes.push(+s.slice(i, i + 2)); if (i < s.length) codes.push(TO_B); }
    for (; i < s.length; i++) codes.push(s.charCodeAt(i) - 32);
    codes.push(codes.reduce((t, c, k) => t + c * (k || 1), 0) % 103, STOP);
    return codes.map(c => BARS[c]).join('');
  }
  /** The same as an SVG picture, with the quiet space on both sides that a scanner needs. */
  function svg(text) {
    let x = 10, bars = ''; [...code128(text)].forEach((w, i) => { if (i % 2 === 0) bars += `<rect x="${x}" width="${w}" height="40"/>`; x += +w; });
    return `<svg viewBox="0 0 ${x + 10} 40" preserveAspectRatio="none" shape-rendering="crispEdges" role="img" aria-label="Barcode ${esc(text)}">${bars}</svg>`;
  }

  const SIZES = [['50x25', '50 x 25 mm'], ['38x25', '38 x 25 mm'], ['60x40', '60 x 40 mm'], ['100x50', '100 x 50 mm']];
  /** d: { code, name, detail, price }. */
  const label = (d, size) => { const [w, h] = size.split('x'); return `<div class="label" style="width:${w}mm;height:${h}mm"><b dir="auto">${esc(d.name)}</b>${d.detail ? `<small dir="auto">${esc(d.detail)}</small>` : ''}${svg(d.code)}<span><i>${esc(d.code)}</i>${d.price ? `<strong>${esc(d.price)}</strong>` : ''}</span></div>`; };

  /** Asks for the number and size of labels, then prints them. codes: the barcodes to choose from, prices: [{ value, label }]. */
  E.views.labels = ({ name, detail = '', codes, prices = [] }) => {
    if (!codes.length) { ui.toast('Add a barcode or a code first, then print its label.', 'bad'); return null; }
    const preview = ui.node('<div class="label-view"></div>'), data = () => { const d = form.read(); return { code: d.code, name, detail, price: d.price }; };
    const draw = () => { const d = form.read(); try { preview.innerHTML = label(data(), d.size); } catch (e) { preview.innerHTML = `<p class="note bad">${esc(e.message)}</p>`; } };
    const form = ui.form([
      { name: 'code', label: 'Barcode', type: 'combo', strict: true, clear: false, value: codes[0], options: codes, onChange: () => draw() },
      { name: 'copies', label: 'Number of labels', type: 'num', value: 1 },
      { name: 'size', label: 'Label size', type: 'combo', strict: true, clear: false, value: SIZES[0][0], options: SIZES.map(([value, l]) => ({ value, label: l })), onChange: () => draw() },
      { name: 'price', label: 'Price on the label', type: 'combo', strict: true, clear: false, value: prices.length ? prices[0].value : '', options: [...prices, { value: '', label: 'No price' }], onChange: () => draw() },
    ]);
    const body = ui.node('<div style="display:grid;gap:14px"></div>'); body.append(form.el, preview); draw();
    return ui.dialog({ title: 'Print barcode labels', width: 520, body, form, saveLabel: 'Print', discardLabel: 'Close', onSave: async () => {
      const d = form.read(), n = U.parseNum(d.copies); if (!Number.isInteger(n) || n < 1 || n > 500) throw new E.AppError('Enter how many labels to print, from 1 to 500.', { copies: 'A whole number from 1 to 500.' });
      E.print(label(data(), d.size).repeat(n), { size: d.size.split('x').map(x => x + 'mm').join(' ') }); return false;
    } });
  };
  E.labels = { code128, svg, label, SIZES };
})(window.ERP);
