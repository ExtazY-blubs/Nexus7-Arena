/* Public availability board (§5.3): every facility for a date — free / booked / on hold (pending), prices, events.
   No customer names, phone numbers or payment details are ever shown. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, money, pick, actIcon, fmtDay, fmtTime, digits, qs, picture, badge } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('hero-1', { sizes: '100vw', fallback: 'football' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_availability'))}</span></nav>
    <p class="eyebrow"><span class="live-dot"></span> ${h(t('live'))}</p><h1>${h(t('availability_title'))}</h1><p class="lead">${h(t('availability_lead'))}</p></div></header>
    <section class="band tight"><div class="wrap"><div class="card"><div class="days-row"><div class="days" id="days" role="group" aria-label="${h(t('choose_date'))}"></div><button class="cal-btn" type="button" id="calBtn" aria-haspopup="dialog" aria-expanded="false" aria-label="${h(t('cal_choose'))}">${svg('cal')}<span class="cal-lbl" id="calLbl" hidden></span></button></div><div id="dateNote"></div>
    <div class="row between" style="margin-top:8px"><div class="legend"><span><i class="l-open"></i>${h(t('slot_open'))}</span><span><i class="l-held"></i>${h(t('slot_held'))}</span><span><i class="l-booked"></i>${h(t('slot_booked'))}</span><span><b class="pk-key">${h(t('peak'))}</b> = ${h(t('peak_price'))}</span></div><button class="btn btn-sm btn-glass" type="button" id="refresh">${svg('refresh')} ${h(t('refresh'))}</button></div></div>
    <div class="row" style="margin-top:8px"><button class="btn btn-sm btn-glass" type="button" id="expandAll">${h(t('show_all_times'))}</button></div><div id="events"></div><h2 class="sr-only">${h(t('nav_slots'))}</h2><div id="board" class="stack" style="margin-top:16px"></div></div></section>`;
  const r = await NX7.shell();
  if (!r.info) return;
  const today = r.info.today;
  // v8.27 the booking window comes from the server: business date .. business date + booking_window_days (inclusive, Admin-set).
  const win = r.info.settings.booking_window_days;
  const p2 = (n) => String(n).padStart(2, '0');
  const addD = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const last = addD(today, win);
  const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && addD(s, 0) === s;
  const inWin = (d) => d >= today && d <= last;
  const focus = qs('activity');
  const days = Array.from({ length: Math.min(15, win + 1) }, (_, i) => addD(today, i)); // the quick strip (unchanged cap)
  let date = today;
  { const q = qs('date'); // a shared link: honour an exact bookable date, otherwise say why and show today
    if (q && okDate(q) && inWin(q)) date = q;
    else if (q) $('#dateNote').innerHTML = `<p class="note warn" role="status" style="margin-top:10px">${svg('info')} ${h(t(!okDate(q) ? 'date_reason_invalid' : q < today ? 'date_reason_past' : 'date_reason_too_far', { d: okDate(q) ? NX7.fmtDay(q) : q, last: NX7.dayLabel(last, today), n: digits(win) }))} ${h(t('cal_showing', { d: NX7.dayLabel(today, today) }))}</p>`; }
  const paintDays = () => {
    $('#days').innerHTML = days.map((d) => `<button class="day" type="button" aria-pressed="${d === date}" data-d="${d}"><small>${h(NX7.dayParts(d, today).top)}</small> <b aria-hidden="true">${h(NX7.digits(+d.slice(8)))}</b> <small class="dd">${h(NX7.dayParts(d, today).sub)}</small></button>`).join('');
    const out = !days.includes(date), lbl = $('#calLbl'), btn = $('#calBtn');
    lbl.hidden = !out; lbl.textContent = out ? NX7.dayLabel(date, today) : '';
    btn.classList.toggle('has-date', out); btn.setAttribute('aria-pressed', String(out));
    btn.setAttribute('aria-label', out ? `${t('cal_choose')}. ${t('cal_selected')}: ${NX7.dayLabel(date, today)}` : t('cal_choose'));
  };
  /** v8.27 the ONE way a date is chosen — quick-strip chips and the calendar both come here. */
  function selectDate(d) {
    if (!okDate(d) || !inWin(d)) return false;
    $('#dateNote').innerHTML = '';
    date = d; paintDays();
    $(`#days [data-d="${d}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: NX7.reducedMotion() ? 'auto' : 'smooth' });
    try { const u = new URL(location.href); u.searchParams.set('date', d); history.replaceState(history.state, '', u.pathname + u.search + u.hash); } catch { /* old browser */ }
    load(); return true;
  }
  $('#days').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (b) selectDate(b.dataset.d); });
  $('#refresh').addEventListener('click', () => load(true));

  // ---- v8.27 full calendar: bottom sheet on phones, anchored panel on desktop
  const MONTHS = { en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], bn: ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'] }[NX7.lang] || [];
  const WDF = { en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], bn: ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'] }[NX7.lang] || [];
  const WDS = { en: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'], bn: ['র', 'সো', 'ম', 'বু', 'বৃ', 'শু', 'শ'] }[NX7.lang] || [];
  const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
  const monthEnd = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${p2(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };
  const addM = (d, n) => { const [y, m, dd] = d.split('-').map(Number); const t0 = new Date(Date.UTC(y, m - 1 + n, 1)); const ym = t0.toISOString().slice(0, 7); const end = +monthEnd(ym).slice(8); return `${ym}-${p2(Math.min(dd, end))}`; };
  const firstM = today.slice(0, 7), lastM = last.slice(0, 7);
  const dayInfo = new Map(); const monthReq = new Map(); // closed days per month, from /api/public/days?month=
  const loadMonth = (ym) => {
    if (!monthReq.has(ym)) monthReq.set(ym, api.get('/api/public/days?month=' + ym).then((x) => { x.days.forEach((dd) => dayInfo.set(dd.date, dd)); return true; }).catch(() => { monthReq.delete(ym); return false; }));
    return monthReq.get(ym);
  };
  const why = (d) => (d < today ? t('cal_past') : d > last ? t('cal_too_far') : dayInfo.get(d)?.closed ? [t('cal_closed'), pick(dayInfo.get(d).holiday, 'name')].filter(Boolean).join(' — ') : '');
  let cal = null;
  function openCalendar() {
    if (cal) return;
    const btn = $('#calBtn'), sheet = phone();
    let view = date.slice(0, 7), focusD = date;
    const back = document.createElement('div');
    back.className = 'cal-back' + (sheet ? ' sheet' : ' anchored');
    back.innerHTML = `<div class="cal-panel" role="dialog" aria-modal="true" aria-labelledby="calTitle" tabindex="-1">
      <div class="cal-head"><h2 id="calTitle">${h(t('cal_choose'))}</h2><button class="icon-btn" type="button" data-x aria-label="${h(t('close'))}">${svg('x')}</button></div>
      <div class="cal-nav"><button class="icon-btn cal-prev" type="button" data-step="-1" aria-label="${h(t('cal_prev_month'))}">${svg('chev')}</button>
        <label class="sr-only" for="calM">${h(t('cal_month'))}</label><select id="calM" class="input cal-sel"></select>
        <label class="sr-only" for="calY">${h(t('cal_year'))}</label><select id="calY" class="input cal-sel cal-y"></select>
        <button class="icon-btn" type="button" data-step="1" aria-label="${h(t('cal_next_month'))}">${svg('chev')}</button></div>
      <table class="cal-grid" role="grid" aria-labelledby="calCap"><caption id="calCap" class="sr-only"></caption><thead><tr>${WDS.map((w, i) => `<th scope="col"><abbr title="${h(WDF[i])}">${h(w)}</abbr></th>`).join('')}</tr></thead><tbody></tbody></table>
      <p class="cal-msg" role="status" aria-live="polite"></p>
      <div class="cal-legend" aria-hidden="true"><span><i class="lg-today"></i>${h(t('today'))}</span><span><i class="lg-sel"></i>${h(t('cal_selected'))}</span><span><i class="lg-off"></i>${h(t('cal_unavailable'))}</span></div>
      <p class="cal-last">${svg('info')}<span><b>${h(t('cal_last', { d: NX7.dayLabel(last, today) }))}</b><small>${h(t('cal_window_hint', { n: digits(win) }))}</small></span></p>
    </div>`;
    const panel = $('.cal-panel', back), tbody = $('tbody', back), selM = $('#calM', back), selY = $('#calY', back), msg = $('.cal-msg', back);
    const render = (moveFocus) => {
      const [y, m] = view.split('-').map(Number);
      if (focusD.slice(0, 7) !== view) focusD = inWin(`${view}-01`) ? `${view}-01` : view === firstM ? today : `${view}-01`;
      selY.innerHTML = Array.from({ length: +lastM.slice(0, 4) - +firstM.slice(0, 4) + 1 }, (_, i) => +firstM.slice(0, 4) + i).map((yy) => `<option value="${yy}" ${yy === y ? 'selected' : ''}>${h(digits(yy))}</option>`).join('');
      selM.innerHTML = MONTHS.map((n, i) => { const ym = `${y}-${p2(i + 1)}`; return `<option value="${i + 1}" ${i + 1 === m ? 'selected' : ''} ${ym < firstM || ym > lastM ? 'disabled' : ''}>${h(n)}</option>`; }).join('');
      $('[data-step="-1"]', back).disabled = view <= firstM; $('[data-step="1"]', back).disabled = view >= lastM;
      $('#calCap', back).textContent = `${MONTHS[m - 1]} ${digits(y)}`;
      const lead = dow(`${view}-01`), n = +monthEnd(view).slice(8), cells = [];
      for (let i = 0; i < lead; i++) cells.push('<td role="gridcell" aria-hidden="true"></td>');
      for (let k = 1; k <= n; k++) {
        const d = `${view}-${p2(k)}`, off = why(d), sel = d === date, td = d === today;
        const lbl = [`${digits(k)} ${MONTHS[m - 1]} ${digits(y)}`, WDF[dow(d)], td && t('today'), sel && t('cal_selected'), off].filter(Boolean).join(', ');
        cells.push(`<td role="gridcell" aria-selected="${sel}"><button type="button" class="cal-d${td ? ' is-today' : ''}${sel ? ' is-sel' : ''}${off ? ' is-off' : ''}${dayInfo.get(d)?.closed ? ' is-closed' : ''}" data-d="${d}" tabindex="${d === focusD ? 0 : -1}" aria-label="${h(lbl)}"${off ? ' aria-disabled="true"' : ''}>${h(digits(k))}</button></td>`);
      }
      while (cells.length % 7) cells.push('<td role="gridcell" aria-hidden="true"></td>');
      tbody.innerHTML = Array.from({ length: cells.length / 7 }, (_, r0) => `<tr>${cells.slice(r0 * 7, r0 * 7 + 7).join('')}</tr>`).join('');
      if (moveFocus) $(`[data-d="${focusD}"]`, tbody)?.focus();
      const v0 = view; loadMonth(view).then((ok) => { if (ok && cal === api0 && view === v0 && !tbody.dataset.done?.includes(v0)) { tbody.dataset.done = (tbody.dataset.done || '') + v0; render(panel.contains(document.activeElement) && document.activeElement.matches('.cal-d')); } });
    };
    const go = (d) => { focusD = d < `${firstM}-01` ? `${firstM}-01` : d > monthEnd(lastM) ? monthEnd(lastM) : d; view = focusD.slice(0, 7); msg.textContent = ''; render(true); };
    const place = () => {
      if (sheet) return;
      const rc = btn.getBoundingClientRect(), pw = panel.offsetWidth, ph = panel.offsetHeight;
      let top = rc.bottom + 8; if (top + ph > innerHeight - 8 && rc.top - ph - 8 > 8) top = rc.top - ph - 8;
      panel.style.top = Math.max(8, Math.min(top, innerHeight - ph - 8)) + 'px';
      panel.style.left = Math.max(8, Math.min(rc.right - pw, innerWidth - pw - 8)) + 'px';
    };
    const close = (pickD) => {
      if (cal !== api0) return;
      cal = null; back.remove(); document.removeEventListener('keydown', onKey, true); removeEventListener('resize', place); removeEventListener('scroll', place, true);
      btn.setAttribute('aria-expanded', 'false');
      if (pickD) selectDate(pickD);
      btn.focus({ preventScroll: true });
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return close(); }
      if (e.key === 'Tab') { // focus stays inside the calendar
        const f = $$('button:not([disabled]):not([tabindex="-1"]), select', panel).filter((x) => x.offsetParent !== null);
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    };
    tbody.addEventListener('keydown', (e) => {
      const b = e.target.closest('[data-d]'); if (!b) return; const d = b.dataset.d;
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (step) { e.preventDefault(); return go(addD(d, step)); }
      if (e.key === 'Home') { e.preventDefault(); return go(addD(d, -dow(d))); }
      if (e.key === 'End') { e.preventDefault(); return go(addD(d, 6 - dow(d))); }
      if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); return go(addM(d, (e.key === 'PageUp' ? -1 : 1) * (e.shiftKey ? 12 : 1))); }
    });
    back.addEventListener('click', (e) => {
      if (e.target === back || e.target.closest('[data-x]')) return close();
      const st = e.target.closest('[data-step]'); if (st) { view = addM(`${view}-01`, +st.dataset.step).slice(0, 7); msg.textContent = ''; return render(false); }
      const b = e.target.closest('.cal-d'); if (!b) return;
      if (b.getAttribute('aria-disabled') === 'true') { focusD = b.dataset.d; $$('.cal-d', tbody).forEach((x) => x.tabIndex = x === b ? 0 : -1); msg.textContent = `${NX7.fmtDay(b.dataset.d)}: ${why(b.dataset.d)}`; return; }
      close(b.dataset.d);
    });
    const jump = () => { let ym = `${selY.value}-${p2(selM.value)}`; if (ym < firstM) ym = firstM; if (ym > lastM) ym = lastM; view = ym; msg.textContent = ''; render(false); };
    selM.addEventListener('change', jump); selY.addEventListener('change', jump);
    const api0 = { close: () => close() }; cal = api0;
    document.body.appendChild(back);
    document.addEventListener('keydown', onKey, true);
    btn.setAttribute('aria-expanded', 'true');
    render(false); place();
    if (!sheet) { addEventListener('resize', place); addEventListener('scroll', place, true); }
    setTimeout(() => $(`[data-d="${focusD}"]`, tbody)?.focus(), 30);
  }
  $('#calBtn').addEventListener('click', openCalendar);
  NX7.page.onLeave(() => cal && cal.close()); // an in-place page switch never leaves the calendar behind
  // v8.20 phones: pick a sport (its times open) instead of scrolling every schedule; "Show all times" opens everything.
  const phone = () => matchMedia('(max-width: 760px)').matches;
  const openSet = new Set(focus ? [focus] : []); let refreshing = false, keepY = 0;
  let seq = 0; // v8.27 a slower, older answer never paints over the date chosen since
  function load(refresh = false) {
    refreshing = refresh; keepY = window.scrollY;
    const my = ++seq, date0 = date;
    NX7.load($('#board'), async () => {
      let d; try { d = await api.get('/api/public/board?date=' + date0); } catch (e) { if (my !== seq || (refresh && $('#board .card'))) return; throw e; } // a background refresh that fails keeps the board
      if (my !== seq || d.date !== date0) return;
      const date = date0; const dl = NX7.dayLabel(date, today);
      $('#events').innerHTML = d.events.filter((e) => e.date === date).map((e) => `<p class="note ${e.kind === 'closed' ? 'bad' : 'warn'}" style="margin-top:12px">${svg('flag')} ${h(pick(e, 'name'))} — ${h(t('day_kind_' + e.kind))}</p>`).join('');
      $('#board').innerHTML = d.facilities.map((f) => {
        if (!f.active) return `<div class="card"><div class="row between"><h3 class="row nowrap" style="margin:0">${actIcon(f.code)} ${h(pick(f, 'name'))}</h3>${badge(...NX7.facState(f))}</div>${f.closed_reason && f.status !== 'coming_soon' ? `<p class="muted">${h(f.closed_reason)}</p>` : ''}</div>`;
        const open = f.slots.filter((s) => s.state === 'open').length;
        return `<div class="card ${f.code === focus ? 'pop' : ''}" id="f-${f.code}"><div class="row between"><h3 class="row nowrap" style="margin:0">${actIcon(f.code)} ${h(pick(f, 'name'))}</h3>
          <div class="row">${f.price_set ? `<span class="chip">${svg('cash')} ${h(NX7.fromText(f))}</span>` : `<span class="chip">${h(t('price_not_set'))}</span>`}<span class="chip ${open ? 'accent' : ''}">${h(t('n_free_slots', { n: digits(open) }))}</span><a class="btn btn-sm btn-primary" href="/book.html?activity=${f.code}&date=${date}">${h(t('book'))}</a></div></div>
          ${((nf) => `<details class="av-slots" data-code="${f.code}" ${openSet.has(f.code) || !phone() || f.code === focus ? 'open' : ''}><summary class="av-sum">${h(t('show_times'))}${nf ? ` · ${h(t('next_free_at', { t: fmtTime(nf.start_at) }))}` : ''}</summary>`)(f.slots.find((s) => s.state === 'open'))}
          <div class="slots" style="margin-top:12px">${f.slots.map((s) => {
            const lbl = s.state === 'open' ? (f.unit_mode === 'one_unit' && s.total_units > 1 ? t('n_of_m_free', { n: digits(s.free_units), m: digits(s.total_units) }) : f.unit_mode === 'capacity' && s.free_capacity != null ? t('spots_left', { n: digits(s.free_capacity) }) : (s.price != null ? money(s.price) : t('slot_open'))) : t('slot_' + s.state);
            const nm = [`${fmtTime(s.start_at)} ${lbl}${s.peak ? ' ' + t('peak') : ''}`, dl].filter(Boolean).join(', ');
            return s.state === 'open' ? `<a class="slot" style="text-decoration:none" href="/book.html?activity=${f.code}&date=${date}&minute=${s.minute}"><b>${h(fmtTime(s.start_at))}</b> <small>${h(lbl)}</small>${s.peak ? ` <span class="pk">${h(t('peak'))}</span>` : ''}<span class="sr-only">, ${h(dl)}</span></a>`
              : `<span class="slot ${s.state}" role="img" aria-label="${h(nm)}"><b>${h(fmtTime(s.start_at))}</b><small>${h(lbl)}</small></span>`;
          }).join('')}</div></details></div>`;
      }).join('');
      $$('#board details.av-slots').forEach((d) => d.addEventListener('toggle', () => { if (d.open) openSet.add(d.dataset.code); else openSet.delete(d.dataset.code); }));
      if (refreshing) window.scrollTo(0, keepY); // a refresh keeps the place and the open sports
      else if (focus) $('#f-' + focus)?.scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      refreshing = false;
    }, refresh && $('#board .card') ? { skel: $('#board').innerHTML } : undefined); // v8.28 a refresh keeps the board on screen (no flash)
  }
  paintDays(); load();
  NX7.page.every(() => { if (document.visibilityState === 'visible') load(true); }, 60000);
  NX7.page.bus('resume', () => load(true)); // v8.26 back from another browser tab: the latest free / held / booked state
  NX7.onSlots(() => load(true)); // v8.28 any booking, cancellation or block anywhere: this board within seconds
  $('#expandAll')?.addEventListener('click', () => { const all = $$('#board details.av-slots'); const open = !all.every((d) => d.open); all.forEach((d) => { d.open = open; }); });
})();
