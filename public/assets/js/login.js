/* Customer authentication (§7): login, register (name, mobile, optional email, password, confirm, optional photo),
   forgot password (one-time code), reset (code or staff link), guest mode (§8). Customer and admin logins are separate. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, picture, qs, toast, pick } = NX7;
  const inf = await NX7.info().catch(() => null); // media slots + brand before the first picture()
  // Facts for the photo panel come from the real facilities, so they stay true when sports or hours change.
  const st = (inf && inf.settings) || {};
  const place = [st.business_name || 'Nexus 7 Arena', [pick(st, 'business_area'), pick(st, 'business_city')].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
  const acts = ((inf && inf.activities) || []).filter((a) => a.active);
  const lastClose = acts.length ? Math.max(...acts.map((a) => a.close_minute)) : null;
  const chips = [acts.length ? [svg('bolt'), t('auth_chip1', { n: NX7.digits(acts.length) })] : null,
    lastClose != null ? [svg('clock'), t('auth_chip2', { t: NX7.fmtMinute(lastClose) })] : null,
    [svg('qr'), t('auth_chip3')]].filter(Boolean);
  const main = $('#main');
  main.innerHTML = `<section class="auth"><div class="auth-card">
    <aside class="auth-art" aria-hidden="true">${picture('auth-bg', { fallback: 'football', sizes: '(max-width: 900px) 100vw, 46vw' })}
      <div class="auth-art-body"><p class="auth-eyebrow">${h(place)}</p><h2 class="auth-headline">${h(t('auth_title'))}</h2><p class="auth-lead">${h(t('auth_sub'))}</p>
        <div class="auth-chips">${chips.map(([ic, tx]) => `<span>${ic} ${h(tx)}</span>`).join('')}</div></div>
      <div class="auth-float"><span class="af-ico">${svg('cal')}</span><div><b>${h(t('auth_float_t'))}</b><small>${h(t('auth_float_d'))}</small></div></div></aside>
    <div class="auth-panel"><div class="auth-top"><a class="brand" href="/" data-logo></a><a class="auth-back" href="/">${svg('back')} ${h(t('back_to_site'))}</a></div>
      <div class="tabs auth-tabs" role="tablist" id="tabs">
      <button role="tab" data-tab="login" aria-selected="true">${h(t('login'))}</button><button role="tab" data-tab="register">${h(t('register'))}</button>${NX7.settingsNow().guest_booking_enabled === false ? '' : `<button role="tab" data-tab="guest">${h(t('guest_mode'))}</button>`}</div>
      <div id="pane"></div></div></div></section>`;
  const r = await NX7.shell({ active: '/login.html' });
  const next = NX7.safeNext(qs('next'), '/account/'); // v8.20 shared validation
  if (r.me.customer && !location.hash.startsWith('#reset')) { location.replace(next); return; }
  const tb = NX7.tabs($('#tabs'), (k) => { history.replaceState(null, '', '#' + k); show(k); });

  const views = {
    login() {
      $('#pane').innerHTML = `<form id="f" class="stack auth-form" novalidate><div><h1 class="auth-h1">${h(t('welcome_back'))}</h1><p class="muted auth-sub">${h(t('auth_hello'))}</p></div>
        <div class="field"><label for="id">${h(t('mobile_or_email'))}</label><div class="ico-input">${svg('user')}<input id="id" name="identifier" class="input" autocomplete="username" placeholder="01XXXXXXXXX" required></div></div>
        <div class="field"><div class="row between"><label for="pw">${h(t('password'))}</label><button class="linkbtn small" type="button" data-go="forgot">${h(t('forgot_password'))}</button></div><div class="ico-input">${svg('lock')}<input id="pw" name="password" type="password" class="input" autocomplete="current-password" required></div></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">${svg('login')} ${h(t('login'))}</button><p class="form-err" hidden></p>
        <p class="auth-alt">${h(t('no_account_q') || '')} <button class="linkbtn" type="button" data-go="register">${h(t('create_account'))}</button></p></form>`;
      NX7.pwToggle($('#pw'));
      NX7.dodge($('#f [type="submit"]'), { fields: [$('#id'), $('#pw')], hint: t('dodge_hint') });
      NX7.bindForm($('#f'), async (d) => { await api.post('/api/auth/login', d); toast(t('logged_in')); location.href = next; });
      googleButton($('#f'));
    },
    async register() {
      $('#pane').innerHTML = `<form id="f" class="stack" novalidate><div class="reg-prog" aria-hidden="true"><span class="bar"><i></i></span><small id="regStep"></small></div><h1 style="font-size:var(--fs-h2)">${h(t('create_account'))}</h1>
        <div class="row"><label class="avatar lg" for="photo" style="cursor:pointer" id="ph" title="${h(t('profile_photo_optional'))}">${svg('image')}</label><div><b>${h(t('profile_photo_optional'))}</b><br><input id="photo" type="file" accept="image/*" class="small"></div></div>
        <div class="form-grid"><div class="field full"><label for="fn">${h(t('full_name'))}</label><input id="fn" name="full_name" class="input" autocomplete="name" required></div>
        <div class="field"><label for="mb">${h(t('mobile'))}</label><input id="mb" name="mobile" class="input" inputmode="tel" autocomplete="tel" placeholder="01XXXXXXXXX" required></div>
        <div class="field"><label for="em">${h(t('email_optional'))}</label><input id="em" name="email" type="email" class="input" autocomplete="email"></div>
        <div class="field"><label for="p1">${h(t('password'))}</label><input id="p1" name="password" type="password" class="input" autocomplete="new-password" minlength="8" required><span class="hint">${h(t('password_hint'))}</span></div>
        <div class="field"><label for="p2">${h(t('confirm_password'))}</label><input id="p2" name="confirm_password" type="password" class="input" autocomplete="new-password" required></div></div>
        <label class="check"><input type="checkbox" name="terms"> <span>${h(t('accept_terms'))}</span></label>
        <a class="rules-link" href="/rules.html" data-rules>${svg('list')} ${h(t('rules_title'))}</a>
        <div id="cap"></div>
        <input type="hidden" name="language" value="${NX7.lang}">
        <button class="btn btn-primary btn-lg btn-block" type="submit">${svg('user')} ${h(t('create_account'))}</button><p class="form-err" hidden></p><p class="small muted">${h(t('register_note'))}</p></form>`;
      googleButton($('#f'));
      NX7.pwToggle($('#p1')); NX7.pwToggle($('#p2'));
      // v7.7 progress (onboarding): name, mobile, password, confirm, rules — the bar fills as each one is done
      const steps = () => { const f = $('#f'); if (!f) return; const ok = [f.full_name.value.trim().length > 1, /^01\d{9}$/.test(f.mobile.value.replace(/\D/g, '').replace(/^8801/, '01')), f.password.value.length >= 8, f.confirm_password.value && f.confirm_password.value === f.password.value, f.terms.checked];
        const n = ok.filter(Boolean).length; $('.reg-prog .bar i').style.setProperty('--p', Math.max(.05, n / ok.length)); $('#regStep').textContent = t('reg_step', { n: NX7.digits(n), m: NX7.digits(ok.length) }); }; // v8.20 one form, so count finished fields, not "steps"
      $('#f').addEventListener('input', steps); $('#f').addEventListener('change', steps); steps();
      let file = null;
      $('#photo').addEventListener('change', (e) => { file = e.target.files[0] || null; if (file) $('#ph').innerHTML = `<img src="${URL.createObjectURL(file)}" alt="" style="width:100%;height:100%;object-fit:cover">`; });
      const cap = await NX7.captcha($('#cap'));
      NX7.bindForm($('#f'), async (d) => {
        try { await api.post('/api/auth/register', { ...d, ...cap() }); }
        catch (e) { cap.reload().catch(() => {}); throw e; } // every try uses a fresh picture
        if (file) { try { await api.upload('/api/me/profile/photo', file); } catch (e) { toast(e.message, 'err'); } }
        NX7.notify.achievement(t('account_created'), { title: t('lets_start') });
        // Offer to link guest bookings made with this number.
        try { const l = await api.post('/api/auth/link-guest-bookings'); if (l.linked) toast(t('guest_linked', { n: NX7.digits(l.linked) })); } catch { /* needs verified mobile */ }
        setTimeout(() => { location.href = next; }, 600);
      });
    },
    async guest() {
      if (NX7.settingsNow().guest_booking_enabled === false) return this.login(); // no code can be sent yet: account sign-in instead
      const g = r.me.guest_verified_mobile || r.me.guest_quick_mobile;
      if (g) { $('#pane').innerHTML = `<div class="stack"><div class="note ok">${svg('check')} ${h(t(r.me.guest_verified_mobile ? 'guest_verified_as' : 'guest_as', { m: g }))}</div><a class="btn btn-primary btn-lg" href="${h(NX7.safeNext(qs('next'), '/book.html').startsWith('/book') ? NX7.safeNext(qs('next'), '/book.html') : '/book.html')}">${h(t('book_now'))}</a><a class="btn btn-glass" href="/track.html">${h(t('nav_track'))}</a></div>`; return; }
      // No code can be sent yet (Gmail / SMS not connected): continue with name, mobile and the picture code.
      if (!NX7.settingsNow().guest_needs_code) {
        $('#pane').innerHTML = `<form id="f" class="stack" novalidate><h1 style="font-size:var(--fs-h2)">${h(t('guest_mode'))}</h1><p class="muted">${h(t('guest_quick_intro'))}</p>
          <div class="field"><label for="gn">${h(t('full_name'))}</label><input id="gn" name="name" class="input" autocomplete="name" required></div>
          <div class="field"><label for="gm">${h(t('mobile'))}</label><input id="gm" name="mobile" class="input" inputmode="tel" autocomplete="tel" placeholder="01XXXXXXXXX" required></div><div id="gcap"></div>
          <button class="btn btn-primary btn-lg btn-block" type="submit">${svg('user')} ${h(t('continue_as_guest'))}</button><p class="form-err" hidden></p></form>`;
        const cap = await NX7.captcha($('#gcap'));
        NX7.bindForm($('#f'), async (d) => {
          try { await api.post('/api/auth/guest/quick', { ...d, ...cap() }); } catch (e) { cap.reload().catch(() => {}); throw e; }
          toast(t('guest_ready')); location.href = ((n) => (n.startsWith('/account') ? '/book.html' : n))(NX7.safeNext(qs('next'), '/book.html'));
        });
        return;
      }
      $('#pane').innerHTML = `<form id="f" class="stack" novalidate><h1 style="font-size:var(--fs-h2)">${h(t('guest_mode'))}</h1><p class="muted">${h(t('guest_intro'))}</p>
        <div class="field"><label for="gn">${h(t('full_name'))}</label><input id="gn" name="name" class="input" autocomplete="name" required></div>
        <div class="field"><label for="gm">${h(t('mobile'))}</label><input id="gm" name="mobile" class="input" inputmode="tel" autocomplete="tel" placeholder="01XXXXXXXXX" required></div>
        <div class="field"><label for="ge">${h(t('gmail_for_code'))}</label><input id="ge" name="email" type="email" class="input" inputmode="email" autocomplete="email" placeholder="name@gmail.com" ${NX7.settingsNow().sms_ready ? '' : 'required'}><span class="hint">${h(t('gmail_code_hint'))}</span></div><div id="hc"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">${svg('mail')} ${h(t('send_code'))}</button><p class="form-err" hidden></p></form>`;
      const human = await NX7.humanCheck($('#hc'));
      NX7.bindForm($('#f'), async (d) => {
        const out = (await (async () => { try { return await api.post('/api/auth/guest/start', { ...d, ...human() }); } catch (e) { human.reload().catch(() => {}); e.message = `${e.message} ${t('new_question_shown')}`; throw e; } })());
        codeStep(out.via === 'email' ? t('enter_code_emailed', { e: d.email }) : t('enter_code_sent', { m: d.mobile }), out, async (code) => { await api.post('/api/auth/guest/verify', { mobile: d.mobile, name: d.name, code }); toast(t('mobile_verified')); location.href = qs('next') || '/book.html'; });
      });
    },
    async forgot() {
      // Only offer a code that can really arrive: by SMS once SMS works, by e-mail once e-mail works; otherwise the
      // venue resets it (staff can create a one-time reset link).
      const st = NX7.settingsNow();
      if (!st.sms_ready && !st.email_ready) {
        const tel = String(st.business_phone || '').replace(/[^\d+]/g, '');
        $('#pane').innerHTML = `<div class="stack"><h1 style="font-size:var(--fs-h2)">${h(t('forgot_password'))}</h1><p class="note">${svg('info')} ${h(t('forgot_contact'))}</p>
          <div class="row" style="gap:10px;flex-wrap:wrap">${tel ? `<a class="btn btn-primary" href="tel:${h(tel)}">${svg('phone')} ${h(st.business_phone)}</a>` : ''}${st.whatsapp_number ? `<a class="btn btn-glass" href="${h(NX7.waLink(st.whatsapp_number))}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</div>
          <button class="linkbtn" type="button" data-go="login">${h(t('back_to_login'))}</button></div>`;
        return;
      }
      $('#pane').innerHTML = `<form id="f" class="stack" novalidate><h1 style="font-size:var(--fs-h2)">${h(t('forgot_password'))}</h1><p class="muted">${h(t(NX7.settingsNow().email_ready ? 'forgot_email_first' : 'forgot_intro'))}</p>
        <div class="field"><label for="id">${h(t('mobile_or_email'))}</label><input id="id" name="identifier" class="input" autocomplete="username" required></div><div id="hc"></div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">${h(t('send_code'))}</button><p class="form-err" hidden></p><button class="linkbtn" type="button" data-go="login">${h(t('back_to_login'))}</button></form>`;
      const human = await NX7.humanCheck($('#hc'));
      NX7.bindForm($('#f'), async (d) => {
        const out = (await (async () => { try { return await api.post('/api/auth/forgot', { ...d, ...human() }); } catch (e) { human.reload().catch(() => {}); e.message = `${e.message} ${t('new_question_shown')}`; throw e; } })());
        resetStep({ identifier: d.identifier }, out);
      });
    },
  };
  // "Continue with Google" — shown only when the venue has set a Google Client ID (Admin > General settings).
  async function googleButton(form) {
    const cid = (NX7.settings() || {}).google_client_id;
    if (!cid || !/\.apps\.googleusercontent\.com$/.test(cid)) return;
    // Google only allows sign-in on https:// pages and localhost; on a plain http Wi-Fi address it would fail, so hide it.
    if (!window.isSecureContext) return;
    const box = document.createElement('div'); box.className = 'stack-sm google-box';
    box.innerHTML = `<div id="gBtn" class="g-btn"></div><div class="or-line"><span>${h(t('or'))}</span></div>`;
    form.prepend(box);
    const onCredential = async (resp, mobile) => {
      try {
        const out = await api.post('/api/auth/google', { credential: resp.credential, mobile, language: NX7.lang });
        if (out.need_mobile) {
          const m = await NX7.modal({ title: t('continue_google'), body: `<p class="muted">${h(t('google_need_mobile'))}</p><div class="field"><label for="gMob">${h(t('mobile'))}</label><input id="gMob" class="input" inputmode="tel" placeholder="01XXXXXXXXX" autocomplete="tel"></div>`, actions: [{ label: t('continue_google'), cls: 'btn-primary', handler: (el) => el.querySelector('#gMob').value.trim() || false }], onOpen: (el) => el.querySelector('#gMob').focus() });
          if (m) return onCredential(resp, m);
          return;
        }
        toast(t('logged_in')); location.href = next;
      } catch (e) { toast(e.message, 'err'); }
    };
    const draw = () => {
      window.google.accounts.id.initialize({ client_id: cid, callback: (r) => onCredential(r), ux_mode: 'popup' });
      window.google.accounts.id.renderButton(box.querySelector('#gBtn'), { theme: document.documentElement.dataset.theme === 'light' ? 'outline' : 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: Math.min(360, form.clientWidth || 320) });
    };
    if (window.google && window.google.accounts) return draw();
    const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true; sc.onload = draw;
    sc.onerror = () => box.remove(); // offline or blocked: just hide the option
    document.head.appendChild(sc);
  }
  function codeStep(msg, out, onCode) {
    $('#pane').innerHTML = `<div class="stack"><p>${h(msg)}</p>${out.test_code ? `<div class="testcode">${h(t('test_code_label'))} <b>${h(out.test_code)}</b><br><small>${h(t('test_code_note'))}</small></div>` : out.delivery === 'queued' ? '' : `<p class="note warn">${svg('info')} ${h(t(out.via === 'email' ? 'email_not_sent' : 'sms_not_connected'))}</p>`}<div id="otp"></div><p class="form-err" hidden></p><button class="btn btn-primary btn-block" type="button" id="vb">${h(t('verify'))}</button></div>`;
    const otp = NX7.otpInputs($('#otp'), () => go());
    async function go() { try { await onCode(otp.value()); } catch (e) { NX7.showErr($('#pane'), e); otp.clear(); } }
    $('#vb').addEventListener('click', go); otp.focus();
  }
  function resetStep(ctx, out) {
    $('#pane').innerHTML = `<form id="f" class="stack" novalidate><h1 style="font-size:var(--fs-h2)">${h(t('set_new_password'))}</h1>
      ${ctx.token ? `<p class="muted">${h(t('reset_link_ok'))}</p>` : `<p class="muted">${h(t(out && out.via === 'email' ? 'reset_code_emailed' : 'reset_code_sent'))}</p>${out && out.test_code ? `<div class="testcode">${h(t('test_code_label'))} <b>${h(out.test_code)}</b><br><small>${h(t('test_code_note'))}</small></div>` : out && out.via === 'none' && !out.test_code ? `<p class="note warn">${svg('info')} ${h(t('reset_no_sms'))}</p>` : ''}<div class="field"><label>${h(t('otp_code'))}</label><div id="otp"></div></div>`}
      <div class="field"><label for="np">${h(t('new_password'))}</label><input id="np" name="new_password" type="password" class="input" autocomplete="new-password" required></div>
      <div class="field"><label for="cp">${h(t('confirm_password'))}</label><input id="cp" name="confirm_password" type="password" class="input" autocomplete="new-password" required></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">${h(t('save_password'))}</button><p class="form-err" hidden></p></form>`;
    const otp = ctx.token ? null : NX7.otpInputs($('#otp'));
    NX7.bindForm($('#f'), async (d) => { await api.post('/api/auth/reset', { ...d, ...ctx, code: otp ? otp.value() : undefined }); toast(t('password_saved')); location.href = '/account/'; });
  }
  function show(k) { (views[k] || views.login)(); NX7.applyI18n($('#pane')); }
  $('#pane').addEventListener('click', (e) => { const rl = e.target.closest('[data-rules]'); if (rl) { e.preventDefault(); NX7.showRules(); return; } const b = e.target.closest('[data-go]'); if (b) { const k = b.dataset.go; if (['login', 'register', 'guest'].includes(k)) tb.set(k); else { history.replaceState(null, '', '#' + k); show(k); } } });
  const h0 = location.hash.slice(1);
  if (h0.startsWith('reset=')) resetStep({ token: h0.slice(6) });
  else if (h0 === 'register' || (h0 === 'guest' && NX7.settingsNow().guest_booking_enabled !== false)) tb.set(h0);
  else if (h0 === 'forgot') show('forgot');
  else show('login');
  // v8.20 a link to #register / #guest / #forgot while already on this page switches the tab too
  NX7.page.on(window, 'hashchange', () => { const k = location.hash.slice(1); if (k === 'register' || k === 'login' || (k === 'guest' && NX7.settingsNow().guest_booking_enabled !== false)) tb.set(k); else if (k === 'forgot') show('forgot'); });
})();
