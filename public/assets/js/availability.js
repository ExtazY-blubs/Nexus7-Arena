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
    <section class="band tight"><div class="wrap"><div class="card"><div class="days" id="days" role="group" aria-label="${h(t('choose_date'))}"></div>
    <div class="row between" style="margin-top:8px"><div class="legend"><span><i class="l-open"></i>${h(t('slot_open'))}</span><span><i class="l-held"></i>${h(t('slot_held'))}</span><span><i class="l-booked"></i>${h(t('slot_booked'))}</span><span><b class="pk-key">${h(t('peak'))}</b> = ${h(t('peak_price'))}</span></div><button class="btn btn-sm btn-glass" type="button" id="refresh">${svg('refresh')} ${h(t('refresh'))}</button></div></div>
    <div class="row" style="margin-top:8px"><button class="btn btn-sm btn-glass" type="button" id="expandAll">${h(t('show_all_times'))}</button></div><div id="events"></div><h2 class="sr-only">${h(t('nav_slots'))}</h2><div id="board" class="stack" style="margin-top:16px"></div></div></section>`;
  const r = await NX7.shell();
  if (!r.info) return;
  const today = r.info.today;
  let date = qs('date') || today;
  const focus = qs('activity');
  const days = Array.from({ length: Math.min(15, r.info.settings.booking_window_days + 1) }, (_, i) => { const d = new Date(Date.UTC(...today.split('-').map((x, j) => (j === 1 ? x - 1 : +x))) + i * 86400000); return d.toISOString().slice(0, 10); });
  const paintDays = () => { $('#days').innerHTML = days.map((d) => `<button class="day" type="button" aria-pressed="${d === date}" data-d="${d}"><small>${h(NX7.dayParts(d, today).top)}</small> <b aria-hidden="true">${h(NX7.digits(+d.slice(8)))}</b> <small class="dd">${h(NX7.dayParts(d, today).sub)}</small></button>`).join(''); };
  $('#days').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (b) { date = b.dataset.d; paintDays(); load(); } });
  $('#refresh').addEventListener('click', () => load(true));
  // v8.20 phones: pick a sport (its times open) instead of scrolling every schedule; "Show all times" opens everything.
  const phone = () => matchMedia('(max-width: 760px)').matches;
  const openSet = new Set(focus ? [focus] : []); let refreshing = false, keepY = 0;
  function load(refresh = false) {
    refreshing = refresh; keepY = window.scrollY;
    NX7.load($('#board'), async () => {
      const d = await api.get('/api/public/board?date=' + date); const dl = NX7.dayLabel(date, today);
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
    });
  }
  paintDays(); load();
  NX7.page.every(() => { if (document.visibilityState === 'visible') load(true); }, 60000);
  NX7.page.bus('resume', () => load(true)); // v8.26 back from another browser tab: the latest free / held / booked state
  $('#expandAll')?.addEventListener('click', () => { const all = $$('#board details.av-slots'); const open = !all.every((d) => d.open); all.forEach((d) => { d.open = open; }); });
})();
