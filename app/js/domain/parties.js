/* Suppliers and customers. Documents keep a copy of these details from the day they were made. */
'use strict';
(function (E) {
  const U = E.util;
  const KIND = { suppliers: { one: 'Supplier', perm: 'suppliers.edit' }, customers: { one: 'Customer', perm: 'customers.edit' } };
  const all = kind => E.data.list(kind).sort((a, b) => U.natural(a.name, b.name));

  /* A party can be saved without a name. It is then listed under the first other detail it has. */
  const nameOf = d => [d.name, d.contact, d.phone, d.email].map(U.clean).find(Boolean) || 'No name';
  function check(kind, d, id) {
    const f = {}, name = nameOf(d), gstin = U.codeKey(d.gstin);
    if (d.phone && !U.isPhone(U.clean(d.phone))) f.phone = 'Enter a valid phone number.';
    if (d.email && !U.isEmail(U.clean(d.email))) f.email = 'Enter a valid email address.';
    if (gstin && !U.isGstin(gstin)) f.gstin = 'A GSTIN has 15 characters, such as 33ABCDE1234F1Z5.';
    else if (gstin && d.stateCode && gstin.slice(0, 2) !== d.stateCode) f.gstin = `This GSTIN belongs to ${U.stateName(gstin.slice(0, 2)) || 'another state'}.`;
    const same = name !== 'No name' && all(kind).find(x => x.id !== id && U.key(x.name) === U.key(name) && (x.phone || '').replace(/\D/g, '') === String(d.phone || '').replace(/\D/g, ''));
    if (same) f.name = `${same.name} is already saved${same.phone ? ' with this phone number' : ''}.`;
    return f;
  }
  function record(kind, d, old) {
    const gstin = U.codeKey(d.gstin);
    return Object.assign({}, old || { id: U.uid(), createdAt: U.now(), createdBy: E.auth.user().name }, {
      name: nameOf(d), phone: U.clean(d.phone), email: U.clean(d.email), address: String(d.address || '').trim(), gstin, stateCode: d.stateCode || (U.stateName(gstin.slice(0, 2)) ? gstin.slice(0, 2) : ''), active: d.active === undefined ? (old ? old.active : true) : !!d.active,
    }, kind === 'suppliers' ? { contact: U.clean(d.contact) } : {});
  }
  async function save(kind, id, d) {
    E.auth.need(KIND[kind].perm);
    const f = check(kind, d, id); if (Object.keys(f).length) throw new E.AppError('Check the highlighted fields.', f);
    const old = id ? E.data.get(kind, id) : null, rec = record(kind, d, old), one = KIND[kind].one; if (id && !old) throw new E.AppError(`This ${one.toLowerCase()} no longer exists.`);
    rec.rev = ((old && old.rev) || 0) + 1; rec.updatedBy = E.auth.user().name;
    await E.run([kind], async t => {
      if (old) E.sameRev(await t.get(kind, id), d.baseRev, one.toLowerCase());
      await t.put(kind, rec);
      await E.audit.write(t, old ? `${one} changed` : `${one} added`, one, rec.name, { entityId: rec.id, changes: old ? E.audit.diff(old, rec, ['name', 'contact', 'phone', 'email', 'address', 'gstin', 'stateCode', 'active']) : [] });
    });
    return rec;
  }
  /** The part of a supplier or customer that a document stores. */
  const snapshot = p => ({ name: p.name, phone: p.phone || '', address: p.address || '', gstin: p.gstin || '', stateCode: p.stateCode || '' });

  E.parties = { KIND, all, active: kind => all(kind).filter(p => p.active), check, record, save, snapshot };
})(window.ERP);
