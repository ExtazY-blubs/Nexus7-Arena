/* Admin boot: theme + motion before first paint. The admin is English-only. */
(function () {
  var r = document.documentElement, ls = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  r.setAttribute('data-theme', ls('nx7_theme') || 'dark');
  r.lang = 'en';
  if (ls('nx7_motion') === 'reduced') r.setAttribute('data-motion', 'reduced');
  if ((navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) || ls('nx7_lite') === '1') r.classList.add('lite');
})();
