/* v7.7 Messages — its own page, outside the account (owner: "Messaging isn't inside the account, it's out and it's
   different"). A light sky-glass look of its own (messages.css). The inbox + conversation engine is the v7.5 chat shell
   (chat.js); this page only gives it a home: #/ = inbox, #/<friendId> = that conversation. Signed-in players only. */
(async function () {
  'use strict';
  const { t, h, $, svg } = NX7;
  const main = $('#main');
  const r = await NX7.shell({ active: '/messages.html' });
  const me = r.me.customer;
  if (!me) { location.replace('/login.html?next=' + encodeURIComponent('/messages.html' + location.hash)); return; }
  const first = me.full_name.split(' ')[0];
  const idOf = () => Number(location.hash.replace(/^#\/?(messages\/?)?/, '')) || null;
  main.innerHTML = `<div class="wrap msg-wrap">
    <section class="msg-hero">
      <div class="msg-me"><span class="avatar">${me.photo ? `<img src="${h(me.photo)}" alt="">` : h(me.full_name[0])}</span><div><small>${h(t('msg_welcome'))}</small><b>${h(first)}</b></div>
        <a class="msg-circle" href="/account/" aria-label="${h(t('back_to_account'))}">${svg('user')}</a></div>
      <h1 class="msg-h1">${h(t('msg_hi'))} <span>${h(t('msg_hi2'))}</span></h1>
      <div class="msg-cards">
        <a class="msg-card big" href="/community.html#find"><span class="msg-ic">${svg('userplus')}</span><b>${h(t('find_players'))}</b><small>${h(t('msg_card_find_d'))}</small><span class="msg-go">${h(t('tab_find'))} ${svg('arrow')}</span></a>
        <a class="msg-card" href="/community.html#friends"><span class="msg-ic">${svg('users')}</span><b>${h(t('msg_card_req'))}</b>${svg('arrow')}</a>
        <a class="msg-card" href="/community.html#requests"><span class="msg-ic">${svg('bolt')}</span><b>${h(t('msg_card_team'))}</b>${svg('arrow')}</a>
      </div>
      <p class="msg-lock">${svg('lock')} ${h(t('msg_private'))}</p>
    </section>
    <div id="chShell" class="msg-shell"></div></div>`;
  const sh = NX7Chat.shell($('#chShell'), { fid: idOf(), base: '#', home: '/account/' });
  addEventListener('hashchange', () => sh.go(idOf()));
  // phones: the greeting + cards scroll with the inbox (inside the full-screen shell); laptops: a glass column beside it
  const hero = $('.msg-hero'), mq = matchMedia('(max-width: 899px)');
  const place = () => { if (mq.matches) $('.cs-head', main).after(hero); else $('.msg-wrap').prepend(hero); };
  place(); mq.addEventListener('change', place);
})();
