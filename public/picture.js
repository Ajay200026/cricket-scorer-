/* Draws a picture of the score or the points table, ready for a WhatsApp group or status. */
(function () {
  'use strict';
  const E = window.CricketEngine, Stats = window.Stats, W = 1080, H = 1350, M = 64;
  const COND = '"Barlow Condensed","Arial Narrow",sans-serif', TEXT = 'Barlow,system-ui,sans-serif';

  async function sheet(color) {
    await Promise.all([document.fonts.load(`700 40px ${COND}`), document.fonts.load(`400 30px ${TEXT}`), document.fonts.load(`600 30px ${TEXT}`)]);
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = W; c.height = H;
    g.fillStyle = '#0a1219'; g.fillRect(0, 0, W, H);
    g.fillStyle = color; g.fillRect(0, 0, W, 330); g.fillStyle = 'rgba(4,9,13,.42)'; g.beginPath(); g.moveTo(760, 0); g.lineTo(W, 0); g.lineTo(W, 330); g.lineTo(610, 330); g.fill();
    // text, made smaller until it fits
    const say = (text, x, y, size, o = {}) => { const { max = W - 2 * M, face = COND, weight = 700, color: k = '#fff', align = 'left' } = o; let s = size; do { g.font = `${weight} ${s}px ${face}`; s -= 2; } while (g.measureText(text).width > max && s > 18); g.fillStyle = k; g.textAlign = align; g.fillText(text, x, y, max); };
    const logo = await new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.crossOrigin = 'anonymous'; i.src = `${window.desktop ? window.desktop.url : ''}/logo.png`; });
    if (logo) g.drawImage(logo, M, H - 112, 76, 76);
    say('Scored with Cricket Scorer', M + (logo ? 96 : 0), H - 62, 30, { face: TEXT, weight: 400, color: '#a5b7bf' });
    return { c, g, say };
  }
  const box = (g, x, y, w, h, color) => { g.fillStyle = color; g.beginPath(); g.roundRect(x, y, w, h, 22); g.fill(); };

  async function match(st) {
    const main = st.innings.filter((i) => !i.sup), win = st.result && st.result.winner, last = main[main.length - 1];
    const { c, g, say } = await sheet(E.COLORS[st.setup.teams[win == null ? last.batting : win].color]);
    say([st.setup.title, st.setup.venue].filter(Boolean).join(', ') || E.kind(st.setup), M, 92, 32, { face: TEXT, weight: 600 });
    say(st.setup.teams.map((t) => t.name).join(' vs '), M, 178, 74); say(E.statusLine(st), M, 262, 46, { face: TEXT, weight: 600 });
    const k4 = main.length, two = k4 > 1, h = !two ? 560 : (734 - 22 * (k4 - 1)) / k4; // up to four innings
    const at = k4 > 2 ? { bar: 20, name: 62, size: 46, runs: 66, line: k4 === 3 ? 128 : 126, step: 54 } : { bar: 34, name: 84, size: 58, runs: 88, line: 168, step: 62 };
    main.forEach((inn, k) => {
      const y = 366 + k * (h + 22), n = [6, 3, 2, 1][k4 - 1], name = (t, id) => E.playerName(st, t, id);
      box(g, M - 24, y, W - 2 * M + 48, h, '#13212a'); g.fillStyle = E.COLORS[st.setup.teams[inn.batting].color]; g.fillRect(M, y + at.bar, 12, at.size + 4);
      say(E.innName(st, inn), M + 34, y + at.name, at.size, { max: 500 }); say(E.total(inn), W - M - 190, y + at.name + 6, at.runs, { align: 'right', max: 240 }); say(`(${E.oversText(inn.balls)} ov)`, W - M, y + at.name + 4, 40, { align: 'right', max: 170, color: '#a5b7bf' });
      const line = (x, i, who, what) => { const yy = y + at.line + i * at.step; say(who, x, yy, 34, { face: TEXT, weight: 400, max: 270 }); say(what, x + 430, yy, 42, { align: 'right', max: 150 }); };
      inn.batters.slice().sort((a, b) => b.runs - a.runs || a.balls - b.balls).slice(0, n).forEach((b, i) => line(M, i, name(inn.batting, b.id), `${b.runs}${b.status === 'out' ? '' : '*'} (${b.balls})`));
      inn.bowlers.slice().sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, n).forEach((b, i) => line(M + 522, i, name(inn.bowling, b.id), `${b.wickets}/${b.runs} (${E.oversText(b.balls)})`));
    });
    const p = st.phase === 'done' && Stats.best(st);
    if (p) { say('Best player', M, 1176, 30, { face: TEXT, weight: 600, color: '#ffd166' }); say(`${p.name}${Stats.did(p) ? `, ${Stats.did(p)}` : ''}`, M, 1222, 44); }
    return c;
  }

  async function table(cup, v) {
    const lead = v.champion !== null ? v.champion : v.rows[0].team, { c, g, say } = await sheet(E.COLORS[cup.teams[lead].color]);
    say(cup.name, M, 160, 92); say(window.Cup.headline(cup, v), M, 246, 44, { face: TEXT, weight: 600 });
    const n = v.rows.length, h = Math.min(92, 740 / n), size = Math.min(46, h * 0.62), cols = [['P', 560], ['W', 640], ['L', 720], ['NRR', 890], ['Pts', W - M]];
    box(g, M - 24, 366, W - 2 * M + 48, 92 + n * h + 14, '#13212a');
    cols.forEach(([t, x]) => say(t, x, 424, 32, { face: TEXT, weight: 600, align: 'right', color: '#a5b7bf', max: 120 }));
    v.rows.forEach((r, i) => {
      const y = 450 + i * h + h * 0.68;
      if (i) { g.fillStyle = '#2a3f4b'; g.fillRect(M, 450 + i * h, W - 2 * M, 2); }
      say(String(i + 1), M, y, size, { color: '#a5b7bf' }); g.fillStyle = E.COLORS[cup.teams[r.team].color]; g.fillRect(M + 48, y - size * 0.62, size * 0.6, size * 0.6);
      say(cup.teams[r.team].name, M + 60 + size * 0.6, y, size, { max: 330 });
      [r.p, r.w, r.l, r.p ? window.Cup.nrrText(r.nrr) : '-', r.pts].forEach((t, k) => say(String(t), cols[k][1], y, size, { align: 'right', max: 160, color: k === 4 ? '#ffd166' : '#fff' }));
    });
    return c;
  }

  let dlg = null;
  async function open(make, name) {
    const { el } = window.Board, c = await make(), blob = await new Promise((ok) => c.toBlob(ok, 'image/png')), file = `${name}.png`;
    if (!dlg) document.body.append(dlg = el('dialog', { class: 'shot' }));
    c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Preview of the picture');
    const save = () => { const a = el('a', { href: URL.createObjectURL(blob), download: file }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
    const copy = window.ClipboardItem && navigator.clipboard && navigator.clipboard.write && el('button', { on: { click: async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]); copy.textContent = 'Copied'; } catch { copy.textContent = 'Copy failed'; } setTimeout(() => { copy.textContent = 'Copy picture'; }, 1500); } } }, 'Copy picture');
    const f = new File([blob], file, { type: 'image/png' }), can = navigator.canShare && navigator.canShare({ files: [f] });
    dlg.replaceChildren(c, el('div', { class: 'row' }, can && el('button', { class: 'wa', on: { click: () => navigator.share({ files: [f] }).catch(() => {}) } }, 'Share'), el('button', { class: 'primary', on: { click: save } }, 'Save picture'), copy, el('button', { on: { click: () => dlg.close() } }, 'Close')),
      el('p', { class: 'small muted' }, copy ? 'Copy it and paste it in WhatsApp, or save it and send the file.' : 'Save it, then send it in WhatsApp.'));
    dlg.showModal();
  }
  window.Picture = { match, table, open };
})();
