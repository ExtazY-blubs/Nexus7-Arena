/* Booking flow (Blueprint §9.1): facility → date → time slot → resource → details → summary → confirm.
   Prices always come from the server quote; the slot is re-checked by the server when the booking is created
   (one reservation mechanism). Guests verify their mobile with a one-time code first (§8). */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, money, pick, actIcon, fmtDay, fmtTime, fmtMinute, digits, qs, picture, toast } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('section-booking', { sizes: '100vw', fallback: 'football' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('book_now'))}</span></nav>
    <h1>${h(t('book_title'))}</h1><p class="lead">${h(t('book_lead'))}</p></div></header>
    <section class="band tight"><div class="wrap split"><div class="stack">
      <ol class="steps" id="steps"><li>${h(t('step_facility'))}</li><li>${h(t('step_date'))}</li><li>${h(t('step_time'))}</li><li>${h(t('step_details'))}</li><li>${h(t('step_confirm'))}</li></ol>
      <div class="card"><h2 class="h3" style="font-size:var(--fs-h3)">1 · ${h(t('choose_facility'))}</h2><div class="grid g3" id="acts" role="radiogroup" aria-label="${h(t('choose_facility'))}" style="margin-top:12px"></div></div>
      <div class="card" id="dateCard" hidden><h2 style="font-size:var(--fs-h3)">2 · ${h(t('choose_date'))}</h2><div id="dateWarn"></div><div class="days" id="days" role="group" aria-label="${h(t('choose_date'))}"></div><p class="small muted" id="dayNote"></p></div>
      <div class="card" id="timeCard" hidden><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">3 · ${h(t('choose_time'))}</h2><div class="legend"><span><i class="l-open"></i>${h(t('slot_open'))}</span><span><i class="l-sel"></i>${h(t('selected'))}</span><span><i class="l-booked"></i>${h(t('slot_booked'))}</span><span>● ${h(t('peak'))}</span></div></div>
        <div id="slots" style="margin-top:12px"></div>
        <div class="row between" style="margin-top:16px" id="durRow" hidden><span class="label">${h(t('duration'))}<small class="muted" id="durNote" hidden style="display:block;font-weight:400"></small></span><div class="stepper"><button type="button" id="dMinus" aria-label="${h(t('shorter'))}">−</button><output id="dOut" aria-live="polite"></output><button type="button" id="dPlus" aria-label="${h(t('longer'))}">+</button></div></div>
        <div id="unitBox" style="margin-top:16px"></div></div>
      <div class="card" id="detailCard" hidden><h2 style="font-size:var(--fs-h3)">4 · ${h(t('your_details'))}</h2><div id="who"></div>
        <form id="extra" class="form-grid" style="margin-top:12px" novalidate>
          <div class="field" id="playersField"><label for="players">${h(t('players_optional'))}</label><input id="players" name="players" type="number" min="1" max="100" inputmode="numeric"></div>
          <div class="field"><label for="coupon">${h(t('coupon_code'))}</label><div class="row nowrap"><input id="coupon" name="coupon_code" class="input" autocomplete="off" style="text-transform:uppercase"><button class="btn btn-glass" type="button" id="applyCoupon">${h(t('apply'))}</button></div><span class="hint" id="couponMsg"></span></div>
          <div class="field" id="pointsField" hidden><label for="points">${h(t('use_points'))}</label><input id="points" name="points" type="number" min="0" inputmode="numeric"><span class="hint" id="pointsHint"></span></div>
          <div class="field full"><label for="note">${h(t('note_optional'))}</label><textarea id="note" name="note" maxlength="500" class="input" placeholder="${h(t('note_ph'))}"></textarea></div>
        </form></div>
    </div><div class="side-col"><div class="card summary" id="summary"><h2 style="font-size:var(--fs-h3)">${h(t('booking_summary'))}</h2><div id="cart" class="cart" hidden></div><div id="sumBody"><p class="muted">${h(t('summary_empty'))}</p></div>
      <div id="agentBox"></div>
      <button class="btn btn-primary btn-lg btn-block" type="button" id="confirm" disabled style="margin-top:12px">${svg('check')} ${h(t('confirm_booking'))}</button>
      <button class="btn btn-glass btn-block" type="button" id="addSlot" disabled style="margin-top:8px">${svg('plus') || '＋'} ${h(t('add_another_slot'))}</button><p class="small muted" style="margin-top:10px" id="holdNote"></p>
      <a class="btn btn-ghost btn-block" href="/account/#/recurring/new">${svg('repeat')} ${h(t('need_recurring'))}</a></div></div></div></section>
    <div class="bookbar" id="bookbar"><div><b id="bbTotal"></b><div class="small muted" id="bbSub"></div></div><button class="btn btn-primary" type="button" id="bbGo">${h(t('confirm'))} ${svg('arrow')}</button></div>`;

  const r = await NX7.shell();
  if (!r.info) return;
  const inf = r.info, s = inf.settings, me = r.me.customer;
  const st = { act: null, date: null, minute: null, dur: 60, unit: null, qty: 1, av: null, quote: null, coupon: '' };
  $('#holdNote').textContent = t('hold_note', { n: digits(s.pending_hold_minutes) });
  // v7.0 basket: several slots (any game, any day) in one go. Kept for this tab, so it survives logging in.
  const CART_KEY = 'nx7_cart';
  let cart = []; try { cart = JSON.parse(sessionStorage.getItem(CART_KEY) || '[]').slice(0, 24); } catch { cart = []; }
  const saveCart = () => { try { sessionStorage.setItem(CART_KEY, JSON.stringify(cart)); } catch { /* private mode */ } };
  let agentCt = null, chk = null, chkTimer = null;
  const LIMIT = +s.agent_slot_threshold || 3;

  // ------------------------------------------------ step 1: facility
  $('#acts').innerHTML = inf.activities.map((a) => `<button type="button" class="unit card-hover" aria-pressed="false" data-a="${a.code}" ${a.active ? '' : 'disabled'} style="display:flex;gap:12px;align-items:center">
    <span class="ico-circle">${actIcon(a.code)}</span><span><b>${h(pick(a, 'name'))}</b><br><small class="muted">${a.active ? h(NX7.fromText(a, s)) : h(NX7.facState(a)[1])}</small></span></button>`).join('');
  $('#acts').addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) pickAct(b.dataset.a); });

  async function pickAct(code, keep = {}) {
    st.act = inf.activities.find((a) => a.code === code);
    $$('#acts [data-a]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.a === code)));
    st.minute = keep.minute ?? null; st.unit = null; st.dur = st.act.min_minutes; st.quote = null;
    $('#dateCard').hidden = false; steps(2);
    $('#playersField').hidden = st.act.unit_mode === 'capacity';
    // A game with a set number of players (8-Ball Pool: 2, 3 or 4) shows a choice instead of a free number.
    if (st.act.players_min) {
      const opts = []; for (let n = st.act.players_min; n <= (st.act.players_max || st.act.players_min); n++) opts.push(n);
      $('#playersField').innerHTML = `<label for="players">${h(t('players'))}</label><select id="players" name="players" class="input">${opts.map((n) => `<option value="${n}">${h(t('n_players', { n: digits(n) }))}</option>`).join('')}</select>`;
    } else $('#playersField').innerHTML = `<label for="players">${h(t('players_optional'))}</label><input id="players" name="players" type="number" min="1" max="100" inputmode="numeric">`;
    $('#players').addEventListener('change', () => summary());
    // v8.27 a date handed over (Availability link, calendar, saved draft) is checked by the server for that exact day — it is
    // kept even beyond the first 31 days, and never silently swapped for another date: if it can't be booked we say why.
    const want = keep.date || null;
    const d = await api.get('/api/public/days?activity=' + code + (want ? '&date=' + encodeURIComponent(want) : ''));
    st.days = d.days; $('#dateWarn').innerHTML = '';
    const rq = d.requested;
    if (want && rq && rq.ok) st.date = want;
    else if (want) {
      const fd = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(x || '') ? NX7.dayLabel(x, inf.today) : String(x).slice(0, 20));
      const reason = rq ? rq.reason : 'closed';
      const why = reason === 'closed' && rq?.holiday ? ` (${pick(rq.holiday, 'name')})` : '';
      $('#dateWarn').innerHTML = `<p class="note warn" role="alert" style="margin:0 0 10px">${svg('info')} ${h(t('date_reason_' + reason, { d: fd(want), last: NX7.dayLabel(d.last || inf.today, inf.today), n: digits(d.window_days ?? s.booking_window_days), why }))}</p>`;
      st.date = null; st.minute = null; st.av = null;
      paintDays(); $('#timeCard').hidden = true;
      $('#dateCard').scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      return;
    } else st.date = (d.days.find((x) => !x.closed) || d.days[0]).date;
    paintDays(); await loadSlots();
    if (!keep.date) $('#dateCard').scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  }
  function paintDays() {
    $('#days').innerHTML = st.days.map((d) => `<button class="day" type="button" aria-pressed="${d.date === st.date}" data-d="${d.date}" ${d.closed ? 'disabled' : ''}>
      ${d.special || d.holiday ? '<span class="dot" aria-hidden="true"></span>' : ''}<small>${h(NX7.dayParts(d.date, inf.today).top)}</small> <b aria-hidden="true">${h(digits(+d.date.slice(8)))}</b> <small class="dd">${h(NX7.dayParts(d.date, inf.today).sub)}</small>${d.closed ? `<span class="sr-only"> · ${h(t('closed_day'))}</span>` : ''}</button>`).join('');
    const cur = st.days.find((d) => d.date === st.date);
    $('#dayNote').textContent = cur && cur.holiday ? `${pick(cur.holiday, 'name')} · ${t('special_day_pricing_short')}` : cur && cur.special ? t('special_day_pricing_short') : '';
  }
  $('#days').addEventListener('click', async (e) => { const b = e.target.closest('[data-d]'); if (!b || b.disabled) return; $('#dateWarn').innerHTML = ''; st.date = b.dataset.d; st.minute = null; st.quote = null; paintDays(); await loadSlots(); });

  // ------------------------------------------------ step 3: slots + duration + unit
  async function loadSlots() {
    $('#timeCard').hidden = false;
    await NX7.load($('#slots'), async () => {
      st.av = await api.get(`/api/public/availability?activity=${st.act.code}&date=${st.date}`);
      paintSlots();
    }, { skel: '<div class="skel" style="height:180px"></div>' });
    summary();
  }
  const slotAt = (m) => st.av.slots.find((x) => x.minute === m);
  const addDay = (d) => new Date(Date.UTC(...d.split('-').map((x, i) => (i === 1 ? x - 1 : +x))) + 86400000).toISOString().slice(0, 10);
  const nextDay = () => { const i = (st.days || []).findIndex((d) => d.date === st.date); const n = (st.days || []).slice(i + 1).find((d) => !d.closed); return n ? n.date : null; };
  function rangeOpen(m, dur) { for (let x = m; x < m + dur; x += st.act.slot_minutes) { const s = slotAt(x); if (!s || s.state !== 'open') return false; } return true; }
  function paintSlots() {
    if (st.av.closed) { $('#slots').innerHTML = NX7.emptyState({ icon: 'ban', title: t('closed_day'), text: st.av.closed }); return; }
    if (!st.av.price_set) { $('#slots').innerHTML = `<p class="note warn">${svg('info')} ${h(t('price_not_set_long'))}</p>`; return; }
    const groups = [['morning', 0, 12 * 60], ['afternoon', 12 * 60, 17 * 60], ['evening', 17 * 60, 24 * 60], ['late_night', 24 * 60, 30 * 60]];
    const free = st.av.slots.filter((x) => x.state === 'open').length;
    // v8.20: past times are folded away (one tap shows them), so today's list starts at the next free time; period chips jump.
    const past = st.av.slots.filter((x) => x.state === 'past').length, showPast = !!st.showPast;
    const vis = (x) => showPast || x.state !== 'past';
    const per = groups.map(([k, a, b]) => [k, st.av.slots.filter((x) => x.minute >= a && x.minute < b && vis(x))]).filter(([, l]) => l.length);
    const dl = NX7.dayLabel(st.date, inf.today);
    const nav = free && per.length > 1 ? `<div class="period-nav row" aria-label="${h(t('jump_to'))}">${per.map(([k, l]) => `<a class="chip" href="#pg-${k}">${h(t('tod_' + k))} <small>${h(digits(l.filter((x) => x.state === 'open').length))}</small></a>`).join('')}</div>` : '';
    const pastBtn = past ? `<button type="button" class="linkbtn small past-toggle" id="pastToggle" aria-expanded="${showPast}">${h(showPast ? t('hide_past') : t('show_past', { n: digits(past) }))}</button>` : '';
    $('#slots').innerHTML = free ? nav + pastBtn + per.map(([k, list]) => {
      return `<div class="slot-group" id="pg-${k}"><h3 class="group-title">${h(t('tod_' + k))}${k === 'late_night' ? ` <small class="muted">${h(t('after_midnight_note', { d: NX7.dayLabel(addDay(st.date), inf.today) }))}</small>` : ''}</h3><div class="slots" role="radiogroup" aria-label="${h(t('tod_' + k))}">${list.map((x) => {
        const inR = st.minute != null && x.minute > st.minute && x.minute < st.minute + st.dur;
        const cls = [x.state !== 'open' ? x.state : '', x.minute === st.minute ? 'sel' : '', inR ? 'in-range' : ''].join(' ');
        const sub = x.state === 'open' ? (st.act.unit_mode === 'one_unit' && x.total_units > 1 ? t('n_of_m_free', { n: digits(x.free_units), m: digits(x.total_units) }) : st.act.unit_mode === 'capacity' ? t('spots_left', { n: digits(x.free_capacity) }) : money(x.price)) : t('slot_' + x.state);
        const name = [`${fmtTime(x.start_at)} ${sub}${x.peak ? ' ' + t('peak') : ''}`, x.minute >= 1440 ? NX7.dayLabel(addDay(st.date), inf.today) : dl, x.minute === st.minute ? t('selected') : ''].filter(Boolean).join(', ');
        return `<button type="button" class="slot ${cls}" role="radio" aria-checked="${x.minute === st.minute}" aria-label="${h(name)}" data-m="${x.minute}" ${x.state !== 'open' ? 'disabled' : ''}><b>${h(fmtTime(x.start_at))}</b><small>${h(sub)}</small>${x.peak ? `<span class="pk" aria-hidden="true">${h(t('peak'))}</span>` : ''}${x.floodlit ? '' : ''}</button>`;
      }).join('')}</div></div>`;
    }).join('') : NX7.emptyState({ icon: 'cal', title: t('no_slots_day'), text: t('no_slots_day_d'), action: nextDay() ? `<button class="btn btn-primary" type="button" data-nextday="${nextDay()}">${h(t('try_day', { d: NX7.dayLabel(nextDay(), inf.today) }))}</button>` : '' });
    $('#pastToggle')?.addEventListener('click', () => { st.showPast = !st.showPast; paintSlots(); $('#pastToggle')?.focus(); });
    $('[data-nextday]', $('#slots'))?.addEventListener('click', async (e) => { st.date = e.currentTarget.dataset.nextday; st.minute = null; st.quote = null; paintDays(); await loadSlots(); });
    $('#durRow').hidden = st.minute == null;
    $('#dOut').textContent = st.dur < 60 ? t('n_minutes', { n: digits(st.dur) }) : digits(st.dur / 60) + ' ' + t(st.dur === 60 ? 'hour' : 'hours');
    const fixed = st.act.min_minutes === st.act.max_minutes;
    $('#dMinus').hidden = fixed; $('#dPlus').hidden = fixed;
    $('#durNote').hidden = !fixed; $('#durNote').textContent = fixed ? t('fixed_session', { n: digits(st.act.min_minutes) }) : '';
    paintUnits();
  }
  $('#slots').addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]'); if (!b || b.disabled) return;
    const m = +b.dataset.m;
    st.minute = m;
    while (st.dur > st.act.min_minutes && !rangeOpen(m, st.dur)) st.dur -= st.act.slot_minutes;
    if (!rangeOpen(m, st.dur)) { toast(t('need_consecutive'), 'err'); st.minute = null; }
    st.unit = null; paintSlots(); steps(3); requote();
  });
  $('#dMinus').addEventListener('click', () => { if (st.dur > st.act.min_minutes) { st.dur -= st.act.slot_minutes; paintSlots(); requote(); } });
  $('#dPlus').addEventListener('click', () => { const n = st.dur + st.act.slot_minutes; if (n <= st.act.max_minutes && rangeOpen(st.minute, n)) { st.dur = n; paintSlots(); requote(); } else toast(n > st.act.max_minutes ? t('max_duration', { n: digits(st.act.max_minutes / 60) }) : t('next_slot_taken'), 'err'); });

  function paintUnits() {
    const box = $('#unitBox');
    if (st.minute == null) { box.innerHTML = ''; return; }
    if (st.act.unit_mode === 'one_unit' && st.act.units.length > 1) {
      // Free in every slot of the range?
      const free = (code) => { for (let x = st.minute; x < st.minute + st.dur; x += st.act.slot_minutes) { const u = (slotAt(x).units || []).find((y) => y.code === code); if (!u || !u.free) return false; } return true; };
      box.innerHTML = `<p class="label">${h(t('choose_resource'))}</p><div class="units" role="radiogroup"><button type="button" class="unit" aria-pressed="${!st.unit}" data-u="">${svg('spark')} <b>${h(t('any_free'))}</b><br><small class="muted">${h(t('auto_assign'))}</small></button>${st.act.units.map((u) => `<button type="button" class="unit" aria-pressed="${st.unit === u.code}" data-u="${u.code}" ${free(u.code) ? '' : 'disabled'}><b>${h(pick(u, 'name'))}</b><br><small class="muted">${h(free(u.code) ? t('free') : t('taken'))}</small></button>`).join('')}</div>`;
    } else if (st.act.unit_mode === 'capacity' && s.swimming_mode === 'per_person') {
      const maxCap = Math.min(...Array.from({ length: st.dur / st.act.slot_minutes }, (_, i) => slotAt(st.minute + i * st.act.slot_minutes).free_capacity));
      st.qty = Math.min(st.qty, maxCap) || 1;
      box.innerHTML = `<div class="row between"><span class="label">${h(t('swimmers'))} <small class="muted">(${h(t('spots_left', { n: digits(maxCap) }))})</small></span><div class="stepper"><button type="button" data-q="-1" aria-label="${h(t('fewer'))}">−</button><output>${h(digits(st.qty))}</output><button type="button" data-q="1" aria-label="${h(t('more'))}">+</button></div></div><p class="small muted">${h(t(pick(st.act, 'booking_mode') === 'individual' ? 'individual_booking' : 'group_or_individual'))}</p>`;
      box.dataset.max = maxCap;
    } else if (st.act.unit_mode === 'full_turf') {
      box.innerHTML = `<p class="note">${svg('info')} ${h(t('full_turf_note'))}</p>`;
    } else box.innerHTML = '';
  }
  $('#unitBox').addEventListener('click', (e) => {
    const u = e.target.closest('[data-u]'); if (u && !u.disabled) { st.unit = u.dataset.u || null; paintUnits(); requote(); return; }
    const q = e.target.closest('[data-q]'); if (q) { const max = +$('#unitBox').dataset.max || 1; st.qty = Math.max(1, Math.min(max, st.qty + +q.dataset.q)); paintUnits(); requote(); }
  });

  // ------------------------------------------------ match team (v6.0): friends added here can see the booking (not payments)
  const team = new Set();
  async function paintTeam() {
    const box = $('#teamBox'); if (!box) return;
    let d; try { d = await api.get('/api/me/friends'); } catch { box.innerHTML = ''; return; }
    if (!d.friends.length) { box.innerHTML = `<p class="small muted" style="margin:12px 0 0">${svg('users')} ${h(t('match_team'))}: <a href="/community.html#find">${h(t('tab_find'))}</a></p>`; return; }
    box.innerHTML = `<fieldset class="field" style="border:0;padding:0;margin:14px 0 0"><legend class="label">${svg('users')} ${h(t('match_team'))}</legend><div class="team-pick">${d.friends.map((f) => `<button type="button" class="chip${team.has(f.id) ? ' on' : ''}" data-team="${f.id}" aria-pressed="${team.has(f.id)}"><span class="avatar sm">${f.photo ? `<img src="${h(f.photo)}" alt="">` : h(f.name[0])}</span>${h(f.name)}</button>`).join('')}</div><span class="hint">${h(t('match_team_hint'))}</span></fieldset>`;
  }
  $('#who').addEventListener('click', (e) => {
    const b = e.target.closest('[data-team]'); if (!b) return;
    const id = +b.dataset.team; if (team.has(id)) team.delete(id); else team.add(id);
    b.classList.toggle('on', team.has(id)); b.setAttribute('aria-pressed', String(team.has(id)));
  });

  // ------------------------------------------------ step 4: who is booking
  async function paintWho() {
    const g = r.me.guest_verified_mobile || r.me.guest_quick_mobile;
    if (me) { $('#who').innerHTML = `<div class="row"><span class="avatar">${me.photo ? `<img src="${h(me.photo)}" alt="">` : h(me.full_name[0])}</span><div><b>${h(me.full_name)}</b><div class="muted small">${h(me.mobile)} · ${h(me.customer_code)}</div></div></div><div id="teamBox"></div>`; $('#pointsField').hidden = !s.loyalty_enabled; paintTeam(); return; }
    if (g) { $('#who').innerHTML = `<div class="note ok">${svg('check')} ${h(t(r.me.guest_verified_mobile ? 'guest_verified_as' : 'guest_as', { m: g }))}</div><div class="form-grid" style="margin-top:12px"><div class="field"><label for="gname">${h(t('full_name'))}</label><input id="gname" class="input" autocomplete="name" required></div><div class="field"><label for="gemail">${h(t('email_optional'))}</label><input id="gemail" class="input" type="email" autocomplete="email"></div></div>`; return; }
    // v8.20 one primary action: "Continue as guest" (no account) with a secondary "Already a member? Log in".
    $('#who').innerHTML = s.guest_booking_enabled
      ? `<div class="who-choice stack-sm" id="whoChoice"><button class="btn btn-primary btn-lg btn-block" type="button" id="guestBtn">${svg('user')} ${h(t('continue_as_guest'))}</button>
        <p class="small muted" style="margin:0">${h(t(s.guest_needs_code ? 'guest_benefits_code' : 'guest_benefits_picture'))}</p></div>
        <p class="small member-line" style="margin:10px 0 0">${h(t('already_member'))} <a data-login href="${h(loginUrl())}">${h(t('login'))}</a></p><div id="guestBox"></div>`
      : `<a class="btn btn-primary btn-lg btn-block" data-login href="${h(loginUrl())}">${svg('login')} ${h(t('login_to_book'))}</a><p class="small muted" style="margin:8px 0 0">${h(t('login_benefits'))}</p>`;
    $('#guestBtn')?.addEventListener('click', guestFlow);
  }
  const bookQuery = () => (st.act ? `?${new URLSearchParams({ activity: st.act.code, date: st.date || '', minute: st.minute ?? '', dur: st.dur || '', unit: st.unit || '', qty: st.qty || '', players: $('#players') ? $('#players').value || '' : '' })}` : '');
  const loginUrl = () => '/login.html?next=' + encodeURIComponent('/book.html' + bookQuery());
  const guestOK = () => !!(me || r.me.guest_verified_mobile || r.me.guest_quick_mobile);
  /** Name + Bangladesh mobile with permanent labels (Bangla or English names; +880 / 880 / spaces / Bangla digits accepted). */
  const guestFields = () => `<div class="field"><label for="gn">${h(t('full_name'))}</label><input id="gn" name="name" class="input" autocomplete="name" autocapitalize="words" enterkeyhint="next" maxlength="80" required></div>
    <div class="field"><label for="gm">${h(t('mobile'))}</label><input id="gm" name="mobile" class="input" type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="next" placeholder="01712 345678" aria-describedby="gmHint" maxlength="20" required><span class="hint" id="gmHint">${h(t('mobile_hint_bd'))}</span></div>`;
  /** Guest mode chosen: the guest form's button is now the one primary action (summary + book bar step back). */
  function openGuest() { st.guestOpen = true; const c = $('#whoChoice'); if (c) c.hidden = true; summary(); const f = $('#gn'); if (f) { f.scrollIntoView({ block: 'center', behavior: NX7.reducedMotion() ? 'auto' : 'smooth' }); f.focus({ preventScroll: true }); } }
  async function guestFlow() {
    const box = $('#guestBox');
    // No code can be sent yet (Gmail / SMS not connected): continue as a guest with the picture code.
    if (!s.guest_needs_code) {
      box.innerHTML = `<form class="card solid pad-sm stack" id="gForm" novalidate style="margin-top:12px"><div class="form-grid">${guestFields()}</div><div id="gcap"></div>
        <p class="small muted" style="margin:0">${h(t('guest_quick_note'))} <a href="/about.html#contact">${h(t('cant_read_picture'))}</a></p><button class="btn btn-primary btn-lg" type="submit">${svg('arrow')} ${h(t('review_booking'))}</button><p class="form-err" role="alert" hidden></p></form>`;
      openGuest(); fillDraft();
      const cap = await NX7.captcha($('#gcap', box));
      NX7.bindForm($('#gForm'), async (d) => {
        try { await api.post('/api/auth/guest/quick', { ...d, ...cap() }); } catch (e) { cap.reload().catch(() => {}); throw e; }
        r.me.guest_quick_mobile = d.mobile; r.me.guest_name = d.name; st.guestOpen = false;
        await paintWho(); if ($('#gname')) $('#gname').value = d.name; toast(t('guest_ready')); summary();
      });
      return;
    }
    box.innerHTML = `<form class="card solid pad-sm stack" id="gForm" novalidate style="margin-top:12px"><p class="small muted" style="margin:0">${h(t('guest_code_flow'))}</p><div class="form-grid">${guestFields()}
      <div class="field full"><label for="ge">${h(t('gmail_for_code'))}</label><input id="ge" name="email" type="email" class="input" inputmode="email" autocomplete="email" placeholder="name@gmail.com" ${NX7.settingsNow().sms_ready ? '' : 'required'}><span class="hint">${h(t('gmail_code_hint'))}</span></div></div><div id="hc"></div>
      <button class="btn btn-primary btn-lg" type="submit">${svg('mail')} ${h(t('send_code'))}</button><p class="form-err" role="alert" hidden></p></form>`;
    openGuest(); fillDraft();
    const human = await NX7.humanCheck($('#hc', box));
    NX7.bindForm($('#gForm'), async (d) => {
      let out; try { out = await api.post('/api/auth/guest/start', { ...d, ...human() }); } catch (e) { human.reload().catch(() => {}); e.message = `${e.message} ${t('new_question_shown')}`; throw e; }
      box.innerHTML = `<div class="card solid pad-sm stack" style="margin-top:12px"><p>${h(out.via === 'email' ? t('enter_code_emailed', { e: d.email }) : t('enter_code_sent', { m: d.mobile }))}</p>${out.test_code ? `<div class="testcode">${h(t('test_code_label'))} <b>${h(out.test_code)}</b><br><small>${h(t('test_code_note'))}</small></div>` : ''}<div id="otp"></div><p class="form-err" hidden></p><button class="btn btn-primary" type="button" id="vBtn">${h(t('verify'))}</button></div>`;
      const otp = NX7.otpInputs($('#otp', box), () => verify());
      async function verify() {
        try { await api.post('/api/auth/guest/verify', { mobile: d.mobile, name: d.name, code: otp.value() }); r.me.guest_verified_mobile = d.mobile; st.guestOpen = false; await paintWho(); if ($('#gname')) $('#gname').value = d.name; if ($('#gemail') && d.email) $('#gemail').value = d.email; toast(t('mobile_verified')); summary(); }
        catch (e) { NX7.showErr(box, e); otp.clear(); }
      }
      $('#vBtn', box).addEventListener('click', verify); otp.focus();
    });
  }

  // coupon / points
  $('#applyCoupon').addEventListener('click', () => { st.coupon = $('#coupon').value.trim(); requote(); });
  $('#points').addEventListener('change', requote);

  // ------------------------------------------------ quote & summary
  let qTimer = null;
  function requote() {
    clearTimeout(qTimer); st.idem = null; // a changed choice is a new request
    if (st.minute == null) { st.quote = null; summary(); return; }
    qTimer = setTimeout(async () => {
      try {
        try { history.replaceState(history.state, '', '/book.html' + bookQuery()); } catch { /* sandboxed */ }
        st.quote = await NX7.page.guard(api.post('/api/public/quote', { activity: st.act.code, date: st.date, start_minute: st.minute, duration_minutes: st.dur, quantity: st.qty, unit_code: st.unit, coupon_code: st.coupon || undefined, points: +$('#points').value || 0 }));
        $('#couponMsg').textContent = st.coupon ? (st.quote.coupon_error || (st.quote.coupon ? t('coupon_applied') : '')) : '';
        $('#couponMsg').style.color = st.quote.coupon_error ? 'var(--bad)' : 'var(--ok)';
        if (st.quote.loyalty) $('#pointsHint').textContent = t('points_balance', { n: digits(st.quote.loyalty.balance), min: digits(s.loyalty_min_redeem) });
      } catch (e) { st.quote = null; toast(e.message, 'err'); }
      $('#detailCard').hidden = false; steps(4); summary();
    }, 180);
  }
  function currentItem() {
    const q = st.quote;
    if (!q || !q.price_set || st.minute == null) return null;
    return { activity: st.act.code, date: st.date, start_minute: st.minute, duration_minutes: st.dur, unit_code: st.unit, quantity: st.qty,
      players: $('#players')?.value || null, name_en: st.act.name_en, name_bn: st.act.name_bn, date_label: q.date_label, time_label: q.time_label, total: q.total, advance: q.advance };
  }
  const allItems = () => { const c = currentItem(); return c ? [...cart, c] : [...cart]; };
  function perDay(items) { const m = {}; for (const i of items) m[i.date] = (m[i.date] || 0) + 1; return m; }
  function paintCart() {
    const box = $('#cart');
    box.hidden = !cart.length;
    $('#coupon').closest('.field').hidden = cart.length > 0; $('#pointsField').hidden = cart.length > 0 || !$('#pointsHint').textContent;
    if (!cart.length) { box.innerHTML = ''; return; }
    const days = perDay(allItems());
    box.innerHTML = `<div class="cart-h"><span>${h(t('your_slots'))} · ${h(digits(cart.length))}</span><button class="btn btn-ghost btn-sm" type="button" data-clear>${h(t('clear_all'))}</button></div>
      ${cart.map((i, n) => `<div class="cart-item"><span class="ico-circle">${actIcon(i.activity)}</span><div><b>${h(pick(i, 'name'))}</b><div class="small muted">${h(i.date_label)} · <span class="num">${h(i.time_label)}</span></div>
        <div class="cart-day ${days[i.date] > LIMIT ? 'over' : ''}">${h(t('slots_that_day', { n: digits(days[i.date]) }))}</div></div><b class="num">${money(i.total)}</b>
        <button type="button" class="x" data-rm="${n}" aria-label="${h(t('remove'))} ${h(pick(i, 'name'))} ${h(i.time_label)}">${svg('x')}</button></div>`).join('')}`;
  }
  $('#cart').addEventListener('click', (e) => {
    const rm = e.target.closest('[data-rm]');
    if (rm) { cart.splice(+rm.dataset.rm, 1); saveCart(); summary(); return; }
    if (e.target.closest('[data-clear]')) { cart = []; saveCart(); summary(); }
  });
  $('#addSlot').addEventListener('click', () => {
    const c = currentItem(); if (!c) return;
    if (cart.some((i) => i.activity === c.activity && i.date === c.date && i.start_minute < c.start_minute + c.duration_minutes && c.start_minute < i.start_minute + i.duration_minutes && (i.unit_code || '') === (c.unit_code || ''))) { toast(t('slot_in_basket'), 'err'); return; }
    if (cart.length >= 23) { toast(t('basket_full'), 'err'); return; }
    cart.push(c); saveCart();
    st.minute = null; st.quote = null; st.coupon = ''; $('#coupon').value = ''; if ($('#points')) $('#points').value = '';
    paintSlots(); summary();
    toast(t('slot_added'));
    $('#timeCard').scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  });
  // The server counts this customer's existing bookings on those days too (all games).
  function agentCheck() {
    clearTimeout(chkTimer);
    const items = allItems();
    const local = Object.values(perDay(items)).some((n) => n > LIMIT);
    chkTimer = setTimeout(async () => {
      try { chk = (r.me.customer || guestOK()) && items.length ? await NX7.page.guard(api.post('/api/booking-groups/check', { items: items.map((i) => ({ date: i.date })) })) : { needs_agent: local }; }
      catch { chk = { needs_agent: local }; }
      if (chk.needs_agent && !agentCt) { try { agentCt = await api.get('/api/public/agent'); } catch { agentCt = null; } }
      paintAgent();
    }, 200);
    chk = { ...(chk || {}), needs_agent: local || !!chk?.needs_agent && items.length > 0 };
    paintAgent();
  }
  function paintAgent() {
    const need = !!(chk && chk.needs_agent && allItems().length);
    $('#agentBox').innerHTML = need ? NX7.agentCard(agentCt, { threshold: LIMIT }) : '';
    actions();
    $('#holdNote').textContent = need ? t('agent_hold_note', { n: digits(+s.agent_hold_minutes || 120) }) : t('hold_note', { n: digits(s.pending_hold_minutes) });
  }
  function summary() {
    const q = st.quote;
    paintCart();
    const ok = !!(((q && q.price_set) || cart.length) && guestOK());
    $('#addSlot').disabled = !(q && q.price_set && st.minute != null);
    actions();
    if (!q || !q.price_set) {
      $('#sumBody').innerHTML = cart.length ? basketTotals() : `<p class="muted">${h(st.minute == null ? t('summary_empty') : t('price_not_set'))}</p>`;
      if (cart.length) { $('#bbTotal').textContent = t('bb_total', { t: t('n_slots', { n: digits(cart.length) }), a: money(cart.reduce((n, i) => n + i.total, 0)) }); $('#bbSub').textContent = t('bb_split', { a: money(cart.reduce((n, i) => n + i.advance, 0)), d: money(cart.reduce((n, i) => n + i.total - i.advance, 0)) }); $('#bookbar').classList.add('on'); }
      else $('#bookbar').classList.remove('on');
      agentCheck(); return;
    }
    $('#sumBody').innerHTML = `<div class="row nowrap" style="margin-bottom:10px"><span class="ico-circle">${actIcon(st.act.code)}</span><div><b>${h(pick(st.act, 'name'))}</b><div class="small muted">${h(NX7.dayParts(st.date, inf.today).wd)} ${h(q.date_label)} · ${h(q.time_label)}</div>${q.after_midnight ? `<div class="small" style="color:var(--warn)">${h(t('after_midnight_sum', { d: q.date_label, b: NX7.dayLabel(st.date, inf.today) }))}</div>` : ''}</div></div>
      ${(q.segments || []).map((g) => `<div class="sum-row"><span>${h(t('seg_' + g.label))} ${h(g.from)}–${h(g.to)}</span><span class="num">${money(g.amount)}</span></div>`).join('')}
      ${(q.discount_lines || []).map((l) => `<div class="sum-row" style="color:var(--ok)"><span>${h(l.name)}</span><span class="num">−${money(l.amount)}</span></div>`).join('')}
      ${q.charge_per_person && q.quantity > 1 ? `<div class="sum-row"><span>${h(t('n_people', { n: digits(q.quantity) }))}</span><span class="num small muted">${h(t('price_per_person'))}</span></div>` : ''}
      <div class="sum-row total"><span>${h(t('total'))}</span><b class="num">${money(q.total)}</b></div>
      <div class="sum-row"><span>${h(t('advance_now'))}</span><span class="num"><b>${money(q.advance)}</b></span></div><div class="sum-row"><span>${h(t('pay_at_venue'))}</span><span class="num">${money(q.due_after_advance)}</span></div>
      ${st.act.players_min ? `<div class="sum-row"><span>${h(t('players'))}</span><span class="num">${h(digits($('#players').value || st.act.players_min))}</span></div>` : ''}
      ${cart.length ? basketTotals() : ''}
      <p class="small muted" style="margin:8px 0 0"><a href="/rules.html#advance">${h(t('how_advance_works'))}</a> · <a href="/rules.html#cancellation">${h(t('rules_cancel'))}</a></p>`;
    // v8.20 phone summary next to the action: "7:00–8:00 PM · ৳1,800 total" / "৳500 advance · ৳1,300 at venue".
    const items = allItems(), tot = items.reduce((n, i) => n + i.total, 0), adv = items.reduce((n, i) => n + i.advance, 0);
    $('#bbTotal').textContent = items.length > 1 ? t('bb_total', { t: t('n_slots', { n: digits(items.length) }), a: money(tot) }) : t('bb_total', { t: q.time_label, a: money(q.total) });
    $('#bbSub').textContent = t('bb_split', { a: money(items.length > 1 ? adv : q.advance), d: money(items.length > 1 ? tot - adv : q.due_after_advance) });
    $('#bookbar').classList.toggle('on', true);
    if (ok) steps(5);
    actions(); agentCheck();
  }
  /** v8.20 one primary action per state (summary button + phone book bar):
   *  no time yet → disabled "Choose a time"; not identified → "Continue as guest" (or "Log in to book" when guest booking is off);
   *  guest form open → the form's own button is primary, the bar just points to it; ready → "Hold slot for 15 minutes". */
  function actions() {
    const has = !!((st.quote && st.quote.price_set) || cart.length), c = $('#confirm'), bb = $('#bbGo');
    $$('[data-login]').forEach((a) => { a.href = loginUrl(); });
    st.mode = !has ? 'none' : guestOK() ? 'hold' : st.guestOpen ? 'form' : s.guest_booking_enabled ? 'guest' : 'login';
    const need = !!(chk && chk.needs_agent && allItems().length);
    const holdLbl = need ? t('send_to_agent') : allItems().length > 1 ? t('hold_n_slots', { n: digits(allItems().length), m: digits(s.pending_hold_minutes) }) : t('hold_slot', { n: digits(s.pending_hold_minutes) });
    const lbl = { none: [svg('clock'), t('choose_time_first')], hold: [svg(need ? 'phone' : 'lock'), holdLbl], form: [svg('arrow'), t('enter_details')], guest: [svg('user'), t('continue_as_guest')], login: [svg('login'), t('login_to_book')] }[st.mode];
    // Only the step's own button is primary: before "hold", the summary button is hidden and the phone bar points to the step.
    c.innerHTML = `${lbl[0]} ${h(lbl[1])}`; c.disabled = st.mode === 'none'; c.hidden = ['form', 'guest'].includes(st.mode);
    bb.innerHTML = `${h(st.mode === 'hold' ? t('hold_short') : lbl[1])} ${svg('arrow')}`; bb.disabled = st.mode === 'none';
    bb.classList.toggle('btn-primary', st.mode === 'hold' || st.mode === 'login'); bb.classList.toggle('btn-glass', !(st.mode === 'hold' || st.mode === 'login'));
    $('#holdNote').hidden = st.mode !== 'hold' && st.mode !== 'none';
    document.body.classList.toggle('booking-bar-on', $('#bookbar').classList.contains('on')); // one sticky action region
  }
  function basketTotals() {
    const items = allItems();
    return `<div class="divider"></div><div class="sum-row total"><span>${h(t('all_slots_total', { n: digits(items.length) }))}</span><b class="num">${money(items.reduce((n, i) => n + i.total, 0))}</b></div>
      <div class="sum-row"><span>${h(t('advance_now'))}</span><span class="num"><b>${money(items.reduce((n, i) => n + i.advance, 0))}</b></span></div>`;
  }
  function steps(n) { $$('#steps li').forEach((li, i) => { li.classList.toggle('done', i < n - 1); li.classList.toggle('on', i === n - 1); }); }

  async function confirm() {
    if (st.mode === 'none') return;
    if (st.mode === 'form') { const f = $('#gForm'); if (f) { f.scrollIntoView({ block: 'center', behavior: NX7.reducedMotion() ? 'auto' : 'smooth' }); ($('.field.invalid input', f) || $('input:not([type=hidden])', f))?.focus({ preventScroll: true }); } return; }
    if (st.mode === 'guest') { guestFlow(); return; }
    if (!guestOK()) { NX7.go(loginUrl()); return; }
    if (busy) return; busy = true; // repeated taps: one request; retries reuse the same Idempotency-Key (server returns the first hold)
    st.idem = st.idem || `bk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    const btn = $('#confirm'); btn.classList.add('is-loading'); btn.disabled = true; $('#bbGo').disabled = true;
    if (cart.length) {
      try {
        const body = { items: allItems().map(({ activity, date, start_minute, duration_minutes, unit_code, quantity, players }) => ({ activity, date, start_minute, duration_minutes, unit_code, quantity, players })), note: $('#note').value };
        if (!me) { body.name = $('#gname')?.value; body.email = $('#gemail')?.value; }
        const out = await postIdem('/api/booking-groups', body);
        cart = []; saveCart(); dropDraft();
        NX7.confetti();
        NX7.go(`/booking.html?ref=${encodeURIComponent(out.booking.reference)}&new=1`);
      } catch (e) {
        toast(e.message, 'err');
        if (e.code === 'slot_taken') { st.idem = null; await loadSlots(); }
        if (e.data && e.data.fields) NX7.showErr($('#detailCard'), e);
        btn.classList.remove('is-loading'); busy = false; actions();
      }
      return;
    }
    try {
      const body = { activity: st.act.code, date: st.date, start_minute: st.minute, duration_minutes: st.dur, unit_code: st.unit, quantity: st.qty, players: $('#players').value || null, note: $('#note').value, coupon_code: st.coupon || undefined, points: +$('#points').value || 0 };
      if (!me) { body.name = $('#gname')?.value; body.email = $('#gemail')?.value; } else if (team.size) body.team_member_ids = [...team];
      const out = await postIdem('/api/bookings', body);
      dropDraft(); NX7.confetti();
      NX7.go(`/booking.html?ref=${encodeURIComponent(out.booking.reference)}&new=1`);
    } catch (e) {
      toast(e.message, 'err');
      if (e.code === 'slot_taken') { const was = st.minute; st.idem = null; st.minute = null; st.quote = null; await loadSlots(); nearby(was); }
      if (e.data && e.data.fields) NX7.showErr($('#detailCard'), e);
      btn.classList.remove('is-loading'); busy = false; actions();
    }
  }
  let busy = false;
  // Network drop / retry: the same key is sent again, so the server returns the hold it already made (never a second one).
  const postIdem = (url, body) => NX7.api('POST', url, body, { headers: { 'Idempotency-Key': st.idem } });
  /** The chosen time was just taken: your details stay; the nearest free times are offered and re-priced when picked. */
  function nearby(was) {
    if (was == null || !st.av || !st.av.slots) return;
    const near = st.av.slots.filter((x) => x.state === 'open' && rangeOpen(x.minute, st.dur)).sort((a, b) => Math.abs(a.minute - was) - Math.abs(b.minute - was)).slice(0, 3).sort((a, b) => a.minute - b.minute);
    const box = document.createElement('div'); box.className = 'note warn nearby'; box.setAttribute('role', 'alert');
    box.innerHTML = `${svg('info')}<div><b>${h(t('slot_just_taken'))}</b><div>${near.length ? h(t('nearby_times')) : h(t('no_nearby_times'))}</div>${near.length ? `<div class="row" style="margin-top:8px">${near.map((x) => `<button type="button" class="btn btn-sm btn-glass" data-near="${x.minute}">${h(fmtTime(x.start_at))}</button>`).join('')}</div>` : ''}</div>`;
    $('#slots').prepend(box);
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-near]'); if (!b) return; const s2 = $(`#slots [data-m="${b.dataset.near}"]`); if (s2) { s2.click(); s2.scrollIntoView({ block: 'center' }); } });
    $('#timeCard').scrollIntoView({ block: 'start', behavior: NX7.reducedMotion() ? 'auto' : 'smooth' });
  }
  $('#confirm').addEventListener('click', confirm); $('#bbGo').addEventListener('click', confirm);

  // ------------------------------------------------ v8.26 unfinished form: kept while the visitor looks at other pages
  // (this browser tab only; never codes or passwords; cleared after booking and on sign-out / another account)
  const DRAFT_F = ['players', 'coupon', 'note', 'points', 'gname', 'gemail', 'gn', 'gm', 'ge'];
  let finished = false;
  function saveDraft() {
    if (finished) return;
    if (!st.act) { NX7.view.del('book'); return; }
    const f = {}; for (const id of DRAFT_F) { const el = main.querySelector('#' + id); if (el && el.value) f[id] = el.value; }
    NX7.view.set('book', { activity: st.act.code, date: st.date, minute: st.minute, dur: st.dur, unit: st.unit, qty: st.qty, coupon: st.coupon, f, y: Math.round(scrollY) });
  }
  function dropDraft() { finished = true; NX7.view.del('book'); }
  const dr = qs('activity') ? null : NX7.view.get('book', 6 * 3600e3);
  const P = (k) => (dr ? (dr[k] == null ? null : String(dr[k])) : qs(k));
  function fillDraft() { if (!dr || !dr.f) return; for (const [id, v] of Object.entries(dr.f)) { const el = main.querySelector('#' + id); if (el && !el.value) el.value = v; } }
  NX7.page.onLeave(() => { clearTimeout(qTimer); clearTimeout(chkTimer); saveDraft(); });
  NX7.page.on(window, 'pagehide', saveDraft);

  await paintWho();
  const pre = P('activity');
  if (pre && inf.activities.some((a) => a.code === pre && a.active)) {
    await pickAct(pre, { date: P('date'), minute: P('minute') != null && P('minute') !== '' ? +P('minute') : null });
    if (P('players') && $('#players')) $('#players').value = P('players');
    if (P('dur') && +P('dur') >= st.act.min_minutes && +P('dur') <= st.act.max_minutes) st.dur = +P('dur');
    if (P('qty')) st.qty = Math.max(1, +P('qty') || 1);
    if (dr) { fillDraft(); if (dr.coupon) st.coupon = dr.coupon; }
    if (st.minute != null) {
      const m = st.minute, d0 = st.dur; st.minute = null; const b = $(`[data-m="${m}"]`);
      if (b && !b.disabled) { b.click(); if (d0 > st.dur && rangeOpen(m, d0)) st.dur = d0; }
      else if (b || m != null) { const n = document.createElement('p'); n.className = 'note warn'; n.setAttribute('role', 'status'); n.innerHTML = `${svg('info')} ${h(t('linked_slot_gone'))}`; $('#slots').prepend(n); }
      if (P('unit') && st.act.units.some((u) => u.code === P('unit'))) st.unit = P('unit');
      paintSlots(); requote();
    }
    if (dr && dr.y) NX7.restoreScroll(dr.y);
  }
  // v8.26 back from another browser tab / app: free times and prices are checked again (the choice and typing stay)
  // v8.28 the same re-check runs whenever any slot changes on the server (an admin booking, a cancellation, a block):
  // the free times update within seconds, the customer's choice and typing stay, and a time just taken is offered nearby
  const recheck = async () => {
    if (!st.act || !st.date || busy) return;
    const a0 = st.act.code, d0 = st.date;
    let av; try { av = await api.get(`/api/public/availability?activity=${a0}&date=${d0}`); } catch { return; }
    if (busy || !st.act || st.act.code !== a0 || st.date !== d0) return; // the customer moved on meanwhile
    st.av = av;
    const was = st.minute;
    if (was != null && !rangeOpen(was, st.dur)) { st.minute = null; st.quote = null; paintSlots(); summary(); nearby(was); return; }
    const fm = document.activeElement?.closest?.('#slots [data-m]')?.dataset.m; // keyboard focus stays on the same time
    paintSlots(); if (fm != null) $(`#slots [data-m="${fm}"]`)?.focus({ preventScroll: true });
    if (was != null) requote();
  };
  NX7.page.bus('resume', recheck);
  NX7.onSlots(recheck);
})();
