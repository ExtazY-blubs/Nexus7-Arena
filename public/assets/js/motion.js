/* Nexus7 cinematic motion (v5) — GSAP + ScrollTrigger + Lenis, self-hosted.
 * Slow, smooth, layered: Lenis smooth scroll, fullscreen hero with parallax depth, slow heading reveals,
 * image expansion on scroll, parallax page banners, cursor follower and magnetic primary buttons.
 * Loaded only on the public site when motion is allowed (not for reduced motion, lite devices or the admin).
 */
(function () {
  'use strict';
  const { gsap, ScrollTrigger, Lenis } = window;
  if (!gsap || !ScrollTrigger || !Lenis) return;
  gsap.registerPlugin(ScrollTrigger);
  const root = document.documentElement;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const EASE = 'power3.out';

  // ---------------------------------------------------------------- smooth scroll (slow, weighted)
  const lenis = new Lenis({ lerp: 0.14, wheelMultiplier: 0.9, smoothWheel: true, anchors: { offset: -90 } });
  lenis.on('scroll', ScrollTrigger.update);
  const ticks = []; // every function this file adds to the GSAP ticker (removed again if motion is switched off)
  const tick = (fn) => { ticks.push(fn); gsap.ticker.add(fn); };
  let dead = false;
  tick((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  root.classList.add('lenis-on');
  // Drawer / modals: stop smooth scroll while open so the page underneath stays put.
  new MutationObserver(() => {
    const locked = document.querySelector('.drawer.on, .modal-back:not([hidden]), dialog[open]');
    locked ? lenis.stop() : lenis.start();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });

  // ---------------------------------------------------------------- split headings into masked words (premium line reveal)
  function split(el) {
    if (!el || el.dataset.split) return [];
    el.dataset.split = '1';
    const out = [];
    const walk = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 3) {
          const parts = n.textContent.split(/(\s+)/);
          const frag = document.createDocumentFragment();
          parts.forEach((p) => {
            if (!p) return;
            if (/^\s+$/.test(p)) { frag.appendChild(document.createTextNode(' ')); return; }
            const w = document.createElement('span'); w.className = 'sw';
            const i = document.createElement('span'); i.className = 'swi'; i.textContent = p;
            w.appendChild(i); frag.appendChild(w); out.push(i);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && !n.classList.contains('sw')) walk(n);
      });
    };
    walk(el);
    return out;
  }
  const wordsIn = (el, opts = {}) => {
    const w = split(el);
    if (!w.length) return;
    gsap.from(w, Object.assign({ yPercent: 115, rotate: 3, duration: 0.77, ease: 'power4.out', stagger: 0.03 }, opts));
  };

  // ---------------------------------------------------------------- fullscreen hero: intro + depth
  function hero() {
    const h = document.querySelector('.hero');
    if (!h || h.dataset.motion) return;
    h.dataset.motion = '1';
    h.classList.add('hero-full');
    const body = h.querySelector('.hero-body');
    const h1 = body && body.querySelector('h1');
    // The slideshow swaps the headline text: split it once it is there, then reveal word by word.
    const go = () => { if (h1 && h1.textContent.trim()) wordsIn(h1, { delay: 0.1 }); else setTimeout(go, 120); };
    go();
    const parts = body ? [...body.children].filter((c) => c !== h1) : [];
    gsap.from(parts, { y: 40, opacity: 0, duration: 0.88, ease: EASE, stagger: 0.07, delay: 0.28, clearProps: 'transform,opacity' });
    const fl = h.querySelector('.hero-float');
    if (fl) gsap.from(fl, { y: 60, opacity: 0, duration: 0.99, ease: EASE, delay: 0.55 });
    // Layers move at different speeds as the hero leaves: photo slow, light faster, text fastest + fades.
    const tl = gsap.timeline({ scrollTrigger: { trigger: h, start: 'top top', end: 'bottom top', scrub: 0.6 } });
    tl.to(h.querySelectorAll('.slides'), { yPercent: 18, scale: 1.06, ease: 'none' }, 0)
      .to(h.querySelectorAll('.spot'), { yPercent: 30, opacity: 0.4, ease: 'none' }, 0)
      .to(body, { yPercent: -22, opacity: 0, ease: 'none' }, 0)
      .to(h.querySelectorAll('.hero-float'), { yPercent: -140, ease: 'none' }, 0);
  }

  // ---------------------------------------------------------------- page banners: slow parallax
  function banners() {
    document.querySelectorAll('.page-hero.has-photo .bg:not([data-motion])').forEach((bg) => {
      bg.dataset.motion = '1';
      gsap.fromTo(bg, { yPercent: -6, scale: 1.08 }, { yPercent: 10, scale: 1.02, ease: 'none', scrollTrigger: { trigger: bg.closest('.page-hero'), start: 'top top', end: 'bottom top', scrub: 0.6 } });
      const head = bg.closest('.page-hero').querySelector('.wrap');
      if (head) {
        const t1 = head.querySelector('h1'); if (t1) wordsIn(t1, { delay: 0.05 });
        gsap.from([...head.children].filter((c) => c.tagName !== 'H1'), { y: 32, opacity: 0, duration: 0.77, ease: EASE, stagger: 0.06, delay: 0.17, clearProps: 'transform,opacity' });
      }
    });
  }

  // ---------------------------------------------------------------- image expansion on scroll
  function expanders() {
    document.querySelectorAll('.cine-expand:not([data-motion])').forEach((sec) => {
      sec.dataset.motion = '1';
      sec.classList.add('is-scrub');
      const frame = sec.querySelector('.ce-frame'), img = sec.querySelector('.ce-frame img, .ce-frame svg'), copy = sec.querySelector('.ce-copy');
      const tl = gsap.timeline({ scrollTrigger: { trigger: sec, start: 'top top', end: 'bottom bottom', scrub: 0.7 } });
      tl.fromTo(frame, { clipPath: 'inset(14% 18% 14% 18% round 28px)' }, { clipPath: 'inset(0% 0% 0% 0% round 0px)', ease: 'none', duration: 1 }, 0)
        .fromTo(img, { scale: 1.3 }, { scale: 1, ease: 'none', duration: 1 }, 0)
        .fromTo(copy, { opacity: 0, y: 60 }, { opacity: 1, y: 0, ease: 'power1.out', duration: 0.45 }, 0.45);
    });
  }

  // ---------------------------------------------------------------- headings & media: slow reveals
  function reveals(scope) {
    (scope || document).querySelectorAll('.sec-head h2:not([data-motion]), .ce-copy h2:not([data-motion])').forEach((el) => {
      el.dataset.motion = '1';
      const w = split(el);
      if (w.length) gsap.from(w, { yPercent: 115, rotate: 3, duration: 0.77, ease: 'power4.out', stagger: 0.03, scrollTrigger: { trigger: el, start: 'top 88%', once: true } });
    });
    (scope || document).querySelectorAll('.sec-lead:not([data-motion]), .sec-head .eyebrow:not([data-motion])').forEach((el) => {
      el.dataset.motion = '1';
      gsap.from(el, { y: 30, opacity: 0, duration: 0.83, ease: EASE, scrollTrigger: { trigger: el, start: 'top 90%', once: true }, clearProps: 'transform,opacity' });
    });
    // Photos wipe in from the bottom (clip reveal) as their card arrives.
    (scope || document).querySelectorAll('.fac-card .media:not([data-wipe]), .prod-card .media:not([data-wipe]), .split .media:not([data-wipe])').forEach((m) => {
      m.dataset.wipe = '1';
      if (m.getBoundingClientRect().top < innerHeight * 0.92) return; // already on screen: no wipe
      const cover = document.createElement('i'); cover.className = 'wipe-cover'; m.appendChild(cover);
      gsap.to(cover, { scaleY: 0, duration: 0.77, ease: 'power4.inOut', scrollTrigger: { trigger: m, start: 'top 92%', once: true }, onComplete: () => cover.remove() });
    });
    // Images inside cards ease from a slight zoom as they arrive (depth without movement on hover).
    (scope || document).querySelectorAll('.fac-card .media img:not([data-motion]), .sport-tile img:not([data-motion])').forEach((img) => {
      img.dataset.motion = '1';
      gsap.from(img, { scale: 1.18, duration: 0.99, ease: 'power2.out', scrollTrigger: { trigger: img, start: 'top 95%', once: true }, clearProps: 'transform' });
    });
  }

  // ---------------------------------------------------------------- cursor + magnetic buttons (desktop)
  function cursor() {
    if (!fine || document.querySelector('.cursor-ring')) return;
    const ring = document.createElement('div'); ring.className = 'cursor-ring'; ring.setAttribute('aria-hidden', 'true');
    ring.innerHTML = '<span></span>';
    document.body.appendChild(ring);
    // The dot sits exactly on the pointer (no delay); the ring follows closely (~0.12 s) so it feels attached, not slow.
    const dot = document.createElement('div'); dot.className = 'cursor-dot'; dot.setAttribute('aria-hidden', 'true');
    document.body.appendChild(dot);
    const xTo = gsap.quickTo(ring, 'x', { duration: 0.12, ease: 'power2.out' }), yTo = gsap.quickTo(ring, 'y', { duration: 0.12, ease: 'power2.out' });
    addEventListener('pointermove', (e) => {
      dot.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
      if (dead) return;
      xTo(e.clientX); yTo(e.clientY); ring.classList.add('on'); dot.classList.add('on');
    }, { passive: true });
    document.addEventListener('pointerleave', () => { ring.classList.remove('on'); dot.classList.remove('on'); });
    const label = ring.querySelector('span');
    document.addEventListener('pointerover', (e) => {
      const view = e.target.closest('.fac-card .media, .sport-tile, .prod-card .media, .ce-frame, .marquee');
      const link = e.target.closest('a, button, [role="button"], label.switch, .chip');
      ring.classList.toggle('view', !!view);
      ring.classList.toggle('link', !view && !!link);
      label.textContent = view ? (view.closest('.sport-tile') ? 'BOOK' : 'VIEW') : '';
      dot.classList.toggle('hide', !!view);
    });
    // Magnetic: primary buttons lean gently toward the pointer.
    const mag = (btn) => {
      if (btn.dataset.mag) return; btn.dataset.mag = '1';
      const bx = gsap.quickTo(btn, 'x', { duration: 0.8, ease: 'elastic.out(1, 0.5)' }), by = gsap.quickTo(btn, 'y', { duration: 0.8, ease: 'elastic.out(1, 0.5)' });
      btn.addEventListener('pointermove', (e) => { if (dead) return; const r = btn.getBoundingClientRect(); bx((e.clientX - r.left - r.width / 2) * 0.22); by((e.clientY - r.top - r.height / 2) * 0.3); });
      btn.addEventListener('pointerleave', () => { if (!dead) { bx(0); by(0); } });
    };
    const scanMag = () => document.querySelectorAll('.btn-primary, .btn-book, .hero-ctas .btn').forEach(mag);
    scanMag(); window.NX7Motion.scanMag = scanMag;
  }

  // ---------------------------------------------------------------- sports marquee: slow drift, faster + leaning with scroll
  function marquee() {
    const mq = document.querySelector('.marquee:not([data-motion])');
    if (!mq || !mq.querySelector('.mq-run')) return;
    if (!fine) return; // touch devices: the CSS-only marquee runs on the compositor (smoother on phones)
    mq.dataset.motion = '1'; mq.classList.add('js');
    const track = mq.querySelector('.mq-track');
    let x = 0, speed = 0.35, skew = 0, W = 0;
    const measure = () => { W = track.querySelector('.mq-run').offsetWidth; };
    measure(); addEventListener('resize', measure, { passive: true });
    const w = () => W;
    lenis.on('scroll', (e) => { speed = 0.35 + Math.min(6, Math.abs(e.velocity) * 0.35); skew = Math.max(-8, Math.min(8, e.velocity * 0.6)); });
    tick(() => {
      x -= speed; const W = w(); if (W && -x >= W) x += W;
      speed += (0.35 - speed) * 0.04; skew += (0 - skew) * 0.08;
      track.style.transform = `translate3d(${x}px,0,0) skewX(${skew.toFixed(2)}deg)`;
    });
  }

  // ---------------------------------------------------------------- slow-PC guard (v8.16)
  // On a weak computer (or with graphics acceleration off) the browser may draw only a few frames a second, and the
  // animations then look frozen half-way. If the page keeps running below ~20 frames a second, every animation is
  // finished at once, smooth scrolling is switched off and the site falls back to its light look (remembered 7 days).
  function stopMotion() {
    if (dead) return;
    dead = true;
    const targets = new Set();
    gsap.globalTimeline.getChildren(true, true, false).forEach((t) => (t.targets ? t.targets() : []).forEach((x) => x && x.nodeType === 1 && targets.add(x)));
    ScrollTrigger.getAll().forEach((s) => s.kill());
    gsap.globalTimeline.clear();
    ticks.forEach((fn) => gsap.ticker.remove(fn));
    if (targets.size) gsap.set([...targets], { clearProps: 'transform,opacity,visibility,translate,rotate,scale' });
    try { lenis.destroy(); } catch { /* already gone */ }
    root.classList.remove('lenis-on');
    root.classList.add('lite');
    document.querySelectorAll('.cursor-ring, .cursor-dot').forEach((e) => e.remove());
    document.querySelectorAll('.marquee[data-motion]').forEach((mq) => { mq.classList.remove('js'); delete mq.dataset.motion; const tr = mq.querySelector('.mq-track'); if (tr) tr.style.transform = ''; });
    try { localStorage.setItem('nx7_auto_lite', String(Date.now() + 7 * 864e5)); } catch { /* private mode */ }
  }
  (function watchFrames() {
    let frames = 0, from = 0, slow = 0;
    const loop = (t) => {
      if (dead) return;
      if (document.visibilityState !== 'visible') { from = 0; frames = 0; requestAnimationFrame(loop); return; } // hidden tabs are slowed on purpose
      if (!from) from = t;
      frames++;
      if (t - from >= 2000) {
        const fps = frames * 1000 / (t - from);
        slow = fps < 20 ? slow + 1 : 0;
        frames = 0; from = t;
        if (slow >= 2) { stopMotion(); return; }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  })();

  function scan(scope) { if (dead) return; hero(); banners(); expanders(); reveals(scope); marquee(); if (window.NX7Motion.scanMag) window.NX7Motion.scanMag(); ScrollTrigger.refresh(); }
  window.NX7Motion = { lenis, scan, stop: stopMotion };
  cursor();
  scan(document);
  // Late content (images, async sections) changes heights: keep triggers accurate.
  addEventListener('load', () => ScrollTrigger.refresh());
})();
