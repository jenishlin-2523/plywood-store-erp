/* Barcode scanning with a camera, for phones and laptops. Reads with the browser's own detector where there is one, otherwise with
 * the ZXing library, which is loaded only when it is needed. Pictures stay on the device. */
'use strict';
(function (E) {
  const ui = E.ui, U = E.util, esc = U.esc, $ = ui.$;
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code', 'data_matrix'];
  const GAP = 1300;                                           // the same label counts again after it has been out of sight this long
  let engine = null;

  const script = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new E.AppError('The barcode reader could not be loaded. Check the connection, or type the code.')); }; document.head.append(s); });
  /** Resolves a function that takes a canvas and returns the code on it, or ''. */
  async function reader() {
    if (engine) return engine;
    if ('BarcodeDetector' in window) {
      try { const have = await BarcodeDetector.getSupportedFormats(), use = FORMATS.filter(f => have.includes(f)); if (use.includes('ean_13') && use.includes('code_128')) { const d = new BarcodeDetector({ formats: use }); engine = async c => { const r = await d.detect(c); return r.length ? r[0].rawValue : ''; }; return engine; } } catch { /* not usable here: read with the library */ }
    }
    if (!window.ZXing) await script('js/vendor/zxing.min.js');
    const Z = window.ZXing, hints = new Map([[Z.DecodeHintType.TRY_HARDER, true], [Z.DecodeHintType.POSSIBLE_FORMATS, FORMATS.map(f => Z.BarcodeFormat[f.toUpperCase()]).filter(f => f !== undefined)]]), r = new Z.MultiFormatReader(); r.setHints(hints);
    engine = async c => { try { return r.decodeWithState(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c)))).getText(); } catch { return ''; } finally { r.reset(); } };
    return engine;
  }
  const why = e => ({ NotAllowedError: 'The browser was not allowed to use the camera. Allow it in the address bar or in the phone settings, then try again.', NotFoundError: 'No camera was found on this device.', NotReadableError: 'The camera is being used by another app. Close that app and try again.', OverconstrainedError: 'This camera cannot be used. Try the other one.' }[e && e.name] || (e instanceof E.AppError ? e.message : 'The camera could not be started.'));

  /**
   * Opens the camera. onCode(code) is called for every code that is read or typed.
   * once: closes after the first code and resolves with it. Otherwise it stays open so that many items can be scanned one after the
   * other, and whatever the caller writes into [data-scan-result] is shown below the picture.
   */
  E.views.scanDialog = ({ title = 'Scan barcode', once = false, onCode } = {}) => {
    const body = ui.node(`<div class="cam"><div class="cam-view"><video playsinline muted></video><div class="cam-aim" aria-hidden="true"></div><p class="cam-msg" role="status">Starting the camera…</p></div>
      <div class="cam-row"><input type="text" data-code autocomplete="off" spellcheck="false" aria-label="Type the code" placeholder="Or type the code and press Enter"><button type="button" class="btn" data-use>Use code</button><button type="button" class="btn" data-light hidden aria-pressed="false">Light</button><button type="button" class="btn" data-flip hidden>Other camera</button></div><div data-scan-result aria-live="assertive"></div></div>`);
    const video = $('video', body), msg = $('.cam-msg', body), typed = $('[data-code]', body), canvas = document.createElement('canvas');
    let stream = null, stopped = false, cams = [], which = 0, close = null, box = null, lastCode = '', lastSeen = 0, token = 0;
    const halt = () => { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; video.srcObject = null; };
    const got = code => { code = String(code).trim(); if (!code || stopped) return; if (once) { if (onCode) onCode(code); close(code); } else onCode(code); };
    async function start(id) {
      const mine = ++token; halt(); msg.hidden = false; msg.textContent = 'Starting the camera…';
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new E.AppError(window.isSecureContext ? 'This browser cannot use a camera.' : 'Browsers allow the camera only on a secure address (https). Open the app at its https address, or type the code.');
        const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: Object.assign(size, id ? { deviceId: { exact: id } } : { facingMode: { ideal: 'environment' } }) });
        if (stopped || mine !== token) { s.getTracks().forEach(t => t.stop()); return; }
        stream = s; video.srcObject = s; await video.play(); const read = await reader(); if (stopped || mine !== token) return; msg.hidden = true;
        const track = s.getVideoTracks()[0], caps = track.getCapabilities ? track.getCapabilities() : {}, now = track.getSettings ? track.getSettings().deviceId : '';
        if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
        const light = $('[data-light]', body); light.hidden = !caps.torch; light.setAttribute('aria-pressed', 'false'); light.onclick = () => { const on = light.getAttribute('aria-pressed') !== 'true'; track.applyConstraints({ advanced: [{ torch: on }] }).then(() => { light.setAttribute('aria-pressed', on); light.classList.toggle('on', on); }).catch(() => ui.toast('The light could not be switched.', 'bad')); };
        cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput'); which = Math.max(0, cams.findIndex(c => c.deviceId === now)); $('[data-flip]', body).hidden = cams.length < 2;
        loop(read, mine);
      } catch (e) { if (stopped || mine !== token) return; if (!(e instanceof E.AppError) && !why[e.name]) console.warn(e); halt(); msg.hidden = false; msg.textContent = why(e); if (!matchMedia('(pointer:coarse)').matches) typed.focus(); }
    }
    /** Reads the middle of the picture a few times a second. It waits while another dialog is open on top, such as the size of a glass piece. */
    async function loop(read, mine) {
      while (!stopped && mine === token && box.isConnected) {
        const w = video.videoWidth, h = video.videoHeight;
        if (w && ui.topDialog() === box && !document.hidden) {
          const cw = Math.round(w * 0.86), ch = Math.round(h * 0.6), k = Math.min(1, 1100 / cw); canvas.width = Math.round(cw * k); canvas.height = Math.round(ch * k);
          canvas.getContext('2d', { willReadFrequently: true }).drawImage(video, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
          let code = ''; try { code = (await read(canvas)).trim(); } catch { /* an unreadable frame: try the next */ }
          const now = performance.now();
          if (code && !stopped) { const again = code === lastCode && now - lastSeen < GAP; lastCode = code; lastSeen = now; if (!again) { if (navigator.vibrate) navigator.vibrate(60); got(code); } }
        }
        await new Promise(r => setTimeout(r, 130));
      }
    }
    $('[data-flip]', body).onclick = () => { if (cams.length) { which = (which + 1) % cams.length; start(cams[which].deviceId); } };
    const use = () => { const v = typed.value.trim(); typed.value = ''; if (v) got(v); else typed.focus(); };
    $('[data-use]', body).onclick = use; typed.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); use(); } };
    return ui.dialog({ title, width: 620, body, ready: (el, done) => { box = el; close = done; $('[data-x]', el).textContent = once ? 'Cancel' : 'Done'; start(); setTimeout(() => { if (matchMedia('(pointer:coarse)').matches) $('[data-x]', el).focus(); }); } }).finally(() => { stopped = true; halt(); });
  };
  /** A camera button for a form field: puts the code that was read into the field. */
  E.views.scanButton = put => ({ icon: 'camera', label: 'Scan with the camera', onClick: async () => { const c = await E.views.scanDialog({ once: true }); if (c) put(c); } });
  void esc;
})(window.ERP);
