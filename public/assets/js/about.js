/* About, contact, location & directions, opening hours, policies. */
(async function () {
  'use strict';
  const { t, h, $, svg, picture, pick, fmtMinute, actIcon } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = NX7.skeleton(2);
  const r = await NX7.shell();
  if (!r.info) return;
  const s = r.info.settings, lat = s.venue_lat, lng = s.venue_lng;
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('section-location', { sizes: '100vw', fallback: 'swimming' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_contact'))}</span></nav>
    <p class="eyebrow">${h(t('about_us'))}</p><h1>${h(s.business_name)}</h1><p class="lead">${h(pick(s, 'tagline'))} — ${h(t('about_lead'))}</p></div></header>
    <section class="band"><div class="wrap split"><div class="stack">
      <div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('find_us'))}</h2>${lat && lng ? `<iframe class="map-frame" title="${h(t('map'))}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=${encodeURIComponent(lat + ',' + lng)}&z=16&output=embed"></iframe>` : `<div class="media wide">${NX7.art('football')}</div><p class="note warn" style="margin-top:12px">${svg('info')} ${h(t('location_not_set'))}</p>`}
        <div class="row" style="margin-top:12px">${lat && lng ? `<a class="btn btn-primary" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${h(lat)},${h(lng)}">${svg('map')} ${h(t('directions'))}</a>` : ''}${s.map_url ? `<a class="btn btn-glass" target="_blank" rel="noopener" href="${h(s.map_url)}">${svg('pin')} ${h(t('open_map'))}</a>` : ''}</div></div>
      <div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('opening_hours'))}</h2><ul class="list">${r.info.activities.map((a) => `<li><span class="ico-circle">${actIcon(a.code)}</span><b style="flex:1">${h(pick(a, 'name'))}</b><span class="num">${a.active ? `${h(fmtMinute(a.open_minute))} – ${h(fmtMinute(a.close_minute))}` : h(t('temporarily_closed'))}</span></li>`).join('')}</ul><p class="small muted">${h(t('business_day_note'))}</p></div>
      <div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('policies'))}</h2><h3>${h(t('cancellation_refunds'))}</h3><p>${h(pick(s, 'cancellation_policy'))}</p><h3>${h(t('payments'))}</h3><p>${h(t('payment_policy'))}</p><p class="small muted">${h(pick(s, 'taxes_note'))}</p></div>
    </div><div class="stack side-col"><div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('contact'))}</h2><ul class="list">
      <li><span class="ico-circle">${svg('pin')}</span><span>${h(pick(s, 'business_address') || t('address_not_set'))}</span></li>
      <li><span class="ico-circle">${svg('phone')}</span>${s.business_phone ? `<a href="tel:${h(s.business_phone)}">${h(s.business_phone)}</a>` : `<span class="muted">${h(t('phone_not_set'))}</span>`}</li>
      <li><span class="ico-circle">${svg('mail')}</span>${s.business_email ? `<a href="mailto:${h(s.business_email)}">${h(s.business_email)}</a>` : `<span class="muted">${h(t('email_not_set'))}</span>`}</li>
      ${s.whatsapp_number ? `<li><span class="ico-circle">${svg('wa')}</span><a href="https://wa.me/88${h(s.whatsapp_number)}" target="_blank" rel="noopener">WhatsApp ${h(s.whatsapp_number)}</a></li>` : ''}</ul></div>
      <div class="card"><h3>${h(t('quick_links'))}</h3><div class="stack-sm"><a class="btn btn-primary btn-block" href="/book.html">${h(t('book_now'))}</a><a class="btn btn-glass btn-block" href="/availability.html">${h(t('see_availability'))}</a><a class="btn btn-glass btn-block" href="/track.html">${h(t('nav_track'))}</a></div></div></div></div></section>`;
  NX7.reveal();
})();
