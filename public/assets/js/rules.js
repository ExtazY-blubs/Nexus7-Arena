/* Rules & Conditions page (v6.3): booking, advance per sport, cancellation, facility rules and conduct.
   Same content as the pop-up on the registration form (NX7.rulesHtml), always built from the venue's current settings. */
(async function () {
  'use strict';
  const { t, h, $ } = NX7;
  await NX7.info().catch(() => {});
  $('#main').innerHTML = `<section class="band tight"><div class="wrap mid"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('rules_title'))}</span></nav>
    <h1>${h(t('rules_title'))}</h1><div id="rulesBox" class="card">${NX7.skeleton(2)}</div></div></section>`;
  await NX7.shell({ active: '/rules.html' });
  try { $('#rulesBox').innerHTML = await NX7.rulesHtml(); } catch (e) { NX7.errorState($('#rulesBox'), e, () => location.reload()); }
})();
