/* Admin boot: theme + motion before first paint. The admin is English-only.
   v8.23: the staff sign-in page (login.html) is part of the public site: boot.js runs first and sets the visitor's own
   theme (saved Light/Dark, or the system setting), and nothing here overrides it. The signed-in panel keeps its own
   theme choice (nx7_admin_theme, default light), now applied before first paint instead of after the scripts load. */
(function () {
  var r = document.documentElement, ls = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var signIn = /\/login\.html$/.test(location.pathname);
  if (!signIn) r.setAttribute('data-theme', ls('nx7_admin_theme') || 'light');
  r.lang = 'en';
  // v8.13: the panel lives at the secret address itself (e.g. /manage-xxxx/); there is no public /admin page.
  r.setAttribute('data-admin', '');
  window.NX7_ADMIN = location.pathname.replace(/[^/]*$/, '');
  if (ls('nx7_motion') === 'reduced') r.setAttribute('data-motion', 'reduced');
  if ((navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) || ls('nx7_lite') === '1') r.classList.add('lite');
  // v8.23: a cancelled page-change animation (e.g. sign-in -> panel) is harmless; catch its promises (boot.js does the same
  // on the sign-in page, so this only adds a listener on the panel).
  if (!signIn) window.addEventListener('pagereveal', function (e) {
    var vt = e.viewTransition; if (!vt) return; var q = function () {};
    if (vt.ready) vt.ready.catch(q); if (vt.finished) vt.finished.catch(q); if (vt.updateCallbackDone) vt.updateCallbackDone.catch(q);
  });
})();
