/* Home (Blueprint §5.1): hero slideshow, brand, facility overview, sports, featured services, booking CTA,
   upcoming tournaments, shop & refreshments, player community, contact, location & map, social links. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, picture, money, digits, pick, fmtDay, actIcon, emptyState, badge, sampleTag, reveal, counters } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<section class="hero" id="hero" aria-roledescription="carousel" aria-label="${h(t('hero_label'))}"><div class="slides" id="slides"></div>
      <div class="spot" aria-hidden="true"></div>
      <div class="wrap hero-body"><p class="eyebrow"><span class="live-dot" aria-hidden="true"></span> <span id="heroEyebrow"></span></p>
      <h1 id="heroTitle"></h1><p class="lead" id="heroSub"></p>
      <div class="hero-ctas"><a class="btn btn-primary btn-lg" href="/book.html">${svg('plus')} ${h(t('book_now'))}</a><a class="btn btn-glass btn-lg" href="/availability.html">${svg('cal')} ${h(t('see_availability'))}</a></div>
      <p class="hero-loc small" id="heroLoc"></p>
      <div class="hero-meta" id="heroMeta"></div>
      <a class="scroll-cue" href="#quick">${h(t('scroll_explore'))}</a>
      <div class="hero-ctrl"><button class="icon-btn" type="button" id="heroPause" aria-label="${h(t('pause_slides'))}">${svg('pause')}</button><div class="hero-dots" id="heroDots" role="tablist" aria-label="${h(t('slides'))}"></div></div></div></section>
    <section class="band tight" id="quick"><div class="wrap"><div class="sec-head"><div><p class="eyebrow">${h(t('popular_sports'))}</p><h2>${h(t('book_by_sport'))}</h2></div><div class="row nowrap sec-tools"><button class="icon-btn strip-pause" type="button" id="stripPause" hidden aria-pressed="false" aria-controls="sportStrip" aria-label="${h(t('pause_cards'))}">${svg('pause')}</button><a class="btn btn-glass" href="/facilities.html">${h(t('all_facilities'))} ${svg('arrow')}</a></div></div><div class="sport-strip" id="sportStrip"></div></div></section>
    <div class="marquee" aria-hidden="true"><div class="mq-track" id="mq"></div></div>
    <section class="band tight"><div class="wrap"><div class="card" id="overview"></div></div></section>
    <section class="cine-expand" id="arena" aria-label="${h(t('ce_label'))}"><div class="ce-sticky"><div class="ce-frame">${picture('section-community', { sizes: '100vw', fallback: 'football' })}</div>
      <div class="ce-copy wrap"><p class="eyebrow">${h(t('ce_eyebrow'))}</p><h2>${h(t('ce_title'))}</h2><p class="lead">${h(t('ce_text'))}</p><a class="btn btn-primary btn-lg" href="/book.html">${h(t('book_now'))}</a></div></div></section>
    <section class="band" id="services"><div class="wrap"><div class="sec-head"><div><p class="eyebrow">${h(t('featured_services'))}</p><h2>${h(t('services_title'))}</h2></div></div><div class="grid g3" id="svc"></div></div></section>
    <section class="band" id="cta"><div class="wrap"><div class="card pad-0" style="overflow:hidden"><div class="page-hero has-photo" style="border:0;border-radius:var(--r-lg)"><div class="bg">${picture('section-booking', { sizes: '100vw', fallback: 'football' })}</div>
      <div class="wrap" style="padding:0 clamp(16px,4vw,48px)"><p class="eyebrow">${h(t('cta_eyebrow'))}</p><h2>${h(t('cta_title'))}</h2><p class="lead">${h(t('cta_text'))}</p>
      <div class="hero-ctas"><a class="btn btn-primary btn-lg" href="/book.html">${h(t('book_now'))}</a><a class="btn btn-glass btn-lg" href="/account/#/recurring">${svg('repeat')} ${h(t('recurring_booking'))}</a></div></div></div></div></div></section>
    <section class="band" id="tours"><div class="wrap"><div class="sec-head"><div><p class="eyebrow">${h(t('upcoming_tournaments'))}</p><h2>${h(t('tournaments_title'))}</h2></div><a class="btn btn-glass" href="/tournaments.html">${h(t('view_all'))} ${svg('arrow')}</a></div><div class="grid g2" id="tourList">${NX7.skeleton(2)}</div></div></section>
    <section class="band" id="shop"><div class="wrap"><div class="sec-head"><div><p class="eyebrow">${h(t('shop_refreshments'))}</p><h2>${h(t('shop_title'))}</h2></div><a class="btn btn-glass" href="/shop.html">${h(t('view_menu'))} ${svg('arrow')}</a></div><div class="bal-grid" id="prodList">${NX7.skeleton(4)}</div></div></section>
    <section class="band" id="offers" hidden><div class="wrap"><div class="sec-head"><div><p class="eyebrow">${h(t('offers_eyebrow'))}</p><h2>${h(t('offers_title'))}</h2><p class="lead">${h(t('offers_lead'))}</p></div></div><div class="grid g3" id="offerList"></div>
      <div class="card loyalty-band" id="loyaltyBand" hidden></div></div></section>
    <section class="band" id="community"><div class="wrap split"><div class="media wide reveal">${picture('section-community', { fallback: 'football' })}</div>
      <div class="stack reveal"><p class="eyebrow">${h(t('player_community'))}</p><h2>${h(t('community_title'))}</h2><p class="lead">${h(t('community_text'))}</p><div id="reqList" class="stack-sm"></div><a class="btn btn-primary" href="/community.html">${svg('users')} ${h(t('find_players'))}</a></div></div></section>
    <section class="band" id="reviews" hidden><div class="wrap"><div class="card" id="reviewBox"></div></div></section>
    <section class="band" id="gallery" aria-label="${h(t('gallery_title'))}"><div class="wrap"><div class="gal-split">
      <div class="card gal-card"><div class="live-head"><div><p class="eyebrow">${h(t('gallery_eyebrow'))}</p><h3 class="live-title">${h(t('gallery_title'))}</h3></div></div><div class="gal-body" id="galBody"></div>
        <div class="live-bar"><a class="btn btn-glass" href="/facilities.html">${svg('grid')} <span>${h(t('view_all'))}</span></a><a class="btn btn-primary" href="/book.html">${svg('plus')} <span>${h(t('book_now'))}</span></a></div></div>
      <div id="liveSnap"></div></div></div></section>
    <section class="band" id="location"><div class="wrap split even"><div class="stack reveal"><p class="eyebrow">${h(t('contact'))}</p><h2>${h(t('find_us'))}</h2><div id="contactBox" class="stack-sm"></div></div><div class="reveal" id="mapBox"></div></div></section>`;

  const inf = (await NX7.shell()).info;
  if (!inf) return;
  const s = inf.settings, acts = inf.activities;

  // ---------------------------------------------------------------- hero slideshow
  const SL = [['hero-1', 'football', 'hero1_t', 'hero1_s'], ['hero-2', 'football', 'hero2_t', 'hero2_s'], ['hero-3', 'cricket', 'hero3_t', 'hero3_s'], ['hero-4', 'pool_8ball', 'hero4_t', 'hero4_s'], ['hero-5', 'badminton', 'hero5_t', 'hero5_s']];
  $('#slides').innerHTML = SL.map(([slot, fb], i) => `<div class="slide ${i === 0 ? 'on' : ''}" aria-hidden="${i ? 'true' : 'false'}">${picture(slot, { eager: i === 0, fallback: fb, sizes: '100vw' })}</div>`).join('');
  $('#heroDots').innerHTML = SL.map((_, i) => `<button type="button" role="tab" aria-label="${h(t('slide_n', { n: digits(i + 1) }))}" aria-selected="${i === 0}" class="${i === 0 ? 'on' : ''}"><span><i></i></span></button>`).join('');
  $('#heroTitle').innerHTML = SL.map(([, , tk], i) => `<span class="ht${i === 0 ? ' on' : ''}" aria-hidden="${i ? 'true' : 'false'}">${t(tk).replace(/\*(.+?)\*/, '<em>$1</em>')}</span>`).join('');
  $('#heroSub').innerHTML = SL.map(([, , , sk], i) => `<span class="ht${i === 0 ? ' on' : ''}" aria-hidden="${i ? 'true' : 'false'}">${h(t(sk))}</span>`).join('');
  $('#heroEyebrow').textContent = [pick(s, 'business_city') || '', t('live_booking')].filter(Boolean).join(' · ');
  // v8.20 one static hero on phones and under reduced motion (manual arrows / dots / swipe still work); elsewhere it pauses
  // while a pointer or keyboard focus is inside, and a pause the visitor chose stays paused.
  let cur = 0, timer = null, paused = NX7.reducedMotion() || matchMedia('(max-width: 700px)').matches, holding = false;
  let show = (i) => {
    cur = (i + SL.length) % SL.length;
    $$('#slides .slide').forEach((el, j) => { el.classList.toggle('on', j === cur); el.setAttribute('aria-hidden', j === cur ? 'false' : 'true'); });
    $$('#heroDots button').forEach((b, j) => { b.classList.remove('on'); b.setAttribute('aria-selected', String(j === cur)); if (j === cur) requestAnimationFrame(() => requestAnimationFrame(() => b.classList.add('on'))); });
    for (const box of [$('#heroTitle'), $('#heroSub')]) [...box.children].forEach((el, j) => { el.classList.toggle('on', j === cur); el.setAttribute('aria-hidden', j === cur ? 'false' : 'true'); });
  };
  NX7.page.onLeave(() => clearInterval(timer)); // v8.26 the slideshow stops when another page is opened
  const play = () => { clearInterval(timer); if (!paused && !holding) timer = setInterval(() => show(cur + 1), 6000); $('#heroPause').innerHTML = svg(paused ? 'play' : 'pause'); $('#heroPause').setAttribute('aria-label', t(paused ? 'play_slides' : 'pause_slides')); $('#heroPause').setAttribute('aria-pressed', String(paused)); };
  $$('#heroDots button').forEach((b, i) => b.addEventListener('click', () => { show(i); play(); }));
  $('#heroPause').addEventListener('click', () => { paused = !paused; play(); });
  let sx = null; const hero = $('#hero');
  const hold = (on) => { holding = on; play(); };
  hero.addEventListener('pointerenter', () => hold(true)); hero.addEventListener('pointerleave', () => hold(false));
  hero.addEventListener('focusin', () => hold(true)); hero.addEventListener('focusout', (e) => { if (!hero.contains(e.relatedTarget)) hold(false); });
  hero.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { show(cur + (e.key === 'ArrowRight' ? 1 : -1)); e.preventDefault(); } });
  hero.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; }, { passive: true });
  hero.addEventListener('touchend', (e) => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; if (Math.abs(dx) > 50) { show(cur + (dx < 0 ? 1 : -1)); play(); } sx = null; });
  show(0); play();
  // v8.20 facts follow the slide's sport (no "Floodlit turf" on the pool-table slide); hours appear once.
  const FACT = { football: ['bolt', 'floodlit'], cricket: ['bolt', 'floodlit'], pool_8ball: ['clock', 'fact_pool'], badminton: ['shield', 'fact_indoor'], swimming: ['users', 'fact_swim'], mini_bar_football: ['bolt', 'fact_minibar'] };
  const meta = () => { const code = SL[cur][1], a = acts.find((x) => x.code === code), f = FACT[code] || ['shield', 'secure_booking'];
    $('#heroMeta').innerHTML = [svg('clock') + ' ' + h(t('hours_short')), a ? svg('cash') + ' ' + h(NX7.fromText(a)) : '', svg(f[0]) + ' ' + h(t(f[1]))].filter(Boolean).map((x) => `<span class="chip">${x}</span>`).join(''); };
  meta(); const show0 = show; show = (i) => { show0(i); meta(); }; // eslint-disable-line no-func-assign
  { const v = NX7.venue(); $('#heroLoc').innerHTML = `${svg('pin')} <span>${h(pick(s, 'business_city') || '')}</span>${v ? ` · <a href="${h(v.google.directions)}" target="_blank" rel="noopener" data-map="directions">${h(t('directions'))}</a>` : ''} · <a href="/?intro=1" data-intro>${h(t('how_booking_works'))}</a>`; }
  $('[data-intro]', $('#heroLoc'))?.addEventListener('click', (e) => { e.preventDefault(); NX7.onboarding(true); });

  // ---------------------------------------------------------------- overview (animated counters)
  const units = acts.reduce((a, x) => a + (x.active ? x.units.length : 0), 0);
  $('#overview').innerHTML = `<div class="row between" style="gap:24px"><div class="stack-sm" style="max-width:520px"><p class="eyebrow">${h(t('facility_overview'))}</p><h2 style="margin:0">${h(pick(s, 'tagline'))}</h2><p class="muted" style="margin:0">${h(t('overview_text'))}</p></div>
    <div class="stat-strip"><div class="s"><b data-count="${acts.filter((a) => a.active).length}">0</b><span>${h(t('sports'))}</span></div><div class="s"><b data-count="${units}">0</b><span>${h(t('bookable_areas'))}</span></div><div class="s"><b data-count="21">0</b><span>${h(t('hours_a_day'))}</span></div><div class="s"><b data-count="7">0</b><span>${h(t('days_a_week'))}</span></div></div></div>`;
  counters($('#overview'));

  // ---------------------------------------------------------------- offers & loyalty tiers (from the owner's AI Studio site)
  function paintOffers(d) {
    const offers = d.offers || [];
    const box = $('#offers');
    if (!offers.length && !d.loyalty) return;
    box.hidden = false;
    $('#offerList').innerHTML = offers.map((o) => `<article class="card offer reveal"><div class="row between"><span class="offer-val">${o.value_type === 'percent' ? h(digits(o.value)) + '%' : h(money(o.value))} <small>${h(t('off'))}</small></span>${NX7.sampleTag(o.is_sample)}</div>
      <p class="offer-desc">${h(o.description || '')}</p><div class="row between"><button class="code-pill" type="button" data-copy="${h(o.code)}" aria-label="${h(t('copy_code'))}: ${h(o.code)}">${svg('copy')}<b class="num">${h(o.code)}</b></button>
      <span class="small muted">${o.valid_to ? h(t('valid_until', { d: fmtDay(o.valid_to, { noDow: true, year: true }) })) : ''}${o.min_amount ? ' · ' + h(t('min_spend', { a: money(o.min_amount) })) : ''}</span></div></article>`).join('');
    $('#offerList').hidden = !offers.length;
    if (d.loyalty) {
      const lb = $('#loyaltyBand'); lb.hidden = false;
      lb.innerHTML = `<div class="stack-sm"><p class="eyebrow">${h(t('loyalty_eyebrow'))}</p><h3 style="font-size:var(--fs-h3)">${h(t('loyalty_title'))}</h3><p class="muted" style="margin:0">${h(t('loyalty_lead', { n: digits(d.loyalty.per_100) }))}</p></div>
        <div class="tiers">${d.loyalty.tiers.map((x) => `<div class="tier tier-${h(x.code)}"><span class="tier-badge">${svg('crown')}</span><b>${h(pick(x, 'name'))}</b><small class="muted">${h(t('tier_from', { n: digits(x.min) }))}</small><span class="small">${h(pick(x, 'perk') || '')}</span></div>`).join('')}</div>`;
    }
    $('#offerList').addEventListener('click', async (e) => { const b = e.target.closest('[data-copy]'); if (!b) return; try { await navigator.clipboard.writeText(b.dataset.copy); } catch { /* clipboard blocked */ } NX7.notify.bubble(t('code_copied') + ': ' + b.dataset.copy); });
    reveal();
  }

  // ---------------------------------------------------------------- facility cards (+ next free slot)
  // Popular sports strip (tall photo tiles straight into booking).
  const homeActs = acts.filter((a) => a.show_home !== false); // v8.19 admin "Show on home page"
  $('#sportStrip').innerHTML = homeActs.map((a) => `<a class="sport-tile" data-tone="${h(a.code)}" href="${a.active ? `/book.html?activity=${a.code}` : `/facility.html?code=${a.code}`}">${picture('activity-' + a.code, { fallback: a.code, sizes: '(max-width: 700px) 45vw, 16vw' })}
    <span class="st-name">${h(pick(a, 'name'))}</span><span class="st-from">${h(NX7.fromText(a))}</span>${a.active ? `<span class="st-next" data-next="${h(a.code)}"></span>` : `<span class="st-next">${h(NX7.facState(a)[1])}</span>`}</a>`).join('') + NX7.foodTile();
  // Colourful sports band (slow marquee; speeds up and leans with scroll when motion is on).
  const mqItems = acts.map((a, i) => `<span class="mq-item c${i % 6}">${h(pick(a, 'name'))}</span><span class="mq-dot">✦</span>`).join('');
  $('#mq').innerHTML = `<div class="mq-run">${mqItems}</div><div class="mq-run">${mqItems}</div>`;
  reveal();
  driftStrip($('#sportStrip'), $('#stripPause'));
  for (const a of homeActs.filter((x) => x.active)) {
    api.get('/api/public/next-free?activity=' + a.code).then((n) => {
      // every copy of the tile (the moving strip repeats the tiles once for a seamless loop)
      $$(`[data-next="${a.code}"]`).forEach((el) => {
        el.textContent = n ? (n.date === inf.today ? t('free_today_at', { t: NX7.fmtTime(n.start_at) }) : t('free_day_at', { d: NX7.dayParts(n.date, inf.today).top, t: NX7.fmtTime(n.start_at) })) : t('fully_booked_week');
        if (n) el.classList.add('accent');
      });
    }).catch(() => $$(`[data-next="${a.code}"]`).forEach((el) => el.remove()));
  }

  // v8.21 "Book by sport" cards glide continuously, like the sports band below them. The tiles are repeated once (the copy
  // is hidden from screen readers and the keyboard) so the loop has no seam. The strip stays a normal swipeable row:
  // a finger, the mouse or keyboard focus on it holds the movement (2.5 s after a touch ends it carries on from there).
  // Pause button (moving content must be stoppable); no movement with "Reduce animations" / reduced-motion.
  function driftStrip(strip, btn) {
    if (!strip || !btn || strip.dataset.drift) return;
    const reduced = () => document.documentElement.dataset.motion === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced()) return;
    const tiles = [...strip.children];
    if (tiles.length < 3) return;
    const addCopy = () => {
      for (const el of tiles) {
        const c = el.cloneNode(true);
        c.setAttribute('aria-hidden', 'true'); c.setAttribute('tabindex', '-1'); c.inert = true; c.classList.add('st-copy');
        c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
        strip.append(c);
      }
    };
    strip.dataset.drift = '1'; strip.classList.add('drifting');
    addCopy();
    const loopW = () => strip.querySelector('.st-copy').offsetLeft - tiles[0].offsetLeft;
    // enough copies that the strip can always scroll one full loop past its own width (wide screens need more than one)
    const fill = () => { for (let i = 0; i < 4 && loopW() > 0 && strip.scrollWidth - strip.clientWidth < loopW() + 8; i++) addCopy(); };
    fill(); NX7.page.on(window, 'resize', fill, { passive: true });
    btn.hidden = false;
    const SPEED = 34; // CSS px per second (about one card every 5 s)
    let x = strip.scrollLeft, last = 0, raf = 0, paused = false, hold = 0, inView = true;
    const moving = () => strip.isConnected && !paused && !hold && inView && !document.hidden && !reduced();
    const frame = (now) => {
      raf = 0;
      if (!moving()) { last = 0; return; }
      const dt = last ? Math.min(64, now - last) : 16; last = now;
      const W = loopW();
      x += (SPEED * dt) / 1000;
      if (W > 0 && x >= W) x -= W;
      strip.scrollLeft = x;
      raf = requestAnimationFrame(frame);
    };
    const go = () => { if (!raf && moving()) { x = strip.scrollLeft; raf = requestAnimationFrame(frame); } };
    let holdTimer = 0;
    const holdOn = () => { clearTimeout(holdTimer); hold = 1; };
    const holdOff = (ms = 0) => { clearTimeout(holdTimer); holdTimer = setTimeout(() => { hold = 0; go(); }, ms); };
    strip.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') holdOn(); });
    strip.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') holdOff(300); });
    strip.addEventListener('touchstart', holdOn, { passive: true });
    strip.addEventListener('touchend', () => holdOff(2500), { passive: true });
    strip.addEventListener('touchcancel', () => holdOff(2500), { passive: true });
    strip.addEventListener('wheel', () => { holdOn(); holdOff(2500); }, { passive: true });
    strip.addEventListener('focusin', holdOn);
    strip.addEventListener('focusout', () => { if (!strip.contains(document.activeElement)) holdOff(300); });
    strip.addEventListener('scroll', () => {
      // our own steps land within a pixel of x; anything else is the visitor (swipe, wheel, keyboard): follow it, and keep
      // the loop seamless at both ends (the copies look the same, so the jump is invisible)
      if (Math.abs(strip.scrollLeft - x) <= 2) return;
      const W = loopW();
      if (W > 0 && strip.scrollLeft >= W) strip.scrollLeft -= W;
      else if (W > 0 && strip.scrollLeft <= 0) strip.scrollLeft += W;
      x = strip.scrollLeft;
    }, { passive: true });
    btn.addEventListener('click', () => {
      paused = !paused;
      btn.innerHTML = svg(paused ? 'play' : 'pause');
      btn.setAttribute('aria-label', t(paused ? 'play_cards' : 'pause_cards'));
      btn.setAttribute('aria-pressed', String(paused));
      go();
    });
    NX7.page.observe(new IntersectionObserver((es) => { inView = es.some((e) => e.isIntersecting); go(); })).observe(strip);
    NX7.page.on(document, 'visibilitychange', go);
    go();
  }

  // ---------------------------------------------------------------- featured services
  const SV = [['bolt', 'svc_floodlit', 'svc_floodlit_d', '/facilities.html'], ['cal', 'svc_online', 'svc_online_d', '/book.html'], ['repeat', 'svc_recurring', 'svc_recurring_d', '/account/#/recurring'],
    ['trophy', 'svc_tournaments', 'svc_tournaments_d', '/tournaments.html'], ['coffee', 'svc_shop', 'svc_shop_d', '/shop.html'], ['gift', 'svc_loyalty', 'svc_loyalty_d', '/account/#/loyalty']];
  $('#svc').innerHTML = SV.map(([ic, tt, dd, href], i) => `<a class="card card-hover card-link reveal" data-tone="t${i + 1}" href="${href}"><div class="ico-circle" style="margin-bottom:12px">${svg(ic)}</div><h3>${h(t(tt))}</h3><p class="muted" style="margin:0">${h(t(dd))}</p></a>`).join('');
  reveal();

  // ---------------------------------------------------------------- blocks from /public/home
  api.get('/api/public/home').then((d) => {
    paintOffers(d);
    $('#tourList').innerHTML = d.tournaments.length ? d.tournaments.map((x) => `<a class="card card-hover card-link reveal" data-tone="${h(x.sport)}" href="/tournament.html?code=${h(x.code)}"><div class="row between"><span class="ico-circle">${actIcon(x.sport)}</span>${badge(x.event_state || x.status)}</div>
      <h3 style="margin-top:12px">${h(pick(x, 'name'))} ${sampleTag(x.is_sample)}</h3><p class="muted small">${h(fmtDay(x.start_date, { noDow: true }))} – ${h(fmtDay(x.end_date, { noDow: true, year: true }))}</p>
      <div class="row"><span class="chip">${svg('users')} ${h(digits(x.teams))}${x.max_teams == null ? '' : '/' + h(digits(x.max_teams))} ${h(t('teams'))}</span><span class="chip">${svg('ticket')} ${h(x.registration_fee ? money(x.registration_fee) : t('free'))}</span>${x.prize_money ? `<span class="chip accent">${svg('trophy')} ${h(money(x.prize_money))}</span>` : ''}</div></a>`).join('')
      : emptyState({ icon: 'trophy', title: t('no_tournaments'), text: t('no_tournaments_d') });
    $('#prodList').innerHTML = d.products.length ? d.products.map((p) => prodCard(p)).join('') : emptyState({ icon: 'coffee', title: t('no_products'), text: t('no_products_d'), action: `<a class="btn btn-glass" href="/shop.html">${h(t('view_menu'))}</a>` });
    $('#reqList').innerHTML = d.requests.length ? d.requests.slice(0, 3).map((r) => `<a class="card pad-sm card-hover card-link" href="/community.html"><div class="row between"><span class="row nowrap">${actIcon(r.sport)} <b>${h(t('needs_players', { n: digits(r.spots_left) }))}</b></span><span class="chip">${h(fmtDay(r.play_date, { noDow: true }))} · ${h(r.play_time)}</span></div></a>`).join('')
      : `<p class="muted">${h(t('no_requests'))}</p>`;
    reveal();
  }).catch(() => { $('#tourList').innerHTML = ''; $('#prodList').innerHTML = ''; });
  function prodCard(p) {
    return `<div class="card pad-sm prod-card reveal"><div class="media ${p.availability === 'sold_out' ? 'sold' : ''}" data-label="${h(t('s_sold_out'))}">${p.image ? `<img src="${h(p.image)}" alt="${h(pick(p, 'name'))}" loading="lazy" width="480" height="480">${p.image.startsWith('/assets/menu/') && NX7.settingsNow().photos_are_stock === true ? `<span class="photo-tag">${h(t('stock_photo'))}</span>` : ''}` : NX7.productArt(p)}</div>
      <div class="row between" style="margin-top:10px"><b>${h(pick(p, 'name'))}</b>${((pp) => `<span class="price-big ${pp.state}">${h(pp.text)}</span>`)(NX7.productPrice(p))}</div><div class="row between"><span class="muted small">${h(pick(p, 'category'))}</span>${badge(p.availability)}</div></div>`;
  }

  // ---------------------------------------------------------------- reviews (real only; hidden below the minimum)
  api.get('/api/public/reviews').then((r) => {
    if (!r.enough) return;
    $('#reviews').hidden = false;
    $('#reviewBox').innerHTML = `<div class="row between"><div><p class="eyebrow">${h(t('reviews'))}</p><h2 style="margin:0">${h(digits(r.average))} ${svg('star')}</h2><p class="muted">${h(t('reviews_from', { n: digits(r.count) }))}</p></div>
      <div class="grid g3" style="flex:1">${(r.items || []).slice(0, 3).map((x) => `<div class="card pad-sm"><b>${'★'.repeat(x.rating)}</b><p class="small">${h(x.comment || '')}</p><span class="muted small">${h(x.name || '')}</span></div>`).join('')}</div></div>`;
  }).catch(() => {});

  // ---------------------------------------------------------------- contact & map
  $('#contactBox').innerHTML = `<ul class="list">
    <li><span class="ico-circle">${svg('pin')}</span><div><b>${h(t('address'))}</b><div class="muted">${NX7.venueAddress(s)}</div></div></li>
    <li><span class="ico-circle">${svg('clock')}</span><div><b>${h(t('opening_hours'))}</b><div class="muted">${h(t('hours_line'))}</div></div></li>
    <li><span class="ico-circle">${svg('phone')}</span><div><b>${h(t('phone'))}</b><div class="muted">${s.business_phone ? `<a href="tel:${h(s.business_phone)}">${h(s.business_phone)}</a>` : h(t('phone_not_set'))}</div></div></li>
    ${s.whatsapp_number ? `<li><span class="ico-circle">${svg('wa')}</span><div><b>WhatsApp</b><div><a href="${h(NX7.waLink(s.whatsapp_number))}" target="_blank" rel="noopener">${h(s.whatsapp_number)}</a></div></div></li>` : ''}</ul>
    <div class="row">${NX7.mapButtons()}<a class="btn btn-glass" href="/about.html">${h(t('more_info'))}</a></div>`;
  $('#mapBox').innerHTML = NX7.mapEmbed() || `<div class="media wide">${picture('section-location', { fallback: 'swimming' })}</div>`;

  // ---------------------------------------------------------------- arena gallery + live facility snapshots (v8.18)
  {
    const acts = (inf && inf.activities ? inf.activities : []).filter((a) => a.active !== false);
    const slots = acts.map((a) => ({ slot: `gallery-${a.code}-1`, code: a.code, name: pick(a, 'name') }));
    const gal = $('#galBody');
    const photoDate = (slot) => { const m = NX7.photoInfo(slot); return m && !m.placeholder && m.v ? ` <small class="photo-date">${h(t('latest_photo', { d: NX7.fmtDate(m.v) }))}</small>` : ''; };
    const paintGal = (i) => {
      if (!slots.length) { gal.innerHTML = ''; return; }
      const f = slots[i];
      gal.innerHTML = `<a class="gal-feature" href="/facility.html?code=${encodeURIComponent(f.code)}">${picture(f.slot, { fallback: f.code, sizes: '(max-width: 900px) 100vw, 46vw', alt: '' })}<span class="live-cap"><b>${h(f.name)}</b>${photoDate(f.slot)}</span></a>
        <div class="live-thumbs">${slots.map((x, j) => `<button class="live-thumb${j === i ? ' on' : ''}" type="button" data-gal="${j}" aria-label="${h(x.name)}" aria-pressed="${j === i}">${picture(x.slot, { fallback: x.code, sizes: '96px', alt: '' })}</button>`).join('')}</div>`;
    };
    paintGal(0);
    gal.addEventListener('click', (e) => { const b = e.target.closest('[data-gal]'); if (b) paintGal(+b.dataset.gal); });
    if (window.NX7Live) window.NX7Live.mount($('#liveSnap'), inf);
  }

  // onboarding on first visit (or ?intro=1)
  if (NX7.qs('intro') === '1') NX7.onboarding(true); // v8.20: optional, never in front of booking on a first visit
})();
