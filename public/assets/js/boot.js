/* Loaded synchronously in <head>: applies theme, language, motion and low-end mode before first paint (no flash). */
(function () {
  var r = document.documentElement, ls = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var th = ls('nx7_theme') || (window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  r.setAttribute('data-theme', th);
  r.lang = ls('nx7_lang') === 'bn' ? 'bn' : 'en';
  if (ls('nx7_motion') === 'reduced') r.setAttribute('data-motion', 'reduced');
  // Installed app (home-screen icon): Android/desktop "standalone" display mode, or iOS navigator.standalone.
  var app = (window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: minimal-ui)').matches)) || window.navigator.standalone === true;
  if (app) r.classList.add('app-mode');
  if ((navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) || (navigator.deviceMemory && navigator.deviceMemory <= 1) || ls('nx7_lite') === '1') r.classList.add('lite');
})();
