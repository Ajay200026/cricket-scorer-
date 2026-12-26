/* The page works without this file. It adds the replay button, a slight depth in the opening picture,
 * and puts the visitor's own system first in the download box. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s), still = matchMedia('(prefers-reduced-motion: reduce)').matches, ua = navigator.userAgent;
  const phone = /Android|iPhone|iPad|Mobile/.test(ua);
  if (phone) $('.onphone').hidden = false;
  else if (/Linux/.test(ua)) { const [w, l] = [$('[data-os=win]'), $('[data-os=linux]')]; w.before(l); w.classList.remove('main'); l.classList.add('main'); }

  /* Opening picture: the sky and stands move a few pixels slower than the page */
  if (!still) {
    const sky = $('.scene .sky'), stands = $('.scene .stands'); let due = false;
    addEventListener('scroll', () => {
      if (due || scrollY > innerHeight) return;
      due = true; requestAnimationFrame(() => { due = false; const y = Math.min(40, scrollY * 0.06); sky.style.transform = `translateY(${y}px)`; stands.style.transform = `translateY(${y / 2}px)`; });
    }, { passive: true });
  }

  /* Replay: plays once, only when asked */
  const FRAMES = 88, POSTER = 56, FPS = 14, reel = $('#reel'), ctx = reel.getContext('2d'), button = $('#play'), dir = innerWidth * devicePixelRatio < 1000 ? 'six-s/' : 'six/', frames = [];
  const load = (i) => (frames[i] ||= new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => { frames[i] = null; ok(null); }; im.src = `${dir}${String(i).padStart(2, '0')}.webp`; }));
  const paint = async (i) => { const im = await load(i); if (im) ctx.drawImage(im, 0, 0, reel.width, reel.height); };
  new IntersectionObserver((e, o) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); paint(POSTER); } }, { rootMargin: '300px' }).observe(reel);
  button.addEventListener('click', async () => {
    button.disabled = true; button.textContent = 'Loading…';
    await Promise.all(Array.from({ length: FRAMES }, (_, i) => load(i)));
    button.textContent = 'Playing…'; const start = performance.now();
    const step = async (now) => {
      const i = Math.max(0, Math.floor(((now - start) / 1000) * FPS));
      if (i < FRAMES) { await paint(i); requestAnimationFrame(step); } else { await paint(POSTER); button.disabled = false; button.textContent = 'Play again'; }
    };
    requestAnimationFrame(step);
  });
})();
