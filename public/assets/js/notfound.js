/* 404 page. */
(async function () {
  'use strict';
  const { t, h, $, svg } = NX7;
  $('#main').innerHTML = `<section class="band"><div class="wrap narrow">${NX7.emptyState({ icon: 'whistle', level: 1, title: t('nf_title'), text: t('nf_text'), action: `<div class="row" style="justify-content:center"><a class="btn btn-primary" href="/">${svg('home')} ${h(t('nav_home'))}</a><a class="btn btn-glass" href="/book.html">${h(t('book_now'))}</a></div>` })}</div></section>`;
  await NX7.shell({ active: '' });
})();
