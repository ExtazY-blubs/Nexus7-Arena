/* Loaded synchronously in <head>: applies theme, language, motion and low-end mode before first paint (no flash). */
(function () {
  var r = document.documentElement, ls = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var th = ls('nx7_theme') || (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  r.setAttribute('data-theme', th);
  r.lang = ls('nx7_lang') === 'bn' ? 'bn' : 'en';
  if (ls('nx7_motion') === 'reduced') r.setAttribute('data-motion', 'reduced');
  var ck = ls('nx7_clock'); if (/^(green|red|blue|purple|white)$/.test(ck || '')) r.setAttribute('data-clock', ck); // clock colour (v8.24 Arena Chrono: default orange)
  // Installed app (home-screen icon): Android/desktop "standalone" display mode, or iOS navigator.standalone.
  var app = (window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches)) || window.navigator.standalone === true;
  if (app) r.classList.add('app-mode');
  // v7.4 Android app (Nexus7App user agent): same look, smoother feel — page-to-page transitions and touch feedback.
  // Only inside the app: the desktop and phone websites are unchanged.
  if (/Nexus7App\//.test(navigator.userAgent)) {
    r.classList.add('nx7-app', 'app-mode');
    var vt = document.createElement('style'); vt.textContent = '@view-transition { navigation: auto; }'; document.head.appendChild(vt);
  }
  // v7.7 welcome screen (installed app only): logo on the brand colour for about a second, once per launch.
  if (r.classList.contains('app-mode')) { try { if (!sessionStorage.getItem('nx7_splash')) { sessionStorage.setItem('nx7_splash', '1'); r.classList.add('nx7-splash'); setTimeout(function () { r.classList.remove('nx7-splash'); }, 1600); } } catch (e) { /* private mode: no welcome screen */ } }
  // Lite look (no blur, fewer effects) for older / weaker phones and Data Saver, so scrolling stays above 40 fps.
  var touch = window.matchMedia && matchMedia('(pointer: coarse)').matches, c = navigator.connection || {};
  if ((navigator.hardwareConcurrency && navigator.hardwareConcurrency <= (touch ? 4 : 2)) || (navigator.deviceMemory && navigator.deviceMemory <= 2) || c.saveData || ls('nx7_lite') === '1') r.classList.add('lite');
  try { localStorage.removeItem('nx7_auto_lite'); } catch (e) { /* v8.16 flag: no longer used */ }
  // v8.23: when Chrome cancels the incoming page-change animation (e.g. after the /staff-login redirect), its promises
  // reject; the page itself shows normally, so catch them instead of surfacing a console error.
  window.addEventListener('pagereveal', function (e) {
    var vt = e.viewTransition; if (!vt) return;
    var q = function () { /* animation skipped: nothing to do */ };
    if (vt.ready) vt.ready.catch(q); if (vt.finished) vt.finished.catch(q); if (vt.updateCallbackDone) vt.updateCallbackDone.catch(q);
  });
})();
