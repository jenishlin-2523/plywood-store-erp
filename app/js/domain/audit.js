/* Audit trail. Entries are written inside the same transaction as the change they describe. */
'use strict';
(function (E) {
  const U = E.util;
  const show = v => (Array.isArray(v) || (v && typeof v === 'object') ? JSON.stringify(v) : String(v ?? ''));
  E.audit = {
    /** Lists the fields whose value differs. */
    diff: (a, b, keys) => keys.filter(k => show(a && a[k]) !== show(b && b[k])).map(k => ({ field: k, from: show(a && a[k]), to: show(b && b[k]) })),
    write(t, action, entity, detail, extra) {
      const me = E.auth.user();
      return t.put('audit', Object.assign({ id: U.uid(), at: U.now(), userId: me ? me.id : '', user: me ? me.name : 'System', role: me ? E.auth.roleName(me) : '', action, entity, detail }, extra));
    },
    log: (action, entity, detail, extra) => E.run([], t => E.audit.write(t, action, entity, detail, extra)),
  };
  /** Transaction that always includes the audit and meta stores. */
  E.run = async (stores, work) => {
    let t; const res = await E.data.tx([...new Set([...stores, 'audit', 'meta'])], api => { t = api; return work(api); });
    if (t.low) E.emit('stock:low', [...t.low.values()]);     // filled in by E.stock.apply, announced only once the save went through
    return res;
  };
})(window.ERP);
