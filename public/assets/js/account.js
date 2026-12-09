/* Customer panel (Blueprint §6): Home, Book Now, My Bookings, Recurring Booking, My Payments, My Vouchers,
   My Notifications, Player Profile, Community, My Tournament, Loyalty Points, Settings, Logout.
   Every call goes to /api/me (server-scoped to the logged-in customer). No admin revenue, staff or reports here. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, money, pick, actIcon, fmtDay, fmtDateTime, fmtMinute, digits, badge, toast, emptyState, sampleTag, ago } = NX7;
  const main = $('#main');
  main.innerHTML = `<div class="app nx7-account"><aside class="side" id="side" aria-label="${h(t('nav_account'))}"></aside><div class="app-main"><div id="quick" class="acc-bar"></div><div id="view" class="view"></div></div></div>`;
  const r = await NX7.shell({ active: '/account/' });
  if (!r.me.customer) { location.replace('/login.html?next=' + encodeURIComponent('/account/' + location.hash)); return; }
  const me = r.me.customer, S = r.info ? r.info.settings : {}, acts = r.info ? r.info.activities : [];
  const actName = (c) => pick(acts.find((a) => a.code === c) || { name_en: c }, 'name');
  const NAV = [['', 'home', 'nav_dashboard'], ['book', 'plus', 'book_now'], ['bookings', 'cal', 'nav_my_bookings'], ['recurring', 'repeat', 'nav_recurring'], ['payments', 'wallet', 'nav_payments'], ['vouchers', 'ticket', 'nav_vouchers'],
    ['notifications', 'bell', 'nav_notifications'], ['messages', 'chat', 'nav_messages'], ['player', 'user', 'nav_profile_privacy'], ['profile', 'user', 'my_profile'], ['community', 'users', 'nav_community'], ['tournaments', 'trophy', 'nav_my_tournaments'], ['loyalty', 'gift', 'nav_loyalty'], ['settings', 'settings', 'nav_security_pw'], ['logout', 'logout', 'logout']];
  $('#side').innerHTML = `<div class="row nowrap side-me" style="padding:6px 8px 14px"><span class="avatar">${me.photo ? `<img src="${h(me.photo)}" alt="">` : h(me.full_name[0])}</span><div><b>${h(me.full_name)}</b><div class="small muted num">${h(me.customer_code)}</div></div></div>` +
    [['', 'bookings', 'messages', 'community', 'loyalty', 'player', 'settings'], ['book', 'recurring', 'payments', 'vouchers', 'notifications', 'tournaments'], ['logout']].map((grp, gi) =>
      `<div class="side-grp${gi === 2 ? ' side-out' : ''}">${gi === 1 ? `<p class="side-sec">${h(t('more'))}</p>` : ''}${grp.map((k) => { const [, ic, l] = NAV.find(([x]) => x === k);
        return `<a href="${k === 'book' ? '/book.html' : k === 'messages' ? '/messages.html' : '#/' + k}" data-k="${k}">${svg(ic)}<span>${h(t(l))}</span>${k === 'notifications' ? '<span class="count" id="nCount" hidden></span>' : k === 'messages' ? '<span class="count" id="mCount" hidden></span>' : ''}</a>`; }).join('')}</div>`).join('');
  // Phones & tablets: one round three-dot button (left) opens the account menu as a tile grid that ripples out of the button.
  $('#quick').innerHTML = `<a class="acc-back" href="#/" aria-label="${h(t('back_to_account'))}">${svg('back')}</a>
    <div class="acc-cur"><small>${h(t('nav_account'))}</small><b id="accCur" hidden>${h(t('nav_dashboard'))}</b></div>
    <button class="acc-dots acc-burger" type="button" id="accDots" aria-expanded="false" aria-controls="accMenu" aria-label="${h(t('menu'))}">${svg('menu')}</button>
    <div class="acc-scrim" id="accScrim" hidden></div>
    <aside class="acc-menu" id="accMenu" aria-label="${h(t('nav_account'))}" hidden><div class="acc-menu-top"><a class="acc-brand" href="/" data-logo aria-label="Nexus7 Arena"></a><button class="acc-x" type="button" id="accX" aria-label="${h(t('close'))}">${svg('x')}</button></div>
      <nav class="acc-list">${[['acc_sec_play', ['', 'book', 'bookings', 'recurring']], ['acc_sec_money', ['payments', 'vouchers', 'loyalty']], ['acc_sec_social', ['notifications', 'messages', 'player', 'community', 'tournaments']], ['acc_sec_general', ['settings', 'logout']]]
        .map(([sec, keys], si) => `<p class="acc-sec">${h(t(sec))}</p>${keys.map((k, i) => { const [, ic, l] = NAV.find(([x]) => x === k); return `<a class="acc-row${k === 'logout' ? ' out' : ''}" style="--i:${si * 4 + i}" href="${k === 'book' ? '/book.html' : k === 'messages' ? '/messages.html' : '#/' + k}" data-k="${k}">${svg(ic)}<span>${h(t(l))}</span>${k === 'notifications' ? '<b class="acc-count" id="accN" hidden></b>' : k === 'messages' ? '<b class="acc-count" id="accM" hidden></b>' : ''}</a>`; }).join('')}`).join('')}</nav>
      <a class="acc-me" href="#/profile"><span class="avatar">${me.photo ? `<img src="${h(me.photo)}" alt="">` : h(me.full_name[0])}</span><span><b>${h(me.full_name)}</b><small class="num">${h(me.customer_code)}</small></span>${svg('chev')}</a></aside>`;
  document.body.append($('#accScrim'), $('#accMenu')); // outside the page layout, so it covers the header too
  NX7.page.onLeave(() => { $('#accScrim')?.remove(); $('#accMenu')?.remove(); document.documentElement.classList.remove('acc-lock'); });
  NX7.paintLogos();
  const accMenu = $('#accMenu'), accDots = $('#accDots'), accScrim = $('#accScrim');
  // Side panel: slides in from the left over a dimmed page; the page behind does not scroll while it is open.
  const accToggle = (open = accMenu.hidden) => {
    accDots.setAttribute('aria-expanded', String(open)); $('#quick').classList.toggle('open', open);
    document.documentElement.classList.toggle('acc-lock', open);
    if (open) { accMenu.hidden = false; accScrim.hidden = false; requestAnimationFrame(() => { accMenu.classList.add('in'); accScrim.classList.add('in'); }); accMenu.querySelector('[aria-current="page"]')?.focus({ preventScroll: true }); }
    else { accMenu.classList.remove('in'); accScrim.classList.remove('in'); setTimeout(() => { if (!accMenu.classList.contains('in')) { accMenu.hidden = true; accScrim.hidden = true; } }, 320); }
  };
  accDots.addEventListener('click', () => accToggle());
  $('#accX').addEventListener('click', () => { accToggle(false); accDots.focus(); });
  accScrim.addEventListener('click', () => accToggle(false));
  accMenu.addEventListener('click', (e) => { if (e.target.closest('a')) accToggle(false); });
  let sx = null; // swipe left to close
  accMenu.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  accMenu.addEventListener('touchend', (e) => { if (sx != null && e.changedTouches[0].clientX - sx < -60) accToggle(false); sx = null; }, { passive: true });
  NX7.page.on(document, 'keydown', (e) => { if (e.key === 'Escape' && accMenu.classList.contains('in')) { accToggle(false); accDots.focus(); } });
  const wide = matchMedia('(min-width: 900px)');
  const syncQuick = () => { $('#quick').hidden = wide.matches || location.hash.replace(/^#\/?/, '').split(/[/?]/)[0] === ''; };
  NX7.page.on(wide, 'change', syncQuick);
  const view = $('#view');
  const head = (title, sub = '', actions = '') => `<div class="view-head"><div><p class="eyebrow">${h(t('nav_account'))}</p><h1>${h(title)}</h1>${sub ? `<p class="muted" style="margin:0">${h(sub)}</p>` : ''}</div><div class="row">${actions}</div></div>`;
  const bookingRow = (b) => `<a class="card pad-sm card-hover card-link" href="/booking.html?ref=${encodeURIComponent(b.reference)}"><div class="row between"><span class="row nowrap"><span class="ico-circle">${actIcon(b.activity)}</span><span><b>${h(pick(b, 'activity_name'))}</b> ${sampleTag(b.is_sample)}<br><small class="muted num">${h(b.date_label)} · ${h(b.time_label)}</small></span></span>
    <span class="row">${badge(b.display_status)}${b.due > 0 && b.payment_status !== 'covered_by_series' ? `<span class="chip">${h(t('due'))} ${money(b.due)}</span>` : ''}<span class="bk-go" aria-hidden="true">${svg('chev')}</span></span></div></a>`;

  const V = {};
  // ------------------------------------------------ dashboard (§6.2) — v7.2 profile layout (owner's reference):
  // profile header · stats · quick access · membership card · upcoming · booking summary · recent activity · hub.
  V[''] = async () => {
    const d = await api.get('/api/me/overview');
    const first = me.full_name.split(' ')[0];
    const tierName = d.loyalty.enabled && d.loyalty.tier ? pick(d.loyalty.tier, 'name') : t('member');
    const av = (cls = '') => `<span class="acc-av ${cls}">${me.photo ? `<img src="${h(me.photo)}" alt="">` : `<b>${h(me.full_name[0])}</b>`}${me.mobile_verified ? `<i class="acc-ok" title="${h(t('verified'))}">${svg('check')}</i>` : ''}</span>`;
    const copyBtn = `<button type="button" class="acc-copy" data-copy="${h(me.customer_code)}" aria-label="${h(t('copy'))} ${h(me.customer_code)}">${svg('copy')}</button>`;
    const stat = (ic, val, lbl, href, isMoney) => `<a class="acc-stat" href="${href}"><span class="acc-stat-ic">${svg(ic)}</span><b class="num" data-count="${val}" ${isMoney ? 'data-money="1"' : ''}>0</b><span>${h(lbl)}</span></a>`;
    const tile = (k, ic, lbl, count, attr = '') => `<a class="acc-tile" href="${k === 'messages' ? '/messages.html' : '#/' + k}" ${attr}><span class="acc-tile-ic">${svg(ic)}<b class="acc-count" ${count ? '' : 'hidden'}>${h(digits(count || 0))}</b></span><span>${h(t(lbl))}</span></a>`;
    const secH = (title, href, label = t('view_all')) => `<div class="acc-h"><h2>${h(title)}</h2>${href ? `<a href="${href}">${h(label)} ${svg('arrow')}</a>` : ''}</div>`;
    const upRow = (b) => `<a class="acc-up" href="/booking.html?ref=${encodeURIComponent(b.reference)}"><span class="acc-up-ph">${NX7.picture(`gallery-${b.activity}-1`, { fallback: b.activity, sizes: '96px', alt: '' })}</span>
      <span class="acc-up-tx"><b>${h(actName(b.activity))} ${sampleTag(b.is_sample)}</b><small>${h(fmtDateTime(b.start_at))}</small><span class="row">${badge(b.display_status)}${b.due > 0 && b.payment_status !== 'covered_by_series' ? `<span class="chip">${h(t('due'))} ${money(b.due)}</span>` : ''}</span></span>${svg('chev')}</a>`;
    const since = me.member_since ? NX7.fmtDate(me.member_since) : '';
    const hub = (k, ic, lbl, extra = '') => `<a class="acc-hub-row${k === 'logout' ? ' out' : ''}" href="#/${k}">${svg(ic)}<span>${h(t(lbl))}</span>${extra}${svg('chev')}</a>`;

    view.innerHTML = `<div class="acc-dash">
      <section class="acc-hero" aria-label="${h(t('nav_player'))}">${av()}
        <div class="acc-id"><p class="acc-hi">${h(t('welcome_name', { n: first }))}</p><h1>${h(me.full_name)}</h1>
          <p class="acc-code"><span class="num">${h(me.customer_code)}</span>${copyBtn}</p>
          <a class="acc-tier" href="#/loyalty">${svg('crown')} ${h(tierName)}</a></div>
        <a class="btn btn-primary acc-book" href="/book.html">${svg('plus')} ${h(t('quick_book'))}</a></section>
      ${!me.mobile_verified && S.sms_ready ? `<p class="note warn">${svg('info')} ${h(t('verify_mobile_prompt'))} <a href="#/settings">${h(t('verify_now'))}</a></p>` : ''}
      <div class="acc-stats">${stat('cal', d.stats.total || 0, t('bookings'), '#/bookings')}${stat('wallet', d.stats.spent || 0, t('paid'), '#/payments', true)}${d.loyalty.enabled ? stat('star', d.loyalty.balance, t('points'), '#/loyalty') : stat('clock', d.upcoming.length, t('upcoming'), '#/bookings')}</div>

      ${(d.sessions || []).map((x) => `<a class="acc-live" href="/booking.html?ref=${encodeURIComponent(x.reference)}"><span class="acc-live-dot" aria-hidden="true"></span><div><small>${h(t('session_live'))}</small><b>${h(actName(x.activity))}</b><small>${h(x.area || '')} · ${h(t('ends_at', { t: NX7.fmtTime(x.ends_at) }))}</small></div><b class="num acc-live-t" data-left-until="${x.ends_at}" aria-label="${h(t('time_left'))}"></b></a>`).join('')}
      <div class="acc-cols"><div class="acc-col">
        <section class="acc-quick"><div class="acc-h"><h2>${h(t('quick_access'))}</h2></div>
          <div class="acc-tiles">${tile('bookings', 'cal', 'nav_my_bookings', d.pending.length)}${tile('messages', 'chat', 'nav_messages', d.unread_chat, 'data-unread-tile')}${tile('loyalty', 'star', 'nav_loyalty', 0)}
            <button type="button" class="acc-tile" data-allmenu aria-controls="accMenu"><span class="acc-tile-ic">${svg('menu')}</span><span>${h(t('menu'))}</span></button></div></section>

        ${d.active.length ? `<section>${secH(t('active_now'))}<div class="stack-sm">${d.active.map(upRow).join('')}</div></section>` : ''}
        <section>${secH(t('upcoming_bookings'), '#/bookings')}<div class="stack-sm">${d.upcoming.length ? d.upcoming.slice(0, 4).map(upRow).join('') : `<div class="acc-empty">${svg('cal')}<p>${h(t('no_upcoming'))}</p><a class="btn btn-primary btn-sm" href="/book.html">${svg('plus')} ${h(t('book_now'))}</a></div>`}</div></section>
        ${d.pending_payment.length ? `<section>${secH(t('pending_payment'), '#/payments')}<div class="stack-sm">${d.pending_payment.map(bookingRow).join('')}</div></section>` : ''}

        <section class="acc-card">${secH(t('booking_summary'), '#/bookings?tab=history')}
          <div class="acc-sum"><div><span>${svg('cal')}</span><b class="num">${h(digits(d.stats.total || 0))}</b><small>${h(t('total_bookings'))}</small></div>
            <div><span>${svg('check')}</span><b class="num">${h(digits(d.stats.completed || 0))}</b><small>${h(t('completed'))}</small></div>
            <div><span>${svg('clock')}</span><b class="num">${h(digits(d.upcoming.length))}</b><small>${h(t('upcoming'))}</small></div></div></section>

        ${d.history.length ? `<section>${secH(t('booking_history'), '#/bookings?tab=history')}<div class="stack-sm">${d.history.slice(0, 3).map(bookingRow).join('')}</div></section>` : ''}
      </div><div class="acc-col">
        <section class="acc-member" aria-label="${h(t('membership'))}"><span class="acc-member-mark" aria-hidden="true"></span>
          <p class="acc-member-tier">${svg('crown')} ${h(tierName)}</p><b class="acc-member-name">${h(me.full_name)}</b><span class="num acc-member-code">${h(me.customer_code)}</span>
          <div class="acc-member-foot">${d.loyalty.enabled ? `<a href="#/loyalty"><small>${h(t('membership_points'))}</small><b class="num">${h(digits(d.loyalty.balance))}</b></a>` : ''}${since ? `<div><small>${h(t('member_since'))}</small><b>${h(since)}</b></div>` : ''}</div></section>

        <section>${secH(t('recent_activity'), '#/notifications')}${d.notifications.length ? `<div class="acc-feed">${d.notifications.slice(0, 4).map((n) => `<div class="acc-feed-row"><span class="acc-feed-ic">${svg(/tournament|team/i.test(n.type || n.title_en || '') ? 'trophy' : /pay/i.test(n.type || n.title_en || '') ? 'wallet' : 'bell')}</span><div><b>${h(pick(n, 'title'))}</b><small>${h(pick(n, 'body'))}</small></div>${n.created_at ? `<time class="small muted">${h(ago(n.created_at))}</time>` : ''}</div>`).join('')}</div>` : `<p class="muted small">${h(t('no_notifications'))}</p>`}</section>

        ${d.vouchers.length ? `<section>${secH(t('recent_vouchers'), '#/vouchers')}<div class="acc-feed">${d.vouchers.slice(0, 3).map((v) => `<a class="acc-feed-row" href="/voucher.html?ref=${encodeURIComponent(v.booking.reference)}"><span class="acc-feed-ic">${svg('ticket')}</span><div><b class="num">${h(v.voucher_no)}</b><small>${h(v.booking.start_at ? fmtDateTime(v.booking.start_at) : v.booking.reference)}</small></div>${badge(v.status)}</a>`).join('')}</div></section>` : ''}
        ${d.team_bookings && d.team_bookings.length ? `<section>${secH(t('team_bookings'))}<div class="acc-feed">${d.team_bookings.map((b) => `<a class="acc-feed-row" href="/booking.html?ref=${encodeURIComponent(b.reference)}"><span class="acc-feed-ic">${actIcon(b.activity)}</span><div><b>${h(actName(b.activity))}</b><small>${h(fmtDateTime(b.start_at))}</small></div></a>`).join('')}</div></section>` : ''}
        <div class="card pad-sm" id="pushCard" hidden></div>
        <nav class="acc-hub" aria-label="${h(t('nav_account'))}">${hub('tournaments', 'trophy', 'nav_my_tournaments', d.tournaments.length ? `<b class="acc-count">${h(digits(d.tournaments.length))}</b>` : '')}${hub('notifications', 'bell', 'nav_notifications', d.unread ? `<b class="acc-count">${h(digits(d.unread))}</b>` : '')}${hub('recurring', 'repeat', 'nav_recurring', d.recurring ? `<b class="acc-count">${h(digits(d.recurring))}</b>` : '')}${hub('community', 'users', 'nav_community')}${hub('settings', 'settings', 'nav_settings')}${hub('logout', 'logout', 'logout')}</nav>
      </div></div></div>`;
    NX7.counters(view);
    if ((d.sessions || []).length) NX7.sessionTicker(view, d.server_now, () => route());
    $('[data-allmenu]', view)?.addEventListener('click', () => { if (wide.matches) $('#side a[data-k="bookings"]')?.focus(); else accToggle(true); });
    $$('[data-copy]', view).forEach((b) => b.addEventListener('click', async () => { try { await navigator.clipboard.writeText(b.dataset.copy); NX7.notify.bubble(t('copied')); } catch { toast(b.dataset.copy); } }));
    // Game reminders on this device: offered on the dashboard until they are on.
    NX7.pushNotif.state().then((st) => { const c = $('#pushCard'); if (c && ['off', 'ios_home', 'denied'].includes(st)) { c.hidden = false; NX7.pushNotif.control(c); } }).catch(() => {});
  };

  // ------------------------------------------------ bookings
  V.bookings = async (q) => {
    const tab = q.get('tab') || 'upcoming';
    // The first list is fetched before the page is drawn, so the page arrives complete (no empty list, then a skeleton).
    let first = await api.get(`/api/me/bookings?tab=${tab}&page=1`);
    view.innerHTML = head(t('nav_my_bookings'), '', `<a class="btn btn-primary" href="/book.html">${svg('plus')} ${h(t('book_now'))}</a>`) + `<div class="tabs tabs-even" role="tablist" id="bt">${['upcoming', 'pending', 'history', 'all'].map((k) => `<button role="tab" data-tab="${k}" aria-selected="${k === tab}">${h(t('tab_' + k))}</button>`).join('')}</div><div id="bl"></div>`;
    const loadTab = (k, page = 1) => NX7.swap($('#bl'), async () => {
      const d = first || await api.get(`/api/me/bookings?tab=${k}&page=${page}`);
      first = null;
      $('#bl').innerHTML = d.bookings.length ? `<div class="stack-sm">${d.bookings.map((b) => `${bookingRow(b)}${b.can_review ? `<div class="row end"><button class="btn btn-sm btn-glass" type="button" data-review="${h(b.reference)}">${svg('star')} ${h(t('write_review'))}</button></div>` : b.review ? `<p class="small muted" style="text-align:right">${'★'.repeat(b.review.rating)} ${h(t('reviewed'))}</p>` : ''}`).join('')}</div>
        <div class="row between" style="margin-top:12px">${page > 1 ? `<button class="btn btn-glass btn-sm" type="button" data-pg="${page - 1}">${h(t('previous'))}</button>` : '<span></span>'}${d.has_more ? `<button class="btn btn-glass btn-sm" type="button" data-pg="${page + 1}">${h(t('next'))}</button>` : ''}</div>`
        : emptyState({ icon: 'cal', title: t('no_bookings_' + k), text: t('no_bookings_d'), action: `<a class="btn btn-primary" href="/book.html">${h(t('book_now'))}</a>` });
      $$('[data-pg]', $('#bl')).forEach((b) => b.addEventListener('click', () => loadTab(k, +b.dataset.pg)));
      $$('[data-review]', $('#bl')).forEach((b) => b.addEventListener('click', () => review(b.dataset.review, () => loadTab(k, page))));
    });
    NX7.tabs($('#bt'), (k) => { history.replaceState(null, '', '#/bookings?tab=' + k); loadTab(k); });
    loadTab(tab);
  };
  async function review(ref, done) {
    let rating = 5;
    await NX7.modal({ title: t('write_review'), body: `<div class="row" id="stars" role="radiogroup" aria-label="${h(t('rating'))}">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="chip on" data-s="${n}" aria-label="${n}">★</button>`).join('')}</div><div class="field" style="margin-top:12px"><label for="rc">${h(t('comment_optional'))}</label><textarea id="rc" class="input" maxlength="600"></textarea></div>`,
      onOpen: (m) => $('#stars', m).addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (!b) return; rating = +b.dataset.s; $$('[data-s]', m).forEach((x) => x.classList.toggle('on', +x.dataset.s <= rating)); }),
      actions: [{ label: t('cancel'), value: null }, { label: t('submit'), cls: 'btn-primary', handler: async (m) => { await api.post('/api/me/reviews', { reference: ref, rating, comment: $('#rc', m).value }); toast(t('thanks_review')); done(); } }] });
  }

  // ------------------------------------------------ recurring (§10)
  V.recurring = async (q, rest) => {
    if (rest === 'new') return recurringNew();
    if (rest) return recurringDetail(rest);
    const d = await api.get('/api/me/recurring');
    view.innerHTML = head(t('nav_recurring'), t('recurring_sub', { n: digits(d.min_advance_slots) }), d.enabled ? `<a class="btn btn-primary" href="#/recurring/new">${svg('plus')} ${h(t('new_recurring'))}</a>` : '') +
      (d.series.length ? `<div class="grid g2">${d.series.map((s) => `<a class="card card-hover card-link stack-sm" href="#/recurring/${h(s.code)}"><div class="row between"><span class="row nowrap"><span class="ico-circle">${actIcon(s.activity)}</span><b>${h(actName(s.activity))}</b></span>${badge(s.status)}</div>
        <div class="row"><span class="chip">${svg('repeat')} ${h(t('pat_' + s.pattern))}</span><span class="chip">${svg('clock')} ${h(s.time_label)}</span><span class="chip">${h(digits(s.occurrences))} ${h(t('sessions'))}</span></div>
        <div class="row between small"><span class="muted num">${h(s.code)}</span><span>${h(t('paid'))} <b>${money(s.paid)}</b> / ${money(s.total)}</span></div><div class="meter"><i style="width:${Math.min(100, Math.round((s.paid / Math.max(1, s.total)) * 100))}%"></i></div></a>`).join('')}</div>`
        : emptyState({ icon: 'repeat', title: t('no_recurring'), text: t('no_recurring_d'), action: d.enabled ? `<a class="btn btn-primary" href="#/recurring/new">${h(t('new_recurring'))}</a>` : '' }));
  };
  async function recurringNew() {
    view.innerHTML = head(t('new_recurring'), t('recurring_steps')) + `<form class="card stack" id="rf" novalidate><div class="form-grid">
      <div class="field"><label for="ra">${h(t('facility'))}</label><select id="ra" name="activity" class="input">${acts.filter((a) => a.active).map((a) => `<option value="${a.code}">${h(pick(a, 'name'))}</option>`).join('')}</select></div>
      <div class="field"><label for="rp">${h(t('repeat'))}</label><select id="rp" name="pattern" class="input">${['plan', 'weekly', 'daily', 'every_15_days', 'monthly', 'custom'].map((p) => `<option value="${p}">${h(t('pat_' + p))}</option>`).join('')}</select></div>
      <div class="field" id="moF"><label for="rmo">${h(t('rc_months'))}</label><select id="rmo" name="months" class="input">${Array.from({ length: 12 }, (_, i) => i + 1).map((m) => `<option value="${m}" ${m === 3 ? 'selected' : ''}>${h(t(m === 1 ? 'rc_month_1' : 'rc_month_n', { n: digits(m) }))}</option>`).join('')}</select></div>
      <div class="field"><label for="rs">${h(t('start_date'))}</label><input id="rs" name="start_date" type="date" value="${r.info.today}"></div><div class="field" id="endF"><label for="re">${h(t('end_date'))}</label><input id="re" name="end_date" type="date"></div>
      <div class="field"><label for="rt">${h(t('start_time'))}</label><select id="rt" name="start_minute" class="input"></select></div><div class="field"><label for="rd">${h(t('duration'))}</label><select id="rd" name="duration_minutes" class="input"></select></div>
      <div class="field" id="unitF"><label for="ru">${h(t('resource'))}</label><select id="ru" name="unit_code" class="input"></select></div>
      <div class="field full" id="wdF"><span class="label">${h(t('weekdays'))}</span><span class="hint" id="wdHint" hidden>${h(t('rc_pick_days'))}</span><div class="row" id="wd">${[0, 1, 2, 3, 4, 5, 6].map((d) => `<button type="button" class="chip" data-wd="${d}" aria-pressed="false">${h(t('dow_' + d))}</button>`).join('')}</div></div>
      <div class="field full" id="cdF" hidden><span class="label">${h(t('custom_days_title'))}</span><span class="hint">${h(t('custom_days_hint'))}</span><div class="wk" id="wk"></div></div>
      <div class="field full"><label for="rn">${h(t('note_optional'))}</label><input id="rn" name="note" class="input" maxlength="300"></div></div>
      <div class="row"><button class="btn btn-glass" type="button" id="prev">${svg('eye')} ${h(t('preview_schedule'))}</button></div><div id="pv"></div><p class="form-err" hidden></p></form>`;
    const sel = () => acts.find((a) => a.code === $('#ra').value);
    const fill = () => {
      const a = sel();
      const opts = []; for (let m = a.open_minute; m + a.min_minutes <= a.close_minute; m += a.slot_minutes) opts.push(`<option value="${m}">${h(fmtMinute(m))}</option>`);
      $('#rt').innerHTML = opts.join('');
      $('#rd').innerHTML = Array.from({ length: (a.max_minutes - a.min_minutes) / a.slot_minutes + 1 }, (_, i) => a.min_minutes + i * a.slot_minutes).map((d) => `<option value="${d}">${h(digits(d / 60))} ${h(t(d === 60 ? 'hour' : 'hours'))}</option>`).join('');
      $('#unitF').hidden = a.unit_mode !== 'one_unit' || a.units.length < 2;
      $('#ru').innerHTML = `<option value="">${h(t('any_free'))}</option>` + a.units.map((u) => `<option value="${u.code}">${h(pick(u, 'name'))}</option>`).join('');
      if (!$('#re').value) { const d = new Date(Date.parse(r.info.today) + 27 * 86400000); $('#re').value = d.toISOString().slice(0, 10); }
    };
    // Custom days (v6.3): Saturday → Friday, any number of days, several times on the same day.
    const WEEK = [6, 0, 1, 2, 3, 4, 5];
    const chosen = {}; // dow -> Set(start minutes)
    const paintWeek = () => {
      const a = sel(), dur = +$('#rd').value || a.min_minutes;
      const times = []; for (let m = a.open_minute; m + a.min_minutes <= a.close_minute; m += a.slot_minutes) times.push(m);
      $('#wk').innerHTML = WEEK.map((d) => { const on = !!chosen[d]; return `<div class="wk-day${on ? ' on' : ''}"><button type="button" class="chip wk-dbtn${on ? ' on' : ''}" data-day="${d}" aria-pressed="${on}">${h(t('dow_' + d))}</button>
        ${on ? `<div class="wk-times" role="group" aria-label="${h(t('dow_' + d))}">${times.map((m) => { const sel2 = chosen[d].has(m); const clash = !sel2 && [...chosen[d]].some((x) => Math.abs(x - m) < dur); return `<button type="button" class="chip wk-t${sel2 ? ' on' : ''}" data-day="${d}" data-t="${m}" aria-pressed="${sel2}" ${clash ? 'disabled' : ''}>${h(fmtMinute(m))}</button>`; }).join('')}</div>` : ''}</div>`; }).join('')
        + `<p class="small muted" id="wkSum">${h(t('custom_days_sum', { d: digits(Object.keys(chosen).filter((k) => chosen[k].size).length), n: digits(Object.values(chosen).reduce((x, st) => x + st.size, 0)) }))}</p>`;
    };
    $('#wk').addEventListener('click', (e) => {
      const tb = e.target.closest('[data-t]'), db = e.target.closest('.wk-dbtn');
      if (tb && !tb.disabled) { const d = +tb.dataset.day, m = +tb.dataset.t; if (chosen[d].has(m)) chosen[d].delete(m); else chosen[d].add(m); paintWeek(); return; }
      if (db) { const d = +db.dataset.day; if (chosen[d]) delete chosen[d]; else chosen[d] = new Set(); paintWeek(); }
    });
    $('#rd').addEventListener('change', () => { if (!$('#cdF').hidden) { for (const d of Object.keys(chosen)) chosen[d].clear(); paintWeek(); } });
    const pat = () => { const p = $('#rp').value; $('#wdF').hidden = !['weekly', 'plan'].includes(p); $('#wdHint').hidden = p !== 'plan'; $('#moF').hidden = p !== 'plan'; $('#endF').hidden = p === 'plan'; $('#cdF').hidden = p !== 'custom'; $('#rt').closest('.field').hidden = p === 'custom'; if (p === 'custom') paintWeek();
      if (p === 'plan') { const on = $$('#wd [aria-pressed="true"]'); on.slice(2).forEach((b) => { b.setAttribute('aria-pressed', 'false'); b.classList.remove('on'); }); } };
    $('#ra').addEventListener('change', () => { for (const d of Object.keys(chosen)) delete chosen[d]; if (!$('#cdF').hidden) paintWeek(); });
    $('#ra').addEventListener('change', fill); $('#rp').addEventListener('change', pat); fill(); pat();
    $('#wd').addEventListener('click', (e) => {
      const b = e.target.closest('[data-wd]'); if (!b) return;
      const on = b.getAttribute('aria-pressed') !== 'true';
      if (on && $('#rp').value === 'plan' && $$('#wd [aria-pressed="true"]').length >= 2) { toast(t('rc_max_2'), 'err'); return; } // a month plan is 1 or 2 days a week
      b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on);
    });
    const body = () => {
      const f = NX7.formData($('#rf'));
      f.weekdays_mask = $$('#wd [data-wd]').filter((b) => b.getAttribute('aria-pressed') === 'true').reduce((m, b) => m | (1 << +b.dataset.wd), 0);
      if (f.pattern === 'custom') { f.week_slots = Object.fromEntries(Object.entries(chosen).filter(([, st]) => st.size).map(([d, st]) => [d, [...st].sort((x, y) => x - y)])); f.start_minute = Math.min(...Object.values(f.week_slots).flat(), 1e9); if (f.start_minute === 1e9) f.start_minute = 0; }
      f.start_minute = +f.start_minute; f.duration_minutes = +f.duration_minutes;
      if (f.pattern === 'plan') { f.pattern = 'weekly'; f.months = +f.months; delete f.end_date; } else delete f.months;
      return f;
    };
    $('#prev').addEventListener('click', async () => {
      try {
        const p = await api.post('/api/recurring/preview', body());
        $('#pv').innerHTML = `<div class="card solid stack-sm"><div class="row"><span class="chip accent">${h(digits(p.occurrences))} ${h(t('sessions'))}</span>${p.skipped ? `<span class="chip warn">${h(digits(p.skipped))} ${h(t(p.skipped === 1 ? 'rc_conflicts_1' : 'rc_conflicts'))}</span>` : ''}${p.months ? `<span class="chip">${h(digits(NX7.fmtYmd(p.start_date)))} – ${h(digits(NX7.fmtYmd(p.end_date)))}</span>` : ''}<span class="chip">${h(t('rc_combined'))} <b class="num">${money(p.total)}</b></span><span class="chip">${h(t('min_advance'))} ${money(p.min_advance)}</span></div>
          <div class="table-wrap" style="max-height:320px;overflow:auto"><table class="table rc-pv"><thead><tr><th>${h(t('date'))}</th><th>${h(t('time'))}</th><th class="num">${h(t('price'))}</th><th>${h(t('status'))}</th></tr></thead><tbody>${p.rows.map((x) => `<tr><td>${h(fmtDay(x.date))}</td><td>${x.ok ? `${h(x.time_label)}` : `<span class="muted">${h(x.reason)}</span>`}</td><td class="num">${x.ok ? money(x.price) : ''}</td><td>${x.ok ? badge('available', t('free')) : badge('unavailable', t('rc_conflict'))}</td></tr>`).join('')}</tbody><tfoot><tr><th colspan="2">${h(t('rc_combined'))} · ${h(digits(p.occurrences))} ${h(t('sessions'))}</th><th class="num">${money(p.total)}</th><th></th></tr></tfoot></table></div>
          <p class="note">${svg('info')} ${h(t('recurring_advance_note', { n: digits(p.min_advance_slots) }))}</p><button class="btn btn-primary btn-lg" type="button" id="mk" ${p.occurrences ? '' : 'disabled'}>${svg('check')} ${h(t('request_recurring'))}</button></div>`;
        $('#mk')?.addEventListener('click', async () => { try { const out = await api.post('/api/me/recurring', body()); NX7.notify.confetti(t('recurring_requested')); location.hash = '#/recurring/' + out.series.code; } catch (e) { toast(e.message, 'err'); } });
      } catch (e) { NX7.showErr($('#rf'), e); }
    });
  }
  async function recurringDetail(code) {
    const d = await api.get('/api/me/recurring/' + encodeURIComponent(code));
    const s = d.series;
    const methods = d.payment_methods.filter((m) => m.available && m.code !== 'cash');
    view.innerHTML = head(`${actName(s.activity)} · ${t('pat_' + s.pattern)}`, `${s.code} · ${digits(s.start_label)} – ${digits(s.end_label)}`, `${['pending', 'approved', 'completed'].includes(s.status) ? `<a class="btn btn-primary" href="/series.html?code=${encodeURIComponent(s.code)}">${svg('ticket')} ${h(t('mv_open'))}</a>` : ''}${['pending', 'approved'].includes(s.status) ? `<button class="btn btn-glass" type="button" id="chg">${svg('edit')} ${h(t('request_change'))}</button><button class="btn btn-danger" type="button" id="cnl">${svg('ban')} ${h(t('cancel_series'))}</button>` : ''}`) +
      `<div class="grid g-kpi"><div class="card kpi"><span class="k-lbl">${h(t('status'))}</span>${badge(s.status)}</div><div class="card kpi"><span class="k-lbl">${h(t('total'))}</span><span class="k-val">${money(s.total)}</span></div><div class="card kpi"><span class="k-lbl">${h(t('advance_required'))}</span><span class="k-val">${money(s.advance)}</span></div><div class="card kpi"><span class="k-lbl">${h(t('paid_verified'))}</span><span class="k-val">${money(s.paid)}</span></div><div class="card kpi"><span class="k-lbl">${h(t('payment_status'))}</span>${badge(s.payment_status)}</div></div>
      ${s.change_request ? `<p class="note warn" style="margin-top:12px">${svg('clock')} ${h(t('change_pending'))}: ${h(s.change_request)}</p>` : ''}${s.status_reason ? `<p class="note bad">${h(s.status_reason)}</p>` : ''}
      ${s.status === 'pending' && s.paid < s.advance && methods.length ? `<form class="card stack" id="pf" style="margin-top:16px" novalidate><h2 style="font-size:var(--fs-h3)">${svg('wallet')} ${h(t('pay_advance'))}</h2><div class="form-grid"><div class="field"><label for="pm">${h(t('method'))}</label><select id="pm" name="method" class="input">${methods.map((m) => `<option value="${m.code}">${h(pick(m, 'name'))} — ${h(m.receiving_number)}${m.accept_send_money === false ? ` (${h(t('payment_only'))})` : ''}</option>`).join('')}</select></div>
        <div class="field"><label for="pa">${h(t('amount_sent'))}</label><input id="pa" name="amount" type="number" value="${s.advance - s.paid}"></div><div class="field"><label for="pt">${h(t('trx_id'))}</label>${NX7.trxInput('pt')}</div><div class="field"><label for="ps">${h(t('contact_number'))}</label>${NX7.contactInput('ps')}</div></div>
        <p class="note">${svg('shield')} ${h(t('trx_note'))}</p><button class="btn btn-primary" type="submit">${h(t('submit_payment'))}</button><p class="form-err" hidden></p></form>` : ''}
      <div class="card" style="margin-top:16px"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">${h(t('sessions'))} (${h(digits(s.sessions.length))})</h2>${s.sessions.some((x) => x.date_cancel.can) ? `<button class="btn btn-danger btn-sm" type="button" id="cxSel" disabled>${svg('ban')} ${h(t('rc_cancel_sel'))} <span class="num" id="cxN"></span></button>` : ''}</div>
        ${['pending', 'approved'].includes(s.status) ? `<p class="note" style="margin:12px 0">${svg('info')} ${h(t('rc_cancel_rule', { h: digits(s.cancel_window_hours) }))} ${h(t('cx_policy'))}</p>` : ''}
        <ul class="rc-dates">${s.sessions.map((x) => { const c = x.date_cancel; const why = c.why === 'within_window' ? t('rc_within', { h: digits(s.cancel_window_hours) }) : '';
          const cx = x.cancellation; const tag = cx ? (cx.status === 'requested' ? badge('pending', t('cx_requested')) : cx.status === 'refund_pending' ? badge('cancelled', t('cx_refund_pending')) : cx.status === 'refunded' ? badge('ok', t('cx_refunded')) : badge('cancelled')) : badge(x.display_status || x.booking_status);
          return `<li class="rc-date${c.can ? '' : ' is-locked'}"><label class="rc-pick"><input type="checkbox" value="${h(x.reference)}" ${c.can ? '' : 'disabled'} aria-label="${h(x.date_label)}"><span class="rc-d num"><b>${h(digits(x.date_label))}</b><small>${h(x.time_label)}</small></span></label>
            <span class="rc-mid">${tag}${why ? `<small class="rc-why">${svg('lock')} ${h(why)}</small>` : ''}</span><a class="btn btn-ghost btn-sm" href="/booking.html?ref=${encodeURIComponent(x.reference)}" aria-label="${h(t('view_booking'))} ${h(x.date_label)}">${svg('chev')}</a></li>`; }).join('')}</ul>${s.skipped.length ? `<p class="small muted" style="margin-top:12px">${h(t('skipped_dates'))}: ${s.skipped.map((x) => h(fmtDay(x.date, { noDow: true })) + ' (' + h(x.reason) + ')').join(', ')}</p>` : ''}</div>
      ${d.payments.length ? `<div class="card" style="margin-top:16px"><h3>${h(t('payments'))}</h3>${d.payments.map((p) => `<div class="sum-row"><span>${h(p.method)} · <span class="num">${h(p.trx_id || '')}</span> ${NX7.payStatus(p)}</span><b class="num">${money(p.amount)}</b></div>`).join('')}</div>` : ''}`;
    if ($('#pf')) { const shot = NX7.shotWire($('#pf')); NX7.bindForm($('#pf'), async (f) => { await NX7.paySubmit(`/api/me/recurring/${encodeURIComponent(code)}/payments`, $('#pf'), shot, { amount: +f.amount }); toast(t('payment_submitted')); route(); }); }
    $('#chg')?.addEventListener('click', async () => { const v = await NX7.askReason(t('request_change'), { label: t('what_change'), okLabel: t('send') }); if (v) { await api.post(`/api/me/recurring/${encodeURIComponent(code)}/change`, { request: v }); toast(t('request_sent')); route(); } });
    const picks = () => $$('.rc-dates input:checked').map((i) => i.value);
    $('.rc-dates')?.addEventListener('change', () => { const n = picks().length; const b = $('#cxSel'); if (b) { b.disabled = !n; $('#cxN').textContent = n ? `(${digits(n)})` : ''; } });
    $('#cxSel')?.addEventListener('click', async () => {
      const refs = picks(); if (!refs.length) return;
      const v = await NX7.askReason(t('rc_cancel_sel'), { text: `${t('rc_cancel_confirm', { n: digits(refs.length) })} ${t('cx_policy')}`, okLabel: t('rc_cancel_sel'), cls: 'btn-danger', optional: true });
      if (v == null) return;
      try { const out = await api.post(`/api/me/recurring/${encodeURIComponent(code)}/cancel-dates`, { refs, reason: v }); toast(out.results.some((x) => x.requested) ? t('cx_request_sent') : t('series_cancel_done', { n: digits(out.results.length) })); route(); }
      catch (e) { toast(e.message, 'err'); }
    });
    $('#cnl')?.addEventListener('click', async () => {
      const v = await NX7.askReason(t('cancel_series'), { text: `${t('cancel_series_note', { h: digits(S.refund_window_hours || 72) })} ${t('cx_policy')}`, okLabel: t('cancel_series'), cls: 'btn-danger', optional: true });
      if (v == null) return;
      const out = await api.post(`/api/me/recurring/${encodeURIComponent(code)}/cancel`, { reason: v });
      toast(t('series_cancel_done', { n: digits(out.results.filter((x) => !x.error).length) })); route();
    });
  }

  // ------------------------------------------------ payments
  V.payments = async () => {
    const d = await api.get('/api/me/payments');
    view.innerHTML = head(t('nav_payments')) + `${d.due.length ? `<div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('pending_payment'))}</h2><div class="stack-sm">${d.due.map(bookingRow).join('')}</div></div>` : ''}
      <div class="card" style="margin-top:16px"><h2 style="font-size:var(--fs-h3)">${h(t('payment_history'))}</h2>${d.payments.length ? `<div class="table-wrap"><table class="table cards"><thead><tr><th>${h(t('for'))}</th><th>${h(t('method'))}</th><th>${h(t('amount'))}</th><th>TrxID</th><th>${h(t('status'))}</th><th>${h(t('date'))}</th><th>${h(t('receipt'))}</th></tr></thead><tbody>
        ${d.payments.map((p) => `<tr><td data-label="${h(t('for'))}" class="num">${h(p.reference)}</td><td data-label="${h(t('method'))}">${h(p.method)}</td><td data-label="${h(t('amount'))}" class="num">${money(p.amount)}</td><td data-label="TrxID" class="num">${h(p.trx_id || '—')}</td><td data-label="${h(t('status'))}">${NX7.payStatus(p)}</td><td data-label="${h(t('date'))}">${h(fmtDateTime(p.submitted_at))}</td><td data-label="${h(t('receipt'))}" class="num">${h(p.receipt_no || '—')}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState({ icon: 'wallet', title: t('no_payments'), text: t('no_payments_d') })}</div>
      ${d.refunds.length ? `<div class="card" style="margin-top:16px"><h2 style="font-size:var(--fs-h3)">${h(t('refunds'))}</h2>${d.refunds.map((x) => `<div class="sum-row"><span class="num">${h(x.reference)} ${badge(x.status)}</span><b class="num">${money(x.amount)}</b></div>`).join('')}</div>` : ''}`;
  };

  // Vouchers (v6.3): clear cards with validity, booking reference, payment and check-in; filters; open / PDF / share.
  V.vouchers = async (q) => {
    const d = await api.get('/api/me/vouchers');
    const f = q.get('f') || 'valid';
    const groups = { valid: (v) => v.status === 'approved', used: (v) => v.status === 'used', other: (v) => !['approved', 'used'].includes(v.status) };
    const list = d.vouchers.filter(groups[f] || groups.valid).sort((x, y) => (f === 'valid' ? x.booking.start_at - y.booking.start_at : y.booking.start_at - x.booking.start_at));
    const count = (k) => d.vouchers.filter(groups[k]).length;
    const card = (v) => { const b = v.booking; return `<article class="ticket vch">
        <div class="t-head"><span class="row nowrap">${actIcon(b.activity)} <b>${h(pick(b, 'activity_name'))}</b></span>${badge(v.status)}</div>
        <div class="t-body" style="display:block"><b class="num">${h(v.voucher_no)}</b>
          <dl class="kv small"><dt>${h(t('date'))}</dt><dd>${h(b.date_label)} · ${h(b.time_label)}</dd><dt>${h(t('resource'))}</dt><dd>${h(b.unit_labels || '—')}${b.players ? ` · ${h(t('n_players', { n: digits(b.players) }))}` : ''}${b.quantity > 1 ? ` · ${h(digits(b.quantity))}` : ''}</dd>
            <dt>${h(t('booking_ref'))}</dt><dd class="num"><a href="/booking.html?ref=${encodeURIComponent(b.reference)}">${h(b.reference)}</a></dd>
            <dt>${h(t('payment'))}</dt><dd>${h(t('paid'))} ${money(b.paid)}${b.due > 0 ? ` · <b>${h(t('due'))} ${money(b.due)}</b>` : ''}</dd>
            <dt>${h(t('valid_until_lbl'))}</dt><dd>${h(NX7.fmtDateTime(v.valid_until))}</dd>${v.used_at ? `<dt>${h(t('checked_in'))}</dt><dd>${h(NX7.fmtDateTime(v.used_at))}</dd>` : ''}</dl></div>
        <div class="row" style="padding:0 16px 14px;gap:8px;flex-wrap:wrap"><a class="btn btn-sm btn-primary" href="/voucher.html?ref=${encodeURIComponent(b.reference)}">${svg('qr')} ${h(t('show_qr'))}</a>
          <a class="btn btn-sm btn-glass" href="/api/vouchers/${encodeURIComponent(b.reference)}/pdf" target="_blank" rel="noopener">${svg('download')} PDF</a>
          ${v.status === 'approved' ? `<a class="btn btn-sm btn-glass" href="/booking.html?ref=${encodeURIComponent(b.reference)}">${svg('edit')} ${h(t('change_or_cancel'))}</a>` : ''}</div></article>`; };
    view.innerHTML = head(t('nav_vouchers'), t('vouchers_sub')) + `<div class="tabs" role="tablist">${[['valid', 'vch_valid'], ['used', 'vch_used'], ['other', 'vch_other']].map(([k, l]) => `<a role="tab" href="#/vouchers?f=${k}" aria-selected="${k === f}" class="${k === f ? 'on' : ''}">${h(t(l))} <span class="muted">${h(digits(count(k)))}</span></a>`).join('')}</div>` +
      (list.length ? `<div class="grid g2">${list.map(card).join('')}</div>` : emptyState({ icon: 'ticket', title: t('no_vouchers'), text: t('no_vouchers_d') }));
  };

  V.notifications = async () => {
    const d = await api.get('/api/me/notifications');
    view.innerHTML = head(t('nav_notifications'), '', d.notifications.some((n) => !n.read_at) ? `<button class="btn btn-glass" type="button" id="readAll">${svg('check')} ${h(t('mark_all_read'))}</button>` : '') +
      (d.notifications.length ? `<div class="card"><ul class="list ntf-list">${d.notifications.map((n) => `<li class="ntf ${n.read_at ? 'is-read' : 'is-unread'}"><span class="ico-circle">${svg(n.event.startsWith('payment') ? 'wallet' : n.event.startsWith('tournament') ? 'trophy' : n.event.startsWith('loyalty') ? 'gift' : 'bell')}</span><div style="flex:1"><b class="ntf-title">${h(pick(n, 'title'))}</b>${n.read_at ? '' : `<span class="ntf-dot" aria-hidden="true"></span><span class="sr-only">${h(t('unread'))}</span>`}<div class="small muted">${h(pick(n, 'body'))}</div><div class="small muted">${h(ago(n.created_at))}</div></div>${n.link ? `<a class="btn btn-sm btn-glass" href="${h(n.link.replace('/booking.html?ref=', '/booking.html?ref='))}">${h(t('open'))}</a>` : ''}</li>`).join('')}</ul></div>`
        : emptyState({ icon: 'bell', title: t('no_notifications'), text: t('no_notifications_d') }));
    $('#readAll')?.addEventListener('click', async () => { await api.post('/api/me/notifications/read'); $('#nCount').hidden = true; NX7.bus.emit('notifications'); route(); });
  };

  V.player = async () => {
    const d = await api.get('/api/me/player');
    const p = d.profile || {};
    view.innerHTML = head(t('nav_player'), t('player_sub')) + `<form class="card stack" id="pf" novalidate><div class="form-grid">
      <div class="field"><label for="dn">${h(t('player_name'))}</label><input id="dn" name="display_name" class="input" value="${h(p.display_name || me.full_name)}"></div>
      <div class="field"><label for="ps">${h(t('preferred_sport'))}</label><select id="ps" name="preferred_sport" class="input"><option value="">—</option>${acts.map((a) => `<option value="${a.code}" ${p.preferred_sport === a.code ? 'selected' : ''}>${h(pick(a, 'name'))}</option>`).join('')}</select></div>
      <div class="field"><label for="po">${h(t('position'))}</label><input id="po" name="position" class="input" value="${h(p.position || '')}" placeholder="${h(t('position_ph'))}"></div>
      <div class="field"><label for="ex">${h(t('experience'))}</label><select id="ex" name="experience" class="input">${d.levels.map((l) => `<option value="${l}" ${p.experience === l ? 'selected' : ''}>${h(t('lvl_' + l))}</option>`).join('')}</select></div>
      <div class="field"><label for="at">${h(t('available_time'))}</label><input id="at" name="available_time" class="input" value="${h(p.available_time || '')}" placeholder="${h(t('available_ph'))}"></div>
      <div class="field"><label for="lo">${h(t('location'))}</label><input id="lo" name="location" class="input" value="${h(p.location || '')}"></div>
      <div class="field"><label for="cp">${h(t('contact_pref'))}</label><select id="cp" name="contact_pref" class="input">${['in_app', 'phone', 'whatsapp'].map((c) => `<option value="${c}" ${p.contact_pref === c ? 'selected' : ''}>${h(t('cp_' + c))}</option>`).join('')}</select></div>
      <div class="field full"><label for="bio">${h(t('bio'))}</label><textarea id="bio" name="bio" class="input" maxlength="300">${h(p.bio || '')}</textarea></div></div>
      <label class="switch"><input type="checkbox" name="visible" ${p.visible === 0 ? '' : 'checked'}><span class="track"></span>${h(t('show_in_community'))}</label>
      ${p.hidden_by_staff ? `<p class="note bad">${svg('eye')} ${h(t('profile_hidden_staff'))}</p>` : ''}<p class="small muted">${h(t('photo_from_settings'))}</p>
      <button class="btn btn-primary" type="submit">${h(t('save'))}</button><p class="form-err" hidden></p></form>`;
    NX7.bindForm($('#pf'), async (f) => { await api.put('/api/me/player', f); toast(t('saved')); });
  };

  V.community = async () => {
    const d = await api.get('/api/me/community');
    const card = (q) => `<div class="card pad-sm"><div class="row between"><span class="row nowrap">${actIcon(q.sport)} <b>${h(actName(q.sport))}</b> · ${h(fmtDay(q.play_date))} ${h(q.play_time)}</span>${badge(q.status)}</div><p class="small muted" style="margin:6px 0">${h(t('joined_n', { n: digits(q.joined_count), m: digits(q.players_needed) }))}${q.members.length ? ': ' + q.members.map((m) => h(m.name)).join(', ') : ''}</p>
      ${q.mine && ['open', 'full'].includes(q.status) ? `<button class="btn btn-sm btn-glass" type="button" data-close="${q.id}">${h(t('close_request'))}</button>` : ''}${q.contact && !q.mine ? `<p class="small">${svg('phone')} ${h(q.contact)}</p>` : ''}</div>`;
    view.innerHTML = head(t('nav_community'), '', `<a class="btn btn-primary" href="/community.html">${svg('users')} ${h(t('find_players'))}</a>`) +
      `<div class="split even"><div class="stack-sm"><h2 style="font-size:var(--fs-h3)">${h(t('my_requests'))}</h2>${d.mine.length ? d.mine.map(card).join('') : `<p class="muted">${h(t('no_my_requests'))}</p>`}</div><div class="stack-sm"><h2 style="font-size:var(--fs-h3)">${h(t('games_joined'))}</h2>${d.joined.length ? d.joined.map(card).join('') : `<p class="muted">${h(t('no_joined'))}</p>`}</div></div>`;
    $$('[data-close]').forEach((b) => b.addEventListener('click', async () => { await api.post(`/api/me/community/${b.dataset.close}/close`); route(); }));
  };

  V.tournaments = async () => {
    const d = await api.get('/api/me/tournaments');
    view.innerHTML = head(t('nav_my_tournaments')) + (d.teams.length ? `<div class="grid g2">${d.teams.map((x) => `<a class="card card-hover card-link stack-sm" href="/tournament.html?code=${h(x.code)}&tab=register"><div class="row between"><span class="row nowrap">${actIcon(x.sport)} <b>${h(x.name_en)}</b></span>${badge(x.event_state || x.tournament_status)}</div><div class="row"><span class="chip">${svg('users')} ${h(x.name)} · ${h(digits(x.players))}</span>${badge(x.status)}${badge(x.payment_status)}</div>${x.fee_amount > x.paid_amount && ['pending', 'approved'].includes(x.status) ? `<span class="chip">${h(t('fee_due'))} ${money(x.fee_amount - x.paid_amount)}</span>` : ''}</a>`).join('')}</div>`
      : emptyState({ icon: 'trophy', title: t('no_teams_yet'), text: t('no_teams_yet_d') })) +
      `<h2 style="font-size:var(--fs-h3);margin-top:24px">${h(t('open_registration'))}</h2>${d.open.length ? `<div class="grid g2">${d.open.map((x) => `<a class="card pad-sm card-hover card-link row between" href="/tournament.html?code=${h(x.code)}&tab=register"><span class="row nowrap">${actIcon(x.sport)} <b>${h(pick(x, 'name'))}</b></span><span class="btn btn-sm btn-primary">${h(t('register_team'))}</span></a>`).join('')}</div>` : `<p class="muted">${h(t('no_open_tournaments'))}</p>`}`;
  };

  V.loyalty = async () => {
    const d = await api.get('/api/me/loyalty');
    if (!d.enabled) { view.innerHTML = head(t('nav_loyalty')) + emptyState({ icon: 'gift', title: t('loyalty_off'), text: t('loyalty_off_d') }); return; }
    const tr = d.tier;
    const tierCard = tr ? `<div class="card stack" style="margin-bottom:16px"><div class="row between"><div class="row nowrap"><span class="tier-badge tier-${h(tr.code)}" style="width:48px;height:48px">${svg('crown')}</span><div><p class="eyebrow" style="margin:0">${h(t('your_tier'))}</p><h2 style="font-size:var(--fs-h3);margin:0">${h(pick(tr, 'name'))}</h2></div></div>
        <span class="small muted">${h(tr.next ? t('next_tier', { n: digits(tr.next.needed), t: pick(tr.next, 'name') }) : t('top_tier'))}</span></div><div class="meter" role="img" aria-label="${h(digits(tr.progress))}%"><i style="width:${tr.progress}%"></i></div>
        <div class="tiers">${(d.tiers || []).map((x) => `<div class="tier tier-${h(x.code)} ${x.code === tr.code ? 'on' : ''}"><span class="tier-badge">${svg('crown')}</span><b>${h(pick(x, 'name'))}</b><small class="muted">${h(t('tier_from', { n: digits(x.min) }))}</small><span class="small">${h(pick(x, 'perk') || '')}</span></div>`).join('')}</div></div>` : '';
    view.innerHTML = head(t('nav_loyalty'), t('loyalty_sub')) + tierCard + `<div class="grid g-kpi"><div class="card kpi"><span class="k-icon">${svg('gift')}</span><span class="k-val" data-count="${d.balance}">0</span><span class="k-lbl">${h(t('points_balance_lbl'))}</span><span class="k-sub">≈ ${money(d.balance * d.policy.point_value)}</span></div>
      <div class="card kpi"><span class="k-icon">${svg('star')}</span><span class="k-val">${h(digits(d.policy.per_100))}</span><span class="k-lbl">${h(t('points_per_100'))}</span></div><div class="card kpi"><span class="k-icon">${svg('clock')}</span><span class="k-val">${h(digits(d.policy.expiry_days))}</span><span class="k-lbl">${h(t('expiry_days'))}</span></div></div>
      <div class="split" style="margin-top:16px"><div class="card"><h2 style="font-size:var(--fs-h3)">${h(t('points_history'))}</h2>${d.history.length ? `<ul class="list">${d.history.map((x) => `<li><span class="ico-circle">${svg(x.points > 0 ? 'plus' : 'minus')}</span><div style="flex:1"><b>${h(t('lt_' + x.kind))}</b><div class="small muted">${h(x.note || '')} · ${h(fmtDateTime(x.created_at))}</div></div><b class="num" style="color:${x.points > 0 ? 'var(--ok)' : 'var(--bad)'}">${x.points > 0 ? '+' : ''}${h(digits(x.points))}</b></li>`).join('')}</ul>` : `<p class="muted">${h(t('no_points_yet'))}</p>`}</div>
      <div class="stack"><div class="card"><h3>${h(t('how_to_redeem'))}</h3><p class="muted">${h(t('redeem_rules', { min: digits(d.policy.min_redeem), pct: digits(d.policy.max_percent), v: money(d.policy.point_value) }))}</p><a class="btn btn-primary" href="/book.html">${h(t('book_and_redeem'))}</a></div>
      ${d.rewards.length ? `<div class="card"><h3>${h(t('rewards'))}</h3><ul class="list">${d.rewards.map((w) => `<li><span class="ico-circle">${svg('gift')}</span><b style="flex:1">${h(pick(w, 'name'))}</b><span class="chip accent">${h(digits(w.points_cost))} ${h(t('pts'))}</span></li>`).join('')}</ul><p class="small muted">${h(t('rewards_at_counter'))}</p></div>` : ''}</div></div>`;
    NX7.counters(view);
  };

  // v8.1 Profile (also opened from the avatar menu "Edit profile"): minimal top bar (← Profile ⚙), centred photo with a
  // pencil badge, name + tier, one grouped card of personal details (tap a row → bottom-sheet editor → saved to
  // /api/me/profile + a toast), a sideways strip of passes, and a grouped card of records / actions.
  V.profile = async () => {
    const [{ customer: who0 }, ov] = await Promise.all([api.get('/api/auth/me'), api.get('/api/me/overview').catch(() => ({}))]);
    let who = who0;
    const lo = ov.loyalty || {}, tier = lo.tier || null;
    const filled = (c) => [c.full_name, c.email, c.mobile, c.date_of_birth, c.address, c.bio, c.photo].filter((x) => x && String(x).trim()).length;
    const today = new Date().toISOString().slice(0, 10);
    const dob = (v) => (v ? NX7.fmtDay(v, { year: true }) : '');
    const ROWS = [
      ['full_name', 'user', 'full_name', 'text', 'add_name'], ['mobile', 'phone', 'mobile', 'tel', null], ['email', 'mail', 'email', 'email', 'add_email'],
      ['address', 'map', 'address', 'textarea', 'add_address'], ['date_of_birth', 'cal', 'date_of_birth', 'date', 'add_dob'], ['bio', 'football', 'bio_sports', 'textarea', 'add_bio'],
      ['language', 'chat', 'language', 'select', null],
    ];
    const shown = (k) => (k === 'date_of_birth' ? dob(who[k]) : k === 'language' ? (who.language === 'bn' ? 'বাংলা' : 'English') : who[k] || '');
    const row = ([k, ic, l, , add]) => {
      const v = shown(k), locked = k === 'mobile';
      const inner = `<span class="pr-ic">${svg(ic)}</span><span class="pr-tx"><small>${h(t(l))}</small>${v ? `<b class="${k === 'mobile' ? 'num' : ''}">${h(v)}</b>` : `<b class="pr-add">${h(t(add))}</b>`}</span>${locked ? `<span class="pr-end" title="${h(t('mobile_change_note'))}">${svg('lock')}</span>` : `<span class="pr-end">${svg('chev')}</span>`}`;
      return locked ? `<div class="pr-row locked">${inner}</div>` : `<button type="button" class="pr-row${v ? '' : ' is-empty'}" data-edit="${k}">${inner}</button>`;
    };
    const box = document.createElement('div'); box.className = 'pr'; view.replaceChildren(box); // listeners live on this view only
    const paint = () => {
      box.innerHTML = `
        <header class="pr-top"><a class="pr-icon" href="#/" aria-label="${h(t('back_to_account'))}">${svg('back')}</a><h1>${h(t('profile'))}</h1><a class="pr-icon" href="#/settings" aria-label="${h(t('nav_security_pw'))}">${svg('settings')}</a></header>
        <div class="pr-cols"><div class="pr-left"><section class="pr-id">
          <div class="pr-av"><span class="avatar" id="pfAv">${who.photo ? `<img src="${h(who.photo)}" alt="">` : h((who.full_name || '?')[0])}</span>
            <label class="pr-pen" for="pfPh" title="${h(t('change_photo'))}"><span class="sr-only">${h(t('change_photo'))}</span>${svg('edit')}</label><input id="pfPh" type="file" accept="image/*" hidden></div>
          <h2>${h(who.full_name)}</h2>
          <div class="pr-badges">${tier && lo.enabled ? `<span class="pr-tier">${svg('crown')} ${h(NX7.pick(tier, 'name') || tier.code || '')}</span>` : `<span class="pr-tier">${svg('user')} ${h(t('member'))}</span>`}${who.photo ? `<button class="linkbtn small" type="button" id="pfRm">${h(t('remove_photo'))}</button>` : ''}</div>
        </section>
        <div class="pr-g pr-g-pass"><p class="pr-sec">${h(t('my_passes'))}</p>
        <div class="pr-passes" role="group" aria-label="Passes">
          <div class="pr-pass dark"><small>${h(t('membership_id'))}</small><b class="num">${h(who.customer_code)}</b><button type="button" class="pr-copy" data-copy="${h(who.customer_code)}">${svg('copy')} ${h(t('copy'))}</button></div>
          <a class="pr-pass" href="#/vouchers"><small>${h(t('active_vouchers'))}</small><b class="num">${h(digits(ov.active_vouchers || 0))}</b><span>${h(t('view_all'))} ›</span></a>
          ${lo.enabled ? `<a class="pr-pass warm" href="#/loyalty"><small>${h(t('loyalty_points'))}</small><b class="num">${h(digits(lo.balance || 0))}</b><span>${tier && tier.next ? h(t('pts_to_next', { n: digits(tier.next.needed) })) : h(t('nav_loyalty'))}</span></a>` : ''}
        </div>
        </div></div>
        <div class="pr-right"><div class="pr-g pr-g-det"><p class="pr-sec">${h(t('personal_details'))}</p>
        <section class="pr-card" role="group" aria-label="${h(t('personal_details'))}">${ROWS.map(row).join('')}</section>
        <p class="pr-note">${svg('lock')} ${h(t('only_you_see'))}</p>
        </div><div class="pr-g pr-g-rec"><p class="pr-sec">${h(t('records'))}</p>
        <nav class="pr-card" aria-label="${h(t('records'))}">
          ${[['#/bookings', 'cal', 'nav_my_bookings'], ['#/payments', 'receipt', 'payment_statements'], ['#/loyalty', 'gift', 'loyalty_rewards'], ['#/settings', 'shield', 'nav_security_pw']]
            .map(([href, ic, l]) => `<a class="pr-row" href="${href}"><span class="pr-ic">${svg(ic)}</span><span class="pr-tx"><b>${h(t(l))}</b></span><span class="pr-end">${svg('chev')}</span></a>`).join('')}
          <button type="button" class="pr-row out" id="prOut"><span class="pr-ic">${svg('logout')}</span><span class="pr-tx"><b>${h(t('logout'))}</b></span></button>
        </nav></div></div></div>`;
    };
    paint();
    const FIELD = {
      full_name: { type: 'text', maxlength: 80 }, email: { type: 'email', maxlength: 120 }, address: { type: 'textarea', maxlength: 200, hint: t('address_hint') },
      date_of_birth: { type: 'date', max: today, min: '1916-01-01' }, bio: { type: 'textarea', maxlength: 300, hint: t('bio_hint') },
      language: { type: 'select', options: [['en', 'English'], ['bn', 'বাংলা']] },
    };
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-edit]');
      if (b) {
        const k = b.dataset.edit, l = ROWS.find((r) => r[0] === k)[2], was = filled(who);
        const v = await NX7.editSheet({ title: t(l), field: { name: k, label: t(l), value: who[k] || '', ...FIELD[k] }, save: async (val) => { const r = await api.patch('/api/me/profile', { [k]: val }); who = r.customer || { ...who, [k]: val }; } });
        if (v === null) return;
        if (k === 'language' && v !== NX7.lang) { NX7.setLang(v); return; }
        if (filled(who) === 7 && was < 7) NX7.notify.achievement(t('profile_complete', { n: digits(100) }), { title: t('profile_100') }); else NX7.notify.progress(t('saved'));
        paint(); $(`[data-edit="${k}"]`, box)?.focus();
        return;
      }
      const c = e.target.closest('.pr-copy');
      if (c) { try { await navigator.clipboard.writeText(c.dataset.copy); NX7.notify.bubble(t('copied')); } catch { toast(c.dataset.copy); } return; }
      if (e.target.closest('#prOut')) { NX7.logout(); return; }
      if (e.target.closest('#pfRm')) { await api.del('/api/me/profile/photo'); who = { ...who, photo: null }; NX7.notify.progress(t('saved')); paint(); }
    });
    box.addEventListener('change', async (e) => {
      if (e.target.id !== 'pfPh') return;
      const file = e.target.files[0]; if (!file) return;
      try { const was = filled(who); const out = await api.upload('/api/me/profile/photo', file); who = { ...who, photo: out.photo }; paint();
        if (filled(who) === 7 && was < 7) NX7.notify.achievement(t('profile_complete', { n: digits(100) }), { title: t('profile_100') }); else NX7.notify.confetti(t('photo_changed'));
      } catch (err) { toast(err.message, 'err'); }
    });
  };

  V.settings = async () => {
    const who = (await api.get('/api/auth/me')).customer;
    view.innerHTML = head(t('nav_settings')) + `<div class="split even"><div class="stack"><div class="card stack"><h2 style="font-size:var(--fs-h3)">${h(t('profile'))}</h2>
      <a class="pf-link" href="#/profile"><span class="avatar lg">${who.photo ? `<img src="${h(who.photo)}" alt="">` : h(who.full_name[0])}</span><span><b>${h(who.full_name)}</b><small>${h(who.email || who.mobile)}</small></span><span class="btn btn-sm btn-glass">${svg('user')} ${h(t('edit_profile'))}</span></a></div>
      <form id="prof" hidden><div class="row"><span class="avatar lg" id="av">${who.photo ? `<img src="${h(who.photo)}" alt="">` : h(who.full_name[0])}</span><div class="stack-sm"><label class="btn btn-sm btn-glass" for="ph">${svg('image')} ${h(t('change_photo'))}</label><input id="ph" type="file" accept="image/*" hidden>${who.photo ? `<button class="linkbtn" type="button" id="rmPh">${h(t('remove_photo'))}</button>` : ''}</div></div>
      <div class="field"><label for="fn">${h(t('full_name'))}</label><input id="fn" name="full_name" class="input" value="${h(who.full_name)}"></div>
      <div class="field"><label for="em">${h(t('email_optional'))}</label><input id="em" name="email" type="email" class="input" value="${h(who.email || '')}"></div>
      <div class="field"><label for="setMobile">${h(t('mobile'))}</label><input class="input" id="setMobile" value="${h(who.mobile)}" disabled><span class="hint">${h(t('mobile_change_note'))}</span></div>
      <div class="field"><label for="lg">${h(t('language'))}</label><select id="lg" name="language" class="input"><option value="en" ${who.language === 'en' ? 'selected' : ''}>English</option><option value="bn" ${who.language === 'bn' ? 'selected' : ''}>বাংলা</option></select></div>
      </form></div>
      <div class="stack"><div class="card stack"><h2 style="font-size:var(--fs-h3)">${h(t('verification'))}</h2>
        <div class="row between"><span>${svg('phone')} ${h(t('mobile'))}</span>${who.mobile_verified ? badge('verified') : S.sms_ready ? `<button class="btn btn-sm btn-primary" type="button" data-verify="mobile">${h(t('verify_now'))}</button>` : `<span class="muted small">—</span>`}</div>
        <div class="row between"><span>${svg('mail')} ${h(t('email'))}</span>${!who.email ? `<span class="muted small">${h(t('no_email'))}</span>` : who.email_verified ? badge('verified') : S.email_ready ? `<button class="btn btn-sm btn-glass" type="button" data-verify="email">${h(t('verify_now'))}</button>` : `<span class="muted small">—</span>`}</div>
        <div id="vbox"></div><button class="btn btn-glass" type="button" id="linkG">${svg('repeat')} ${h(t('link_guest'))}</button><p class="small muted">${h(t('link_guest_d'))}</p></div>
        <div class="card stack pw-card"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">${h(t('password'))}</h2><button class="btn btn-glass" type="button" id="pwOpen" aria-expanded="false" aria-controls="pw">${svg('lock')} ${h(t('change_password'))}</button></div>
        <form class="stack pw-form" id="pw" novalidate hidden><div class="field"><label for="c0">${h(t('current_password'))}</label><input id="c0" name="current_password" type="password" class="input" autocomplete="current-password"></div>
          <div class="field"><label for="c1">${h(t('new_password'))}</label><input id="c1" name="new_password" type="password" class="input" autocomplete="new-password"></div><div class="field"><label for="c2">${h(t('confirm_password'))}</label><input id="c2" name="confirm_password" type="password" class="input" autocomplete="new-password"></div>
          <div class="row"><button class="btn btn-primary" type="submit">${h(t('save_password'))}</button><button class="btn btn-glass" type="button" id="pwCancel">${h(t('cancel'))}</button></div><p class="form-err" hidden></p></form></div>
        <div class="card stack"><h2 style="font-size:var(--fs-h3)">${h(t('preferences'))}</h2><label class="switch"><input type="checkbox" id="thm" ${document.documentElement.dataset.theme === 'light' ? 'checked' : ''}><span class="track"></span>${h(t('light_theme'))}</label>
          <label class="switch"><input type="checkbox" id="mot" ${document.documentElement.dataset.motion === 'reduced' ? 'checked' : ''}><span class="track"></span>${h(t('reduce_motion'))}</label><button class="btn btn-glass" type="button" id="langSw">${h(t('switch_lang'))}: ${NX7.lang === 'bn' ? 'English' : 'বাংলা'}</button></div></div></div>`;
    NX7.pwPanel($('#pwOpen'), $('#pw'), $('#pwCancel'));
    NX7.bindForm($('#pw'), async (f) => { await api.post('/api/auth/password', f); toast(t('password_saved')); $('#pwCancel').click(); });
    $('#ph')?.addEventListener('change', async (e) => { const file = e.target.files[0]; if (!file) return; try { const out = await api.upload('/api/me/profile/photo', file); $('#av').innerHTML = `<img src="${h(out.photo)}" alt="">`; toast(t('saved')); } catch (err) { toast(err.message, 'err'); } });
    $('#rmPh')?.addEventListener('click', async () => { await api.del('/api/me/profile/photo'); route(); });
    $('#thm').addEventListener('change', (e) => NX7.setTheme(e.target.checked ? 'light' : 'dark'));
    { const pc = document.createElement('div'); pc.className = 'card pad-sm'; pc.style.marginTop = '16px'; view.appendChild(pc); NX7.pushNotif.control(pc); }
    $('#mot').addEventListener('change', (e) => NX7.setMotion(e.target.checked));
    $('#langSw').addEventListener('click', () => NX7.setLang(NX7.lang === 'bn' ? 'en' : 'bn'));
    $('#linkG').addEventListener('click', async () => { try { const out = await api.post('/api/auth/link-guest-bookings'); toast(out.linked ? t('guest_linked', { n: digits(out.linked) }) : t('nothing_to_link')); } catch (e) { toast(e.message, 'err'); } });
    $$('[data-verify]').forEach((b) => b.addEventListener('click', async () => {
      const what = b.dataset.verify;
      $('#vbox').innerHTML = `<div class="card solid pad-sm stack-sm"><div id="hc"></div><button class="btn btn-sm btn-primary" type="button" id="snd">${h(t('send_code'))}</button><p class="form-err" hidden></p></div>`;
      const human = await NX7.humanCheck($('#hc'));
      $('#snd').addEventListener('click', async () => {
        try {
          const out = (await (async () => { try { return await api.post('/api/auth/verify/start', { what, ...human() }); } catch (e) { human.reload().catch(() => {}); e.message = `${e.message} ${t('new_question_shown')}`; throw e; } })());
          $('#vbox').innerHTML = `<div class="card solid pad-sm stack-sm">${out.test_code ? `<div class="testcode">${h(t('test_code_label'))} <b>${h(out.test_code)}</b><br><small>${h(t('test_code_note'))}</small></div>` : ''}<div id="otp"></div><p class="form-err" hidden></p></div>`;
          const otp = NX7.otpInputs($('#otp'), async (code) => { try { await api.post('/api/auth/verify/confirm', { what, code }); toast(t('verified_ok')); route(); } catch (e) { NX7.showErr($('#vbox'), e); otp.clear(); } });
          otp.focus();
        } catch (e) { NX7.showErr($('#vbox'), e); }
      });
    }));
  };

  // ------------------------------------------------ messages (v6.0): friends on the left, conversation on the right
  // (phones: the list, then the conversation with a back button).
  let chatParts = [];
  const chatCleanup = () => { chatParts.forEach((p) => p && p.destroy()); chatParts = []; };
  NX7.page.on(window, 'hashchange', () => { if (!/^#\/messages/.test(location.hash)) chatCleanup(); });
  NX7.page.onLeave(() => chatCleanup());
  // v7.7: Messages is its own page (/messages.html, own design). Old links (#/messages/7) are forwarded there.
  V.messages = async (q, rest) => { location.replace('/messages.html' + (Number(rest) ? '#/' + Number(rest) : '')); };

  V.logout = async () => { NX7.logout(); };

  let curKey = null, chatShell = null;
  async function route() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [path, query] = raw.split('?');
    const [k, ...rest] = path.split('/');
    const key = V[k] ? k : '';
    $$('[data-k]').forEach((a) => a.setAttribute('aria-current', a.dataset.k === key ? 'page' : 'false'));
    const curNav = NAV.find(([x]) => x === key); if (curNav) $('#accCur').textContent = t(curNav[2]);
    document.body.classList.toggle('acc-home', key === ''); syncQuick(); // the dashboard has its own header
    // Messages: switching between the inbox and a conversation never rebuilds the screen (no flash, no jump).
    if (key === 'messages' && curKey === 'messages' && chatShell && chatShell.alive()) { chatShell.go(Number(rest[0]) || null); return; }
    curKey = key;
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: 'auto' }); // before the change, so nothing jumps afterwards
    if (!(await NX7.swap(view, () => V[key](new URLSearchParams(query || ''), rest.join('/')), { skel: NX7.skeleton(3) }))) return;
    view.querySelectorAll('.reveal').forEach((e) => e.classList.add('in')); // dashboard pages show at once — no scroll-reveal gaps
  }
  NX7.page.on(window, 'hashchange', route);
  route();
  // v8.26 back from another browser tab / app: the lists that change on the server (bookings, payments, the dashboard)
  // are fetched again quietly — the same tab, the same place, nothing typed is lost; forms and detail pages are left alone.
  NX7.page.bus('resume', async () => {
    const [path, query] = location.hash.replace(/^#\/?/, '').split('?');
    const [k, ...rest] = path.split('/');
    if (!['', 'bookings', 'payments', 'notifications'].includes(k) || rest.join('') || curKey !== k) return;
    if (document.querySelector('.modal, dialog[open]') || (view.contains(document.activeElement) && document.activeElement.matches('input, textarea, select'))) return;
    const q = new URLSearchParams(query || ''); const bt = $('#bt [aria-selected="true"]'); if (k === 'bookings' && bt) q.set('tab', bt.dataset.tab);
    const y = scrollY;
    try { await NX7.keepInputs(view, () => V[k](q, '')); } catch { return; }
    view.querySelectorAll('.reveal').forEach((e) => e.classList.add('in'));
    if (Math.abs(scrollY - y) > 2) NX7.scrollTo(y);
  });
  // v7.4: the floating Chat button (app.js) opens Messages directly on every page; the old mini chat box button is retired.
  // One unread number everywhere (rail badge, phone menu, dashboard tile, floating Chat button): app.js counts it from
  // the server and announces it as chat:unread whenever a message arrives or a chat is read.
  NX7.page.bus('chat:unread', (n) => {
    for (const id of ['mCount', 'accM']) { const el = $('#' + id); if (el) { el.hidden = !n; el.textContent = digits(n > 99 ? '99+' : n); } }
    const tb = $('[data-unread-tile] .acc-count'); if (tb) { tb.hidden = !n; tb.textContent = digits(n > 99 ? '99+' : n); }
  });
  api.get('/api/me/notifications').then((d) => { const n = d.notifications.filter((x) => !x.read_at).length; if (n) { $('#nCount').hidden = false; $('#nCount').textContent = digits(n); $('#accN').hidden = false; $('#accN').textContent = digits(n); } }).catch(() => {});
})();
