/* Facilities list (§5.2) with live open/closed state, pricing and a rate comparison table. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, svg, picture, money, pick, actIcon, fmtMinute, badge, reveal } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('hero-2', { sizes: '100vw', fallback: 'football' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_facilities'))}</span></nav>
    <p class="eyebrow">${h(t('nav_facilities'))}</p><h1>${h(t('facilities_title'))}</h1><p class="lead">${h(t('facilities_lead'))}</p></div></header>
    <section class="band"><div class="wrap"><div class="row" id="filters" role="group" aria-label="${h(t('filter'))}"></div><h2 class="sr-only">${h(t('nav_facilities'))}</h2><div class="fac-grid" id="list" style="margin-top:16px">${NX7.skeleton(6)}</div></div></section>
    <section class="band tight"><div class="wrap"><div class="card"><h2>${h(t('rates_title'))}</h2><p class="muted">${h(t('rates_lead'))}</p><div class="table-wrap"><table class="table cards" id="rates"></table></div><p class="small muted" id="taxNote"></p></div></div></section>`;
  const r = await NX7.shell();
  if (!r.info) return NX7.errorState($('#list'), { message: NX7.t('err_generic') }, () => location.reload());
  const { activities: acts, settings: s } = r.info;
  const groups = [['all', 'all'], ['turf', 'shared_turf'], ['indoor', 'indoor']];
  const inGroup = (a, g) => g === 'all' || (g === 'turf' ? ['football', 'cricket', 'mini_bar_football'].includes(a.code) : !['football', 'cricket', 'mini_bar_football'].includes(a.code));
  let g = 'all';
  const paint = () => {
    $('#filters').innerHTML = groups.map(([k, l]) => `<button class="chip ${g === k ? 'on' : ''}" type="button" aria-pressed="${g === k}" data-g="${k}">${h(t(l))}</button>`).join('');
    const shown = acts.filter((a) => inGroup(a, g)); const sizes = NX7.facSizes(shown.length);
    $('#list').innerHTML = shown.map((a, i) => NX7.facCard(a, { settings: s, size: sizes[i], units: true })).join('') + (g === 'turf' ? '' : NX7.foodTile('food-card'));
    reveal();
  };
  $('#filters').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) { g = b.dataset.g; paint(); } });
  paint();
  $('#rates').innerHTML = `<thead><tr><th>${h(t('facility'))}</th><th>${h(t('booked_as'))}</th><th>${h(t('normal_rate'))}</th><th>${h(t('peak_rate'))}</th><th>${h(t('peak_time'))}</th><th>${h(t('advance_short'))}</th><th>${h(t('status'))}</th><th><span class="sr-only">${h(t('details'))}</span></th></tr></thead><tbody>${acts.map((a) => {
    const rt = a.rates || {};
    const hm = (v) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(v || '')); return m ? NX7.fmtMinute(+m[1] * 60 + +m[2]) : String(v || ''); }; // v8.20 12-hour like the rest of the site
    return `<tr><td data-label="${h(t('facility'))}"><span class="row nowrap">${actIcon(a.code)} <b>${h(pick(a, 'name'))}</b></span></td><td data-label="${h(t('booked_as'))}">${h(NX7.areaKind(a))}</td><td data-label="${h(t('normal_rate'))}" class="num">${rt.price_set && rt.normal != null ? h(NX7.rateText(a, rt.normal, s)) : h(t('not_set'))}</td>
      <td data-label="${h(t('peak_rate'))}" class="num">${rt.peak && rt.peak !== rt.normal ? h(NX7.rateText(a, rt.peak, s)) : '—'}</td><td data-label="${h(t('peak_time'))}">${(rt.peak_windows || []).map((w) => `${h(hm(w.from))} – ${h(hm(w.to))}`).join(', ') || '—'}</td>
      <td data-label="${h(t('advance_short'))}" class="num">${h(NX7.advanceText(a, s))}</td><td data-label="${h(t('status'))}">${badge(...NX7.facState(a))}</td><td class="actions">${a.active ? `<a class="btn btn-sm btn-primary" href="/book.html?activity=${a.code}">${h(t('book_now'))}</a>` : ''}</td></tr>`;
  }).join('')}</tbody>`;
  $('#taxNote').textContent = pick(s, 'taxes_note');
})();
