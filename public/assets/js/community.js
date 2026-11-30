/* Player community (§15): everyone can see player requests and players; registered customers can create and join.
   Contact details are only revealed to the request owner and players who joined. Ratings stay off until enabled. */
(async function () {
  'use strict';
  const { t, h, $, $$, api, svg, picture, pick, badge, actIcon, fmtDay, digits, emptyState, toast, reveal, sampleTag } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const main = $('#main');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('section-community', { sizes: '100vw', fallback: 'football' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_community'))}</span></nav>
    <p class="eyebrow">${h(t('player_community'))}</p><h1>${h(t('community_title'))}</h1><p class="lead">${h(t('community_text'))}</p><div class="hero-ctas"><button class="btn btn-primary btn-lg" type="button" id="newReq">${svg('plus')} ${h(t('new_request'))}</button></div></div></header>
    <section class="band tight"><div class="wrap"><div class="tabs" role="tablist" id="tabs"><button role="tab" data-tab="req" aria-selected="true">${h(t('player_requests'))}</button><button role="tab" data-tab="players">${h(t('players'))}</button></div>
    <div class="row" id="sports" style="margin-bottom:12px"></div><h2 class="sr-only">${h(t('nav_community'))}</h2><div id="pane">${NX7.skeleton(4)}</div></div></section>`;
  const r = await NX7.shell();
  const acts = r.info ? r.info.activities : [];
  let data = null, tab = 'req', sport = '';
  $('#sports').innerHTML = [['', t('all')], ...acts.map((a) => [a.code, pick(a, 'name')])].map(([c, n]) => `<button type="button" class="chip ${c === sport ? 'on' : ''}" data-s="${c}" aria-pressed="${c === sport}">${c ? NX7.actIcon(c) : ''} ${h(n)}</button>`).join('');
  $('#sports').addEventListener('click', (e) => { const b = e.target.closest('[data-s]'); if (!b) return; sport = b.dataset.s; $$('#sports [data-s]').forEach((x) => { x.classList.toggle('on', x.dataset.s === sport); x.setAttribute('aria-pressed', String(x.dataset.s === sport)); }); load(); });
  NX7.tabs($('#tabs'), (k) => { tab = k; paint(); });
  function load() { NX7.load($('#pane'), async () => { data = await api.get('/api/public/community' + (sport ? '?sport=' + sport : '')); paint(); }); }
  function paint() {
    if (!data) return;
    if (tab === 'players') {
      const list = data.players.filter((p) => !sport || p.preferred_sport === sport);
      $('#pane').innerHTML = list.length ? `<div class="grid g3">${list.map((p) => `<div class="card pad-sm reveal"><div class="row nowrap"><span class="avatar">${p.photo ? `<img src="${h(p.photo)}" alt="">` : h(p.display_name[0])}</span><div><b>${h(p.display_name)}</b><div class="small muted">${p.preferred_sport ? h(pick(acts.find((a) => a.code === p.preferred_sport) || {}, 'name')) : ''} ${p.position ? '· ' + h(p.position) : ''}</div></div></div>
        <div class="row" style="margin-top:10px"><span class="chip">${h(t('lvl_' + p.experience))}</span>${p.available_time ? `<span class="chip">${svg('clock')} ${h(p.available_time)}</span>` : ''}${p.rating ? `<span class="chip accent">${svg('star')} ${h(digits(p.rating.avg))}</span>` : ''}</div></div>`).join('')}</div>`
        : emptyState({ icon: 'users', title: t('no_players'), text: t('no_players_d'), action: r.me.customer ? `<a class="btn btn-primary" href="/account/#/player">${h(t('create_profile'))}</a>` : '' });
    } else {
      $('#pane').innerHTML = data.requests.length ? `<div class="grid g2">${data.requests.map((q) => `<article class="card stack-sm reveal"><div class="row between"><span class="row nowrap"><span class="ico-circle">${actIcon(q.sport)}</span><b>${h(pick(acts.find((a) => a.code === q.sport) || { name_en: q.sport }, 'name'))}</b></span>${badge(q.status)} ${sampleTag(q.is_sample)}</div>
        <h3 style="margin:0">${h(t('needs_players', { n: digits(q.spots_left) }))}</h3><div class="row"><span class="chip">${svg('cal')} ${h(fmtDay(q.play_date))}</span><span class="chip">${svg('clock')} ${h(q.play_time)}</span><span class="chip">${h(t('lvl_' + q.level))}</span>${q.location ? `<span class="chip">${svg('pin')} ${h(q.location)}</span>` : ''}</div>
        ${q.description ? `<p class="muted" style="margin:0">${h(q.description)}</p>` : ''}<div class="meter" role="img" aria-label="${h(t('joined_n', { n: digits(q.joined_count), m: digits(q.players_needed) }))}"><i style="width:${Math.round((q.joined_count / q.players_needed) * 100)}%"></i></div>
        <div class="row between"><span class="small muted">${h(t('by'))} ${h(q.owner_name)} · ${h(t('joined_n', { n: digits(q.joined_count), m: digits(q.players_needed) }))}</span>
        ${q.mine ? `<span class="chip accent">${h(t('your_request'))}</span>` : q.joined ? `<button class="btn btn-sm btn-glass" type="button" data-leave="${q.id}">${h(t('leave'))}</button>` : q.status === 'open' ? `<button class="btn btn-sm btn-primary" type="button" data-join="${q.id}">${svg('plus')} ${h(t('join'))}</button>` : ''}</div>
        ${q.contact ? `<p class="note ok" style="margin:0">${svg('phone')} ${h(t('contact'))}: ${h(q.contact)}</p>` : ''}</article>`).join('')}</div>`
        : emptyState({ icon: 'users', title: t('no_requests'), text: t('no_requests_d') });
    }
    reveal();
  }
  $('#pane').addEventListener('click', async (e) => {
    const j = e.target.closest('[data-join]'), l = e.target.closest('[data-leave]');
    if (!j && !l) return;
    if (!r.me.customer) { location.href = '/login.html?next=/community.html'; return; }
    try {
      if (j) { const msg = await NX7.askReason(t('join'), { label: t('message_optional'), okLabel: t('join'), optional: true }); if (msg == null) return; await api.post(`/api/me/community/${j.dataset.join}/join`, { message: msg }); NX7.confetti(); toast(t('joined')); }
      else { await api.post(`/api/me/community/${l.dataset.leave}/leave`); toast(t('left')); }
      load();
    } catch (err) { toast(err.message, 'err'); }
  });
  $('#newReq').addEventListener('click', async () => {
    if (!r.me.customer) { location.href = '/login.html?next=/community.html'; return; }
    await NX7.modal({ title: t('new_request'), body: `<form id="rf" class="form-grid" novalidate><div class="field"><label for="sp">${h(t('sport'))}</label><select id="sp" name="sport" class="input">${acts.map((a) => `<option value="${a.code}">${h(pick(a, 'name'))}</option>`).join('')}</select></div>
      <div class="field"><label for="pn">${h(t('players_needed'))}</label><input id="pn" name="players_needed" type="number" min="1" max="30" value="2"></div><div class="field"><label for="pd">${h(t('date'))}</label><input id="pd" name="play_date" type="date" value="${r.info.today}"></div>
      <div class="field"><label for="pt">${h(t('time'))}</label><input id="pt" name="play_time" class="input"></div><div class="field"><label for="lv">${h(t('level'))}</label><select id="lv" name="level" class="input">${['any', 'beginner', 'intermediate', 'advanced'].map((l) => `<option value="${l}">${h(t('lvl_' + l))}</option>`).join('')}</select></div>
      <div class="field"><label for="lc">${h(t('location'))}</label><input id="lc" name="location" class="input" value="${h(r.info.settings.business_name)}"></div><div class="field"><label for="ct">${h(t('contact_info'))}</label><input id="ct" name="contact" class="input" value="${h(r.me.customer.mobile)}"><span class="hint">${h(t('contact_hint'))}</span></div>
      <div class="field full"><label for="ds">${h(t('description'))}</label><textarea id="ds" name="description" class="input" maxlength="500"></textarea></div></form>`, onOpen: (m) => NX7.timePicker($('#pt', m)),
    actions: [{ label: t('cancel'), value: null }, { label: t('post_request'), cls: 'btn-primary', handler: async (m) => { await api.post('/api/me/community', NX7.formData($('#rf', m))); toast(t('request_posted')); load(); } }] });
  });
  load();
})();
