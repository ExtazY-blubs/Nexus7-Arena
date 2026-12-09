/* About, contact, location & directions, opening hours, policies. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, svg, picture, pick, fmtMinute, actIcon } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = NX7.skeleton(2);
  const r = await NX7.shell();
  if (!r.info) return;
  const s = r.info.settings;
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('section-location', { sizes: '100vw', fallback: 'swimming' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_contact'))}</span></nav>
    <p class="eyebrow">${h(t('about_us'))}</p><h1>${h(s.business_name)}</h1><p class="lead">${h(pick(s, 'tagline'))} — ${h(t('about_lead'))}</p>
      <div class="row contact-actions">${NX7.mapButtons()}${s.business_phone ? `<a class="btn btn-glass" href="tel:${h(s.business_phone)}">${svg('phone')} <span>${h(t('call'))}</span></a>` : ''}${s.whatsapp_number ? `<a class="btn btn-glass" href="${h(NX7.waLink(s.whatsapp_number))}" target="_blank" rel="noopener">${svg('wa')} <span>WhatsApp</span></a>` : ''}</div></div></header>
    <section class="band"><div class="wrap split"><div class="stack">
      <div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('find_us'))}</h2>${NX7.mapEmbed()}
        <p style="margin:12px 0 0">${NX7.venueAddress(s)}</p>
        <div class="row" style="margin-top:12px">${NX7.mapButtons()}</div></div>
      <div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('opening_hours'))}</h2><ul class="list">${r.info.activities.map((a) => `<li><span class="ico-circle">${actIcon(a.code)}</span><b style="flex:1">${h(pick(a, 'name'))}</b><span class="num">${a.active ? `${h(fmtMinute(a.open_minute))} – ${h(fmtMinute(a.close_minute))}` : h(NX7.facState(a)[1])}</span></li>`).join('')}</ul><p class="small muted">${h(t('business_day_note'))}</p></div>
      <div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('policies'))}</h2><h3>${h(t('cancellation_refunds'))}</h3><p>${h(pick(s, 'cancellation_policy'))}</p><h3>${h(t('payments'))}</h3><p>${h(t('payment_policy'))}</p><p class="small muted">${h(pick(s, 'taxes_note'))}</p></div>
    </div><div class="stack side-col"><div class="card" id="contact" tabindex="-1"><h2 style="font-size:var(--fs-h3)">${h(t('contact'))}</h2><ul class="list">
      <li><span class="ico-circle">${svg('pin')}</span><span>${NX7.venueAddress(s)}</span></li>
      <li><span class="ico-circle">${svg('phone')}</span>${s.business_phone ? `<a href="tel:${h(s.business_phone)}">${h(s.business_phone)}</a>` : `<span class="muted">${h(t('phone_not_set'))}</span>`}</li>
      ${s.business_email ? `<li><span class="ico-circle">${svg('mail')}</span><a href="mailto:${h(s.business_email)}">${h(s.business_email)}</a></li>` : ''}
      ${s.whatsapp_number ? `<li><span class="ico-circle">${svg('wa')}</span><a href="${h(NX7.waLink(s.whatsapp_number))}" target="_blank" rel="noopener">WhatsApp ${h(s.whatsapp_number)}</a></li>` : ''}</ul></div>
      <div class="card"><h3>${h(t('quick_links'))}</h3><div class="stack-sm"><a class="btn btn-primary btn-block" href="/book.html">${h(t('book_now'))}</a><a class="btn btn-glass btn-block" href="/availability.html">${h(t('see_availability'))}</a><a class="btn btn-glass btn-block" href="/track.html">${h(t('nav_track'))}</a></div></div></div></div></section>`;
  NX7.reveal();
  if (location.hash === '#contact') { const c = $('#contact'); if (c) { c.scrollIntoView(); c.focus({ preventScroll: true }); } } // rendered after load, so jump by hand
})();
