/* Upgrades records saved by an earlier version. Runs once when the records are opened, and after an old backup is restored.
 * It only adds what is missing. Products, stock, bills and everything else stay as they were saved. */
'use strict';
(function (E) {
  E.migrate = async () => {
    const at = E.data.get('meta', 'schema'); if (!E.data.count('users') || (at && at.v >= E.SCHEMA_VERSION)) return false;
    await E.data.tx(['meta', 'roles', 'audit'], async t => {
      for (const r of await t.all('roles')) {
        const perms = r.locked ? [...E.permissions.ALL] : E.permissions.withNew(r.perms || []);
        if (perms.length !== (r.perms || []).length) await t.put('roles', Object.assign({}, r, { perms }));
      }
      await t.put('meta', { id: 'schema', v: E.SCHEMA_VERSION });
      await E.audit.write(t, 'Records upgraded', 'System', `To version ${E.SCHEMA_VERSION}. Saved roles were given the permissions for barcodes, glass cutting, rough bills, bill changes and the archive that match what they could already do.`);
    });
    return true;
  };
})(window.ERP);
