/* Start-up: choose the database, open it, restore the session and show the first page. */
'use strict';
(function (E) {
  const query = new URLSearchParams(location.search), demo = query.has('demo');
  async function start() {
    if (!window.indexedDB) throw new E.AppError('This browser cannot store records. Use a current version of Chrome, Edge, Firefox or Safari, and not a private window.');
    if (E.server) await E.server.start();                  // the records are on the shared server
    else { await E.data.open(demo ? E.DEMO_DB : 'erp'); await E.migrate(); if (demo) await E.demo(query.get('demo')); else E.auth.resume(); }
    E.router.init(); E.router.render(); E.lowStock.summary(); E.archive.daily().catch(e => console.error(e));
  }
  start().catch(e => {
    console.error(e); document.getElementById('splash').hidden = true;
    const box = document.getElementById('login'); box.hidden = false;
    box.innerHTML = `<div class="login-box"><h1>The app could not start</h1><p>${E.util.esc(e instanceof E.AppError ? e.message : 'The records on this device could not be opened. Close other tabs of this app, check that the browser is not in private mode, and reload.')}</p><p><button type="button" class="btn primary">Try again</button></p></div>`;
    box.querySelector('button').onclick = () => location.reload();
  });
})(window.ERP);
