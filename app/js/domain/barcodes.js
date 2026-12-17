/* Barcodes of products and raw materials. An item can have several, and a barcode belongs to one item only: it is the key of
 * its record, so the database itself refuses a second one. A product's Code can still be scanned as before. */
'use strict';
(function (E) {
  const U = E.util, key = U.codeKey;
  const NAMES = { products: 'product', materials: 'raw material' };
  let memo = null; const reset = () => { memo = null; }; E.on('data:change', reset); E.on('data:remote', reset);
  const byItem = () => { if (!memo) { memo = new Map(); for (const b of E.data.list('barcodes').sort((x, y) => x.at - y.at)) memo.set(b.itemId, [...(memo.get(b.itemId) || []), b.code]); } return memo; };
  /** The barcodes of one item, oldest first. */
  const of = itemId => byItem().get(itemId) || [];
  const nameOf = (kind, id) => { const x = kind === 'products' ? E.products.get(id) : E.data.get('materials', id); return x ? x.name : 'a deleted item'; };

  /** "890123, 890124" or a list -> clean list without repeats. */
  const read = v => (Array.isArray(v) ? v : String(v ?? '').split(/[\n,;]+/)).map(x => String(x).trim().replace(/\s+/g, ' ')).filter((x, i, l) => x && l.findIndex(y => key(y) === key(x)) === i);
  /** Why these barcodes cannot be given to this item, or '' when they can. itemId is blank for a new item. */
  function problem(list, itemId = '') {
    for (const c of list) {
      if (c.length > 60) return 'A barcode can have up to 60 characters.';
      const b = E.data.get('barcodes', key(c)); if (b && b.itemId !== itemId) return `Barcode ${c} already belongs to ${nameOf(b.kind, b.itemId)}.`;
      const other = E.products.allByCode(c).find(p => p.id !== itemId); if (other) return `${c} is already the Code of ${other.name}.`;
      const m = E.data.list('materials').find(x => x.codeKey === key(c) && x.id !== itemId); if (m) return `${c} is already the code of the raw material ${m.name}.`;
    }
    return '';
  }
  /** Makes `list` the barcodes of an item, inside the caller's transaction (stores: barcodes). Returns what changed, for the audit. */
  async function write(t, kind, itemId, list) {
    const had = (await t.all('barcodes')).filter(b => b.itemId === itemId), want = new Map(list.map(c => [key(c), c])), me = E.auth.user();
    const gone = had.filter(b => !want.has(b.id)), fresh = [...want].filter(([k]) => !had.some(b => b.id === k));
    for (const b of gone) await t.remove('barcodes', b.id);
    for (const [k, code] of fresh) {
      const b = await t.get('barcodes', k); if (b) throw new E.AppError(`Barcode ${code} already belongs to ${nameOf(b.kind, b.itemId)}.`, { barcode: 'This barcode is already in use.' });
      await t.put('barcodes', { id: k, code, kind, itemId, at: U.now(), by: me ? me.name : 'System' });
    }
    return gone.length || fresh.length ? [{ field: 'barcode', from: had.map(b => b.code).join(', '), to: list.join(', ') }] : [];
  }
  /** Links a barcode to an item that already exists, for example one that was just scanned and not found. */
  async function add({ code, kind = 'products', itemId }) {
    E.auth.need('barcodes.manage'); if (!NAMES[kind]) throw new E.AppError('Choose a product.');
    const [c] = read([code]); if (!c) throw new E.AppError('Scan or type the barcode.', { barcode: 'Scan or type the barcode.' });
    const x = itemId && (kind === 'products' ? E.products.get(itemId) : E.data.get('materials', itemId)); if (!x || x.deletedAt) throw new E.AppError(`Choose a ${NAMES[kind]}.`, { item: `Choose a ${NAMES[kind]} from the list.` });
    const bad = problem([c], itemId); if (bad) throw new E.AppError(bad, { barcode: bad });
    await E.run(['barcodes'], async t => {
      const changes = await write(t, kind, itemId, [...of(itemId), c]); if (!changes.length) throw new E.AppError(`${x.name} already has this barcode.`);
      await E.audit.write(t, 'Barcode added', kind === 'products' ? 'Product' : 'Raw material', `${c} to ${x.name}`, { entityId: itemId, changes });
    });
    return c;
  }

  /* ---------- making barcodes ---------- */
  const checkDigit = d12 => String((10 - [...d12].reduce((s, d, i) => s + +d * (i % 2 ? 3 : 1), 0) % 10) % 10);
  /** The next free barcode for goods that came without one. EAN-13 numbers starting with 20 are set aside for use inside a shop. */
  async function next() {
    E.auth.need('barcodes.manage');
    return E.run(['barcodes', 'products'], async t => {
      const row = (await t.get('meta', 'counters')) || { id: 'counters', v: {} }; let n = row.v.barcode || 0, code;
      do { const d = '20' + String(++n).padStart(10, '0'); code = d + checkDigit(d); } while (await t.get('barcodes', code) || await t.find('products', 'codeKey', code));
      await t.put('meta', { id: 'counters', v: Object.assign({}, row.v, { barcode: n }) }); return code;
    });
  }

  /* ---------- looking up a scanned code ---------- */
  function matches(code) {
    const k = key(code), out = [], push = (kind, id) => { if (!out.some(x => x.id === id)) out.push({ kind, id }); }; if (!k) return out;
    const b = E.data.get('barcodes', k);
    if (b && (b.kind === 'products' ? (E.data.get('products', b.itemId) || { deletedAt: 1 }).deletedAt === undefined : E.settings.moduleOn('materials'))) push(b.kind, b.itemId);
    E.products.allByCode(code).forEach(p => push('products', p.id));
    if (E.settings.moduleOn('materials')) E.data.list('materials').filter(m => m.active && m.codeKey === k).forEach(m => push('materials', m.id));
    E.data.list('pieces').filter(p => p.qty > 0 && key(p.no) === k).forEach(p => push('pieces', p.id));
    return out;
  }
  /** Everything a scanned or typed code stands for: [{ kind: 'products' | 'materials' | 'pieces', id }]. Cameras and scanners may add or drop the leading 0 of a UPC code. */
  function find(code) {
    const c = String(code).trim(), hit = matches(c); if (hit.length || !/^\d{12,13}$/.test(c)) return hit;
    return c.length === 12 ? matches('0' + c) : c[0] === '0' ? matches(c.slice(1)) : hit;
  }

  E.barcodes = { of, read, problem, write, add, next, find, checkDigit };
})(window.ERP);
