/* Installing the app on a phone or computer. The app itself works the same without this. */
'use strict';
(function () {
  const button = document.getElementById('install'); let ask = null;
  if ('serviceWorker' in navigator && location.protocol !== 'file:') addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(e => console.warn('The app cannot be opened offline here:', e.message)));
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); ask = e; button.hidden = false; });      // only where the browser can install it, and only until it is installed
  addEventListener('appinstalled', () => { ask = null; button.hidden = true; });
  button.onclick = async () => { if (!ask) return; const e = ask; ask = null; button.hidden = true; e.prompt(); await e.userChoice; };
})();
