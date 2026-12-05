/* /staff-login decoy (v8.12): nobody signs in here. Staff and the Super Admin use their own private addresses. */
(async function () {
  'use strict';
  const { $, svg, h, t } = NX7;
  $('#main').innerHTML = `<section class="band"><div class="wrap narrow lost">
    <div class="lost-emoji" aria-hidden="true">😒</div>
    <h1 class="lost-title">Are you lost, baby girl?</h1>
    <p class="lost-text muted">There is nothing to log in to here. 💅</p>
    <div class="row" style="justify-content:center"><a class="btn btn-primary" href="/">${svg('home')} ${h(t('nav_home'))}</a><a class="btn btn-glass" href="/book.html">${h(t('book_now'))}</a></div>
  </div></section>`;
  await NX7.shell({ active: '' });
})();
