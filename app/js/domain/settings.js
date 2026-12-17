/* Company profile, settings and document numbering. Defaults live here; saved values live in the database. */
'use strict';
(function (E) {
  const U = E.util;
  const DEFAULTS = {
    general: { currencyCode: 'INR', currencySymbol: '₹', dateFormat: 'DD-MM-YYYY', fyStartMonth: 4, numberFormat: 'indian', materials: true, production: true },
    product: { needCode: false, needRack: false, autoCode: false, autoPrefix: '', autoDigits: 5, sizeUnits: ['sqft', 'ft', 'in', 'mm', 'cm', 'm', 'sqm'], sizeBoxes: 2, thicknessUnits: ['mm', 'in', 'cm'] },
    inventory: { lowStock: 10, lowStockMessage: true, allowNegative: false, updateCostOnReceipt: false, reasons: ['Physical count correction', 'Breakage or damage', 'Opening stock correction', 'Other'] },
    billing: { mrpDiscount: 0, lineDiscount: true, billDiscount: true, maxDiscount: 100, roundOff: true, layout: 'a4', defaultTax: 'gst', title: 'Invoice', titleNoGst: '', footer: 'Thank you for your business!', terms: '', showTax: true, showSignature: true, upiId: '', payee: '', printAfterSave: false },
    tax: { enabled: false, mrpInclusive: true, rates: [], defaultRateId: '' },
    /* roundSide: each side is billed up to the next multiple of this many inches. 0 bills the size as measured, which is the rule the app has always used. */
    glass: { measureIn: 'in', roundSide: 0, minSide: 6, minArea: 1, turn: true },
    archive: { months: 3, auto: false },
    rough: { lockMinutes: 15, terms: '' },
    scanner: { suffix: 'Enter', minLength: 3, maxGapMs: 40, repeatMs: 250, sound: true, stripPrefix: '', stripSuffix: '' },
    numbering: {
      invoice: { label: 'Sales invoice', prefix: 'INV-', digits: 4, fy: false }, salesReturn: { label: 'Sales return', prefix: 'SR-', digits: 4, fy: false },
      po: { label: 'Purchase order', prefix: 'PO-', digits: 4, fy: false }, grn: { label: 'Goods receipt note', prefix: 'GRN-', digits: 4, fy: false }, purchaseReturn: { label: 'Purchase return', prefix: 'PR-', digits: 4, fy: false },
      payment: { label: 'Payment', prefix: 'PAY-', digits: 4, fy: false }, batch: { label: 'Production batch', prefix: 'BAT-', digits: 4, fy: false },
      cut: { label: 'Glass cutting', prefix: 'CUT-', digits: 4, fy: false }, piece: { label: 'Glass piece or leftover', prefix: 'GL-', digits: 4, fy: false }, draft: { label: 'Draft bill', prefix: 'DR-', digits: 4, fy: false }, rough: { label: 'Rough bill', prefix: 'RB-', digits: 4, fy: false },
    },
  };
  const BLANK_COMPANY = { name: '', logo: '', address: '', stateCode: '', phone: '', email: '', website: '', gstin: '', otherDetails: '', versionId: '' };
  const DOC_STORE = { invoice: 'invoices', salesReturn: 'salesReturns', po: 'purchaseOrders', grn: 'grns', purchaseReturn: 'purchaseReturns', payment: 'payments', batch: 'batches', cut: 'cuts', piece: 'pieces', draft: 'drafts', rough: 'roughBills' };

  const get = section => Object.assign({}, DEFAULTS[section], (E.data.get('meta', section) || {}).v);

  /** Merges `patch` into a section and records what changed. */
  async function save(section, patch) {
    E.auth.need('settings.edit'); if (!Object.hasOwn(DEFAULTS, section) || section === 'numbering') throw new E.AppError('These settings are not known.');
    patch = U.pick(patch, Object.keys(DEFAULTS[section])); const before = get(section), v = Object.assign({}, before, patch);
    const changes = E.audit.diff(before, v, Object.keys(patch));
    if (!changes.length) return;
    await E.run(['meta'], async t => {
      await t.put('meta', { id: section, v });
      await E.audit.write(t, 'Settings changed', 'Settings', `${section[0].toUpperCase() + section.slice(1)} settings`, { changes });
    });
    E.emit('settings:change', section);
  }

  /* ---------- company profile ---------- */
  const company = () => Object.assign({}, BLANK_COMPANY, (E.data.get('meta', 'company') || {}).v);
  const displayName = c => ((c || company()).name || 'Your Company');
  /** Company details as they were when a document was made, so old documents never change. */
  const companyFor = doc => (doc && doc.companyVersionId ? E.data.get('companyVersions', doc.companyVersionId) : null) || Object.assign({}, BLANK_COMPANY);

  function validateCompany(c) {
    const f = {};
    if (c.email && !U.isEmail(c.email)) f.email = 'Enter a valid email address, such as office@example.com.';
    if (c.phone && !c.phone.split(/[,/]/).every(p => U.isPhone(p.trim()))) f.phone = 'Use digits only. Separate two numbers with a comma.';
    if (c.website && !/^(https?:\/\/)?[\w-]+(\.[\w-]+)+([/?#]\S*)?$/i.test(c.website)) f.website = 'Enter a valid website, such as www.example.com.';
    if (c.gstin && !U.isGstin(c.gstin)) f.gstin = 'A GSTIN has 15 characters, such as 33ABCDE1234F1Z5.';
    else if (c.gstin && c.stateCode && c.gstin.slice(0, 2) !== c.stateCode) f.gstin = `This GSTIN belongs to ${U.stateName(c.gstin.slice(0, 2)) || 'another state'}, not ${U.stateName(c.stateCode)}.`;
    if (Object.keys(f).length) throw new E.AppError('Check the highlighted fields.', f);
  }
  async function saveCompany(data, general) {
    E.auth.need('company.edit');
    const before = company();
    const c = Object.assign({}, BLANK_COMPANY, U.pick(data, Object.keys(BLANK_COMPANY)));
    for (const k of ['name', 'phone', 'email', 'website']) c[k] = U.clean(c[k]);
    c.address = String(c.address || '').trim(); c.otherDetails = String(c.otherDetails || '').trim();
    c.gstin = U.codeKey(c.gstin);
    if (c.gstin && !c.stateCode && U.stateName(c.gstin.slice(0, 2))) c.stateCode = c.gstin.slice(0, 2);
    validateCompany(c);
    const keys = Object.keys(BLANK_COMPANY).filter(k => k !== 'versionId');
    const changes = E.audit.diff(before, c, keys).map(x => (x.field === 'logo' ? { field: 'logo', from: x.from ? 'set' : '', to: x.to ? 'replaced' : 'removed' } : x));
    const gBefore = get('general'), g = Object.assign({}, gBefore, general || {});
    const gChanges = E.audit.diff(gBefore, g, Object.keys(general || {}));
    if (!changes.length && !gChanges.length) return c;
    c.versionId = changes.length ? U.uid() : before.versionId;
    await E.run(['meta', 'companyVersions'], async t => {
      if (changes.length) {
        await t.put('companyVersions', Object.assign({}, c, { id: c.versionId, at: U.now() }));
        await t.put('meta', { id: 'company', v: c });
      }
      if (gChanges.length) await t.put('meta', { id: 'general', v: g });
      await E.audit.write(t, 'Company profile changed', 'Settings', displayName(c), { changes: [...changes, ...gChanges] });
    });
    E.emit('settings:change', 'company');
    return c;
  }

  /* ---------- numbering ---------- */
  const formatNo = (cfg, n, iso) => cfg.prefix + (cfg.fy ? E.fy.label(iso) + '/' : '') + String(n).padStart(cfg.digits, '0');
  const counterKey = (type, cfg, iso) => type + (cfg.fy ? ':' + E.fy.label(iso) : '');
  const numbering = type => Object.assign({}, DEFAULTS.numbering[type], (get('numbering') || {})[type]);
  /** Takes the next free number inside the caller's transaction, so two bills can never share one. */
  async function nextNo(t, type, iso = U.isoDate()) {
    const cfg = numbering(type), row = (await t.get('meta', 'counters')) || { id: 'counters', v: {} };
    const k = counterKey(type, cfg, iso);
    let n = (row.v[k] || 0) + 1, no = formatNo(cfg, n, iso);
    while (await t.find(DOC_STORE[type], 'no', no)) no = formatNo(cfg, ++n, iso);
    await t.put('meta', { id: 'counters', v: Object.assign({}, row.v, { [k]: n }) });
    return no;
  }
  /** The next number in the running count, before the prefix is added. */
  const nextCount = (type, cfg = numbering(type), iso = U.isoDate()) => ((E.data.get('meta', 'counters') || { v: {} }).v[counterKey(type, cfg, iso)] || 0) + 1;
  const peekNo = (type, iso = U.isoDate()) => formatNo(numbering(type), nextCount(type, undefined, iso), iso);
  async function saveNumbering(all, nextNumbers) {
    E.auth.need('settings.edit');
    for (const [type, c] of Object.entries(all)) {
      if (!Object.hasOwn(DEFAULTS.numbering, type)) throw new E.AppError('This kind of document is not known.');
      if (!c.prefix) throw new E.AppError(`Enter a prefix for ${DEFAULTS.numbering[type].label.toLowerCase()}.`);
      if (Object.entries(all).some(([o, x]) => o !== type && x.prefix === c.prefix)) throw new E.AppError(`Two documents use the prefix “${c.prefix}”. Give each its own.`);
    }
    await E.run(['meta'], async t => {
      const row = (await t.get('meta', 'counters')) || { id: 'counters', v: {} }, v = Object.assign({}, row.v);
      for (const [type, n] of Object.entries(nextNumbers)) v[counterKey(type, Object.assign({}, DEFAULTS.numbering[type], all[type]), U.isoDate())] = Math.max(0, n - 1);
      await t.put('meta', { id: 'numbering', v: all });
      await t.put('meta', { id: 'counters', v });
      await E.audit.write(t, 'Settings changed', 'Settings', 'Document numbering');
    });
    E.emit('settings:change', 'numbering');
  }

  E.settings = { DEFAULTS, get, save, company, displayName, companyFor, saveCompany, numbering, nextNo, nextCount, peekNo, formatNo, saveNumbering,
    moduleOn: m => m === 'production' ? get('general').production && get('general').materials : get('general')[m] };
})(window.ERP);
