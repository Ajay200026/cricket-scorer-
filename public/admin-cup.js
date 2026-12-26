/* Tournament screens of the scoring page. admin.js passes in what they share. */
(function () {
  'use strict';
  const E = window.CricketEngine, C = window.Cup, Stats = window.Stats, B = window.CupBoard, { el } = window.Board;

  window.CupAdmin = (ctx) => {
    const { app, openDialog, select, loadMatch, swatches } = ctx;
    let cur = null, msg = 'table', opened = null;
    const eleven = () => Array.from({ length: 11 }, (_, k) => `Player ${k + 1}`).join('\n');
    const lines = (box) => box.value.split('\n').map((s) => s.trim()).filter(Boolean);
    const figures = new Map(); // match id -> { rev, value }
    function people(id) {
      const d = loadMatch(id); if (!d) return null;
      if (!figures.has(id) || figures.get(id).rev !== d.rev) figures.set(id, { rev: d.rev, value: Stats.match(d.match) });
      return figures.get(id).value;
    }
    const seen = new Map(); // match id -> { rev, value }
    function digest(id) {
      const d = loadMatch(id);
      if (!d) return null;
      const s = seen.get(id);
      if (s && s.rev === d.rev) return s.value;
      const value = C.digest(d.match); seen.set(id, { rev: d.rev, value }); return value;
    }
    const viewOf = (cup) => C.view(cup, Object.fromEntries(cup.fixtures.filter((f) => f.match).map((f) => [f.match, digest(f.match)]).filter(([, d]) => d)));
    /* Returns '' when saved, or what is wrong. */
    function change(fn) {
      const next = structuredClone(cur.cup); fn(next);
      try { cur.cup = C.check(next); } catch (err) { if (!(err instanceof E.ScoringError)) throw err; return err.message; }
      cur.rev += 1;
      return ctx.saveCup(cur) ? '' : 'This computer could not save the tournament. Save a backup file now.';
    }
    const fixture = (cup, id) => cup.fixtures.find((f) => f.id === id);

    /* ---- New tournament ---- */
    function setup() {
      const num = (v, min, max) => el('input', { type: 'number', min, max, value: v, required: true });
      const f = { name: el('input', { maxlength: 60, required: true }), overs: num(20, 1, 100), max: num(4, 0, 100), win: num(2, 1, 20), draw: num(1, 0, 20), finals: select([[4, 'Top 4: semi-finals and final'], [2, 'Top 2: final only'], [0, 'No finals: top of the table wins']], 4) };
      const kind = select([...E.FORMATS.map(([k, t]) => [k, t]), ['own', 'Other number of overs']], 'T20'); ctx.formatPicker(kind, f.overs, f.max);
      const colors = Object.keys(E.COLORS), teams = [], list = el('div', { class: 'grid2 teams' }), count = el('p', { class: 'muted' }), err = el('p', { class: 'error', role: 'alert' });
      const addTeam = (focus) => {
        const t = { name: el('input', { maxlength: 40, required: true }), players: el('textarea', { spellcheck: 'false', class: 'short' }), color: colors[teams.length % colors.length] };
        teams.push(t); draw(); if (focus) t.name.focus();
      };
      function draw() {
        list.replaceChildren(...teams.map((t, i) => el('section', { class: 'card stack' }, ctx.teamPicker(i, (s) => { t.name.value = s.name; t.players.value = s.players.join('\n'); t.color = s.color; draw(); }), el('label', {}, `Team ${i + 1} name`, t.name), swatches(`Team ${i + 1} colour`, () => t.color, (k) => { t.color = k; }),
          el('label', {}, 'Players ', el('span', { class: 'muted' }, '(one on each line, 2 to 15)'), t.players),
          el('div', { class: 'row' }, el('button', { type: 'button', on: { click: () => { t.players.value = eleven(); } } }, 'Use Player 1 to Player 11'), teams.length > 2 && el('button', { type: 'button', 'aria-label': `Remove team ${i + 1}`, on: { click: () => { teams.splice(i, 1); draw(); } } }, 'Remove')))));
        tell();
      }
      const tell = () => { const n = teams.length, k = Number(f.finals.value); count.textContent = `${n} teams make ${(n * (n - 1)) / 2} league matches, so every team plays every other team once${k ? `, and then ${k === 4 ? '2 semi-finals and a final' : 'a final'}` : ''}. You can change the matches afterwards.`; };
      f.finals.addEventListener('change', tell);
      for (let i = 0; i < 4; i++) addTeam();
      const submit = (ev) => {
        ev.preventDefault();
        try {
          const cup = C.create({ name: f.name.value, overs: Number(f.overs.value), maxPerBowler: Number(f.max.value), rules: { win: Number(f.win.value), draw: Number(f.draw.value), finals: Number(f.finals.value) }, teams: teams.map((t) => ({ name: t.name.value, color: t.color, players: lines(t.players) })) });
          ctx.keepTeams(cup.teams); ctx.openCup(ctx.newCup(cup).id);
        } catch (e2) { if (!(e2 instanceof E.ScoringError)) throw e2; err.textContent = e2.message; }
      };
      app.replaceChildren(el('form', { on: { submit } }, el('h2', {}, 'New tournament'),
        el('section', { class: 'card stack' }, el('label', {}, 'Tournament name', f.name),
          el('div', { class: 'grid4' }, el('label', {}, 'Overs a side', f.overs), el('label', {}, 'Most overs per bowler ', f.max, el('span', { class: 'muted small' }, '0 for no limit')), el('label', {}, 'Points for a win', f.win), el('label', {}, 'Points for a tie or no result', f.draw)),
          el('div', { class: 'grid2' }, el('label', {}, 'Match type', kind), el('label', {}, 'Finals', f.finals))),
        list, el('div', { class: 'row' }, el('button', { type: 'button', on: { click: () => { if (teams.length < C.MAX_TEAMS) addTeam(true); } } }, 'Add another team')), count,
        err, el('div', { class: 'row' }, el('button', { class: 'primary', type: 'submit' }, 'Create tournament'), el('button', { type: 'button', on: { click: ctx.home } }, 'Cancel'))));
      f.name.focus();
    }

    /* ---- Playing a match ---- */
    function start(x) {
      const cup = cur.cup, two = [cup.teams[x.a], cup.teams[x.b]];
      const umpires = el('input', { maxlength: 100 });
      const toss = select([[0, two[0].name], [1, two[1].name]]), dec = select([['bat', 'Bat'], ['bowl', 'Bowl']]);
      const boxes = two.map((t) => { const b = el('textarea', { spellcheck: 'false' }); b.value = t.players.join('\n'); return b; });
      openDialog(`Start ${x.label}`, el('div', { class: 'stack' },
        el('div', { class: 'grid2' }, el('label', {}, 'Toss won by', toss), el('label', {}, 'Chose to', dec)),
        el('p', { class: 'muted small' }, 'Remove anyone who is not playing today. A side is all out when its listed players are out.'),
        el('div', { class: 'grid2' }, two.map((t, i) => el('label', {}, t.name, boxes[i]))), el('label', {}, 'Umpires ', el('span', { class: 'muted' }, '(optional)'), umpires)), 'Start match', () => {
        const winner = Number(toss.value), decision = dec.value;
        let d;
        try {
          d = ctx.newMatch(E.checkSetup({ title: `${cup.name}, ${x.label}`.slice(0, 80), venue: x.venue, umpires: umpires.value, overs: cup.overs, maxPerBowler: cup.maxPerBowler, toss: { winner, decision }, battingFirst: decision === 'bat' ? winner : 1 - winner, teams: two.map((t, i) => ({ ...t, players: lines(boxes[i]) })) }), cur.id);
        } catch (err) { if (!(err instanceof E.ScoringError)) throw err; return err.message; }
        const bad = change((c) => Object.assign(fixture(c, x.id), { a: x.a, b: x.b, match: d.id, decided: null }));
        if (bad) { ctx.dropMatch(d.id); return bad; }
        ctx.openMatch(d.id); return '';
      });
    }
    function decide(x) {
      const ko = x.stage !== 'league', opts = [[x.a, x.pick ? x.names[0] : `${x.names[0]} by walkover`], [x.b, x.pick ? x.names[1] : `${x.names[1]} by walkover`], ...(ko ? [] : [['', 'No result (points shared)']])];
      const s = select(opts);
      openDialog(x.pick ? `Who ${x.stage === 'final' ? 'wins' : 'goes through'}?` : 'Result without playing', el('div', { class: 'stack' }, el('p', { class: 'muted' }, x.pick ? 'The match had no winner. If you play a super over, open the match and press Play a super over. Otherwise choose the team that won your tie-break, such as a coin toss.' : 'Use this if a team did not come or the match cannot be played. It does not change the net run rate.'), el('label', {}, x.pick ? 'Team' : 'Result', s)), 'Save result',
        () => change((c) => Object.assign(fixture(c, x.id), { a: x.a, b: x.b, decided: { winner: s.value === '' ? null : Number(s.value) } })));
    }
    function reset(x) {
      const ko = x.stage !== 'league';
      openDialog(x.match ? 'Delete this score?' : 'Clear this result?', el('p', {}, x.match ? `Every ball recorded in ${x.names.join(' vs ')} is removed from this computer, and the match can be played again.` : 'The match goes back to the coming matches.'), x.match ? 'Delete score' : 'Clear result', () => {
        const id = x.match, bad = change((c) => Object.assign(fixture(c, x.id), { match: null, decided: null, ...(ko ? { a: null, b: null } : {}) }));
        if (!bad && id) ctx.dropMatch(id);
        return bad;
      }, true);
    }
    function edit(x) { // x: a match, or null for a new one
      const cup = cur.cup, names = cup.teams.map((t, i) => [i, t.name]), ko = x && x.stage !== 'league', fixed = ko || (x && x.status !== 'ready');
      const a = select(names, x ? x.a : 0), b = select(names, x ? x.b : 1), when = el('input', { type: 'datetime-local', value: x ? x.when : '' }), venue = el('input', { maxlength: 80, value: x ? x.venue : '' });
      openDialog(x ? `Edit ${x.label}` : 'Add a match', el('div', { class: 'stack' }, !fixed && el('div', { class: 'grid2' }, el('label', {}, 'Team', a), el('label', {}, 'Against', b)),
        el('div', { class: 'grid2' }, el('label', {}, 'Date and time ', el('span', { class: 'muted' }, '(optional)'), when), el('label', {}, 'Ground ', el('span', { class: 'muted' }, '(optional)'), venue)),
        x && !fixed && el('button', { type: 'button', on: { click: () => remove(x) } }, 'Remove this match')), x ? 'Save match' : 'Add match', () => change((c) => {
        let f = x && fixture(c, x.id);
        if (!f) { f = C.league(C.nextId(c.fixtures), 0, 1); c.fixtures.splice(c.fixtures.filter((q) => q.stage === 'league').length, 0, f); }
        if (!fixed) { f.a = Number(a.value); f.b = Number(b.value); }
        f.when = when.value; f.venue = venue.value.trim();
      }));
    }
    function remove(x) {
      ctx.closeDialog();
      openDialog('Remove this match?', el('p', {}, `${x.names.join(' vs ')} is taken out of the tournament.`), 'Remove match', () => change((c) => { c.fixtures = c.fixtures.filter((f) => f.id !== x.id); }), true);
    }

    /* ---- Tournament settings ---- */
    const finalsBegun = () => cur.cup.fixtures.some((f) => f.stage !== 'league' && f.a !== null);
    function rules() {
      const c0 = cur.cup, num = (v, min, max) => el('input', { type: 'number', min, max, value: v, required: true });
      const name = el('input', { maxlength: 60, required: true, value: c0.name }), overs = num(c0.overs, 1, 100), max = num(c0.maxPerBowler, 0, 100), win = num(c0.rules.win, 1, 20), draw = num(c0.rules.draw, 0, 20);
      const finals = select([[4, 'Top 4: semi-finals and final'], [2, 'Top 2: final only'], [0, 'No finals']], c0.rules.finals); finals.disabled = finalsBegun();
      openDialog('Tournament rules', el('div', { class: 'stack' }, el('label', {}, 'Tournament name', name), el('div', { class: 'grid2' }, el('label', {}, 'Points for a win', win), el('label', {}, 'Points for a tie or no result', draw), el('label', {}, 'Overs a side', overs), el('label', {}, 'Most overs per bowler', max)), el('label', {}, 'Finals', finals),
        el('p', { class: 'muted small' }, 'Points are worked out again for every match. New overs apply to matches you start from now on.')), 'Save rules', () => change((c) => {
        Object.assign(c, { name: name.value, overs: Number(overs.value), maxPerBowler: Number(max.value) }); const k = Number(finals.value);
        if (k !== c.rules.finals) c.fixtures = [...c.fixtures.filter((f) => f.stage === 'league'), ...C.knockouts(k)];
        c.rules = { win: Number(win.value), draw: Number(draw.value), finals: k };
      }));
    }
    function team(i) { // null: a new team
      const t = i === null ? { name: '', color: Object.keys(E.COLORS)[cur.cup.teams.length % 8], players: [] } : cur.cup.teams[i];
      const name = el('input', { maxlength: 40, required: true, value: t.name }), players = el('textarea', { spellcheck: 'false' }); let color = t.color; players.value = t.players.join('\n');
      openDialog(i === null ? 'Add a team' : `Edit ${t.name}`, el('div', { class: 'stack' }, el('label', {}, 'Team name', name), swatches('Team colour', () => color, (k) => { color = k; }), el('label', {}, 'Players ', el('span', { class: 'muted' }, '(one on each line, 2 to 15)'), players),
        el('p', { class: 'muted small' }, i === null ? 'A league match against each of the other teams is added.' : 'Player changes apply to matches you start from now on.')), i === null ? 'Add team' : 'Save team', () => change((c) => {
        const next = { name: name.value, color, players: lines(players) };
        if (i !== null) { c.teams[i] = next; return; }
        const me = c.teams.push(next) - 1, fin = c.fixtures.filter((f) => f.stage !== 'league'); c.fixtures = c.fixtures.filter((f) => f.stage === 'league');
        for (let o = 0; o < me; o++) c.fixtures.push(C.league(C.nextId(c.fixtures), o, me));
        c.fixtures.push(...fin);
      }));
    }

    /* ---- Tournament screen ---- */
    function actions(x) {
      const b = (text, fn, cls) => el('button', { class: cls, on: { click: () => fn(x) }, 'aria-label': `${text}: ${x.label}, ${x.names.join(' vs ')}` }, text);
      if (x.status === 'waiting') return [b('Set time', edit)];
      if (x.status === 'ready') return [b('Start match', start, 'primary'), b('Edit', edit), b('Not played', decide)];
      const out = [];
      if (x.pick) out.push(b(x.stage === 'final' ? 'Choose the winner' : 'Choose who goes through', decide, 'primary'));
      if (x.match) out.push(x.dig ? b(x.status === 'done' || x.pick ? 'Open scorecard' : 'Continue scoring', () => ctx.openMatch(x.match), x.status === 'done' || x.pick ? null : 'primary') : el('span', { class: 'muted small' }, 'This match is on another computer.'));
      out.push(b(x.match ? 'Delete score' : 'Clear result', reset));
      return out;
    }
    function topMessage(all, link) {
      const plain = (s) => s.replace(/[*_~`]/g, ''), out = [`🏆 *${plain(cur.cup.name)}*`], unit = { runs: (t) => `${t.r} runs`, wickets: (t) => `${t.w} wicket${t.w === 1 ? '' : 's'}`, points: (t) => `${t.pts} points` };
      for (const k of Object.keys(unit)) { const top = Stats.board(all, k).slice(0, 3); if (top.length) out.push(`*${Stats.BOARDS[k][0]}*`, ...top.map((t, i) => `${i + 1}. ${plain(t.name)} (${plain(t.side)}): ${unit[k](t)}`)); }
      return [...out, '', `All players: ${link}`].join('\n');
    }
    function share(v, all) {
      const live = cur.syncedTo === ctx.serverUrl(), done = [...v.games, ...v.finals].some((x) => x.status === 'done'), left = [...v.games, ...v.finals].some((x) => x.status !== 'done');
      const usable = { table: true, fixtures: left, results: done, players: all.some((p) => p.r || p.w) }; if (!usable[msg]) msg = 'table';
      const link = ctx.cupLink(cur.id), text = msg === 'players' ? topMessage(all, link) : C.message(cur.cup, v, msg, link);
      return el('section', { class: 'card' }, el('h2', {}, 'Share to WhatsApp group'), ctx.reach(live, 'tournament page'),
        el('div', { class: 'row', role: 'group', 'aria-label': 'Message type' }, [['table', 'Points table'], ['fixtures', 'Coming matches'], ['results', 'Results'], ['players', 'Top players']].map(([k, t]) => el('button', { 'aria-pressed': String(msg === k), disabled: !usable[k], on: { click: () => { msg = k; render(); } } }, t))),
        el('pre', { class: 'msg' }, text), ctx.sendRow(text, live, link, 'Open tournament page'), window.Board.picture(() => window.Picture.table(cur.cup, v), 'points-table'),
        el('p', { class: 'small muted' }, 'Send this link once. The page shows the table, fixtures, results and live scores, and updates by itself.'));
    }
    function render() {
      const top = Stats.cup(cur.cup, viewOf(cur.cup), people);
      if (opened !== cur.id) { opened = cur.id; msg = 'table'; }
      const cup = cur.cup, v = viewOf(cup), all = [...v.finals, ...v.games], pick = (s) => all.filter((x) => x.status === s);
      const now = pick('live'), next = v.games.filter((x) => x.status === 'ready'), done = pick('done').reverse(), fin = v.finals.filter((x) => x.status === 'ready' || x.status === 'waiting');
      app.replaceChildren(el('div', { class: 'scoring' },
        el('div', {}, B.head(cup, v), B.games(cup, 'Playing now', now, actions), v.leagueDone && B.games(cup, 'Finals', fin, actions), next.length > 0 && B.games(cup, 'Coming matches', next, actions),
          !finalsBegun() && el('div', { class: 'row' }, el('button', { on: { click: () => edit(null) } }, 'Add a match')), !v.leagueDone && B.games(cup, 'Finals', fin, actions), B.games(cup, 'Results', done, actions)),
        el('div', {}, B.table(cup, v), share(v, top), top.length > 0 && v.champion !== null && B.awards(top), top.length > 0 && B.leaders(top, render),
          el('section', { class: 'card' }, el('h2', {}, 'Teams and rules'), el('div', { class: 'row' }, cup.teams.map((t, i) => el('button', { on: { click: () => team(i) } }, B.dot(cup, i), t.name))),
            el('div', { class: 'row' }, !finalsBegun() && cup.teams.length < C.MAX_TEAMS && el('button', { on: { click: () => team(null) } }, 'Add a team'), el('button', { on: { click: rules } }, 'Change rules')),
            el('h3', {}, 'Backup'), el('p', { class: 'small muted' }, 'Saves the tournament and all its matches, including permission to keep scoring. Do not share this file in the group.'), el('div', { class: 'row' }, el('button', { on: { click: () => ctx.backupCup(cur) } }, 'Save backup file'))))));
    }
    return { setup, viewOf, set: (d) => { cur = d; }, render };
  };
})();
