/* PDF files, drawn from the same papers as print. Works offline. */
'use strict';
(function (E) {
  const U = E.util, INK = [28, 37, 48], GREY = [92, 104, 115], LINE = [200, 206, 213], FILL = [234, 238, 243];

  /** The bundled PDF font covers Latin letters and the rupee sign. Other scripts go through the print window instead. */
  const drawable = s => [...String(s ?? '')].every(ch => { const c = ch.codePointAt(0); return c < 32 || window.ERP_PDF_FONTS.ranges.some(([a, b]) => c >= a && c <= b); });
  const allText = x => (x === null || x === undefined ? '' : typeof x === 'object' ? Object.entries(x).filter(([k]) => k !== 'logo').map(([, v]) => allText(v)).join('') : String(x));

  function start(orientation = 'portrait') {
    const d = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', orientation, compress: true });
    for (const [style, key] of [['normal', 'normal'], ['bold', 'bold']]) { d.addFileToVFS(`Noto-${key}.ttf`, window.ERP_PDF_FONTS[key]); d.addFont(`Noto-${key}.ttf`, 'Noto', style); }
    d.setFont('Noto', 'normal'); d.setTextColor(...INK); return d;
  }
  const table = (d, opts) => d.autoTable(Object.assign({ theme: 'plain', margin: { left: 14, right: 14, bottom: 16 }, styles: { font: 'Noto', fontSize: 8.5, textColor: INK, cellPadding: 1.6, lineColor: LINE, lineWidth: 0.1, overflow: 'linebreak' }, headStyles: { fontStyle: 'bold', fillColor: FILL }, footStyles: { fontStyle: 'bold', fillColor: FILL } }, opts));
  const align = cols => Object.fromEntries(cols.map((c, i) => [i, Object.assign({ halign: c.num ? 'right' : 'left' }, c.w ? { cellWidth: c.w } : {})]));
  const headAlign = cols => data => { if (data.section !== 'body' && cols[data.column.index] && cols[data.column.index].num) data.cell.styles.halign = 'right'; };
  /** Writes a large pale word across every page, over the table, so a copy can never be taken for a real bill. */
  function watermark(d, text) {
    const w = d.internal.pageSize.getWidth(), h = d.internal.pageSize.getHeight();
    for (let i = 1, n = d.getNumberOfPages(); i <= n; i++) { d.setPage(i); d.saveGraphicsState(); d.setGState(new d.GState({ opacity: 0.1 })); d.setFont('Noto', 'bold'); d.setFontSize(74); d.setTextColor(...INK); const half = d.getTextWidth(text) / 2, a = Math.PI / 4; d.text(text, w / 2 - half * Math.cos(a), h / 2 + half * Math.sin(a), { angle: 45 }); d.restoreGraphicsState(); }
    d.setFont('Noto', 'normal');
  }
  function pageNumbers(d, left) {
    const n = d.getNumberOfPages(), w = d.internal.pageSize.getWidth(), h = d.internal.pageSize.getHeight();
    for (let i = 1; i <= n; i++) { d.setPage(i); d.setFontSize(7.5); d.setTextColor(...GREY); d.text(left, 14, h - 8); d.text(`Page ${i} of ${n}`, w - 14, h - 8, { align: 'right' }); }
  }

  function paper(p) {
    const d = start(), W = d.internal.pageSize.getWidth(), R = W - 14, c = p.company; let y = 16, x = 14;
    if (c.logo) { try { const im = d.getImageProperties(c.logo), h = Math.min(20, 44 * im.height / im.width), w = h * im.width / im.height; d.addImage(c.logo, 'PNG', 14, 12, w, h); x = 14 + w + 5; } catch { /* an unreadable logo must not block the document */ } }
    const top = y, width = R - x - 48, say = (text, { size = 8.5, bold = false, grey = false, at = x, w = width, gap = 1.2 } = {}) => { if (!text) return; d.setFont('Noto', bold ? 'bold' : 'normal'); d.setFontSize(size); d.setTextColor(...(grey ? GREY : INK)); const l = d.splitTextToSize(String(text), w); d.text(l, at, y); y += l.length * size * 0.42 + gap; };
    say(c.name, { size: 14, bold: true, gap: 1.6 }); say(c.address, { grey: true }); say([c.phone, c.email, c.website].filter(Boolean).join('   '), { grey: true }); if (c.gstin) say(`GSTIN: ${c.gstin}${c.state ? `, ${c.state}` : ''}`, { grey: true });
    d.setFont('Noto', 'bold'); d.setFontSize(13); d.setTextColor(...INK); d.text(p.title, R, top, { align: 'right' });
    y = Math.max(y, c.logo ? 35 : y) + 2; d.setDrawColor(...LINE); d.line(14, y, R, y); y += 6;

    const y0 = y, w = p.party; if (w.name || w.address || w.phone) say(p.partyLabel, { size: 7.5, grey: true, at: 14 }); say(w.name, { bold: true, at: 14, size: 9.5 }); for (const t of [w.address, w.phone, w.gstin && `GSTIN: ${w.gstin}`, w.state]) say(t, { at: 14 });
    let ym = y0; d.setFontSize(8.5); for (const [k, v] of p.meta) { d.setFont('Noto', 'normal'); d.setTextColor(...GREY); d.text(k, R - 70, ym); d.setTextColor(...INK); const l = d.splitTextToSize(String(v), 42); d.text(l, R, ym, { align: 'right' }); ym += l.length * 4.4; }
    table(d, { startY: Math.max(y, ym) + 2, head: [...(p.banner ? [[{ content: p.banner, colSpan: p.columns.length, styles: { halign: 'center' } }]] : []), p.columns.map(k => k.label)], body: p.rows.map(r => p.columns.map(k => (k.key === 'name' && r.detail ? `${r.name}\n${r.detail}` : String(r[k.key] ?? '')))), columnStyles: align(p.columns), didParseCell: data => { if (!(p.banner && data.section === 'head' && data.row.index === 0)) headAlign(p.columns)(data); } });

    y = d.lastAutoTable.finalY + 5; const need = p.totals.length * 5.2 + 6; if (y + need > 275) { d.addPage(); y = 18; }
    const yt = y; let yr = y + 2;
    for (const [k, v, s] of p.totals) { d.setFont('Noto', s ? 'bold' : 'normal'); d.setFontSize(s ? 10.5 : 8.5); d.setTextColor(...INK); const l = d.splitTextToSize(String(k), 42); d.text(l, R - 70, yr); d.text(v, R, yr, { align: 'right' }); yr += (s ? 6 : 5) + (l.length - 1) * 3.8; }
    let yl = yt; if (p.tax) { table(d, { startY: yt - 2, margin: { left: 14, right: W - 14 - 92 }, styles: { font: 'Noto', fontSize: 7.5, textColor: INK, cellPadding: 1.2, lineColor: LINE, lineWidth: 0.1 }, head: [p.tax.columns.map(k => k.label)], body: p.tax.rows.map(r => p.tax.columns.map(k => r[k.key])), columnStyles: align(p.tax.columns), didParseCell: headAlign(p.tax.columns) }); yl = d.lastAutoTable.finalY + 5; }
    y = yl + 1; for (const [k, v] of p.notes) say((k ? k + ': ' : '') + v, { at: 14, w: 92, size: 8 }); say(c.otherDetails, { at: 14, w: 92, size: 8, grey: true });
    y = Math.max(y, yr) + 6; if (y > 262) { d.addPage(); y = 24; }
    if (p.signature) { d.setFont('Noto', 'normal'); d.setFontSize(8.5); d.setTextColor(...INK); d.text(d.splitTextToSize(`For ${c.name}`, 70), R, y, { align: 'right' }); d.text('Authorised signatory', R, y + 18, { align: 'right' }); }
    say(p.footer, { at: 14, w: 100 }); if (p.watermark) watermark(d, p.watermark); pageNumbers(d, `${p.title} ${p.no}${p.watermark && !p.banner.startsWith(p.title) ? `, ${p.watermark.toLowerCase()}` : ''}`); return d;
  }

  function report(r) {
    const wide = r.columns.length > 7, d = start(wide ? 'landscape' : 'portrait');
    d.setFont('Noto', 'bold'); d.setFontSize(13); d.text(r.company, 14, 16); d.setFontSize(10.5); d.text(r.title, 14, 22.5); d.setFont('Noto', 'normal'); d.setFontSize(8.5); d.setTextColor(...GREY); d.text(r.sub, 14, 27.5);
    const cell = (c, x) => E.reports.text(c, x);
    table(d, { startY: 31, styles: { font: 'Noto', fontSize: wide ? 7 : 8, textColor: INK, cellPadding: 1.3, lineColor: LINE, lineWidth: 0.1, overflow: 'linebreak' }, head: [r.columns.map(c => c.label)], body: r.rows.map(x => r.columns.map(c => cell(c, x))), foot: r.totals ? [r.columns.map((c, i) => (r.totals[c.key] !== undefined ? cell(c, r.totals) : i ? '' : 'Total'))] : undefined, showFoot: 'lastPage', columnStyles: align(r.columns.map(c => ({ num: c.num }))), didParseCell: headAlign(r.columns) });
    let y = d.lastAutoTable.finalY + 6; const H = d.internal.pageSize.getHeight(); d.setFontSize(8.5); d.setTextColor(...INK);
    for (const t of [...(r.summary || []).map(([k, v]) => `${k}: ${v}`), r.note].filter(Boolean)) { const l = d.splitTextToSize(t, d.internal.pageSize.getWidth() - 28); if (y + l.length * 4 > H - 14) { d.addPage(); y = 18; } d.text(l, 14, y); y += l.length * 4.2; }
    pageNumbers(d, `${r.title}, ${E.fmt.dateTime(U.now())}`); return d;
  }

  /** Saves the PDF, or offers the print window when the text uses a script the PDF font does not have. */
  async function save(subject, make, fileName, printInstead) {
    if (!drawable(allText(subject))) {
      if (await E.ui.confirm({ title: 'Use the print window for this one', message: 'This document has letters that the built-in PDF writer cannot draw. The print window can: choose “Save as PDF” as the printer.', ok: 'Open print window' })) printInstead();
      return false;
    }
    make(subject).save(fileName); return true;
  }
  E.pdf = { drawable, paper, report, savePaper: p => save(p, paper, p.fileName, () => E.docs.print(p)), saveReport: (r, name) => save({ company: r.company, title: r.title, sub: r.sub, note: r.note, rows: r.rows.map(x => r.columns.map(c => E.reports.text(c, x))) }, () => report(r), name, () => E.print(E.docs.reportHtml(r), { landscape: r.columns.length > 7 })) };
})(window.ERP);
