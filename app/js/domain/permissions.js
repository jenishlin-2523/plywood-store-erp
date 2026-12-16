/* What can be permitted, and what each starting role is given. Administrators can change roles later. */
'use strict';
(function (E) {
  const GROUPS = [
    ['Dashboard', [['dashboard.view', 'See the dashboard']]],
    ['Product Master', [['products.view', 'See products'], ['products.create', 'Add products'], ['products.edit', 'Edit products'], ['products.delete', 'Delete products'],
      ['products.costView', 'See Purchase price'], ['products.costEdit', 'Change Purchase price'], ['products.import', 'Import from Excel'], ['products.export', 'Export to Excel']]],
    ['Inventory', [['inventory.view', 'See stock and movements'], ['inventory.receive', 'Receive stock'], ['inventory.issue', 'Record defect stock'], ['inventory.adjust', 'Adjust stock'], ['inventory.transfer', 'Move stock between racks']]],
    ['Categories, brands and units', [['masters.view', 'See masters'], ['masters.edit', 'Add and edit masters']]],
    ['Billing and sales', [['billing.create', 'Make bills'], ['billing.priceEdit', 'Change the selling price on a bill'], ['billing.discountOverride', 'Go above the discount limit'], ['sales.view', 'See invoices'], ['sales.return', 'Record sales returns']]],
    ['Customers', [['customers.view', 'See customers'], ['customers.edit', 'Add and edit customers']]],
    ['Purchases', [['purchases.view', 'See purchases'], ['purchases.order', 'Create purchase orders'], ['purchases.receive', 'Record goods receipts'], ['purchases.return', 'Record purchase returns']]],
    ['Suppliers', [['suppliers.view', 'See suppliers'], ['suppliers.edit', 'Add and edit suppliers']]],
    ['Raw materials and production', [['materials.view', 'See raw materials'], ['materials.edit', 'Manage raw materials'], ['production.view', 'See production'], ['production.edit', 'Manage production']]],
    ['Accounts and reports', [['payments.view', 'See payments and dues'], ['payments.record', 'Record payments'], ['reports.view', 'See stock reports'], ['finance.view', 'See financial reports'], ['reports.export', 'Export reports']]],
    ['Administration', [['company.edit', 'Edit the company profile'], ['settings.edit', 'Change settings'], ['users.manage', 'Manage users'], ['roles.manage', 'Manage roles and permissions'], ['audit.view', 'See the audit log'],
      ['data.backup', 'Download backups'], ['data.erase', 'Restore backups and erase data']]],
  ];
  const ALL = GROUPS.flatMap(g => g[1].map(p => p[0]));
  const in_ = (...prefixes) => ALL.filter(p => prefixes.some(x => p === x || (x.endsWith('.') && p.startsWith(x))));

  E.permissions = {
    GROUPS, ALL,
    label: p => (GROUPS.flatMap(g => g[1]).find(x => x[0] === p) || [p, p])[1],
    DEFAULT_ROLES: [
      { id: 'super-admin', name: 'Super Admin', locked: true, perms: ALL },
      { id: 'administrator', name: 'Administrator', perms: ALL.filter(p => p !== 'data.erase') },
      { id: 'inventory-manager', name: 'Inventory Manager', perms: in_('dashboard.', 'products.view', 'products.create', 'products.edit', 'products.costView', 'products.export', 'inventory.', 'masters.', 'suppliers.view', 'purchases.view', 'purchases.receive', 'materials.', 'production.', 'reports.') },
      { id: 'purchase-staff', name: 'Purchase Staff', perms: in_('dashboard.', 'products.view', 'products.costView', 'products.costEdit', 'inventory.view', 'inventory.receive', 'masters.view', 'suppliers.', 'purchases.', 'materials.view', 'reports.view') },
      { id: 'sales-staff', name: 'Sales / Billing Staff', perms: in_('dashboard.', 'products.view', 'products.costView', 'inventory.view', 'customers.', 'billing.create', 'sales.', 'payments.record') },
      { id: 'accounts-staff', name: 'Accounts Staff', perms: in_('dashboard.', 'products.view', 'products.costView', 'inventory.view', 'customers.view', 'suppliers.view', 'purchases.view', 'sales.view', 'payments.', 'reports.', 'finance.') },
      { id: 'viewer', name: 'Viewer', perms: in_('dashboard.', 'products.view', 'products.costView', 'inventory.view', 'masters.view', 'reports.view') },
    ],
  };
})(window.ERP);
