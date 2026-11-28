/* Offline page (served by the service worker when there is no connection). Does not call the API. */
(function () {
  'use strict';
  const { t, h, $, svg } = NX7;
  $('#main').innerHTML = `<section class="band"><div class="wrap narrow">${NX7.emptyState({ icon: 'warn', title: t('offline_title'), text: t('offline_text'), action: `<button class="btn btn-primary" type="button" id="retry">${svg('refresh')} ${h(t('retry'))}</button>` })}</div></section>`;
  $('#retry').addEventListener('click', () => location.reload());
  addEventListener('online', () => location.reload());
  NX7.paintLogos();
})();
