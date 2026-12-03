/* v7.7 Messages — its own page, outside the account (owner: "Messaging isn't inside the account, it's out and it's
   different"). A light sky-glass look of its own (messages.css). The inbox + conversation engine is the v7.5 chat shell
   (chat.js); this page only gives it a home: #/ = inbox, #/<friendId> = that conversation. Signed-in players only. */
(async function () {
  'use strict';
  const { t, h, $ } = NX7;
  const main = $('#main');
  const r = await NX7.shell({ active: '/messages.html' });
  const me = r.me.customer;
  if (!me) { location.replace('/login.html?next=' + encodeURIComponent('/messages.html' + location.hash)); return; }
  const idOf = () => Number(location.hash.replace(/^#\/?(messages\/?)?/, '')) || null;
  // v7.8: no greeting or shortcut cards — search, filters and chats sit at the top. One add-friend action (top right).
  main.innerHTML = `<div class="wrap msg-wrap"><h1 class="sr-only">${h(t('nav_messages'))}</h1><div id="chShell" class="msg-shell"></div></div>`;
  // Back (←) returns to the page Messages was opened from (same site only); else the account dashboard.
  let back = '/account/';
  try { const r0 = sessionStorage.getItem('nx7_msg_from'); sessionStorage.removeItem('nx7_msg_from'); if (r0 && r0.startsWith('/') && !r0.startsWith('//') && !/^\/messages/.test(r0)) back = r0; } catch { /* storage off */ }
  if (back === '/account/') { try { const ref = document.referrer && new URL(document.referrer); if (ref && ref.origin === location.origin && !/^\/(messages|login)/.test(ref.pathname)) back = ref.pathname + ref.search + ref.hash; } catch { /* no referrer */ } }
  const sh = NX7Chat.shell($('#chShell'), { fid: idOf(), base: '#', home: back });
  addEventListener('hashchange', () => sh.go(idOf()));
})();
