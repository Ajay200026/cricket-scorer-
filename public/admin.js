/* Scoring (admin) page. Every ball is saved on this computer first, then sent to the server. */
(function () {
  'use strict';
  const E = window.CricketEngine;
  const { el, sv, board, crease, swapNote, card, report, groundSvg } = window.Board;
  const $ = (id) => document.getElementById(id);
  const app = $('app'), dlg = $('dlg');
  const desktop = window.desktop || null;

  /* ---- Storage ---- */
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const settings = read('cs.settings', { server: '', password: '' });
  const ids = () => read('cs.index', []);
  const loadMatch = (id) => read(`cs.m.${id}`, null);
  const random = (n, chars) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => chars[b % chars.length]).join('');

  let doc = null;        // the open match: { id, key, rev, match, synced, syncedTo }
  let armed = null;      // extra chosen for the next ball
  let nbRuns = 'bat';
  let info = {};         // description of the next ball: length, line, shot, spot
  let msgType = null;    // chosen WhatsApp message, or null for the suggested one
  let error = '';

  const serverUrl = () => settings.server || (desktop ? desktop.url : location.origin);
  const shareBase = () => settings.server || (desktop ? desktop.lanUrl : location.origin);
  const link = () => `${shareBase()}/m/${doc.id}`;
  const password = () => (settings.server || !desktop ? settings.password : desktop.password);
  const localOnly = () => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(new URL(shareBase()).hostname);

  function persist() {
    try { write(`cs.m.${doc.id}`, doc); return true; } catch { error = 'This computer could not save the match. Save a backup file now.'; return false; }
  }

  /* ---- Sending to the server ---- */
  let sending = false, syncState = '', syncText = '';
  const isSynced = () => doc && doc.synced === doc.rev && doc.syncedTo === serverUrl();
  function setSync(state, text) {
    const changed = syncState !== state;
    syncState = state; syncText = text;
    $('sync').className = `sync ${state}`; $('sync').textContent = doc ? text : '';
    return changed;
  }
  async function sync() {
    if (!doc || sending || isSynced()) return;
    sending = true;
    const sent = doc, rev = doc.rev, to = serverUrl();
    let changed = false;
    try {
      const r = await fetch(`${to}/api/matches/${sent.id}`, {
        method: 'PUT', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json', 'X-Match-Key': sent.key, 'X-Scorer-Password': encodeURIComponent(password()) },
        body: JSON.stringify({ rev, match: sent.match }),
      });
      if (r.ok) {
        const first = sent.syncedTo !== to;
        sent.synced = rev; sent.syncedTo = to;
        write(`cs.m.${sent.id}`, sent);
        if (doc === sent) changed = setSync('ok', 'Scoreboard is live') || first;
      } else if (doc === sent) {
        const body = await r.json().catch(() => ({}));
        changed = setSync('bad', r.status === 401 ? 'Not live: check the scorer password in Settings' : `Not live: ${body.error || `server error ${r.status}`}`);
      }
    } catch {
      if (doc === sent) changed = setSync('bad', 'Not live: no connection. Scores are saved here and will be sent later');
    } finally { sending = false; }
    if (changed && !dlg.open) render();
    if (doc && doc.rev !== rev && syncState === 'ok') sync();
  }
  setInterval(sync, 5000);
  window.addEventListener('online', sync);

  /* ---- Changing the match ---- */
  function change(events) {
    const next = { setup: doc.match.setup, events };
    try { E.replay(next); } catch (err) {
      if (!(err instanceof E.ScoringError)) throw err;
      error = err.message; render(); return false;
    }
    doc.match = next; doc.rev += 1; error = ''; armed = null; nbRuns = 'bat'; msgType = null; info = {};
    persist(); render(); sync();
    return true;
  }
  const add = (e) => change([...doc.match.events, e]);
  const undo = () => { if (doc.match.events.length) change(doc.match.events.slice(0, -1)); };

  // Bowling style and batting hand are remembered for each player from their last described ball.
  function known(st, inn) {
    const balls = inn.overs.flatMap((o) => o.balls).filter((b) => b.info).reverse();
    const s = balls.find((b) => b.bowler === inn.bowler && b.info.style), h = [...st.innings].flatMap((i) => (i.batting === inn.batting ? i.overs : [])).flatMap((o) => o.balls).reverse().find((b) => b.striker === inn.strike && b.info && b.info.hand);
    return { style: s ? s.info.style : undefined, hand: h ? h.info.hand : 'right' };
  }
  function withInfo(e) {
    if (!Object.values(info).some(Boolean)) return;
    const st = E.replay(doc.match);
    e.info = JSON.parse(JSON.stringify({ ...known(st, st.innings[st.innings.length - 1]), ...info }));
  }
  function scoreRuns(runs) {
    const e = { t: 'ball', runs, extra: armed };
    if (armed === 'noball') e.nbRuns = nbRuns;
    withInfo(e); add(e);
  }
  function arm(x) { armed = armed === x ? null : x; error = ''; render(); }

  /* ---- Dialog helper ---- */
  function openDialog(title, body, okText, onOk, danger) {
    const err = el('p', { class: 'error', role: 'alert' });
    const form = el('form', { class: 'stack', on: { submit: (ev) => { ev.preventDefault(); const m = onOk(); if (m) err.textContent = m; else { dlg.close(); render(); } } } },
      el('h2', {}, title), body, err,
      el('div', { class: 'row' }, el('button', { class: danger ? 'out' : 'primary', type: 'submit' }, okText), el('button', { type: 'button', on: { click: () => dlg.close() } }, 'Cancel')));
    dlg.replaceChildren(form); dlg.showModal();
  }
  const select = (options, value) => {
    const s = el('select', {}, options.map(([v, t]) => el('option', { value: String(v) }, t)));
    if (value != null) s.value = String(value);
    return s;
  };

  /* ---- Screens ---- */
  function home() {
    doc = null; setSync('', '');
    const list = ids().map((id) => [id, loadMatch(id)]).filter(([, d]) => d);
    const items = list.map(([id, d]) => {
      const st = E.replay(d.match);
      const inn = st.innings[st.innings.length - 1];
      return el('li', {}, el('div', {}, el('strong', {}, st.setup.teams.map((t) => t.name).join(' vs ')),
        el('div', { class: 'small muted' }, `${inn ? `${E.scoreLine(st, inn)}. ` : ''}${E.statusLine(st)}`)),
      el('button', { on: { click: () => open(id) } }, st.phase === 'done' ? 'View' : 'Continue'),
      el('button', { 'aria-label': `Remove ${st.setup.teams.map((t) => t.name).join(' vs ')}`, on: { click: () => openDialog('Remove this match?', el('p', {}, 'It is removed from this computer and can no longer be scored here. A scoreboard already online stays online.'), 'Remove match', () => { write('cs.index', ids().filter((x) => x !== id)); localStorage.removeItem(`cs.m.${id}`); home(); }, true) } }, 'Remove'));
    });
    app.replaceChildren(el('div', { class: 'row' }, el('button', { class: 'primary', on: { click: setupScreen } }, 'New match'), el('button', { on: { click: restore } }, 'Open backup file')),
      el('section', { class: 'card' }, el('h2', {}, 'Your matches'), items.length ? el('ul', { class: 'matches' }, items) : el('p', { class: 'muted' }, 'No matches yet. Choose New match to add the teams and start scoring.')));
  }

  function open(id) {
    doc = loadMatch(id); armed = null; error = ''; msgType = null; info = {};
    if (isSynced()) setSync('ok', 'Scoreboard is live'); else setSync('', 'Sending the scoreboard…');
    render(); sync();
  }
  function store(d) { write(`cs.m.${d.id}`, d); write('cs.index', [d.id, ...ids().filter((x) => x !== d.id)]); }

  function backup() {
    const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ app: 'cricket-scorer', id: doc.id, key: doc.key, rev: doc.rev, match: doc.match })], { type: 'application/json' })), download: `match-${doc.id}.json` });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function restore() {
    const input = el('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      try {
        const d = JSON.parse(await input.files[0].text());
        if (d.app !== 'cricket-scorer' || !/^[a-z0-9]{10}$/.test(d.id) || typeof d.key !== 'string' || !Number.isInteger(d.rev)) throw new Error();
        E.replay(d.match);
        const have = loadMatch(d.id);
        if (!have || have.rev < d.rev) store({ id: d.id, key: d.key, rev: d.rev, match: d.match, synced: 0, syncedTo: '' });
        open(d.id);
      } catch { openDialog('This file could not be opened', el('p', {}, 'Choose a match backup saved by Cricket Scorer.'), 'OK', () => ''); }
    });
    input.click();
  }

  function setupScreen() {
    doc = null; setSync('', '');
    const f = {
      title: el('input', { maxlength: 80 }), venue: el('input', { maxlength: 80 }),
      n: [el('input', { maxlength: 40, required: true }), el('input', { maxlength: 40, required: true })],
      p: [el('textarea', { spellcheck: 'false' }), el('textarea', { spellcheck: 'false' })],
      overs: el('input', { type: 'number', min: 1, max: 100, value: 20, required: true }), max: el('input', { type: 'number', min: 0, max: 100, value: 4, required: true }),
      color: ['blue', 'red'],
      toss: select([[0, 'Team 1'], [1, 'Team 2']]), dec: select([['bat', 'Bat'], ['bowl', 'Bowl']]),
    };
    const names = () => f.n.forEach((x, i) => { f.toss.options[i].textContent = x.value.trim() || `Team ${i + 1}`; });
    f.n.forEach((x) => x.addEventListener('input', names));
    f.overs.addEventListener('input', () => { f.max.value = Math.ceil((Number(f.overs.value) || 0) / 5); });
    const err = el('p', { class: 'error', role: 'alert' });
    const swatches = (i) => {
      const box = el('div', { class: 'swatches', role: 'group', 'aria-label': `Team ${i + 1} colour` });
      const paint = () => box.replaceChildren(...Object.entries(E.COLORS).map(([k, c]) => el('button', { type: 'button', style: { '--c': c }, 'aria-label': k, title: k, 'aria-pressed': String(f.color[i] === k), on: { click: () => { f.color[i] = k; paint(); } } })));
      paint(); return box;
    };
    const team = (i) => el('section', { class: 'card stack' }, el('label', {}, `Team ${i + 1} name`, f.n[i]), swatches(i),
      el('label', {}, 'Players ', el('span', { class: 'muted' }, '(one on each line, 2 to 15)'), f.p[i]),
      el('button', { type: 'button', on: { click: () => { f.p[i].value = Array.from({ length: 11 }, (_, k) => `Player ${k + 1}`).join('\n'); } } }, 'Use Player 1 to Player 11'));
    const submit = (ev) => {
      ev.preventDefault();
      const winner = Number(f.toss.value), decision = f.dec.value;
      const setup = {
        title: f.title.value, venue: f.venue.value, overs: Number(f.overs.value), maxPerBowler: Number(f.max.value),
        teams: f.n.map((x, i) => ({ name: x.value, color: f.color[i], players: f.p[i].value.split('\n').map((s) => s.trim()).filter(Boolean) })),
        toss: { winner, decision }, battingFirst: decision === 'bat' ? winner : 1 - winner,
      };
      try {
        const clean = E.checkSetup(setup);
        const d = { id: random(10, 'abcdefghijkmnpqrstuvwxyz23456789'), key: random(40, 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789'), rev: 1, match: { setup: clean, events: [] }, synced: 0, syncedTo: '' };
        store(d); open(d.id);
      } catch (e2) { if (!(e2 instanceof E.ScoringError)) throw e2; err.textContent = e2.message; }
    };
    app.replaceChildren(el('form', { on: { submit } }, el('h2', {}, 'New match'),
      el('div', { class: 'grid2' }, team(0), team(1)),
      el('section', { class: 'card stack' },
        el('div', { class: 'grid4' }, el('label', {}, 'Overs a side', f.overs), el('label', {}, 'Most overs per bowler ', f.max, el('span', { class: 'muted small' }, '0 for no limit')), el('label', {}, 'Toss won by', f.toss), el('label', {}, 'Chose to', f.dec)),
        el('div', { class: 'grid2' }, el('label', {}, 'Match title ', el('span', { class: 'muted' }, '(optional)'), f.title), el('label', {}, 'Ground ', el('span', { class: 'muted' }, '(optional)'), f.venue))),
      err, el('div', { class: 'row' }, el('button', { class: 'primary', type: 'submit' }, 'Create match'), el('button', { type: 'button', on: { click: home } }, 'Cancel'))));
    f.n[0].focus();
  }

  /* ---- Scoring screen ---- */
  function picker(title, list, onPick, note) {
    return el('section', { class: 'card' }, el('h2', {}, title), note && el('p', { class: 'muted small' }, note),
      el('div', { class: 'picks' }, list.map(([id, name, sub]) => el('button', { on: { click: () => onPick(id) } }, name, sub && el('small', {}, sub)))),
      el('p', { class: 'error', role: 'alert' }, error),
      doc.match.events.length > 0 && el('div', { class: 'row' }, el('button', { on: { click: undo } }, 'Undo last entry')));
  }
  const players = (st, t) => st.setup.teams[t].players.map((n, i) => [i, n]);
  function bowlers(st, inn) {
    return players(st, inn.bowling).filter(([i]) => i !== inn.lastBowler && i !== inn.bowler).map(([i, n]) => {
      const b = inn.bowlers.find((x) => x.id === i);
      const full = b && st.setup.maxPerBowler && b.balls >= st.setup.maxPerBowler * 6;
      return full ? null : [i, n, b ? `${E.oversText(b.balls)}-${b.maidens}-${b.runs}-${b.wickets}` : null];
    }).filter(Boolean).sort((a, b) => (b[2] ? 1 : 0) - (a[2] ? 1 : 0));
  }
  function batters(st, inn) {
    return players(st, inn.batting).filter(([i]) => { const b = inn.batters.find((x) => x.id === i); return !b || b.status === 'retired hurt'; })
      .map(([i, n]) => [i, n, inn.batters.some((x) => x.id === i) ? 'Retired hurt, can return' : null]);
  }

  function openersPanel(st) {
    const second = st.innings.length === 1;
    const bat = second ? 1 - st.setup.battingFirst : st.setup.battingFirst;
    const bp = players(st, bat), fp = players(st, 1 - bat);
    const s = select(bp, 0), n = select(bp, 1), b = select(fp, fp.length - 1);
    return el('form', { class: 'card stack', on: { submit: (ev) => { ev.preventDefault(); add({ t: 'openers', striker: +s.value, nonStriker: +n.value, bowler: +b.value }); } } },
      el('h2', {}, `${second ? 'Second' : 'First'} innings: ${st.setup.teams[bat].name} to bat`),
      el('div', { class: 'grid2' }, el('label', {}, 'On strike', s), el('label', {}, 'Other batter', n), el('label', {}, 'Opening bowler', b)),
      el('p', { class: 'error', role: 'alert' }, error),
      el('div', { class: 'row' }, el('button', { class: 'primary', type: 'submit' }, 'Start innings'), doc.match.events.length > 0 && el('button', { type: 'button', on: { click: undo } }, 'Undo last entry')));
  }

  const EXTRA = { wide: ['Wide', 'd'], noball: ['No-ball', 'n'], bye: ['Bye', 'b'], legbye: ['Leg bye', 'l'] };
  function padPanel(st, inn) {
    const hint = armed === 'wide' ? 'Wide: now press the runs they ran as well, or 0 for just the wide.'
      : armed === 'noball' ? 'No-ball: now press the runs scored, or 0 for just the no-ball.'
      : armed ? `${EXTRA[armed][0]}s: now press how many.` : 'Keys: 0 to 6 runs, D wide, N no-ball, B bye, L leg bye, W wicket, U undo.';
    return el('section', { class: 'card' },
      el('h2', {}, `${E.playerName(st, inn.bowling, inn.bowler)} to ${E.playerName(st, inn.batting, inn.strike)}`),
      el('div', { class: 'pad' }, [0, 1, 2, 3, 4, 5, 6].map((r) => el('button', { class: !armed && (r === 4 || r === 6) ? 'hot' : null, disabled: r === 0 && (armed === 'bye' || armed === 'legbye'), 'aria-label': `${r} runs`, on: { click: () => scoreRuns(r) } }, String(r))),
        el('button', { class: 'undo', on: { click: undo } }, 'Undo')),
      el('div', { class: 'row' }, Object.entries(EXTRA).map(([k, [t]]) => el('button', { 'aria-pressed': String(armed === k), on: { click: () => arm(k) } }, t)),
        el('button', { class: 'out', on: { click: () => wicketDialog(st, inn) } }, 'Wicket')),
      armed === 'noball' && el('div', { class: 'row', role: 'group', 'aria-label': 'No-ball runs came from' }, [['bat', 'Off the bat'], ['bye', 'Byes'], ['legbye', 'Leg byes']].map(([k, t]) => el('button', { 'aria-pressed': String(nbRuns === k), on: { click: () => { nbRuns = k; render(); } } }, t))),
      el('p', { class: 'hint' }, hint), el('p', { class: 'error', role: 'alert' }, error),
      el('div', { class: 'row' },
        el('button', { on: { click: () => add({ t: 'swap' }) } }, 'Swap strike'),
        el('button', { on: { click: () => bowlerDialog(st, inn) } }, 'Change bowler'),
        el('button', { on: { click: () => retireDialog(st, inn) } }, 'Batter retires'),
        el('button', { on: { click: () => endDialog(st) } }, 'End early')));
  }

  function tellPanel(st, inn) {
    const now = { ...known(st, inn), ...info };
    const short = { wideoff: 'Wide off', outoff: 'Outside off', off: 'Off stump', middle: 'Middle', leg: 'Leg stump', downleg: 'Down leg' };
    const group = (key, title, opts) => el('div', { role: 'group', 'aria-label': title }, el('span', {}, title), opts.map(([k, t]) => el('button', { 'aria-pressed': String(now[key] === k), on: { click: () => { info[key] = info[key] === k ? undefined : k; render(); } } }, t)));
    const place = (ev) => {
      const b = ev.currentTarget.getBoundingClientRect();
      let x = ((ev.clientX - b.left) / b.width) * 212 - 106, y = ((ev.clientY - b.top) / b.height) * 212 - 106;
      const d = Math.hypot(x, y); if (d > 100) { x *= 100 / d; y *= 100 / d; }
      info.spot = [Math.round(x), Math.round(y)]; render();
    };
    const mark = info.spot && [sv('line', { x1: 0, y1: -15, x2: info.spot[0], y2: info.spot[1], stroke: '#ffd166', 'stroke-width': 2.5 }), sv('circle', { cx: info.spot[0], cy: info.spot[1], r: 6, fill: '#fff' })];
    const label = (x, y, t) => sv('text', { x, y, 'text-anchor': 'middle', fill: '#dfe9e1', 'font-size': 11 }, t);
    const offLeft = now.hand !== 'left';
    return el('section', { class: 'card' }, el('h2', {}, 'Describe this ball'),
      el('p', { class: 'muted small' }, 'Optional. Pick these first, then press the runs. Length and line together show the delivery; a tap on the ground shows the shot.'),
      el('div', { class: 'tell row' },
        el('div', { class: 'chips' },
          group('style', 'Bowling', Object.entries(E.INFO.style)), group('length', 'Length', Object.entries(E.INFO.length)), group('line', 'Line', Object.entries(short)),
          group('shot', 'Shot', Object.entries(E.INFO.shot)), group('hand', 'Batter', Object.entries(E.INFO.hand))),
        el('div', {}, groundSvg([label(0, -88, 'Wicketkeeper'), label(0, 94, 'Bowler'), label(-72, 4, offLeft ? 'Off side' : 'Leg side'), label(72, 4, offLeft ? 'Leg side' : 'Off side'), mark || []], { class: 'ground', role: 'button', 'aria-label': 'Ground. Tap where the ball went.', on: { click: place } }),
          el('p', { class: 'small muted' }, info.spot ? `Ball went ${E.zone(info.spot, now.hand)}.` : 'Tap where the ball went.'))));
  }

  function correctBall(b) {
    const old = doc.match.events[b.ev];
    const extra = select([['', 'Runs off the bat'], ['wide', 'Wide'], ['noball', 'No-ball'], ['bye', 'Bye'], ['legbye', 'Leg bye']], old.extra || '');
    const runs = el('input', { type: 'number', min: 0, max: 12, value: old.runs, required: true });
    openDialog(`Correct ball ${b.at}`, el('div', { class: 'stack' }, el('div', { class: 'grid2' }, el('label', {}, 'Type', extra), el('label', {}, 'Runs ', el('span', { class: 'muted' }, '(not counting the wide or no-ball run)'), runs)),
      el('p', { class: 'muted small' }, 'Strike, totals and figures after this ball are worked out again.')), 'Save correction', () => {
      const e = { ...old, extra: extra.value || null, runs: Number(runs.value) };
      if (e.extra !== 'noball') delete e.nbRuns;
      const ev = doc.match.events.slice(); ev[b.ev] = e;
      return change(ev) ? '' : `${takeError()}. This correction does not fit the balls after it, so nothing was changed.`;
    });
  }

  function namesDialog() {
    const boxes = doc.match.setup.teams.map((t) => el('textarea', { spellcheck: 'false' }));
    doc.match.setup.teams.forEach((t, i) => { boxes[i].value = t.players.join('\n'); });
    openDialog('Edit player names', el('div', { class: 'stack' }, el('p', { class: 'muted' }, 'Correct the spelling and keep the same order. New players can be added at the end.'), el('div', { class: 'grid2' }, doc.match.setup.teams.map((t, i) => el('label', {}, t.name, boxes[i])))), 'Save names', () => {
      const teams = doc.match.setup.teams.map((t, i) => ({ ...t, players: boxes[i].value.split('\n').map((x) => x.trim()).filter(Boolean) }));
      if (teams.some((t, i) => t.players.length < doc.match.setup.teams[i].players.length)) return 'A player is missing. Names can be changed or added, but not removed.';
      const next = { setup: { ...doc.match.setup, teams }, events: doc.match.events };
      try { next.setup = E.checkSetup(next.setup); E.replay(next); } catch (err) { if (!(err instanceof E.ScoringError)) throw err; return err.message; }
      doc.match = next; doc.rev += 1; persist(); sync(); return '';
    });
  }

  function wicketDialog(st, inn) {
    const names = { bowled: 'Bowled', caught: 'Caught', lbw: 'LBW', runout: 'Run out', stumped: 'Stumped', hitwicket: 'Hit wicket' };
    const allowed = armed === 'wide' ? ['stumped', 'runout', 'hitwicket'] : armed ? ['runout'] : Object.keys(names);
    const kind = select(allowed.map((k) => [k, names[k]]));
    const fielder = select([['', 'Not recorded'], ...players(st, inn.bowling)], '');
    const who = select([[inn.strike, `${E.playerName(st, inn.batting, inn.strike)} (on strike)`], [inn.nonStrike, E.playerName(st, inn.batting, inn.nonStrike)]]);
    const end = select([['striker', "Striker's end (wicketkeeper)"], ['bowler', "Bowler's end"]]);
    const runs = el('input', { type: 'number', min: armed === 'bye' || armed === 'legbye' ? 1 : 0, max: 6, value: armed === 'bye' || armed === 'legbye' ? 1 : 0, required: true });
    const fl = el('label', {}, 'Fielder', fielder);
    const ro = el('div', { class: 'grid2' }, el('label', {}, 'Who is out?', who), el('label', {}, 'Which end was the wicket broken?', end), el('label', {}, 'Runs completed before the run out', runs));
    const show = () => { fl.hidden = !['caught', 'runout', 'stumped'].includes(kind.value); ro.hidden = kind.value !== 'runout'; };
    kind.addEventListener('change', show); show();
    openDialog(armed ? `Wicket off a ${EXTRA[armed][0].toLowerCase()}` : 'Wicket', el('div', { class: 'stack' }, el('label', {}, 'How out?', kind), ro, fl), 'Record wicket', () => {
      const run = kind.value === 'runout';
      const e = { t: 'ball', runs: run ? Number(runs.value) : 0, extra: armed, wicket: { kind: kind.value, out: run ? +who.value : inn.strike, end: run ? end.value : 'striker', fielder: fl.hidden || fielder.value === '' ? null : +fielder.value } };
      if (armed === 'noball') e.nbRuns = nbRuns;
      withInfo(e); return add(e) ? '' : takeError();
    });
  }
  function takeError() { const m = error; error = ''; return m; }
  function bowlerDialog(st, inn) {
    const s = select(bowlers(st, inn));
    openDialog('Change bowler during the over', el('div', { class: 'stack' }, el('p', { class: 'muted' }, 'Use this if the bowler is injured, or if the wrong bowler was chosen and no ball has been recorded.'), el('label', {}, 'New bowler', s)), 'Change bowler', () => {
      const ev = doc.match.events, last = ev[ev.length - 1];
      // Nothing bowled yet: replace the wrong choice instead of adding a second bowler
      if (last && last.t === 'bowler') return change([...ev.slice(0, -1), { t: 'bowler', id: +s.value }]) ? '' : takeError();
      return add({ t: 'bowler', id: +s.value }) ? '' : takeError();
    });
  }
  function retireDialog(st, inn) {
    const who = select([inn.strike, inn.nonStrike].map((i) => [i, E.playerName(st, inn.batting, i)]));
    const why = select([['hurt', 'Injured or ill (can bat again)'], ['out', 'Retired out']]);
    openDialog('Batter retires', el('div', { class: 'grid2' }, el('label', {}, 'Batter', who), el('label', {}, 'Reason', why)), 'Retire batter', () => (add({ t: 'retire', id: +who.value, hurt: why.value === 'hurt' }) ? '' : takeError()));
  }
  function endDialog(st) {
    const what = select([['close', st.innings.length === 1 ? 'End this innings and start the next' : 'End this innings and decide the result'], ['abandon', 'Abandon the match (no result)']]);
    openDialog('End early', el('label', {}, 'What do you want to do?', what), 'End now', () => (add({ t: what.value }) ? '' : takeError()), true);
  }

  /* ---- WhatsApp ---- */
  function whatsapp(st) {
    const inn = st.innings[st.innings.length - 1];
    const live = doc.syncedTo === serverUrl();
    const suggested = st.phase === 'done' ? 'result' : !inn ? 'start' : inn.overs.length && inn.overs[inn.overs.length - 1].balls.slice(-1)[0].wicket ? 'wicket' : inn.overs.length ? 'over' : 'start';
    const type = msgType || suggested;
    const text = E.message(st, type, link());
    const types = [['start', 'Match started'], ['over', 'Score'], ['wicket', 'Wicket'], ['result', 'Result']];
    const usable = { start: true, over: !!inn, wicket: !!(inn && inn.fow.length), result: st.phase === 'done' };
    const copy = el('button', { on: { click: async () => { copy.textContent = (await copyText(text)) ? 'Copied' : 'Copy failed'; setTimeout(() => { copy.textContent = 'Copy message'; }, 1500); } } }, 'Copy message');
    return el('section', { class: 'card' }, el('h2', {}, 'Share to WhatsApp group'),
      !live ? el('p', { class: 'note' }, 'The scoreboard is not online yet, so the link will not open. You can keep scoring.')
        : localOnly() && el('p', { class: 'note' }, `${/\/\/(localhost|127\.)/.test(shareBase()) ? 'This link only opens on this computer.' : 'This link only opens on phones using the same Wi-Fi as this computer.'} To reach everyone in the group, add your online server in Settings.`),
      el('div', { class: 'row', role: 'group', 'aria-label': 'Message type' }, types.map(([k, t]) => el('button', { 'aria-pressed': String(type === k), disabled: !usable[k], on: { click: () => { msgType = k; render(); } } }, t))),
      el('pre', { class: 'msg' }, text),
      el('div', { class: 'row' }, el('button', { class: 'wa', disabled: !live, on: { click: () => window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener') } }, 'Send on WhatsApp'), copy,
        el('button', { disabled: !live, on: { click: () => window.open(link(), '_blank', 'noopener') } }, 'Open scoreboard')),
      el('p', { class: 'small muted' }, 'WhatsApp opens with this message ready. Choose your group and press Send.'));
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch {
      const a = el('textarea', {}); a.value = t; document.body.append(a); a.select();
      const ok = document.execCommand('copy'); a.remove(); return ok;
    }
  }

  function render() {
    if (!doc) return;
    const st = E.replay(doc.match);
    const inn = st.innings[st.innings.length - 1];
    let panel;
    if (st.phase === 'done') panel = el('section', { class: 'card' }, el('h2', {}, st.result.text), el('p', { class: 'muted' }, 'Share the result with your group. If the last entry was wrong, undo it.'), el('div', { class: 'row' }, el('button', { on: { click: undo } }, 'Undo last entry')));
    else if (st.need === 'openers') panel = openersPanel(st);
    else if (st.need === 'batter') panel = picker('Who is the next batter?', batters(st, inn), (id) => add({ t: 'batter', id }), `They will be ${inn.strike === null ? 'on strike' : "at the bowler's end"}.`);
    else if (st.need === 'bowler') panel = picker('Who bowls the next over?', bowlers(st, inn), (id) => add({ t: 'bowler', id }));
    else panel = padPanel(st, inn);
    app.replaceChildren(el('div', { class: 'scoring' },
      el('div', {}, board(st), swapNote(st), crease(st), panel, st.need === 'ball' && tellPanel(st, inn), inn && report(st, inn, correctBall, 3)),
      el('div', {}, whatsapp(st), ...st.innings.slice().reverse().map((i) => card(st, i)), el('section', { class: 'card' }, el('h2', {}, 'Match tools'), el('div', { class: 'row' }, el('button', { on: { click: namesDialog } }, 'Edit player names')), el('h3', {}, 'Backup'), el('p', { class: 'small muted' }, 'Saves the whole match, including permission to keep scoring it. Do not share this file in the group.'), el('div', { class: 'row' }, el('button', { on: { click: backup } }, 'Save backup file'))))));
  }

  document.addEventListener('keydown', (ev) => {
    if (!doc || dlg.open || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
    const st = E.replay(doc.match), k = ev.key.toLowerCase();
    if (k === 'u') { ev.preventDefault(); return undo(); }
    if (st.need !== 'ball') return;
    if (/^[0-6]$/.test(k)) { if (k === '0' && (armed === 'bye' || armed === 'legbye')) return; ev.preventDefault(); return scoreRuns(+k); }
    if (k === 'w') { ev.preventDefault(); return wicketDialog(st, st.innings[st.innings.length - 1]); }
    if (k === 'escape' && armed) return arm(armed);
    const x = Object.keys(EXTRA).find((e) => EXTRA[e][1] === k);
    if (x) arm(x);
  });

  function settingsDialog() {
    const s = el('input', { type: 'url', placeholder: desktop ? 'https://scores.example.com' : location.origin, value: settings.server });
    const p = el('input', { type: 'password', autocomplete: 'off', value: settings.password });
    openDialog('Settings', el('div', { class: 'stack' },
      el('label', {}, 'Online server address', s, el('span', { class: 'muted small' }, desktop ? 'Leave empty to share only on this Wi-Fi.' : 'Leave empty to use this site.')),
      el('label', {}, 'Scorer password', p, el('span', { class: 'muted small' }, 'The SCORER_PASSWORD set on the server.'))), 'Save settings', () => {
      let url = s.value.trim();
      if (url) { try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw new Error(); url = u.origin; } catch { return 'Enter a full address, such as https://scores.example.com'; } }
      settings.server = url; settings.password = p.value; write('cs.settings', settings);
      if (doc) setSync('', 'Sending the scoreboard…');
      sync(); return '';
    });
  }
  $('btn-home').addEventListener('click', home);
  $('btn-settings').addEventListener('click', settingsDialog);
  home();
  if (!desktop && !settings.password) settingsDialog();
})();
