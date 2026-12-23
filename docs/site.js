'use strict';
const video = document.getElementById('replay'), pause = document.getElementById('pause');
const label = () => { pause.textContent = video.paused ? 'Play video' : 'Pause video'; };
pause.addEventListener('click', () => { if (video.paused) video.play(); else video.pause(); });
video.addEventListener('play', label); video.addEventListener('pause', label); label();
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) video.play().catch(() => {});
// put the visitor's own system first
const ua = navigator.userAgent, phone = /Android|iPhone|iPad|Mobile/i.test(ua), linux = !phone && /Linux|X11/.test(ua);
if (linux) { const get = document.querySelector('.get'), l = get.querySelector('[data-os=linux]'), w = get.querySelector('[data-os=win]'); get.prepend(l); l.classList.add('main'); w.classList.remove('main'); }
document.getElementById('onphone').hidden = !phone;
