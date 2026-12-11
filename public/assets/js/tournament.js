/* Tournament detail (§16): overview, teams, fixtures (group/league list + knockout bracket), points table,
   leaderboard, winner, team registration with players, and fee payment through the normal TrxID flow. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, picture, money, pick, badge, actIcon, fmtDay, digits, qs, emptyState, toast } = NX7;
  await NX7.info().catch(() => {}); // media slots + brand before the first picture()
  const code = qs('code') || '';
  const main = $('#main');
  // v8.20 start with the same photo-hero frame the page ends with, so the overlay header never re-lays out #main (layout jump)
  main.innerHTML = `<header class="page-hero has-photo" aria-busy="true"><div class="bg"></div><div class="wrap"><div class="skel" style="height:22px;width:40%"></div><div class="skel" style="height:44px;width:70%;margin-top:16px"></div></div></header>${NX7.skeleton(2)}`;
  const r = await NX7.shell({ active: '/tournaments.html' });
  let tr, methods = [];
  // v8.28.1 no code in the address (an old or cut-off link): "not found" instead of a broken page
  try { tr = code ? (await api.get('/api/public/tournaments/' + encodeURIComponent(code))).tournament : null; if (!tr) throw new Error(t('tournament_not_found')); } catch (e) {
    main.innerHTML = `<div class="wrap band">${emptyState({ icon: 'trophy', title: t('not_found'), text: e.message, action: `<a class="btn btn-primary" href="/tournaments.html">${h(t('nav_tournaments'))}</a>` })}</div>`; return;
  }
  document.title = `${pick(tr, 'name')} · ${r.info.settings.business_name}`;
  methods = r.info.payment_methods.filter((m) => m.available && m.code !== 'cash');
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${tr.image ? `<img src="${h(tr.image)}" alt="">` : picture('section-tournaments', { sizes: '100vw', fallback: tr.sport })}</div><div class="wrap">
      <nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <a href="/tournaments.html">${h(t('nav_tournaments'))}</a> / <span>${h(pick(tr, 'name'))}</span></nav>
      <div class="row">${badge(tr.event_state || tr.status)} ${NX7.sampleTag(tr.is_sample)} <span class="chip" style="background:rgba(16,23,19,.45);color:#F4F6F2">${actIcon(tr.sport)} ${h(t('fmt_' + tr.format))}</span></div>
      <h1 style="margin-top:12px">${h(pick(tr, 'name'))}</h1><div class="stat-strip" style="margin-top:12px"><div class="s"><b>${h(tr.registration_fee ? money(tr.registration_fee) : t('free'))}</b><span>${h(t('registration_fee'))}</span></div><div class="s"><b>${h(money(tr.prize_money))}</b><span>${h(t('prize_money'))}</span></div><div class="s"><b>${tr.spots_left == null ? '∞' : h(digits(tr.spots_left))}</b><span>${h(t('spots_left_teams'))}</span></div></div>
      <div class="tr-hero-cta">${tr.registered ? `<span class="tr-reg is-done lg">${svg('check')} ${h(t('tr_registered'))}</span>` : tr.reg === 'open' ? `<button class="btn btn-primary btn-lg tr-cta-big" type="button" id="regCta">${svg('trophy')} ${h(t('tr_register_now'))}</button><span class="tr-spots">${h(tr.spots_left == null ? t('tr_no_limit') : t('tr_spots_left', { n: digits(tr.spots_left) }))}</span>` : tr.reg === 'full' ? `<span class="tr-reg is-full lg">${svg('users')} ${h(t('tr_full'))}</span>` : `<span class="tr-reg is-closed lg">${svg('lock')} ${h(t('registration_closed'))}</span>${tr.reg_reason ? `<small class="tr-why">${h(NX7.regReason(tr))}</small>` : ''}`}</div>
      ${tr.winner ? `<p class="note ok" style="margin-top:16px">${svg('crown')} ${h(t('winner'))}: <b>${h(tr.winner.name)}</b> ${h(tr.winner.note || '')}</p>` : ''}</div></header>
    <section class="band tight"><div class="wrap"><div class="tabs" role="tablist" id="tabs">${['overview', 'teams', 'fixtures', 'table', 'leaders', 'register'].map((k, i) => `<button role="tab" data-tab="${k}" aria-selected="${i === 0}">${h(t('tt_' + k))}</button>`).join('')}</div><div id="pane"></div></div></section>`;
  const panes = {
    overview: () => `<div class="split"><div class="card stack"><h2 style="font-size:var(--fs-h3)">${h(t('about_tournament'))}</h2><p>${h(pick(tr, 'description') || '—')}</p>${tr.rules_en ? `<h3>${h(t('rules'))}</h3><p class="muted" style="white-space:pre-line">${h(tr.rules_en)}</p>` : ''}</div>
      <div class="card"><dl class="kv"><dt>${h(t('dates'))}</dt><dd>${h(fmtDay(tr.start_date, { year: true }))} – ${h(fmtDay(tr.end_date, { year: true }))}</dd><dt>${h(t('registration_deadline'))}</dt><dd>${tr.registration_deadline ? h(fmtDay(tr.registration_deadline, { year: true })) : '—'}</dd>
      <dt>${h(t('team_size'))}</dt><dd>${h(digits(tr.team_size_min))}–${tr.team_size_max == null ? '∞' : h(digits(tr.team_size_max))}</dd><dt>${h(t('max_teams'))}</dt><dd>${tr.max_teams == null ? h(t('no_limit')) : h(digits(tr.max_teams))}</dd><dt>${h(t('prize'))}</dt><dd>${h(money(tr.prize_money))} ${h(tr.prize_note || '')}</dd></dl></div></div>`,
    teams: () => tr.teams.length ? `<div class="grid g3">${tr.teams.map((x) => `<div class="card pad-sm row"><span class="avatar">${h(x.name[0])}</span><div><b>${h(x.name)}</b><div class="small muted">${x.group_name ? h(t('group')) + ' ' + h(x.group_name) + ' · ' : ''}${h(digits(x.players))} ${h(t('players'))}</div></div></div>`).join('')}</div>` : emptyState({ icon: 'users', title: t('no_teams'), text: t('no_teams_d') }),
    fixtures: () => {
      if (!tr.matches.length) return emptyState({ icon: 'cal', title: t('no_fixtures'), text: t('no_fixtures_d') });
      const ko = tr.matches.filter((m) => !['league', 'group'].includes(m.stage)), rr = tr.matches.filter((m) => ['league', 'group'].includes(m.stage));
      const row = (m) => `<div class="match"><div class="row between small muted"><span>M${h(digits(m.match_no))} · ${h(m.stage_label)}</span><span>${h(m.when || t('time_tbc'))}</span></div>
        <div class="team ${m.winner && m.winner === m.home ? 'win' : ''}"><span>${h(m.home)}</span><b class="num">${m.home_score ?? ''}</b></div><div class="team ${m.winner && m.winner === m.away ? 'win' : ''}"><span>${h(m.away)}</span><b class="num">${m.away_score ?? ''}</b></div></div>`;
      const stages = [...new Set(ko.map((m) => m.stage))];
      return `${rr.length ? `<div class="grid g3">${rr.map(row).join('')}</div>` : ''}${ko.length ? `<h3 style="margin-top:20px">${h(t('knockout'))}</h3><div class="bracket">${stages.map((s) => `<div class="col"><p class="eyebrow">${h(ko.find((m) => m.stage === s).stage_label)}</p>${ko.filter((m) => m.stage === s).map(row).join('')}</div>`).join('')}</div>` : ''}`;
    },
    table: () => {
      const groups = Object.entries(tr.standings);
      if (!groups.length || !groups.some(([, rows]) => rows.length)) return emptyState({ icon: 'chart', title: t('no_table'), text: t('no_table_d') });
      return groups.map(([g, rows]) => `<div class="card" style="margin-bottom:16px"><h3>${g === 'League' ? h(t('league')) : h(t('group')) + ' ' + h(g)}</h3><div class="table-wrap"><table class="table table-standings"><thead><tr><th>#</th><th>${h(t('team'))}</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>${h(t('pts'))}</th></tr></thead><tbody>
        ${rows.map((x, i) => `<tr><td>${digits(i + 1)}</td><td><b>${h(x.team)}</b></td><td>${digits(x.p)}</td><td>${digits(x.w)}</td><td>${digits(x.d)}</td><td>${digits(x.l)}</td><td>${digits(x.gf)}</td><td>${digits(x.ga)}</td><td>${digits(x.gd)}</td><td class="pts">${digits(x.pts)}</td></tr>`).join('')}</tbody></table></div></div>`).join('');
    },
    leaders: () => tr.leaderboard.length ? `<div class="card"><ul class="list">${tr.leaderboard.map((p, i) => `<li><span class="ico-circle">${i < 3 ? svg('crown') : digits(i + 1)}</span><div style="flex:1"><b>${h(p.name)}</b><div class="small muted">${h(p.team)}</div></div><b class="num">${digits(p.goals)} ${h(t('goals'))}</b></li>`).join('')}</ul></div>` : emptyState({ icon: 'star', title: t('no_leaders'), text: t('no_leaders_d') }),
    register: () => {
      const mine = tr.my_teams || [];
      const myHtml = mine.map((x) => `<div class="card pad-sm stack-sm"><div class="row between"><b>${h(x.name)}</b><span class="row">${badge(x.status)} ${badge(x.payment_status)}</span></div>
        ${x.fee_amount > x.paid_amount && x.status !== 'rejected' && x.status !== 'withdrawn' ? `<button class="btn btn-sm btn-primary" type="button" data-pay="${x.id}" data-due="${x.fee_amount - x.paid_amount}">${svg('wallet')} ${h(t('pay_fee'))} (${money(x.fee_amount - x.paid_amount)})</button>` : ''}</div>`).join('');
      if (tr.reg === 'closed') return `${myHtml}${emptyState({ icon: 'lock', title: t('registration_closed'), text: tr.reg_reason ? NX7.regReason(tr) : t('registration_closed_d') })}`; // v8.25 the real reason
      if (tr.reg === 'full') return `${myHtml}${emptyState({ icon: 'users', title: t('tr_full'), text: t('tr_full_d') })}`;
      if (!r.me.customer) return emptyState({ icon: 'login', title: t('login_to_register'), text: t('login_to_register_d'), action: `<a class="btn btn-primary" href="/login.html?next=${encodeURIComponent(location.pathname + location.search)}">${h(t('login'))}</a>` });
      return `${myHtml}<form class="card stack" id="regForm" novalidate style="margin-top:12px"><h2 style="font-size:var(--fs-h3)">${h(t('register_team'))}</h2><div class="form-grid">
        <div class="field"><label for="tn">${h(t('team_name'))}</label><input id="tn" name="team_name" class="input" required></div>
        <div class="field"><label for="cn">${h(t('captain'))}</label><input id="cn" name="captain_name" class="input" value="${h(r.me.customer.full_name)}"></div>
        <div class="field"><label for="cm">${h(t('captain_mobile'))}</label><input id="cm" name="captain_mobile" class="input" value="${h(r.me.customer.mobile)}"></div>
        <div class="field"><label for="uid">${h(t('user_id'))}</label><input id="uid" name="user_id" class="input num" value="${h(r.me.customer.customer_code || '')}" autocomplete="off" spellcheck="false"><span class="hint">${h(t('user_id_hint'))}</span></div></div>
        <div class="field"><span class="label">${h(t('players'))} (${h(digits(tr.team_size_min))}–${tr.team_size_max == null ? '∞' : h(digits(tr.team_size_max))})</span><div id="players" class="stack-sm"></div><input type="hidden" name="players"><button class="btn btn-sm btn-glass" type="button" id="addP">${svg('plus')} ${h(t('add_player'))}</button></div>
        <p class="note">${svg('info')} ${h(tr.registration_fee ? t('fee_after_register', { f: money(tr.registration_fee) }) : t('free_registration'))}</p>
        <button class="btn btn-primary btn-lg" type="submit">${svg('trophy')} ${h(t('register_team'))}</button><p class="form-err" hidden></p></form>`;
    },
  };
  const show = (k) => {
    $('#pane').innerHTML = `<div class="view">${panes[k]()}</div>`;
    if (k === 'register' && $('#regForm')) {
      const add = (n = '') => { $('#players').insertAdjacentHTML('beforeend', `<div class="row nowrap"><input class="input" data-p placeholder="${h(t('player_name'))}" value="${h(n)}" aria-label="${h(t('player_name'))}"><button class="icon-btn" type="button" data-rm aria-label="${h(t('remove'))}">${svg('x')}</button></div>`); };
      for (let i = 0; i < tr.team_size_min; i++) add(i === 0 ? r.me.customer.full_name : '');
      $('#addP').addEventListener('click', () => add());
      $('#players').addEventListener('click', (e) => { if (e.target.closest('[data-rm]')) e.target.closest('.row').remove(); });
      NX7.bindForm($('#regForm'), async (d) => {
        d.players = $$('[data-p]').map((i) => ({ name: i.value.trim() })).filter((p) => p.name);
        await api.post(`/api/me/tournaments/${encodeURIComponent(tr.code)}/register`, d);
        NX7.notify.achievement(t('team_registered'), { title: t('nav_tournaments') }); location.reload();
      });
    }
    $$('[data-pay]').forEach((b) => b.addEventListener('click', () => payFee(+b.dataset.pay, +b.dataset.due)));
  };
  async function payFee(teamId, due) {
    if (!methods.length) return toast(t('no_online_methods'), 'err');
    let shot = null;
    await NX7.modal({ title: t('pay_fee'), onOpen: (m) => { shot = NX7.shotWire($('#pf', m)); }, body: `<form id="pf" class="stack" novalidate><div class="field"><label for="pm">${h(t('method'))}</label><select id="pm" name="method" class="input">${methods.map((m) => `<option value="${m.code}">${h(pick(m, 'name'))} — ${h(m.receiving_number)}${m.accept_send_money === false ? ` (${h(t('payment_only'))})` : ''}</option>`).join('')}</select></div>
      <div class="field"><label for="pa">${h(t('amount_sent'))}</label><input id="pa" name="amount" type="number" value="${due}"></div><div class="field"><label for="pt">${h(t('trx_id'))}</label>${NX7.trxInput('pt')}</div>
      <div class="field"><label for="ps">${h(t('contact_number'))}</label>${NX7.contactInput('ps')}</div><p class="note">${svg('shield')} ${h(t('trx_note'))}</p></form>`,
    actions: [{ label: t('cancel'), value: null }, { label: t('submit_payment'), cls: 'btn-primary', handler: async (m) => { const form = $('#pf', m); const f = NX7.formData(form); try { await NX7.paySubmit(`/api/me/tournaments/teams/${teamId}/payments`, form, shot, { amount: +f.amount }); } catch (e) { NX7.showErr(form, e); return false; } toast(t('payment_submitted')); setTimeout(() => location.reload(), 600); } }] });
  }
  const tb = NX7.tabs($('#tabs'), show);
  show('overview');
  if (qs('tab') && panes[qs('tab')]) tb.set(qs('tab'));
  $('#regCta')?.addEventListener('click', () => { tb.set('register'); $('#tabs').scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth', block: 'start' }); });
})();
