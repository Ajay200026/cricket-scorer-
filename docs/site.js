'use strict';
const $ = (q) => document.querySelector(q), all = (q) => [...document.querySelectorAll(q)];
const ua = navigator.userAgent, phone = /Android|iPhone|iPad|Mobile/i.test(ua), linux = !phone && /Linux|X11/.test(ua);
// put the visitor's own system first
if (linux) for (const get of all('.get')) { const l = get.querySelector('[data-os=linux]'), w = get.querySelector('[data-os=win]'); get.prepend(l); l.classList.add('main'); w.classList.remove('main'); }
$('.onphone').hidden = !phone;

const FRAMES = 88, reel = $('#reel'), ctx = reel.getContext('2d'), narrow = innerWidth * devicePixelRatio < 1000, dir = narrow ? 'six-s/' : 'six/';
if (narrow) { reel.width = 720; reel.height = 405; }
const pics = []; let shown = -1;
function load(i) {
  if (pics[i]) return pics[i].ready;
  const img = new Image(); pics[i] = img; img.src = `${dir}${String(i).padStart(2, '0')}.webp`;
  return (img.ready = img.decode().then(() => { img.ok = true; if (want === i || shown < 0) { shown = -1; draw(want); } }, () => {}));
}
let want = 0;
function draw(i) { // nearest frame that has arrived
  want = i; let k = i;
  for (let d = 0; d < FRAMES; d++) { if (pics[i - d]?.ok) { k = i - d; break; } if (pics[i + d]?.ok) { k = i + d; break; } }
  if (k === shown || !pics[k]?.ok) return; shown = k; ctx.drawImage(pics[k], 0, 0, reel.width, reel.height);
}
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (still) { want = 56; load(56); $('#six-h').textContent = 'How a six looks in the app'; } else {
  document.documentElement.classList.add('move');
  const hero = $('.hero'), six = $('.six'), tilt = $('.tilt'), layers = all('.layer'), batter = $('.batter'), ball = $('.ball'), pitch = $('.pitch'), calls = all('.calls>*'), drift = all('[data-drift]');
  new IntersectionObserver(async (e, o) => { if (!e.some((x) => x.isIntersecting)) return; o.disconnect(); for (const step of [8, 2, 1]) { const batch = []; for (let i = 0; i < FRAMES; i += step) batch.push(load(i)); await Promise.all(batch); } }, { rootMargin: '120% 0px' }).observe(six);
  let y = scrollY, px = 0, py = 0, mx = 0, my = 0, busy = false;
  const clamp = (v) => Math.min(1, Math.max(0, v)), wake = () => { if (!busy) { busy = true; requestAnimationFrame(frame); } };
  function frame() {
    const H = innerHeight, W = innerWidth, small = W < 821 || W < H;
    y += (scrollY - y) * 0.2; px += (mx - px) * 0.08; py += (my - py) * 0.08;
    const near = Math.abs(scrollY - y) < 0.3 && Math.abs(mx - px) + Math.abs(my - py) < 0.002; if (near) y = scrollY;
    const h = clamp(y / (hero.offsetHeight - H));
    if (y < hero.offsetHeight) {
      for (const l of layers) { const z = +l.dataset.zoom; l.style.transform = `translate(${-px * z * 40}px,${-py * z * 16}px) scale(${1.04 + z * h * 1.5})`; }
      batter.style.transform = `translate(${-px * 34 + h * W * 0.16}px,${-py * 12 + h * H * 0.12}px) scale(${1 + h * 0.75})`;
      const b = h * h, x0 = small ? 0.2 : 0.56, y0 = small ? 0.72 : 0.12; // off the bat, then past your shoulder
      ball.style.transform = `translate(${(x0 - b * 0.42) * W - px * 60}px,${(y0 + (small ? -0.5 : 0.16) * b) * H - py * 30}px) scale(${1 + b * 9}) rotate(${h * 220}deg)`;
      pitch.style.transform = `translateY(${-h * H * 0.35}px)`; pitch.style.opacity = 1 - clamp((h - 0.25) / 0.4); pitch.style.visibility = h > 0.66 ? 'hidden' : '';
    }
    const s = clamp((y - six.offsetTop) / (six.offsetHeight - H)); draw(Math.round(clamp(s / 0.96) * (FRAMES - 1)));
    for (const c of calls) c.classList.toggle('on', s >= +c.dataset.from && s < +c.dataset.to);
    const lag = scrollY - y; // rects are for the real scroll position; move them to the eased one
    const t = tilt.parentElement.getBoundingClientRect().top + tilt.offsetTop + lag, k = 1 - clamp((H - t) / (H * 0.75));
    tilt.style.transform = `rotateX(${k * 34}deg) scale(${1 - k * 0.14})`;
    for (const d of drift) { const r = d.parentElement.getBoundingClientRect(), c = (r.top + r.height / 2 + lag - H / 2) / H; if (Math.abs(c) < 2) d.style.transform = `translateY(${c * +d.dataset.drift * H * (small ? 0.5 : 1)}px)`; }
    if (near) busy = false; else requestAnimationFrame(frame);
  }
  addEventListener('scroll', wake, { passive: true }); addEventListener('resize', wake); addEventListener('load', wake);
  if (matchMedia('(hover: hover)').matches) hero.addEventListener('pointermove', (e) => { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; wake(); });
  wake();
}
