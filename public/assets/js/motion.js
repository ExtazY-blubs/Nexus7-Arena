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
  const lenis = new Lenis({ lerp: 0.075, wheelMultiplier: 0.9, smoothWheel: true, anchors: { offset: -90 } });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
  root.classList.add('lenis-on');
  // Drawer / modals: stop smooth scroll while open so the page underneath stays put.
  new MutationObserver(() => {
    const locked = document.querySelector('.drawer.on, .modal-back:not([hidden]), dialog[open]');
    locked ? lenis.stop() : lenis.start();
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'] });

  // ---------------------------------------------------------------- fullscreen hero: intro + depth
  function hero() {
    const h = document.querySelector('.hero');
    if (!h || h.dataset.motion) return;
    h.dataset.motion = '1';
    h.classList.add('hero-full');
    const body = h.querySelector('.hero-body');
    const parts = body ? [...body.children] : [];
    gsap.from(parts, { y: 48, opacity: 0, duration: 1.6, ease: EASE, stagger: 0.12, delay: 0.15, clearProps: 'transform,opacity' });
    // Layers move at different speeds as the hero leaves: photo slow, light faster, text fastest + fades.
    const tl = gsap.timeline({ scrollTrigger: { trigger: h, start: 'top top', end: 'bottom top', scrub: 1.2 } });
    tl.to(h.querySelectorAll('.slides'), { yPercent: 18, scale: 1.06, ease: 'none' }, 0)
      .to(h.querySelectorAll('.spot'), { yPercent: 30, opacity: 0.4, ease: 'none' }, 0)
      .to(body, { yPercent: -22, opacity: 0, ease: 'none' }, 0);
  }

  // ---------------------------------------------------------------- page banners: slow parallax
  function banners() {
    document.querySelectorAll('.page-hero.has-photo .bg:not([data-motion])').forEach((bg) => {
      bg.dataset.motion = '1';
      gsap.fromTo(bg, { yPercent: -6, scale: 1.08 }, { yPercent: 10, scale: 1.02, ease: 'none', scrollTrigger: { trigger: bg.closest('.page-hero'), start: 'top top', end: 'bottom top', scrub: 1.2 } });
      const head = bg.closest('.page-hero').querySelector('.wrap');
      if (head) gsap.from(head.children, { y: 36, opacity: 0, duration: 1.4, ease: EASE, stagger: 0.1, clearProps: 'transform,opacity' });
    });
  }

  // ---------------------------------------------------------------- image expansion on scroll
  function expanders() {
    document.querySelectorAll('.cine-expand:not([data-motion])').forEach((sec) => {
      sec.dataset.motion = '1';
      sec.classList.add('is-scrub');
      const frame = sec.querySelector('.ce-frame'), img = sec.querySelector('.ce-frame img, .ce-frame svg'), copy = sec.querySelector('.ce-copy');
      const tl = gsap.timeline({ scrollTrigger: { trigger: sec, start: 'top top', end: 'bottom bottom', scrub: 1.4 } });
      tl.fromTo(frame, { clipPath: 'inset(14% 18% 14% 18% round 28px)' }, { clipPath: 'inset(0% 0% 0% 0% round 0px)', ease: 'none', duration: 1 }, 0)
        .fromTo(img, { scale: 1.3 }, { scale: 1, ease: 'none', duration: 1 }, 0)
        .fromTo(copy, { opacity: 0, y: 60 }, { opacity: 1, y: 0, ease: 'power1.out', duration: 0.45 }, 0.45);
    });
  }

  // ---------------------------------------------------------------- headings & media: slow reveals
  function reveals(scope) {
    const heads = [...(scope || document).querySelectorAll('.sec-head h2:not([data-motion]), .sec-lead:not([data-motion])')];
    heads.forEach((el) => {
      el.dataset.motion = '1';
      gsap.from(el, { y: 60, opacity: 0, duration: 1.5, ease: EASE, scrollTrigger: { trigger: el, start: 'top 90%', once: true }, clearProps: 'transform,opacity' });
    });
    // Images inside cards ease from a slight zoom as they arrive (depth without movement on hover).
    (scope || document).querySelectorAll('.fac-card .media img:not([data-motion]), .sport-tile img:not([data-motion])').forEach((img) => {
      img.dataset.motion = '1';
      gsap.from(img, { scale: 1.18, duration: 1.8, ease: 'power2.out', scrollTrigger: { trigger: img, start: 'top 95%', once: true }, clearProps: 'transform' });
    });
  }

  // ---------------------------------------------------------------- cursor + magnetic buttons (desktop)
  function cursor() {
    if (!fine || document.querySelector('.cursor-ring')) return;
    const ring = document.createElement('div'); ring.className = 'cursor-ring'; ring.setAttribute('aria-hidden', 'true');
    ring.innerHTML = '<span></span>';
    document.body.appendChild(ring);
    const xTo = gsap.quickTo(ring, 'x', { duration: 0.6, ease: 'power3' }), yTo = gsap.quickTo(ring, 'y', { duration: 0.6, ease: 'power3' });
    addEventListener('pointermove', (e) => { xTo(e.clientX); yTo(e.clientY); ring.classList.add('on'); }, { passive: true });
    document.addEventListener('pointerleave', () => ring.classList.remove('on'));
    const label = ring.querySelector('span');
    document.addEventListener('pointerover', (e) => {
      const view = e.target.closest('.fac-card .media, .sport-tile, .prod-card .media, .ce-frame');
      const link = e.target.closest('a, button, [role="button"], label.switch, .chip');
      ring.classList.toggle('view', !!view);
      ring.classList.toggle('link', !view && !!link);
      label.textContent = view ? (view.closest('.sport-tile') ? 'BOOK' : 'VIEW') : '';
    });
    // Magnetic: primary buttons lean gently toward the pointer.
    const mag = (btn) => {
      if (btn.dataset.mag) return; btn.dataset.mag = '1';
      const bx = gsap.quickTo(btn, 'x', { duration: 0.8, ease: 'elastic.out(1, 0.5)' }), by = gsap.quickTo(btn, 'y', { duration: 0.8, ease: 'elastic.out(1, 0.5)' });
      btn.addEventListener('pointermove', (e) => { const r = btn.getBoundingClientRect(); bx((e.clientX - r.left - r.width / 2) * 0.22); by((e.clientY - r.top - r.height / 2) * 0.3); });
      btn.addEventListener('pointerleave', () => { bx(0); by(0); });
    };
    const scanMag = () => document.querySelectorAll('.btn-primary, .btn-book, .hero-ctas .btn').forEach(mag);
    scanMag(); window.NX7Motion.scanMag = scanMag;
  }

  function scan(scope) { hero(); banners(); expanders(); reveals(scope); if (window.NX7Motion.scanMag) window.NX7Motion.scanMag(); ScrollTrigger.refresh(); }
  window.NX7Motion = { lenis, scan };
  cursor();
  scan(document);
  // Late content (images, async sections) changes heights: keep triggers accurate.
  addEventListener('load', () => ScrollTrigger.refresh());
})();
