/* Rules & Conditions page (v6.3): booking, advance per sport, cancellation, facility rules and conduct.
   Same content as the pop-up on the registration form (NX7.rulesHtml), always built from the venue's current settings.
   v7.8: English + বাংলা (language switch) and a gentle auto-scroll with Pause / Play; off by default with "Reduce
   animations" / prefers-reduced-motion. v8.2: smooth on laptops (float position) and manual scrolling only holds it. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, svg } = NX7;
  await NX7.info().catch(() => {});
  $('#main').innerHTML = `<section class="band tight"><div class="wrap mid"><nav class="crumbs"><a href="/">${h(t('nav_home'))}</a> / <span>${h(t('rules_title'))}</span></nav>
    <div class="row between rules-top"><h1>${h(t('rules_title'))}</h1><button type="button" class="btn btn-glass btn-sm" id="rulesPlay" aria-pressed="false" aria-controls="rulesBox"></button></div>
    <div id="rulesBox" class="card rules-scroll" tabindex="0" aria-label="${h(t('rules_title'))}">${NX7.skeleton(2)}</div></div></section>`;
  await NX7.shell({ active: '/rules.html' });
  try { $('#rulesBox').innerHTML = await NX7.rulesHtml(); } catch (e) { NX7.errorState($('#rulesBox'), e, () => location.reload()); return; }
  const box = $('#rulesBox'), btn = $('#rulesPlay');
  const reduced = () => NX7.reducedMotion();
  // v8.2 laptop fix: the position is kept as a float (`pos`) and written once per frame, so fractional scaling (125 % /
  // 150 % Windows laptops) can no longer round each 1 px step away and stall the loop. Manual interaction only *holds*
  // the auto-scroll: mouse hover / wheel / trackpad hold it until the pointer leaves, touch until 2 s after the finger
  // lifts, keyboard until focus leaves. The Pause button is the only hard stop.
  box.style.scrollBehavior = 'auto';
  let on = !reduced(), raf = 0, last = 0, pos = box.scrollTop, written = -1;
  const holds = new Set(); let touchTimer = 0, idleTimer = 0;
  const held = () => holds.size > 0;
  const end = () => box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
  const paint = () => { btn.innerHTML = `${svg(on ? 'pause' : 'play')} ${h(on ? t('pause') : t('play'))}`; btn.setAttribute('aria-pressed', String(on)); btn.setAttribute('aria-label', `${t('rules_autoscroll')}: ${on ? t('pause') : t('play')}`); box.classList.toggle('is-held', on && held()); };
  const step = (ts) => {
    raf = 0; if (!on) return;
    const dt = last ? Math.min(64, ts - last) : 16; last = ts;
    if (!held()) {
      if (written >= 0 && Math.abs(box.scrollTop - written) > 2) pos = box.scrollTop; // someone else moved it
      pos = Math.min(pos + dt * 0.028, box.scrollHeight - box.clientHeight); // ~28 px per second: slow enough to read
      box.scrollTop = pos; written = box.scrollTop;
      if (end()) { on = false; paint(); return; }
    }
    raf = requestAnimationFrame(step);
  };
  const start = () => { if (!raf && on) { last = 0; pos = box.scrollTop; written = -1; raf = requestAnimationFrame(step); } };
  const stop = () => { on = false; if (raf) cancelAnimationFrame(raf); raf = 0; paint(); };
  const hold = (k) => { holds.add(k); pos = box.scrollTop; paint(); };
  const release = (k) => { holds.delete(k); pos = box.scrollTop; written = -1; last = 0; paint(); };
  btn.addEventListener('click', () => { if (on) { stop(); return; } if (end()) box.scrollTop = 0; holds.clear(); on = true; paint(); start(); });
  // mouse / trackpad: hover holds, the wheel scrolls natively (never fought), leaving resumes from where you are
  box.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hold('hover'); });
  box.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') release('hover'); });
  box.addEventListener('wheel', () => { hold('hover'); clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (!box.matches(':hover')) release('hover'); }, 1500); }, { passive: true });
  // touch: hold while the finger is down, resume 2 s after it lifts (momentum scrolling settles first)
  box.addEventListener('touchstart', () => { clearTimeout(touchTimer); hold('touch'); }, { passive: true });
  box.addEventListener('touchend', () => { clearTimeout(touchTimer); touchTimer = setTimeout(() => release('touch'), 2000); }, { passive: true });
  // keyboard: arrow / page keys scroll natively while focused; leaving the box resumes
  box.addEventListener('keydown', () => hold('key'));
  box.addEventListener('focusout', () => release('key'));
  // scrollbar drag or any other manual scroll while running: hold briefly, then continue from the new place
  box.addEventListener('scroll', () => {
    if (!on || held() || written < 0 || Math.abs(box.scrollTop - written) <= 2) return;
    hold('manual'); clearTimeout(idleTimer); idleTimer = setTimeout(() => release('manual'), 2000);
  }, { passive: true });
  NX7.rulesAuto = { state: () => ({ on, held: held(), holds: [...holds], top: box.scrollTop }) }; // used by the browser tests
  paint(); if (on) setTimeout(start, 1200); // a moment to read the top first
})();
