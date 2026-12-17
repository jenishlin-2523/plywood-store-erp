/* What each signed-in person's device is given. The screens hide what a role may not see, but a device could be inspected, so
 * records are left out here, on the server, before they are sent. */
'use strict';

module.exports = E => {
  const PRODUCTS = ['products.view', 'inventory.view', 'billing.create', 'glass.view', 'purchases.view', 'purchases.order', 'purchases.receive', 'materials.view', 'production.view', 'dashboard.view', 'reports.view', 'finance.view', 'sales.view', 'masters.view'];
  const GLASS = ['glass.view', 'billing.create', 'inventory.view', 'reports.view'], EVERYONE = null;
  const drop = (o, ...keys) => { const r = Object.assign({}, o); for (const k of keys) delete r[k]; return r; };
  const SALE = new Set(['SALE', 'SALE_RETURN', 'SALE_CANCEL']);

  /* store: [permissions, any one of which is enough, (record, can) => what is sent] */
  const RULES = {
    meta: [EVERYONE, r => (r.id === 'roughLock' ? { id: r.id, v: true } : r)],      // only that a password exists
    companyVersions: [EVERYONE], categories: [EVERYONE], brands: [EVERYONE], units: [EVERYONE],
    users: [EVERYONE, (u, can, me) => (u.id === me.id || can('users.manage') ? drop(u, 'pass') : can('roles.manage') ? E.util.pick(u, ['id', 'name', 'username', 'roleId', 'active']) : null)],
    roles: [EVERYONE, (r, can, me) => (r.id === me.roleId || can('users.manage') || can('roles.manage') || can('audit.view') ? r : null)],
    products: [PRODUCTS, (p, can) => (can('products.costView') ? p : drop(p, 'purchasePrice'))], stockLevels: [PRODUCTS], barcodes: [PRODUCTS],
    moves: [['inventory.view', 'reports.view'], (m, can) => (can('products.costView') || SALE.has(m.type) ? m : drop(m, 'rate'))],
    suppliers: [['suppliers.view', 'suppliers.edit', 'purchases.view', 'purchases.order', 'purchases.receive', 'finance.view']],
    customers: [['customers.view', 'customers.edit', 'billing.create', 'sales.view', 'finance.view']],
    purchaseOrders: [['purchases.view', 'purchases.order', 'purchases.receive']],
    grns: [['purchases.view', 'purchases.receive', 'purchases.return', 'payments.view', 'finance.view']], purchaseReturns: [['purchases.view', 'purchases.return', 'payments.view', 'finance.view']],
    invoices: [['sales.view', 'sales.return', 'sales.cancel', 'payments.view', 'finance.view']], salesReturns: [['sales.view', 'sales.return', 'payments.view', 'finance.view']],
    payments: [['payments.view', 'payments.record', 'sales.view', 'purchases.view', 'finance.view']],
    drafts: [['billing.create']],
    materials: [['materials.view', 'materials.edit', 'billing.create', 'production.view', 'inventory.view'], (m, can) => (can('materials.view') || can('production.view') || !(m.sellingPrice > 0) ? m : drop(m, 'rate'))],      // without a selling price, a material is billed at its rate
    materialMoves: [['materials.view']], boms: [['production.view', 'materials.view']],
    batches: [['production.view', 'materials.view', 'billing.create', 'inventory.view'], (b, can) => (can('production.view') ? b : { id: b.id, no: b.no, at: b.at, date: b.date, status: b.status, archivedAt: b.archivedAt, lines: b.lines.map(l => ({ materialId: l.materialId, required: l.required })) })],      // how much material is set aside
    cuts: [GLASS], pieces: [GLASS], pieceMoves: [GLASS],
    roughBills: [['rough.use']],
    audit: [['audit.view']],
  };
  const COST = ['cost', 'purchasePrice'];
  /** Removes secrets, and costs the person may not see, at any depth. Returns a copy when something had to go. */
  function strip(x, cost) {
    if (Array.isArray(x)) { let out = x; x.forEach((v, i) => { const n = strip(v, cost); if (n !== v) { if (out === x) out = x.slice(); out[i] = n; } }); return out; }
    if (!x || typeof x !== 'object') return x;
    let out = x; for (const k of Object.keys(x)) { if (k === 'pass' || (!cost && COST.includes(k))) { if (out === x) out = Object.assign({}, x); delete out[k]; continue; } const n = strip(x[k], cost); if (n !== x[k]) { if (out === x) out = Object.assign({}, x); out[k] = n; } }
    return out;
  }

  /** Permissions are read from the saved role, never from what a device says. */
  function viewer(user) {
    const role = E.data.get('roles', user.roleId) || { perms: [] }, all = user.roleId === 'super-admin', can = p => all || role.perms.includes(p);
    const cost = can('products.costView'), old = can('archive.view'), open = Object.fromEntries(Object.entries(RULES).map(([s, [any]]) => [s, !any || any.some(can)]));
    return {
      can, cost,
      /** Changes when the person may see other things than before, so the device loads everything again. */
      scope: [user.id, ...(all ? ['*'] : E.permissions.ALL.filter(can))].join(','),
      /** Are archived records kept from this person? Their reports say so. */
      hides: () => !old && Object.keys(E.archive.KINDS).some(s => open[s] && E.data.list(s).some(r => r.archivedAt)),
      row(store, r) { if (!open[store] || (r.archivedAt && !old)) return null; const f = RULES[store][1], x = f ? f(r, can, user) : r; return x && strip(x, cost); },
      result: x => strip(x, cost),
    };
  }
  for (const s of Object.keys(E.SCHEMA)) if (!RULES[s]) throw new Error(`No rule says who may see "${s}". Add it to server/see.js.`);
  return viewer;
};
