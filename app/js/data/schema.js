/* What is stored. Used by the browser database (data/db.js) and by the shared server (server/store.js), so both keep
 * the same records and the same uniqueness rules. Every store is keyed by "id". */
'use strict';
window.ERP = window.ERP || {};
(function (E) {
  const no = [['no', { unique: true }]], item = [['itemId', {}]];
  E.SCHEMA_VERSION = 4;                                    // 2: products may share a code. 3: barcodes, glass cutting, drafts, rough bills. 4: who may delete raw materials
  E.SCHEMA = {
    meta: [], companyVersions: [], users: [['username', { unique: true }]], roles: [],
    categories: [], brands: [], units: [],
    products: [['codeKey', {}]], stockLevels: [], moves: item,
    barcodes: item,                                        // id is the barcode itself, so the database cannot hold one twice
    suppliers: [], customers: [],
    purchaseOrders: no, grns: no, purchaseReturns: no,
    invoices: no, salesReturns: no, payments: no, drafts: no,
    materials: [['codeKey', { unique: true }]], materialMoves: item, boms: [], batches: no,
    cuts: no, pieces: no, pieceMoves: item,                // glass cutting, the pieces and leftovers it makes, and their history
    roughBills: no,                                        // never part of stock, sales or GST
    audit: [],
  };
})(window.ERP);
