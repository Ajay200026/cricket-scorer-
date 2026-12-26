/* Tournament rules: fixtures, points table, net run rate and finals. No dependencies; runs in Node and in the browser.
 * A tournament is { name, overs, maxPerBowler, rules, teams, fixtures }. Results are never typed in for matches that
 * were scored: they are read from the matches themselves, so the table always agrees with the scorecards. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.Cup = factory(root.CricketEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  const fail = (msg) => { throw new E.ScoringError(msg); };
  const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  const MAX_TEAMS = 16, MAX_FIXTURES = 300;
  const FINALS = { 0: [], 2: ['final'], 4: ['semi1', 'semi2', 'final'] };
  const STAGE = { semi1: 'Semi-final 1', semi2: 'Semi-final 2', final: 'Final' };

  /* Everyone plays everyone once. The circle method spreads the matches out, so teams get a rest between them. */
  function roundRobin(n) {
    const ring = Array.from({ length: n + (n % 2) }, (_, i) => (i < n ? i : null)), out = [];
    for (let r = 0; r < ring.length - 1; r++) {
      for (let i = 0; i < ring.length / 2; i++) {
        const a = ring[i], b = ring[ring.length - 1 - i];
        if (a !== null && b !== null) out.push(r % 2 ? [b, a] : [a, b]);
      }
      ring.splice(1, 0, ring.pop());
    }
    return out;
  }

  const league = (id, a, b) => ({ id, stage: 'league', a, b, match: null, decided: null, when: '', venue: '' });
  const nextId = (fixtures) => `f${fixtures.reduce((m, f) => Math.max(m, Number(f.id.slice(1)) || 0), 0) + 1}`;
  const knockouts = (n) => FINALS[n].map((stage) => ({ ...league(stage, null, null), stage }));
  function create(d) {
    const pairs = roundRobin(d.teams.length);
    return check({ ...d, fixtures: [...pairs.map(([a, b], i) => league(`f${i + 1}`, a, b)), ...(FINALS[d.rules.finals] ? knockouts(d.rules.finals) : [])] });
  }

  function check(raw) {
    if (!raw || typeof raw !== 'object') fail('Tournament details are missing');
    const name = E.cleanName(raw.name, 'Tournament name', 60);
    if (!Array.isArray(raw.teams) || !isInt(raw.teams.length, 2, MAX_TEAMS)) fail(`A tournament needs 2 to ${MAX_TEAMS} teams`);
    const teams = raw.teams.map((t, i) => E.checkTeam(t, i)), seen = new Set();
    for (const t of teams) { if (seen.has(t.name.toLowerCase())) fail(`Two teams are called "${t.name}"`); seen.add(t.name.toLowerCase()); }
    if (!isInt(raw.overs, 1, 100)) fail('Overs must be between 1 and 100');
    const maxPerBowler = raw.maxPerBowler || 0;
    if (!isInt(maxPerBowler, 0, 100)) fail('Overs per bowler must be between 0 and 100');
    const r = raw.rules || {};
    if (!isInt(r.win, 1, 20) || !isInt(r.draw, 0, 20)) fail('Points must be whole numbers, with at least 1 for a win');
    if (r.draw > r.win) fail('A tie cannot give more points than a win');
    if (!Object.hasOwn(FINALS, r.finals)) fail('Choose how the finals work');
    if (r.finals > teams.length) fail(`${r.finals === 4 ? 'Semi-finals need' : 'A final needs'} at least ${r.finals} teams`);
    if (!Array.isArray(raw.fixtures) || raw.fixtures.length > MAX_FIXTURES) fail('Matches are not valid');
    const ids = new Set(), used = new Set();
    const fixtures = raw.fixtures.map((f) => {
      if (!f || typeof f.id !== 'string' || !/^[a-z0-9]{1,12}$/.test(f.id) || ids.has(f.id)) fail('Matches are not valid');
      ids.add(f.id);
      const ko = f.stage !== 'league';
      if (ko && !FINALS[r.finals].includes(f.stage)) fail('That final is not part of this tournament');
      const open = ko && f.a == null && f.b == null;
      if (!open && (!isInt(f.a, 0, teams.length - 1) || !isInt(f.b, 0, teams.length - 1))) fail('Choose two teams');
      if (!open && f.a === f.b) fail('A team cannot play itself');
      const match = f.match == null ? null : f.match;
      if (match !== null) {
        if (typeof match !== 'string' || !/^[a-z0-9]{10}$/.test(match) || used.has(match) || open) fail('Matches are not valid');
        used.add(match);
      }
      let decided = null;
      if (f.decided) {
        const w = f.decided.winner == null ? null : f.decided.winner;
        if (open || (w !== null && w !== f.a && w !== f.b)) fail('Choose one of the two teams');
        if (ko && w === null) fail('A final needs a winner');
        decided = { winner: w };
      }
      const when = f.when || '';
      if (when && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)) fail('That date is not valid');
      return { id: f.id, stage: f.stage, a: open ? null : f.a, b: open ? null : f.b, match, decided, when, venue: f.venue ? E.cleanName(f.venue, 'Ground', 80) : '' };
    });
    const stages = fixtures.filter((f) => f.stage !== 'league').map((f) => f.stage);
    if (stages.length !== FINALS[r.finals].length || new Set(stages).size !== stages.length) fail('The finals are not complete');
    return { name, overs: raw.overs, maxPerBowler, rules: { win: r.win, draw: r.draw, finals: r.finals }, teams, fixtures };
  }

  /* The few facts about a scored match that a tournament needs. Team 0 is the fixture's first team. */
  function digest(match) {
    const st = E.replay(match), main = st.innings.filter((i) => !i.sup);
    // nr, nb: runs and balls for net run rate. With a revised target the first side counts as having made one run less than it, in the same overs.
    // If rain ended the chase, it counts as having made the par score in the overs the second side faced.
    const par = st.result && st.result.par != null ? st.result.par : null, cut = st.revised && main[1] && main[1].target !== main[0].runs + 1;
    const inns = main.map((i, k) => ({ t: i.batting, r: i.runs, w: i.wickets, b: i.balls, out: i.closed === 'all out', ...(par !== null && !k ? { nr: par, nb: main[1].balls } : cut && !k ? { nr: main[1].target - 1, nb: main[1].limit } : { nr: i.runs, nb: i.closed === 'all out' ? i.limit : i.balls }) }));
    return { done: st.phase === 'done', overs: st.setup.overs, inns, winner: st.result ? st.result.winner : null, tie: !!(st.result && st.result.tie), text: E.statusLine(st) };
  }

  /* Points, then net run rate, then wins. A side that is all out is counted as having faced all its overs;
   * walkovers and matches without a result do not touch the run rate. Super overs decide the winner but are left out of it too. */
  function standings(cup, played) {
    const rows = cup.teams.map((t, team) => ({ team, p: 0, w: 0, l: 0, d: 0, pts: 0, rf: 0, bf: 0, ra: 0, ba: 0, nrr: 0 }));
    for (const x of played) {
      if (x.stage !== 'league' || x.status !== 'done') continue;
      const A = rows[x.a], B = rows[x.b];
      A.p += 1; B.p += 1;
      if (x.winner === null) { for (const r of [A, B]) { r.d += 1; r.pts += cup.rules.draw; } } else {
        const [win, lose] = x.winner === x.a ? [A, B] : [B, A];
        win.w += 1; win.pts += cup.rules.win; lose.l += 1;
      }
      if (x.dig && x.dig.done && (x.dig.winner !== null || x.dig.tie)) {
        for (const i of x.dig.inns) {
          const balls = i.nb, runs = i.nr, bat = i.t === 0 ? A : B, bowl = i.t === 0 ? B : A;
          bat.rf += runs; bat.bf += balls; bowl.ra += runs; bowl.ba += balls;
        }
      }
    }
    for (const r of rows) r.nrr = (r.bf ? (r.rf * 6) / r.bf : 0) - (r.ba ? (r.ra * 6) / r.ba : 0);
    return rows.sort((x, y) => y.pts - x.pts || (Math.abs(y.nrr - x.nrr) > 1e-9 ? y.nrr - x.nrr : 0) || y.w - x.w || x.team - y.team);
  }

  /* Everything a screen needs. digests: match id -> digest, for the matches that have been started. */
  function view(cup, digests) {
    let n = 0;
    const read = (f, a, b) => {
      const dig = f.match ? digests[f.match] || null : null, name = (t) => cup.teams[t].name;
      const x = { ...f, a, b, dig, label: f.stage === 'league' ? `Match ${++n}` : STAGE[f.stage], status: 'waiting', winner: null, text: '', pick: false };
      if (a === null || b === null) return x;
      x.status = f.match ? 'live' : 'ready';
      if (dig && dig.done) {
        x.status = 'done'; x.text = dig.text; x.winner = dig.winner === null ? null : dig.winner === 0 ? a : b;
        if (f.stage !== 'league' && x.winner === null) {
          if (f.decided) { x.winner = f.decided.winner; x.text += `. ${name(x.winner)} ${f.stage === 'final' ? 'win the final' : 'go through'}`; } else { x.status = 'live'; x.pick = true; }
        }
      } else if (dig) x.text = dig.text;
      else if (!f.match && f.decided) { x.status = 'done'; x.winner = f.decided.winner; x.text = x.winner === null ? 'No result' : `${name(x.winner)} won by walkover`; }
      return x;
    };
    const games = cup.fixtures.filter((f) => f.stage === 'league').map((f) => read(f, f.a, f.b));
    const rows = standings(cup, games), left = games.filter((g) => g.status !== 'done').length, leagueDone = games.length > 0 && left === 0;
    const place = (i) => (leagueDone ? rows[i].team : null);
    const nth = ['1st', '2nd', '3rd', '4th'].map((s) => `${s} in the table`);
    const finals = [], by = {};
    for (const stage of FINALS[cup.rules.finals]) {
      const f = cup.fixtures.find((q) => q.stage === stage);
      const [a, b, ta, tb] = stage === 'semi1' ? [place(0), place(3), nth[0], nth[3]] : stage === 'semi2' ? [place(1), place(2), nth[1], nth[2]]
        : cup.rules.finals === 2 ? [place(0), place(1), nth[0], nth[1]] : [by.semi1.winner, by.semi2.winner, 'Winner of semi-final 1', 'Winner of semi-final 2'];
      // Once a final has started its teams are fixed, even if an earlier result is corrected.
      const x = f.a === null ? read(f, a, b) : read(f, f.a, f.b);
      x.names = [x.a === null ? ta : cup.teams[x.a].name, x.b === null ? tb : cup.teams[x.b].name];
      by[stage] = x; finals.push(x);
    }
    for (const g of games) g.names = [cup.teams[g.a].name, cup.teams[g.b].name];
    const champion = cup.rules.finals ? by.final.winner : leagueDone ? rows[0].team : null;
    // Matches with a time come first, in time order. The rest keep their place in the list.
    const order = [...games].sort((x, y) => (x.when || y.when ? (!x.when ? 1 : !y.when ? -1 : x.when < y.when ? -1 : x.when > y.when ? 1 : 0) : 0));
    return { rows, games: order, finals, left, leagueDone, champion };
  }

  const nrrText = (v) => `${v < 0 && v.toFixed(3) !== '-0.000' ? '-' : '+'}${Math.abs(v).toFixed(3)}`;
  const scoreText = (cup, x) => (x.dig ? x.dig.inns.map((i) => `${cup.teams[i.t === 0 ? x.a : x.b].name} ${i.r}/${i.w} (${E.oversText(i.b)})`).join(', ') : '');
  const whenText = (w) => (w ? new Date(w).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');
  function headline(cup, v) {
    if (v.champion !== null) return `${cup.teams[v.champion].name} are the champions`;
    const live = [...v.finals, ...v.games].find((x) => x.status === 'live');
    if (live) return `${live.names.join(' vs ')} is being played now`;
    if (!v.leagueDone) return `${v.games.length - v.left} of ${v.games.length} league matches played`;
    const f = v.finals.find((x) => x.status !== 'done');
    return f ? `Next: ${f.label}, ${f.names.join(' vs ')}` : 'League matches finished';
  }

  const plain = (s) => s.replace(/[*_~`]/g, '');
  function message(cup, v, type, link) {
    const lines = [`🏆 *${plain(cup.name)}*`];
    if (type === 'table') {
      lines.push('*Points table*');
      v.rows.forEach((r, i) => lines.push(`${i + 1}. ${plain(cup.teams[r.team].name)}: *${r.pts} pts* (${r.p} played, ${r.w} won, NRR ${nrrText(r.nrr)})`));
    } else {
      const all = [...v.games, ...v.finals], list = type === 'results' ? all.filter((x) => x.status === 'done') : all.filter((x) => x.status !== 'done');
      lines.push(type === 'results' ? '*Results*' : '*Coming matches*');
      for (const x of (type === 'results' ? list.slice(-8) : list.slice(0, 10))) lines.push(`${x.label}: ${plain(x.names.join(' vs '))}${type === 'results' ? `. ${plain(x.text)}` : [whenText(x.when), plain(x.venue)].filter(Boolean).map((s) => `, ${s}`).join('')}`);
      if (type !== 'results' && list.length > 10) lines.push(`and ${list.length - 10} more`);
    }
    if (v.champion !== null) lines.push('', `*${plain(headline(cup, v))}*`);
    if (link) lines.push('', `Table, fixtures and live scores: ${link}`);
    return lines.join('\n');
  }

  return { create, check, digest, view, message, headline, nrrText, scoreText, whenText, roundRobin, knockouts, league, nextId, MAX_TEAMS };
});
