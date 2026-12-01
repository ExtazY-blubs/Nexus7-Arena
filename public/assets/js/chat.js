/* v6.1 Player chat — messenger-style (inspired by popular messaging apps, own design): friend list + conversation,
   used by the Messages page (/account/#/messages) and the floating chat box on every Player Profile page.
   Features: emoji picker (recent emojis remembered), photo messages, reply with quote (swipe a message right on a
   phone), emoji reactions, delete for everyone (own messages, 1 hour), ✓ sent / ✓✓ delivered / blue ✓✓ read,
   typing, online / last seen, date separators, search in chat, jump-to-latest button, and a per-player chat look
   (wallpaper, bubble colour, text size, Enter to send) plus privacy (last seen, read receipts).
   Live through NX7.realtime; if the live link is down it fetches every few seconds instead. Friends only. */
(function () {
  'use strict';
  const { t, h, $, $$, api, svg, toast, digits } = NX7;
  const rt = NX7.realtime;
  const LS = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } } };
  const avatar = (p, cls = '') => `<span class="avatar ${cls}">${p.photo ? `<img src="${h(p.photo)}" alt="" loading="lazy">` : h((p.name || '?')[0])}</span>`;
  const dot = (p) => `<i class="ch-dot ${rt.isOnline(p.id) ? 'on' : ''}" data-online="${p.id}" aria-hidden="true"></i>`;
  const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  const EMOJI = {
    smileys: '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😎 🤓 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤯 😳 🥵 🥶 😱 😨 😰 🤗 🤔 🤭 🤫 😶 😐 😑 😬 🙄 😯 😲 🥱 😴 🤤 😪 😵 🤐 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👻 💀 🤖 💩',
    people: '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 🦵 🦶 👀 🧠 👊 ✊ 🤛 🤜 🫶 🙋 🙆 🙅 🤷 🤦 🏃 🚶 💃 🕺 👯 🧍 🧎',
    sports: '⚽ 🏏 🏸 🎱 🏊 🏀 🏐 🏈 🎾 🏓 🥅 ⛳ 🏆 🥇 🥈 🥉 🏅 🎖️ 🎯 🏋️ 🤸 🤾 ⛹️ 🧘 🚴 🏃‍♂️ 🏃‍♀️ 🥊 🥋 🎽 👟 🧢 ⏱️ 🔥 💯 ⚡ 🎉 🎊 📣 🔔',
    food: '☕ 🍵 🧃 🥤 🧋 🍹 🍺 🥛 💧 🍔 🍟 🍕 🌭 🥪 🌯 🍗 🍖 🍜 🍛 🍚 🍤 🍩 🍪 🎂 🍰 🍫 🍬 🍭 🍿 🍎 🍌 🍉 🍇 🍓 🥭 🍍 🥥 🥝',
    nature: '☀️ 🌤️ ⛅ 🌧️ ⛈️ 🌩️ 🌈 🌙 ⭐ 🌟 ✨ ☁️ 🌊 🌴 🌳 🌲 🌵 🌸 🌺 🌻 🌹 🍀 🍁 🐶 🐱 🐯 🦁 🐴 🐮 🐔 🐦 🦅 🐟 🐬 🦋 🐝',
    symbols: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ✅ ❌ ⭕ ❗ ❓ ‼️ ⚠️ 🚫 💤 🆗 🆕 🔝 🔜 📍 🕗 📅 📸 🎵 🎶 💬 👋',
  };
  const CATS = [['recent', '🕘'], ['smileys', '😀'], ['people', '👍'], ['sports', '⚽'], ['food', '☕'], ['nature', '🌙'], ['symbols', '❤️']];
  const recent = () => (LS.get('nx7_emoji_recent') || '').split(' ').filter(Boolean).slice(0, 32);
  const remember = (e) => LS.set('nx7_emoji_recent', [e, ...recent().filter((x) => x !== e)].slice(0, 32).join(' '));
  const ICON = {
    tick: '<svg class="tk" viewBox="0 0 18 12" aria-hidden="true"><path d="M1.5 6.5l3.5 3.5L12 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    ticks: '<svg class="tk" viewBox="0 0 22 12" aria-hidden="true"><path d="M1.5 6.5l3.5 3.5L12 2.5M9 9.8l.4.2L16.8 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    smile: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/></svg>',
    clip: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7-7l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>',
    reply: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v5"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
    dots: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
  };
  const dayKey = (e) => { const d = new Date((e + 6 * 3600) * 1000); return d.toISOString().slice(0, 10); };
  const dayLabel = (e) => {
    const k = dayKey(e), today = dayKey(Math.floor(Date.now() / 1000)), yest = dayKey(Math.floor(Date.now() / 1000) - 86400);
    return k === today ? t('today') : k === yest ? t('yesterday') : NX7.fmtDate(e, { year: k.slice(0, 4) !== today.slice(0, 4) });
  };
  const lastSeenText = (e) => (e ? t('last_seen_at', { d: dayKey(e) === dayKey(Math.floor(Date.now() / 1000)) ? t('today').toLowerCase() : dayLabel(e), t: NX7.fmtTime(e) }) : '');
  let prefs = null; // this player's chat look, loaded once per page
  const loadPrefs = () => (prefs ? Promise.resolve(prefs) : api.get('/api/me/chat-prefs').then((d) => (prefs = d.prefs)).catch(() => (prefs = { wallpaper: 'arena', bubble: 'glass', text_size: 'm', enter_send: true, show_last_seen: true, read_receipts: true })));
  const applyLook = (el) => { if (!prefs || !el) return; el.dataset.wp = prefs.wallpaper; el.dataset.bubble = prefs.bubble; el.dataset.size = prefs.text_size; };

  /** Friend list. onPick(friend) is called on tap. Returns { refresh(), destroy() }. */
  function friends(el, { onPick, activeId = null } = {}) {
    let data = null, alive = true;
    const preview = (f) => !f.last ? h(t('no_messages')) : (f.last.mine ? h(t('you')) + ': ' : '') + (f.last.deleted ? `<i>${h(t('msg_deleted'))}</i>` : f.last.photo && !f.last.body ? `📷 ${h(t('photo'))}` : h(f.last.body));
    const paint = () => {
      if (!alive || !data) return;
      el.innerHTML = data.friends.length ? `<ul class="ch-list" role="list">${data.friends.map((f) => `<li><button type="button" class="ch-friend${f.id === activeId ? ' on' : ''}" data-f="${f.id}">
          <span class="ch-av">${avatar(f)}${dot(f)}</span><span class="ch-ft"><span class="ch-fr"><b>${h(f.name)}</b>${f.last ? `<time>${h(dayKey(f.last.at) === dayKey(Math.floor(Date.now() / 1000)) ? NX7.fmtTime(f.last.at) : dayLabel(f.last.at))}</time>` : ''}</span><small>${preview(f)}</small></span>
          ${f.unread ? `<span class="ch-unread" aria-label="${h(digits(f.unread))} ${h(t('unread'))}">${h(digits(f.unread))}</span>` : ''}</button></li>`).join('')}</ul>`
        : `<div class="ch-empty">${svg('users')}<p><b>${h(t('no_friends'))}</b><br>${h(t('no_friends_d'))}</p><a class="btn btn-sm btn-primary" href="/community.html#find">${svg('search')} ${h(t('tab_find'))}</a></div>`;
    };
    const load = () => api.get('/api/me/friends').then((d) => { data = d; paint(); }).catch((e) => { if (alive) NX7.errorState(el, e, load); });
    el.innerHTML = `<div class="skel" style="height:56px;margin:8px"></div><div class="skel" style="height:56px;margin:8px"></div>`;
    el.addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b || !data) return; const f = data.friends.find((x) => String(x.id) === b.dataset.f); if (f) { activeId = f.id; f.unread = 0; paint(); onPick && onPick(f); } });
    const onMsg = () => load();
    const onPres = (p) => { el.querySelectorAll(`[data-online="${p.id}"]`).forEach((x) => x.classList.toggle('on', !!p.online)); };
    for (const k of ['chat:message', 'chat:deleted', 'friend:accepted']) rt.on(k, onMsg);
    rt.on('presence:update', onPres); rt.on('presence:list', paint);
    load();
    return { refresh: load, setActive(id) { activeId = id; paint(); }, destroy() { alive = false; for (const k of ['chat:message', 'chat:deleted', 'friend:accepted']) rt.off(k, onMsg); rt.off('presence:update', onPres); rt.off('presence:list', paint); } };
  }

  /** Conversation with one friend. Returns { destroy() }. */
  function thread(el, friendId, { onBack = null, compact = false } = {}) {
    const fid = Number(friendId);
    let alive = true, msgs = [], friend = null, more = false, typingTimer = null, lastTyping = 0, poll = null, sending = false, replyTo = null, typing = false, newBelow = 0, searchQ = '', searchIdx = -1;
    window.__nx7ChatWith = fid;
    el.innerHTML = `<div class="ch-thread${compact ? ' compact' : ''}" data-wp="arena" data-bubble="glass" data-size="m">
      <header class="ch-head">${onBack ? `<button class="icon-btn ch-back" type="button" aria-label="${h(t('back'))}">${svg('back')}</button>` : ''}<span class="ch-who"><span class="skel" style="width:140px;height:18px;display:block"></span></span>
        <button class="icon-btn ch-menu-btn" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="${h(t('chat_menu'))}">${ICON.dots}</button>
        <div class="ch-menu" role="menu" hidden><button type="button" role="menuitem" data-menu="look">🎨 ${h(t('customize_chat'))}</button><button type="button" role="menuitem" data-menu="search">🔎 ${h(t('search_chat'))}</button></div></header>
      <div class="ch-search" hidden><input class="input" type="search" placeholder="${h(t('search_chat'))}" aria-label="${h(t('search_chat'))}"><span class="ch-scount small muted"></span><button class="icon-btn" type="button" data-sprev aria-label="${h(t('previous'))}">↑</button><button class="icon-btn" type="button" data-snext aria-label="${h(t('next'))}">↓</button><button class="icon-btn" type="button" data-sclose aria-label="${h(t('close'))}">${svg('x')}</button></div>
      <div class="ch-msgs" role="log" aria-live="polite" aria-relevant="additions" tabindex="0"><div class="skel" style="height:40px;width:60%;margin:12px"></div><div class="skel" style="height:40px;width:50%;margin:12px 12px 12px auto"></div></div>
      <button class="ch-down" type="button" hidden aria-label="${h(t('jump_latest'))}">${ICON.down}<span class="ch-down-n" hidden></span></button>
      <div class="ch-emoji" hidden role="dialog" aria-label="${h(t('emoji'))}"><div class="ch-etabs" role="tablist">${CATS.map(([k, ic], i) => `<button type="button" role="tab" data-ecat="${k}" aria-selected="${i === 1}" aria-label="${h(t('emoji_' + k))}">${ic}</button>`).join('')}</div><div class="ch-egrid"></div></div>
      <div class="ch-reply" hidden></div>
      <form class="ch-form" novalidate><button class="icon-btn ch-ebtn" type="button" aria-label="${h(t('emoji'))}" aria-expanded="false">${ICON.smile}</button>
        <label class="sr-only" for="chIn${fid}">${h(t('type_message'))}</label><textarea id="chIn${fid}" class="input ch-in" rows="1" maxlength="2000" placeholder="${h(t('type_message'))}" enterkeyhint="send" disabled></textarea>
        <label class="icon-btn ch-attach" aria-label="${h(t('send_photo'))}">${ICON.clip}<input type="file" accept="image/*" class="sr-only" tabindex="-1"></label>
        <button class="btn btn-primary ch-send" type="submit" aria-label="${h(t('send'))}" disabled>${svg('send')}</button></form></div>`;
    const root = $('.ch-thread', el), box = $('.ch-msgs', el), input = $('.ch-in', el), sendBtn = $('.ch-send', el), who = $('.ch-who', el);
    const downBtn = $('.ch-down', el), emojiBox = $('.ch-emoji', el), replyBar = $('.ch-reply', el), menu = $('.ch-menu', el), menuBtn = $('.ch-menu-btn', el), searchBar = $('.ch-search', el);
    if (onBack) $('.ch-back', el).addEventListener('click', onBack);
    loadPrefs().then(() => applyLook(root));

    // ---------------- header: name, online / typing / last seen
    const head = () => {
      if (!friend) return;
      const status = typing ? `<span class="ch-typing-dots">${h(t('typing'))}</span>` : rt.isOnline(fid) ? h(t('online')) : friend.last_seen ? h(lastSeenText(friend.last_seen)) : '';
      who.innerHTML = `<span class="ch-av">${avatar(friend)}${dot(friend)}</span><span class="ch-ft"><b>${h(friend.name)}</b>${status ? `<small class="ch-status">${status}</small>` : ''}</span>`;
    };
    // ---------------- messages
    const tickOf = (m) => !m.mine || m.deleted ? '' : m.read_at ? `<span class="ch-tick read" title="${h(t('seen'))}">${ICON.ticks}<i class="sr-only">${h(t('seen'))}</i></span>`
      : m.delivered_at ? `<span class="ch-tick" title="${h(t('delivered'))}">${ICON.ticks}<i class="sr-only">${h(t('delivered'))}</i></span>` : `<span class="ch-tick" title="${h(t('sent'))}">${ICON.tick}<i class="sr-only">${h(t('sent'))}</i></span>`;
    const linkify = (s) => h(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener nofollow ugc">$1</a>').replace(/\n/g, '<br>');
    const hl = (html) => { if (!searchQ) return html; const q = h(searchQ).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return html.replace(new RegExp(`(?![^<]*>)(${q})`, 'gi'), '<mark>$1</mark>'); };
    const onlyEmoji = (s) => s && s.length <= 12 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(s);
    const bubble = (m) => {
      const quote = m.reply ? `<button type="button" class="ch-quote${m.reply.mine ? ' mine' : ''}" data-jump="${m.reply.id}"><b>${h(m.reply.mine ? t('you') : (friend ? friend.name : ''))}</b><span>${m.reply.deleted ? h(t('msg_deleted')) : m.reply.image && !m.reply.body ? '📷 ' + h(t('photo')) : h(m.reply.body)}</span></button>` : '';
      const body = m.deleted ? `<p class="ch-del">🚫 ${h(m.mine ? t('you_deleted') : t('msg_deleted'))}</p>`
        : `${m.image ? `<button type="button" class="ch-pic" data-pic="${h(m.image)}" aria-label="${h(t('photo'))}"><img src="${h(m.image)}" alt="" loading="lazy" decoding="async"></button>` : ''}${m.body ? `<p class="${onlyEmoji(m.body) ? 'ch-big' : ''}">${hl(linkify(m.body))}</p>` : ''}`;
      const reacts = m.reactions && m.reactions.length ? `<div class="ch-reacts">${m.reactions.map((r) => `<button type="button" class="ch-react${r.mine ? ' mine' : ''}" data-react="${h(r.emoji)}" aria-label="${h(r.emoji)} ${h(digits(r.count))}">${h(r.emoji)}${r.count > 1 ? `<small>${h(digits(r.count))}</small>` : ''}</button>`).join('')}</div>` : '';
      return `<div class="ch-msg${m.mine ? ' mine' : ''}${m.deleted ? ' deleted' : ''}" data-id="${m.id}"><div class="ch-bub">${quote}${body}<span class="ch-meta"><time>${h(NX7.fmtTime(m.at))}</time>${tickOf(m)}</span>
        ${m.deleted ? '' : `<button type="button" class="ch-more" data-act="${m.id}" aria-label="${h(t('msg_options'))}">${ICON.down}</button>`}</div>${reacts}</div>`;
    };
    const atBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const paint = (stick = true) => {
      let html = more ? `<button type="button" class="linkbtn small ch-older">${h(t('older_messages'))}</button>` : '';
      let lastDay = '';
      for (const m of msgs) { const k = dayKey(m.at); if (k !== lastDay) { html += `<p class="ch-day"><span>${h(dayLabel(m.at))}</span></p>`; lastDay = k; } html += bubble(m); }
      box.innerHTML = (msgs.length ? html : `<p class="ch-none">${svg('chat')} ${h(t('no_messages'))}</p>`) + '<p class="ch-typing" hidden></p>';
      if (stick) { box.scrollTop = box.scrollHeight; newBelow = 0; syncDown(); }
    };
    const syncDown = () => { const show = !atBottom(); downBtn.hidden = !show; const n = $('.ch-down-n', downBtn); n.hidden = !newBelow; n.textContent = digits(newBelow); if (!show) newBelow = 0; };
    box.addEventListener('scroll', () => { if (atBottom()) { newBelow = 0; } syncDown(); }, { passive: true });
    downBtn.addEventListener('click', () => { box.scrollTo({ top: box.scrollHeight, behavior: NX7.reducedMotion() ? 'auto' : 'smooth' }); newBelow = 0; syncDown(); });
    const markRead = () => { if (document.visibilityState === 'visible' && msgs.some((m) => !m.mine && !m.read_at)) { msgs.forEach((m) => { if (!m.mine) m.read_at = m.read_at || 1; }); api.post(`/api/me/chat/${fid}/read`).then(() => NX7.bus.emit('chat:readlocal', fid)).catch(() => {}); } };
    const load = async () => {
      try {
        const d = await api.get(`/api/me/chat/${fid}`);
        if (!alive) return;
        friend = d.friend; msgs = d.messages; more = d.more; if (d.prefs) { prefs = d.prefs; applyLook(root); }
        head(); paint();
        input.disabled = false; sendBtn.disabled = false; if (!compact || matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
        markRead();
      } catch (e) { if (alive) NX7.errorState(box, e, load); }
    };
    const fetchNew = async () => {
      if (!alive || !friend) return;
      try {
        const d = await api.get(`/api/me/chat/${fid}`);
        const byId = new Map(msgs.map((m) => [m.id, m]));
        let fresh = 0; for (const m of d.messages) { if (!byId.has(m.id)) fresh++; }
        const stick = atBottom();
        msgs = msgs.filter((m) => m.id < (d.messages[0] ? d.messages[0].id : Infinity)).concat(d.messages);
        paint(stick); if (fresh && !stick) { newBelow += fresh; syncDown(); }
        markRead();
      } catch { /* offline: next round */ }
    };
    const find = (id) => msgs.find((m) => m.id === Number(id));

    // ---------------- composer: Enter sends (switchable), box grows, emoji, photo, reply
    // The box grows with the text: native where the browser can (exact under page zoom), measured otherwise.
    const autoSize = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('field-sizing', 'content');
    const grow = () => { if (autoSize) return; input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 132) + 'px'; };
    input.addEventListener('input', () => { grow(); const now = Date.now(); if (now - lastTyping > 2500) { lastTyping = now; rt.send('chat:typing', { to: fid }); } });
    input.addEventListener('keydown', (e) => {
      const enterSends = !prefs || prefs.enter_send !== false;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && enterSends && matchMedia('(pointer: fine)').matches) { e.preventDefault(); $('.ch-form', el).requestSubmit(); }
      if (e.key === 'Escape' && replyTo) { e.stopPropagation(); setReply(null); }
    });
    const setReply = (m) => {
      replyTo = m;
      replyBar.hidden = !m;
      replyBar.innerHTML = m ? `<div class="ch-quote${m.mine ? ' mine' : ''}"><b>${h(m.mine ? t('you') : friend.name)}</b><span>${m.image && !m.body ? '📷 ' + h(t('photo')) : h(m.body)}</span></div><button class="icon-btn" type="button" data-noreply aria-label="${h(t('cancel_reply'))}">${svg('x')}</button>` : '';
      if (m) input.focus();
    };
    replyBar.addEventListener('click', (e) => { if (e.target.closest('[data-noreply]')) setReply(null); });
    const send = async (payload) => {
      if (sending) return; sending = true; sendBtn.disabled = true;
      try {
        const { message } = await api.post(`/api/me/chat/${fid}`, { ...payload, reply_to: replyTo ? replyTo.id : undefined });
        if (!find(message.id)) { msgs.push(message); paint(); }
        setReply(null); return true;
      } catch (err) { toast(err.message, 'err'); return false; } finally { sending = false; sendBtn.disabled = false; }
    };
    $('.ch-form', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = input.value.trim(); if (!body) return;
      if (await send({ body })) { input.value = ''; grow(); closeEmoji(); }
      input.focus({ preventScroll: true });
    });
    $('.ch-attach input', el).addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      if (f.size > 15 * 1024 * 1024) { toast(t('image_too_large'), 'err'); return; }
      const caption = input.value.trim();
      const note = toast(t('sending_photo'));
      try { const up = await api.upload('/api/me/chat-image', f); if (await send({ image: up.image, body: caption })) { input.value = ''; grow(); } } catch (err) { toast(err.message, 'err'); }
      void note;
    });
    // emoji picker
    const paintEmoji = (cat) => {
      const list = cat === 'recent' ? recent() : EMOJI[cat].split(' ');
      $$('[data-ecat]', emojiBox).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ecat === cat)));
      $('.ch-egrid', emojiBox).innerHTML = list.length ? list.map((x) => `<button type="button" data-emoji="${h(x)}" aria-label="${h(x)}">${h(x)}</button>`).join('') : `<p class="small muted" style="grid-column:1/-1;padding:12px">${h(t('emoji_none_recent'))}</p>`;
    };
    const openEmoji = () => { emojiBox.hidden = false; $('.ch-ebtn', el).setAttribute('aria-expanded', 'true'); paintEmoji(recent().length ? 'recent' : 'smileys'); };
    const closeEmoji = () => { emojiBox.hidden = true; $('.ch-ebtn', el).setAttribute('aria-expanded', 'false'); };
    $('.ch-ebtn', el).addEventListener('click', () => (emojiBox.hidden ? openEmoji() : closeEmoji()));
    emojiBox.addEventListener('click', (e) => {
      const c = e.target.closest('[data-ecat]'); if (c) return paintEmoji(c.dataset.ecat);
      const em = e.target.closest('[data-emoji]'); if (!em) return;
      const s = input.selectionStart ?? input.value.length, en = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, s) + em.dataset.emoji + input.value.slice(en); input.selectionStart = input.selectionEnd = s + em.dataset.emoji.length;
      remember(em.dataset.emoji); grow(); if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
    });

    // ---------------- message actions: long-press / right-click / ⌄ button → reactions + reply / copy / delete
    let sheet = null;
    const closeSheet = () => { if (sheet) { sheet.remove(); sheet = null; } };
    const openSheet = (id, anchor) => {
      const m = find(id); if (!m || m.deleted) return;
      closeSheet();
      sheet = document.createElement('div'); sheet.className = 'ch-sheet'; sheet.setAttribute('role', 'menu');
      sheet.innerHTML = `<div class="ch-quick">${QUICK.map((x) => `<button type="button" data-q="${x}" aria-label="${x}">${x}</button>`).join('')}<button type="button" data-q="+" aria-label="${h(t('emoji'))}">＋</button></div>
        <button type="button" role="menuitem" data-do="reply">${ICON.reply} ${h(t('reply'))}</button>${m.body ? `<button type="button" role="menuitem" data-do="copy">${svg('copy')} ${h(t('copy'))}</button>` : ''}
        ${m.can_delete ? `<button type="button" role="menuitem" data-do="delete" class="bad">${svg('trash')} ${h(t('delete_everyone'))}</button>` : ''}`;
      root.appendChild(sheet);
      const r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
      const top = Math.min(Math.max(8, r.top - rr.top - 8), rr.height - sheet.offsetHeight - 8);
      sheet.style.top = top + 'px';
      sheet.style[m.mine ? 'right' : 'left'] = '12px';
      requestAnimationFrame(() => sheet && sheet.classList.add('on'));
      $('button', sheet).focus({ preventScroll: true });
      sheet.addEventListener('click', async (e) => {
        const q = e.target.closest('[data-q]'), a = e.target.closest('[data-do]');
        if (q) {
          if (q.dataset.q === '+') { closeSheet(); return pickEmoji((x) => react(m.id, x)); }
          closeSheet(); return react(m.id, q.dataset.q);
        }
        if (!a) return;
        closeSheet();
        if (a.dataset.do === 'reply') setReply(m);
        else if (a.dataset.do === 'copy') { try { await navigator.clipboard.writeText(m.body); toast(t('copied')); } catch { toast(m.body); } }
        else if (a.dataset.do === 'delete') {
          if (!(await NX7.confirmBox(t('delete_everyone'), t('delete_everyone_q'), t('delete_everyone'), 'btn-danger'))) return;
          try { await api.del(`/api/me/chat/messages/${m.id}`); Object.assign(m, { deleted: true, body: '', image: null, reactions: [], reply: null, can_delete: false }); paint(false); } catch (err) { toast(err.message, 'err'); }
        }
      });
    };
    const pickEmoji = (cb) => NX7.modal({ title: t('emoji'), body: `<div class="ch-egrid ch-egrid-lg">${Object.values(EMOJI).join(' ').split(' ').map((x) => `<button type="button" data-e="${h(x)}" aria-label="${h(x)}">${h(x)}</button>`).join('')}</div>`,
      onOpen: (mm, done) => mm.addEventListener('click', (e) => { const b = e.target.closest('[data-e]'); if (b) { remember(b.dataset.e); cb(b.dataset.e); done(null); } }) });
    const react = async (id, emoji) => {
      try { const d = await api.post(`/api/me/chat/messages/${id}/react`, { emoji }); const m = find(d.id); if (m) { m.reactions = d.reactions; paint(false); } }
      catch (err) { toast(err.message, 'err'); }
    };
    box.addEventListener('click', (e) => {
      const more = e.target.closest('[data-act]'); if (more) { e.stopPropagation(); return openSheet(more.dataset.act, more.closest('.ch-bub')); }
      const rc = e.target.closest('[data-react]'); if (rc) return react(rc.closest('[data-id]').dataset.id, rc.dataset.react);
      const j = e.target.closest('[data-jump]'); if (j) { const tgt = $(`[data-id="${j.dataset.jump}"]`, box); if (tgt) { tgt.scrollIntoView({ block: 'center', behavior: NX7.reducedMotion() ? 'auto' : 'smooth' }); tgt.classList.add('flash'); setTimeout(() => tgt.classList.remove('flash'), 1200); } return; }
      const pic = e.target.closest('[data-pic]'); if (pic) return NX7.modal({ title: t('photo'), wide: true, body: `<img src="${h(pic.dataset.pic)}" alt="" style="width:100%;border-radius:14px">` });
    });
    box.addEventListener('contextmenu', (e) => { const b = e.target.closest('.ch-msg:not(.deleted) .ch-bub'); if (!b || e.target.closest('a')) return; e.preventDefault(); openSheet(b.closest('[data-id]').dataset.id, b); });
    // touch: long-press opens the menu; swipe right replies (transform only — 120 Hz friendly)
    let press = null, sx = 0, sy = 0, swiping = null;
    box.addEventListener('touchstart', (e) => {
      const b = e.target.closest('.ch-msg:not(.deleted) .ch-bub'); if (!b) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; swiping = b;
      press = setTimeout(() => { press = null; if (navigator.vibrate) navigator.vibrate(12); openSheet(b.closest('[data-id]').dataset.id, b); swiping = null; }, 450);
    }, { passive: true });
    box.addEventListener('touchmove', (e) => {
      if (!swiping) return;
      const dx = e.touches[0].clientX - sx, dy = e.touches[0].clientY - sy;
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) { clearTimeout(press); press = null; }
      if (Math.abs(dy) > Math.abs(dx)) { swiping.style.transform = ''; swiping = Math.abs(dy) > 12 ? null : swiping; return; }
      if (dx > 0) swiping.style.transform = `translateX(${Math.min(dx, 72)}px)`;
    }, { passive: true });
    box.addEventListener('touchend', (e) => {
      clearTimeout(press); press = null;
      if (!swiping) return;
      const dx = e.changedTouches[0].clientX - sx, b = swiping; swiping = null;
      b.style.transition = 'transform .18s var(--ease-out)'; b.style.transform = '';
      setTimeout(() => { b.style.transition = ''; }, 200);
      if (dx > 60) { const m = find(b.closest('[data-id]').dataset.id); if (m) setReply(m); }
    }, { passive: true });
    document.addEventListener('click', (e) => { if (sheet && !sheet.contains(e.target)) closeSheet(); if (!menu.hidden && !menu.contains(e.target) && e.target !== menuBtn && !menuBtn.contains(e.target)) { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); } });
    const onKey = (e) => { if (e.key === 'Escape') { if (sheet) closeSheet(); else if (!emojiBox.hidden) closeEmoji(); else if (!menu.hidden) { menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false'); } } };
    document.addEventListener('keydown', onKey);

    // ---------------- header menu: customize, search
    menuBtn.addEventListener('click', () => { menu.hidden = !menu.hidden; menuBtn.setAttribute('aria-expanded', String(!menu.hidden)); if (!menu.hidden) $('button', menu).focus(); });
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('[data-menu]'); if (!b) return;
      menu.hidden = true; menuBtn.setAttribute('aria-expanded', 'false');
      if (b.dataset.menu === 'look') customize(root);
      else { searchBar.hidden = false; $('input', searchBar).focus(); }
    });
    const runSearch = (dir = 0) => {
      const hits = searchQ ? msgs.filter((m) => !m.deleted && m.body && m.body.toLowerCase().includes(searchQ.toLowerCase())) : [];
      $('.ch-scount', searchBar).textContent = searchQ ? `${digits(hits.length ? (searchIdx + 1 + hits.length) % hits.length || hits.length : 0)}/${digits(hits.length)}` : '';
      if (!hits.length) { paint(false); return; }
      searchIdx = dir === 0 ? hits.length - 1 : (searchIdx + dir + hits.length) % hits.length;
      paint(false);
      $('.ch-scount', searchBar).textContent = `${digits(searchIdx + 1)}/${digits(hits.length)}`;
      $(`[data-id="${hits[searchIdx].id}"]`, box)?.scrollIntoView({ block: 'center' });
    };
    $('input', searchBar).addEventListener('input', (e) => { searchQ = e.target.value.trim(); searchIdx = -1; runSearch(0); });
    searchBar.addEventListener('click', (e) => {
      if (e.target.closest('[data-sprev]')) runSearch(-1); else if (e.target.closest('[data-snext]')) runSearch(1);
      else if (e.target.closest('[data-sclose]')) { searchBar.hidden = true; searchQ = ''; $('input', searchBar).value = ''; paint(false); }
    });

    box.addEventListener('click', async (e) => {
      if (!e.target.closest('.ch-older') || !msgs.length) return;
      const d = await api.get(`/api/me/chat/${fid}?before=${msgs[0].id}`).catch(() => null); if (!d || !alive) return;
      const h0 = box.scrollHeight; msgs = d.messages.concat(msgs); more = d.more; paint(false); box.scrollTop = box.scrollHeight - h0;
    });

    // ---------------- live events
    const onMsg = (m) => {
      if (!alive || !(m.from === fid || m.to === fid) || find(m.id)) return;
      const stick = m.mine || atBottom(); msgs.push(m); paint(stick);
      if (!m.mine) { if (!stick) { newBelow++; syncDown(); } markRead(); typing = false; head(); }
    };
    const onTyping = (d) => { if (!alive || d.from !== fid) return; typing = true; head(); clearTimeout(typingTimer); typingTimer = setTimeout(() => { typing = false; head(); }, 3500); };
    const onRead = (d) => { if (alive && d.by === fid) { msgs.forEach((m) => { if (m.mine) { m.read_at = m.read_at || d.at; m.delivered_at = m.delivered_at || d.at; } }); paint(atBottom()); } };
    const onDelivered = (d) => { if (alive && d.by === fid) { msgs.forEach((m) => { if (m.mine) m.delivered_at = m.delivered_at || d.at; }); paint(atBottom()); } };
    const onReaction = (d) => { const m = alive && find(d.id); if (m) { m.reactions = d.reactions; paint(atBottom()); } };
    const onDeleted = (d) => { const m = alive && find(d.id); if (m) { Object.assign(m, { deleted: true, body: '', image: null, reactions: [], reply: null, can_delete: false }); paint(atBottom()); } };
    const onPres = (p) => { if (alive && p.id === fid) { if (!p.online && friend) friend.last_seen = friend.last_seen ? Math.floor(Date.now() / 1000) : friend.last_seen; head(); } };
    const onVis = () => markRead();
    const EV = [['chat:message', onMsg], ['chat:typing', onTyping], ['chat:read', onRead], ['chat:delivered', onDelivered], ['chat:reaction', onReaction], ['chat:deleted', onDeleted], ['presence:update', onPres], ['presence:list', head]];
    EV.forEach(([k, f]) => rt.on(k, f));
    document.addEventListener('visibilitychange', onVis);
    // Live link down? Fetch every 6 s until it is back.
    poll = setInterval(() => { if (!rt.connected() && document.visibilityState === 'visible') fetchNew(); }, 6000);
    load();
    return { destroy() {
      alive = false; clearInterval(poll); clearTimeout(typingTimer); closeSheet(); if (window.__nx7ChatWith === fid) window.__nx7ChatWith = null;
      EV.forEach(([k, f]) => rt.off(k, f)); document.removeEventListener('visibilitychange', onVis); document.removeEventListener('keydown', onKey);
    } };
  }

  /** Chat look & privacy (saved on the server, so it follows the player to every phone). */
  async function customize(applyTo) {
    await loadPrefs();
    const p = { ...prefs };
    const WP = ['arena', 'pitch', 'night', 'sunset', 'plain', 'paper'], BB = ['glass', 'brand', 'green', 'blue', 'purple', 'rose', 'slate'];
    const sw = (name, list, cur, cls) => `<div class="ch-swatches" role="radiogroup" aria-label="${h(t(name))}">${list.map((k) => `<button type="button" role="radio" class="${cls}" data-${name}="${k}" data-k="${k}" aria-checked="${k === cur}" aria-label="${h(t(name + '_' + k))}"><span></span></button>`).join('')}</div>`;
    await NX7.modal({ title: t('customize_chat'), body: `<div class="stack">
        <div class="ch-preview" data-wp="${h(p.wallpaper)}" data-bubble="${h(p.bubble)}" data-size="${h(p.text_size)}"><div class="ch-msg"><div class="ch-bub"><p>${h(t('preview_them'))}</p></div></div><div class="ch-msg mine"><div class="ch-bub"><p>${h(t('preview_me'))}</p><span class="ch-meta"><time>9:41 PM</time><span class="ch-tick read">${ICON.ticks}</span></span></div></div></div>
        <div><p class="label">${h(t('wallpaper'))}</p>${sw('wallpaper', WP, p.wallpaper, 'wp-sw')}</div>
        <div><p class="label">${h(t('bubble'))}</p>${sw('bubble', BB, p.bubble, 'bb-sw')}</div>
        <div><p class="label">${h(t('text_size'))}</p><div class="seg" role="radiogroup">${['s', 'm', 'l'].map((k) => `<button type="button" data-size="${k}" aria-pressed="${k === p.text_size}">${h(t('size_' + k))}</button>`).join('')}</div></div>
        <div><label class="switch"><input type="checkbox" data-pref="enter_send" ${p.enter_send ? 'checked' : ''}><span class="track"></span>${h(t('enter_send'))}</label></div>
        <div><label class="switch"><input type="checkbox" data-pref="show_last_seen" ${p.show_last_seen ? 'checked' : ''}><span class="track"></span>${h(t('share_last_seen'))}</label></div>
        <div><label class="switch"><input type="checkbox" data-pref="read_receipts" ${p.read_receipts ? 'checked' : ''}><span class="track"></span>${h(t('read_receipts'))}</label></div>
        <p class="small muted" style="margin:0">${h(t('privacy_note'))}</p></div>`,
    onOpen: (m) => {
      const pv = $('.ch-preview', m);
      m.addEventListener('click', (e) => {
        const w = e.target.closest('[data-wallpaper]'), b = e.target.closest('[data-bubble]'), s = e.target.closest('button[data-size]');
        if (w) { p.wallpaper = w.dataset.wallpaper; $$('[data-wallpaper]', m).forEach((x) => x.setAttribute('aria-checked', String(x === w))); pv.dataset.wp = p.wallpaper; }
        if (b && b.closest('.ch-swatches')) { p.bubble = b.dataset.bubble; $$('.ch-swatches [data-bubble]', m).forEach((x) => x.setAttribute('aria-checked', String(x === b))); pv.dataset.bubble = p.bubble; }
        if (s) { p.text_size = s.dataset.size; $$('button[data-size]', m).forEach((x) => x.setAttribute('aria-pressed', String(x === s))); pv.dataset.size = p.text_size; }
      });
      $$('[data-pref]', m).forEach((c) => c.addEventListener('change', () => { p[c.dataset.pref] = c.checked; }));
    },
    actions: [{ label: t('cancel'), value: null }, { label: t('save'), cls: 'btn-primary', handler: async () => { const d = await api.put('/api/me/chat-prefs', p); prefs = d.prefs; $$('.ch-thread').forEach(applyLook); if (applyTo) applyLook(applyTo); toast(t('saved')); } }] });
  }

  /** Floating chat box for the Player Profile (hidden on the Messages page itself). */
  function dock() {
    if ($('#chatFab')) return;
    const fab = document.createElement('button'); fab.type = 'button'; fab.id = 'chatFab'; fab.className = 'chat-fab'; fab.setAttribute('aria-label', t('open_chat')); fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'chatDock');
    fab.innerHTML = `${svg('chat')}<span class="chat-fab-n" hidden></span>`;
    const panel = document.createElement('section'); panel.id = 'chatDock'; panel.className = 'chat-dock'; panel.hidden = true; panel.setAttribute('aria-label', t('nav_messages'));
    panel.innerHTML = `<header class="cd-head"><b>${svg('chat')} ${h(t('nav_messages'))}</b><span class="row" style="gap:4px"><button class="icon-btn" type="button" data-look aria-label="${h(t('customize_chat'))}">🎨</button><a class="icon-btn" href="#/messages" aria-label="${h(t('view_all'))}">${svg('grid')}</a><button class="icon-btn" type="button" data-close aria-label="${h(t('close_chat'))}">${svg('x')}</button></span></header><div class="cd-body"></div>`;
    document.body.append(fab, panel);
    const body = $('.cd-body', panel);
    let list = null, th = null;
    const showList = () => { th && th.destroy(); th = null; body.innerHTML = '<div class="cd-list"></div>'; list = friends($('.cd-list', body), { onPick: (f) => showThread(f.id) }); };
    const showThread = (id) => { list && list.destroy(); list = null; body.innerHTML = '<div class="cd-thread"></div>'; th = thread($('.cd-thread', body), id, { compact: true, onBack: showList }); };
    const open = () => { panel.hidden = false; fab.setAttribute('aria-expanded', 'true'); document.body.classList.add('chat-open'); requestAnimationFrame(() => panel.classList.add('on')); showList(); };
    const close = () => { panel.classList.remove('on'); fab.setAttribute('aria-expanded', 'false'); document.body.classList.remove('chat-open'); th && th.destroy(); list && list.destroy(); th = list = null; setTimeout(() => { if (!panel.classList.contains('on')) panel.hidden = true; }, 200); fab.focus({ preventScroll: true }); };
    fab.addEventListener('click', () => (panel.hidden ? open() : close()));
    $('[data-close]', panel).addEventListener('click', close);
    $('[data-look]', panel).addEventListener('click', () => customize());
    panel.addEventListener('click', (e) => { if (e.target.closest('a[href="#/messages"]')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden && !document.querySelector('.modal-back, .ch-sheet, .ch-emoji:not([hidden])')) close(); });
    const badgeN = $('.chat-fab-n', fab);
    const count = () => api.get('/api/me/friends').then((d) => { const n = d.friends.reduce((a, f) => a + f.unread, 0); badgeN.hidden = !n; badgeN.textContent = digits(n > 99 ? '99+' : n); fab.setAttribute('aria-label', n ? `${digits(n)} ${t('open_chat')}` : t('open_chat')); }).catch(() => {});
    rt.on('chat:message', count); NX7.bus.on('chat:readlocal', count);
    const sync = () => { const onMessages = /^#\/messages/.test(location.hash); fab.hidden = onMessages; if (onMessages && !panel.hidden) close(); };
    addEventListener('hashchange', sync); sync(); count();
  }

  window.NX7Chat = { friends, thread, dock, avatar, customize };
})();
