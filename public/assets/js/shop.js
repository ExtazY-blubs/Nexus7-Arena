/* Shop (§19) in two sections: Food & Drinks and Sports Gear (?section=food|gear). Every visible product with image, name,
   category, description, price and availability.
   Hidden products never appear; sold-out ones stay visible with a clear "Sold out" label. Online ordering is off in v1. */
(async function () {
  'use strict';
  const { t, h, $, $$, api, svg, picture, money, pick, badge, emptyState, reveal, sampleTag } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('section-shop', { sizes: '100vw', fallback: 'pool_8ball' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_shop'))}</span></nav>
    <p class="eyebrow">${h(t('shop_refreshments'))}</p><h1>${h(t('shop_title'))}</h1><p class="lead">${h(t('shop_lead'))}</p></div></header>
    <section class="band tight"><div class="wrap"><div class="shop-sections" role="tablist" aria-label="${h(t('shop_title'))}">${[['food', 'coffee', t('shop_food')], ['gear', 'trophy', t('shop_gear')]].map(([k, ic, l]) => `<button type="button" role="tab" class="shop-sec" id="sec-${k}" data-s="${k}" aria-selected="false">${svg(ic)}<span>${h(l)}</span></button>`).join('')}</div><p class="small muted" id="secLead" style="margin:0 0 12px"></p><div class="toolbar"><input class="input" id="q" type="search" placeholder="${h(t('search_menu'))}" aria-label="${h(t('search_menu'))}"><div class="row" id="cats"></div></div><h2 class="sr-only">${h(t('shop_refreshments'))}</h2><div class="grid g4" id="list">${NX7.skeleton(8)}</div>
    <p class="note" style="margin-top:20px">${svg('store')} ${h(t('order_at_counter'))}</p></div></section>`;
  await NX7.shell();
  let all = [], cats = [], cat = 0;
  let section = new URLSearchParams(location.search).get('section') === 'gear' ? 'gear' : 'food';
  NX7.load($('#list'), async () => {
    const d = await api.get('/api/public/products');
    all = d.products; cats = d.categories;
    setSection(section, false);
  });
  const secOf = (x) => (x.section === 'gear' ? 'gear' : 'food');
  function setSection(k, push = true) {
    section = k; cat = 0;
    $$('[data-s]').forEach((b) => { const on = b.dataset.s === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; });
    $('#secLead').textContent = k === 'gear' ? t('gear_lead') : '';
    $('#cats').innerHTML = [[0, t('all')], ...cats.filter((c) => secOf(c) === k && all.some((p) => p.category_id === c.id)).map((c) => [c.id, pick(c, 'name')])].map(([id, n]) => `<button type="button" class="chip ${id === cat ? 'on' : ''}" aria-pressed="${id === cat}" data-c="${id}">${h(n)}</button>`).join('');
    if (push) history.replaceState(null, '', `?section=${k}`);
    paint();
  }
  function paint() {
    const q = $('#q').value.trim().toLowerCase();
    const list = all.filter((p) => secOf(p) === section && (!cat || p.category_id === cat) && (!q || `${p.name_en} ${p.name_bn || ''}`.toLowerCase().includes(q)));
    $('#list').innerHTML = list.length ? list.map((p) => `<article class="card pad-sm prod-card reveal"><div class="media ${p.availability === 'sold_out' ? 'sold' : ''}" data-label="${h(t('s_sold_out'))}">${p.image ? `<img src="${h(p.image)}" alt="${h(pick(p, 'name'))}" loading="lazy" width="480" height="480">${p.image.startsWith('/assets/menu/') && NX7.settingsNow().photos_are_stock === true ? `<span class="photo-tag">${h(t('stock_photo'))}</span>` : ''}` : NX7.productArt(p)}</div>
      <div class="stack-sm" style="margin-top:10px"><div class="row between"><h3 style="font-size:1.05rem;margin:0">${h(pick(p, 'name'))} ${sampleTag(p.is_sample)}</h3><span class="price-big">${p.selling_price ? h(money(p.selling_price)) : `<small>${h(t('price_at_counter'))}</small>`}</span></div>
      <div class="row between"><span class="chip">${h(pick(p, 'category') || t('others'))}</span>${badge(p.availability)}</div>${pick(p, 'description') ? `<p class="small muted" style="margin:0">${h(pick(p, 'description'))}</p>` : ''}</div></article>`).join('')
      : emptyState({ icon: 'coffee', title: all.length ? t('no_match') : t('no_products'), text: all.length ? t('try_other_search') : t('no_products_d') });
    reveal();
  }
  $('#q').addEventListener('input', paint);
  $('.shop-sections').addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (b && b.dataset.s !== section) setSection(b.dataset.s); });
  $('.shop-sections').addEventListener('keydown', (e) => { if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return; const k = section === 'food' ? 'gear' : 'food'; setSection(k); $('#sec-' + k).focus(); });
  $('#cats').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; cat = +b.dataset.c; $('#cats').querySelectorAll('[data-c]').forEach((x) => { x.classList.toggle('on', +x.dataset.c === cat); x.setAttribute('aria-pressed', String(+x.dataset.c === cat)); }); paint(); });
})();
