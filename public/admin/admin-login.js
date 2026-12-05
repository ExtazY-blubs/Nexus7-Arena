/* Staff login (separate from customer login): password, optional authenticator code (2FA), forgot password,
   reset via link (#reset=), accept an invitation (#invite=). */
(async function () {
  'use strict';
  try { document.documentElement.dataset.theme = localStorage.getItem('nx7_admin_theme') || 'light'; } catch { document.documentElement.dataset.theme = 'light'; }
  const { h, $, api, svg, picture, toast } = NX7;
  // Opened from the public footer link (/staff-login/): looks the same, but nobody can sign in here (v8.14).
  const DECOY = window.NX7_ADMIN === '/staff-login/';
  const AUTH = DECOY ? '/api/staff-login' : '/api/admin/auth';
  const main = $('#main');
  await NX7.info().catch(() => {}); // photo slots + brand before the first picture()
  main.innerHTML = `<section class="auth auth-staff"><div class="auth-card">
    <aside class="auth-art" aria-hidden="true">${picture('auth-bg', { fallback: 'football', sizes: '(max-width: 900px) 100vw, 46vw' })}
      <div class="auth-art-body"><p class="auth-eyebrow">Nexus 7 Arena · Staff console</p><h2 class="auth-headline">Run the arena.</h2><p class="auth-lead">Bookings, payments, the counter and the books — one console, every action recorded.</p>
        <div class="auth-chips"><span>${svg('shield')} Staff only</span><span>${svg('lock')} 2-step login ready</span><span>${svg('list')} Audit log</span></div></div>
      <div class="auth-float"><span class="af-ico">${svg('lock')}</span><div><b>Protected entrance</b><small>Password first — the button knows.</small></div></div></aside>
    <div class="auth-panel"><div class="auth-top"><a class="brand" href="/" data-logo></a><a class="auth-back" href="/">${svg('back')} Back to website</a></div><div id="pane"></div></div></div></section>`;
  NX7.paintLogos();
  const pane = $('#pane');
  function login(twofa = false, creds = null) {
    pane.innerHTML = `<form id="f" class="stack auth-form" novalidate><div><span class="auth-badge">${svg('shield')} Staff</span><h1 class="auth-h1">${twofa ? 'One more step' : 'Staff sign in'}</h1><p class="muted auth-sub">For Nexus7 staff only. Customers sign in <a href="/login.html">here</a>.</p></div>
      ${twofa ? `<p class="note">${svg('shield')} Enter the 6-digit code from your authenticator app.</p><div class="field"><label for="code">Authenticator code</label><div class="ico-input">${svg('key')}<input id="code" name="code" class="input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></div></div>`
        : `<div class="field"><label for="u">Username or email</label><div class="ico-input">${svg('user')}<input id="u" name="username" class="input" autocomplete="username" required></div></div><div class="field"><div class="row between"><label for="p">Password</label><button class="linkbtn small" type="button" id="forgot">Forgot password?</button></div><div class="ico-input">${svg('lock')}<input id="p" name="password" type="password" class="input" autocomplete="current-password" required></div></div>`}
      <button class="btn btn-primary btn-lg btn-block" type="submit">${svg('login')} ${twofa ? 'Verify' : 'Sign in'}</button><p class="form-err" hidden></p></form>`;
    if (!twofa) NX7.pwToggle($('#p'));
    NX7.dodge($('#f [type="submit"]'), { fields: twofa ? [$('#code')] : [$('#u'), $('#p')], hint: twofa ? 'Code first — then I will hold still.' : 'Nice try! Password first, then I will stand still.' });
    NX7.bindForm($('#f'), async (d) => {
      try { await api.post(AUTH + '/login', twofa ? { ...creds, code: d.code } : d); location.href = window.NX7_ADMIN + (location.hash.startsWith('#/') ? location.hash : ''); }
      catch (e) { if (e.data && e.data.two_factor && !twofa) return login(true, d); throw e; }
    });
    $('#forgot')?.addEventListener('click', forgot);
  }
  function forgot() {
    pane.innerHTML = `<form id="f" class="stack" novalidate><h1 style="font-size:var(--fs-h2);margin:0">Forgot password</h1><div class="field"><label for="u">Username or email</label><input id="u" name="identifier" class="input" required></div>
      <button class="btn btn-primary btn-block" type="submit">Request reset</button><p class="form-err" hidden></p><button class="linkbtn" type="button" id="back">Back to login</button></form>`;
    $('#back').addEventListener('click', () => login());
    NX7.bindForm($('#f'), async (d) => {
      const out = await api.post(AUTH + '/forgot', d);
      pane.innerHTML = `<div class="stack"><h1 style="font-size:var(--fs-h2);margin:0">Next step</h1>${out.email_configured ? `<p class="note ok">${svg('mail')} If the account has an email address, a reset link was sent to it. It is valid for one hour.</p>`
        : `<p class="note warn">${svg('info')} Email is not connected yet, so no link can be emailed. Ask the Super Admin to open <b>Staff &amp; Roles → Staff</b> and create a reset link for you.</p>`}<button class="btn btn-glass" type="button" id="back">Back to login</button></div>`;
      $('#back').addEventListener('click', () => login());
    });
  }
  function reset(token) {
    pane.innerHTML = `<form id="f" class="stack" novalidate><h1 style="font-size:var(--fs-h2);margin:0">Set a new password</h1><div class="field"><label for="n">New password</label><input id="n" name="new_password" type="password" class="input" autocomplete="new-password" required></div>
      <div class="field"><label for="c">Confirm password</label><input id="c" name="confirm_password" type="password" class="input" autocomplete="new-password" required></div><button class="btn btn-primary btn-block" type="submit">Save password</button><p class="form-err" hidden></p></form>`;
    NX7.bindForm($('#f'), async (d) => { await api.post('/api/admin/auth/reset', { ...d, token }); toast('Password saved. Please log in.'); history.replaceState(null, '', location.pathname); login(); });
  }
  async function invite(token) {
    let inv;
    try { inv = (await api.get('/api/admin/auth/invite/' + encodeURIComponent(token))).invite; } catch (e) { pane.innerHTML = `<div class="state-err">${h(e.message)}</div>`; return; }
    pane.innerHTML = `<form id="f" class="stack" novalidate><h1 style="font-size:var(--fs-h2);margin:0">Join the team</h1><p class="muted">Welcome, ${h(inv.full_name)}. You were invited as <b>${h(inv.role_label)}</b>.</p>
      <div class="field"><label for="u">Choose a username</label><input id="u" name="username" class="input" autocomplete="username" required></div><div class="field"><label for="p">Password</label><input id="p" name="password" type="password" class="input" autocomplete="new-password" required></div>
      <div class="field"><label for="c">Confirm password</label><input id="c" name="confirm_password" type="password" class="input" autocomplete="new-password" required></div><button class="btn btn-primary btn-block" type="submit">Create my staff account</button><p class="form-err" hidden></p></form>`;
    NX7.bindForm($('#f'), async (d) => { await api.post('/api/admin/auth/invite/' + encodeURIComponent(token), d); location.href = window.NX7_ADMIN; });
  }
  const hs = location.hash.slice(1);
  if (DECOY) login();
  else if (hs.startsWith('reset=')) reset(hs.slice(6));
  else if (hs.startsWith('invite=')) invite(hs.slice(7));
  else api.get('/api/admin/auth/me').then((d) => { if (d.staff) location.href = window.NX7_ADMIN; else login(); }).catch(() => login());
})();
