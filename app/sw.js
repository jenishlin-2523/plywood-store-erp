/* Keeps the app's own files on the device, so the app opens without a connection.
 *
 * Only files are kept here, never records: requests to /api/ are not touched. With the shared server, the records for reading
 * come from the copy in js/data/remote.js, and nothing can be saved without a connection.
 *
 * The server adds ?v=... to every file name, and that changes with each version. Such a file is taken from the device. All
 * other files are asked for first and taken from the device only when there is no answer, so a new version is never missed. */
'use strict';
const CACHE = 'erp-files-1', LATER = ['js/vendor/zxing.min.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];      // LATER: not named in the page, but needed
const at = p => new URL(p, registration.scope).href, HOME = at('./');

/** Every file the page names, so that all of them belong to the same version. */
const namedIn = html => [...html.matchAll(/(?:src|href)="((?:js|css|icons)\/[^"]+)"/g)].map(m => at(m[1]));
async function keepPage(answer) {
  const html = await answer.clone().text(), files = [...new Set([...namedIn(html), ...LATER.map(at)])], c = await caches.open(CACHE);
  const missing = []; for (const f of files) if (!await c.match(f) || !f.includes('?v=')) missing.push(f);
  const got = await Promise.all(missing.map(async f => [f, await fetch(f, { cache: 'no-cache' })])); if (got.some(([, r]) => !r.ok)) throw new Error('A file of the app could not be loaded.');
  for (const [f, r] of got) await c.put(f, r); await c.put(HOME, answer);
  const want = new Set([HOME, ...files]); for (const k of await c.keys()) if (!want.has(k.url)) await c.delete(k);      // files of an older version
}

addEventListener('install', e => e.waitUntil(fetch(HOME, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error('The app could not be loaded.'); return keepPage(r); }).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith('erp-files-') && k !== CACHE) await caches.delete(k); await clients.claim(); })()));

async function soon(request, ms) { const stop = new AbortController(), t = setTimeout(() => stop.abort(), ms); try { return await fetch(request, { signal: stop.signal }); } finally { clearTimeout(t); } }
async function answer(e) {
  const r = e.request, page = r.mode === 'navigate', key = page ? HOME : r.url, c = await caches.open(CACHE);
  if (!page && r.url.includes('?v=')) { const had = await c.match(key); if (had) return had; }
  try {
    const got = await soon(page ? new Request(HOME, { cache: 'no-cache', credentials: 'same-origin' }) : r, page ? 6000 : 20000);
    if (got.ok && page) { const was = await c.match(HOME), same = was && await was.text() === await got.clone().text(); if (!same) e.waitUntil(keepPage(got.clone()).catch(() => {})); } else if (got.ok && got.type === 'basic') e.waitUntil(c.put(key, got.clone()));
    if (page && got.status >= 500) throw new Error('The server is not answering.');
    return got;
  } catch (err) { const had = await c.match(key); if (had) return had; throw err; }
}
addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(HOME)) return;
  const rel = u.href.slice(HOME.length); if (rel.startsWith('api/') || (e.request.mode === 'navigate' && !/^(index\.html)?([?#].*)?$/.test(rel))) return;
  e.respondWith(answer(e));
});
