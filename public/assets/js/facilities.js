/* Facilities list (§5.2) with live open/closed state, pricing and a rate comparison table. */
(async function () {
  'use strict';
  const { t, h, $, svg, picture, money, pick, actIcon, fmtMinute, badge, reveal } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('hero-2', { sizes: '100vw', fallback: 'football' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_facilities'))}</span></nav>
    <p class="eyebrow">${h(t('nav_facilities'))}</p><h1>${h(t('facilities_title'))}</h1><p class="lead">${h(t('facilities_lead'))}</p></div></header>
    <section class="band"><div class="wrap"><div class="row" id="filters" role="group" aria-label="${h(t('filter'))}"></div><h2 class="sr-only">${h(t('nav_facilities'))}</h2><div class="grid g3" id="list" style="margin-top:16px">${NX7.skeleton(6)}</div></div></section>
    <section class="band tight"><div class="wrap"><div class="card"><h2>${h(t('rates_title'))}</h2><p class="muted">${h(t('rates_lead'))}</p><div class="table-wrap"><table class="table cards" id="rates"></table></div><p class="small muted" id="taxNote"></p></div></div></section>`;
  const r = await NX7.shell();
  if (!r.info) return NX7.errorState($('#list'), { message: NX7.t('err_generic') }, () => location.reload());
  const { activities: acts, settings: s } = r.info;
  const groups = [['all', 'all'], ['turf', 'shared_turf'], ['indoor', 'indoor']];
  const inGroup = (a, g) => g === 'all' || (g === 'turf' ? ['football', 'cricket', 'mini_bar_football'].includes(a.code) : !['football', 'cricket', 'mini_bar_football'].includes(a.code));
  let g = 'all';
  const paint = () => {
    $('#filters').innerHTML = groups.map(([k, l]) => `<button class="chip ${g === k ? 'on' : ''}" type="button" aria-pressed="${g === k}" data-g="${k}">${h(t(l))}</button>`).join('');
    $('#list').innerHTML = acts.filter((a) => inGroup(a, g)).map((a) => `<a class="card fac-card card-hover card-link reveal" href="/facility.html?code=${a.code}"><div class="media">${picture('activity-' + a.code, { fallback: a.code })}
      <div class="fac-badges"><span class="badge ${a.active ? 'b-ok' : 'b-bad'}">${h(a.active ? t('open_for_booking') : t('temporarily_closed'))}</span><span class="badge">${h(a.units.length)} ${h(a.units.length === 1 ? t('area') : t('areas'))}</span></div><span class="fac-icon">${actIcon(a.code)}</span></div>
      <div class="body"><h3>${h(pick(a, 'name'))}</h3><p class="muted small" style="margin:0">${h(pick(a, 'description'))}</p>
      <p class="small" style="margin:0">${svg('clock')} ${h(fmtMinute(a.open_minute))} – ${h(fmtMinute(a.close_minute))}</p>
      <div class="row between"><span class="price">${a.rates.price_set ? `${money(a.rates.from)}<small> / ${h(t('per_hour'))}</small>` : `<small>${h(t('price_not_set'))}</small>`}</span><span class="btn btn-sm btn-glass">${h(t('details'))} ${svg('arrow')}</span></div></div></a>`).join('');
    reveal();
  };
  $('#filters').addEventListener('click', (e) => { const b = e.target.closest('[data-g]'); if (b) { g = b.dataset.g; paint(); } });
  paint();
  $('#rates').innerHTML = `<thead><tr><th>${h(t('facility'))}</th><th>${h(t('normal_rate'))}</th><th>${h(t('peak_rate'))}</th><th>${h(t('peak_time'))}</th><th>${h(t('status'))}</th><th><span class="sr-only">${h(t('details'))}</span></th></tr></thead><tbody>${acts.map((a) => {
    const rt = a.rates || {};
    return `<tr><td data-label="${h(t('facility'))}"><span class="row nowrap">${actIcon(a.code)} <b>${h(pick(a, 'name'))}</b></span></td><td data-label="${h(t('normal_rate'))}" class="num">${rt.price_set && rt.normal != null ? money(rt.normal) : h(t('not_set'))}</td>
      <td data-label="${h(t('peak_rate'))}" class="num">${rt.peak ? money(rt.peak) : '—'}</td><td data-label="${h(t('peak_time'))}">${(rt.peak_windows || []).map((w) => `${h(w.from)}–${h(w.to)}`).join(', ') || '—'}</td>
      <td data-label="${h(t('status'))}">${badge(a.active ? 'open' : 'closed', a.active ? t('open_for_booking') : t('temporarily_closed'))}</td><td class="actions">${a.active ? `<a class="btn btn-sm btn-primary" href="/book.html?activity=${a.code}">${h(t('book_now'))}</a>` : ''}</td></tr>`;
  }).join('')}</tbody>`;
  $('#taxNote').textContent = pick(s, 'taxes_note');
})();
