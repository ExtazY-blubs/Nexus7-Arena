/* Guest tracking (§8): verify the mobile number used for the booking with a one-time code, then see every
   guest booking for that number. A booking ID alone or a mobile number alone shows nothing. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, api, svg, money, pick, actIcon, digits, qs, badge, toast } = NX7;
  const main = $('#main');
  main.innerHTML = `<header class="page-hero"><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_track'))}</span></nav><p class="eyebrow">${h(t('guest_mode'))}</p><h1>${h(t('track_title'))}</h1><p class="lead">${h(t('track_lead'))}</p></div></header>
    <section class="band tight"><div class="wrap mid" id="box">${NX7.skeleton(1)}</div></section>`;
  const r = await NX7.shell();
  async function render() {
    const g = await api.get('/api/guest/bookings');
    if (!g.verified) return verifyForm();
    $('#box').innerHTML = `<div class="card stack"><div class="row between"><div class="note ok">${svg('check')} ${h(t('guest_verified_as', { m: g.mobile }))}</div><button class="btn btn-sm btn-glass" type="button" id="endG">${svg('logout')} ${h(t('end_guest'))}</button></div>
      <form class="row nowrap" id="refForm"><input class="input" name="reference" placeholder="N7-BKG-…" aria-label="${h(t('booking_id'))}" value="${h(qs('ref') || '')}" style="text-transform:uppercase"><button class="btn btn-primary" type="submit">${svg('search')} ${h(t('find'))}</button></form><p class="form-err" hidden></p></div>
      <div class="stack" style="margin-top:16px" id="list">${g.bookings.length ? g.bookings.map((b) => `<a class="card pad-sm card-hover card-link row between" href="/booking.html?ref=${encodeURIComponent(b.reference)}"><span class="row nowrap"><span class="ico-circle">${actIcon(b.activity)}</span><span><b>${h(pick(b, 'activity_name'))}</b><br><small class="muted num">${h(b.reference)} · ${h(b.date_label)} · ${h(b.time_label)}</small></span></span><span class="row">${badge(b.display_status)}<b class="num">${money(b.total)}</b></span></a>`).join('')
        : NX7.emptyState({ icon: 'ticket', title: t('no_guest_bookings'), text: t('no_guest_bookings_d'), action: `<a class="btn btn-primary" href="/book.html">${h(t('book_now'))}</a>` })}</div>
      ${r.me.customer ? '' : `<div class="card" style="margin-top:16px"><h3>${h(t('claim_title'))}</h3><p class="muted">${h(t('claim_text'))}</p><a class="btn btn-glass" href="/login.html#register">${h(t('register'))}</a></div>`}`;
    $('#endG').addEventListener('click', async () => { await api.post('/api/auth/guest/end'); render(); });
    NX7.bindForm($('#refForm'), async (f) => { const out = await api.post('/api/guest/track', f); location.href = '/booking.html?ref=' + encodeURIComponent(out.booking.reference); });
  }
  async function verifyForm() {
    $('#box').innerHTML = `<form class="card stack" id="vf" novalidate><div class="row"><span class="ico-circle">${svg('lock')}</span><p style="margin:0">${h(t('track_how'))}</p></div>
      <div class="field"><label for="m">${h(t('mobile_used'))}</label><input id="m" name="mobile" class="input" type="tel" inputmode="tel" autocomplete="tel" placeholder="01712 345678" aria-describedby="mHint" required><small class="hint" id="mHint">${h(t('mobile_hint_bd'))}</small></div><div id="hc"></div>
      <button class="btn btn-primary btn-lg" type="submit">${svg('phone')} ${h(t('send_code'))}</button><p class="form-err" hidden></p></form>`;
    const human = await NX7.humanCheck($('#hc'));
    NX7.bindForm($('#vf'), async (f) => {
      const out = (await (async () => { try { return await api.post('/api/auth/guest/start', { mobile: f.mobile, purpose: 'track', ...human() }); } catch (e) { human.reload().catch(() => {}); e.message = `${e.message} ${t('new_question_shown')}`; throw e; } })());
      $('#box').innerHTML = `<div class="card stack"><p>${h(t('enter_code_sent', { m: f.mobile }))}</p>${out.test_code ? `<div class="testcode">${h(t('test_code_label'))} <b>${h(out.test_code)}</b><br><small>${h(t('test_code_note'))}</small></div>` : ''}<div id="otp"></div><p class="form-err" hidden></p><div class="row"><button class="btn btn-primary" type="button" id="vb">${h(t('verify'))}</button><button class="btn btn-ghost" type="button" id="again">${h(t('change_number'))}</button></div></div>`;
      const otp = NX7.otpInputs($('#otp'), () => go());
      async function go() { try { await api.post('/api/auth/guest/verify', { mobile: f.mobile, code: otp.value() }); toast(t('mobile_verified')); render(); } catch (e) { NX7.showErr($('#box'), e); otp.clear(); } }
      $('#vb').addEventListener('click', go); $('#again').addEventListener('click', verifyForm); otp.focus();
    });
  }
  NX7.load($('#box'), render, { skel: NX7.skeleton(1) });
})();
