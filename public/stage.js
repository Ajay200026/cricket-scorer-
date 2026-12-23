/* Animated replay of one ball on a small 3D stadium (canvas, no libraries).
 * World in metres: x to the right as the bowler sees it, y up, z from the bowler's stumps (0) to the striker's (20.1).
 * The delivery is drawn only if its length and line were recorded, the shot only if its place was. */
(function () {
  'use strict';
  const E = window.CricketEngine;
  const STR = 18.9, CZ = 10, R = 65, FONT = '"Barlow Condensed","Arial Narrow",sans-serif';
  const BOUNCE = { yorker: 1.5, full: 3.6, good: 6.6, short: 9.4, bouncer: 11 }; // metres in front of the stumps
  const RISE = { yorker: 0.15, full: 0.45, good: 0.8, short: 1.15, bouncer: 1.75, fulltoss: 0.75 };
  const LINE = { wideoff: -1.05, outoff: -0.5, off: -0.12, middle: 0, leg: 0.12, downleg: 0.55 };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const mix = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
  const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const ring = (r, y, n = 72) => Array.from({ length: n }, (_, i) => { const a = (i / n) * 2 * Math.PI; return [Math.sin(a) * r, y, CZ + Math.cos(a) * r]; });
  const CROWD = Array.from({ length: 2600 }, () => { const a = rnd() * 2 * Math.PI, k = rnd(); const r = 77 + k * 17; return { p: [Math.sin(a) * r, 2.6 + k * 15, CZ + Math.cos(a) * r], c: rnd(), j: rnd() }; });
  const CONFETTI = Array.from({ length: 110 }, () => ({ x: rnd(), vx: rnd() - 0.5, vy: rnd(), c: rnd(), s: rnd(), w: rnd() }));

  function plan(ball) {
    const i = ball.info || {}, k = i.hand === 'left' ? -1 : 1;
    const p = { ball, hand: k, delivery: !!(i.length && i.line), shot: null, info: i };
    p.t1 = p.delivery ? 1.75 : 0.35;                          // moment the ball reaches the batter
    p.lineX = p.delivery ? LINE[i.line] * k : 0;
    const still = i.shot === 'miss' || i.shot === 'leave';
    const noShot = ball.kind && !['caught', 'runout'].includes(ball.kind);
    if (i.spot && !still && !noShot) {
      const from = [p.lineX * 0.5, 0.8, STR];
      let to = [(i.spot[0] * R) / 100, 0, CZ - (i.spot[1] * R) / 100];
      if (ball.boundary) { // carry on in the same direction to the rope, or into the stands
        const rad = ball.boundary === 6 ? 82 : R + 1.5;
        let d = [to[0] - from[0], 0, to[2] - from[2]]; d = norm(Math.hypot(d[0], d[2]) < 0.5 ? [0, 0, -1] : d);
        const c = [from[0], 0, from[2] - CZ], b = dot(c, d), q = -b + Math.sqrt(b * b - dot(c, c) + rad * rad);
        to = [from[0] + d[0] * q, ball.boundary === 6 ? 7 : 0, from[2] + d[2] * q];
      }
      const len = Math.hypot(to[0] - from[0], to[2] - from[2]);
      p.shot = { from, to, len, dir: norm([to[0] - from[0], 0, to[2] - from[2]]), dur: ball.boundary === 6 ? 2.5 : ball.kind === 'caught' ? 1.1 + len / 60 : 0.7 + len / 55 };
    }
    p.swing = !['leave'].includes(i.shot) && (i.shot || p.shot || (!ball.extra && ball.ran > 0));
    p.title = p.t1 + (p.shot ? p.shot.dur * (ball.boundary === 6 ? 0.68 : 0.92) : 0.35);
    p.end = Math.max(p.title + 2.3, p.t1 + (p.shot ? p.shot.dur : 0) + 0.4);
    return p;
  }

  function ballAt(p, t) {
    if (t < p.t1) {
      if (!p.delivery || t < 0.8) return null;
      const u = (t - 0.8) / (p.t1 - 0.8), len = p.info.length, z = lerp(1.2, STR, u);
      const x = lerp(-0.55, p.lineX, u);
      if (len === 'fulltoss') return [x, lerp(2.1, RISE.fulltoss, u * u), z];
      const zb = 20.1 - BOUNCE[len], ub = (zb - 1.2) / (STR - 1.2);
      return [x, u < ub ? 2.1 * (1 - (u / ub) ** 1.7) + 0.05 : 0.05 + RISE[len] * Math.sin(((u - ub) / (1 - ub)) * Math.PI / 2), z];
    }
    if (p.shot) {
      const w = clamp((t - p.t1) / p.shot.dur), s = p.shot;
      if (p.ball.boundary === 6) { const q = mix(s.from, s.to, w); q[1] += 4 * 23 * w * (1 - w); return q; }
      if (p.ball.kind === 'caught') { const q = mix(s.from, [s.to[0], 1.5, s.to[2]], w); q[1] += 4 * clamp(s.len / 5, 1, 15) * w * (1 - w); return q; }
      const g = 1 - (1 - w) ** 1.7, q = mix(s.from, s.to, g);
      q[1] = 0.06 + 0.9 * Math.abs(Math.cos(w * 9)) * (1 - w) ** 3; return q;
    }
    if (!p.delivery) return null;
    const d = t - p.t1, start = [p.lineX, RISE[p.info.length], STR];
    if (p.ball.kind === 'bowled') { const w = clamp(d / 0.08); return mix(start, [clamp(p.lineX, -0.12, 0.12), Math.min(0.55, start[1]), 20.1], w); }
    if (p.ball.kind === 'lbw') return start;
    if (['miss', 'leave'].includes(p.info.shot) || ['wide', 'bye', 'legbye'].includes(p.ball.extra) || p.ball.kind === 'stumped') return mix(start, [p.lineX * 1.3, 0.9, 27], clamp(d / 0.45));
    return null; // hit, but nobody recorded where: show no path
  }

  function create2d(host, still) {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    host.append(canvas);
    const g = canvas.getContext('2d');
    let W = 0, H = 0, raf = 0, cur = null, t0 = 0, cam, f;

    function resize() {
      const r = host.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
      if (!r.width) return;
      W = r.width; H = r.height; canvas.width = W * d; canvas.height = H * d; g.setTransform(d, 0, 0, d, 0, 0);
      if (!raf) draw(cur ? cur.p.end : 0);
    }
    new ResizeObserver(resize).observe(host);

    function look(pos, at, zoom) { const fw = norm(sub(at, pos)), rt = norm(cross([0, 1, 0], fw)); cam = { pos, fw, rt, up: cross(fw, rt) }; f = Math.min(W, H * 1.5) * zoom; }
    const toCam = (p) => { const v = sub(p, cam.pos); return [dot(v, cam.rt), dot(v, cam.up), dot(v, cam.fw)]; };
    const flat = (c) => [W / 2 + (c[0] * f) / c[2], H / 2 - (c[1] * f) / c[2], f / c[2]];
    const proj = (p) => { const c = toCam(p); return c[2] < 0.4 ? null : flat(c); };
    function poly(points, fill) { // clipped so nothing behind the camera is drawn
      const c = points.map(toCam), out = [];
      for (let i = 0; i < c.length; i++) {
        const a = c[i], b = c[(i + 1) % c.length], ai = a[2] >= 0.4, bi = b[2] >= 0.4;
        if (ai) out.push(a);
        if (ai !== bi) out.push(mix(a, b, (0.4 - a[2]) / (b[2] - a[2])));
      }
      if (out.length < 3) return;
      g.beginPath(); out.forEach((q, i) => { const s = flat(q); if (i) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]); });
      g.closePath(); g.fillStyle = fill; g.fill();
    }
    function seg(a, b, w, color) { // w in metres
      const p = proj(a), q = proj(b); if (!p || !q) return;
      g.strokeStyle = color; g.lineWidth = Math.max(1, w * (p[2] + q[2]) / 2); g.lineCap = 'round';
      g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke();
    }

    function stadium(t, party) {
      const sky = g.createLinearGradient(0, 0, 0, H * 0.7);
      sky.addColorStop(0, '#050b14'); sky.addColorStop(1, '#17324a'); g.fillStyle = sky; g.fillRect(0, 0, W, H);
      const lo = ring(75, 1.2, 48), hi = ring(96, 19, 48), base = ring(74, 0, 48);
      for (let i = 0; i < 48; i++) {
        const j = (i + 1) % 48;
        poly([lo[i], lo[j], hi[j], hi[i]], i % 6 === 0 ? '#0d1a26' : '#122434');
        poly([base[i], base[j], lo[j], lo[i]], i % 4 < 2 ? cur.colors[0] : cur.colors[1]);
      }
      for (const c of CROWD) {
        const s = proj([c.p[0], c.p[1] + (party ? Math.abs(Math.sin(t * 9 + c.j * 6)) * 0.9 : 0), c.p[2]]); if (!s) continue;
        const z = clamp(s[2] * 0.55, 1, 5);
        g.fillStyle = c.c < 0.3 ? cur.colors[0] : c.c < 0.5 ? cur.colors[1] : c.c < 0.75 ? '#8fa3b0' : '#4a5f6e';
        g.fillRect(s[0], s[1], z, z);
      }
      poly(ring(74, 0), '#1c5a34');
      for (let x = -72; x < 72; x += 16) { const a = Math.sqrt(74 ** 2 - x * x), b = Math.sqrt(Math.max(0, 74 ** 2 - (x + 8) ** 2)); poly([[x, 0, CZ - a], [x + 8, 0, CZ - b], [x + 8, 0, CZ + b], [x, 0, CZ + a]], '#216a3d'); }
      const rope = ring(R, 0.05, 90); for (let i = 0; i < 90; i++) seg(rope[i], rope[(i + 1) % 90], 0.22, '#f3f6ee');
      poly([[-1.52, 0.01, -1.6], [1.52, 0.01, -1.6], [1.52, 0.01, 21.7], [-1.52, 0.01, 21.7]], '#b99f6d');
      for (const z of [0, 1.22, 18.9, 20.12]) seg([-1.35, 0.02, z], [1.35, 0.02, z], 0.05, '#fff');
      for (const a of [0.55, 2.2, 3.9, 5.6]) {
        const x = Math.sin(a) * 100, z = CZ + Math.cos(a) * 100;
        seg([x, 0, z], [x, 44, z], 0.9, '#0a141d'); const s = proj([x, 45, z]); if (!s) continue;
        const r = clamp(s[2] * 14, 26, 150), glow = g.createRadialGradient(s[0], s[1], 0, s[0], s[1], r);
        glow.addColorStop(0, 'rgba(255,250,225,.95)'); glow.addColorStop(0.18, 'rgba(255,244,205,.45)'); glow.addColorStop(1, 'rgba(255,240,200,0)');
        g.fillStyle = glow; g.fillRect(s[0] - r, s[1] - r, 2 * r, 2 * r);
      }
    }
    function stumps(z, broken) {
      for (const [i, x] of [-0.115, 0, 0.115].entries()) {
        const k = broken * (i - 1 + 0.35), y = broken * (1.2 - broken * 0.9);
        seg([x + k * 0.6, 0 + Math.max(0, y) * 0.6, z + broken * 0.8], [x + k * 1.2, 0.72 + y * 0.4 - broken * 0.25, z + broken * 1.4], 0.045, '#f4dfae');
      }
      const y = 0.75 + broken * (1.6 - broken * 1.4); seg([-0.12 - broken * 0.5, y, z + broken], [0.12 + broken * 0.6, y + broken * 0.2, z + broken], 0.03, '#ffcf5a');
    }
    function man(x, z, color, arm) {
      const s = proj([x, 0, z]); if (!s) return;
      g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(s[0], s[1], 0.45 * s[2], 0.13 * s[2], 0, 0, 7); g.fill();
      seg([x - 0.15, 0.08, z], [x - 0.07, 0.85, z], 0.17, '#eef1f4'); seg([x + 0.17, 0.08, z], [x + 0.07, 0.85, z], 0.17, '#eef1f4');
      seg([x, 0.95, z], [x, 1.35, z], 0.4, color);
      if (arm) seg([x, 1.4, z], arm, 0.12, color);
      seg([x, 1.7, z], [x, 1.72, z], 0.25, '#0f1d2a');
    }

    function draw(t) {
      if (!cur || !W) return;
      const { p, ball, colors } = cur, s = p.shot;
      const party = t > p.title && (ball.boundary || ball.kind);
      const camA = [[0.5, 3.1, -8.5], [0, 1.15, 19]];
      let zoom = lerp(1.7, 2.7, p.delivery ? ease(t / p.t1) : 1);
      let pos = camA[0], at = camA[1];
      const b = ballAt(p, t);
      if (s) {
        const k = ease((t - p.t1) / 0.7), far = clamp(s.len / 60, 0.35, 1);
        const side = s.dir[0] >= 0 ? 1 : -1; // stand to one side so the flight is seen as a curve
        const pB = [s.from[0] - s.dir[0] * 30 * far + s.dir[2] * 21 * far * side, 5 + 11 * far, s.from[2] - s.dir[2] * 30 * far - s.dir[0] * 21 * far * side];
        const base = [s.from[0] + s.dir[0] * s.len * 0.62, 2, s.from[2] + s.dir[2] * s.len * 0.62];
        const aB = b && ball.boundary === 6 ? mix(base, b, 0.45) : base;
        pos = mix(pos, pB, k); at = mix(at, aB, k); zoom = lerp(zoom, 0.95, k);
      }
      look(pos, at, zoom); stadium(t, party);
      const hitAt = p.t1 + 0.06, broken = (ball.kind === 'bowled' || ball.kind === 'stumped') && t > hitAt ? ease((t - hitAt) / 0.5) : 0;
      stumps(20.12, broken);
      if (s && ball.kind === 'caught') man(s.to[0], s.to[2], colors[1], [s.to[0], 2.0, s.to[2]]);
      if (s && t > p.t1) { // trail
        const end = Math.min(t, p.t1 + s.dur);
        for (let q = p.t1; q < end; q += s.dur / 46) { const a = proj(ballAt(p, q)), c = proj(ballAt(p, Math.min(end, q + s.dur / 46))); if (!a || !c) continue; g.strokeStyle = ball.boundary ? `rgba(255,209,102,${0.25 + 0.65 * ((q - p.t1) / s.dur)})` : `rgba(255,255,255,${0.2 + 0.5 * ((q - p.t1) / s.dur)})`; g.lineWidth = ball.boundary ? 3.5 : 2.5; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(c[0], c[1]); g.stroke(); }
      }
      // batter and bat
      const bx = -0.42 * p.hand * -1, w = p.swing ? ease((t - p.t1 + 0.22) / 0.4) : 0;
      man(bx, STR + 0.1, colors[0]);
      const hands = [bx - 0.28 * p.hand, 1.05 + 0.3 * w, STR - 0.2], ang = lerp(2.5, -0.9, w);
      seg([bx, 1.35, STR], hands, 0.12, colors[0]);
      seg(hands, [hands[0] - 0.25 * p.hand * (1 - w), hands[1] - Math.cos(ang) * 0.85 * (p.swing ? 1 : -1) * (p.swing && w < 0.02 ? -1 : 1), hands[2] - Math.sin(ang) * 0.5], 0.11, '#e9c98a');
      if (p.delivery && t < p.t1 + 0.7) { const z = lerp(-5, 0.6, clamp(t / 0.8)); man(-0.75, z, colors[1], t < 0.8 ? [-0.55, 2.1, z] : [-0.4, 0.9, z + 0.4]); }
      if (p.delivery && p.info.length !== 'fulltoss' && t > 0.8) { // bounce mark
        const zb = 20.1 - BOUNCE[p.info.length], q = proj([lerp(-0.55, p.lineX, (zb - 1.2) / (STR - 1.2)), 0.03, zb]);
        if (q && ballAt(p, Math.min(t, p.t1 - 0.001))[2] > zb && t < p.t1 + 0.4) { g.strokeStyle = '#ffd166'; g.lineWidth = 2; g.beginPath(); g.ellipse(q[0], q[1], 0.32 * q[2], 0.11 * q[2], 0, 0, 7); g.stroke(); }
      }
      if (b) {
        const q = proj(b), sh = proj([b[0], 0.02, b[2]]);
        if (sh && b[1] < 40) { g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(sh[0], sh[1], Math.max(3, 0.14 * sh[2]), Math.max(1.2, 0.05 * sh[2]), 0, 0, 7); g.fill(); }
        if (q) { const r = Math.max(3.8, 0.075 * q[2]); g.fillStyle = 'rgba(255,255,255,.25)'; g.beginPath(); g.arc(q[0], q[1], r * 2.1, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(q[0], q[1], r, 0, 7); g.fill(); }
      }
      overlay(t, p, ball, colors);
    }

    function overlay(t, p, ball, colors) {
      const e = t - p.title;
      if (e > 0) {
        const big = ball.boundary || ball.kind, out = !!ball.kind;
        if (big) {
          g.fillStyle = out ? `rgba(120,10,10,${0.42 * clamp(e / 0.2)})` : `rgba(4,12,20,${0.34 * clamp(e / 0.2)})`; g.fillRect(0, 0, W, H);
          if (e < 0.7) { g.strokeStyle = `rgba(255,255,255,${0.7 * (1 - e / 0.7)})`; g.lineWidth = 6 * (1 - e / 0.7); g.beginPath(); g.arc(W / 2, H * 0.44, e * W, 0, 7); g.stroke(); }
        }
        if (ball.boundary) for (const c of CONFETTI) {
          const x = W * (0.5 + (c.x - 0.5) * 0.5) + c.vx * W * 1.1 * e, y = H * 0.55 - (0.5 + c.vy) * H * 0.95 * e + H * 0.75 * e * e;
          if (y > H + 10) continue; g.save(); g.translate(x, y); g.rotate(e * 6 * (c.w + 0.3) + c.c * 6); g.fillStyle = c.c < 0.35 ? '#ffd166' : c.c < 0.7 ? colors[0] : '#fff'; const z = 5 + c.s * 6; g.fillRect(-z / 2, -z / 4, z, z / 2); g.restore();
        }
        const k = clamp(e / 0.32), over = 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2;
        const size = big ? Math.min(H * 0.46, W * 0.34) : Math.min(H * 0.17, W * 0.12);
        g.save(); g.translate(W / 2, big ? H * 0.46 : H * 0.2); g.transform(1, 0, -0.14, 1, 0, 0); g.scale(big ? 2.3 - 1.3 * over : over, big ? 2.3 - 1.3 * over : over); g.globalAlpha = k;
        g.font = `700 ${size}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.shadowColor = 'rgba(0,0,0,.65)'; g.shadowBlur = 18; g.shadowOffsetY = 5;
        g.fillStyle = out ? '#fff' : ball.boundary ? '#ffd166' : '#fff'; g.fillText(cur.text.title, 0, 0); g.restore();
        if (big) {
          const a = clamp((e - 0.3) / 0.3); g.globalAlpha = a; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
          let fs = Math.min(26, W * 0.055); g.font = `600 ${fs}px ${FONT}`;
          while (g.measureText(cur.sub).width > W - 24 && fs > 12) { fs -= 1; g.font = `600 ${fs}px ${FONT}`; }
          g.fillText(cur.sub, W / 2, H * 0.46 + size * 0.5 + 16 - 8 * a); g.globalAlpha = 1;
        }
      }
      if (p.shot && t > p.t1 + 0.5) { // small map: true direction on the ground
        const r = Math.min(34, H * 0.13), x = p.shot.dir[0] < 0 ? r + 12 : W - r - 12, y = H - r - 12, a = clamp((t - p.t1 - 0.5) / 0.3);
        g.globalAlpha = a; g.fillStyle = 'rgba(8,24,16,.85)'; g.strokeStyle = '#dfe9e1'; g.lineWidth = 1.2; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke();
        g.fillStyle = '#c9b07c'; g.fillRect(x - 2, y - r * 0.15, 4, r * 0.3);
        const m = (q) => [x + (q[0] / R) * r, y - ((q[2] - CZ) / R) * r], u = m(p.shot.from), v = m(p.shot.to);
        g.strokeStyle = ball.kind ? '#ff7b6e' : '#ffd166'; g.lineWidth = 2; g.beginPath(); g.moveTo(...u); g.lineTo(...v); g.stroke(); g.globalAlpha = 1;
      }
    }

    function frame(now) { const t = (now - t0) / 1000; draw(Math.min(t, cur.p.end)); raf = t < cur.p.end ? requestAnimationFrame(frame) : 0; }
    function show(st, inn, ball, animate) {
      const text = E.describe(st, inn, ball), T = st.setup.teams;
      const name = E.playerName(st, inn.batting, ball.kind ? ball.out : ball.striker);
      const bat = ball.kind ? inn.batters.find((x) => x.id === ball.out) : null;
      cur = { ball, text, p: plan(ball), colors: [E.COLORS[T[inn.batting].color], E.COLORS[T[inn.bowling].color]], sub: ball.kind ? `${name} ${bat.runs} (${bat.balls}). ${text.result}` : `${name} ${ball.batRuns} (${ball.batBalls})` };
      canvas.setAttribute('aria-label', `Animation of the last ball. ${text.who}. ${text.result}. ${text.detail}`);
      cancelAnimationFrame(raf); raf = 0;
      if (animate && !still) { t0 = performance.now(); raf = requestAnimationFrame(frame); } else draw(cur.p.end);
    }
    resize();
    return { show, replay() { if (cur) { cancelAnimationFrame(raf); t0 = performance.now(); raf = requestAnimationFrame(frame); } }, at(t) { cancelAnimationFrame(raf); raf = 0; draw(t); }, get plan() { return cur && cur.p; }, get busy() { return !!raf; }, kind: '2d', canvas };
  }
  document.fonts && document.fonts.load(`700 40px "Barlow Condensed"`);

  /* The drawn stage above shows at once. The 3D one replaces it when its models have arrived,
   * and is skipped where the phone cannot show 3D or asks to save data. */
  function create(host, still) {
    const flat = create2d(host, still); let now = flat, last = null;
    const stage = {
      show(...a) { last = a; now.show(a[0], a[1], a[2], a[3] && !still); }, replay() { now.replay(); }, at(t) { now.at(t); },
      get plan() { return now.plan; }, get kind() { return now.kind; }, get busy() { return now.busy; },
    };
    const saver = navigator.connection && navigator.connection.saveData;
    if (saver || !window.WebGL2RenderingContext) return stage;
    const box = document.createElement('div'); box.className = 'view3'; host.append(box);
    import('/stage3d.js').then((m) => m.create(box)).then(async (s3) => {
      while (flat.busy) await new Promise((ok) => setTimeout(ok, 200)); // let a running replay finish
      s3.onLost(() => { now = flat; box.remove(); flat.canvas.hidden = false; if (last) flat.show(last[0], last[1], last[2], false); });
      now = s3; flat.canvas.hidden = true; box.classList.add('on');
      if (last) s3.show(last[0], last[1], last[2], false);
    }).catch((err) => { box.remove(); console.info('3D replay is not available here:', err.message); });
    return stage;
  }
  window.Stage = { create };
})();
