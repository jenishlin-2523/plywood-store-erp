/* What can be permitted, and what each starting role is given. Administrators can change roles later. */
'use strict';
(function (E) {
  const GROUPS = [
    ['Dashboard', [['dashboard.view', 'See the dashboard']]],
    ['Product Master', [['products.view', 'See products'], ['products.create', 'Add products'], ['products.edit', 'Edit products'], ['products.delete', 'Delete products'],
      ['products.costView', 'See Purchase price'], ['products.costEdit', 'Change Purchase price'], ['barcodes.manage', 'Add, change and remove barcodes'], ['products.import', 'Import from Excel'], ['products.export', 'Export to Excel']]],
    ['Inventory', [['inventory.view', 'See stock and movements'], ['inventory.receive', 'Receive stock'], ['inventory.issue', 'Record defect stock'], ['inventory.adjust', 'Adjust stock'], ['inventory.transfer', 'Move stock between racks']]],
    ['Glass cutting', [['glass.view', 'See glass cutting and leftovers'], ['glass.cut', 'Cut glass and manage leftovers']]],
    ['Categories, brands and units', [['masters.view', 'See masters'], ['masters.edit', 'Add and edit masters']]],
    ['Billing and sales', [['billing.create', 'Make bills'], ['billing.priceEdit', 'Change the selling price on a bill'], ['billing.discountOverride', 'Go above the discount limit'], ['billing.taxMode', 'Choose GST or Without GST on a bill'], ['billing.finalAmount', 'Change the final amount of a bill'], ['sales.view', 'See invoices'], ['sales.return', 'Record sales returns'], ['sales.cancel', 'Cancel and change saved bills'], ['rough.use', 'Use rough bills']]],
    ['Customers', [['customers.view', 'See customers'], ['customers.edit', 'Add and edit customers']]],
    ['Purchases', [['purchases.view', 'See purchases'], ['purchases.order', 'Create purchase orders'], ['purchases.receive', 'Record goods receipts'], ['purchases.return', 'Record purchase returns']]],
    ['Suppliers', [['suppliers.view', 'See suppliers'], ['suppliers.edit', 'Add and edit suppliers']]],
    ['Raw materials and production', [['materials.view', 'See raw materials'], ['materials.edit', 'Manage raw materials'], ['materials.delete', 'Delete raw materials'], ['production.view', 'See production'], ['production.edit', 'Manage production']]],
    ['Accounts and reports', [['payments.view', 'See payments and dues'], ['payments.record', 'Record payments'], ['reports.view', 'See stock reports'], ['finance.view', 'See financial reports'], ['reports.export', 'Export reports']]],
    ['Administration', [['company.edit', 'Edit the company profile'], ['settings.edit', 'Change settings'], ['users.manage', 'Manage users'], ['roles.manage', 'Manage roles and permissions'], ['audit.view', 'See the audit log'],
      ['archive.view', 'See archived records'], ['archive.manage', 'Archive records and bring them back'], ['data.backup', 'Download backups'], ['data.erase', 'Restore backups and erase data']]],
  ];
  const ALL = GROUPS.flatMap(g => g[1].map(p => p[0]));
  const in_ = (...prefixes) => ALL.filter(p => prefixes.some(x => p === x || (x.endsWith('.') && p.startsWith(x))));

  /* Permissions added after the first version, and the older one that earns each. Roles saved earlier get them by this rule
   * once, when the records are upgraded (domain/migrate.js). After that an administrator decides: SINCE says which version of
   * the records brought each one, so that an upgrade never gives back something that was taken away later. */
  const EARNED_BY = { 'barcodes.manage': 'products.edit', 'glass.view': 'inventory.view', 'glass.cut': 'billing.create', 'billing.taxMode': 'billing.create', 'billing.finalAmount': 'billing.discountOverride', 'sales.cancel': 'settings.edit', 'rough.use': 'settings.edit', 'archive.view': 'finance.view', 'archive.manage': 'settings.edit', 'materials.delete': 'products.delete' };
  const SINCE = { 'materials.delete': 4 }, isNew = (p, from) => (SINCE[p] || 3) > from;
  /** from: the version of the records the role was saved with. 0: everything the role has earned. */
  const withNew = (perms, from = 0) => ALL.filter(p => perms.includes(p) || (isNew(p, from) && ((EARNED_BY[p] && perms.includes(EARNED_BY[p])) || (p === 'glass.cut' && perms.includes('inventory.adjust')))));

  E.permissions = {
    GROUPS, ALL, EARNED_BY, withNew,
    label: p => (GROUPS.flatMap(g => g[1]).find(x => x[0] === p) || [p, p])[1],
    DEFAULT_ROLES: [
      { id: 'super-admin', name: 'Super Admin', locked: true, perms: ALL },
      { id: 'administrator', name: 'Administrator', perms: ALL.filter(p => p !== 'data.erase') },
      { id: 'inventory-manager', name: 'Inventory Manager', perms: in_('dashboard.', 'products.view', 'products.create', 'products.edit', 'products.costView', 'products.export', 'inventory.', 'masters.', 'suppliers.view', 'purchases.view', 'purchases.receive', 'materials.view', 'materials.edit', 'production.', 'reports.') },
      { id: 'purchase-staff', name: 'Purchase Staff', perms: in_('dashboard.', 'products.view', 'products.costView', 'products.costEdit', 'inventory.view', 'inventory.receive', 'masters.view', 'suppliers.', 'purchases.', 'materials.view', 'reports.view') },
      { id: 'sales-staff', name: 'Sales / Billing Staff', perms: in_('dashboard.', 'products.view', 'products.costView', 'inventory.view', 'customers.', 'billing.create', 'sales.view', 'sales.return', 'payments.record') },
      { id: 'accounts-staff', name: 'Accounts Staff', perms: in_('dashboard.', 'products.view', 'products.costView', 'inventory.view', 'customers.view', 'suppliers.view', 'purchases.view', 'sales.view', 'payments.', 'reports.', 'finance.') },
      { id: 'viewer', name: 'Viewer', perms: in_('dashboard.', 'products.view', 'products.costView', 'inventory.view', 'masters.view', 'reports.view') },
    ].map(r => (r.locked ? r : Object.assign(r, { perms: withNew(r.perms) }))),
  };
})(window.ERP);
