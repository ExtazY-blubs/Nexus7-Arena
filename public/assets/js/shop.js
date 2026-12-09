/* Shop — v7.9 Food & Stationery redesign (owner's 1:1 spec, Part L). Minimal white / black look of its own (shop.css).
   Tabs: For you (overview: search, category cards (v8.23: Food & Drinks, Gear & Stationery, Accessories), "The usual", Featured) · New arrivals · Food & Drinks ·
   Gear & Stationery (parabolic 3-item arc carousel + pagination + 2-column grid per category).
   Product sheet: full-bleed photo, floating add-on cards (real products of the same section, real prices), "Custom"
   preference chips (free notes for the counter), 4-column specs, quantity pills and "Swipe to order".
   Honest ordering: online ordering is OFF (Blueprint §18.9), so "Swipe to order" puts the item on this phone's
   counter list — shown at the counter, where the order is placed and paid. Nothing is sent or charged online.
   No magnetic-card effects in this section (owner's rule). Motion respects "Reduce animations". */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, money, pick, emptyState, sampleTag, digits } = NX7;
  await NX7.info().catch(() => {});
  const main = $('#main');
  document.body.classList.add('shop-v2');
  main.innerHTML = `<div class="sx"><div class="sx-wrap">
    <header class="sx-top"><h1 class="sx-title">${h(t('nav_shop'))}</h1>
      <button type="button" class="sx-cart" id="sxCart" aria-label="${h(t('counter_list'))}">${svg('cart')}<b id="sxCartN" hidden>0</b></button>
      <a class="sx-me" id="sxMe" href="${h(NX7.loginHref())}" aria-label="${h(t('nav_account'))}">${svg('user')}</a></header>
    <nav class="sx-tabs" role="tablist" aria-label="${h(t('nav_shop'))}">${[['you', 'shop_for_you'], ['new', 'shop_new'], ['food', 'shop_food'], ['gear', 'shop_gear2']].map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="false">${h(t(l))}</button>`).join('')}</nav>
    <div id="sxBody" class="sx-body" aria-live="polite">${NX7.skeleton(3)}</div>
    <p class="sx-note">${svg('store')} ${h(t('shop_counter_note'))}</p></div></div>`;
  const r = await NX7.shell();
  const me = r.me && r.me.customer;
  if (me) { $('#sxMe').href = '/account/'; if (me.photo) $('#sxMe').innerHTML = `<img src="${h(me.photo)}" alt="">`; }
  const reduced = () => NX7.reducedMotion();
  const zoom = () => parseFloat(getComputedStyle(document.documentElement).zoom) || 1;

  // ---------------------------------------------------------------- local state (this phone only)
  const LS = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage off */ } } };
  let list = LS.get('nx7_counter_list', []);          // [{id, qty, opts:[], adds:[ids]}]
  let hist = LS.get('nx7_shop_history', []);       // [{id, at}]
  let favs = LS.get('nx7_shop_favs', []);             // [id]
  let shelves = LS.get('nx7_shop_shelves', { recent: true, favorite: false, frequent: true });
  const save = () => { LS.set('nx7_counter_list', list); LS.set('nx7_shop_history', hist.slice(-60)); LS.set('nx7_shop_favs', favs); LS.set('nx7_shop_shelves', shelves); paintCart(); };

  let all = [], cats = [];
  try { const d = await api.get('/api/public/products'); all = d.products.filter((p) => p.availability !== 'hidden'); cats = d.categories; }
  catch (e) { NX7.errorState($('#sxBody'), e, () => location.reload()); return; }
  const byId = (id) => all.find((p) => p.id === id);
  const sec = (p) => (p.section === 'gear' ? 'gear' : 'food');
  const price = (p) => NX7.productPrice(p).text; // v8.20 shared with the home page
  const img = (p, cls = '') => (p.image ? `<img class="${cls}" src="${h(p.image)}" alt="" loading="lazy" decoding="async">` : `<span class="sx-noimg ${cls}">${svg(sec(p) === 'gear' ? 'trophy' : 'coffee')}</span>`);
  const sold = (p) => p.availability === 'sold_out' || p.availability === 'unavailable'; // v8.19: admin "Sold out" switch

  // ---------------------------------------------------------------- counter list (cart icon)
  function paintCart() {
    const n = list.reduce((a, x) => a + x.qty, 0), b = $('#sxCartN');
    b.hidden = !n; b.textContent = digits(n > 99 ? '99+' : n);
  }
  const lineTotal = (x) => { const p = byId(x.id); if (!p) return 0; return (p.selling_price || 0) * x.qty + (x.adds || []).reduce((a, id) => a + ((byId(id) || {}).selling_price || 0) * x.qty, 0); };
  // v8.3 feedback: a glowing dot flies from the tapped control to the counter-list button, which then pulses.
  // Web Animations API, transform + opacity only; skipped when animations are reduced.
  function fly(from) {
    const cart = $('#sxCart'); if (!cart) return;
    if (reduced() || !from || !from.getBoundingClientRect || !document.body.animate) return;
    const a = from.getBoundingClientRect(), b = cart.getBoundingClientRect();
    const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2, x1 = b.left + b.width / 2, y1 = b.top + b.height / 2;
    const dot = document.createElement('span'); dot.className = 'sx-fly'; dot.setAttribute('aria-hidden', 'true'); document.body.append(dot);
    const mid = `translate3d(${((x0 + x1) / 2).toFixed(0)}px, ${(Math.min(y0, y1) - 80).toFixed(0)}px, 0) scale(1.15)`;
    const anim = dot.animate([{ transform: `translate3d(${x0}px, ${y0}px, 0) scale(.6)`, opacity: 0 }, { transform: mid, opacity: 1, offset: 0.45 }, { transform: `translate3d(${x1}px, ${y1}px, 0) scale(.4)`, opacity: .2 }],
      { duration: 620, easing: 'cubic-bezier(.3, .7, .4, 1)' });
    const done = () => { dot.remove(); cart.classList.remove('bump'); void cart.offsetWidth; cart.classList.add('bump'); };
    anim.onfinish = done; anim.oncancel = () => dot.remove();
    if (from.classList && from.classList.contains('sx-plus')) { from.classList.remove('pulse'); void from.offsetWidth; from.classList.add('pulse'); }
  }
  function addToList(p, qty = 1, opts = [], adds = [], from = null) {
    fly(from);
    const key = JSON.stringify([p.id, opts.slice().sort(), adds.slice().sort()]);
    const ex = list.find((x) => JSON.stringify([x.id, (x.opts || []).slice().sort(), (x.adds || []).slice().sort()]) === key);
    if (ex) ex.qty = Math.min(20, ex.qty + qty); else list.push({ id: p.id, qty, opts, adds });
    hist.push({ id: p.id, at: Date.now() }); save();
    (NX7.notify ? NX7.notify.slide : NX7.toast)(t('added_to_counter', { n: pick(p, 'name') }));
  }
  function openList() {
    const rows = list.filter((x) => byId(x.id));
    const total = rows.reduce((a, x) => a + lineTotal(x), 0);
    sheet(`<div class="sx-sheet-head"><span></span><h2>${h(t('counter_list'))}</h2><button type="button" class="sx-x" data-close aria-label="${h(t('close'))}">${svg('x')}</button></div>
      ${rows.length ? `<ul class="sx-list">${rows.map((x, i) => { const p = byId(x.id); return `<li>${img(p, 'sx-li-img')}<div><b>${h(pick(p, 'name'))}</b><small>${h([...(x.opts || []).map((o) => t('opt_' + o)), ...(x.adds || []).map((id) => '+ ' + pick(byId(id) || {}, 'name'))].filter(Boolean).join(' · '))}</small><small class="num">${digits(x.qty)} × ${h(price(p))}</small></div>
        <button type="button" class="sx-rm" data-rm="${i}" aria-label="${h(t('remove'))} ${h(pick(p, 'name'))}">${svg('x')}</button></li>`; }).join('')}</ul>
        <div class="sx-total"><span>${h(t('total'))}</span><b class="num">${money(total)}</b></div>
        <p class="sx-counter">${svg('store')} ${h(t('show_at_counter_order'))}</p>`
      : `<div class="sx-empty">${svg('cart')}<p>${h(t('counter_list_empty'))}</p></div>`}`, (el, close) => {
      el.addEventListener('click', (e) => {
        const rm = e.target.closest('[data-rm]'); if (!rm) return;
        const i = +rm.dataset.rm, gone = list.splice(i, 1)[0]; save(); close(); openList();
        const p = byId(gone.id);
        if (NX7.notify && NX7.notify.undo) NX7.notify.undo(t('removed_x', { n: pick(p, 'name') }), () => { list.splice(i, 0, gone); save(); });
        else NX7.toast(t('removed_x', { n: pick(p, 'name') }));
      });
    });
  }
  $('#sxCart').addEventListener('click', openList);

  // ---------------------------------------------------------------- bottom sheet helper (dimmed + blurred backdrop)
  function sheet(html, wire, cls = '') {
    const back = document.createElement('div'); back.className = 'sx-scrim';
    const el = document.createElement('div'); el.className = 'sx-sheet ' + cls; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.innerHTML = html;
    document.body.append(back, el); document.documentElement.classList.add('sx-lock');
    const prev = document.activeElement;
    requestAnimationFrame(() => { back.classList.add('on'); el.classList.add('on'); (el.querySelector('[data-close]') || el).focus({ preventScroll: true }); });
    const close = () => { back.classList.remove('on'); el.classList.remove('on'); document.documentElement.classList.remove('sx-lock'); removeEventListener('keydown', esc); setTimeout(() => { back.remove(); el.remove(); }, reduced() ? 0 : 260); if (prev && prev.focus) prev.focus({ preventScroll: true }); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    NX7.page.on(window, 'keydown', esc); back.addEventListener('click', close);
    NX7.page.onLeave(() => { back.remove(); el.remove(); document.documentElement.classList.remove('sx-lock'); });
    el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
    if (wire) wire(el, close);
    return close;
  }

  // ---------------------------------------------------------------- cards
  const gridCard = (p) => `<article class="sx-card${sold(p) ? ' is-sold' : ''}"><button type="button" class="sx-open" data-open="${p.id}" aria-label="${h(pick(p, 'name'))}">${img(p, 'sx-card-img')}</button>
    <div class="sx-card-foot"><div class="sx-card-tx"><b>${h(pick(p, 'name'))}</b> ${sampleTag(p.is_sample)}<span class="num">${sold(p) ? h(t('s_sold_out')) : h(price(p))}</span></div>
    <button type="button" class="sx-plus" data-add="${p.id}" ${sold(p) ? 'disabled' : ''} aria-label="${h(t('add_to_counter'))}: ${h(pick(p, 'name'))}">${svg('plus')}</button></div></article>`;
  const miniCard = (p) => `<div class="sx-mini"><button type="button" class="sx-open" data-open="${p.id}" aria-label="${h(pick(p, 'name'))}">${img(p, 'sx-mini-img')}</button><b>${h(pick(p, 'name'))}</b><span class="num">${h(price(p))}</span>
    <button type="button" class="sx-plus dark" data-add="${p.id}" ${sold(p) ? 'disabled' : ''} aria-label="${h(t('add_to_counter'))}: ${h(pick(p, 'name'))}">${svg('plus')}</button></div>`;

  // ---------------------------------------------------------------- "The usual" shelves
  const SHELVES = [['recent', 'shelf_recent'], ['favorite', 'shelf_favorite'], ['frequent', 'shelf_frequent']];
  const shelfItems = (k) => {
    if (k === 'recent') { const seen = new Set(); return hist.slice().reverse().map((x) => byId(x.id)).filter((p) => p && !seen.has(p.id) && seen.add(p.id)).slice(0, 3); }
    if (k === 'favorite') return favs.map(byId).filter(Boolean).slice(0, 3);
    const cnt = {}; hist.forEach((x) => { cnt[x.id] = (cnt[x.id] || 0) + 1; });
    return Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([id]) => byId(+id)).filter(Boolean).slice(0, 3);
  };
  const usualItems = () => {
    const out = [], seen = new Set();
    SHELVES.filter(([k]) => shelves[k]).forEach(([k]) => shelfItems(k).forEach((p) => { if (!seen.has(p.id)) { seen.add(p.id); out.push(p); } }));
    if (out.length < 3) all.filter((p) => p.featured && !seen.has(p.id)).forEach((p) => { if (out.length < 3) { seen.add(p.id); out.push(p); } });
    if (out.length < 3) all.filter((p) => !seen.has(p.id)).forEach((p) => { if (out.length < 3) out.push(p); });
    return out.slice(0, 3);
  };
  function customize() {
    const paintShelves = (el) => {
      el.querySelector('.sx-shelves').innerHTML = SHELVES.map(([k, l]) => { const items = shelfItems(k), on = !!shelves[k];
        return `<section class="sx-shelf${on ? ' on' : ''}"><header><b>${h(t(l))}</b>${NX7.jelly ? NX7.jelly({ id: 'sh_' + k, checked: on, label: t(l), hideLabel: true }) : `<label class="switch"><input type="checkbox" id="sh_${k}" ${on ? 'checked' : ''} aria-label="${h(t(l))}"><span class="track"></span></label>`}</header>
          ${on ? `<div class="sx-mini3">${items.length ? items.map(miniCard).join('') : `<p class="sx-shelf-none">${h(t('shelf_empty'))}</p>`}</div><button type="button" class="sx-seeall" data-tab-go="food">${h(t('see_all'))} ${svg('chev')}</button>` : ''}</section>`; }).join('');
    };
    sheet(`<div class="sx-sheet-head"><span></span><h2>${h(t('customize'))}</h2><button type="button" class="sx-x" data-close aria-label="${h(t('close'))}">${svg('x')}</button></div><div class="sx-shelves"></div>`, (el, close) => {
      paintShelves(el);
      el.addEventListener('change', (e) => { const k = (e.target.id || '').replace(/^sh_/, ''); if (!SHELVES.some(([x]) => x === k)) return; shelves[k] = e.target.checked; save(); paintShelves(el); if (tab === 'you') paint(); $('#sh_' + k, el)?.focus(); });
      el.addEventListener('click', (e) => { const g = e.target.closest('[data-tab-go]'); if (g) { close(); setTab(g.dataset.tabGo); } });
      wireCards(el);
    }, 'sx-custom');
  }

  // ---------------------------------------------------------------- product sheet
  const OPTS = { food: [['less_sugar', 'drop'], ['no_ice', 'snow'], ['hot', 'flame'], ['takeaway', 'bag']], gear: [['gift_wrap', 'gift'], ['size_help', 'ruler'], ['try_first', 'user'], ['takeaway', 'bag']] };
  function product(p) {
    const s = sec(p);
    const adds = all.filter((x) => sec(x) === s && x.id !== p.id && !sold(x) && x.selling_price).sort((a, b) => a.selling_price - b.selling_price).slice(0, 2);
    let qty = 1; const opts = new Set(), on = new Set();
    const total = () => ((p.selling_price || 0) + [...on].reduce((a, id) => a + ((byId(id) || {}).selling_price || 0), 0)) * qty;
    const specs = s === 'food' ? [['spec_energy', '—'], ['spec_protein', '—'], ['spec_fat', '—'], ['spec_carbs', '—']]
      : [['spec_brand', '—'], ['spec_pack', p.unit || '—'], ['spec_color', '—'], ['spec_stock', t('s_' + p.availability)]];
    const fav = favs.includes(p.id);
    sheet(`<div class="sx-hero">${img(p, 'sx-hero-img')}<button type="button" class="sx-x float" data-close aria-label="${h(t('close'))}">${svg('x')}</button>
        <button type="button" class="sx-fav${fav ? ' on' : ''}" data-fav aria-pressed="${fav}" aria-label="${h(t('favorite'))}">${svg('heart')}</button>
        ${adds.length ? `<div class="sx-addons">${adds.map((a) => `<div class="sx-addon">${img(a, 'sx-addon-img')}<div><b>${h(pick(a, 'name'))}</b><small class="num">+${h(money(a.selling_price))}</small></div><button type="button" class="sx-addon-t" data-addon="${a.id}" aria-pressed="false" aria-label="${h(t('add'))} ${h(pick(a, 'name'))}">${svg('plus')}</button></div>`).join('')}</div>` : ''}</div>
      <div class="sx-pbody"><h2>${h(pick(p, 'name'))} ${sampleTag(p.is_sample)}</h2>${pick(p, 'description') ? `<p class="sx-desc">${h(pick(p, 'description'))}</p>` : ''}${pick(p, 'specs') ? `<p class="sx-desc small">${h(pick(p, 'specs'))}</p>` : ''}
        <p class="sx-lbl">${h(t('custom'))}</p><div class="sx-chips" role="group" aria-label="${h(t('custom'))}">${OPTS[s].map(([k, ic]) => `<button type="button" class="sx-chip" data-opt="${k}" aria-pressed="false"><span>${svg(ic)}</span><small>${h(t('opt_' + k))}</small></button>`).join('')}</div>
        <dl class="sx-specs">${specs.map(([k, v]) => `<div><dt>${h(t(k))}</dt><dd>${h(v)}</dd></div>`).join('')}</dl>
        ${s === 'food' ? `<p class="sx-spec-note">${h(t('nutrition_not_listed'))}</p>` : ''}</div>
      <div class="sx-dock"><div class="sx-qty" role="group" aria-label="${h(t('quantity'))}">${[1, 2, 3].map((n) => `<button type="button" data-qty="${n}" aria-pressed="${n === 1}">×${digits(n)}</button>`).join('')}</div>
        <div class="sx-swipe${sold(p) ? ' off' : ''}" id="sxSwipe"><span class="sx-swipe-fill"></span><button type="button" class="sx-knob" role="slider" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="${h(t('swipe_to_order'))}" ${sold(p) ? 'disabled' : ''}>${svg('chev')}${svg('chev')}</button>
          <span class="sx-swipe-tx">${h(sold(p) ? t('s_sold_out') : t('swipe_to_order'))} <b class="num" id="sxTot">${money(total())}</b></span></div></div>`, (el, close) => {
      const tot = () => { $('#sxTot', el).textContent = money(total()); };
      el.addEventListener('click', (e) => {
        const a = e.target.closest('[data-addon]'); if (a) { const id = +a.dataset.addon; if (on.has(id)) on.delete(id); else on.add(id); a.setAttribute('aria-pressed', String(on.has(id))); a.innerHTML = svg(on.has(id) ? 'check' : 'plus'); tot(); return; }
        const o = e.target.closest('[data-opt]'); if (o) { const k = o.dataset.opt; if (opts.has(k)) opts.delete(k); else opts.add(k); o.setAttribute('aria-pressed', String(opts.has(k))); return; }
        const q = e.target.closest('[data-qty]'); if (q) { qty = +q.dataset.qty; $$('[data-qty]', el).forEach((b) => b.setAttribute('aria-pressed', String(b === q))); tot(); return; }
        if (e.target.closest('[data-fav]')) { const f = e.target.closest('[data-fav]'); const i = favs.indexOf(p.id); if (i >= 0) favs.splice(i, 1); else favs.push(p.id); save(); f.classList.toggle('on', i < 0); f.setAttribute('aria-pressed', String(i < 0)); }
      });
      if (!sold(p)) swipe($('#sxSwipe', el), () => { addToList(p, qty, [...opts], [...on], $('.sx-knob', el)); close(); });
    }, 'sx-product');
  }
  // Drag the knob to the end to confirm. Click / Enter / Space also confirm (keyboard and accessibility fallback).
  function swipe(track, done) {
    const knob = $('.sx-knob', track), fill = $('.sx-swipe-fill', track);
    let x0 = 0, dx = 0, drag = false, max = 0, moved = false;
    const set = (v) => { knob.style.transform = `translate3d(${v}px,0,0)`; fill.style.transform = `scaleX(${max ? (v + knob.offsetWidth) / track.offsetWidth : 0})`; knob.setAttribute('aria-valuenow', String(Math.round(max ? v / max * 100 : 0))); };
    const finish = () => { track.classList.add('done'); set(max); setTimeout(done, reduced() ? 0 : 220); };
    knob.addEventListener('pointerdown', (e) => { drag = true; moved = false; x0 = e.clientX; max = track.offsetWidth - knob.offsetWidth - 8; knob.setPointerCapture(e.pointerId); track.classList.add('drag'); });
    knob.addEventListener('pointermove', (e) => { if (!drag) return; dx = Math.max(0, Math.min(max, (e.clientX - x0) / zoom())); if (dx > 4) moved = true; set(dx); });
    const up = () => { if (!drag) return; drag = false; track.classList.remove('drag'); if (dx >= max * 0.86) finish(); else { dx = 0; set(0); } };
    knob.addEventListener('pointerup', up); knob.addEventListener('pointercancel', up);
    knob.addEventListener('click', () => { if (!moved) { max = track.offsetWidth - knob.offsetWidth - 8; finish(); } });
    knob.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); max = track.offsetWidth - knob.offsetWidth - 8; finish(); } });
  }

  // ---------------------------------------------------------------- parabolic arc carousel (3 visible, centre lifted)
  // Each item's offset o from the centre (fractional while dragging / gliding) sets translateX = o·gap,
  // translateY = lift·(o²−1)·… (inverted U: centre highest), scale = 1.14 → 0.88 at |o| = 1. Layout units only.
  /** Spacing between arc items from the container width: phones up to 170px, wide screens up to 260px (v8.19). */
  const arcGap = (W) => Math.min(W >= 760 ? 260 : 170, W * (W >= 760 ? 0.27 : 0.34));
  function arc(host, items) {
    if (!items.length) { host.innerHTML = ''; return () => {}; }
    host.innerHTML = `<div class="sx-arc" role="region" aria-roledescription="carousel" aria-label="${h(t('featured_picks'))}" tabindex="0">${items.map((p, i) => `<button type="button" class="sx-arc-it" data-open="${p.id}" data-i="${i}" aria-label="${h(pick(p, 'name'))} · ${h(price(p))}">${img(p, 'sx-arc-img')}<b>${h(pick(p, 'name'))}</b><span class="num">${h(price(p))}</span></button>`).join('')}</div>
      ${items.length > 1 ? `<button type="button" class="sx-arc-nav prev" data-arc="-1" aria-label="${h(t('previous'))}">${svg('chev')}</button><button type="button" class="sx-arc-nav next" data-arc="1" aria-label="${h(t('next'))}">${svg('chev')}</button>` : ''}
      <div class="sx-dots" role="tablist" aria-label="${h(t('featured_picks'))}">${items.map((p, i) => `<button type="button" role="tab" data-dot="${i}" aria-label="${digits(i + 1)} / ${digits(items.length)}" aria-selected="${i === 0}"></button>`).join('')}</div>`;
    const wrap = $('.sx-arc', host), els = $$('.sx-arc-it', wrap), dots = $$('[data-dot]', host), n = items.length;
    const spot = document.createElement('span'); spot.className = 'sx-spot'; spot.setAttribute('aria-hidden', 'true'); host.prepend(spot);
    let pos = 0, target = 0, raf = 0, drag = null, timer = 0, hover = false, alive = true;
    const norm = (o) => { let v = ((o % n) + n) % n; if (v > n / 2) v -= n; return v; };
    const layout = () => {
      const W = wrap.offsetWidth, gap = arcGap(W), lift = Math.min(W >= 760 ? 52 : 40, W * 0.08);
      els.forEach((el, i) => {
        const o = norm(i - pos), a = Math.min(Math.abs(o), 2);
        const sc = a <= 1 ? 1.14 - 0.26 * a : 0.88 - 0.2 * (a - 1);
        const y = lift * (a * a) - lift; // centre −lift (higher), |o| = 1 → 0, beyond falls further
        el.style.transform = `translate3d(${(o * gap).toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;
        el.style.opacity = a > 1.6 ? '0' : a > 1 ? String((1.6 - a) / 0.6) : '1';
        el.style.zIndex = String(10 - Math.round(a * 3));
        el.tabIndex = Math.round(a) === 0 ? 0 : -1; el.setAttribute('aria-hidden', String(a > 1.2));
      });
      const c = ((Math.round(pos) % n) + n) % n; dots.forEach((d, i) => d.setAttribute('aria-selected', String(i === c)));
      // ambient spotlight: drifts with the fractional offset of the centre item and takes its section colour
      const frac = pos - Math.round(pos); spot.style.transform = `translate3d(${(-frac * gap * 0.6).toFixed(1)}px, 0, 0)`;
      spot.classList.toggle('gear', sec(items[c]) === 'gear');
    };
    const tick = () => {
      raf = 0; if (!alive) return;
      const d = target - pos; pos += reduced() ? d : d * 0.14;
      if (Math.abs(d) < 0.001) pos = target;
      layout(); if (pos !== target) raf = requestAnimationFrame(tick);
    };
    const go = (to) => { target = to; if (!raf) raf = requestAnimationFrame(tick); };
    const auto = () => { clearInterval(timer); if (reduced() || n < 2) return; timer = setInterval(() => { if (!hover && !drag && document.visibilityState === 'visible') go(Math.round(target) + 1); }, 3600); };
    wrap.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, p: pos, moved: false }; wrap.setPointerCapture(e.pointerId); });
    wrap.addEventListener('pointermove', (e) => { if (!drag) return; const gap = arcGap(wrap.offsetWidth); const dx = (e.clientX - drag.x) / zoom(); if (Math.abs(dx) > 6) drag.moved = true; pos = target = drag.p - dx / gap; layout(); });
    const end = () => { if (!drag) return; const moved = drag.moved; drag = null; go(Math.round(pos)); auto(); if (moved) wrap.dataset.moved = '1'; else delete wrap.dataset.moved; };
    wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
    wrap.addEventListener('click', (e) => { if (wrap.dataset.moved) { e.stopPropagation(); e.preventDefault(); delete wrap.dataset.moved; return; } const it = e.target.closest('.sx-arc-it'); if (it && norm(+it.dataset.i - Math.round(pos)) !== 0) { e.stopPropagation(); e.preventDefault(); go(Math.round(pos) + norm(+it.dataset.i - Math.round(pos))); } }, true);
    wrap.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') { e.preventDefault(); go(Math.round(target) + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); go(Math.round(target) - 1); } });
    wrap.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hover = true; }); wrap.addEventListener('pointerleave', () => { hover = false; });
    host.addEventListener('click', (e) => { const nv = e.target.closest('[data-arc]'); if (nv) { go(Math.round(target) + Number(nv.dataset.arc)); auto(); return; } const d = e.target.closest('[data-dot]'); if (d) { const c = Math.round(target); go(c + norm(+d.dataset.dot - c)); auto(); } });
    const ro = window.ResizeObserver ? new ResizeObserver(layout) : null; if (ro) ro.observe(wrap);
    layout(); auto();
    return () => { alive = false; clearInterval(timer); if (raf) cancelAnimationFrame(raf); if (ro) ro.disconnect(); };
  }

  // ---------------------------------------------------------------- screens
  let tab = 'you', catOnly = null, stopArc = () => {};
  const catTitle = (c) => pick(c, 'name');
  // v8.23 category cards: one component for Food & Drinks, Gear & Stationery and Accessories — a full photo with the
  // title as real text in a coloured lower band (CSS gradient layer, so any crop works). The photo is fixed per card
  // (owner-approved menu photography), so the card keeps its identity whatever is in stock.
  const acc = cats.find((c) => String(c.name_en || '').toLowerCase() === 'accessories') || null;
  const catCard = (key, go, catId, src, title, n) => `<button type="button" class="sx-cat sx-cat-${key}" data-tab-go="${go}"${catId ? ` data-cat="${catId}"` : ''}><img class="sx-cat-img" src="${src}" alt="" width="640" height="640" loading="lazy" decoding="async"><span class="sx-cat-tx"><b>${h(title)}</b><small>${h(t(n === 1 ? 'n_item' : 'n_items', { n: digits(n) }))}</small></span></button>`;
  function paint() {
    stopArc(); stopArc = () => {};
    const body = $('#sxBody');
    if (!all.length) { body.innerHTML = emptyState({ icon: 'coffee', title: t('no_products'), text: t('no_products_d') }); return; }
    if (tab === 'you') {
      const f = all.filter((p) => sec(p) === 'food'), g = all.filter((p) => sec(p) === 'gear');
      const accItems = acc ? all.filter((p) => p.category_id === acc.id) : [];
      const featured = all.filter((p) => p.featured).concat(all.filter((p) => !p.featured)).slice(0, 3);
      body.innerHTML = `<label class="sx-search">${svg('search')}<input type="search" id="sxQ" placeholder="${h(t('search_menu'))}" aria-label="${h(t('search_menu'))}"></label><div id="sxHits"></div>
        <div class="sx-cats2">${catCard('food', 'food', null, '/assets/menu/cold-coffee.webp', t('shop_food'), f.length)}${catCard('gear', 'gear', null, '/assets/menu/gear-football.webp', t('shop_gear2'), g.length)}${acc ? catCard('acc', 'gear', acc.id, '/assets/menu/gear-gk-gloves.webp', t('shop_accessories'), accItems.length) : ''}</div>
        <section class="sx-usual"><header><b>${h(t('the_usual'))}</b><button type="button" class="sx-edit" id="sxEdit">${h(t('edit'))}</button></header><div class="sx-mini3">${usualItems().map(miniCard).join('')}</div><button type="button" class="sx-seeall" data-tab-go="food">${h(t('see_all'))} ${svg('chev')}</button></section>
        <section class="sx-usual light"><header><b>${h(t('featured'))}</b></header><div class="sx-mini3">${featured.map(miniCard).join('')}</div><button type="button" class="sx-seeall" data-tab-go="new">${h(t('see_all'))} ${svg('chev')}</button></section>`;
      $('#sxEdit').addEventListener('click', customize);
      $('#sxQ').addEventListener('input', (e) => { const q = e.target.value.trim().toLowerCase(); $('#sxHits').innerHTML = q.length < 2 ? '' : `<div class="sx-grid">${all.filter((p) => `${p.name_en} ${p.name_bn || ''}`.toLowerCase().includes(q)).slice(0, 8).map(gridCard).join('') || `<p class="sx-shelf-none">${h(t('no_match'))}</p>`}</div>`; });
      return;
    }
    if (tab === 'new') {
      const items = all.slice().sort((a, b) => (b.is_new - a.is_new) || (b.id - a.id)); // v8.19: admin "New arrival" first
      body.innerHTML = `<h2 class="sx-serif">${h(t('new_arrivals_h'))}</h2><div id="sxArc" class="sx-arc-host"></div><h3 class="sx-sec">${h(t('shop_new'))}</h3><div class="sx-grid">${items.map(gridCard).join('')}</div>`;
      stopArc = arc($('#sxArc'), items.slice(0, 5));
      return;
    }
    if (catOnly) { // one category (e.g. Accessories card): its products, or the shop's normal empty state
      const c = cats.find((x) => x.id === catOnly), list = all.filter((p) => p.category_id === catOnly);
      body.innerHTML = `<div class="sx-cat-head"><h2 class="sx-serif">${h(c ? catTitle(c) : t('shop_gear2'))}</h2><button type="button" class="sx-seeall sx-allgear" data-tab-go="${tab}">${h(t(tab === 'food' ? 'shop_food' : 'shop_gear2'))} ${svg('chev')}</button></div>
        ${list.length ? `<div class="sx-grid">${list.map(gridCard).join('')}</div>` : emptyState({ icon: 'box', title: t('no_products'), text: t('no_products_d') })}`;
      return;
    }
    const items = all.filter((p) => sec(p) === tab);
    const hero = items.filter((p) => p.featured).concat(items.filter((p) => !p.featured)).slice(0, 5);
    const groups = cats.filter((c) => (c.section === 'gear' ? 'gear' : 'food') === tab).map((c) => [c, items.filter((p) => p.category_id === c.id)]).filter(([, l]) => l.length);
    const loose = items.filter((p) => !cats.some((c) => c.id === p.category_id));
    body.innerHTML = `<h2 class="sx-serif">${h(t(tab === 'food' ? 'signature_drinks' : 'featured_picks'))}</h2><div id="sxArc" class="sx-arc-host"></div>
      ${groups.map(([c, l]) => `<h3 class="sx-sec">${h(catTitle(c))}</h3><div class="sx-grid">${l.map(gridCard).join('')}</div>`).join('')}
      ${loose.length ? `<h3 class="sx-sec">${h(t('others'))}</h3><div class="sx-grid">${loose.map(gridCard).join('')}</div>` : ''}`;
    stopArc = arc($('#sxArc'), hero);
  }
  function wireCards(root) {
    root.addEventListener('click', (e) => {
      const add = e.target.closest('[data-add]'); if (add) { e.stopPropagation(); const p = byId(+add.dataset.add); if (p && !sold(p)) addToList(p, 1, [], [], add); return; }
      const op = e.target.closest('[data-open]'); if (op) { const p = byId(+op.dataset.open); if (p) product(p); return; }
      const go = e.target.closest('[data-tab-go]'); if (go && root === $('#sxBody')) setTab(go.dataset.tabGo, go.dataset.cat ? +go.dataset.cat : null);
    });
  }
  wireCards($('#sxBody'));
  const TABS = ['you', 'new', 'food', 'gear'];
  function setTab(k, cat = null) {
    const dir = TABS.indexOf(k) >= TABS.indexOf(tab) ? 'r' : 'l';
    tab = k; catOnly = cat && cats.some((c) => c.id === cat) ? cat : null; $$('.sx-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === k)));
    $('#sxBody').dataset.tab = k;
    const u = new URL(location.href); u.searchParams.set('tab', k); u.searchParams.delete('section'); if (catOnly) u.searchParams.set('cat', String(catOnly)); else u.searchParams.delete('cat'); window.history.replaceState(history.state, '', u);
    paint();
    const body = $('#sxBody');
    body.classList.remove('sx-in-r', 'sx-in-l'); void body.offsetWidth; body.classList.add('sx-in-' + dir);
    $$('.sx-card, .sx-mini, .sx-cat', body).forEach((c, i) => c.style.setProperty('--i', String(Math.min(i, 12))));
  }
  $('.sx-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b && (b.dataset.tab !== tab || catOnly)) setTab(b.dataset.tab); });
  $('.sx-tabs').addEventListener('keydown', (e) => { if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; const ks = ['you', 'new', 'food', 'gear']; const k = ks[(ks.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : 3)) % 4]; setTab(k); $(`.sx-tabs [data-tab="${k}"]`).focus(); });
  const q0 = new URLSearchParams(location.search);
  // v8.26 back on Shop from another tab (no tab in the address): the same tab, category, search and place as before
  const mem = !q0.get('tab') && !q0.get('section') && !q0.get('cat') ? NX7.view.get('shop') : null;
  const start = mem ? mem.tab : q0.get('tab') || (q0.get('section') === 'gear' ? 'gear' : q0.get('section') === 'food' ? 'food' : 'you');
  paintCart(); setTab(['you', 'new', 'food', 'gear'].includes(start) ? start : 'you', mem ? mem.cat : +q0.get('cat') || null);
  const sxBody = $('#sxBody');
  if (mem) {
    const q = sxBody.querySelector('#sxQ'); if (q && mem.q) { q.value = mem.q; q.dispatchEvent(new Event('input')); }
    if (mem.y) NX7.restoreScroll(mem.y);
  }
  NX7.page.onLeave(() => { stopArc(); const q = sxBody.querySelector('#sxQ'); NX7.view.set('shop', { tab, cat: catOnly, q: q ? q.value : '', y: Math.round(scrollY) }); });
})();
