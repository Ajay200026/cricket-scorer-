/* Scoreboard drawing (shared with the scoring page) and the live public view. */
(function () {
  'use strict';
  const E = window.CricketEngine, Stats = window.Stats;
  const SVG = 'http://www.w3.org/2000/svg';

  function build(n, attrs, kids) { // text is always added as text, never as HTML
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
      else if (k === 'style') for (const [p, x] of Object.entries(v)) n.style.setProperty(p, x);
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat(2).filter((x) => x != null && x !== false));
    return n;
  }
  const el = (tag, attrs, ...kids) => build(document.createElement(tag), attrs, kids);
  const sv = (tag, attrs, ...kids) => build(document.createElementNS(SVG, tag), attrs, kids);
  const ballEl = (b) => el('span', { class: `ball${b.wicket ? ' wkt' : b.boundary === 4 ? ' four' : b.boundary === 6 ? ' six' : ''}` }, b.label);
  const last = (a) => a[a.length - 1];
  const teamColor = (st, t) => E.COLORS[st.setup.teams[t].color];
  const lastBall = (st) => { for (let i = st.innings.length - 1; i >= 0; i--) { const o = last(st.innings[i].overs); if (o) return { inn: st.innings[i], ball: last(o.balls) }; } return null; };

  function board(st, corner, bump) {
    const inn = last(st.innings);
    const names = st.setup.teams.map((t) => t.name).join(' vs ');
    const box = el('section', { class: `board${bump ? ' bump' : ''}`, 'aria-label': 'Score', style: { '--team': teamColor(st, inn ? inn.batting : st.setup.battingFirst) } },
      el('div', { class: 'top' }, el('span', {}, [st.setup.title || names, st.setup.venue].filter(Boolean).join(', ')), corner));
    if (!inn) {
      box.append(el('p', { class: 'team' }, names), el('p', { class: 'status' }, E.statusLine(st)), el('p', { class: 'rates' }, E.kind(st.setup)));
      return box;
    }
    box.append(el('p', { class: 'team' }, E.innName(st, inn)),
      el('p', { class: 'score' }, el('b', {}, `${inn.runs}/${inn.wickets}`), el('span', {}, `${E.oversOf(inn)}${inn.closed === 'declared' ? ', declared' : ''}`)),
      el('p', { class: 'status' }, E.statusLine(st)));
    const bits = [`Run rate ${E.rate(inn.runs, inn.balls)}`], c = E.chase(st), test = E.isTest(st);
    if (test && !st.result) bits.unshift(`Day ${st.day}`);
    if (st.par !== null && (st.dls || st.pause === 'rain')) bits.push(`D/L par score now ${st.par}`);
    if (c && c.rate) bits.push(`needed ${c.rate}`);
    const n = st.innings.length, heading = Stats.innings(inn).projected;
    if (heading !== null) bits.push(`heading for ${heading}`);
    if (!test && n % 2 === 0) bits.push(E.scoreLine(st, st.innings[n - 2]));
    box.append(el('p', { class: 'rates num' }, bits.join(', ')));
    if (test) box.append(...st.innings.slice(0, -1).map((i) => el('p', { class: 'rates num' }, E.scoreLine(st, i))));
    if (inn.target) box.append(el('div', { class: 'chase', role: 'img', 'aria-label': `${inn.runs} of ${inn.target} runs needed` }, el('i', { style: { width: `${Math.min(100, (inn.runs / inn.target) * 100)}%` } })));
    const over = last(inn.overs);
    if (over && !inn.closed) box.append(el('div', { class: 'over' }, el('small', {}, over.complete ? 'Last over' : 'This over'), over.balls.map(ballEl)));
    return box;
  }

  // The batter on strike is always shown first, so the names change places when the strike does.
  let ends = '';
  function crease(st) {
    const inn = last(st.innings);
    if (!inn || inn.closed) return null;
    const now = `${st.innings.length}:${inn.strike}:${inn.nonStrike}`, moved = now !== ends; ends = now;
    const bat = (id, on) => {
      if (id === null) return el('div', { class: 'bat' }, el('p', { class: 'tag' }, on ? 'On strike' : 'Other end'), el('p', { class: 'nm muted' }, 'New batter coming in'));
      const b = inn.batters.find((x) => x.id === id);
      return el('div', { class: `bat${on ? ' on' : ''}${moved ? ' moved' : ''}` }, el('p', { class: 'tag' }, on ? 'On strike' : 'Other end'), el('p', { class: 'nm' }, E.playerName(st, inn.batting, id)), el('p', { class: 'rn' }, String(b.runs), el('small', {}, ` (${b.balls})`)));
    };
    const id = inn.bowler !== null ? inn.bowler : inn.lastBowler, w = inn.bowlers.find((b) => b.id === id);
    return el('section', { class: 'crease', 'aria-label': 'At the crease' }, bat(inn.strike, true), bat(inn.nonStrike, false),
      w && el('p', { class: 'bowl num' }, el('span', {}, el('span', { class: 'muted' }, inn.bowler === null ? 'Last over by ' : 'Bowling '), E.playerName(st, inn.bowling, id)), el('span', {}, `${w.wickets}/${w.runs} in ${E.oversText(w.balls)} overs`), el('span', { class: 'muted' }, `Partnership ${inn.partnership.runs} (${inn.partnership.balls})`)));
  }
  function swapNote(st) { // shown between overs and until the next over's first ball
    const inn = last(st.innings);
    if (!inn || inn.closed || !last(inn.overs) || !last(inn.overs).complete || inn.strike === null) return null;
    return el('p', { class: 'swapnote', role: 'status' }, `Over ${inn.overs.length} complete. ${E.playerName(st, inn.batting, inn.strike)} is now on strike.`);
  }

  const table = (heads, rows) => el('table', {}, el('thead', {}, el('tr', {}, heads.map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows));
  const row = (first, subline, vals, strong) => el('tr', {}, el('td', {}, first, subline && el('small', {}, subline)), vals.map((v, i) => el('td', { class: i === strong ? 'strong' : null }, String(v))));

  function card(st, inn) {
    const x = inn.extras, total = x.wide + x.noball + x.bye + x.legbye + x.penalty, stands = Stats.innings(inn).stands;
    const yet = inn.sup ? [] : st.setup.teams[inn.batting].players.filter((_, i) => !inn.batters.some((b) => b.id === i));
    return el('section', { class: 'card' }, el('h2', {}, E.scoreLine(st, inn)),
      table(['Batter', 'R', 'B', '4s', '6s', 'SR'], inn.batters.map((b) => row(E.playerName(st, inn.batting, b.id), E.howOut(st, inn, b), [b.runs, b.balls, b.fours, b.sixes, b.balls ? ((b.runs * 100) / b.balls).toFixed(0) : '-'], 0))),
      el('p', { class: 'small' }, `Extras ${total}: wides ${x.wide}, no-balls ${x.noball}, byes ${x.bye}, leg byes ${x.legbye}${x.penalty ? `, penalty ${x.penalty}` : ''}`),
      yet.length > 0 && el('p', { class: 'small muted' }, `${inn.closed ? 'Did not bat' : 'Yet to bat'}: ${yet.join(', ')}`),
      el('h3', {}, 'Bowling'),
      table(['Bowler', 'O', 'M', 'R', 'W', 'Econ'], inn.bowlers.map((b) => row(E.playerName(st, inn.bowling, b.id), null, [E.oversText(b.balls), b.maidens, b.runs, b.wickets, E.rate(b.runs, b.balls)], 3))),
      inn.fow.length > 0 && el('h3', {}, 'Fall of wickets'),
      inn.fow.length > 0 && el('p', { class: 'small' }, inn.fow.map((f) => `${f.wicket}-${f.runs} (${E.playerName(st, inn.batting, f.batter)}, ${f.over})`).join(', ')),
      stands.length > 0 && el('h3', {}, 'Partnerships'),
      stands.length > 0 && table(['Batters', 'R', 'B'], stands.map((s) => row(s.pair.map((i) => E.playerName(st, inn.batting, i)).join(' and '), `Wicket ${s.wicket}${s.unbroken ? ', not broken' : ''}`, [s.runs, s.balls], 0))));
  }

  function report(st, inn, onEdit, limit, more) {
    const big = new Map(); for (const m of Stats.milestones(st)) big.set(m.b, [...(big.get(m.b) || []), m.text]);
    const list = inn.overs.map((o, i) => ({ o, i })).reverse().slice(0, limit || undefined);
    return el('section', { class: 'card' }, el('h2', {}, onEdit ? 'Ball by ball' : `${E.innName(st, inn)}, ball by ball`),
      list.length ? list.map(({ o, i }) => {
        const e = last(o.balls);
        return el('div', { class: 'ovr' },
          el('p', { class: 'sum num' }, el('strong', {}, `Over ${i + 1}`), el('span', {}, E.playerName(st, inn.bowling, o.bowler)), el('span', {}, `${o.runs} run${o.runs === 1 ? '' : 's'}${o.balls.some((b) => b.wicket) ? `, ${o.balls.filter((b) => b.wicket).length} wkt` : ''}`), el('span', {}, `${e.score}/${e.wickets}`)),
          el('ul', {}, o.balls.slice().reverse().map((b) => {
            const d = E.describe(st, inn, b);
            return el('li', { class: onEdit && !b.wicket ? 'edit' : null }, el('span', { class: 'at num' }, b.at), ballEl(b), el('div', {}, el('strong', {}, `${d.who}: `), `${d.result}.`, d.detail && el('div', { class: 'muted' }, d.detail), big.has(b) && el('div', { class: 'big' }, `${big.get(b).join('. ')}.`)),
              onEdit && !b.wicket && el('button', { 'aria-label': `Correct ball ${b.at}`, on: { click: () => onEdit(b) } }, 'Correct'));
          })));
      }) : el('p', { class: 'muted' }, 'No balls bowled yet.'), more && limit < inn.overs.length && el('button', { on: { click: more } }, `Show all ${inn.overs.length} overs`));
  }

  /* Only the fours, sixes or wickets, newest first */
  const MOMENTS = { four: ['Fours', (b) => b.boundary === 4], six: ['Sixes', (b) => b.boundary === 6], wicket: ['Wickets', (b) => !!b.wicket] };
  function moments(st, key) {
    const list = st.innings.flatMap((inn) => inn.overs.flatMap((o) => o.balls).filter(MOMENTS[key][1]).map((b) => ({ inn, b }))).reverse();
    return el('section', { class: 'card' }, el('h2', {}, `${MOMENTS[key][0]}: ${list.length}`), list.length ? el('div', { class: 'ovr' }, el('ul', {}, list.map(({ inn, b }) => {
      const d = E.describe(st, inn, b);
      return el('li', {}, el('span', { class: 'at num' }, b.at), ballEl(b), el('div', {}, el('strong', {}, `${d.who}: `), `${d.result}.`, el('div', { class: 'muted' }, [`${E.innName(st, inn)} ${b.score}/${b.wickets}`, d.detail].filter(Boolean).join('. '))));
    }))) : el('p', { class: 'muted' }, 'None yet in this match.'));
  }

  function best(st) {
    const p = st.phase === 'done' && Stats.best(st);
    if (!p) return null;
    return el('section', { class: 'card bestman', style: { '--team': teamColor(st, p.team) } }, el('h2', {}, 'Best player'), el('p', { class: 'nm' }, p.name), el('p', {}, `${p.side}. ${Stats.did(p) || 'Chosen by the scorer'}`), !st.best && el('details', { class: 'small muted' }, el('summary', {}, `${p.pts} points. How it works`), Stats.POINTS));
  }
  function numbers(st) {
    const main = st.innings.filter((i) => !i.sup && i.overs.length);
    if (!main.length) return null;
    const part = (list) => {
      const s = list.map((i) => Stats.innings(i)), line = (t, f) => el('tr', {}, el('td', {}, t), s.map((x) => el('td', { class: 'strong' }, String(f(x)))));
      return el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, ''), list.map((i) => el('th', { scope: 'col' }, st.setup.teams[i.batting].name)))),
        el('tbody', {}, line('Fours', (x) => x.fours), line('Sixes', (x) => x.sixes), line('Dot balls', (x) => `${x.dots}%`), line('Extras', (x) => x.extras), line('Best over', (x) => `${x.best} runs`), line('Best partnership', (x) => Math.max(0, ...x.stands.map((q) => q.runs)))));
    };
    const second = main.filter((i) => i.no === 2);
    return el('section', { class: 'card' }, el('h2', {}, 'Match numbers'), second.length > 0 && el('h3', {}, 'First innings'), part(main.filter((i) => i.no === 1)), second.length > 0 && el('h3', {}, 'Second innings'), second.length > 0 && part(second));
  }
  function duels(st) {
    return st.innings.filter((i) => !i.sup && i.overs.length).map((inn) => el('section', { class: 'card' }, el('h2', {}, `${E.innName(st, inn)}: batter against bowler`),
      table(['Batter and bowler', 'R', 'B', '4s', '6s'], Stats.matchups(inn).slice(0, 12).map((m) => row(E.playerName(st, inn.batting, m.bat), `against ${E.playerName(st, inn.bowling, m.bowl)}${m.out ? ', out' : ''}`, [m.r, m.b, m.f, m.s], 0)))));
  }
  function facts(st) {
    const s = st.setup, t = s.toss, list = [['Match', s.title], ['Ground', s.venue], ['Umpires', s.umpires], ['Toss', t && `${s.teams[t.winner].name}, chose to ${t.decision}`], ['Match type', E.isTest(st) ? E.kind(s) : null], ['Overs', E.isTest(st) ? (s.overs ? `${s.overs} for each innings` : null) : `${s.overs} a side${st.revised ? `, reduced during the match${st.dls ? ' (D/L method)' : ''}` : ''}`]].filter(([, v]) => v);
    return el('section', { class: 'card' }, el('h2', {}, 'Match details'), el('ul', { class: 'squad' }, list.map(([k, v]) => el('li', {}, el('span', { class: 'muted' }, k), el('span', {}, v)))));
  }
  const picture = (make, name) => el('div', { class: 'row' }, el('button', { on: { click: () => window.Picture.open(make, name) } }, 'Make a picture to share'));
  function squads(st) {
    const p = Stats.match(st);
    return st.setup.teams.map((t, k) => el('section', { class: 'card' }, el('h2', {}, t.name), el('ul', { class: 'squad' }, p.filter((x) => x.team === k).map((x) => el('li', {}, el('span', {}, x.name), el('span', { class: 'muted num' }, [Stats.batText(x), Stats.bowlText(x)].filter(Boolean).join(', ')))))));
  }

  /* ---- Charts ---- */
  const nice = (max) => { const s = [1, 2, 5, 10, 20, 25, 50, 100, 200].find((x) => max / x <= 4) || 500; return { step: s, top: Math.max(s, Math.ceil(max / s) * s) }; };
  function plot(draw, label) {
    const tip = el('div', { class: 'tip', hidden: true }), svg = sv('svg', { viewBox: `0 0 ${VW} 260`, role: 'img', 'aria-label': label });
    const box = el('div', { class: 'chart' }, svg, tip);
    draw(svg, (x, y, text) => { if (text == null) { tip.hidden = true; return; } tip.textContent = text; tip.hidden = false; const half = tip.offsetWidth / 2, w = box.clientWidth; tip.style.left = `${Math.min(w - half, Math.max(half, (x / VW) * w))}px`; tip.style.top = `${(y / 260) * svg.clientHeight}px`; });
    return box;
  }
  const VW = window.innerWidth < 600 ? 350 : 640, L = 36, RT = VW - 12, TOP = 24, BOT = 220; // drawn near actual size so labels stay readable
  function axes(svg, y, overs) {
    for (let v = 0; v <= y.top; v += y.step) { const py = BOT - (v / y.top) * (BOT - TOP); svg.append(sv('line', { x1: L, x2: RT, y1: py, y2: py, stroke: '#2a3f4b' }), sv('text', { x: L - 8, y: py + 4, 'text-anchor': 'end' }, String(v))); }
    svg.append(sv('text', { x: (L + RT) / 2, y: 257, 'text-anchor': 'middle' }, 'Overs'));
    const step = Math.max(1, Math.ceil(overs / (VW < 600 ? 6 : 10))); return (i) => i % step === 0;
  }
  const S = ['var(--s1)', 'var(--s2)'], tint = (st, inn) => S[inn.batting === st.innings[0].batting ? 0 : 1]; // one colour for each team; a second innings is dashed
  const span = (st) => st.setup.overs || Math.max(10, ...st.innings.map((i) => i.overs.length)); // overs along the bottom of a chart
  function bars(st, k) {
    const inn = st.innings[k], n = span(st), y = nice(Math.max(4, ...inn.overs.map((o) => o.runs)));
    return plot((svg, tip) => {
      const show = axes(svg, y, n), band = (RT - L) / n, w = Math.max(1, Math.min(24, band - (band > 5 ? 2 : 0.5)));
      const max = Math.max(...inn.overs.map((o) => o.runs));
      for (let i = 1; i <= n; i++) if (show(i)) svg.append(sv('text', { x: L + band * (i - 0.5), y: 238, 'text-anchor': 'middle' }, String(i)));
      let labelled = false;
      inn.overs.forEach((o, i) => {
        const cx = L + band * (i + 0.5), h = (o.runs / y.top) * (BOT - TOP), r = Math.min(4, h, w / 2), x = cx - w / 2, wk = o.balls.filter((b) => b.wicket).length;
        if (h) svg.append(sv('path', { fill: tint(st, inn), d: `M${x} ${BOT}V${BOT - h + r}Q${x} ${BOT - h} ${x + r} ${BOT - h}H${x + w - r}Q${x + w} ${BOT - h} ${x + w} ${BOT - h + r}V${BOT}Z` }));
        for (let q = 0; q < wk; q++) svg.append(sv('circle', { cx, cy: BOT - h - 9 - q * 13, r: 5, fill: '#fff' }));
        if (o.runs === max && !labelled && max) { labelled = true; svg.append(sv('text', { class: 'lab', x: cx, y: BOT - h - 8 - wk * 13, 'text-anchor': 'middle' }, String(o.runs))); }
        const text = `Over ${i + 1}: ${o.runs} run${o.runs === 1 ? '' : 's'}${wk ? `, ${wk} wicket${wk > 1 ? 's' : ''}` : ''}`;
        svg.append(sv('rect', { x: L + band * i, y: TOP, width: band, height: BOT - TOP, fill: 'transparent', on: { pointerenter: () => tip(cx, BOT - h, text), pointerdown: () => tip(cx, BOT - h, text), pointerleave: () => tip() } }));
      });
    }, `Runs in each over for ${E.innName(st, inn)}. Every over is listed in the ball by ball report.`);
  }
  function worm(st) {
    const main = st.innings.filter((i) => !i.sup), n = span(st), y = nice(Math.max(10, ...main.map((i) => i.runs)));
    const sets = main.map((inn) => { let r = 0; const pts = [[0, 0]]; inn.overs.forEach((o, i) => { r += o.runs; pts.push([o.complete ? i + 1 : inn.balls / 6, r]); }); return pts; });
    const X = (o) => L + (o / n) * (RT - L), Y = (r) => BOT - (r / y.top) * (BOT - TOP);
    return plot((svg, tip) => {
      const show = axes(svg, y, n);
      for (let i = 0; i <= n; i++) if (show(i)) svg.append(sv('text', { x: X(i), y: 238, 'text-anchor': 'middle' }, String(i)));
      const cur = sv('line', { y1: TOP, y2: BOT, stroke: '#a5b7bf', visibility: 'hidden' }); svg.append(cur);
      sets.forEach((p, k) => { const e = last(p); svg.append(sv('polyline', { fill: 'none', stroke: tint(st, main[k]), 'stroke-dasharray': main[k].no === 2 ? '7 5' : null, 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', points: p.map((q) => `${X(q[0])},${Y(q[1])}`).join(' ') }), sv('circle', { cx: X(e[0]), cy: Y(e[1]), r: 5, fill: tint(st, main[k]), stroke: '#13212a', 'stroke-width': 2 })); });
      const move = (ev) => {
        const b = svg.getBoundingClientRect(), o = Math.round(Math.min(n, Math.max(0, (((ev.clientX - b.left) / b.width) * VW - L) / (RT - L) * n)));
        const text = sets.map((p, k) => (p[o] && p[o][0] === o ? `${E.innName(st, main[k])} ${p[o][1]}` : null)).filter(Boolean).join(', ');
        cur.setAttribute('x1', X(o)); cur.setAttribute('x2', X(o)); cur.setAttribute('visibility', text ? 'visible' : 'hidden'); tip(X(o), 60, text ? `After ${o}: ${text}` : null);
      };
      svg.append(sv('rect', { x: L, y: TOP, width: RT - L, height: BOT - TOP, fill: 'transparent', on: { pointermove: move, pointerdown: move, pointerleave: () => { cur.setAttribute('visibility', 'hidden'); tip(); } } }));
    }, 'Total runs after each over for both teams. The same totals are in the ball by ball report.');
  }
  function groundSvg(kids, attrs) {
    return sv('svg', { viewBox: '-106 -106 212 212', ...attrs }, sv('circle', { r: 104, fill: '#0c2417' }), sv('circle', { r: 100, fill: '#1c5a34', stroke: '#f3f6ee', 'stroke-width': 1.5 }), sv('circle', { r: 46, fill: 'none', stroke: '#8fbf9f', 'stroke-width': 0.8 }), sv('rect', { x: -4, y: -17, width: 8, height: 34, fill: '#b99f6d' }), kids);
  }
  function wheel(st, inn) {
    const hits = inn.overs.flatMap((o) => o.balls).filter((b) => b.info && b.info.spot && !b.kind && (!b.extra || b.extra === 'noball') && b.ran > 0);
    if (!hits.length) return null;
    const style = (b) => (b.boundary === 6 ? ['#ffd166', 2.6] : b.boundary === 4 ? ['#ffffff', 2.2] : ['#9ac7ab', 1.3]);
    return el('div', {}, el('h3', {}, `Where the runs went: ${E.innName(st, inn)}`),
      el('p', { class: 'legend small' }, [['#ffd166', 'Sixes'], ['#ffffff', 'Fours'], ['#9ac7ab', '1 to 3 runs']].map(([c, t]) => el('span', {}, el('i', { style: { background: c } }), t))),
      el('div', { class: 'wheel' }, groundSvg(hits.map((b) => { const [c, w] = style(b); return sv('line', { x1: 0, y1: -15, x2: b.info.spot[0], y2: b.info.spot[1], stroke: c, 'stroke-width': w, 'stroke-linecap': 'round' }, sv('title', {}, `${b.at}: ${E.playerName(st, inn.batting, b.striker)}, ${b.label}`)); }), { role: 'img', 'aria-label': `${hits.length} scoring shots drawn from the batter to where the ball went` })),
      el('p', { class: 'small muted' }, `Seen from above, with the bowler at the bottom. Shows the ${hits.length} scoring shot${hits.length === 1 ? '' : 's'} the scorer marked.`));
  }
  function charts(st) {
    const played = st.innings.filter((i) => i.overs.length && !i.sup);
    if (!played.length) return el('section', { class: 'card' }, el('p', { class: 'muted' }, 'Charts appear after the first ball.'));
    return el('section', { class: 'card' }, el('h2', {}, 'Total runs by over'),
      el('p', { class: 'legend small' }, st.innings.filter((i) => !i.sup).map((i) => el('span', {}, el('i', { style: { background: i.no === 2 ? `repeating-linear-gradient(90deg, ${tint(st, i)} 0 4px, transparent 4px 7px)` : tint(st, i) } }), E.innName(st, i)))), worm(st),
      played.map((i) => el('div', {}, el('h3', {}, `Runs in each over: ${E.innName(st, i)}`), i.fow.length > 0 && el('p', { class: 'small muted' }, 'A white dot is a wicket.'), bars(st, st.innings.indexOf(i)), wheel(st, i))));
  }

  window.Board = { el, sv, board, crease, swapNote, card, report, best, picture, groundSvg, lastBall };

  const view = document.getElementById('view');
  const m = location.pathname.match(/^\/m\/([a-z0-9]{10})$/);
  if (!view || !m) return; // the scoring page uses only the drawing functions

  /* ---- Live page ---- */
  const $ = (id) => document.getElementById(id), api = `/api/matches/${m[1]}`;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let data = null, connected = false, source = null, tab = 'live', only = 'all', every = false, stage = null, seen = { count: -1, id: '', score: '' };
  $('replay').addEventListener('click', () => stage && stage.replay());

  function drawStage(st) {
    const lb = lastBall(st);
    $('stage').hidden = !lb;
    if (!lb) { seen.count = 0; seen.id = ''; return; }
    if (!stage) stage = window.Stage.create(document.querySelector('#stage .view'), still);
    window.__stage = stage;
    const count = st.innings.reduce((n, i) => n + i.overs.reduce((k, o) => k + o.balls.length, 0), 0), id = JSON.stringify(lb.ball);
    if (id === seen.id && count === seen.count) return;
    const d = E.describe(st, lb.inn, lb.ball);
    $('say').replaceChildren(el('strong', {}, `${lb.ball.at}  ${d.who}`), el('span', {}, `${d.result}. ${d.detail}`));
    $('sr').textContent = `${d.who}. ${d.result}. ${E.scoreLine(st, lb.inn)}`;
    stage.show(st, lb.inn, lb.ball, count > seen.count); // an undo shows the earlier ball without playing it
    seen.count = count; seen.id = id;
  }

  function draw() {
    if (!data) return;
    const st = E.replay(data.match), done = st.phase === 'done', inn = last(st.innings);
    const score = inn ? `${st.innings.length}:${inn.runs}/${inn.wickets}` : '';
    $('score').replaceChildren(board(st, el('span', { class: 'conn' }, done ? 'Finished' : connected ? '● Live' : 'Reconnecting…'), seen.score && score !== seen.score));
    seen.score = score;
    drawStage(st);
    const all = st.innings.slice().reverse();
    const panels = {
      live: ['Live', [best(st), swapNote(st), crease(st), inn && report(st, inn, null, 1), inn && picture(() => window.Picture.match(st), 'score')]],
      card: ['Scorecard', [...all.map((i) => card(st, i)), !inn && el('p', { class: 'card muted' }, 'The scorecard appears when the first innings starts.')]],
      balls: ['Ball by ball', [el('div', { class: 'row pickone', role: 'group', 'aria-label': 'Show' }, Object.entries({ all: ['Every ball'], ...MOMENTS }).map(([k, [t]]) => el('button', { 'aria-pressed': String(only === k), on: { click: () => { only = k; draw(); } } }, t))), ...(only === 'all' ? all.map((i) => (every || st.innings.reduce((k, q) => k + q.overs.length, 0) <= 100 ? report(st, i) : report(st, i, null, 20, () => { every = true; draw(); }))) : [moments(st, only)]), inn && el('div', { class: 'row' }, el('button', { on: { click: () => { every = true; draw(); print(); } } }, 'Print or save as PDF'))]],
      charts: ['Stats', [numbers(st), charts(st), ...duels(st)]],
      squads: ['Teams', [facts(st), ...squads(st)]],
    };
    const buttons = Object.entries(panels).map(([k, [t]]) => el('button', { role: 'tab', id: `t-${k}`, 'aria-controls': `p-${k}`, 'aria-selected': String(tab === k), on: { click: () => { tab = k; draw(); $(`t-${k}`).focus({ preventScroll: true }); } } }, t));
    const old = view.querySelector('.tabs'), sx = old ? old.scrollLeft : 0;
    view.replaceChildren(...(data.cup ? [el('a', { class: 'btn cuplink', href: `/t/${data.cup.id}` }, `${data.cup.name}: points table and fixtures`)] : []), el('div', { class: 'tabs', role: 'tablist' }, buttons), ...Object.entries(panels).map(([k, [, kids]]) => el('div', { class: k === 'live' || k === 'charts' || k === 'squads' ? 'panel noprint' : 'panel', id: `p-${k}`, role: 'tabpanel', 'aria-labelledby': `t-${k}`, hidden: tab !== k }, kids)));
    view.querySelector('.tabs').scrollLeft = sx;
    document.title = inn ? `${E.scoreLine(st, inn)} - live score` : st.setup.teams.map((t) => t.name).join(' vs ');
    $('announce').textContent = `Updated ${new Date(data.updated).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. This page updates by itself.`;
  }
  function take(d) { if (data && d.rev < data.rev) return; const fresh = !data || d.rev > data.rev; data = d; if (fresh) draw(); }
  function setConnected(v) { if (connected !== v) { connected = v; draw(); } }
  function missing() { $('score').replaceChildren(el('div', { class: 'card' }, el('h2', {}, 'Match not found'), el('p', {}, 'Check the link, or ask the scorer to send it again.'))); }

  async function refresh() {
    try {
      const r = await fetch(api, { cache: 'no-store' });
      if (r.status === 404) return missing();
      if (r.ok) take(await r.json());
    } catch { /* offline; the next attempt will catch up */ }
  }
  function connect() {
    if (source) source.close();
    source = new EventSource(`${api}/live`);
    source.onopen = () => setConnected(true);
    source.onmessage = (ev) => { take(JSON.parse(ev.data)); setConnected(true); };
    source.onerror = () => setConnected(false);
  }
  refresh(); connect();
  // Backup if live updates are blocked, and a quick catch-up when the phone is unlocked.
  setInterval(() => { if (!connected && !document.hidden) { refresh(); if (source.readyState === EventSource.CLOSED) connect(); } }, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); if (source.readyState !== EventSource.OPEN) connect(); } });
})();
