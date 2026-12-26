/* Cricket scoring engine. No dependencies; runs in Node and in the browser.
 * A match is { setup, events }. The score is always recalculated from the events,
 * so undo is simply "remove the last event and replay". */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./dls.js'));
  else root.CricketEngine = factory(root.DLS);
})(typeof self !== 'undefined' ? self : this, function (DLS) {
  'use strict';

  const KINDS = ['bowled', 'caught', 'lbw', 'runout', 'stumped', 'hitwicket'];
  const EXTRAS = ['wide', 'noball', 'bye', 'legbye'];
  const MAX_EVENTS = 6000;

  const COLORS = { blue: '#1d57c4', red: '#bf2430', green: '#0d7340', orange: '#b8480a', purple: '#6634bd', teal: '#0a6f7c', maroon: '#8a1840', gold: '#866000' };
  // Optional description of a ball. Only what the scorer picks is ever stored or shown.
  const INFO = {
    style: { fast: 'Fast', medium: 'Medium pace', offspin: 'Off spin', legspin: 'Leg spin', leftspin: 'Left-arm spin' },
    length: { fulltoss: 'Full toss', yorker: 'Yorker', full: 'Full', good: 'Good length', short: 'Short', bouncer: 'Bouncer' },
    line: { wideoff: 'wide of off stump', outoff: 'outside off', off: 'on off stump', middle: 'on middle stump', leg: 'on leg stump', downleg: 'down leg side' },
    shot: { defend: 'Defended', drive: 'Driven', cut: 'Cut', pull: 'Pulled', sweep: 'Swept', flick: 'Flicked', loft: 'Lofted', edge: 'Edged', miss: 'Beaten', leave: 'Left alone' },
    hand: { right: 'Right-handed', left: 'Left-handed' },
  };

  class ScoringError extends Error {}
  const fail = (msg) => { throw new ScoringError(msg); };
  const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

  function cleanName(value, label, max) {
    if (typeof value !== 'string') fail(`${label} is missing`);
    const s = value.replace(/\s+/g, ' ').trim();
    if (!s) fail(`${label} is missing`);
    if (s.length > max) fail(`${label} is too long (max ${max} characters)`);
    return s;
  }

  function checkTeam(t, i) {
    const name = cleanName(t && t.name, `Team ${i + 1} name`, 40);
    if (!Array.isArray(t.players)) fail(`${name}: players are missing`);
    const players = t.players.map((p) => cleanName(p, `${name}: a player name`, 40));
    if (!isInt(players.length, 2, 15)) fail(`${name} needs 2 to 15 players`);
    const seen = new Set();
    for (const p of players) {
      if (seen.has(p.toLowerCase())) fail(`${name}: "${p}" is listed twice`);
      seen.add(p.toLowerCase());
    }
    const color = t.color == null ? ['blue', 'red'][i % 2] : t.color;
    if (!Object.hasOwn(COLORS, color)) fail(`${name}: that colour is not available`);
    return { name, players, color };
  }

  function checkSetup(raw) {
    if (!raw || typeof raw !== 'object') fail('Match details are missing');
    if (!Array.isArray(raw.teams) || raw.teams.length !== 2) fail('Two teams are needed');
    const teams = raw.teams.map(checkTeam);
    if (teams[0].name.toLowerCase() === teams[1].name.toLowerCase()) fail('The two teams need different names');
    const two = raw.format === 'test'; // two innings a side; overs is then the most for each innings, or 0 for no limit
    if (raw.format != null && !two) fail('That kind of match is not valid');
    if (two && !isInt(raw.overs, 0, 200)) fail('Overs for each innings must be between 0 and 200');
    if (two && !isInt(raw.days, 1, 5)) fail('Days must be between 1 and 5');
    if (!two && !isInt(raw.overs, 1, 100)) fail('Overs must be between 1 and 100');
    const maxPerBowler = raw.maxPerBowler || 0; // 0 = no limit
    if (!isInt(maxPerBowler, 0, 100)) fail('Overs per bowler must be between 0 and 100');
    if (raw.battingFirst !== 0 && raw.battingFirst !== 1) fail('Choose who bats first');
    let toss = null;
    if (raw.toss) {
      if (raw.toss.winner !== 0 && raw.toss.winner !== 1) fail('Toss winner is not valid');
      const bats = raw.toss.decision === 'bat' ? raw.toss.winner
        : raw.toss.decision === 'bowl' ? 1 - raw.toss.winner : fail('Toss decision is not valid');
      if (bats !== raw.battingFirst) fail('The toss and the team batting first do not agree');
      toss = { winner: raw.toss.winner, decision: raw.toss.decision };
    }
    const title = raw.title ? cleanName(raw.title, 'Match title', 80) : '';
    const venue = raw.venue ? cleanName(raw.venue, 'Ground', 80) : '';
    const umpires = raw.umpires ? cleanName(raw.umpires, 'Umpires', 100) : '';
    return { title, venue, ...(umpires ? { umpires } : {}), teams, ...(two ? { format: 'test', days: raw.days } : {}), overs: raw.overs, maxPerBowler, battingFirst: raw.battingFirst, toss };
  }

  const newBatter = (id, pos) => ({ id, pos, runs: 0, balls: 0, fours: 0, sixes: 0, status: 'batting', kind: null, bowler: null, fielder: null });
  const newBowler = (id) => ({ id, balls: 0, runs: 0, wickets: 0, maidens: 0, wides: 0, noballs: 0 });

  function newInnings(batting, target, limit, sup, no) { // limit: most legal balls; sup: 0, or the number of the super over
    return {
      limit, sup, no, stands: [], // no: 1 for a side's first innings, 2 for its second
      batting, bowling: 1 - batting, runs: 0, wickets: 0, balls: 0,
      extras: { wide: 0, noball: 0, bye: 0, legbye: 0, penalty: 0 },
      batters: [], bowlers: [], strike: null, nonStrike: null, bowler: null, lastBowler: null,
      overs: [], fow: [], partnership: { runs: 0, balls: 0 }, target, closed: null,
    };
  }

  const oversText = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;

  function ballLabel(b) {
    let s;
    if (b.extra === 'wide') s = b.runs ? `${b.runs + 1}wd` : 'wd';
    else if (b.extra === 'noball') s = b.runs ? `nb+${b.runs}` : 'nb';
    else if (b.extra === 'bye') s = `${b.runs}b`;
    else if (b.extra === 'legbye') s = `${b.runs}lb`;
    else s = String(b.runs);
    if (b.wicket) s = s === '0' ? 'W' : `W ${s}`;
    return s;
  }

  function checkInfo(raw) {
    if (raw == null) return null;
    if (typeof raw !== 'object') fail('Ball details are not valid');
    const info = {};
    for (const k of Object.keys(INFO)) {
      if (raw[k] == null) continue;
      if (typeof raw[k] !== 'string' || !Object.hasOwn(INFO[k], raw[k])) fail('Ball details are not valid');
      info[k] = raw[k];
    }
    if (raw.spot != null) { // where the ball went: ground seen from above, bowler at the bottom, radius 100
      const p = raw.spot;
      if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => isInt(n, -100, 100)) || Math.hypot(p[0], p[1]) > 101) fail('The place on the ground is not valid');
      info.spot = [p[0], p[1]];
    }
    return Object.keys(info).length ? info : null;
  }

  // Name of the part of the ground. The striker stands at (0, -15), facing down towards the bowler.
  function zone(spot, hand) {
    const dx = spot[0], dz = spot[1] + 15;
    const deg = (Math.atan2(Math.abs(dx), dz) * 180) / Math.PI;
    if (deg < 10) return 'straight down the ground';
    if (deg > 170) return 'behind the wicketkeeper';
    const off = hand === 'left' ? dx > 0 : dx < 0;
    return `towards ${(off ? ['long-off', 'cover', 'point', 'third man'] : ['long-on', 'midwicket', 'square leg', 'fine leg'])[Math.min(3, Math.floor(deg / 45))]}`;
  }

  function checkBall(e) {
    const extra = e.extra == null ? null : e.extra;
    if (extra !== null && !EXTRAS.includes(extra)) fail('That extra is not valid');
    if (!isInt(e.runs, 0, 12)) fail('Runs must be between 0 and 12');
    if ((extra === 'bye' || extra === 'legbye') && e.runs === 0) fail('Byes and leg byes need at least 1 run');
    const nbRuns = extra === 'noball' ? (e.nbRuns || 'bat') : null; // where runs on a no-ball came from
    if (nbRuns && !['bat', 'bye', 'legbye'].includes(nbRuns)) fail('No-ball runs are not valid');
    let wicket = null;
    if (e.wicket) {
      const w = e.wicket;
      if (!KINDS.includes(w.kind)) fail('Choose how the batter was out');
      if (extra === 'wide' && !['runout', 'stumped', 'hitwicket'].includes(w.kind)) fail('Off a wide, a batter can only be run out, stumped or hit wicket');
      if (extra === 'noball' && w.kind !== 'runout') fail('Off a no-ball, a batter can only be run out');
      if ((extra === 'bye' || extra === 'legbye') && w.kind !== 'runout') fail('With byes, a batter can only be run out');
      if (w.kind !== 'runout' && e.runs !== 0) fail('Runs only count with a run out');
      wicket = { kind: w.kind, out: w.out, end: w.kind === 'runout' ? w.end : 'striker', fielder: w.fielder == null ? null : w.fielder };
      if (wicket.end !== 'striker' && wicket.end !== 'bowler') fail('Choose the end where the run out happened');
    }
    // A boundary is assumed for 4 and 6 off the bat unless the scorer says they were run.
    const offBat = extra === null || nbRuns === 'bat';
    const boundary = offBat && (e.runs === 4 || e.runs === 6) && !e.ran && !wicket;
    const info = checkInfo(e.info);
    const missed = info && (info.shot === 'miss' || info.shot === 'leave');
    if (missed && offBat && e.runs > 0) fail('Runs off the bat cannot come from a ball that was missed or left alone');
    if (missed && wicket && wicket.kind === 'caught') fail('A batter cannot be caught off a ball that was missed or left alone');
    return { runs: e.runs, extra, nbRuns, wicket, boundary, info };
  }

  function replay(match) {
    const setup = checkSetup(match && match.setup);
    const events = (match && match.events) || [];
    if (!Array.isArray(events)) fail('Match events are not valid');
    if (events.length > MAX_EVENTS) fail('This match has too many events');

    const st = { setup, innings: [], phase: 'innings', need: 'openers', result: null };
    const two = setup.format === 'test';
    let limit = two && !setup.overs ? Infinity : setup.overs * 6, revisedTarget = null, sup = 0, follow = false;
    const carry = [0, 0]; // penalty runs waiting for a side's next innings
    const res = [0, 0]; let late = 0, g50 = 200; // Duckworth-Lewis: each side's resources, and penalty runs given during the second innings
    Object.assign(st, { dls: false, day: 1, pause: null, par: null });
    st.revised = false; st.next = null; st.best = null;
    const cur = () => st.innings[st.innings.length - 1];
    const size = (team) => setup.teams[team].players.length;
    const batter = (inn, id) => inn.batters.find((b) => b.id === id);
    // Super overs: whoever was out in an earlier one cannot bat again, and nobody bowls two running for a side.
    const total = (team) => st.innings.filter((i) => i.batting === team && !i.sup).reduce((k, i) => k + i.runs, 0);
    const dlsPar = (r2) => DLS.par(st.innings[0].runs - late, res[0], r2, g50) + late;
    const barred = (team, n) => st.innings.filter((i) => i.sup && i.sup < n && i.batting === team).flatMap((i) => i.batters.filter((b) => b.status === 'out').map((b) => b.id));
    const usedBowler = (team, n) => st.innings.filter((i) => i.sup && i.sup === n - 1 && i.bowling === team).flatMap((i) => i.bowlers.map((b) => b.id));
    const available = (inn) => {
      const list = [], no = inn.sup ? barred(inn.batting, inn.sup) : [];
      for (let i = 0; i < size(inn.batting); i++) {
        const b = batter(inn, i);
        if (no.includes(i)) continue;
        if (!b || b.status === 'retired hurt') list.push(i);
      }
      return list;
    };

    function finish(winner, text, tie) { st.phase = 'done'; st.need = null; st.result = { winner, text, tie: !!tie }; }

    // What the next innings looks like, so the scoring page offers only choices that are allowed.
    function prepare() {
      const n = st.innings.length, second = n % 2 === 1, prev = cur();
      const batting = !n ? setup.battingFirst : two ? (n === 1 || n === 3 ? 1 - prev.batting : follow ? prev.batting : 1 - prev.batting) : second ? 1 - prev.batting : prev.batting; // a super over is started by the side that batted last
      const ids = (t) => setup.teams[t].players.map((_, i) => i);
      st.phase = 'innings'; st.need = 'openers'; st.result = null;
      const lead = two && n === 2 ? total(1 - prev.batting) - total(prev.batting) : 0;
      st.next = { batting, sup, second, no: two && n > 1 ? 2 : 1, followOn: two && n === 2 && !follow && lead >= FOLLOW_ON[setup.days - 1] ? lead : 0,
        target: two ? (n === 3 ? total(1 - batting) - total(batting) + 1 : null) : !second ? null : st.dls && !sup ? dlsPar(DLS.left(limit, 0)) + 1 : revisedTarget !== null && !sup ? revisedTarget : prev.runs + 1, limit: sup ? 6 : limit,
        batters: ids(batting).filter((i) => !sup || !barred(batting, sup).includes(i)), bowlers: ids(1 - batting).filter((i) => !sup || !usedBowler(1 - batting, sup).includes(i)) };
    }

    function shut(inn, why) {
      if (inn.partnership.balls || inn.partnership.runs) inn.stands.push({ ...inn.partnership, pair: [inn.strike, inn.nonStrike].filter((x) => x !== null), wicket: inn.wickets + 1, unbroken: true });
      inn.closed = why;
      inn.batters.forEach((b) => { if (b.status === 'batting') b.status = 'not out'; });
      inn.bowler = null;
    }

    function closeInnings(inn, why) {
      shut(inn, why);
      const n = st.innings.length;
      if (two && n === 3) {
        const behind = total(1 - inn.batting) - total(inn.batting); // the other side has batted once
        if (behind > 0) return finish(1 - inn.batting, `${setup.teams[1 - inn.batting].name} won by an innings and ${behind} run${behind === 1 ? '' : 's'}`);
      }
      if (two ? n < 4 : n % 2 === 1) return prepare();
      const first = st.innings[st.innings.length - 2];
      const name = (t) => setup.teams[t].name;
      const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
      if (inn.sup) {
        if (inn.runs === first.runs) finish(null, 'Match tied. The super over was tied too', true);
        else finish(inn.runs > first.runs ? inn.batting : first.batting, `Match tied. ${name(inn.runs > first.runs ? inn.batting : first.batting)} won the super over`, true);
        return;
      }
      const par = inn.target - 1, how = st.dls ? ' (D/L method)' : st.revised && revisedTarget !== null ? ' (revised target)' : '';
      if (inn.runs > par) finish(inn.batting, `${name(inn.batting)} won by ${plural(size(inn.batting) - 1 - inn.wickets, 'wicket')}${how}`);
      else if (inn.runs < par) finish(1 - inn.batting, `${name(1 - inn.batting)} won by ${plural(par - inn.runs, 'run')}${how}`);
      else finish(null, 'Match tied', true);
    }

    // Work out what the scorer has to do next.
    function settle(inn) {
      if (inn.target !== null && inn.runs >= inn.target) return closeInnings(inn, 'target reached');
      if (inn.sup && inn.wickets >= 2) return closeInnings(inn, 'all out');
      const vacancy = inn.strike === null || inn.nonStrike === null;
      if (vacancy && available(inn).length === 0) return closeInnings(inn, 'all out');
      if (inn.balls >= inn.limit) return closeInnings(inn, 'overs completed');
      st.need = vacancy ? 'batter' : inn.bowler === null ? 'bowler' : 'ball';
    }

    function swap(inn) { [inn.strike, inn.nonStrike] = [inn.nonStrike, inn.strike]; }

    function bringIn(inn, id) {
      if (!isInt(id, 0, size(inn.batting) - 1)) fail('Choose a batter');
      if (inn.sup && barred(inn.batting, inn.sup).includes(id)) fail(`${setup.teams[inn.batting].players[id]} was out in an earlier super over`);
      const old = batter(inn, id);
      if (old) {
        if (old.status !== 'retired hurt') fail(`${setup.teams[inn.batting].players[id]} has already batted`);
        old.status = 'batting';
      } else inn.batters.push(newBatter(id, inn.batters.length + 1));
      return id;
    }

    function setBowler(inn, id) {
      if (!isInt(id, 0, size(inn.bowling) - 1)) fail('Choose a bowler');
      if (id === inn.lastBowler) fail('A bowler cannot bowl two overs in a row');
      const name = setup.teams[inn.bowling].players[id];
      const b = inn.bowlers.find((x) => x.id === id);
      if (inn.sup && usedBowler(inn.bowling, inn.sup).includes(id)) fail(`${name} bowled the last super over`);
      if (setup.maxPerBowler && b && b.balls >= setup.maxPerBowler * 6) fail(`${name} has already bowled ${setup.maxPerBowler} overs`);
      if (!b) inn.bowlers.push(newBowler(id));
      inn.bowler = id;
      const midOver = inn.balls % 6 !== 0 || (inn.overs.length && !inn.overs[inn.overs.length - 1].complete);
      if (midOver) inn.overs[inn.overs.length - 1].shared = true;
    }

    function applyBall(inn, e, index) {
      const b = checkBall(e);
      const w = b.wicket;
      const strikerId = inn.strike, bowlerId = inn.bowler;
      if (w) {
        if (w.kind !== 'runout') w.out = strikerId;
        else if (w.out !== inn.strike && w.out !== inn.nonStrike) fail('Choose which batter was run out');
        if (w.fielder !== null && !isInt(w.fielder, 0, size(inn.bowling) - 1)) fail('That fielder is not valid');
      }
      const bat = batter(inn, strikerId);
      const bowl = inn.bowlers.find((x) => x.id === bowlerId);
      let over = inn.overs[inn.overs.length - 1];
      if (!over || over.complete) {
        over = { bowler: bowlerId, balls: [], runs: 0, conceded: 0, complete: false, shared: false };
        inn.overs.push(over);
      }

      let total = b.runs, conceded = 0;
      const before = bat.runs;
      if (b.extra === 'wide') {
        total += 1; conceded = total; inn.extras.wide += total; bowl.wides += total;
      } else {
        bat.balls += 1;
        if (b.extra === 'noball') {
          total += 1; conceded = 1; inn.extras.noball += 1; bowl.noballs += 1;
          if (b.nbRuns !== 'bat') inn.extras[b.nbRuns] += b.runs;
        } else if (b.extra) inn.extras[b.extra] += b.runs;
        if (b.extra === null || b.nbRuns === 'bat') {
          bat.runs += b.runs; conceded += b.runs;
          if (b.boundary) { if (b.runs === 4) bat.fours += 1; else bat.sixes += 1; }
        }
      }
      bowl.runs += conceded;
      inn.runs += total;
      over.runs += total; over.conceded += conceded;
      const legal = b.extra !== 'wide' && b.extra !== 'noball';
      if (legal) { inn.balls += 1; bowl.balls += 1; }
      inn.partnership.runs += total;
      if (b.extra !== 'wide') inn.partnership.balls += 1;
      const note = [50, 100, 150, 200].filter((n) => before < n && bat.runs >= n).pop() || null;
      over.balls.push({
        ev: index, extra: b.extra, ran: b.runs, nbRuns: b.nbRuns, info: b.info, note,
        stand: inn.partnership.runs, comment: null, batRuns: bat.runs, batBalls: bat.balls, score: inn.runs, wickets: inn.wickets + (w ? 1 : 0),
        kind: w ? w.kind : null, out: w ? w.out : null, fielder: w ? w.fielder : null,
        label: ballLabel(b), runs: total, wicket: !!w, boundary: b.boundary ? b.runs : 0,
        striker: strikerId, bowler: bowlerId, legal, at: `${Math.floor((inn.balls - (legal ? 1 : 0)) / 6)}.${legal ? ((inn.balls - 1) % 6) + 1 : (inn.balls % 6) + 1}`,
      });

      if (w) {
        const out = batter(inn, w.out);
        out.status = 'out'; out.kind = w.kind; out.fielder = w.fielder;
        out.bowler = w.kind === 'runout' ? null : bowlerId;
        if (w.kind !== 'runout') bowl.wickets += 1;
        inn.wickets += 1;
        inn.fow.push({ wicket: inn.wickets, runs: inn.runs, over: oversText(inn.balls), batter: w.out });
        inn.stands.push({ ...inn.partnership, pair: [inn.strike, inn.nonStrike], wicket: inn.wickets, unbroken: false });
        inn.partnership = { runs: 0, balls: 0 };
        // The survivor stands at the end that was not broken; the new batter fills the other.
        const survivor = w.out === inn.strike ? inn.nonStrike : inn.strike;
        if (w.end === 'striker') { inn.strike = null; inn.nonStrike = survivor; }
        else { inn.strike = survivor; inn.nonStrike = null; }
      } else if (b.runs % 2 === 1) swap(inn);

      if (legal && inn.balls % 6 === 0) {
        over.complete = true;
        if (!over.shared && over.conceded === 0) bowl.maidens += 1;
        inn.lastBowler = bowlerId; inn.bowler = null;
        swap(inn);
      }
      settle(inn);
    }

    const needDls = () => { if (setup.overs > DLS.MOST) fail('The D/L table covers matches of up to 50 overs a side'); };
    const level = (e) => { const g = e.g50 == null ? 200 : e.g50; if (!isInt(g, 100, 400)) fail('The average score is not valid'); return g; };
    prepare();
    events.forEach((e, i) => {
      try {
        if (!e || typeof e !== 'object') fail('Unknown event');
        if (st.phase === 'done' && !['superover', 'note', 'best'].includes(e.t)) fail('The match has finished');
        const inn = cur();
        if (st.pause && !['note', 'revise'].includes(e.t)) { if (st.pause === 'stumps') st.day += 1; st.pause = null; }
        switch (e.t) {
          case 'openers': {
            if (st.need !== 'openers') fail('An innings is already in progress');
            const x = st.next, n = newInnings(x.batting, x.target, x.limit, x.sup, x.no);
            if (carry[x.batting] && !x.sup) { n.runs = n.extras.penalty = carry[x.batting]; carry[x.batting] = 0; }
            if (!two && !x.sup && x.limit <= DLS.MOST * 6) res[st.innings.length] = DLS.left(x.limit, 0);
            if (e.striker === e.nonStriker) fail('Choose two different openers');
            n.strike = bringIn(n, e.striker); n.nonStrike = bringIn(n, e.nonStriker);
            setBowler(n, e.bowler);
            st.innings.push(n); st.phase = 'live'; st.need = 'ball'; st.next = null;
            break;
          }
          case 'ball':
            if (st.need !== 'ball') fail(st.need === 'batter' ? 'Choose the next batter first' : st.need === 'bowler' ? 'Choose the next bowler first' : 'Choose the openers first');
            applyBall(inn, e, i); break;
          case 'batter': {
            if (st.need !== 'batter') fail('No new batter is needed');
            const id = bringIn(inn, e.id);
            if (inn.strike === null) inn.strike = id; else inn.nonStrike = id;
            settle(inn); break;
          }
          case 'bowler': // also allowed mid-over, for an injured bowler
            if (st.need !== 'bowler' && st.need !== 'ball') fail('A bowler cannot be chosen now');
            if (e.id === inn.bowler) fail('That bowler is already bowling');
            setBowler(inn, e.id); settle(inn); break;
          case 'swap':
            if (st.need !== 'ball') fail('Strike cannot be changed now');
            swap(inn); break;
          case 'retire': {
            if (st.need !== 'ball') fail('A batter cannot retire now');
            if (e.id !== inn.strike && e.id !== inn.nonStrike) fail('Only a batter at the crease can retire');
            const b = batter(inn, e.id);
            const noneLeft = available(inn).length === 0;
            if (e.hurt) b.status = 'retired hurt';
            else {
              b.status = 'out'; b.kind = 'retired out'; inn.wickets += 1;
              inn.fow.push({ wicket: inn.wickets, runs: inn.runs, over: oversText(inn.balls), batter: e.id });
            }
            inn.stands.push({ ...inn.partnership, pair: [inn.strike, inn.nonStrike], wicket: inn.wickets + (e.hurt ? 1 : 0), unbroken: !!e.hurt });
            inn.partnership = { runs: 0, balls: 0 };
            if (inn.strike === e.id) inn.strike = null; else inn.nonStrike = null;
            if (noneLeft) closeInnings(inn, 'all out'); else settle(inn);
            break;
          }
          case 'close':
            if (st.phase !== 'live') fail('No innings is in progress');
            if (two && st.innings.length === 4) fail('The last innings cannot be declared');
            if (e.rain) { // the first side cannot bat on: what it had left is taken away from its resources
              if (two || sup || st.innings.length !== 1) fail('Only the first innings can be ended by rain');
              needDls(); res[0] -= DLS.left(inn.limit - inn.balls, inn.wickets); limit = Math.min(limit, Math.max(1, Math.floor(inn.balls / 6)) * 6); st.dls = st.revised = true; g50 = level(e);
              if (res[0] <= 0) fail('No ball has been bowled. Abandon the match, or reduce the overs');
            }
            closeInnings(inn, two ? 'declared' : e.rain ? 'ended by rain' : 'innings closed'); break;
          case 'followon':
            if (!st.next || !st.next.followOn) fail('The follow-on is not available');
            follow = true; prepare(); break;
          case 'draw':
            if (!two) fail('Only a match with two innings a side can be drawn');
            finish(null, 'Match drawn'); break;
          case 'stop': { // rain ends the match during the chase: compare with the par score
            if (two || sup || st.innings.length !== 2 || st.phase !== 'live') fail('Use this while the second side is batting');
            needDls();
            const p = dlsPar(res[1] - DLS.left(inn.limit - inn.balls, inn.wickets)), gap = Math.abs(inn.runs - p), won = inn.runs > p ? inn.batting : 1 - inn.batting;
            shut(inn, 'stopped by rain'); st.dls = st.revised = true;
            if (gap) finish(won, `${setup.teams[won].name} won by ${gap} run${gap === 1 ? '' : 's'} (D/L method)`); else finish(null, 'Match tied (D/L method)', true);
            st.result.par = p; break;
          }
          case 'break':
            if (!Object.hasOwn(BREAKS, e.kind) || (e.kind === 'stumps' && !two)) fail('That break is not valid');
            st.pause = e.kind; break;
          case 'abandon': if (sup) finish(null, 'Match tied. The super over was not finished', true); else finish(null, 'Match abandoned'); break;
          case 'superover':
            if (two || st.phase !== 'done' || !st.result.tie || st.result.winner !== null) fail('A super over is only for a tied match');
            sup += 1; st.best = null; prepare(); break;
          case 'note': { // the scorer's own words about the last ball
            const over = inn && inn.overs[inn.overs.length - 1];
            if (!over) fail('Score a ball first');
            over.balls[over.balls.length - 1].comment = cleanName(e.text, 'Comment', 160); break;
          }
          case 'best': // best player of the match, chosen by the scorer
            if (st.phase !== 'done') fail('Choose the best player after the match');
            if ((e.team !== 0 && e.team !== 1) || !isInt(e.id, 0, size(e.team) - 1)) fail('Choose a player');
            st.best = { team: e.team, id: e.id }; break;
          case 'revise': { // rain: fewer overs and, for the side batting second, the target given by the match official
            const chasing = st.innings.length === 2 || (st.innings.length === 1 && st.need === 'openers');
            if (sup || two) fail(two ? 'Overs are not reduced in this kind of match' : 'Overs cannot be changed in a super over');
            if (!isInt(e.overs, 1, setup.overs)) fail(`Overs must be between 1 and ${setup.overs}`);
            if (st.phase === 'live' && e.overs * 6 < inn.balls) fail(`${oversText(inn.balls)} overs have already been bowled`);
            if (e.dls) { needDls(); g50 = level(e); }
            if (chasing && !e.dls && !isInt(e.target, 1, 2000)) fail('Enter the new target');
            if ((!chasing || e.dls) && e.target != null) fail('A target can only be set for the side batting second');
            limit = e.overs * 6; st.revised = true; st.dls = !!e.dls;
            if (chasing) revisedTarget = e.dls ? null : e.target;
            if (st.phase === 'live') {
              const k = st.innings.length - 1;
              if (setup.overs <= DLS.MOST) res[k] -= DLS.left(inn.limit - inn.balls, inn.wickets) - DLS.left(limit - inn.balls, inn.wickets);
              inn.limit = limit; if (chasing) inn.target = e.dls ? dlsPar(res[1]) + 1 : e.target; settle(inn);
            } else prepare();
            break;
          }
          case 'penalty': { // 5 runs. For the side in the field they count in its own innings
            if (st.phase !== 'live' || sup) fail('Penalty runs cannot be added now');
            if (e.to === 'bat') { inn.runs += 5; inn.extras.penalty += 5; } else if (e.to === 'field') {
              const mine = st.innings.filter((i) => i.batting === inn.bowling).pop(); // added to that side's last innings, or its first one still to come
              if (mine) { mine.runs += 5; mine.extras.penalty += 5; if (inn.target !== null) inn.target += 5; if (revisedTarget !== null) revisedTarget += 5; if (!two) late += 5; } else carry[inn.bowling] += 5;
            } else fail('Choose which side gets the penalty runs');
            settle(inn); break;
          }
          default: fail('Unknown event');
        }
      } catch (err) {
        if (err instanceof ScoringError) err.eventIndex = i;
        throw err;
      }
    });
    const inn = cur();
    if (!two && !sup && st.phase === 'live' && st.innings.length === 2 && setup.overs <= DLS.MOST) st.par = dlsPar(res[1] - DLS.left(inn.limit - inn.balls, inn.wickets));
    return st;
  }
  const FORMATS = [['T10', 'T10 (10 overs)', 10, 2], ['T20', 'T20 (20 overs)', 20, 4], ['ODI', 'One day (50 overs)', 50, 10]]; // name, words, overs, most overs for a bowler
  const FOLLOW_ON = [75, 100, 150, 150, 200]; // lead needed, by the number of days
  const BREAKS = { drinks: 'Drinks break', lunch: 'Lunch', tea: 'Tea', rain: 'Rain has stopped play', light: 'Bad light has stopped play', stumps: 'Stumps' };
  const isTest = (st) => st.setup.format === 'test';
  /* Name of an innings: the team, and which innings when there is more than one */
  const innName = (st, inn) => `${st.setup.teams[inn.batting].name}${inn.sup ? ' super over' : isTest(st) ? `, ${inn.no === 1 ? '1st' : '2nd'} innings` : ''}`;
  /* How far a side is ahead (or, below zero, behind) in a match with two innings a side */
  const lead = (st, team) => st.innings.reduce((k, i) => k + (i.batting === team ? i.runs : -i.runs), 0);
  const leadText = (st, team) => { const n = lead(st, team), name = st.setup.teams[team].name; return n ? `${name} ${n > 0 ? 'lead' : 'trail'} by ${Math.abs(n)}` : 'Scores are level'; };

  /* ---- Values derived for display ---- */
  const rate = (runs, balls) => (balls ? ((runs * 6) / balls).toFixed(2) : '0.00');

  function howOut(st, inn, b) {
    const f = (id) => setupName(st, inn.bowling, id);
    if (b.status !== 'out') return b.status;
    switch (b.kind) {
      case 'bowled': return `b ${f(b.bowler)}`;
      case 'lbw': return `lbw b ${f(b.bowler)}`;
      case 'hitwicket': return `hit wicket b ${f(b.bowler)}`;
      case 'caught': return b.fielder === null ? `caught b ${f(b.bowler)}` : b.fielder === b.bowler ? `c & b ${f(b.bowler)}` : `c ${f(b.fielder)} b ${f(b.bowler)}`;
      case 'stumped': return b.fielder === null ? `stumped b ${f(b.bowler)}` : `st ${f(b.fielder)} b ${f(b.bowler)}`;
      case 'runout': return b.fielder === null ? 'run out' : `run out (${f(b.fielder)})`;
      default: return b.kind;
    }
  }
  function setupName(st, team, id) { return id === null ? '' : st.setup.teams[team].players[id]; }

  /* What happened on a ball, in words, using only recorded facts. */
  function describe(st, inn, b) {
    const name = (id) => setupName(st, inn.batting, id), f = (id) => setupName(st, inn.bowling, id);
    const n = (k, one, many) => (k === 1 ? `1 ${one}` : `${k} ${many || `${one}s`}`);
    let title, result;
    const extraText = b.extra === 'wide' ? (b.ran ? n(b.ran + 1, 'wide') : 'Wide')
      : b.extra === 'noball' ? (b.ran ? `No-ball, ${n(b.ran, { bat: 'run', bye: 'bye', legbye: 'leg bye' }[b.nbRuns])}` : 'No-ball')
      : b.extra ? n(b.ran, b.extra === 'bye' ? 'bye' : 'leg bye') : null;
    if (b.kind) {
      title = 'OUT';
      const by = b.fielder === null ? '' : ` by ${f(b.fielder)}`;
      result = { bowled: 'Bowled', lbw: 'Leg before wicket', hitwicket: 'Hit wicket', caught: b.fielder === b.bowler ? 'Caught and bowled' : `Caught${by}`, stumped: `Stumped${by}`, runout: `Run out${by}` }[b.kind];
      if (b.kind === 'runout') result += `, ${name(b.out)} is out${b.ran && !b.extra ? ` after ${n(b.ran, 'run')}` : ''}`;
      if (extraText) result = `${extraText}. ${result}`;
    } else if (b.boundary) {
      title = b.boundary === 6 ? 'SIX' : 'FOUR';
      result = `${b.extra === 'noball' ? 'No-ball, and ' : ''}${b.boundary === 6 ? 'six' : 'four'} runs`;
      result = result[0].toUpperCase() + result.slice(1);
    } else if (extraText) { title = b.extra === 'wide' ? 'WIDE' : b.extra === 'noball' ? 'NO-BALL' : extraText.toUpperCase(); result = extraText; }
    else { title = b.ran ? n(b.ran, 'run').toUpperCase() : 'DOT BALL'; result = b.ran ? n(b.ran, 'run') : 'No run'; }
    const parts = [], i = b.info || {};
    if (i.length || i.line || i.style) {
      const lead = [i.style && INFO.style[i.style], i.length && INFO.length[i.length]].filter(Boolean).map((x, k) => (k ? x.toLowerCase() : x)).join(', ');
      const line = i.line ? INFO.line[i.line] : '';
      const t = lead && line ? `${lead}, ${line}` : lead || line;
      parts.push(`${t[0].toUpperCase()}${t.slice(1)}.`);
    }
    if (i.shot || i.spot) {
      const shot = i.shot ? INFO.shot[i.shot] : 'Hit', still = i.shot === 'miss' || i.shot === 'leave';
      const byes = b.extra && b.extra !== 'noball' ? 'Ball went' : null;
      parts.push(i.spot && !still ? `${byes || shot} ${zone(i.spot, i.hand)}.` : i.shot ? `${shot}.` : `Ball went ${zone(i.spot, i.hand)}.`);
    }
    if (b.note) parts.push(`${b.note} up for ${name(b.striker)}, from ${b.batBalls} balls.`);
    if (b.comment) parts.push(/[.!?]$/.test(b.comment) ? b.comment : `${b.comment}.`);
    return { title, who: `${f(b.bowler)} to ${name(b.striker)}`, result, detail: parts.join(' ') };
  }

  function chase(st) {
    const inn = st.innings[st.innings.length - 1];
    if (!inn || inn.closed || inn.target === null) return null;
    const runs = inn.target - inn.runs, balls = inn.limit === Infinity ? null : inn.limit - inn.balls;
    return { runs, balls, rate: balls === null ? null : rate(runs, balls) };
  }

  function statusLine(st) {
    if (st.result) return st.result.text;
    return `${st.pause ? `${BREAKS[st.pause]}${isTest(st) && st.pause === 'stumps' ? `, day ${st.day}` : ''}. ` : ''}${situation(st)}`;
  }
  function situation(st) {
    if (!st.innings.length) {
      const t = st.setup.toss;
      return t ? `${st.setup.teams[t.winner].name} won the toss and chose to ${t.decision}` : 'Match starting soon';
    }
    if (st.next) {
      const n = st.next, team = st.setup.teams[n.batting].name;
      if (isTest(st)) return n.target !== null ? `Innings break. ${team} need ${n.target} to win` : `Innings break. ${leadText(st, st.innings.length === 1 ? st.innings[0].batting : lead(st, 0) < 0 ? 1 : 0)}`;
      return n.second ? `${n.sup ? 'Super over' : 'Innings break'}. ${team} need ${n.target}${st.revised && !n.sup ? ` from ${n.limit / 6} overs` : ''} to win` : `Match tied. Super over next, ${team} to bat first`;
    }
    const c = chase(st);
    const inn = st.innings[st.innings.length - 1];
    if (c && isTest(st)) return `${st.setup.teams[inn.batting].name} need ${c.runs} to win`;
    if (isTest(st) && st.innings.length > 1) return leadText(st, inn.batting);
    if (c) return `${st.setup.teams[inn.batting].name} need ${c.runs} from ${c.balls} ball${c.balls === 1 ? '' : 's'}`;
    return `${st.setup.teams[inn.batting].name} batting first${inn.sup ? ' in the super over' : ''}`;
  }

  const total = (inn) => `${inn.runs}/${inn.wickets}${inn.closed === 'declared' ? ' dec' : ''}`;
  const oversOf = (inn) => (inn.limit === Infinity ? `${oversText(inn.balls)} overs` : `${oversText(inn.balls)} of ${inn.limit / 6} over${inn.limit === 6 ? '' : 's'}`);
  const kind = (setup) => (setup.format === 'test' ? `Test match, ${setup.days} day${setup.days === 1 ? '' : 's'}` : `${setup.overs} over${setup.overs === 1 ? '' : 's'} a side`);
  const scoreLine = (st, inn) => `${innName(st, inn)} ${total(inn)} (${oversText(inn.balls)} ov)`;

  /* ---- WhatsApp message text ---- */
  const plain = (s) => s.replace(/[*_~`]/g, ''); // names must not break WhatsApp formatting

  function message(st, type, link) {
    const names = st.setup.teams.map((t) => plain(t.name));
    const lines = [];
    const inn = st.innings[st.innings.length - 1];
    const head = { start: '🏏 *LIVE*', wicket: '☝️ *WICKET*', over: '🏏 *Score update*', result: '🏆 *Result*' }[type] || '🏏 *Score update*';
    lines.push(`${head}: ${names[0]} vs ${names[1]}`);
    if (type === 'start' && st.setup.title) lines.push(plain(st.setup.title));
    if (type === 'wicket' && inn && inn.fow.length) {
      const f = inn.fow[inn.fow.length - 1];
      const b = inn.batters.find((x) => x.id === f.batter);
      lines.push(`${plain(setupName(st, inn.batting, b.id))} ${b.runs} (${b.balls}), ${plain(howOut(st, inn, b))}`);
    }
    if (type === 'result') st.innings.forEach((i) => lines.push(plain(scoreLine(st, i))));
    else if (inn) {
      lines.push(`*${plain(scoreLine(st, inn))}*`);
      if (!inn.closed) {
        const bat = [inn.strike, inn.nonStrike].filter((x) => x !== null).map((id) => {
          const b = inn.batters.find((x) => x.id === id);
          return `${plain(setupName(st, inn.batting, id))} ${b.runs} (${b.balls})`;
        });
        if (type === 'over' && bat.length) lines.push(bat.join(', '));
        const ov = inn.overs[inn.overs.length - 1];
        if (type === 'over' && ov) lines.push(`${ov.complete ? 'Last' : 'This'} over: ${ov.balls.map((x) => x.label).join('  ')}`);
      }
    }
    lines.push(type === 'result' ? `*${plain(statusLine(st))}*` : plain(statusLine(st)));
    if (link) lines.push('', type === 'result' ? `Full scorecard: ${link}` : `Live scoreboard: ${link}`);
    return lines.join('\n');
  }

  return { FORMATS, innName, total, oversOf, kind, lead, isTest, BREAKS, replay, checkSetup, checkTeam, cleanName, oversText, rate, howOut, chase, statusLine, scoreLine, message, playerName: setupName, describe, zone, COLORS, INFO, ScoringError, KINDS, EXTRAS };
});
