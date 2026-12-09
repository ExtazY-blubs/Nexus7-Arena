/* Facility details (§5.2): name, images, description, pricing, available time, booking rules, features, Book Now. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, picture, money, pick, actIcon, fmtMinute, fmtTime, badge, reveal, digits, qs } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const code = qs('code') || '';
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo" aria-busy="true"><div class="bg"></div><div class="wrap"><div class="skel" style="height:22px;width:40%"></div><div class="skel" style="height:44px;width:70%;margin-top:16px"></div></div></header>${NX7.skeleton(3)}`;
  const r = await NX7.shell();
  if (!r.info) return;
  const a = r.info.activities.find((x) => x.code === code);
  if (!a) { main.innerHTML = `<div class="wrap band">${NX7.emptyState({ icon: 'search', title: t('not_found'), text: t('facility_not_found'), action: `<a class="btn btn-primary" href="/facilities.html">${h(t('all_facilities'))}</a>` })}</div>`; return; }
  document.title = `${pick(a, 'name')} · ${r.info.settings.business_name}`;
  const s = r.info.settings, rt = a.rates || {};
  const perPerson = a.unit_mode === 'capacity' && s.swimming_mode === 'per_person';
  const feats = (pick(a, 'features') || '').split('·').map((x) => x.trim()).filter(Boolean);
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('activity-' + a.code, { sizes: '100vw', eager: true, fallback: a.code })}</div><div class="wrap">
      <nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <a href="/facilities.html">${h(t('nav_facilities'))}</a> / <span>${h(pick(a, 'name'))}</span></nav>
      <div class="row"><span class="fac-icon" style="position:static;width:56px;height:56px;border-radius:18px;display:grid;place-items:center;background:var(--grad-accent);color:var(--accent-ink)">${actIcon(a.code)}</span>${badge(...NX7.facState(a))}</div>
      <h1 style="margin-top:12px">${h(pick(a, 'name'))}</h1><p class="lead">${h(pick(a, 'description'))}</p>
      <div class="hero-ctas">${a.active ? `<a class="btn btn-primary btn-lg" href="/book.html?activity=${a.code}">${svg('plus')} ${h(t('book_now'))}</a>` : `<span class="note warn">${svg('warn')} ${h(a.status === 'coming_soon' ? t('coming_soon') : a.closed_reason || t('temporarily_closed'))}</span>`}<a class="btn btn-glass btn-lg" href="/availability.html?activity=${a.code}">${svg('cal')} ${h(t('see_availability'))}</a></div></div></header>
    <section class="band"><div class="wrap split"><div class="stack-lg">
      <div class="gallery">${[1, 2].map((i) => `<div class="media wide reveal">${picture(`gallery-${a.code}-${i}`, { fallback: a.code })}</div>`).join('')}</div>
      <div class="card reveal"><h2>${h(t('pricing'))}</h2>${rt.price_set ? `<div class="grid g3" style="margin-top:12px">
          <div class="kpi card solid"><span class="k-icon">${svg('cash')}</span><span class="k-val">${h(NX7.rateText(a, rt.normal ?? rt.from, s))}</span><span class="k-lbl">${h(t('normal_rate'))}</span></div>
          ${rt.peak && rt.peak !== rt.normal ? `<div class="kpi card solid"><span class="k-icon">${svg('bolt')}</span><span class="k-val">${h(NX7.rateText(a, rt.peak, s))}</span><span class="k-lbl">${h(t('peak_rate'))}</span><span class="k-sub">${(rt.peak_windows || []).map((w) => `${h(w.from)}–${h(w.to)}`).join(', ')}</span></div>` : ''}
          <div class="kpi card solid"><span class="k-icon">${svg('wallet')}</span><span class="k-val">${h(NX7.advanceText(a, s))}</span><span class="k-lbl">${h(t('advance_to_confirm'))}</span><a class="k-sub" href="/rules.html#advance">${h(t('how_advance_works'))}</a></div></div>
          <p class="small muted" style="margin-top:10px">${h(NX7.areaKind(a))}${perPerson ? ' · ' + h(t('per_person_note')) : ''}</p>
          ${rt.has_holiday_rules || rt.has_day_rules ? `<p class="note" style="margin-top:12px">${svg('info')} ${h(t('special_day_pricing'))}</p>` : ''}<p class="small muted" style="margin-top:12px">${h(pick(s, 'taxes_note'))}</p>`
        : `<p class="note warn">${svg('info')} ${h(t('price_not_set_long'))}</p>`}</div>
      <div class="card reveal"><h2>${h(t('available_time'))}</h2><p class="muted">${h(t('open_daily'))}: <b>${h(fmtMinute(a.open_minute))} – ${h(fmtMinute(a.close_minute))}</b> · ${h(t('slot_length', { n: digits(a.slot_minutes) }))}</p><div id="today"></div></div>
    </div><div class="stack side-col">
      <div class="card reveal stack-sm"><h3>${h(t('find_us'))}</h3><p class="small" style="margin:0">${NX7.venueAddress(NX7.settingsNow())}</p><div class="row">${NX7.mapButtons()}</div></div>
      <div class="card reveal"><h3>${h(t('areas_resources'))}</h3><ul class="list">${a.units.map((u) => `<li><span class="ico-circle">${actIcon(a.code)}</span><div><b>${h(pick(u, 'name'))}</b>${a.unit_mode === 'capacity' ? `<div class="muted small">${h(t('capacity_n', { n: digits(u.capacity) }))}</div>` : ''}</div></li>`).join('')}</ul></div>
      <div class="card reveal"><h3>${h(t('booking_rules'))}</h3><ul class="list">
        <li><span class="ico-circle">${svg('info')}</span><span>${h(pick(a, 'rules') || '')}</span></li>
        <li><span class="ico-circle">${svg('clock')}</span><span>${h(a.min_minutes === a.max_minutes && a.max_minutes < 60 ? t('fixed_session', { n: digits(a.max_minutes) }) : t('rule_duration', { min: digits(a.min_minutes / 60), max: digits(a.max_minutes / 60) }))}</span></li>
        <li><span class="ico-circle">${svg('lock')}</span><span>${h(t('rule_hold', { n: digits(s.pending_hold_minutes) }))}</span></li>
        <li><span class="ico-circle">${svg('refresh')}</span><span>${h(pick(s, 'cancellation_policy'))}</span></li></ul></div>
      ${feats.length ? `<div class="card reveal"><h3>${h(t('features'))}</h3><div class="row">${feats.map((f) => `<span class="chip">${svg('check')} ${h(f)}</span>`).join('')}</div></div>` : ''}
      ${a.active ? `<a class="btn btn-primary btn-lg btn-block" href="/book.html?activity=${a.code}">${svg('plus')} ${h(t('book_now'))}</a>` : ''}</div></div></section>`;
  reveal();
  if (!a.active) return;
  NX7.load($('#today'), async () => {
    const av = await api.get(`/api/public/availability?activity=${a.code}&date=${r.info.today}`);
    const open = av.slots.filter((x) => x.state === 'open');
    $('#today').innerHTML = `<p class="small"><b>${h(t('today'))}:</b> ${h(t('n_free_slots', { n: digits(open.length) }))}</p><div class="slots">${av.slots.map((x) => ((tag) => `<${tag} class="slot ${x.state === 'open' ? '' : x.state}" ${x.state === 'open' ? `href="/book.html?activity=${a.code}&date=${av.date}&minute=${x.minute}"` : ''} style="text-decoration:none"><b>${h(fmtTime(x.start_at))}</b><small>${h(x.state === 'open' ? (x.price != null ? money(x.price) : t('s_open')) : t('slot_' + x.state))}</small>${x.peak ? '<span class="pk">●</span>' : ''}</${tag}>`)(x.state === 'open' ? 'a' : 'span')).join('')}</div>`;
    $$('#today a.slot[aria-disabled]').forEach((el) => el.addEventListener('click', (e) => e.preventDefault()));
  }, { skel: '<div class="skel" style="height:120px"></div>' });
})();
