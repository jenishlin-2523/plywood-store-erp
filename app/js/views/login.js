/* Sign in, first-run setup and changing your own password. */
'use strict';
(function (E) {
  const ui = E.ui, $ = ui.$;
  const head = '<div class="login-top"><span class="logo" data-company-logo></span><div><h1 data-company-name dir="auto"></h1><p class="muted" data-sub></p></div></div>';

  E.views.login = () => {
    const root = $('#login'); $('#app').hidden = true; $('#splash').hidden = true; root.hidden = false;
    if (E.server ? E.server.needsSetup : !E.data.count('users')) { setup(root); return; }
    root.innerHTML = `<form class="login-box" autocomplete="off">${head}<i data-slot="form"></i><button class="btn primary">Sign in</button>${E.data.name() === E.DEMO_DB ? '<p class="muted">Sample data. Sign in as owner / owner123 or staff / staff123.</p>' : '<p class="muted">Forgot your password? An administrator can set a new one in Settings.</p>'}</form>`;
    const form = ui.form([{ name: 'username', label: 'Username' }, { name: 'pass', label: 'Password', type: 'password' }], { cols: 1 });
    ui.fill(root, { form }); $('[data-sub]', root).textContent = 'Sign in to continue'; E.router.brand(); form.input('pass').autocomplete = 'off'; form.focus('username');
    $('form', root).onsubmit = e => {
      e.preventDefault(); const d = form.read();
      ui.run(async () => {
        if (!d.username.trim() || !d.pass) throw new E.AppError('Enter your username and password.', { [d.username.trim() ? 'pass' : 'username']: 'Required' });
        await E.auth.login(d.username, d.pass); if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
        root.innerHTML = ''; E.router.render(); E.lowStock.summary();
      }, { form, button: $('button.primary', root) });
    };
  };

  function setup(root) {
    root.innerHTML = `<form class="login-box wide" autocomplete="off">${head}<i data-slot="form"></i><button class="btn primary">Create account and continue</button><p class="muted">${E.server ? 'Records are kept on the shared server, so every device you sign in on works with the same ones.' : 'Records are kept in this browser on this device.'} You can add the company details, logo and more users later in Settings.</p></form>`;
    const form = ui.form([
      E.server && { name: 'code', label: 'Setup code', span: 2, required: true, hint: 'Shown where the server was started. It stops a stranger from claiming a new server.' },
      { name: 'company', label: 'Company name', span: 2, hint: 'Leave blank if it is not decided yet.' },
      { name: 'name', label: 'Your name' }, { name: 'username', label: 'Username', required: true },
      { name: 'pass', label: 'Password', type: 'password', required: true, hint: `At least ${E.auth.minPass()} characters.` }, { name: 'again', label: 'Password again', type: 'password', required: true },
    ].filter(Boolean));
    ui.fill(root, { form }); $('[data-sub]', root).textContent = E.server ? 'Set up this server. You will be the Super Admin.' : 'Set up this device. You will be the Super Admin.'; E.router.brand(); form.focus(E.server ? 'code' : 'company');
    $('form', root).onsubmit = e => {
      e.preventDefault(); const d = form.read();
      ui.run(async () => {
        if (d.pass !== d.again) throw new E.AppError('Check the highlighted fields.', { again: 'The two passwords are different.' });
        await E.auth.setup(d); if (d.company.trim()) await E.settings.saveCompany(Object.assign(E.settings.company(), { name: d.company }));
        root.innerHTML = ''; E.router.render();
      }, { form, button: $('button.primary', root) });
    };
  }

  E.views.password = async () => {
    const form = ui.form([{ name: 'current', label: 'Current password', type: 'password' }, { name: 'next', label: 'New password', type: 'password', hint: `At least ${E.auth.minPass()} characters.` }, { name: 'again', label: 'New password again', type: 'password' }], { cols: 1 });
    const ok = await ui.dialog({ title: 'Change your password', width: 400, body: form, form, onSave: async () => {
      const d = form.read(); if (d.next !== d.again) throw new E.AppError('Check the highlighted fields.', { again: 'The two passwords are different.' });
      await E.auth.changeOwnPassword(d.current, d.next);
    } });
    if (ok) ui.toast('Password changed', 'ok');
  };
})(window.ERP);
