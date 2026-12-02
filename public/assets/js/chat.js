/* v6.2 Player chat — END-TO-END ENCRYPTED, inbox + conversation + info screen in a popular-messenger layout
   (inbox with active friends row, search and filters; conversation with time breaks, grouped bubbles, rounded
   composer with camera / photo / emoji / + menu; info screen with Profile, Search, Mute, Customize,
   Disappearing messages, Privacy & safety, Nicknames, Shared photos). Own design, no third-party branding.
   Encryption: public/assets/js/e2ee.js. Plain text exists only in this page's memory; nothing readable is stored
   on the server or in this browser's storage (except your nicknames / saved replies, which never leave the device). */
(function () {
  'use strict';
  const { t, h, $, $$, api, svg, toast, digits } = NX7;
  const rt = NX7.realtime, E = window.NX7E2EE;
  const LS = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } } };
  const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  const EMOJI = {
    smileys: '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😎 🤓 🥳 😏 😒 😞 😔 😟 😕 🙁 😣 😖 😫 😩 🥺 😢 😭 😤 😠 😡 🤯 😳 🥵 🥶 😱 😨 😰 🤗 🤔 🤭 🤫 😶 😐 😑 😬 🙄 😯 😲 🥱 😴 🤤 😪 😵 🤐 🤢 🤮 🤧 😷 🤒 🤕 🤑 🤠 😈 👻 💀 🤖',
    people: '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 👋 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 👀 👊 ✊ 🤛 🤜 🫶 🙋 🙆 🙅 🤷 🤦 🏃 🚶 💃 🕺 👯',
    sports: '⚽ 🏏 🏸 🎱 🏊 🏀 🏐 🏈 🎾 🏓 🥅 ⛳ 🏆 🥇 🥈 🥉 🏅 🎖️ 🎯 🏋️ 🤸 🤾 ⛹️ 🧘 🚴 🥊 🥋 🎽 👟 🧢 ⏱️ 🔥 💯 ⚡ 🎉 🎊 📣 🔔',
    food: '☕ 🍵 🧃 🥤 🧋 🍹 🥛 💧 🍔 🍟 🍕 🌭 🥪 🌯 🍗 🍖 🍜 🍛 🍚 🍤 🍩 🍪 🎂 🍰 🍫 🍬 🍭 🍿 🍎 🍌 🍉 🍇 🍓 🥭 🍍 🥥',
    nature: '☀️ 🌤️ ⛅ 🌧️ ⛈️ 🌈 🌙 ⭐ 🌟 ✨ ☁️ 🌊 🌴 🌳 🌵 🌸 🌺 🌻 🌹 🍀 🍁 🐶 🐱 🐯 🦁 🐴 🐮 🐔 🐦 🦅 🐟 🐬 🦋 🐝',
    symbols: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ✅ ❌ ⭕ ❗ ❓ ‼️ ⚠️ 🚫 💤 🆗 🆕 🔝 🔜 📍 🕗 📅 📸 🎵 🎶 💬',
  };
  const CATS = [['recent', '🕘'], ['smileys', '😀'], ['people', '👍'], ['sports', '⚽'], ['food', '☕'], ['nature', '🌙'], ['symbols', '❤️']];
  const recent = () => (LS.get('nx7_emoji_recent') || '').split(' ').filter(Boolean).slice(0, 32);
  const remember = (e) => LS.set('nx7_emoji_recent', [e, ...recent().filter((x) => x !== e)].slice(0, 32).join(' '));
  const I = (d, w = 24) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    tick: '<svg class="tk" viewBox="0 0 18 12" aria-hidden="true"><path d="M1.5 6.5l3.5 3.5L12 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    ticks: '<svg class="tk" viewBox="0 0 22 12" aria-hidden="true"><path d="M1.5 6.5l3.5 3.5L12 2.5M9 9.8l.4.2L16.8 2.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    smile: I('<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01"/>'),
    camera: I('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
    gallery: I('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9.5" r="1.6"/><path d="M21 16l-5-5-8 8"/>'),
    plus: I('<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>'),
    info: I('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
    lock: I('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 16),
    reply: I('<path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 6 6v5"/>', 18),
    down: I('<path d="M6 9l6 6 6-6"/>', 20),
    bell: I('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>'),
    user: I('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    search: I('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'),
    dots: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    palette: I('<path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.6-1 1.2-1.9-.5-1 .2-2.1 1.3-2.1H17a4 4 0 0 0 4-4c0-5-4-10-9-10z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>'),
    timer: I('<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>'),
    shield: I('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
    tag: I('<path d="M3 12l9-9h8v8l-9 9z"/><circle cx="16" cy="8" r="1.5"/>'),
    pin: I('<path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>'),
    saved: I('<path d="M6 3h12v18l-6-4-6 4z"/>'),
    edit: I('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
  };
  const avatar = (p, cls = '') => `<span class="avatar ${cls}">${p.photo ? `<img src="${h(p.photo)}" alt="" loading="lazy">` : h(((p.nick || p.name) || '?')[0])}</span>`;
  const dot = (p) => `<i class="ch-dot ${rt.isOnline(p.id) ? 'on' : ''}" data-online="${p.id}" aria-hidden="true"></i>`;
  const nick = (f) => (f ? LS.get('nx7_nick_' + f.id) || f.name : '');
  const nowS = () => Math.floor(Date.now() / 1000);
  const dayKey = (e) => new Date((e + 6 * 3600) * 1000).toISOString().slice(0, 10);
  const DOW = () => (NX7.lang === 'bn' ? ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহঃ', 'শুক্র', 'শনি'] : ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']);
  /** Time break between conversations (like "MON 1:34 AM", "YESTERDAY 6:44 PM", "8:27 AM"). */
  const breakLabel = (e) => {
    const k = dayKey(e), today = dayKey(nowS());
    if (k === today) return NX7.fmtTime(e);
    if (k === dayKey(nowS() - 86400)) return `${t('yesterday').toUpperCase()} ${NX7.fmtTime(e)}`;
    if (nowS() - e < 6 * 86400) return `${DOW()[new Date((e + 6 * 3600) * 1000).getUTCDay()]} ${NX7.fmtTime(e)}`;
    return `${NX7.fmtDate(e)} ${NX7.fmtTime(e)}`;
  };
  const shortAgo = (e) => { const s = nowS() - e; return s < 60 ? t('now_short') : s < 3600 ? digits(Math.floor(s / 60)) + 'm' : s < 86400 ? digits(Math.floor(s / 3600)) + 'h' : s < 7 * 86400 ? digits(Math.floor(s / 86400)) + 'd' : digits(Math.floor(s / (7 * 86400))) + 'w'; };
  const activeText = (f) => (rt.isOnline(f.id) ? t('chat_active_now') : f.last_seen ? t('active_ago', { t: shortAgo(f.last_seen) }) : '');

  // ---------------------------------------------------------------- encryption session (this device)
  let me = null, meId = null, prefs = null;
  const keyCache = new Map(); // friendId -> key directory
  const plain = new Map();    // message id -> decrypted content (memory only)
  const blobUrls = new Map(); // blob id -> object URL (memory only)
  const secureOK = () => !!(E && E.supported() && window.isSecureContext && window.indexedDB);
  async function session() {
    if (me) return me;
    if (!secureOK()) { const e = new Error(t('e2ee_need_https')); e.code = 'insecure'; throw e; }
    const who = NX7.me && NX7.me(); meId = who && who.customer ? who.customer.id : (await api.get('/api/auth/me')).customer.id;
    me = await E.deviceFor(meId);
    await api.post('/api/me/e2ee/devices', { device_id: me.device_id, ecdh_pub: me.ecdh_pub, sign_pub: me.sign_pub, label: navigator.userAgent.replace(/^.*?\(([^)]*)\).*$/, '$1').slice(0, 60) });
    return me;
  }
  async function keys(fid, fresh = false) {
    if (!fresh && keyCache.has(fid)) return keyCache.get(fid);
    const k = await api.get(`/api/me/e2ee/keys/${fid}`);
    keyCache.set(fid, k); return k;
  }
  rt.on('e2ee:keys', (d) => keyCache.delete(d.id));
  async function seal(fid, value) {
    await session();
    let k = await keys(fid);
    if (!k.friend.length) k = await keys(fid, true);
    if (!k.friend.length) { const e = new Error(t('e2ee_friend_no_device')); e.code = 'friend_no_device'; throw e; }
    return E.seal(value, [...k.friend, ...k.mine], me);
  }
  async function open(fid, env) {
    await session();
    let k = await keys(fid);
    const signer = async (id) => { let s = k.signers.find((x) => x.device_id === id); if (!s) { k = await keys(fid, true); s = k.signers.find((x) => x.device_id === id); } return s && s.sign_pub; };
    return E.open(env, me, signer);
  }
  /** Readable content of a message: {t?, img?, loc?} or a status (deleted / legacy / not for this device / broken). */
  async function content(fid, m) {
    if (m.deleted) return { deleted: true };
    if (m.legacy) return { t: m.legacy.body, legacy: true };
    if (plain.has(m.id)) return plain.get(m.id);
    let c;
    try { c = await open(fid, m.enc); } catch (e) { c = e.code === 'not_for_device' ? { locked: true } : { broken: true }; }
    plain.set(m.id, c); return c;
  }
  async function blobUrl(img) {
    if (blobUrls.has(img.id)) return blobUrls.get(img.id);
    const res = await fetch('/api/me/chat-blob/' + encodeURIComponent(img.id), { credentials: 'same-origin' });
    if (!res.ok) throw new Error('photo');
    const bytes = await E.openBytes(new Uint8Array(await res.arrayBuffer()), img.key, img.iv);
    const url = URL.createObjectURL(new Blob([bytes], { type: img.type || 'image/jpeg' }));
    blobUrls.set(img.id, url); return url;
  }
  /** Photo → resized on the device (max 1600 px) → encrypted → uploaded. */
  async function sendPhoto(file) {
    const bmp = await createImageBitmap(file);
    const sc = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * sc); cv.height = Math.round(bmp.height * sc);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.84));
    const sealed = await E.sealBytes(new Uint8Array(await blob.arrayBuffer()));
    const up = await api.upload('/api/me/chat-blob', new Blob([sealed.data], { type: 'application/octet-stream' }));
    return { id: up.id, key: sealed.key, iv: sealed.iv, type: 'image/jpeg', w: cv.width, h: cv.height };
  }
  const loadPrefs = () => (prefs ? Promise.resolve(prefs) : api.get('/api/me/chat-prefs').then((d) => (prefs = d.prefs)).catch(() => (prefs = { wallpaper: 'plain', bubble: 'insta', text_size: 'm', enter_send: true, show_last_seen: true, read_receipts: true })));
  const applyLook = (el) => { if (!prefs || !el) return; el.dataset.wp = prefs.wallpaper; el.dataset.bubble = prefs.bubble; el.dataset.size = prefs.text_size; };
  const insecureBox = (el) => { el.innerHTML = `<div class="ch-empty">${ICON.lock}<p><b>${h(t('e2ee_title'))}</b><br>${h(t('e2ee_need_https'))}</p></div>`; };

  // ---------------------------------------------------------------- inbox (friends)
  function friends(el, { onPick, activeId = null } = {}) {
    let data = null, alive = true, filter = 'all', q = '';
    const previews = new Map();
    const line = (f) => {
      const l = f.last;
      if (f.unread) return `<b>${h(f.unread > 1 ? t('n_new_messages', { n: digits(f.unread > 4 ? '4+' : f.unread) }) : t('one_new_message'))}</b> · ${h(shortAgo(l ? l.at : nowS()))}`;
      if (!l) return h(activeText(f) || t('say_hi'));
      if (l.mine) return h(l.deleted ? t('you_deleted') : t('sent_ago', { t: shortAgo(l.at) }));
      const p = previews.get(f.id);
      return `${h(p || (l.deleted ? t('msg_deleted') : l.photo ? '📷 ' + t('photo') : '🔒 ' + t('e2ee_message')))} · ${h(shortAgo(l.at))}`;
    };
    const paint = () => {
      if (!alive || !data) return;
      const fs = data.friends.filter((f) => (filter === 'unread' ? f.unread : true) && (!q || nick(f).toLowerCase().includes(q)));
      const act = data.friends.slice().sort((a, b) => (rt.isOnline(b.id) - rt.isOnline(a.id)) || ((b.last && b.last.at) || 0) - ((a.last && a.last.at) || 0)).slice(0, 12);
      el.innerHTML = `<div class="ib">
        <label class="ib-search">${ICON.search}<input type="search" placeholder="${h(t('search'))}" aria-label="${h(t('search'))}" value="${h(q)}"></label>
        ${act.length ? `<div class="ib-active" role="list" aria-label="${h(t('friends_label'))}">${act.map((f) => `<button type="button" role="listitem" class="ib-act" data-f="${f.id}"><span class="ch-av big${rt.isOnline(f.id) ? ' ring' : ''}">${avatar(f, 'lg')}${dot(f)}</span><small>${h(nick(f).split(' ')[0])}</small></button>`).join('')}</div>` : ''}
        <div class="ib-chips" role="tablist"><button type="button" role="tab" data-filter="all" aria-selected="${filter === 'all'}">${h(t('all'))}</button><button type="button" role="tab" data-filter="unread" aria-selected="${filter === 'unread'}">${h(t('unread_cap'))}${data.friends.some((f) => f.unread) ? ` <i class="ib-red"></i>` : ''}</button><a class="ib-chip-link" href="/community.html#friends">${h(t('requests_cap'))}${data.incoming.length ? ` ${h(digits(data.incoming.length))}` : ''}</a></div>
        ${fs.length ? `<ul class="ch-list" role="list">${fs.map((f) => `<li><button type="button" class="ch-friend${f.id === activeId ? ' on' : ''}${f.unread ? ' unread' : ''}" data-f="${f.id}">
            <span class="ch-av">${avatar(f)}${dot(f)}</span><span class="ch-ft"><b>${h(nick(f))}${f.muted ? ' 🔕' : ''}</b><small>${line(f)}</small></span>${f.unread ? '<i class="ib-blue" aria-hidden="true"></i>' : ''}</button></li>`).join('')}</ul>`
          : data.friends.length ? `<p class="muted small" style="padding:16px">${h(t('no_match'))}</p>`
          : `<div class="ch-empty">${svg('users')}<p><b>${h(t('no_friends'))}</b><br>${h(t('no_friends_d'))}</p><a class="btn btn-sm btn-primary" href="/community.html#find">${svg('search')} ${h(t('tab_find'))}</a></div>`}</div>`;
      const inp = $('.ib-search input', el);
      inp.addEventListener('input', () => { q = inp.value.trim().toLowerCase(); const pos = inp.selectionStart; paint(); const n = $('.ib-search input', el); n.focus(); n.setSelectionRange(pos, pos); });
    };
    const decryptPreviews = async () => {
      for (const f of (data && data.friends) || []) {
        const l = f.last; if (!l || l.mine || !l.enc || previews.has(f.id)) continue;
        try { const c = await content(f.id, { id: l.id, enc: l.enc }); previews.set(f.id, c.t ? c.t.slice(0, 60) : c.img ? '📷 ' + t('photo') : c.loc ? '📍 ' + t('location') : '🔒 ' + t('e2ee_message')); } catch { /* keep the lock */ }
      }
      paint();
    };
    const load = () => api.get('/api/me/friends').then((d) => { data = d; paint(); if (secureOK()) session().then(decryptPreviews).catch(() => {}); }).catch((e) => { if (alive) NX7.errorState(el, e, load); });
    el.innerHTML = `<div class="skel" style="height:44px;margin:10px"></div><div class="skel" style="height:64px;margin:10px"></div><div class="skel" style="height:64px;margin:10px"></div>`;
    el.addEventListener('click', (e) => {
      const ft = e.target.closest('[data-filter]'); if (ft) { filter = ft.dataset.filter; paint(); return; }
      const b = e.target.closest('[data-f]'); if (!b || !data) return;
      const f = data.friends.find((x) => String(x.id) === b.dataset.f); if (f) { activeId = f.id; f.unread = 0; paint(); onPick && onPick(f); }
    });
    const onMsg = () => { previews.clear(); load(); };
    const onPres = (p) => { el.querySelectorAll(`[data-online="${p.id}"]`).forEach((x) => x.classList.toggle('on', !!p.online)); };
    const EV = [['chat:message', onMsg], ['chat:deleted', onMsg], ['friend:accepted', onMsg], ['presence:update', onPres], ['presence:list', paint]];
    EV.forEach(([k, f]) => rt.on(k, f));
    load();
    return { refresh: load, setActive(id) { activeId = id; paint(); }, destroy() { alive = false; EV.forEach(([k, f]) => rt.off(k, f)); } };
  }

  // ---------------------------------------------------------------- conversation
  function thread(el, friendId, { onBack = null, compact = false } = {}) {
    const fid = Number(friendId);
    let alive = true, msgs = [], friend = null, more = false, typingTimer = null, lastTyping = 0, poll = null, sending = false, replyTo = null, typing = false, newBelow = 0, searchQ = '', searchIdx = -1, disappear = 0, muted = null, view = 'chat';
    window.__nx7ChatWith = fid;
    el.innerHTML = `<div class="ch-thread${compact ? ' compact' : ''}" data-wp="plain" data-bubble="insta" data-size="m">
      <header class="ch-head">${onBack ? `<button class="icon-btn ch-back" type="button" aria-label="${h(t('back'))}">${svg('back')}</button>` : ''}<button type="button" class="ch-who" data-info><span class="skel" style="width:140px;height:18px;display:block"></span></button>
        <button class="icon-btn ch-info-btn" type="button" data-info aria-label="${h(t('chat_info'))}">${ICON.info}</button></header>
      <div class="ch-search" hidden><input class="input" type="search" placeholder="${h(t('search_chat'))}" aria-label="${h(t('search_chat'))}"><span class="ch-scount small muted"></span><button class="icon-btn" type="button" data-sprev aria-label="${h(t('previous'))}">↑</button><button class="icon-btn" type="button" data-snext aria-label="${h(t('next'))}">↓</button><button class="icon-btn" type="button" data-sclose aria-label="${h(t('close'))}">${svg('x')}</button></div>
      <div class="ch-msgs" role="log" aria-live="polite" aria-relevant="additions" tabindex="0"><div class="skel" style="height:40px;width:60%;margin:12px"></div><div class="skel" style="height:40px;width:50%;margin:12px 12px 12px auto"></div></div>
      <button class="ch-down" type="button" hidden aria-label="${h(t('jump_latest'))}">${ICON.down}<span class="ch-down-n" hidden></span></button>
      <div class="ch-emoji" hidden role="dialog" aria-label="${h(t('emoji'))}"><div class="ch-etabs" role="tablist">${CATS.map(([k, ic], i) => `<button type="button" role="tab" data-ecat="${k}" aria-selected="${i === 1}" aria-label="${h(t('emoji_' + k))}">${ic}</button>`).join('')}</div><div class="ch-egrid"></div></div>
      <div class="ch-plus" hidden role="menu"><button type="button" role="menuitem" data-plus="saved">${ICON.saved} ${h(t('saved_replies'))}</button><button type="button" role="menuitem" data-plus="location">${ICON.pin} ${h(t('send_location'))}</button><button type="button" role="menuitem" data-plus="photo">${ICON.gallery} ${h(t('send_photo'))}</button></div>
      <div class="ch-reply" hidden></div>
      <form class="ch-form ig" novalidate>
        <button type="button" class="ch-cam" aria-label="${h(t('take_photo'))}">${ICON.camera}</button><input type="file" accept="image/*" capture="environment" class="sr-only ch-cam-native" tabindex="-1" aria-hidden="true">
        <label class="sr-only" for="chIn${fid}">${h(t('type_message'))}</label><textarea id="chIn${fid}" class="ch-in" rows="1" maxlength="2000" placeholder="${h(t('message_ph'))}" enterkeyhint="send" disabled></textarea>
        <span class="ch-tools"><label class="ch-tool" aria-label="${h(t('send_photo'))}">${ICON.gallery}<input type="file" accept="image/*" class="sr-only" tabindex="-1"></label><button class="ch-tool ch-ebtn" type="button" aria-label="${h(t('emoji'))}" aria-expanded="false">${ICON.smile}</button><button class="ch-tool ch-pbtn" type="button" aria-label="${h(t('more'))}" aria-expanded="false">${ICON.plus}</button></span>
        <button class="ch-send-txt" type="submit" hidden disabled>${h(t('send'))}</button></form>
      <section class="ch-details" hidden></section></div>`;
    const root = $('.ch-thread', el), box = $('.ch-msgs', el), input = $('.ch-in', el), sendBtn = $('.ch-send-txt', el), who = $('.ch-who', el);
    const downBtn = $('.ch-down', el), emojiBox = $('.ch-emoji', el), plusBox = $('.ch-plus', el), replyBar = $('.ch-reply', el), searchBar = $('.ch-search', el), details = $('.ch-details', el);
    if (onBack) $('.ch-back', el).addEventListener('click', () => (view === 'info' ? showChat() : onBack()));
    loadPrefs().then(() => applyLook(root));

    const head = () => {
      if (!friend) return;
      const status = typing ? `<span class="ch-typing-dots">${h(t('typing'))}</span>` : h(activeText(friend));
      who.innerHTML = `<span class="ch-av">${avatar(friend)}${dot(friend)}</span><span class="ch-ft"><b>${h(nick(friend))}</b><small class="ch-status">${status}</small></span>`;
    };
    // ---- rendering (content comes decrypted from memory; nothing readable is written anywhere)
    const linkify = (s) => h(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener nofollow ugc">$1</a>').replace(/\n/g, '<br>');
    const hl = (html) => { if (!searchQ) return html; const q = h(searchQ).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return html.replace(new RegExp(`(?![^<]*>)(${q})`, 'gi'), '<mark>$1</mark>'); };
    const onlyEmoji = (s) => s && s.length <= 12 && /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(s);
    const C = (m) => plain.get(m.id) || (m.deleted ? { deleted: true } : m.legacy ? { t: m.legacy.body, legacy: true } : { pending: true });
    const tickOf = (m) => !m.mine || m.deleted ? '' : m.read_at ? `<span class="ch-tick read">${ICON.ticks}<i class="sr-only">${h(t('seen'))}</i></span>` : m.delivered_at ? `<span class="ch-tick">${ICON.ticks}<i class="sr-only">${h(t('delivered'))}</i></span>` : `<span class="ch-tick">${ICON.tick}<i class="sr-only">${h(t('sent'))}</i></span>`;
    const quoteOf = (id) => {
      const q = msgs.find((x) => x.id === id); if (!q) return '';
      const c = C(q);
      return `<button type="button" class="ch-quote${q.mine ? ' mine' : ''}" data-jump="${q.id}"><b>${h(q.mine ? t('you') : nick(friend))}</b><span>${c.deleted ? h(t('msg_deleted')) : c.t ? h(c.t.slice(0, 120)) : c.img ? '📷 ' + h(t('photo')) : c.loc ? '📍 ' + h(t('location')) : '🔒'}</span></button>`;
    };
    const reactsOf = (m) => {
      const agg = new Map();
      for (const r of m.reactions || []) { const e = r.emoji || (r._plain && r._plain.r); if (!e) continue; const x = agg.get(e) || { e, n: 0, mine: false }; x.n++; if (r.by === meId) x.mine = true; agg.set(e, x); }
      return agg.size ? `<div class="ch-reacts">${[...agg.values()].map((x) => `<button type="button" class="ch-react${x.mine ? ' mine' : ''}" data-react="${h(x.e)}" aria-label="${h(x.e)} ${h(digits(x.n))}">${h(x.e)}${x.n > 1 ? `<small>${h(digits(x.n))}</small>` : ''}</button>`).join('')}</div>` : '';
    };
    const bubble = (m, first, last) => {
      const c = C(m);
      let body;
      if (c.deleted) body = `<p class="ch-del">🚫 ${h(m.mine ? t('you_deleted') : t('msg_deleted'))}</p>`;
      else if (c.locked) body = `<p class="ch-del">${ICON.lock} ${h(t('e2ee_locked'))}</p>`;
      else if (c.broken) body = `<p class="ch-del">⚠️ ${h(t('e2ee_broken'))}</p>`;
      else if (c.pending) body = `<p class="ch-del">${ICON.lock} …</p>`;
      else body = `${c.img ? `<button type="button" class="ch-pic" data-pic="${h(c.img.id)}" style="aspect-ratio:${c.img.w || 4}/${c.img.h || 3}" aria-label="${h(t('photo'))}"><img alt="" data-blob="${h(c.img.id)}"></button>` : ''}${c.loc ? `<a class="ch-loc" href="${h(c.loc.url)}" target="_blank" rel="noopener">${ICON.pin}<span><b>${h(c.loc.name)}</b><small>${h(t('open_map'))}</small></span></a>` : ''}${c.t ? `<p class="${onlyEmoji(c.t) ? 'ch-big' : ''}">${hl(linkify(c.t))}</p>` : ''}${c.legacy ? `<small class="ch-legacy">${h(t('e2ee_legacy'))}</small>` : ''}`;
      const timer = m.expires_at ? ` <span title="${h(t('disappearing'))}">⏱</span>` : '';
      return `<div class="ch-msg${m.mine ? ' mine' : ''}${m.deleted ? ' deleted' : ''}${first ? ' g-first' : ''}${last ? ' g-last' : ''}" data-id="${m.id}">${!m.mine ? `<span class="ch-mav">${last ? avatar(friend, 'sm') : ''}</span>` : ''}
        <div class="ch-col">${m.reply_to ? quoteOf(m.reply_to) : ''}<div class="ch-bub">${body}<span class="ch-meta"><time>${h(NX7.fmtTime(m.at))}</time>${timer}${tickOf(m)}</span>
        ${m.deleted || c.locked ? '' : `<button type="button" class="ch-more" data-act="${m.id}" aria-label="${h(t('msg_options'))}">${ICON.down}</button>`}</div>${reactsOf(m)}</div></div>`;
    };
    const atBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    const seenIds = new Set(); // messages already on screen (new ones get .ch-new)
    const paint = (stick = true) => {
      let html = `<p class="ch-e2ee">${ICON.lock} ${h(t('e2ee_banner'))}</p>` + (more ? `<button type="button" class="linkbtn small ch-older">${h(t('older_messages'))}</button>` : '');
      if (disappear) html += `<p class="ch-day"><span>⏱ ${h(t('disappear_on', { d: t('dis_' + disappear) }))}</span></p>`;
      msgs.forEach((m, i) => {
        const prev = msgs[i - 1], next = msgs[i + 1];
        const gap = !prev || m.at - prev.at > 3600;
        if (gap) html += `<p class="ch-break">${h(breakLabel(m.at))}</p>`;
        const first = gap || !prev || prev.mine !== m.mine;
        const last = !next || next.mine !== m.mine || next.at - m.at > 3600;
        html += bubble(m, first, last);
      });
      const lastMine = [...msgs].reverse().find((m) => m.mine && !m.deleted);
      if (lastMine && lastMine === msgs[msgs.length - 1] && lastMine.read_at) html += `<p class="ch-seen">${h(t('seen'))}</p>`;
      if (!msgs.length) html += `<div class="ch-hello">${friend ? avatar(friend, 'xl') : ''}<b>${h(friend ? nick(friend) : '')}</b><small>${h(t('say_hi'))} 👋</small></div>`;
      box.innerHTML = html;
      if (seenIds.size) $$('.ch-msg[data-id]', box).forEach((el) => { if (!seenIds.has(el.dataset.id)) el.classList.add('ch-new'); });
      msgs.forEach((m) => seenIds.add(String(m.id)));
      $$('img[data-blob]', box).forEach((img) => { const m = msgs.find((x) => C(x).img && C(x).img.id === img.dataset.blob); if (m) blobUrl(C(m).img).then((u) => { img.src = u; }).catch(() => { img.closest('.ch-pic').classList.add('err'); }); });
      if (stick) { box.scrollTop = box.scrollHeight; newBelow = 0; syncDown(); }
    };
    const syncDown = () => { const show = !atBottom(); downBtn.hidden = !show; const n = $('.ch-down-n', downBtn); n.hidden = !newBelow; n.textContent = digits(newBelow); if (!show) newBelow = 0; };
    box.addEventListener('scroll', () => { if (atBottom()) newBelow = 0; syncDown(); }, { passive: true });
    downBtn.addEventListener('click', () => { box.scrollTo({ top: box.scrollHeight, behavior: NX7.reducedMotion() ? 'auto' : 'smooth' }); newBelow = 0; syncDown(); });
    const decryptAll = async (list) => { for (const m of list) { await content(fid, m); for (const r of m.reactions || []) if (r.enc && !r._plain) { try { r._plain = await open(fid, r.enc); } catch { r._plain = null; } } } };
    const markRead = () => { if (document.visibilityState === 'visible' && view === 'chat' && msgs.some((m) => !m.mine && !m.read_at)) { msgs.forEach((m) => { if (!m.mine) m.read_at = m.read_at || 1; }); api.post(`/api/me/chat/${fid}/read`).then(() => NX7.bus.emit('chat:readlocal', fid)).catch(() => {}); } };
    const load = async () => {
      try {
        await session();
        const d = await api.get(`/api/me/chat/${fid}`);
        if (!alive) return;
        friend = d.friend; more = d.more; disappear = d.disappear_seconds || 0; muted = d.muted; if (d.prefs) { prefs = d.prefs; applyLook(root); }
        await decryptAll(d.messages); msgs = d.messages;
        head(); paint();
        input.disabled = false; if (!compact || matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
        markRead();
      } catch (e) { if (!alive) return; if (e.code === 'insecure') insecureBox(box); else NX7.errorState(box, e, load); }
    };
    const fetchNew = async () => {
      if (!alive || !friend) return;
      try {
        const d = await api.get(`/api/me/chat/${fid}`);
        const known = new Set(msgs.map((m) => m.id)); const fresh = d.messages.filter((m) => !known.has(m.id)).length;
        await decryptAll(d.messages);
        const stick = atBottom();
        msgs = msgs.filter((m) => m.id < (d.messages[0] ? d.messages[0].id : Infinity)).concat(d.messages);
        paint(stick); if (fresh && !stick) { newBelow += fresh; syncDown(); }
        markRead();
      } catch { /* offline: next round */ }
    };
    const find = (id) => msgs.find((m) => m.id === Number(id));

    // ---- composer: text shows "Send"; empty shows camera / photo / emoji / +
    const syncTools = () => { const has = !!input.value.trim(); sendBtn.hidden = !has; sendBtn.disabled = !has || sending; $('.ch-tools', el).hidden = has; };
    const autoSize = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('field-sizing', 'content');
    const grow = () => { if (autoSize) return; input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 132) + 'px'; };
    input.addEventListener('input', () => { grow(); syncTools(); const now = Date.now(); if (now - lastTyping > 2500) { lastTyping = now; rt.send('chat:typing', { to: fid }); } });
    input.addEventListener('keydown', (e) => {
      const enterSends = !prefs || prefs.enter_send !== false;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && enterSends && matchMedia('(pointer: fine)').matches) { e.preventDefault(); $('.ch-form', el).requestSubmit(); }
      if (e.key === 'Escape' && replyTo) { e.stopPropagation(); setReply(null); }
    });
    const setReply = (m) => {
      replyTo = m; replyBar.hidden = !m;
      if (m) { const c = C(m); replyBar.innerHTML = `<div class="ch-quote${m.mine ? ' mine' : ''}"><b>${h(t('replying_to', { n: m.mine ? t('yourself') : nick(friend) }))}</b><span>${c.t ? h(c.t.slice(0, 120)) : c.img ? '📷 ' + h(t('photo')) : ''}</span></div><button class="icon-btn" type="button" data-noreply aria-label="${h(t('cancel_reply'))}">${svg('x')}</button>`; input.focus(); }
      else replyBar.innerHTML = '';
    };
    replyBar.addEventListener('click', (e) => { if (e.target.closest('[data-noreply]')) setReply(null); });
    const send = async (value) => {
      if (sending) return false; sending = true; syncTools();
      try {
        const enc = await seal(fid, value);
        const { message } = await api.post(`/api/me/chat/${fid}`, { enc, reply_to: replyTo ? replyTo.id : undefined });
        plain.set(message.id, value);
        if (!find(message.id)) { msgs.push(message); paint(); }
        setReply(null); return true;
      } catch (err) { toast(err.message, 'err'); return false; } finally { sending = false; syncTools(); }
    };
    $('.ch-form', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = input.value.trim(); if (!body) return;
      if (await send({ t: body })) { input.value = ''; grow(); syncTools(); closeEmoji(); }
      input.focus({ preventScroll: true });
    });
    const photoPicked = async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      if (f.size > 25 * 1024 * 1024) { toast(t('image_too_large'), 'err'); return; }
      toast(t('sending_photo'));
      try { await session(); const img = await sendPhoto(f); const caption = input.value.trim(); if (await send(caption ? { img, t: caption } : { img })) { input.value = ''; grow(); syncTools(); } } catch (err) { toast(err.message, 'err'); }
    };
    $$('input[type="file"]', el).forEach((x) => x.addEventListener('change', photoPicked));
    // Camera button = the camera (in-page, all devices). Only where a browser cannot open a camera at all, phones fall
    // back to their own camera app; the gallery button keeps choosing an existing photo.
    $('.ch-cam', el).addEventListener('click', async () => {
      const r = await NX7.cameraCapture({ facing: 'environment' });
      if (r && r.fallback) { if (matchMedia('(pointer: coarse)').matches) $('.ch-cam-native', el).click(); else toast(t('cam_unsupported'), 'err'); return; }
      if (r instanceof File) photoPicked({ target: { files: [r], value: '' } });
    });
    // emoji
    const paintEmoji = (cat) => {
      const list = cat === 'recent' ? recent() : EMOJI[cat].split(' ');
      $$('[data-ecat]', emojiBox).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ecat === cat)));
      $('.ch-egrid', emojiBox).innerHTML = list.length ? list.map((x) => `<button type="button" data-emoji="${h(x)}" aria-label="${h(x)}">${h(x)}</button>`).join('') : `<p class="small muted" style="grid-column:1/-1;padding:12px">${h(t('emoji_none_recent'))}</p>`;
    };
    const closeEmoji = () => { emojiBox.hidden = true; $('.ch-ebtn', el).setAttribute('aria-expanded', 'false'); };
    const closePlus = () => { plusBox.hidden = true; $('.ch-pbtn', el).setAttribute('aria-expanded', 'false'); };
    $('.ch-ebtn', el).addEventListener('click', () => { closePlus(); if (emojiBox.hidden) { emojiBox.hidden = false; $('.ch-ebtn', el).setAttribute('aria-expanded', 'true'); paintEmoji(recent().length ? 'recent' : 'smileys'); } else closeEmoji(); });
    emojiBox.addEventListener('click', (e) => {
      const c = e.target.closest('[data-ecat]'); if (c) return paintEmoji(c.dataset.ecat);
      const em = e.target.closest('[data-emoji]'); if (!em) return;
      const s = input.selectionStart ?? input.value.length, en = input.selectionEnd ?? input.value.length;
      input.value = input.value.slice(0, s) + em.dataset.emoji + input.value.slice(en); input.selectionStart = input.selectionEnd = s + em.dataset.emoji.length;
      remember(em.dataset.emoji); grow(); syncTools(); if (matchMedia('(pointer: fine)').matches) input.focus({ preventScroll: true });
    });
    // + menu: saved replies (kept on this device), share the venue location, photo
    $('.ch-pbtn', el).addEventListener('click', () => { closeEmoji(); plusBox.hidden = !plusBox.hidden; $('.ch-pbtn', el).setAttribute('aria-expanded', String(!plusBox.hidden)); });
    plusBox.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-plus]'); if (!b) return; closePlus();
      if (b.dataset.plus === 'photo') { $('.ch-tool input', el).click(); return; }
      if (b.dataset.plus === 'location') {
        const s = NX7.settingsNow(); const url = s.map_url || (s.venue_lat && s.venue_lng ? `https://www.google.com/maps?q=${s.venue_lat},${s.venue_lng}` : '');
        if (!url) { toast(t('location_not_set'), 'err'); return; }
        send({ loc: { name: s.business_name || 'Nexus7 Arena', url } }); return;
      }
      savedReplies((txt) => { input.value = txt; grow(); syncTools(); input.focus(); });
    });

    // ---- message menu: long-press / right-click / ⌄
    let sheet = null;
    const closeSheet = () => { if (sheet) { sheet.remove(); sheet = null; } };
    const openSheet = (id, anchor) => {
      const m = find(id); if (!m || m.deleted) return;
      const c = C(m); if (c.locked || c.broken || c.pending) return;
      closeSheet();
      sheet = document.createElement('div'); sheet.className = 'ch-sheet'; sheet.setAttribute('role', 'menu');
      sheet.innerHTML = `<div class="ch-quick">${QUICK.map((x) => `<button type="button" data-q="${x}" aria-label="${x}">${x}</button>`).join('')}<button type="button" data-q="+" aria-label="${h(t('emoji'))}">＋</button></div>
        <button type="button" role="menuitem" data-do="reply">${ICON.reply} ${h(t('reply'))}</button>${c.t ? `<button type="button" role="menuitem" data-do="copy">${svg('copy')} ${h(t('copy'))}</button>` : ''}
        ${m.can_delete ? `<button type="button" role="menuitem" data-do="delete" class="bad">${svg('trash')} ${h(t('delete_everyone'))}</button>` : ''}`;
      root.appendChild(sheet);
      const r = anchor.getBoundingClientRect(), rr = root.getBoundingClientRect();
      sheet.style.top = Math.min(Math.max(8, r.top - rr.top - 8), rr.height - sheet.offsetHeight - 8) + 'px';
      sheet.style[m.mine ? 'right' : 'left'] = '12px';
      requestAnimationFrame(() => sheet && sheet.classList.add('on'));
      $('button', sheet).focus({ preventScroll: true });
      sheet.addEventListener('click', async (e) => {
        const q = e.target.closest('[data-q]'), a = e.target.closest('[data-do]');
        if (q) { closeSheet(); if (q.dataset.q === '+') return pickEmoji((x) => react(m, x)); return react(m, q.dataset.q); }
        if (!a) return;
        closeSheet();
        if (a.dataset.do === 'reply') setReply(m);
        else if (a.dataset.do === 'copy') { try { await navigator.clipboard.writeText(c.t); toast(t('copied')); } catch { toast(c.t); } }
        else if (a.dataset.do === 'delete') {
          if (!(await NX7.confirmBox(t('delete_everyone'), t('delete_everyone_q'), t('delete_everyone'), 'btn-danger'))) return;
          try { await api.del(`/api/me/chat/messages/${m.id}`); Object.assign(m, { deleted: true, enc: null, reactions: [], can_delete: false }); plain.set(m.id, { deleted: true }); paint(false); } catch (err) { toast(err.message, 'err'); }
        }
      });
    };
    const pickEmoji = (cb) => NX7.modal({ title: t('emoji'), body: `<div class="ch-egrid ch-egrid-lg">${Object.values(EMOJI).join(' ').split(' ').map((x) => `<button type="button" data-e="${h(x)}" aria-label="${h(x)}">${h(x)}</button>`).join('')}</div>`,
      onOpen: (mm, done) => mm.addEventListener('click', (e) => { const b = e.target.closest('[data-e]'); if (b) { remember(b.dataset.e); cb(b.dataset.e); done(null); } }) });
    const react = async (m, emoji) => {
      try {
        const mineR = (m.reactions || []).find((r) => r.by === meId);
        const same = mineR && ((mineR._plain && mineR._plain.r) || mineR.emoji) === emoji;
        const d = await api.post(`/api/me/chat/messages/${m.id}/react`, { enc: same ? null : await seal(fid, { r: emoji, m: m.id }) });
        for (const r of d.reactions) if (r.enc) { try { r._plain = await open(fid, r.enc); } catch { r._plain = null; } }
        m.reactions = d.reactions; paint(false);
      } catch (err) { toast(err.message, 'err'); }
    };
    box.addEventListener('click', async (e) => {
      if (e.target.closest('.ch-older') && msgs.length) {
        const d = await api.get(`/api/me/chat/${fid}?before=${msgs[0].id}`).catch(() => null); if (!d || !alive) return;
        await decryptAll(d.messages); const h0 = box.scrollHeight; msgs = d.messages.concat(msgs); more = d.more; paint(false); box.scrollTop = box.scrollHeight - h0; return;
      }
      const mo = e.target.closest('[data-act]'); if (mo) { e.stopPropagation(); return openSheet(mo.dataset.act, mo.closest('.ch-bub')); }
      const rc = e.target.closest('[data-react]'); if (rc) { const m = find(rc.closest('[data-id]').dataset.id); if (m) react(m, rc.dataset.react); return; }
      const j = e.target.closest('[data-jump]'); if (j) { const tg = $(`[data-id="${j.dataset.jump}"]`, box); if (tg) { tg.scrollIntoView({ block: 'center', behavior: NX7.reducedMotion() ? 'auto' : 'smooth' }); tg.classList.add('flash'); setTimeout(() => tg.classList.remove('flash'), 1200); } return; }
      const pic = e.target.closest('[data-pic]'); if (pic) { const img = $('img', pic); if (img && img.src) NX7.modal({ title: t('photo'), wide: true, body: `<img src="${img.src}" alt="" style="width:100%;border-radius:14px">` }); }
    });
    box.addEventListener('contextmenu', (e) => { const b = e.target.closest('.ch-msg:not(.deleted) .ch-bub'); if (!b || e.target.closest('a')) return; e.preventDefault(); openSheet(b.closest('[data-id]').dataset.id, b); });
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
      b.style.transition = 'transform .18s var(--ease-out)'; b.style.transform = ''; setTimeout(() => { b.style.transition = ''; }, 200);
      if (dx > 60) { const m = find(b.closest('[data-id]').dataset.id); if (m) setReply(m); }
    }, { passive: true });
    const onDocClick = (e) => {
      if (sheet && !sheet.contains(e.target)) closeSheet();
      if (!plusBox.hidden && !plusBox.contains(e.target) && !e.target.closest('.ch-pbtn')) closePlus();
    };
    document.addEventListener('click', onDocClick);
    const onKey = (e) => { if (e.key === 'Escape') { if (sheet) closeSheet(); else if (!emojiBox.hidden) closeEmoji(); else if (!plusBox.hidden) closePlus(); else if (view === 'info') showChat(); } };
    document.addEventListener('keydown', onKey);

    // ---- search in chat (over the decrypted messages in memory)
    const runSearch = (dir = 0) => {
      const hits = searchQ ? msgs.filter((m) => { const c = C(m); return c.t && c.t.toLowerCase().includes(searchQ.toLowerCase()); }) : [];
      if (!hits.length) { $('.ch-scount', searchBar).textContent = searchQ ? '0/0' : ''; paint(false); return; }
      searchIdx = dir === 0 ? hits.length - 1 : (searchIdx + dir + hits.length) % hits.length;
      paint(false); $('.ch-scount', searchBar).textContent = `${digits(searchIdx + 1)}/${digits(hits.length)}`;
      $(`[data-id="${hits[searchIdx].id}"]`, box)?.scrollIntoView({ block: 'center' });
    };
    $('input', searchBar).addEventListener('input', (e) => { searchQ = e.target.value.trim(); searchIdx = -1; runSearch(0); });
    searchBar.addEventListener('click', (e) => {
      if (e.target.closest('[data-sprev]')) runSearch(-1); else if (e.target.closest('[data-snext]')) runSearch(1);
      else if (e.target.closest('[data-sclose]')) { searchBar.hidden = true; searchQ = ''; $('input', searchBar).value = ''; paint(false); }
    });

    // ---- info screen (Profile / Search / Mute / Options + Customize, Disappearing, Privacy & safety, Nicknames, Shared photos)
    const showChat = () => { view = 'chat'; details.hidden = true; root.classList.remove('info'); markRead(); };
    const showInfo = () => {
      if (!friend) return;
      view = 'info'; root.classList.add('info'); details.hidden = false; closeEmoji(); closePlus();
      const photos = msgs.filter((m) => C(m).img);
      details.innerHTML = `<div class="cd-hero">${avatar(friend, 'xl')}<b>${h(nick(friend))}</b>${nick(friend) !== friend.name ? `<small class="muted">${h(friend.name)}</small>` : ''}<small class="muted">${h(activeText(friend))}</small></div>
        <div class="cd-actions"><button type="button" data-d="profile">${ICON.user}<span>${h(t('profile'))}</span></button><button type="button" data-d="search">${ICON.search}<span>${h(t('search'))}</span></button><button type="button" data-d="mute">${ICON.bell}<span>${h(muted ? t('unmute') : t('mute'))}</span></button><button type="button" data-d="options">${ICON.dots}<span>${h(t('options'))}</span></button></div>
        <div class="cd-list">
          <button type="button" data-d="look"><span class="cd-ic cd-grad"></span><span><b>${h(t('customize'))}</b><small>${h(t('theme_font'))}</small></span></button>
          <button type="button" data-d="disappear">${ICON.timer}<span><b>${h(t('disappearing'))}</b><small>${h(disappear ? t('dis_' + disappear) : t('off_cap'))}</small></span></button>
          <button type="button" data-d="privacy">${ICON.shield}<span><b>${h(t('privacy_safety'))}</b><small>${h(t('e2ee_short'))}</small></span></button>
          <button type="button" data-d="nick">${ICON.tag}<span><b>${h(t('nicknames'))}</b><small>${h(t('nick_hint'))}</small></span></button></div>
        <h3 class="cd-h">${h(t('shared_photos'))}</h3>${photos.length ? `<div class="cd-grid">${photos.map((m) => `<button type="button" class="ch-pic" data-pic="${h(C(m).img.id)}"><img alt="" data-blob="${h(C(m).img.id)}"></button>`).join('')}</div>` : `<p class="muted small" style="padding:0 16px 16px">${h(t('no_shared_photos'))}</p>`}`;
      $$('img[data-blob]', details).forEach((img) => { const m = photos.find((x) => C(x).img.id === img.dataset.blob); blobUrl(C(m).img).then((u) => { img.src = u; }).catch(() => {}); });
      details.scrollTop = 0;
    };
    details.addEventListener('click', async (e) => {
      const pic = e.target.closest('[data-pic]'); if (pic) { const img = $('img', pic); if (img && img.src) NX7.modal({ title: t('photo'), wide: true, body: `<img src="${img.src}" alt="" style="width:100%;border-radius:14px">` }); return; }
      const b = e.target.closest('[data-d]'); if (!b) return;
      const k = b.dataset.d;
      if (k === 'search') { showChat(); searchBar.hidden = false; $('input', searchBar).focus(); }
      else if (k === 'profile') NX7.modal({ title: nick(friend), body: `<div class="cd-hero">${avatar(friend, 'xl')}<b>${h(friend.name)}</b>${friend.sport ? `<span class="chip">${NX7.actIcon(friend.sport)} ${h(friend.sport)}</span>` : ''}${friend.level ? `<span class="chip">${h(t('lvl_' + friend.level))}</span>` : ''}${friend.position ? `<span class="chip">${h(friend.position)}</span>` : ''}</div>` });
      else if (k === 'mute') {
        const choice = await choose(muted ? t('unmute') : t('mute'), muted ? [['0', t('unmute')]] : [['1', t('mute_1h')], ['8', t('mute_8h')], ['24', t('mute_1d')], ['168', t('mute_1w')], ['always', t('mute_always')]]);
        if (choice == null) return;
        try { const d = await api.put(`/api/me/chat/${fid}/mute`, { hours: choice === 'always' ? 'always' : Number(choice) }); muted = d.muted; showInfo(); toast(muted ? t('muted_ok') : t('unmuted_ok')); } catch (err) { toast(err.message, 'err'); }
      } else if (k === 'options') {
        const choice = await choose(t('options'), [['remove', t('remove_friend')]]);
        if (choice === 'remove' && await NX7.confirmBox(t('remove_friend'), t('remove_friend_q', { n: nick(friend) }), t('remove_friend'), 'btn-danger')) { await api.del(`/api/me/friends/${fid}`).catch(() => {}); location.hash = '#/messages'; }
      } else if (k === 'look') customize(root);
      else if (k === 'disappear') {
        const choice = await choose(t('disappearing'), [['0', t('off_cap')], ['86400', t('dis_86400')], ['604800', t('dis_604800')], ['7776000', t('dis_7776000')]], String(disappear), t('disappear_help'));
        if (choice == null) return;
        try { const d = await api.put(`/api/me/chat/${fid}/disappearing`, { seconds: Number(choice) }); disappear = d.disappear_seconds; showInfo(); } catch (err) { toast(err.message, 'err'); }
      } else if (k === 'privacy') privacy(fid, friend);
      else if (k === 'nick') {
        const v = await NX7.modal({ title: t('nicknames'), body: `<p class="small muted">${h(t('nick_hint'))}</p><div class="field"><label for="nk">${h(friend.name)}</label><input id="nk" class="input" maxlength="40" value="${h(LS.get('nx7_nick_' + fid) || '')}"></div>`,
          actions: [{ label: t('cancel'), value: null }, { label: t('save'), cls: 'btn-primary', handler: (m) => $('#nk', m).value.trim() }] });
        if (v == null) return;
        LS.set('nx7_nick_' + fid, v); if (!v) { try { localStorage.removeItem('nx7_nick_' + fid); } catch { /* storage off */ } } head(); showInfo();
      }
    });
    $$('[data-info]', el).forEach((b) => b.addEventListener('click', () => (view === 'info' ? showChat() : showInfo())));

    // ---- live events
    const onMsg = async (m) => {
      if (!alive || !(m.from === fid || m.to === fid) || find(m.id)) return;
      await content(fid, m);
      const stick = m.mine || atBottom(); msgs.push(m); paint(stick);
      if (!m.mine) { if (!stick) { newBelow++; syncDown(); } markRead(); typing = false; head(); }
    };
    const onTyping = (d) => { if (!alive || d.from !== fid) return; typing = true; head(); clearTimeout(typingTimer); typingTimer = setTimeout(() => { typing = false; head(); }, 3500); };
    const onRead = (d) => { if (alive && d.by === fid) { msgs.forEach((m) => { if (m.mine) { m.read_at = m.read_at || d.at; m.delivered_at = m.delivered_at || d.at; } }); paint(atBottom()); } };
    const onDelivered = (d) => { if (alive && d.by === fid) { msgs.forEach((m) => { if (m.mine) m.delivered_at = m.delivered_at || d.at; }); paint(atBottom()); } };
    const onReaction = async (d) => { const m = alive && find(d.id); if (!m) return; for (const r of d.reactions) if (r.enc) { try { r._plain = await open(fid, r.enc); } catch { r._plain = null; } } m.reactions = d.reactions; paint(atBottom()); };
    const onDeleted = (d) => { const m = alive && find(d.id); if (m) { Object.assign(m, { deleted: true, enc: null, reactions: [], can_delete: false }); plain.set(m.id, { deleted: true }); paint(atBottom()); } };
    const onSettings = (d) => { if (alive && (d.with === fid || d.by === fid)) { disappear = d.disappear_seconds; paint(atBottom()); if (view === 'info') showInfo(); } };
    const onPres = (p) => { if (alive && p.id === fid) { if (!p.online && friend) friend.last_seen = nowS(); head(); } };
    const onVis = () => markRead();
    const EV = [['chat:message', onMsg], ['chat:typing', onTyping], ['chat:read', onRead], ['chat:delivered', onDelivered], ['chat:reaction', onReaction], ['chat:deleted', onDeleted], ['chat:settings', onSettings], ['presence:update', onPres], ['presence:list', head]];
    EV.forEach(([k, f]) => rt.on(k, f));
    document.addEventListener('visibilitychange', onVis);
    poll = setInterval(() => { if (!rt.connected() && document.visibilityState === 'visible') fetchNew(); }, 6000);
    syncTools();
    load();
    return { destroy() {
      alive = false; clearInterval(poll); clearTimeout(typingTimer); closeSheet(); if (window.__nx7ChatWith === fid) window.__nx7ChatWith = null;
      EV.forEach(([k, f]) => rt.off(k, f)); document.removeEventListener('visibilitychange', onVis); document.removeEventListener('keydown', onKey); document.removeEventListener('click', onDocClick);
    } };
  }

  /** A small list chooser (radio list in a pop-up). Resolves the chosen value or null. */
  function choose(title, options, current = null, help = '') {
    return NX7.modal({ title, body: `${help ? `<p class="small muted">${h(help)}</p>` : ''}<div class="cd-choose" role="radiogroup">${options.map(([v, l]) => `<button type="button" role="radio" data-v="${h(v)}" aria-checked="${v === current}">${h(l)}</button>`).join('')}</div>`,
      onOpen: (m, done) => m.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) done(b.dataset.v); }) });
  }
  /** Saved replies: quick texts kept on this device only. */
  async function savedReplies(use) {
    const list = () => { try { return JSON.parse(LS.get('nx7_saved_replies') || '[]'); } catch { return []; } };
    const save = (l) => LS.set('nx7_saved_replies', JSON.stringify(l.slice(0, 20)));
    await NX7.modal({ title: t('saved_replies'), body: `<div id="srL" class="cd-choose"></div><div class="row" style="margin-top:10px"><input id="srN" class="input" maxlength="300" placeholder="${h(t('saved_reply_new'))}" style="flex:1"><button class="btn btn-primary" type="button" id="srA">${h(t('add'))}</button></div>`,
      onOpen: (m, done) => {
        const paint = () => { const l = list(); $('#srL', m).innerHTML = l.length ? l.map((x, i) => `<div class="sr-row"><button type="button" data-use="${i}">${h(x)}</button><button type="button" class="icon-btn" data-rm="${i}" aria-label="${h(t('delete'))}">${svg('x')}</button></div>`).join('') : `<p class="small muted">${h(t('saved_replies_none'))}</p>`; };
        paint();
        $('#srA', m).addEventListener('click', () => { const v = $('#srN', m).value.trim(); if (!v) return; save([v, ...list()]); $('#srN', m).value = ''; paint(); });
        m.addEventListener('click', (e) => { const u = e.target.closest('[data-use]'), r = e.target.closest('[data-rm]'); if (u) { use(list()[+u.dataset.use]); done(null); } if (r) { const l = list(); l.splice(+r.dataset.rm, 1); save(l); paint(); } });
      } });
  }
  /** Privacy & safety: security code, this device and my other devices, receipts / last seen. */
  async function privacy(fid, friend) {
    let code = '—', devs = [];
    try { await session(); const k = await keys(fid, true); code = await E.securityCode(k.mine.map((d) => d.sign_pub), k.friend.map((d) => d.sign_pub)); devs = (await api.get('/api/me/e2ee/devices')).devices; } catch { /* shown as — */ }
    await NX7.modal({ title: t('privacy_safety'), body: `<div class="stack">
        <p class="note">${ICON.lock} ${h(t('e2ee_explain'))}</p>
        <div><p class="label">${h(t('security_code'))}</p><p class="cd-code num">${h(code)}</p><p class="small muted">${h(t('security_code_help', { n: nick(friend) }))}</p></div>
        <div><p class="label">${h(t('my_devices'))}</p>${devs.filter((d) => !d.revoked).map((d) => `<div class="sr-row"><span>${h(d.label || t('device'))}${me && d.device_id === me.device_id ? ` <span class="chip accent">${h(t('this_device'))}</span>` : ''}</span>${me && d.device_id !== me.device_id ? `<button type="button" class="btn btn-sm btn-glass" data-rmdev="${h(d.device_id)}">${h(t('remove'))}</button>` : ''}</div>`).join('')}</div>
        <p class="small muted">${h(t('devices_help'))}</p></div>`,
      onOpen: (m) => m.addEventListener('click', async (e) => { const b = e.target.closest('[data-rmdev]'); if (!b) return; if (!(await NX7.confirmBox(t('remove'), t('remove_device_q'), t('remove'), 'btn-danger'))) return; await api.del(`/api/me/e2ee/devices/${b.dataset.rmdev}`).catch((err) => toast(err.message, 'err')); b.closest('.sr-row').remove(); }) });
  }

  /** Chat look & privacy switches (saved on the server, follows the player to every device). */
  async function customize(applyTo) {
    await loadPrefs();
    const p = { ...prefs };
    const WP = ['plain', 'arena', 'pitch', 'night', 'sunset', 'paper'], BB = ['insta', 'glass', 'brand', 'green', 'blue', 'purple', 'rose', 'slate'];
    const sw = (name, list, cur, cls) => `<div class="ch-swatches" role="radiogroup" aria-label="${h(t(name))}">${list.map((k) => `<button type="button" role="radio" class="${cls}" data-${name}="${k}" data-k="${k}" aria-checked="${k === cur}" aria-label="${h(t(name + '_' + k))}"><span></span></button>`).join('')}</div>`;
    await NX7.modal({ title: t('customize_chat'), body: `<div class="stack">
        <div class="ch-preview" data-wp="${h(p.wallpaper)}" data-bubble="${h(p.bubble)}" data-size="${h(p.text_size)}"><div class="ch-msg g-first g-last"><div class="ch-col"><div class="ch-bub"><p>${h(t('preview_them'))}</p></div></div></div><div class="ch-msg mine g-first g-last"><div class="ch-col"><div class="ch-bub"><p>${h(t('preview_me'))}</p><span class="ch-meta"><time>9:41 PM</time><span class="ch-tick read">${ICON.ticks}</span></span></div></div></div></div>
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
        const w = e.target.closest('[data-wallpaper]'), b = e.target.closest('.ch-swatches [data-bubble]'), s = e.target.closest('button[data-size]');
        if (w) { p.wallpaper = w.dataset.wallpaper; $$('[data-wallpaper]', m).forEach((x) => x.setAttribute('aria-checked', String(x === w))); pv.dataset.wp = p.wallpaper; }
        if (b) { p.bubble = b.dataset.bubble; $$('.ch-swatches [data-bubble]', m).forEach((x) => x.setAttribute('aria-checked', String(x === b))); pv.dataset.bubble = p.bubble; }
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
    panel.innerHTML = `<header class="cd-head"><b>${svg('chat')} ${h(t('nav_messages'))}</b><span class="row" style="gap:4px"><button class="icon-btn" type="button" data-look aria-label="${h(t('customize_chat'))}">${ICON.palette}</button><a class="icon-btn" href="#/messages" aria-label="${h(t('view_all'))}">${svg('grid')}</a><button class="icon-btn" type="button" data-close aria-label="${h(t('close_chat'))}">${svg('x')}</button></span></header><div class="cd-body"></div>`;
    document.body.append(fab, panel);
    const body = $('.cd-body', panel);
    let list = null, th = null;
    const showList = () => { th && th.destroy(); th = null; body.innerHTML = '<div class="cd-list2"></div>'; list = friends($('.cd-list2', body), { onPick: (f) => showThread(f.id) }); };
    const showThread = (id) => { list && list.destroy(); list = null; body.innerHTML = '<div class="cd-thread"></div>'; th = thread($('.cd-thread', body), id, { compact: true, onBack: showList }); };
    const open = () => { panel.hidden = false; fab.setAttribute('aria-expanded', 'true'); document.body.classList.add('chat-open'); requestAnimationFrame(() => panel.classList.add('on')); showList(); };
    const close = () => { panel.classList.remove('on'); fab.setAttribute('aria-expanded', 'false'); document.body.classList.remove('chat-open'); th && th.destroy(); list && list.destroy(); th = list = null; setTimeout(() => { if (!panel.classList.contains('on')) panel.hidden = true; }, 200); fab.focus({ preventScroll: true }); };
    fab.addEventListener('click', () => (panel.hidden ? open() : close()));
    $('[data-close]', panel).addEventListener('click', close);
    $('[data-look]', panel).addEventListener('click', () => customize());
    panel.addEventListener('click', (e) => { if (e.target.closest('a[href="#/messages"]')) close(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden && !document.querySelector('.modal-back, .ch-sheet, .ch-emoji:not([hidden]), .ch-plus:not([hidden]), .ch-thread.info')) close(); });
    const badgeN = $('.chat-fab-n', fab);
    const count = () => api.get('/api/me/friends').then((d) => { const n = d.friends.reduce((a, f) => a + f.unread, 0); badgeN.hidden = !n; badgeN.textContent = digits(n > 99 ? '99+' : n); fab.setAttribute('aria-label', n ? `${digits(n)} ${t('open_chat')}` : t('open_chat')); }).catch(() => {});
    rt.on('chat:message', count); NX7.bus.on('chat:readlocal', count);
    const sync = () => { const onMessages = /^#\/messages/.test(location.hash); fab.hidden = onMessages; if (onMessages && !panel.hidden) close(); };
    addEventListener('hashchange', sync); sync(); count();
  }

  window.NX7Chat = { friends, thread, dock, customize };
})();
