/* Player figures, worked out from the scored matches. No dependencies; runs in Node and in the browser.
 * Super overs do not count in a player's figures, as in the official records. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.Stats = factory(root.CricketEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  /* Points for all-round value. Shown to people as it is written here. */
  const POINTS = 'Each run is 1 point, with 1 more for a four and 2 more for a six. A fifty adds 10 and a hundred 20. A wicket is 20, a maiden over 8. Three wickets add 10 and five add 20. A catch or run out is 8, a stumping 10.';
  function points(p) {
    const b = p.bat, w = p.bowl;
    return (b ? b.r + b.f + b.s * 2 + (b.r >= 100 ? 20 : b.r >= 50 ? 10 : 0) : 0) + (w ? w.w * 20 + w.m * 8 + (w.w >= 5 ? 20 : w.w >= 3 ? 10 : 0) : 0) + (p.ct + p.ro) * 8 + p.st * 10;
  }

  /* Everyone who batted, bowled or took a catch in one match, and everyone else in the two sides. */
  function match(m) {
    const st = m.innings ? m : E.replay(m), out = [];
    st.setup.teams.forEach((t, team) => t.players.forEach((name, id) => {
      const p = { team, side: t.name, vs: st.setup.teams[1 - team].name, name, bat: null, bowl: null, ct: 0, st: 0, ro: 0 };
      for (const inn of st.innings) {
        if (inn.sup) continue;
        if (inn.batting === team) {
          const b = inn.batters.find((x) => x.id === id);
          if (b) p.bat = { r: b.runs, b: b.balls, f: b.fours, s: b.sixes, out: b.status === 'out' };
        } else {
          const w = inn.bowlers.find((x) => x.id === id);
          if (w) p.bowl = { b: w.balls, r: w.runs, w: w.wickets, m: w.maidens };
          for (const b of inn.batters) if (b.status === 'out' && b.fielder === id) p[b.kind === 'caught' ? 'ct' : b.kind === 'stumped' ? 'st' : 'ro'] += 1;
        }
      }
      p.pts = points(p); out.push(p);
    }));
    return out;
  }
  // The most points in the match, from the winning side when there is a winner
  function best(m) {
    const st = m.innings ? m : E.replay(m), w = st.result && st.result.winner;
    if (!st.innings.length) return null;
    const list = match(st).filter((p) => p.pts > 0 && (w == null || p.team === w)).sort((a, b) => b.pts - a.pts);
    return list[0] || null;
  }

  /* list: [{ label, players: match(...) }]. A player is recognised by team and name. */
  function total(list) {
    const all = new Map();
    for (const { label, players } of list) for (const p of players) {
      const key = `${p.side.toLowerCase()}|${p.name.toLowerCase()}`;
      if (!all.has(key)) all.set(key, { side: p.side, name: p.name, m: 0, inn: 0, no: 0, r: 0, b: 0, f: 0, s: 0, hs: -1, hsNo: false, fifty: 0, hundred: 0, bi: 0, bb: 0, br: 0, w: 0, md: 0, bw: -1, bwr: 0, ct: 0, st: 0, ro: 0, pts: 0, games: [] });
      const t = all.get(key);
      t.m += 1; t.ct += p.ct; t.st += p.st; t.ro += p.ro; t.pts += p.pts;
      if (p.bat) {
        const b = p.bat; t.inn += 1; t.r += b.r; t.b += b.b; t.f += b.f; t.s += b.s; if (!b.out) t.no += 1;
        if (b.r >= 100) t.hundred += 1; else if (b.r >= 50) t.fifty += 1;
        if (b.r > t.hs || (b.r === t.hs && !b.out)) { t.hs = b.r; t.hsNo = !b.out; }
      }
      if (p.bowl) {
        const w = p.bowl; t.bi += 1; t.bb += w.b; t.br += w.r; t.w += w.w; t.md += w.m;
        if (w.w > t.bw || (w.w === t.bw && w.r < t.bwr)) { t.bw = w.w; t.bwr = w.r; }
      }
      t.games.push({ label, vs: p.vs, bat: p.bat, bowl: p.bowl, pts: p.pts });
    }
    return [...all.values()];
  }
  /* Everyone in a tournament. view: Cup.view(...); get: match id -> match(...) or null */
  function cup(c, view, get) {
    const side = (x, team) => c.teams[team === 0 ? x.a : x.b].name;
    return total([...view.games, ...view.finals].filter((x) => x.match && x.dig).map((x) => ({ label: x.label, players: (get(x.match) || []).map((p) => ({ ...p, side: side(x, p.team), vs: side(x, 1 - p.team) })) })));
  }
  const avg = (t) => (t.inn - t.no > 0 ? (t.r / (t.inn - t.no)).toFixed(1) : '-');
  const sr = (t) => (t.b ? ((t.r * 100) / t.b).toFixed(1) : '-');
  const econ = (t) => (t.bb ? ((t.br * 6) / t.bb).toFixed(2) : '-');
  const high = (t) => (t.hs < 0 ? '-' : `${t.hs}${t.hsNo ? '*' : ''}`);
  const fig = (t) => (t.bw < 0 ? '-' : `${t.bw}/${t.bwr}`);

  // key: [title, who is listed, order, [column, value]..., note]
  const BOARDS = {
    runs: ['Most runs', (t) => t.r > 0, (a, b) => b.r - a.r || a.b - b.b, [['Inns', (t) => t.inn], ['Avg', avg], ['SR', sr], ['Best', high], ['Runs', (t) => t.r]]],
    wickets: ['Most wickets', (t) => t.w > 0, (a, b) => b.w - a.w || a.br * b.bb - b.br * a.bb, [['Overs', (t) => E.oversText(t.bb)], ['Econ', econ], ['Best', fig], ['Wkts', (t) => t.w]]],
    points: ['Best all round', (t) => t.pts > 0, (a, b) => b.pts - a.pts, [['Runs', (t) => t.r], ['Wkts', (t) => t.w], ['Fielding', (t) => t.ct + t.st + t.ro], ['Points', (t) => t.pts]], POINTS],
    sixes: ['Most sixes', (t) => t.s > 0, (a, b) => b.s - a.s || b.f - a.f, [['Inns', (t) => t.inn], ['Fours', (t) => t.f], ['Sixes', (t) => t.s]]],
    strike: ['Strike rate', (t) => t.b >= 20, (a, b) => b.r / b.b - a.r / a.b, [['Runs', (t) => t.r], ['Balls', (t) => t.b], ['SR', sr]], 'For batters who have faced at least 20 balls.'],
    economy: ['Economy', (t) => t.bb >= 12, (a, b) => a.br / a.bb - b.br / b.bb, [['Overs', (t) => E.oversText(t.bb)], ['Runs', (t) => t.br], ['Econ', econ]], 'For bowlers who have bowled at least 2 overs.'],
    fielding: ['Fielding', (t) => t.ct + t.st + t.ro > 0, (a, b) => b.ct + b.st + b.ro - a.ct - a.st - a.ro, [['Catches', (t) => t.ct], ['Stumpings', (t) => t.st], ['Run outs', (t) => t.ro]], 'Counts the dismissals where the scorer recorded the fielder.'],
  };
  const board = (players, key) => players.filter(BOARDS[key][1]).sort((a, b) => BOARDS[key][2](a, b) || a.name.localeCompare(b.name));

  /* Numbers for one innings, from the recorded balls. */
  function innings(inn) {
    const balls = inn.overs.flatMap((o) => o.balls), legal = balls.filter((b) => b.legal), x = inn.extras;
    return {
      fours: balls.filter((b) => b.boundary === 4).length, sixes: balls.filter((b) => b.boundary === 6).length,
      dots: balls.length ? Math.round((legal.filter((b) => b.runs === 0).length * 100) / Math.max(1, legal.length)) : 0,
      extras: x.wide + x.noball + x.bye + x.legbye + x.penalty,
      best: inn.overs.reduce((m, o) => Math.max(m, o.runs), 0),
      projected: !inn.closed && inn.target === null && !inn.sup && inn.balls >= 6 ? Math.round((inn.runs * inn.limit) / inn.balls) : null,
      stands: [...inn.stands, ...(!inn.closed && (inn.partnership.balls || inn.partnership.runs) ? [{ ...inn.partnership, pair: [inn.strike, inn.nonStrike].filter((q) => q !== null), wicket: inn.wickets + 1, unbroken: true }] : [])],
    };
  }
  return { match, best, total, cup, board, innings, points, avg, sr, econ, high, fig, BOARDS, POINTS };
});
