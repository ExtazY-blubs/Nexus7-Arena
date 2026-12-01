/* v6.0 Player chat: friend list + conversation, used by the Messages page (/account/#/messages) and the floating
   chat box on every Player Profile page. Live through NX7.realtime; if the live link is down it quietly fetches every
   few seconds instead, so messages always arrive. Friends only (the server enforces it too). */
(function () {
  'use strict';
  const { t, h, $, api, svg, toast, digits, ago } = NX7;
  const rt = NX7.realtime;
  const avatar = (p, cls = '') => `<span class="avatar ${cls}">${p.photo ? `<img src="${h(p.photo)}" alt="" loading="lazy">` : h((p.name || '?')[0])}</span>`;
  const dot = (p) => `<i class="ch-dot ${rt.isOnline(p.id) ? 'on' : ''}" data-online="${p.id}" aria-hidden="true"></i>`;
  const clock = (e) => { const d = new Date(e * 1000); return NX7.fmtTime(e) + (Date.now() / 1000 - e > 86400 ? ` · ${NX7.fmtDate(e)}` : ''); };

  /** Friend list. onPick(friend) is called on tap. Returns { refresh(), destroy() }. */
  function friends(el, { onPick, activeId = null } = {}) {
    let data = null, alive = true;
    const paint = () => {
      if (!alive || !data) return;
      el.innerHTML = data.friends.length ? `<ul class="ch-list" role="list">${data.friends.map((f) => `<li><button type="button" class="ch-friend${f.id === activeId ? ' on' : ''}" data-f="${f.id}">
          <span class="ch-av">${avatar(f)}${dot(f)}</span><span class="ch-ft"><b>${h(f.name)}</b><small>${f.last ? h((f.last.mine ? t('you') + ': ' : '') + f.last.body) : h(t('no_messages'))}</small></span>
          ${f.unread ? `<span class="ch-unread" aria-label="${h(digits(f.unread))} ${h(t('unread'))}">${h(digits(f.unread))}</span>` : ''}</button></li>`).join('')}</ul>`
        : `<div class="ch-empty">${svg('users')}<p><b>${h(t('no_friends'))}</b><br>${h(t('no_friends_d'))}</p><a class="btn btn-sm btn-primary" href="/community.html#find">${svg('search')} ${h(t('tab_find'))}</a></div>`;
    };
    const load = () => api.get('/api/me/friends').then((d) => { data = d; paint(); }).catch((e) => { if (alive) NX7.errorState(el, e, load); });
    el.innerHTML = `<div class="skel" style="height:56px;margin:8px"></div><div class="skel" style="height:56px;margin:8px"></div>`;
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b || !data) return; const f = data.friends.find((x) => String(x.id) === b.dataset.f); if (f) { activeId = f.id; f.unread = 0; paint(); onPick && onPick(f); } });
    const onMsg = () => load();
    const onPres = (p) => { el.querySelectorAll(`[data-online="${p.id}"]`).forEach((x) => x.classList.toggle('on', !!p.online)); };
    rt.on('chat:message', onMsg); rt.on('friend:accepted', onMsg); rt.on('presence:update', onPres); rt.on('presence:list', paint);
    load();
    return { refresh: load, setActive(id) { activeId = id; paint(); }, destroy() { alive = false; rt.off('chat:message', onMsg); rt.off('friend:accepted', onMsg); rt.off('presence:update', onPres); rt.off('presence:list', paint); } };
  }

  /** Conversation with one friend. Returns { destroy() }. */
  function thread(el, friendId, { onBack = null, compact = false } = {}) {
    const fid = Number(friendId);
    let alive = true, msgs = [], friend = null, more = false, typingTimer = null, lastTyping = 0, poll = null, sending = false;
    window.__nx7ChatWith = fid;
    el.innerHTML = `<div class="ch-thread${compact ? ' compact' : ''}"><header class="ch-head">${onBack ? `<button class="icon-btn ch-back" type="button" aria-label="${h(t('back'))}">${svg('back')}</button>` : ''}<span class="ch-who"><span class="skel" style="width:140px;height:18px;display:block"></span></span></header>
      <div class="ch-msgs" role="log" aria-live="polite" aria-relevant="additions" tabindex="0"><div class="skel" style="height:40px;width:60%;margin:12px"></div><div class="skel" style="height:40px;width:50%;margin:12px 12px 12px auto"></div></div>
      <form class="ch-form" novalidate><label class="sr-only" for="chIn${fid}">${h(t('type_message'))}</label><textarea id="chIn${fid}" class="input ch-in" rows="1" maxlength="2000" placeholder="${h(t('type_message'))}" enterkeyhint="send" disabled></textarea>
        <button class="btn btn-primary ch-send" type="submit" aria-label="${h(t('send'))}" disabled>${svg('send')}</button></form></div>`;
    const box = $('.ch-msgs', el), input = $('.ch-in', el), sendBtn = $('.ch-send', el), who = $('.ch-who', el);
    if (onBack) $('.ch-back', el).addEventListener('click', onBack);
    const head = () => { if (!friend) return; who.innerHTML = `<span class="ch-av">${avatar(friend)}${dot(friend)}</span><span class="ch-ft"><b>${h(friend.name)}</b><small class="ch-status">${h(rt.isOnline(fid) ? t('online') : t('offline'))}</small></span>`; };
    const bubble = (m) => `<div class="ch-msg${m.mine ? ' mine' : ''}" data-id="${m.id}"><p>${h(m.body).replace(/\n/g, '<br>')}</p><small>${h(clock(m.at))}${m.mine && m.read_at ? ` · ${h(t('seen'))}` : ''}</small></div>`;
    const atBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const paint = (stick = true) => {
      box.innerHTML = (more ? `<button type="button" class="linkbtn small ch-older">${h(t('older_messages'))}</button>` : '') + (msgs.length ? msgs.map(bubble).join('') : `<p class="ch-none">${svg('chat')} ${h(t('no_messages'))}</p>`) + '<p class="ch-typing" hidden></p>';
      if (stick) box.scrollTop = box.scrollHeight;
    };
    const markRead = () => { if (document.visibilityState === 'visible' && msgs.some((m) => !m.mine && !m.read_at)) { msgs.forEach((m) => { if (!m.mine) m.read_at = m.read_at || 1; }); api.post(`/api/me/chat/${fid}/read`).then(() => NX7.bus.emit('chat:readlocal', fid)).catch(() => {}); } };
    const load = async () => {
      try {
        const d = await api.get(`/api/me/chat/${fid}`);
        if (!alive) return;
        friend = d.friend; msgs = d.messages; more = d.more; head(); paint();
        input.disabled = false; sendBtn.disabled = false; if (!compact || matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
        markRead();
      } catch (e) { if (alive) { NX7.errorState(box, e, load); } }
    };
    const fetchNew = async () => {
      if (!alive || !friend) return;
      try { const d = await api.get(`/api/me/chat/${fid}`); const known = new Set(msgs.map((m) => m.id)); const fresh = d.messages.filter((m) => !known.has(m.id)); if (fresh.length) { const stick = atBottom(); msgs = msgs.concat(fresh); paint(stick); markRead(); } } catch { /* offline: next round */ }
    };
    box.addEventListener('click', async (e) => {
      if (!e.target.closest('.ch-older') || !msgs.length) return;
      const d = await api.get(`/api/me/chat/${fid}?before=${msgs[0].id}`).catch(() => null); if (!d || !alive) return;
      const h0 = box.scrollHeight; msgs = d.messages.concat(msgs); more = d.more; paint(false); box.scrollTop = box.scrollHeight - h0;
    });
    // Enter sends, Shift+Enter makes a new line; the box grows with the text (up to 5 lines).
    const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 132) + 'px'; };
    input.addEventListener('input', () => { grow(); const now = Date.now(); if (now - lastTyping > 2500) { lastTyping = now; rt.send('chat:typing', { to: fid }); } });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('.ch-form', el).requestSubmit(); } });
    $('.ch-form', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = input.value.trim(); if (!body || sending) return;
      sending = true; sendBtn.disabled = true;
      try {
        const { message } = await api.post(`/api/me/chat/${fid}`, { body });
        if (!msgs.some((m) => m.id === message.id)) { msgs.push(message); paint(); }
        input.value = ''; grow();
      } catch (err) { toast(err.message, 'err'); } finally { sending = false; sendBtn.disabled = false; input.focus({ preventScroll: true }); }
    });
    const onMsg = (m) => {
      if (!alive || !(m.from === fid || m.to === fid)) return;
      if (msgs.some((x) => x.id === m.id)) return;
      const stick = m.mine || atBottom(); msgs.push(m); paint(stick); if (!m.mine) { markRead(); const ty = $('.ch-typing', el); if (ty) ty.hidden = true; }
    };
    const onTyping = (d) => {
      if (!alive || d.from !== fid) return;
      const ty = $('.ch-typing', el); if (!ty) return;
      ty.textContent = `${friend ? friend.name : ''} ${t('typing')}`; ty.hidden = false;
      clearTimeout(typingTimer); typingTimer = setTimeout(() => { ty.hidden = true; }, 3500);
    };
    const onRead = (d) => { if (alive && d.by === fid) { msgs.forEach((m) => { if (m.mine) m.read_at = m.read_at || d.at; }); paint(atBottom()); } };
    const onPres = (p) => { if (alive && p.id === fid) head(); };
    const onVis = () => markRead();
    rt.on('chat:message', onMsg); rt.on('chat:typing', onTyping); rt.on('chat:read', onRead); rt.on('presence:update', onPres); rt.on('presence:list', head);
    document.addEventListener('visibilitychange', onVis);
    // Live link down? Fetch every 6 s until it is back.
    poll = setInterval(() => { if (!rt.connected() && document.visibilityState === 'visible') fetchNew(); }, 6000);
    load();
    return { destroy() {
      alive = false; clearInterval(poll); clearTimeout(typingTimer); if (window.__nx7ChatWith === fid) window.__nx7ChatWith = null;
      rt.off('chat:message', onMsg); rt.off('chat:typing', onTyping); rt.off('chat:read', onRead); rt.off('presence:update', onPres); rt.off('presence:list', head);
      document.removeEventListener('visibilitychange', onVis);
    } };
  }

  /** Floating chat box for the Player Profile (hidden on the Messages page itself). */
  function dock() {
    if ($('#chatFab')) return;
    const fab = document.createElement('button'); fab.type = 'button'; fab.id = 'chatFab'; fab.className = 'chat-fab'; fab.setAttribute('aria-label', t('open_chat')); fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'chatDock');
    fab.innerHTML = `${svg('chat')}<span class="chat-fab-n" hidden></span>`;
    const panel = document.createElement('section'); panel.id = 'chatDock'; panel.className = 'chat-dock'; panel.hidden = true; panel.setAttribute('aria-label', t('nav_messages'));
    panel.innerHTML = `<header class="cd-head"><b>${svg('chat')} ${h(t('nav_messages'))}</b><span class="row" style="gap:4px"><a class="icon-btn" href="#/messages" aria-label="${h(t('view_all'))}">${svg('grid')}</a><button class="icon-btn" type="button" data-close aria-label="${h(t('close_chat'))}">${svg('x')}</button></span></header><div class="cd-body"></div>`;
    document.body.append(fab, panel);
    const body = $('.cd-body', panel);
    let list = null, th = null;
    const showList = () => { th && th.destroy(); th = null; body.innerHTML = '<div class="cd-list"></div>'; list = friends($('.cd-list', body), { onPick: (f) => showThread(f.id) }); };
    const showThread = (id) => { list && list.destroy(); list = null; body.innerHTML = '<div class="cd-thread"></div>'; th = thread($('.cd-thread', body), id, { compact: true, onBack: showList }); };
    const open = () => { panel.hidden = false; fab.setAttribute('aria-expanded', 'true'); document.body.classList.add('chat-open'); requestAnimationFrame(() => panel.classList.add('on')); showList(); };
    const close = () => { panel.classList.remove('on'); fab.setAttribute('aria-expanded', 'false'); document.body.classList.remove('chat-open'); th && th.destroy(); list && list.destroy(); th = list = null; setTimeout(() => { if (!panel.classList.contains('on')) panel.hidden = true; }, 200); fab.focus({ preventScroll: true }); };
    fab.addEventListener('click', () => (panel.hidden ? open() : close()));
    $('[data-close]', panel).addEventListener('click', close);
    panel.addEventListener('click', (e) => { if (e.target.closest('a[href="#/messages"]')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) close(); });
    // Unread badge on the round button.
    const badgeN = $('.chat-fab-n', fab);
    const count = () => api.get('/api/me/friends').then((d) => { const n = d.friends.reduce((a, f) => a + f.unread, 0); badgeN.hidden = !n; badgeN.textContent = digits(n > 99 ? '99+' : n); fab.setAttribute('aria-label', n ? `${digits(n)} ${t('open_chat')}` : t('open_chat')); }).catch(() => {});
    rt.on('chat:message', count); NX7.bus.on('chat:readlocal', count);
    const sync = () => { const onMessages = /^#\/messages/.test(location.hash); fab.hidden = onMessages; if (onMessages && !panel.hidden) close(); };
    addEventListener('hashchange', sync); sync(); count();
  }

  window.NX7Chat = { friends, thread, dock, avatar };
})();
