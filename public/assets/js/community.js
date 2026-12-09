/* Player community (§15 + v6.0 social hub): Community feed (posts with photos, ratings, likes, comments), Find players
   (search by name, add friends), My friends (requests, chat, remove) and Player requests (need players for a game).
   Reading is open to everyone; posting, liking, commenting and friends need an account. Contact details stay private. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, $$, api, svg, picture, pick, badge, actIcon, fmtDay, digits, emptyState, toast, reveal, sampleTag, ago } = NX7;
  const info0 = await NX7.info().catch(() => null); // media slots + brand before the first picture()
  const main = $('#main');
  const TABS = [['feed', 'tab_feed'], ['find', 'tab_find'], ['friends', 'tab_friends'], ['requests', 'player_requests']];
  const start = TABS.some(([k]) => k === location.hash.slice(1)) ? location.hash.slice(1) : 'feed';
  main.innerHTML = `<header class="page-hero has-photo"><div class="bg">${picture('section-community', { sizes: '100vw', fallback: 'football' })}</div><div class="wrap"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('nav_community'))}</span></nav>
    <p class="eyebrow">${h(t('player_community'))}</p><h1>${h(t('community_title'))}</h1><p class="lead">${h(t('community_text'))}</p><div class="hero-ctas"><button class="btn btn-primary btn-lg" type="button" id="newPost">${svg('plus')} ${h(t('new_post'))}</button><button class="btn btn-glass btn-lg" type="button" id="newReq">${svg('users')} ${h(t('new_request'))}</button></div></div></header>
    <section class="band tight"><div class="wrap"><div class="tabs cm-tabs" role="tablist" id="tabs">${TABS.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${k === start}">${h(t(l))}<span class="count" data-tc="${k}" hidden></span></button>`).join('')}</div>
    <div class="row" id="filters" style="margin-bottom:12px"></div><h2 class="sr-only" id="paneTitle">${h(t('nav_community'))}</h2><div id="pane">${NX7.skeleton(4)}</div></div></section>`;
  // v8.26.3 the filter chips only need the facility list, which is already here, so they are drawn with the page instead
  // of after the sign-in check: on a slow phone they used to appear later and push the list already on screen down.
  const acts = (info0 && info0.activities) || [];
  let tab = start, sport = '', category = '';
  paintFilters();
  const r = await NX7.shell();
  const me = r.me.customer;
  const actName = (c) => pick(acts.find((a) => a.code === c) || { name_en: c }, 'name');
  const needLogin = (next = '/community.html#' + tab) => { location.href = '/login.html?next=' + encodeURIComponent(next); };
  const loginNote = () => `<p class="note" style="margin-bottom:14px">${svg('info')} ${h(t('login_to_join'))} <a href="/login.html?next=${encodeURIComponent('/community.html#' + tab)}">${h(t('login'))}</a></p>`;
  const av = (p, cls = '') => `<span class="avatar ${cls}">${p.photo ? `<img src="${h(p.photo)}" alt="" loading="lazy">` : h((p.name || '?')[0])}</span>`;
  const stars = (n) => `<span class="cm-stars" role="img" aria-label="${h(digits(n))}/5">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;

  // ---------------------------------------------------------------- filters (sport for feed / requests, category for feed)
  function paintFilters() {
    const f = $('#filters');
    if (tab === 'friends' || tab === 'find') { f.innerHTML = ''; f.hidden = true; return; }
    f.hidden = false;
    const cats = tab === 'feed' ? [['', t('all_posts')], ['match', t('post_cat_match')], ['experience', t('post_cat_experience')], ['service', t('post_cat_service')], ['general', t('post_cat_general')]] : [];
    f.innerHTML = (cats.length ? `<div class="row cm-cats">${cats.map(([c, n]) => `<button type="button" class="chip ${c === category ? 'on' : ''}" data-c="${c}" aria-pressed="${c === category}">${h(n)}</button>`).join('')}</div>` : '')
      + `<div class="row">${[['', t('all')], ...acts.map((a) => [a.code, pick(a, 'name')])].map(([c, n]) => `<button type="button" class="chip ${c === sport ? 'on' : ''}" data-s="${c}" aria-pressed="${c === sport}">${c ? actIcon(c) : ''} ${h(n)}</button>`).join('')}</div>`;
  }
  $('#filters').addEventListener('click', (e) => {
    const s = e.target.closest('[data-s]'), c = e.target.closest('[data-c]');
    if (s) sport = s.dataset.s; else if (c) category = c.dataset.c; else return;
    paintFilters(); show();
  });

  // ---------------------------------------------------------------- feed
  let posts = [], more = false, communityData = null;
  const postCard = (p) => `<article class="card cm-post reveal" data-post="${p.id}">
      <header class="cm-ph">${av(p.author)}<div class="cm-pw"><b>${h(p.author.name)}</b> ${sampleTag(p.author.is_sample)}<small class="muted">${h(ago(p.at))}</small></div>
        <span class="row" style="gap:6px"><span class="chip">${h(t('post_cat_' + p.category))}</span>${p.sport ? `<span class="chip">${actIcon(p.sport)} ${h(actName(p.sport))}</span>` : ''}</span></header>
      ${p.rating ? stars(p.rating) : ''}<p class="cm-body">${h(p.body).replace(/\n/g, '<br>')}</p>${p.edited_by_staff ? `<small class="cm-edited">✎ ${h(t('edited_by_staff'))}</small>` : ''}
      ${p.image ? `<div class="cm-img"><img src="${h(p.image)}" alt="${h(t('post_photo'))}" loading="lazy" decoding="async"></div>` : ''}
      <footer class="cm-actions"><button type="button" class="cm-act${p.liked ? ' on' : ''}" data-like aria-pressed="${p.liked}">${svg('heart')}<i class="sr-only">${h(t('like'))}</i><span>${h(digits(p.likes))}</span></button>
        <button type="button" class="cm-act" data-cm aria-expanded="false">${svg('chat')}<i class="sr-only">${h(t('comments'))}</i><span>${h(digits(p.comments))}</span></button>
        ${p.mine ? `<button type="button" class="cm-act cm-del" data-del aria-label="${h(t('post_delete'))}">${svg('trash')}</button>` : `<button type="button" class="cm-act cm-del" data-report-post aria-label="${h(t('report_post'))}">${svg('flag')}</button>`}</footer>
      <div class="cm-comments" hidden></div></article>`;
  async function loadFeed(append = false) {
    const qs = new URLSearchParams({ ...(sport ? { sport } : {}), ...(category ? { category } : {}), ...(append && posts.length ? { before: posts[posts.length - 1].id } : {}) });
    const d = await api.get('/api/public/community?' + qs);
    communityData = d;
    posts = append ? posts.concat(d.posts) : d.posts; more = d.posts.length >= 20;
  }
  function paintFeed() {
    const pane = $('#pane');
    pane.innerHTML = (me ? '' : loginNote()) + (posts.length ? `<div class="cm-feed">${posts.map(postCard).join('')}</div>${more ? `<p style="text-align:center;margin-top:14px"><button class="btn btn-glass" type="button" id="moreBtn">${h(t('load_more'))}</button></p>` : ''}`
      : emptyState({ icon: 'chat', title: t('no_posts'), text: t('no_posts_d'), action: `<button class="btn btn-primary" type="button" data-newpost>${svg('plus')} ${h(t('new_post'))}</button>` }));
    reveal();
  }
  async function toggleComments(card, open) {
    const box = $('.cm-comments', card), btn = $('[data-cm]', card);
    if (!open) { box.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }
    box.hidden = false; btn.setAttribute('aria-expanded', 'true');
    box.innerHTML = `<div class="skel" style="height:40px"></div>`;
    try {
      const d = await api.get(`/api/public/community/posts/${card.dataset.post}/comments`);
      paintComments(card, d.comments);
    } catch (e) { NX7.errorState(box, e, () => toggleComments(card, true)); }
  }
  function paintComments(card, list) {
    const box = $('.cm-comments', card), id = card.dataset.post;
    box.innerHTML = (list.length ? `<ul class="cm-clist">${list.map((c) => `<li>${av(c.author, 'sm')}<div style="flex:1"><b>${h(c.author.name)}</b> <small class="muted">${h(ago(c.at))}</small><p>${h(c.body)}</p></div>${me && !c.mine ? `<button type="button" class="linkbtn small" data-report-comment="${c.id}">${h(t('report'))}</button>` : ''}</li>`).join('')}</ul>` : `<p class="muted small">${h(t('no_comments'))}</p>`)
      + (me ? `<form class="cm-cform" novalidate><label class="sr-only" for="cc${id}">${h(t('write_comment'))}</label><input id="cc${id}" class="input" maxlength="600" placeholder="${h(t('write_comment'))}" autocomplete="off"><button class="btn btn-primary btn-sm" type="submit" aria-label="${h(t('send'))}">${svg('send')}</button></form>` : '');
    const n = $('[data-cm] span', card); if (n) n.textContent = digits(list.length);
    $('.cm-cform', box)?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('input', e.target), btn = $('button', e.target), body = input.value.trim();
      if (!body || btn.disabled) return;
      btn.disabled = true;
      try { const d = await api.post(`/api/me/posts/${id}/comments`, { body }); paintComments(card, d.comments); $('.cm-cform input', card)?.focus(); }
      catch (err) { toast(err.message, 'err'); btn.disabled = false; }
    });
  }

  // ---------------------------------------------------------------- find players
  let searchTimer = null, lastQ = '';
  const relBtn = (p) => p.relation === 'friends' ? `<a class="btn btn-sm btn-glass" href="/messages.html#/${p.id}">${svg('chat')} ${h(t('message'))}</a>`
    : p.relation === 'sent' ? `<span class="chip">${svg('check')} ${h(t('friend_req_sent'))}</span>`
    : p.relation === 'received' ? `<button class="btn btn-sm btn-primary" type="button" data-add="${p.id}">${svg('usercheck')} ${h(t('accept'))}</button>`
    : `<button class="btn btn-sm btn-primary" type="button" data-add="${p.id}">${svg('userplus')} ${h(t('add_friend'))}</button>`;
  const playerCard = (p) => `<div class="card pad-sm cm-player reveal"><div class="row nowrap">${av(p)}<div style="min-width:0;flex:1"><b>${h(p.name)}</b> ${sampleTag(p.is_sample)}<div class="small muted">${p.sport ? h(actName(p.sport)) : ''}${p.level ? ' · ' + h(t('lvl_' + p.level)) : ''}${p.position ? ' · ' + h(p.position) : ''}</div></div></div>
      <div class="row between" style="margin-top:10px">${p.online ? `<span class="chip accent"><i class="ch-dot on" style="position:static;box-shadow:none"></i> ${h(t('online'))}</span>` : '<span></span>'}${me ? relBtn(p) : ''}</div></div>`;
  function paintFind() {
    $('#pane').innerHTML = (me ? '' : loginNote()) + `<div class="field cm-search"><label for="pq">${h(t('search_players'))}</label><div class="ico-input">${svg('search')}<input id="pq" class="input" type="search" autocomplete="off" placeholder="${h(t('search_players'))}" value="${h(lastQ)}" ${me ? '' : 'disabled'}></div><span class="hint">${h(t('search_players_hint'))}</span></div><div id="pres" aria-live="polite"></div>`;
    const q = $('#pq');
    q?.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(q.value), 280); });
    runSearch(lastQ);
  }
  async function runSearch(v) {
    lastQ = v.trim();
    const out = $('#pres'); if (!out) return;
    if (!me || lastQ.length < 2) {
      // Without a search: the players who made a public profile.
      const list = (communityData && communityData.players) || [];
      out.innerHTML = list.length ? `<h3 class="small muted" style="margin:14px 0 8px">${h(t('players'))}</h3><div class="grid g3">${list.map((p) => playerCard({ id: p.id, name: p.display_name, photo: p.photo, sport: p.preferred_sport, level: p.experience, position: p.position, relation: 'none' })).join('')}</div>`
        : emptyState({ icon: 'users', title: t('no_players'), text: t('no_players_d'), action: `<a class="btn btn-primary" href="${me ? '/account/#/player' : '/login.html?next=' + encodeURIComponent('/account/#/player')}">${svg('user')} ${h(t('create_player_profile'))}</a>` });
      reveal(); return;
    }
    out.innerHTML = NX7.skeleton(3);
    try {
      const d = await api.get('/api/me/players/search?q=' + encodeURIComponent(lastQ));
      if (lastQ !== v.trim()) return;
      out.innerHTML = d.players.length ? `<div class="grid g3">${d.players.map(playerCard).join('')}</div>` : `<p class="muted">${h(t('no_player_found'))}</p>`;
      reveal();
    } catch (e) { NX7.errorState(out, e, () => runSearch(v)); }
  }

  // ---------------------------------------------------------------- my friends
  async function paintFriends() {
    const pane = $('#pane');
    if (!me) { pane.innerHTML = loginNote() + emptyState({ icon: 'users', title: t('no_friends'), text: t('no_friends_d') }); return; }
    const d = await api.get('/api/me/friends');
    const n = $('[data-tc="friends"]'); if (n) { n.hidden = !d.incoming.length; n.textContent = digits(d.incoming.length); }
    pane.innerHTML = `${d.incoming.length ? `<h3 class="cm-h">${svg('userplus')} ${h(t('friend_requests'))}</h3><div class="grid g3">${d.incoming.map((p) => `<div class="card pad-sm"><div class="row nowrap">${av(p)}<div style="flex:1;min-width:0"><b>${h(p.name)}</b><div class="small muted">${h(ago(p.at))}</div></div></div>
        <div class="row" style="margin-top:10px"><button class="btn btn-sm btn-primary" type="button" data-accept="${p.request_id}">${svg('check')} ${h(t('accept'))}</button><button class="btn btn-sm btn-glass" type="button" data-decline="${p.request_id}">${h(t('decline'))}</button></div></div>`).join('')}</div>` : ''}
      <h3 class="cm-h">${svg('users')} ${h(t('friends_label'))} <span class="muted">(${h(digits(d.friends.length))})</span></h3>
      ${d.friends.length ? `<div class="grid g3">${d.friends.map((p) => `<div class="card pad-sm"><div class="row nowrap"><span class="ch-av">${av(p)}<i class="ch-dot ${NX7.realtime.isOnline(p.id) ? 'on' : ''}" aria-hidden="true"></i></span><div style="flex:1;min-width:0"><b>${h(p.name)}</b><div class="small muted">${h(NX7.realtime.isOnline(p.id) ? t('online') : t('offline'))}${p.unread ? ` · ${h(digits(p.unread))} ${h(t('unread'))}` : ''}</div></div></div>
          <div class="row" style="margin-top:10px"><a class="btn btn-sm btn-primary" href="/messages.html#/${p.id}">${svg('chat')} ${h(t('message'))}</a><button class="btn btn-sm btn-glass" type="button" data-remove="${p.id}" data-name="${h(p.name)}">${h(t('remove_friend'))}</button></div></div>`).join('')}</div>`
        : emptyState({ icon: 'users', title: t('no_friends'), text: t('no_friends_d'), action: `<button class="btn btn-primary" type="button" data-goto="find">${svg('search')} ${h(t('tab_find'))}</button>` })}
      ${d.outgoing.length ? `<h3 class="cm-h">${h(t('sent_requests'))}</h3><div class="row">${d.outgoing.map((p) => `<span class="chip">${h(p.name)} <button class="linkbtn small" type="button" data-remove="${p.id}" data-cancel="1">${h(t('cancel_request'))}</button></span>`).join('')}</div>` : ''}`;
  }

  // ---------------------------------------------------------------- player requests (unchanged behaviour)
  function paintRequests() {
    const reqs = (communityData && communityData.requests) || [];
    $('#pane').innerHTML = reqs.length ? `<div class="grid g2">${reqs.map((q) => `<article class="card stack-sm reveal"><div class="row between"><span class="row nowrap"><span class="ico-circle">${actIcon(q.sport)}</span><b>${h(actName(q.sport))}</b></span>${badge(q.status)} ${sampleTag(q.is_sample)}</div>
      <h3 style="margin:0">${h(t('needs_players', { n: digits(q.spots_left) }))}</h3><div class="row"><span class="chip">${svg('cal')} ${h(fmtDay(q.play_date))}</span><span class="chip">${svg('clock')} ${h(q.play_time)}</span><span class="chip">${h(t('lvl_' + q.level))}</span>${q.location ? `<span class="chip">${svg('pin')} ${h(q.location)}</span>` : ''}</div>
      ${q.description ? `<p class="muted" style="margin:0">${h(q.description)}</p>` : ''}<div class="meter" role="img" aria-label="${h(t('joined_n', { n: digits(q.joined_count), m: digits(q.players_needed) }))}"><i style="width:${Math.round((q.joined_count / q.players_needed) * 100)}%"></i></div>
      <div class="row between"><span class="small muted">${h(t('by'))} ${h(q.owner_name)} · ${h(t('joined_n', { n: digits(q.joined_count), m: digits(q.players_needed) }))}</span>
      ${q.mine ? `<span class="chip accent">${h(t('your_request'))}</span>` : q.joined ? `<button class="btn btn-sm btn-glass" type="button" data-leave="${q.id}">${h(t('leave'))}</button>` : q.status === 'open' ? `<button class="btn btn-sm btn-primary" type="button" data-join="${q.id}">${svg('plus')} ${h(t('join'))}</button>` : ''}</div>
      ${q.contact ? `<p class="note ok" style="margin:0">${svg('phone')} ${h(t('contact'))}: ${h(q.contact)}</p>` : ''}</article>`).join('')}</div>`
      : emptyState({ icon: 'users', title: t('no_requests'), text: t('no_requests_d') });
    reveal();
  }

  // ---------------------------------------------------------------- tabs
  async function show() {
    paintFilters();
    const pane = $('#pane');
    await NX7.load(pane, async () => {
      if (tab === 'feed') { await loadFeed(); paintFeed(); }
      else if (tab === 'find') { if (!communityData) await loadFeed(); paintFind(); }
      else if (tab === 'friends') await paintFriends();
      else { const d = await api.get('/api/public/community' + (sport ? '?sport=' + sport : '')); communityData = d; posts = d.posts; paintRequests(); }
    }, { skel: NX7.skeleton(4) });
  }
  const tb = NX7.tabs($('#tabs'), (k) => { tab = k; history.replaceState(history.state, '', '#' + k); show(); });
  NX7.page.on(window, 'hashchange', () => { const k = location.hash.slice(1); if (TABS.some(([x]) => x === k) && k !== tab) tb.set(k); });

  // A post photo that cannot load is removed (no broken-image icon).
  $('#pane').addEventListener('error', (e) => { if (e.target.tagName === 'IMG' && e.target.closest('.cm-img')) e.target.closest('.cm-img').remove(); }, true);
  // ---------------------------------------------------------------- actions (one listener for the whole pane)
  $('#pane').addEventListener('click', async (e) => {
    const el = e.target.closest('button, a[data-goto]'); if (!el) return;
    if (el.dataset.goto) { e.preventDefault(); tb.set(el.dataset.goto); return; }
    if (el.matches('[data-newpost]')) return composer();
    if (el.id === 'moreBtn') { el.disabled = true; try { await loadFeed(true); paintFeed(); } catch (err) { toast(err.message, 'err'); el.disabled = false; } return; }
    const card = el.closest('[data-post]');
    if (card && el.matches('[data-cm]')) return toggleComments(card, $('.cm-comments', card).hidden);
    if (!me && (el.matches('[data-like],[data-add],[data-join],[data-leave],[data-report-post],[data-report-comment]'))) return needLogin();
    if (el.matches('[data-report-post],[data-report-comment]')) {
      const reason = await NX7.modal({ title: t(el.dataset.reportComment ? 'report_comment' : 'report_post'), body: `<p class="muted">${h(t('report_reason'))}</p><div class="cd-choose">${['spam', 'abuse', 'fake', 'unsafe', 'other'].map((r) => `<button type="button" data-v="${r}">${h(t('rep_' + r))}</button>`).join('')}</div>`,
        onOpen: (m, done) => m.addEventListener('click', (ev) => { const b = ev.target.closest('[data-v]'); if (b) done(b.dataset.v); }) });
      if (!reason) return;
      try { await api.post('/api/me/report', el.dataset.reportComment ? { comment_id: +el.dataset.reportComment, reason } : { post_id: +card.dataset.post, reason }); toast(t('report_sent')); } catch (err) { toast(err.message, 'err'); }
      return;
    }
    if (el.disabled) return;
    try {
      if (card && el.matches('[data-like]')) {
        el.disabled = true;
        const d = await api.post(`/api/me/posts/${card.dataset.post}/like`);
        el.classList.toggle('on', d.liked); el.setAttribute('aria-pressed', String(d.liked)); $('span', el).textContent = digits(d.likes);
        el.disabled = false;
      } else if (card && el.matches('[data-del]')) {
        if (!(await NX7.confirmBox(t('post_delete'), t('post_delete_q'), t('post_delete'), 'btn-danger'))) return;
        await api.del(`/api/me/posts/${card.dataset.post}`);
        posts = posts.filter((p) => String(p.id) !== card.dataset.post); paintFeed(); toast(t('post_deleted'));
      } else if (el.dataset.add) {
        el.disabled = true;
        const d = await api.post('/api/me/friends/request', { player_id: +el.dataset.add });
        el.outerHTML = d.status === 'friends' ? `<a class="btn btn-sm btn-glass" href="/messages.html#/${el.dataset.add}">${svg('chat')} ${h(t('message'))}</a>` : `<span class="chip">${svg('check')} ${h(t('friend_req_sent'))}</span>`;
        if (d.status === 'friends') NX7.confetti();
      } else if (el.dataset.accept || el.dataset.decline) {
        el.disabled = true;
        await api.post(`/api/me/friends/${el.dataset.accept || el.dataset.decline}/respond`, { accept: !!el.dataset.accept });
        if (el.dataset.accept) NX7.confetti();
        NX7.bus.emit('notifications'); await paintFriends();
      } else if (el.dataset.remove) {
        if (!el.dataset.cancel && !(await NX7.confirmBox(t('remove_friend'), t('remove_friend_q', { n: el.dataset.name }), t('remove_friend'), 'btn-danger'))) return;
        await api.del(`/api/me/friends/${el.dataset.remove}`); await paintFriends();
      } else if (el.dataset.join) {
        const msg = await NX7.askReason(t('join'), { label: t('message_optional'), okLabel: t('join'), optional: true }); if (msg == null) return;
        await api.post(`/api/me/community/${el.dataset.join}/join`, { message: msg }); NX7.notify.confetti(t('joined')); show();
      } else if (el.dataset.leave) { await api.post(`/api/me/community/${el.dataset.leave}/leave`); toast(t('left')); show(); }
    } catch (err) { toast(err.message, 'err'); el.disabled = false; }
  });

  // ---------------------------------------------------------------- new post (category, sport, stars, text, photo)
  async function composer() {
    if (!me) return needLogin('/community.html#feed');
    let file = null;
    await NX7.modal({ title: t('new_post'), wide: true, body: `<form id="pf" class="form-grid" novalidate>
        <div class="field"><label for="pcat">${h(t('category'))}</label><select id="pcat" name="category" class="input">${['match', 'experience', 'service', 'general'].map((c) => `<option value="${c}">${h(t('post_cat_' + c))}</option>`).join('')}</select></div>
        <div class="field"><label for="psp">${h(t('sport'))}</label><select id="psp" name="sport" class="input"><option value="">—</option>${acts.map((a) => `<option value="${a.code}">${h(pick(a, 'name'))}</option>`).join('')}</select></div>
        <fieldset class="field full cm-rate"><legend>${h(t('post_rating'))}</legend><div class="row">${[1, 2, 3, 4, 5].map((n) => `<label class="cm-star"><input type="radio" name="rating" value="${n}"><span aria-hidden="true">★</span><span class="sr-only">${h(digits(n))}</span></label>`).join('')}<button class="linkbtn small" type="button" id="noRate">${h(t('clear'))}</button></div></fieldset>
        <div class="field full"><label for="pbody">${h(t('post_body'))}</label><textarea id="pbody" name="body" class="input" maxlength="2000" rows="4" required></textarea></div>
        <div class="field full"><label for="pimg">${h(t('post_photo'))}</label><input id="pimg" type="file" accept="image/*" class="input"><div id="pprev" class="cm-prev" hidden></div></div></form>`,
      onOpen: (m) => {
        $('#pimg', m).addEventListener('change', (e) => { file = e.target.files[0] || null; const pv = $('#pprev', m); if (file) { if (file.size > 15 * 1024 * 1024) { toast(t('image_too_large'), 'err'); e.target.value = ''; file = null; pv.hidden = true; return; } pv.hidden = false; pv.innerHTML = `<img src="${URL.createObjectURL(file)}" alt="">`; } else pv.hidden = true; });
        $('#noRate', m).addEventListener('click', () => $$('[name="rating"]', m).forEach((x) => { x.checked = false; }));
      },
      actions: [{ label: t('cancel'), value: null }, { label: t('post_publish'), cls: 'btn-primary', handler: async (m) => {
        const d = NX7.formData($('#pf', m));
        if (!String(d.body || '').trim() || String(d.body).trim().length < 2) { const err = new Error(t('post_body')); err.data = { fields: { body: t('required') } }; throw err; }
        let image = null;
        if (file) image = (await api.upload('/api/me/posts/image', file)).image;
        const out = await api.post('/api/me/posts', { ...d, rating: d.rating || null, sport: d.sport || null, image });
        toast(t('post_done'));
        if (tab !== 'feed') tb.set('feed'); else { posts = [out.post, ...posts]; paintFeed(); }
      } }] });
  }
  $('#newPost').addEventListener('click', composer);
  $('#newReq').addEventListener('click', async () => {
    if (!me) return needLogin('/community.html#requests');
    await NX7.modal({ title: t('new_request'), body: `<form id="rf" class="form-grid" novalidate><div class="field"><label for="sp">${h(t('sport'))}</label><select id="sp" name="sport" class="input">${acts.map((a) => `<option value="${a.code}">${h(pick(a, 'name'))}</option>`).join('')}</select></div>
      <div class="field"><label for="pn">${h(t('players_needed'))}</label><input id="pn" name="players_needed" type="number" min="1" max="30" value="2"></div><div class="field"><label for="pd">${h(t('date'))}</label><input id="pd" name="play_date" type="date" value="${r.info.today}"></div>
      <div class="field"><label for="pt">${h(t('time'))}</label><input id="pt" name="play_time" class="input"></div><div class="field"><label for="lv">${h(t('level'))}</label><select id="lv" name="level" class="input">${['any', 'beginner', 'intermediate', 'advanced'].map((l) => `<option value="${l}">${h(t('lvl_' + l))}</option>`).join('')}</select></div>
      <div class="field"><label for="lc">${h(t('location'))}</label><input id="lc" name="location" class="input" value="${h(r.info.settings.business_name)}"></div><div class="field"><label for="ct">${h(t('contact_info'))}</label><input id="ct" name="contact" class="input" value="${h(me.mobile)}"><span class="hint">${h(t('contact_hint'))}</span></div>
      <div class="field full"><label for="ds">${h(t('description'))}</label><textarea id="ds" name="description" class="input" maxlength="500"></textarea></div></form>`, onOpen: (m) => NX7.timePicker($('#pt', m)),
    actions: [{ label: t('cancel'), value: null }, { label: t('post_request'), cls: 'btn-primary', handler: async (m) => { await api.post('/api/me/community', NX7.formData($('#rf', m))); toast(t('request_posted')); if (tab !== 'requests') tb.set('requests'); else show(); } }] });
  });

  // Live: new friend requests / accepted requests refresh the friends tab.
  NX7.realtime.on('friend:request', () => { if (tab === 'friends') paintFriends().catch(() => {}); });
  NX7.realtime.on('friend:accepted', () => { if (tab === 'friends') paintFriends().catch(() => {}); });
  if (me) api.get('/api/me/friends').then((d) => { const n = $('[data-tc="friends"]'); if (n && d.incoming.length) { n.hidden = false; n.textContent = digits(d.incoming.length); } }).catch(() => {});
  show();
})();
