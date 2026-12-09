/* Tournaments list (§16). */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, api, svg, picture, money, pick, badge, actIcon, fmtDay, digits, emptyState, reveal, sampleTag } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('section-tournaments', { sizes: '100vw', fallback: 'football' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_tournaments'))}</span></nav>
    <p class="eyebrow">${h(t('nav_tournaments'))}</p><h1>${h(t('tournaments_title'))}</h1><p class="lead">${h(t('tournaments_lead'))}</p></div></header>
    <section class="band tight"><div class="wrap"><div class="tabs" role="tablist" id="tabs"><button role="tab" data-tab="live" aria-selected="true">${h(t('open_running'))}</button><button role="tab" data-tab="done">${h(t('completed'))}</button></div><h2 class="sr-only">${h(t('nav_tournaments'))}</h2><div class="grid g2" id="list">${NX7.skeleton(4)}</div></div></section>`;
  await NX7.shell();
  let all = [], tab = 'live';
  NX7.tabs($('#tabs'), (k) => { tab = k; paint(); });
  NX7.load($('#list'), async () => { all = (await api.get('/api/public/tournaments')).tournaments; paint(); });
  // v8.2 Register Now CTA (the whole card opens the tournament on its Register tab) or a clear state badge.
  const regCta = (x) => x.registered ? `<span class="tr-reg is-done">${svg('check')} ${h(t('tr_registered'))}</span>`
    : x.reg === 'open' ? `<span class="btn btn-primary tr-cta">${svg('trophy')} ${h(t('tr_register_now'))}</span>`
    : x.reg === 'full' ? `<span class="tr-reg is-full">${svg('users')} ${h(t('tr_full'))}</span>`
    : ['upcoming', 'ongoing'].includes(x.event_state) ? `<span class="tr-reg is-closed">${svg('lock')} ${h(t('registration_closed'))}</span>${x.reg_reason ? `<small class="muted tr-why">${h(NX7.regReason(x))}</small>` : ''}` : '';
  const cardHref = (x) => `/tournament.html?code=${encodeURIComponent(x.code)}${x.reg === 'open' || x.registered ? '&tab=register' : ''}`;
  function paint() {
    // v8.25 tabs follow the event state (dates, Asia/Dhaka), never the stored status
    const list = all.filter((x) => (tab === 'live' ? ['upcoming', 'ongoing'].includes(x.event_state) : ['completed', 'cancelled'].includes(x.event_state)));
    $('#list').innerHTML = list.length ? list.map((x) => `<a class="card fac-card card-hover card-link reveal" href="${h(cardHref(x))}"><div class="media wide">${x.image ? `<img src="${h(x.image)}" alt="" loading="lazy">` : picture('section-tournaments', { fallback: x.sport })}<div class="fac-badges">${badge(x.event_state || x.status)}${sampleTag(x.is_sample)}</div><span class="fac-icon">${actIcon(x.sport)}</span></div>
      <div class="body"><h3>${h(pick(x, 'name'))}</h3><p class="muted small" style="margin:0">${svg('cal')} ${h(fmtDay(x.start_date, { noDow: true }))} – ${h(fmtDay(x.end_date, { noDow: true, year: true }))} · ${h(t('fmt_' + x.format))}</p>
      <div class="row"><span class="chip">${svg('users')} ${h(digits(x.teams))}${x.max_teams == null ? '' : '/' + h(digits(x.max_teams))}</span><span class="chip">${svg('ticket')} ${h(x.registration_fee ? money(x.registration_fee) : t('free'))}</span>${x.prize_money ? `<span class="chip accent">${svg('trophy')} ${h(money(x.prize_money))}</span>` : ''}${x.winner ? `<span class="chip accent">${svg('crown')} ${h(x.winner)}</span>` : ''}</div>${regCta(x)}</div></a>`).join('')
      : emptyState({ icon: 'trophy', title: t('no_tournaments'), text: t('no_tournaments_d') });
    reveal();
  }
})();
