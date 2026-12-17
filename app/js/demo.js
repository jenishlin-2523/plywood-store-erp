/* Sample data for ?demo and ?demo=staff. It lives in its own database, so it can never mix with real records,
 * and a notice stays on screen while it is open. Everything is created through the same services the app uses. */
'use strict';
(function (E) {
  const U = E.util, DAY = 86400000;
  E.DEMO_DB = 'erp-demo';

  // Category | Brand | Name | Quantity | Unit | Rack | Code | Purchase price | MRP, then for some: Measurement | Thickness | Selling price | Barcode | Notes
  const PRODUCTS = [
    ['Plywood', 'Brand A', 'MR Plywood 8 x 4 ft, 12 mm', 64, 'Sheet', 'A1', 'SMP-1001', 1180, 1560, '8 ft x 4 ft', '12 mm'], ['Plywood', 'Brand A', 'MR Plywood 8 x 4 ft, 18 mm', 48, 'Sheet', 'A1', 'SMP-1002', 1690, 2240, '8 ft x 4 ft', '18 mm'],
    ['Plywood', 'Brand B', 'BWP Marine Plywood 8 x 4 ft, 19 mm', 22, 'Sheet', 'A2', 'SMP-1003', 2640, 3480], ['Plywood', 'Brand B', 'Flexible Plywood 8 x 4 ft, 8 mm', 7, 'Sheet', 'A3', 'SMP-1004', 1420, 1890],
    ['Laminate', 'Brand C', 'Laminate 1 mm, Walnut matt', 90, 'Sheet', 'B1', 'SMP-2001', 690, 980], ['Laminate', 'Brand C', 'Laminate 1 mm, White gloss', 74, 'Sheet', 'B1', 'SMP-2002', 640, 920], ['Laminate', 'Brand C', 'Edge band 22 mm, White', 420, 'Meter', 'B2', 'SMP-2003', 6, 11],
    ['Glass', 'Brand D', 'Clear float glass 5 mm', 860, 'Sq Ft', 'G1', 'SMP-3001', 42, 68, '72 in x 48 in', '5 mm', 64, '2000000000015', 'Sample note. Keep upright on the rack.'], ['Glass', 'Brand D', 'Toughened glass 8 mm', 340, 'Sq Ft', 'G2', 'SMP-3002', 105, 165, '84 in x 60 in', '8 mm'], ['Glass', 'Brand D', 'Mirror 4 mm', 210, 'Sq Ft', 'G3', 'SMP-3003', 58, 96, '72 in x 48 in', '4 mm', 90],
    ['Hardware', 'Brand E', 'Soft-close hinge, full overlay', 260, 'Pcs', 'H1', 'SMP-4001', 78, 130, '', '', 118, '2000000000022'], ['Hardware', 'Brand E', 'Drawer channel 18 in', 8, 'Set', 'H1', 'SMP-4002', 240, 390], ['Hardware', 'Brand E', 'Cabinet handle 128 mm, Steel', 140, 'Pcs', 'H2', 'SMP-4003', 62, 110], ['Hardware', 'Brand F', 'Wood screw 8 x 38 mm, box of 100', 55, 'Box', 'H3', 'SMP-4004', 92, 150],
    ['Adhesive', 'Brand F', 'Wood adhesive 5 kg', 18, 'Pcs', 'C1', 'SMP-5001', 780, 1080], ['Adhesive', 'Brand F', 'Silicone sealant 280 ml', 0, 'Pcs', 'C1', 'SMP-5002', 118, 185], ['Panel', '', 'Finished shelf panel 900 x 300 mm', 12, 'Pcs', 'D1', 'SMP-6001', 310, 520],
  ];

  async function seed() {
    const start = Date.now(), rnd = (() => { let s = 7; return n => { s = (s * 16807) % 2147483647; return s % n; }; })();
    const at = (daysAgo, hour, min = 0) => { const d = new Date(start - daysAgo * DAY); d.setHours(hour, min, 0, 0); let t = Math.min(d.getTime(), start); U.clock = () => (t += 1); };
    try {
      at(30, 9); await E.auth.setup({ name: 'Sample Owner', username: 'owner', pass: 'owner123' });
      await E.auth.saveUser(null, { name: 'Sample Staff', username: 'staff', pass: 'staff123', roleId: 'sales-staff', active: true });
      const gst = U.uid(); await E.tax.saveRates({ enabled: true, mrpInclusive: true, defaultRateId: gst, rates: [{ id: gst, name: 'Sample rate', rate: 18, active: true }] });
      await E.settings.save('billing', { upiId: 'sample@example', payee: 'Sample only', title: 'Sample invoice' });
      const p = {}; for (const r of PRODUCTS) { const x = await E.products.create(Object.fromEntries(E.products.FIELDS.map((f, i) => [f.key, r[i]]))); p[r[6]] = x.id; }
      const sup = [], cus = [];
      for (const n of ['Sample Supplier 1', 'Sample Supplier 2']) sup.push(await E.parties.save('suppliers', null, { name: n, contact: 'Sample contact', active: true }));
      for (const n of ['Sample Customer 1', 'Sample Customer 2', 'Sample Customer 3']) cus.push(await E.parties.save('customers', null, { name: n, active: true }));

      at(20, 11); const po = await E.purchases.saveOrder(null, { supplierId: sup[0].id, date: U.isoDate(), expected: U.addDays(U.isoDate(), 6), lines: [{ productId: p['SMP-1001'], qty: 30, price: 1180, taxRate: 18 }, { productId: p['SMP-1003'], qty: 10, price: 2640, taxRate: 18 }], note: '' });
      at(15, 12); const g = await E.purchases.createReceipt({ poId: po.id, supplierId: sup[0].id, date: U.isoDate(), billNo: 'SAMPLE-1', billDate: U.isoDate(), lines: [{ productId: p['SMP-1001'], qty: 30, price: 1180, taxRate: 18, poLine: 0 }, { productId: p['SMP-1003'], qty: 4, price: 2640, taxRate: 18, poLine: 1 }], updateCost: false, note: '' });
      at(14, 16); await E.payments.record({ refType: 'grn', refId: g.id, amount: 20000, mode: 'Bank transfer', ref: '', note: '', date: U.isoDate() });

      const sell = ['SMP-1001', 'SMP-1002', 'SMP-2001', 'SMP-2002', 'SMP-2003', 'SMP-3001', 'SMP-3002', 'SMP-4001', 'SMP-4003', 'SMP-4004'], modes = ['Cash', 'UPI', 'Card', 'Cash', 'UPI'];
      for (let day = 13; day >= 0; day--) for (let b = 0, n = 1 + rnd(3); b < n; b++) {
        if (day === 0 && new Date(start).getHours() < 11 + b) break;
        at(day, 10 + b * 2, rnd(50)); const codes = [...new Set([sell[rnd(10)], sell[rnd(10)]])];
        await E.sales.createInvoice({ lines: codes.map(c => { const x = E.products.get(p[c]), area = x.unit === 'Sq Ft'; return Object.assign({ productId: x.id, qty: x.unit === 'Meter' ? 10 : 1 + rnd(4), price: E.sales.priceOf(x), discPct: 0 }, area ? { size: { w: 36.5, h: 48, u: 'in', pcs: 1 } } : {}); }), taxMode: b === 2 ? 'none' : '', customerId: b === 1 ? cus[rnd(3)].id : '', billDiscount: 0, mode: b === 1 && day % 4 === 0 ? 'Credit' : modes[rnd(5)] });
      }
      at(2, 17); await E.stock.adjust({ productId: p['SMP-3003'], actual: 206, reason: 'Breakage or damage', note: 'Sample entry' });

      const wood = await E.production.saveMaterial(null, { name: 'Sample board 2440 x 300 mm', code: 'RM-1', unit: 'Pcs', quantity: 40, rate: 210, sellingPrice: 280, minLevel: 10, location: 'Workshop', active: true });
      const bom = await E.production.saveBom(null, { productId: p['SMP-6001'], outputQty: 2, lines: [{ materialId: wood.id, qty: 1 }], note: '', active: true });
      await E.production.plan({ bomId: bom.id, qty: 20, due: U.addDays(U.isoDate(start), 4), note: '' });

      at(1, 12); const cut = await E.glass.cut({ source: { kind: 'product', id: p['SMP-3001'] }, u: 'in', w: 72, h: 48, pieces: [{ w: 24.5, h: 36, qty: 2, note: 'Window' }, { w: 18, h: 11.375, qty: 1 }], turn: true, location: 'G1', note: '' });
      await E.glass.addLeftover({ productId: p['SMP-3002'], w: 30, h: 22.25, u: 'in', qty: 1, location: 'G2', note: 'Sample offcut' });
      if (new Date(start).getHours() >= 10) {
        at(0, 9, 30); const hinge = E.products.get(p['SMP-4001']), piece = cut.pieces[0];
        await E.sales.createInvoice({ lines: [{ kind: 'piece', pieceId: piece.pieceId, pcs: 1, price: 64 }, { kind: 'material', materialId: wood.id, qty: 4, price: 280 }, { productId: hinge.id, qty: 6, price: E.sales.priceOf(hinge) }], customerId: cus[0].id, billDiscount: 0, finalTotal: 2100, finalReason: 'Agreed with the customer', mode: 'Cash' });
        await E.sales.saveDraft(null, { lines: [{ kind: 'product', productId: p['SMP-2001'], qty: 3, price: 980 }], customerName: 'Sample Customer 2', mode: 'Cash' });
      }
      await E.rough.setPassword({ next: 'rough123' }); await E.rough.save(null, { name: 'Sample name', lines: [{ name: 'Wardrobe shutter, made to order', detail: 'Sample line', qty: 2, unit: 'Pcs', rate: 1850 }, { name: 'Clear glass', size: { w: 24.25, h: 36, u: 'in', pcs: 3, area: 'sqft' }, rate: 70 }], final: 4900, note: '' }); await E.rough.lock();
    } finally { U.clock = () => Date.now(); }
    await E.run([], t => t.put('meta', { id: 'demoReady', v: true }));
  }

  /** Fills the sample database the first time it is opened, then signs in the person the link asks for. */
  E.demo = async who => {
    const fill = async () => { await E.data.reload(); if (E.data.get('meta', 'demoReady')) return; if (E.data.count('users')) await E.data.restore({}); await seed(); };
    await (navigator.locks ? navigator.locks.request('erp-demo', fill) : fill());
    const name = who === 'staff' ? 'staff' : 'owner', key = 'erp-demo-as';
    if (!E.auth.resume() || sessionStorage.getItem(key) !== name) { const u = E.data.list('users').find(x => x.username === name && x.active); if (u) E.auth._start(u); }
    sessionStorage.setItem(key, name);
  };
})(window.ERP);
