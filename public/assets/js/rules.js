/* Rules & Conditions page (v6.3): booking, advance per sport, cancellation, facility rules and conduct.
   Same content as the pop-up on the registration form (NX7.rulesHtml), always built from the venue's current settings.
   v7.8: English + বাংলা (language switch) and a gentle auto-scroll with Pause / Play. It pauses on hover, touch, wheel,
   keyboard or manual scrolling and stays off by default with "Reduce animations" / prefers-reduced-motion. */
(async function () {
  'use strict';
  const { t, h, $, svg } = NX7;
  await NX7.info().catch(() => {});
  $('#main').innerHTML = `<section class="band tight"><div class="wrap mid"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('rules_title'))}</span></nav>
    <div class="row between rules-top"><h1>${h(t('rules_title'))}</h1><button type="button" class="btn btn-glass btn-sm" id="rulesPlay" aria-pressed="false" aria-controls="rulesBox"></button></div>
    <div id="rulesBox" class="card rules-scroll" tabindex="0" aria-label="${h(t('rules_title'))}">${NX7.skeleton(2)}</div></div></section>`;
  await NX7.shell({ active: '/rules.html' });
  try { $('#rulesBox').innerHTML = await NX7.rulesHtml(); } catch (e) { NX7.errorState($('#rulesBox'), e, () => location.reload()); return; }
  const box = $('#rulesBox'), btn = $('#rulesPlay');
  const reduced = () => NX7.reducedMotion();
  let on = !reduced(), hover = false, raf = 0, last = 0, acc = 0, ownScroll = false;
  const paint = () => { btn.innerHTML = `${svg(on ? 'pause' : 'play')} ${h(on ? t('pause') : t('play'))}`; btn.setAttribute('aria-pressed', String(on)); btn.setAttribute('aria-label', `${t('rules_autoscroll')}: ${on ? t('pause') : t('play')}`); };
  const step = (ts) => {
    raf = 0; if (!on) return;
    const dt = last ? Math.min(64, ts - last) : 16; last = ts;
    if (!hover) {
      acc += dt * 0.028; // ~28 px per second: slow enough to read
      if (acc >= 1) { const px = Math.floor(acc); acc -= px; ownScroll = true; box.scrollTop += px; }
      if (box.scrollTop + box.clientHeight >= box.scrollHeight - 1) { on = false; paint(); return; }
    }
    raf = requestAnimationFrame(step);
  };
  const start = () => { if (!raf) { last = 0; raf = requestAnimationFrame(step); } };
  const stop = () => { on = false; if (raf) cancelAnimationFrame(raf); raf = 0; paint(); };
  btn.addEventListener('click', () => { if (on) { stop(); return; } if (box.scrollTop + box.clientHeight >= box.scrollHeight - 1) box.scrollTop = 0; on = true; paint(); start(); });
  box.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hover = true; });
  box.addEventListener('pointerleave', () => { hover = false; });
  ['touchstart', 'wheel', 'keydown', 'pointerdown'].forEach((k) => box.addEventListener(k, () => { if (on) stop(); }, { passive: true }));
  box.addEventListener('scroll', () => { if (ownScroll) { ownScroll = false; return; } if (on && !hover) stop(); }, { passive: true });
  paint(); if (on) setTimeout(start, 1200); // a moment to read the top first
})();
