/* Live Facility Snapshots (v8.18): home section beside the Arena Gallery. Photos the staff upload in Admin > Live
 * snapshots appear here on their own (checked every 60 s while the page is visible, paused when it is hidden).
 * Bottom bar: "More info" -> facilities, "Open Map" -> Apple Maps on iPhone/iPad, Google Maps elsewhere (venue.js). */
(function () {
  'use strict';
  const POLL_MS = 60000;

  /** HH:MM (24-hour) in Asia/Dhaka. */
  const hhmm = (epoch) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(epoch * 1000));

  function mount(host, info) {
    if (!host || host.dataset.live) return;
    host.dataset.live = '1';
    const { t, h, svg, pick, api, digits } = window.NX7, NX7 = window.NX7;
    const acts = (info && info.activities) || [];
    const tagName = (tag) => { const a = acts.find((x) => x.code === tag); return a ? pick(a, 'name') : t('live_tag_general'); };
    const V = window.NX7Venue && window.NX7Venue.VENUE;
    let photos = [], filter = 'all', current = 0, timer = null, lastSig = '';

    host.innerHTML = `<div class="card live-card">
      <div class="live-head"><div><p class="eyebrow">${h(t('live_eyebrow'))}</p><h3 class="live-title">${h(t('live_title'))}</h3></div>
        <p class="live-updated small"><span class="live-dot" aria-hidden="true"></span><span data-updated>${h(t('live_waiting'))}</span></p></div>
      <div class="live-pills" role="tablist" aria-label="${h(t('live_filter'))}"></div>
      <div class="live-body" aria-live="polite"></div>
      <div class="live-bar">
        <a class="btn btn-glass" href="/facilities.html">${svg('info')} <span>${h(t('more_info'))}</span></a>
        <a class="btn btn-primary" data-map="place" data-map-keep-label href="${V ? h(V.google.place) : '#'}" target="_blank" rel="noopener">${svg('map')} <span>${h(t('open_map_short'))}</span></a>
      </div></div>`;
    const body = host.querySelector('.live-body'), pills = host.querySelector('.live-pills'), upd = host.querySelector('[data-updated]');

    const shown = () => (filter === 'all' ? photos : photos.filter((p) => p.facility_tag === filter));
    const caption = (p) => pick(p, 'caption') || tagName(p.facility_tag);
    const stamp = (p) => `${p.date_label} · ${digits(hhmm(p.created_at))}`;

    function paintPills() {
      const tags = [...new Set(photos.map((p) => p.facility_tag))];
      if (filter !== 'all' && !tags.includes(filter)) filter = 'all';
      pills.hidden = tags.length < 2;
      pills.innerHTML = [['all', t('all')], ...tags.map((g) => [g, tagName(g)])].map(([k, l]) => `<button class="chip${k === filter ? ' on' : ''}" type="button" role="tab" aria-selected="${k === filter}" data-tag="${h(k)}">${h(l)}</button>`).join('');
    }
    function paint() {
      const list = shown();
      if (!list.length) {
        body.innerHTML = `<div class="live-empty">${svg('image')}<p><b>${h(t('live_empty_title'))}</b></p><p class="small muted">${h(t('live_empty_text'))}</p></div>`;
        return;
      }
      if (current >= list.length) current = 0;
      const p = list[current];
      body.innerHTML = `<button class="live-feature" type="button" data-zoom="${current}" aria-label="${h(t('live_zoom'))}: ${h(caption(p))}">
          <img src="${h(p.url)}" alt="${h(caption(p))}" loading="lazy" decoding="async"><span class="live-cap"><b>${h(caption(p))}</b><small class="num">${h(stamp(p))}</small></span></button>
        ${list.length > 1 ? `<div class="live-thumbs">${list.slice(0, 8).map((x, i) => `<button class="live-thumb${i === current ? ' on' : ''}" type="button" data-pick="${i}" aria-label="${h(caption(x))}" aria-pressed="${i === current}"><img src="${h(x.thumb_url || x.url)}" alt="" loading="lazy" decoding="async"></button>`).join('')}</div>` : ''}`;
    }
    function zoom(i) {
      const p = shown()[i]; if (!p) return;
      window.NX7.modal({ title: caption(p), wide: true, body: `<figure class="live-zoom"><img src="${h(p.url)}" alt="${h(caption(p))}"><figcaption class="small muted"><span>${h(tagName(p.facility_tag))}</span> · <span class="num">${h(stamp(p))}</span></figcaption></figure>` });
    }
    host.addEventListener('click', (e) => {
      const tg = e.target.closest('[data-tag]'); if (tg) { filter = tg.dataset.tag; current = 0; paintPills(); paint(); return; }
      const pk = e.target.closest('[data-pick]'); if (pk) { current = +pk.dataset.pick; paint(); return; }
      const z = e.target.closest('[data-zoom]'); if (z) zoom(+z.dataset.zoom);
    });

    async function load() {
      try {
        const d = await api.get('/api/live-photos');
        const next = d.photos || [];
        const sig = next.map((p) => p.id + ':' + p.updated_at).join(',');
        upd.textContent = next.length ? t('live_updated', { d: `${next[0].date_label} · ${digits(hhmm(next[0].created_at))}` }) : t('live_waiting');
        if (sig === lastSig) return;
        lastSig = sig; photos = next; paintPills(); paint();
      } catch { if (!lastSig) { photos = []; paintPills(); paint(); } }
    }
    const start = () => { if (!timer) timer = setInterval(() => { if (!document.hidden) load(); }, POLL_MS); };
    const stop = () => { clearInterval(timer); timer = null; };
    NX7.page.onLeave(stop); // v8.26 stops with the page
    NX7.page.on(document, 'visibilitychange', () => { if (document.hidden) stop(); else { load(); start(); } });
    load(); if (!document.hidden) start();
  }

  window.NX7Live = { mount, POLL_MS };
})();
