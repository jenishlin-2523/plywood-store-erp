/* Everything that changes records. With the shared server, a device sends the name of one of these and its arguments, and the
 * server runs the same function from this folder. A name that is not listed here is refused. */
'use strict';
(function (E) {
  E.OPS = {
    auth: ['saveUser', 'changeOwnPassword', 'saveRole', 'removeRole'],
    settings: ['save', 'saveCompany', 'saveNumbering'],
    masters: ['save', 'setActive'],
    units: ['convert'],
    products: ['create', 'update', 'remove'],
    importer: ['commit'],
    tax: ['saveRates'],
    parties: ['save'],
    stock: ['receive', 'defect', 'adjust', 'transfer', 'setLevel'],
    barcodes: ['add', 'next'],
    glass: ['cut', 'cancelCut', 'addLeftover', 'editPiece', 'toWaste'],
    sales: ['createInvoice', 'cancelInvoice', 'createReturn', 'saveDraft', 'removeDraft'],
    purchases: ['saveOrder', 'endOrder', 'createReceipt', 'createReturn'],
    payments: ['record'],
    production: ['saveMaterial', 'moveMaterial', 'setMaterialActive', 'removeMaterial', 'saveBom', 'plan', 'allocate', 'start', 'complete', 'cancel'],
    rough: ['setPassword', 'unlock', 'lock', 'save', 'remove'],
    archive: ['run', 'bringBack'],
    backup: ['create', 'restore', 'erase', 'clearRecords'],
    audit: ['log'],
  };
  /** Audit entries a device may add by itself: files it made from records it already has. Everything else is written by the server. */
  E.DEVICE_LOGS = ['Products exported', 'Invoices exported', 'Report exported', 'Audit log exported'];
  /** Shortest password for the shared server, which can be reached from outside the shop. */
  E.SERVER_MIN_PASS = 8;
})(window.ERP);
