/* Printed documents.
 *
 * A "paper" is a plain description of a document: heading, parties, rows and totals. Print and PDF are both
 * drawn from it. CUSTOMER-FACING papers (invoice, credit note, rough bill, WhatsApp text) are built field by field from
 * the saved record. Rack, product code, purchase cost and stock are never copied in, so no layout can show them.
 * `banner` is repeated above the items on every page, and `watermark` is written across every page.
 */
'use strict';
(function (E) {
  const U = E.util, esc = U.esc, F = () => E.fmt;
  const companyOf = doc => { const c = E.settings.companyFor(doc); return { name: E.settings.displayName(c), logo: c.logo, address: c.address, phone: c.phone, email: c.email, website: c.website, gstin: c.gstin, state: U.stateName(c.stateCode), otherDetails: c.otherDetails }; };
  const partyOf = p => ({ name: p.name, address: p.address || '', phone: p.phone || '', gstin: p.gstin || '', state: U.stateName(p.stateCode) });
  const col = (label, key, num, w) => ({ label, key, num, w });

  function taxRows(doc) {
    if (!doc.taxOn || !doc.byRate || !doc.byRate.some(r => r.tax)) return null;
    const f = F().amount, inter = doc.interState;
    return { columns: [col('GST rate', 'rate'), col('Taxable value', 'taxable', true), ...(inter ? [col('IGST', 'igst', true)] : [col('CGST', 'cgst', true), col('SGST', 'sgst', true)])], rows: doc.byRate.map(r => ({ rate: F().pct(r.rate), taxable: f(r.taxable), igst: f(r.igst), cgst: f(r.cgst), sgst: f(r.sgst) })) };
  }
  const taxTotals = (t, taxOn, inter) => (taxOn && t.tax ? [['Taxable value', F().money(t.taxable)], ...(inter ? [['IGST', F().money(t.igst)]] : [['CGST', F().money(t.cgst)], ['SGST', F().money(t.sgst)]])] : []);
  const signed = n => (n > 0 ? '+' : '') + F().money(n), round = t => (t.round ? [['Round off', signed(t.round)]] : []);
  /** The worked-out total and the change to it, when a different final amount was agreed. */
  const agreed = t => (t.adjust ? [['Calculated total', F().money(t.auto)], [t.adjust < 0 ? 'Further discount' : 'Adjustment', signed(t.adjust)]] : []);

  /* ---------- customer-facing ---------- */
  function invoice(inv) {
    const b = E.settings.get('billing'), tax = inv.taxOn && b.showTax, disc = inv.lines.some(l => l.discPct), hsn = tax && inv.lines.some(l => l.hsn), t = inv.totals, due = E.sales.balance(inv), m = F().money;
    const gone = inv.cancelledAt ? { watermark: 'CANCELLED', banner: `Cancelled on ${F().date(U.isoDate(inv.cancelledAt))}${inv.replacedBy ? `. Replaced by ${inv.replacedBy.no}` : ''}` } : {};
    return Object.assign({
      customerFacing: true, title: inv.title || 'Invoice', company: companyOf(inv), no: inv.no, fileName: `${inv.no}.pdf`,
      meta: [['Invoice no.', inv.no], ['Date', `${F().date(inv.date)} ${F().time(inv.at)}`], ['Payment', inv.mode + (inv.ref ? `, ref ${inv.ref}` : '')]],
      partyLabel: 'Bill to', party: partyOf(inv.customer),
      columns: [col('#', 'sn', false, 8), col('Item', 'name'), hsn && col('HSN', 'hsn', false, 18), col('Qty', 'qty', true, 22), col('Unit price', 'price', true, 24), disc && col('Discount', 'disc', true, 18), tax && col('GST', 'rate', true, 14), col('Amount', 'amount', true, 28)].filter(Boolean),
      rows: inv.lines.map((l, i) => ({ sn: i + 1, name: l.name, detail: l.dims, hsn: l.hsn, qty: `${F().qty(l.qty)} ${l.unit}`, price: F().amount(l.price), disc: l.discPct ? F().pct(l.discPct) : '', rate: F().pct(l.taxRate), amount: F().amount(l.gross - l.disc) })),
      totals: [['Subtotal', m(t.sub)], ...(t.billDisc ? [['Discount', m(-t.billDisc)]] : []), ...agreed(t), ...taxTotals(t, inv.taxOn, inv.interState), ...round(t), ['Total', m(t.total), true], ['Paid', m(inv.paid)], ...(inv.mode === 'Cash' && inv.tendered > inv.paid ? [['Cash received', m(inv.tendered)], ['Change given', m(inv.tendered - inv.paid)]] : []), ...(inv.returnedTotal ? [['Returned', m(-inv.returnedTotal)]] : []), ...(inv.refunded ? [['Refunded', m(inv.refunded)]] : []), ...(due > 0 ? [['Balance due', m(due), true]] : [])],
      tax: b.showTax ? taxRows(inv) : null,
      notes: [inv.inclusive && t.tax ? ['', 'Prices include GST.'] : null, inv.terms ? ['Terms', inv.terms] : null].filter(Boolean), footer: inv.footer || '', signature: b.showSignature, saved: m(t.lineDisc + t.billDisc + Math.max(0, -(t.adjust || 0))), hasSaving: t.lineDisc + t.billDisc + Math.max(0, -(t.adjust || 0)) > 0,
    }, gone);
  }
  function creditNote(r) {
    const t = r.totals, m = F().money;
    return {
      customerFacing: true, title: 'Credit note', company: companyOf(r), no: r.no, fileName: `${r.no}.pdf`, meta: [['Credit note no.', r.no], ['Date', F().date(r.date)], ['Against invoice', `${r.invoiceNo}, ${F().date(r.invoiceDate)}`]], partyLabel: 'Customer', party: partyOf(r.customer),
      columns: [col('#', 'sn', false, 8), col('Item', 'name'), col('Qty', 'qty', true, 26), col('Unit price', 'price', true, 26), r.taxOn && col('GST', 'rate', true, 16), col('Amount', 'amount', true, 30)].filter(Boolean),
      rows: r.lines.map((l, i) => ({ sn: i + 1, name: l.name, detail: l.pcs ? U.plural(l.pcs, 'piece') : '', qty: `${F().qty(l.qty)} ${l.unit}`, price: F().amount(l.price), rate: F().pct(l.taxRate), amount: F().amount(l.total) })),
      totals: [...taxTotals(t, r.taxOn, r.interState), ...round(t), ['Total returned', m(t.total), true], ...(r.refund ? [[`Refunded (${r.refundMode})`, m(r.refund)]] : [])], notes: [['Reason', r.reason]], footer: '', signature: E.settings.get('billing').showSignature,
    };
  }
  /** A rough bill. It never looks like an invoice: the title, the line above the items and the mark across the page all say what it is. */
  const ROUGH = 'Rough Bill / Dummy Bill';
  function rough(b) {
    const t = b.totals, m = F().money;
    return {
      customerFacing: true, title: ROUGH, banner: `${ROUGH}. Not a tax invoice.`, watermark: 'ROUGH BILL', company: Object.assign(companyOf(b), { gstin: '' }), no: b.no, fileName: `rough-bill-${b.no}.pdf`,
      meta: [['Rough bill no.', b.no], ['Date', F().date(b.date)]], partyLabel: 'For', party: partyOf(b.customer),
      columns: [col('#', 'sn', false, 8), col('Item', 'name'), col('Qty', 'qty', true, 28), col('Rate', 'price', true, 28), col('Amount', 'amount', true, 32)],
      rows: b.lines.map((l, i) => ({ sn: i + 1, name: l.name, detail: l.detail, qty: `${F().qty(l.qty)} ${l.unit}`.trim(), price: F().amount(l.rate), amount: F().amount(l.amount) })),
      totals: [['Subtotal', m(t.sub)], ...(t.adjust ? [[t.adjust < 0 ? 'Discount' : 'Adjustment', signed(t.adjust)]] : []), ['Final amount', m(t.total), true]],
      tax: null, notes: [b.note ? ['Note', b.note] : null, b.terms ? ['', b.terms] : null].filter(Boolean), footer: `This is a ${ROUGH.toLowerCase()}. It is not a tax invoice and not a receipt.`, signature: false,
    };
  }
  /** Invoice summary for WhatsApp, built from the same customer-safe paper. */
  function whatsapp(inv) {
    const p = invoice(inv), total = p.totals.find(t => t[0] === 'Total')[1], due = p.totals.find(t => t[0] === 'Balance due');
    const text = [`*${p.company.name}*`, `${p.title} ${p.no}, ${F().date(inv.date)}`, ...(p.banner ? [p.banner] : []), '', ...p.rows.map(r => `${r.sn}. ${r.name}${r.detail ? ` (${r.detail})` : ''}: ${r.qty} x ${r.price} = ${r.amount}`), '', `Total: ${total}`, ...(due ? [`Balance due: ${due[1]}`] : []), '', p.footer].join('\n').trim();
    let phone = (inv.customer.phone || '').replace(/\D/g, ''); if (phone.length === 10 && E.settings.get('general').currencyCode === 'INR') phone = '91' + phone;
    return { text, url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}` };
  }

  /* ---------- supplier and internal ---------- */
  const buyColumns = taxOn => [col('#', 'sn', false, 8), col('Item', 'name'), col('Code', 'code', false, 32), col('Qty', 'qty', true, 24), col('Price', 'price', true, 24), taxOn && col('GST', 'rate', true, 14), col('Amount', 'amount', true, 28)].filter(Boolean);
  const buyRows = d => d.lines.map((l, i) => ({ sn: i + 1, name: l.name, code: l.code, qty: `${F().qty(l.qty)} ${l.unit}`, price: F().amount(l.price), rate: F().pct(l.taxRate), amount: F().amount(l.taxable) }));
  const buy = (d, title, meta, notes) => ({ title, company: companyOf(d), no: d.no, fileName: `${d.no}.pdf`, meta, partyLabel: 'Supplier', party: partyOf(d.supplier), columns: buyColumns(d.taxOn), rows: buyRows(d), totals: [...((d.charges || []).length ? [['Goods', F().money(d.totals.goods)], ...d.charges.map(c => [c.name, F().money(c.taxable)])] : []), ...taxTotals(d.totals, d.taxOn, d.interState), ['Total', F().money(d.totals.total), true]], tax: taxRows(d), notes: notes.filter(n => n[1]), footer: '', signature: true });
  const order = o => buy(o, 'Purchase order', [['Order no.', o.no], ['Date', F().date(o.date)], ...(o.expected ? [['Deliver by', F().date(o.expected)]] : []), ...(o.ref ? [['Supplier reference', o.ref]] : [])], [['Note', o.note]]);
  const receipt = g => buy(g, 'Goods receipt note', [['GRN no.', g.no], ['Date', F().date(g.date)], ...(g.poNo ? [['Order no.', g.poNo]] : []), ...(g.billNo ? [['Supplier bill', g.billNo + (g.billDate ? `, ${F().date(g.billDate)}` : '')]] : [])], [['Note', g.note]]);
  const debitNote = r => buy(r, 'Debit note', [['Debit note no.', r.no], ['Date', F().date(r.date)], ['Against receipt', r.grnNo], ...(r.billNo ? [['Supplier bill', r.billNo]] : [])], [['Reason', r.reason]]);

  /* ---------- HTML ---------- */
  const lines = s => esc(s).replace(/\n/g, '<br>');
  const contact = c => [c.phone, c.email, c.website].filter(Boolean).map(esc).join(' &nbsp;·&nbsp; ');
  const cells = (cols, r) => cols.map(c => `<td class="${c.num ? 'num' : ''}" ${c.key === 'name' ? 'dir="auto"' : ''}>${esc(r[c.key] ?? '')}${c.key === 'name' && r.detail ? `<small>${esc(r.detail)}</small>` : ''}</td>`).join('');
  function html(p) {
    const c = p.company, w = p.party;
    return `<article class="paper ${p.watermark ? 'marked' : ''}">${p.watermark ? `<div class="mark" aria-hidden="true">${esc(p.watermark)}</div>` : ''}<header><div class="co">${c.logo ? `<img src="${esc(c.logo)}" alt="">` : ''}<div><h1 dir="auto">${esc(c.name)}</h1>${c.address ? `<p dir="auto">${lines(c.address)}</p>` : ''}${contact(c) ? `<p>${contact(c)}</p>` : ''}${c.gstin ? `<p>GSTIN: ${esc(c.gstin)}${c.state ? `, ${esc(c.state)}` : ''}</p>` : ''}</div></div><h2>${esc(p.title)}</h2></header>
      <div class="who"><div>${w.name || w.address || w.phone ? `<h3>${esc(p.partyLabel)}</h3>` : ''}<p dir="auto"><b>${esc(w.name)}</b></p>${w.address ? `<p dir="auto">${lines(w.address)}</p>` : ''}${w.phone ? `<p>${esc(w.phone)}</p>` : ''}${w.gstin ? `<p>GSTIN: ${esc(w.gstin)}</p>` : ''}${w.state ? `<p>${esc(w.state)}</p>` : ''}</div><dl>${p.meta.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></div>
      <table><thead>${p.banner ? `<tr><th class="banner" colspan="${p.columns.length}">${esc(p.banner)}</th></tr>` : ''}<tr>${p.columns.map(x => `<th class="${x.num ? 'num' : ''}">${esc(x.label)}</th>`).join('')}</tr></thead><tbody>${p.rows.map(r => `<tr>${cells(p.columns, r)}</tr>`).join('')}</tbody></table>
      <div class="end"><div>${p.tax ? `<table class="tax"><thead><tr>${p.tax.columns.map(x => `<th class="${x.num ? 'num' : ''}">${esc(x.label)}</th>`).join('')}</tr></thead><tbody>${p.tax.rows.map(r => `<tr>${cells(p.tax.columns, r)}</tr>`).join('')}</tbody></table>` : ''}${p.notes.map(([k, v]) => `<p class="note" dir="auto">${k ? `<b>${esc(k)}:</b> ` : ''}${lines(v)}</p>`).join('')}${c.otherDetails ? `<p class="note" dir="auto">${lines(c.otherDetails)}</p>` : ''}</div><dl class="totals">${p.totals.map(([k, v, s]) => `<div class="${s ? 'strong' : ''}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></div>
      <footer>${p.footer ? `<p dir="auto">${lines(p.footer)}</p>` : '<p></p>'}${p.signature ? `<p class="sign">For ${esc(c.name)}<br><br><br>Authorised signatory</p>` : ''}</footer></article>`;
  }
  /** 80 mm receipt version of the invoice. */
  function thermalHtml(p) {
    const c = p.company;
    return `<article class="slip"><header>${c.logo ? `<img src="${esc(c.logo)}" alt="">` : ''}<h1 dir="auto">${esc(c.name)}</h1>${c.address ? `<p dir="auto">${lines(c.address)}</p>` : ''}${c.phone ? `<p>${esc(c.phone)}</p>` : ''}${c.gstin ? `<p>GSTIN: ${esc(c.gstin)}</p>` : ''}<h2>${esc(p.title)}</h2>${p.banner ? `<p class="banner">${esc(p.banner)}</p>` : ''}</header>
      <dl>${p.meta.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}${p.party.name || p.party.phone ? `<div><dt>Customer</dt><dd dir="auto">${esc([p.party.name, p.party.phone].filter(Boolean).join(', '))}</dd></div>` : ''}</dl>
      <div class="items">${p.rows.map(r => `<div><p dir="auto">${esc(r.name)}${r.detail ? ` <small>${esc(r.detail)}</small>` : ''}</p><p><span>${esc(r.qty)} x ${esc(r.price)}${r.disc ? ` less ${esc(r.disc)}` : ''}</span><b>${esc(r.amount)}</b></p></div>`).join('')}</div>
      <dl class="totals">${p.totals.map(([k, v, s]) => `<div class="${s ? 'strong' : ''}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>${p.notes.map(([k, v]) => `<p>${k ? `${esc(k)}: ` : ''}${lines(v)}</p>`).join('')}${p.footer ? `<footer dir="auto">${lines(p.footer)}</footer>` : ''}</article>`;
  }
  const reportHtml = r => `<article class="paper report"><header><div class="co"><div><h1 dir="auto">${esc(r.company)}</h1><p>${esc(r.title)}</p><p>${esc(r.sub)}</p></div></div></header><table><thead><tr>${r.columns.map(c => `<th class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${r.rows.map(x => `<tr>${r.columns.map(c => `<td class="${c.num ? 'num' : ''}" ${c.num ? '' : 'dir="auto"'}>${esc(E.reports.text(c, x))}</td>`).join('')}</tr>`).join('')}</tbody>${r.totals ? `<tfoot><tr>${r.columns.map((c, i) => `<td class="${c.num ? 'num' : ''}">${r.totals[c.key] !== undefined ? esc(E.reports.text(c, r.totals)) : i ? '' : 'Total'}</td>`).join('')}</tr></tfoot>` : ''}</table>${(r.summary || []).map(([k, v]) => `<p class="note"><b>${esc(k)}:</b> ${esc(v)}</p>`).join('')}${r.note ? `<p class="note">${esc(r.note)}</p>` : ''}</article>`;

  E.docs = {
    invoice, creditNote, rough, whatsapp, order, receipt, debitNote, html, thermalHtml, reportHtml,
    print: p => { const thermal = p.customerFacing && E.settings.get('billing').layout === 'thermal'; E.print(thermal ? thermalHtml(p) : html(p), { thermal }); },
  };
})(window.ERP);
