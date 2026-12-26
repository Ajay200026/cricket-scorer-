/* Scoring (admin) page. Every ball is saved on this computer first, then sent to the server. */
(function () {
  'use strict';
  const E = window.CricketEngine;
  const { el, sv, board, crease, swapNote, card, report, best, groundSvg } = window.Board, Stats = window.Stats;
  const $ = (id) => document.getElementById(id);
  const app = $('app'), dlg = $('dlg');
  const desktop = window.desktop || null;

  /* ---- Storage ---- */
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const settings = read('cs.settings', { server: '', password: '' });
  const ids = () => read('cs.index', []);
  const loadMatch = (id) => read(`cs.m.${id}`, null);
  const cupIds = () => read('cs.cups', []);
  const loadCup = (id) => read(`cs.t.${id}`, null);
  const random = (n, chars) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => chars[b % chars.length]).join('');

  /* Teams are remembered when a match or tournament is made, so they are typed only once. */
  function savedTeams() {
    let list = read('cs.teams', null);
    if (!list) { // first time: take them from what is already on this computer
      list = [];
      for (const t of [...cupIds().map(loadCup).filter(Boolean).flatMap((c) => c.cup.teams), ...ids().map(loadMatch).filter(Boolean).flatMap((d) => d.match.setup.teams)]) if (!list.some((x) => x.name.toLowerCase() === t.name.toLowerCase())) list.push(t);
      write('cs.teams', list);
    }
    return list;
  }
  const keepTeams = (teams) => { try { const names = teams.map((t) => t.name.toLowerCase()); write('cs.teams', [...teams.map(({ name, color, players }) => ({ name, color, players })), ...savedTeams().filter((t) => !names.includes(t.name.toLowerCase()))].slice(0, 100)); } catch { /* full: the match itself matters more */ } };
  function teamPicker(i, use) {
    const list = savedTeams().slice().sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) return null;
    const s = select([['', 'Choose…'], ...list.map((t, k) => [k, `${t.name} (${t.players.length} players)`])], '');
    s.addEventListener('change', () => { if (s.value !== '') use(list[+s.value]); });
    return el('label', {}, `Team ${i + 1}: use a saved team`, s);
  }

  let doc = null;        // the open match: { id, key, rev, match, synced, syncedTo, cup: id of its tournament }
  let cup = null;        // the open tournament: { id, key, rev, cup, synced, syncedTo }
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
  // Sends the open match or tournament first, then anything else that belongs to a tournament and is not online yet.
  let sending = false, syncState = '', syncText = '';
  const onScreen = () => doc || cup;
  const isSynced = (d) => !!d && d.synced === d.rev && d.syncedTo === serverUrl();
  const slot = (d) => (d.cup && !d.match ? `cs.t.${d.id}` : `cs.m.${d.id}`);
  function setSync(state, text) {
    const changed = syncState !== state;
    syncState = state; syncText = text;
    $('sync').className = `sync ${state}`; $('sync').textContent = onScreen() ? text : '';
    return changed;
  }
  function waiting() {
    const list = [doc, cup];
    for (const id of cupIds()) { const c = cup && cup.id === id ? cup : loadCup(id); if (c) list.push(c, ...c.cup.fixtures.filter((f) => f.match && !(doc && doc.id === f.match)).map((f) => loadMatch(f.match))); }
    return list.filter((d) => d && !isSynced(d));
  }
  async function sendOne(sent) {
    const rev = sent.rev, to = serverUrl(), isCup = slot(sent).startsWith('cs.t.'), mine = () => onScreen() && onScreen().id === sent.id;
    let r;
    try {
      r = await fetch(`${to}/api/${isCup ? 'cups' : 'matches'}/${sent.id}`, {
        method: 'PUT', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json', 'X-Match-Key': sent.key, 'X-Scorer-Password': encodeURIComponent(password()) },
        body: JSON.stringify(isCup ? { rev, cup: sent.cup } : { rev, match: sent.match }),
      });
    } catch {
      return { stop: true, changed: mine() && setSync('bad', 'Not live: no connection. Scores are saved here and will be sent later') };
    }
    if (r.ok) {
      // It may have been opened or changed while it was being sent, so mark the newest copy
      const now = [doc, cup].find((d) => d && d.id === sent.id) || read(slot(sent), null);
      if (!now) return { changed: false };
      const first = now.syncedTo !== to;
      now.synced = rev; now.syncedTo = to; write(slot(now), now);
      return { changed: mine() && (setSync('ok', isCup ? 'Tournament page is live' : 'Scoreboard is live') || first) };
    }
    const body = await r.json().catch(() => ({}));
    return { stop: r.status === 401 || r.status === 429, changed: mine() && setSync('bad', r.status === 401 ? 'Not live: check the scorer password in Settings' : `Not live: ${body.error || `server error ${r.status}`}`) };
  }
  async function sync() {
    if (sending) return;
    sending = true;
    let changed = false; const tried = new Set();
    try {
      for (let d; (d = waiting().find((x) => !tried.has(`${x.id}${x.rev}`)));) {
        tried.add(`${d.id}${d.rev}`);
        const r = await sendOne(d);
        changed = r.changed || changed;
        if (r.stop) break;
      }
    } finally { sending = false; }
    if (changed && !dlg.open) render();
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
    doc = null; cup = null; setSync('', '');
    const cups = cupIds().map(loadCup).filter(Boolean), known = new Set(cups.map((c) => c.id));
    const list = ids().map((id) => [id, loadMatch(id)]).filter(([, d]) => d && !known.has(d.cup));
    const cupItems = cups.map((c) => el('li', {}, el('div', {}, el('strong', {}, c.cup.name), el('div', { class: 'small muted' }, `${window.Cup.headline(c.cup, cupUi.viewOf(c.cup))}.`)),
      el('button', { on: { click: () => openCup(c.id) } }, 'Open'),
      el('button', { 'aria-label': `Remove ${c.cup.name}`, on: { click: () => openDialog('Remove this tournament?', el('p', {}, 'The tournament and all its matches are removed from this computer and can no longer be scored here. Pages already online stay online.'), 'Remove tournament', () => { c.cup.fixtures.forEach((f) => f.match && dropMatch(f.match)); write('cs.cups', cupIds().filter((x) => x !== c.id)); localStorage.removeItem(`cs.t.${c.id}`); home(); }, true) } }, 'Remove')));
    const items = list.map(([id, d]) => {
      const st = E.replay(d.match);
      const inn = st.innings[st.innings.length - 1];
      return el('li', {}, el('div', {}, el('strong', {}, st.setup.teams.map((t) => t.name).join(' vs ')),
        el('div', { class: 'small muted' }, `${inn ? `${E.scoreLine(st, inn)}. ` : ''}${E.statusLine(st)}`)),
      el('button', { on: { click: () => open(id) } }, st.phase === 'done' ? 'View' : 'Continue'),
      el('button', { 'aria-label': `Remove ${st.setup.teams.map((t) => t.name).join(' vs ')}`, on: { click: () => openDialog('Remove this match?', el('p', {}, 'It is removed from this computer and can no longer be scored here. A scoreboard already online stays online.'), 'Remove match', () => { write('cs.index', ids().filter((x) => x !== id)); localStorage.removeItem(`cs.m.${id}`); home(); }, true) } }, 'Remove'));
    });
    app.replaceChildren(...[el('div', { class: 'row' }, el('button', { class: 'primary', on: { click: setupScreen } }, 'New match'), el('button', { class: 'primary', on: { click: () => cupUi.setup() } }, 'New tournament'), ids().length > 0 && el('button', { on: { click: records } }, 'Player records'), savedTeams().length > 0 && el('button', { on: { click: teamsScreen } }, 'Saved teams'), el('button', { on: { click: restore } }, 'Open backup file')),
      cupItems.length > 0 && el('section', { class: 'card' }, el('h2', {}, 'Your tournaments'), el('ul', { class: 'matches' }, cupItems)),
      el('section', { class: 'card' }, el('h2', {}, cupItems.length ? 'Other matches' : 'Your matches'), items.length ? el('ul', { class: 'matches' }, items) : el('p', { class: 'muted' }, cupItems.length ? 'Matches outside a tournament appear here.' : 'No matches yet. Choose New match for one game, or New tournament for fixtures and a points table.'))].filter(Boolean));
  }

  function teamsScreen() {
    doc = null; cup = null; setSync('', '');
    const list = savedTeams().slice().sort((a, b) => a.name.localeCompare(b.name));
    app.replaceChildren(el('button', { class: 'back', on: { click: home } }, 'Back to all matches'), el('section', { class: 'card' }, el('h2', {}, 'Saved teams'), el('p', { class: 'muted' }, 'Teams are saved when you create a match or tournament. Choose them from the list next time.'),
      el('ul', { class: 'matches' }, list.map((t) => el('li', {}, el('div', {}, el('strong', {}, el('i', { class: 'dot', style: { background: E.COLORS[t.color] } }), t.name), el('div', { class: 'small muted' }, t.players.join(', '))),
        el('button', { 'aria-label': `Edit ${t.name}`, on: { click: () => editTeam(t) } }, 'Edit'),
        el('button', { 'aria-label': `Remove ${t.name}`, on: { click: () => openDialog(`Remove ${t.name}?`, el('p', {}, 'It is removed from this list only. Matches already made keep the team.'), 'Remove team', () => { write('cs.teams', savedTeams().filter((x) => x.name !== t.name)); teamsScreen(); }, true) } }, 'Remove'))))));
  }
  function editTeam(t) {
    const name = el('input', { maxlength: 40, required: true, value: t.name }), box = el('textarea', { spellcheck: 'false' }); box.value = t.players.join('\n'); let color = t.color;
    openDialog(`Edit ${t.name}`, el('div', { class: 'stack' }, el('label', {}, 'Team name', name), swatches('Team colour', () => color, (k) => { color = k; }), el('label', {}, 'Players ', el('span', { class: 'muted' }, '(one on each line, 2 to 15)'), box), el('p', { class: 'muted small' }, 'Used for new matches. Matches already made do not change.')), 'Save team', () => {
      let next; try { next = E.checkTeam({ name: name.value, color, players: box.value.split('\n').map((s) => s.trim()).filter(Boolean) }, 0); } catch (err) { if (!(err instanceof E.ScoringError)) throw err; return err.message; }
      write('cs.teams', savedTeams().filter((x) => x.name !== t.name)); keepTeams([next]); teamsScreen(); return '';
    });
  }

  /* Every player in every match on this computer */
  function records() {
    doc = null; cup = null; setSync('', '');
    const list = Stats.total(ids().map(loadMatch).filter(Boolean).reverse().map((d) => ({ label: '', players: Stats.match(d.match) })));
    const show = () => app.replaceChildren(el('button', { class: 'back', on: { click: home } }, 'Back to all matches'), window.CupBoard.leaders(list, show, 'Player records'), el('p', { class: 'small muted' }, 'From all matches on this computer. A player is matched by team and name, so keep the spelling the same.'));
    show(); window.scrollTo(0, 0);
  }

  function open(id) {
    doc = loadMatch(id); armed = null; error = ''; msgType = null; info = {};
    if (doc.cup) cup = loadCup(doc.cup);
    if (isSynced(doc)) setSync('ok', 'Scoreboard is live'); else setSync('', 'Sending the scoreboard…');
    render(); sync();
  }
  function openCup(id) {
    doc = null; cup = loadCup(id); cupUi.set(cup); error = '';
    if (isSynced(cup)) setSync('ok', 'Tournament page is live'); else setSync('', 'Sending the tournament…');
    render(); window.scrollTo(0, 0); sync();
  }
  function store(d) { write(`cs.m.${d.id}`, d); write('cs.index', [d.id, ...ids().filter((x) => x !== d.id)]); }
  function storeCup(d) { write(`cs.t.${d.id}`, d); write('cs.cups', [d.id, ...cupIds().filter((x) => x !== d.id)]); }
  function dropMatch(id) { write('cs.index', ids().filter((x) => x !== id)); localStorage.removeItem(`cs.m.${id}`); }
  const fresh = (extra) => ({ id: random(10, 'abcdefghijkmnpqrstuvwxyz23456789'), key: random(40, 'abcdefghijklmnopqrstuvwxyzABCDEF0123456789'), rev: 1, synced: 0, syncedTo: '', ...extra });
  function download(name, data) {
    const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })), download: name });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const bare = ({ id, key, rev, match, cup: c }) => ({ id, key, rev, match, cup: c });
  const backupCup = (c) => download(`tournament-${c.id}.json`, { app: 'cricket-scorer-cup', id: c.id, key: c.key, rev: c.rev, cup: c.cup, matches: c.cup.fixtures.map((f) => f.match && loadMatch(f.match)).filter(Boolean).map(bare) });

  function backup() {
    download(`match-${doc.id}.json`, { app: 'cricket-scorer', ...bare(doc) });
  }
  function restore() {
    const input = el('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      try {
        const d = JSON.parse(await input.files[0].text());
        const okId = (x) => /^[a-z0-9]{10}$/.test(x.id) && typeof x.key === 'string' && Number.isInteger(x.rev);
        const take = (x) => { const have = loadMatch(x.id); if (!have || have.rev < x.rev) store({ ...bare(x), synced: 0, syncedTo: '' }); };
        if (d.app === 'cricket-scorer-cup' && okId(d) && Array.isArray(d.matches) && d.matches.every(okId)) {
          const clean = window.Cup.check(d.cup); d.matches.forEach((x) => E.replay(x.match));
          d.matches.forEach(take);
          const have = loadCup(d.id);
          if (!have || have.rev < d.rev) storeCup({ id: d.id, key: d.key, rev: d.rev, cup: clean, synced: 0, syncedTo: '' });
          return openCup(d.id);
        }
        if (d.app !== 'cricket-scorer' || !okId(d)) throw new Error();
        E.replay(d.match); take(d); open(d.id);
      } catch { openDialog('This file could not be opened', el('p', {}, 'Choose a backup saved by Cricket Scorer.'), 'OK', () => ''); }
    });
    input.click();
  }

  const swatches = (label, get, set) => {
    const box = el('div', { class: 'swatches', role: 'group', 'aria-label': label });
    const paint = () => box.replaceChildren(...Object.entries(E.COLORS).map(([k, c]) => el('button', { type: 'button', style: { '--c': c }, 'aria-label': k, title: k, 'aria-pressed': String(get() === k), on: { click: () => { set(k); paint(); } } })));
    paint(); return box;
  };
  // Choosing a match type fills in the overs; typing other overs changes the type back.
  function formatPicker(kind, overs, max, tell) {
    kind.addEventListener('change', () => {
      const x = E.FORMATS.find(([k]) => k === kind.value), two = kind.value === 'test';
      overs.min = two ? 0 : 1; overs.max = two ? 200 : 100;
      if (x) { overs.value = x[2]; max.value = x[3]; } else if (two) { overs.value = 0; max.value = 0; } else { if (Number(overs.value) < 1 || Number(overs.value) > 100) { overs.value = 20; max.value = 4; } overs.focus(); }
      if (tell) tell(two);
    });
    overs.addEventListener('input', () => {
      if (kind.value === 'test') return;
      max.value = Math.ceil((Number(overs.value) || 0) / 5); const x = E.FORMATS.find((q) => q[2] === Number(overs.value)); kind.value = x ? x[0] : 'own';
    });
  }
  function setupScreen() {
    doc = null; cup = null; setSync('', '');
    const f = {
      umpires: el('input', { maxlength: 100 }), title: el('input', { maxlength: 80 }), venue: el('input', { maxlength: 80 }),
      n: [el('input', { maxlength: 40, required: true }), el('input', { maxlength: 40, required: true })],
      p: [el('textarea', { spellcheck: 'false' }), el('textarea', { spellcheck: 'false' })],
      kind: select([...E.FORMATS.map(([k, t]) => [k, t]), ['own', 'Other number of overs'], ['test', 'Test match (two innings each)']], 'T20'), days: select([1, 2, 3, 4, 5].map((d) => [d, `${d} day${d > 1 ? 's' : ''}`]), 5),
      overs: el('input', { type: 'number', min: 1, max: 100, value: 20, required: true }), max: el('input', { type: 'number', min: 0, max: 100, value: 4, required: true }),
      color: ['blue', 'red'],
      toss: select([[0, 'Team 1'], [1, 'Team 2']]), dec: select([['bat', 'Bat'], ['bowl', 'Bowl']]),
    };
    const names = () => f.n.forEach((x, i) => { f.toss.options[i].textContent = x.value.trim() || `Team ${i + 1}`; });
    f.n.forEach((x) => x.addEventListener('input', names));
    const oversName = el('span', {}, 'Overs a side'), daysBox = el('label', { hidden: true }, 'Days', f.days);
    formatPicker(f.kind, f.overs, f.max, (two) => { oversName.textContent = two ? 'Most overs for each innings' : 'Overs a side'; daysBox.hidden = !two; twoNote.hidden = !two; });
    const twoNote = el('p', { class: 'muted small', hidden: true }, 'Each side bats twice. You can declare an innings, ask for the follow-on, mark lunch, tea and stumps, and finish as a draw. Leave the overs at 0 for no limit. For a one-day match with two innings each, choose 1 day and set the overs.');
    const err = el('p', { class: 'error', role: 'alert' });
    const paints = [];
    const color = (i) => { const box = el('div', {}); (paints[i] = () => box.replaceChildren(swatches(`Team ${i + 1} colour`, () => f.color[i], (k) => { f.color[i] = k; })))(); return box; };
    const team = (i) => el('section', { class: 'card stack' }, teamPicker(i, (t) => { f.n[i].value = t.name; f.p[i].value = t.players.join('\n'); f.color[i] = t.color; paints[i](); names(); }), el('label', {}, `Team ${i + 1} name`, f.n[i]), color(i),
      el('label', {}, 'Players ', el('span', { class: 'muted' }, '(one on each line, 2 to 15)'), f.p[i]),
      el('button', { type: 'button', on: { click: () => { f.p[i].value = Array.from({ length: 11 }, (_, k) => `Player ${k + 1}`).join('\n'); } } }, 'Use Player 1 to Player 11'));
    const submit = (ev) => {
      ev.preventDefault();
      const winner = Number(f.toss.value), decision = f.dec.value;
      const setup = {
        title: f.title.value, venue: f.venue.value, umpires: f.umpires.value, ...(f.kind.value === 'test' ? { format: 'test', days: Number(f.days.value) } : {}), overs: Number(f.overs.value), maxPerBowler: Number(f.max.value),
        teams: f.n.map((x, i) => ({ name: x.value, color: f.color[i], players: f.p[i].value.split('\n').map((s) => s.trim()).filter(Boolean) })),
        toss: { winner, decision }, battingFirst: decision === 'bat' ? winner : 1 - winner,
      };
      try {
        const clean = E.checkSetup(setup);
        const d = fresh({ match: { setup: clean, events: [] } });
        keepTeams(clean.teams); store(d); open(d.id);
      } catch (e2) { if (!(e2 instanceof E.ScoringError)) throw e2; err.textContent = e2.message; }
    };
    app.replaceChildren(el('form', { on: { submit } }, el('h2', {}, 'New match'),
      el('div', { class: 'grid2' }, team(0), team(1)),
      el('section', { class: 'card stack' }, el('div', { class: 'grid2' }, el('label', {}, 'Match type', f.kind), daysBox), twoNote,
        el('div', { class: 'grid4' }, el('label', {}, oversName, f.overs), el('label', {}, 'Most overs per bowler ', f.max, el('span', { class: 'muted small' }, '0 for no limit')), el('label', {}, 'Toss won by', f.toss), el('label', {}, 'Chose to', f.dec)),
        el('div', { class: 'grid2' }, el('label', {}, 'Match title ', el('span', { class: 'muted' }, '(optional)'), f.title), el('label', {}, 'Ground ', el('span', { class: 'muted' }, '(optional)'), f.venue)), el('label', {}, 'Umpires ', el('span', { class: 'muted' }, '(optional)'), f.umpires)),
      err, el('div', { class: 'row' }, el('button', { class: 'primary', type: 'submit' }, 'Create match'), el('button', { type: 'button', on: { click: home } }, 'Cancel'))));
    f.n[0].focus();
  }

  /* ---- Scoring screen ---- */
  function picker(title, list, onPick, note, more) {
    return el('section', { class: 'card' }, el('h2', {}, title), note && el('p', { class: 'muted small' }, note),
      el('div', { class: 'picks' }, list.map(([id, name, sub]) => el('button', { on: { click: () => onPick(id) } }, name, sub && el('small', {}, sub)))),
      el('p', { class: 'error', role: 'alert' }, error),
      doc.match.events.length > 0 && el('div', { class: 'row' }, el('button', { on: { click: undo } }, 'Undo last entry'), more));
  }
  const players = (st, t) => st.setup.teams[t].players.map((n, i) => [i, n]);
  function bowlers(st, inn) {
    return players(st, inn.bowling).filter(([i]) => !(inn.sup && st.innings.some((q) => q.sup === inn.sup - 1 && q.sup && q.bowling === inn.bowling && q.bowlers.some((b) => b.id === i))) && i !== inn.lastBowler && i !== inn.bowler).map(([i, n]) => {
      const b = inn.bowlers.find((x) => x.id === i);
      const full = b && st.setup.maxPerBowler && b.balls >= st.setup.maxPerBowler * 6;
      return full ? null : [i, n, b ? `${E.oversText(b.balls)}-${b.maidens}-${b.runs}-${b.wickets}` : null];
    }).filter(Boolean).sort((a, b) => (b[2] ? 1 : 0) - (a[2] ? 1 : 0));
  }
  function batters(st, inn) {
    const gone = inn.sup ? st.innings.filter((q) => q.sup && q.sup < inn.sup && q.batting === inn.batting).flatMap((q) => q.batters.filter((b) => b.status === 'out').map((b) => b.id)) : [];
    return players(st, inn.batting).filter(([i]) => { if (gone.includes(i)) return false; const b = inn.batters.find((x) => x.id === i); return !b || b.status === 'retired hurt'; })
      .map(([i, n]) => [i, n, inn.batters.some((x) => x.id === i) ? 'Retired hurt, can return' : null]);
  }

  function openersPanel(st) {
    const x = st.next, bat = x.batting, bp = players(st, bat).filter(([i]) => x.batters.includes(i)), fp = players(st, 1 - bat).filter(([i]) => x.bowlers.includes(i));
    const s = select(bp, bp[0][0]), n = select(bp, (bp[1] || bp[0])[0]), b = select(fp, fp[fp.length - 1][0]);
    return el('form', { class: 'card stack', on: { submit: (ev) => { ev.preventDefault(); add({ t: 'openers', striker: +s.value, nonStriker: +n.value, bowler: +b.value }); } } },
      el('h2', {}, `${x.sup ? 'Super over' : (E.isTest(st) ? x.no === 2 : x.second) ? 'Second innings' : 'First innings'}: ${st.setup.teams[bat].name} to bat`),
      x.followOn > 0 && el('div', { class: 'note' }, el('p', {}, `${st.setup.teams[bat].name} lead by ${x.followOn}, so they can make ${st.setup.teams[1 - bat].name} bat again now (follow-on).`), el('button', { type: 'button', on: { click: () => add({ t: 'followon' }) } }, 'Enforce the follow-on')),
      x.sup > 0 && el('p', { class: 'muted small' }, 'One over each. Two wickets end the innings.'),
      el('div', { class: 'grid2' }, el('label', {}, 'On strike', s), el('label', {}, 'Other batter', n), el('label', {}, 'Opening bowler', b)),
      el('p', { class: 'error', role: 'alert' }, error),
      el('div', { class: 'row' }, el('button', { class: 'primary', type: 'submit' }, 'Start innings'), doc.match.events.length > 0 && el('button', { type: 'button', on: { click: undo } }, 'Undo last entry'), ...tools(st)));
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
        !inn.sup && el('button', { on: { click: () => penaltyDialog(st, inn) } }, 'Penalty runs'),
        ...tools(st)));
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
  /* Buttons that are useful at any point of the match, not only between balls */
  function tools(st) {
    const test = E.isTest(st), sup = st.innings.some((i) => i.sup) || (st.next && st.next.sup), b = (t, f) => el('button', { type: 'button', on: { click: () => f(st) } }, t);
    return [!sup && doc.match.events.length > 0 && b('Break', breakDialog), !sup && !test && b('Rain: fewer overs', rainDialog), b(test && st.phase === 'live' && st.innings.length < 4 ? 'Declare or end' : 'End early', endDialog)];
  }
  function breakDialog(st) {
    const kind = select(Object.entries(E.BREAKS).filter(([k]) => k !== 'stumps' || E.isTest(st)), st.pause);
    openDialog('Break in play', el('div', { class: 'stack' }, el('label', {}, 'Reason', kind), el('p', { class: 'muted small' }, 'The scoreboard shows this until you score again.')), 'Show the break', () => (add({ t: 'break', kind: kind.value }) ? '' : takeError()));
  }
  const g50s = () => select([[200, 'Local, club or youth'], [245, 'First-class or higher']], 200);
  // The position after an event that has not been saved, or the reason it is not allowed
  function tryOut(e) {
    try { return { st: E.replay({ setup: doc.match.setup, events: [...doc.match.events, e] }) }; } catch (err) { if (!(err instanceof E.ScoringError)) throw err; return { error: err.message }; }
  }
  function rainDialog(st) {
    const first = st.innings[0], chasing = st.innings.length === 2 || (st.innings.length === 1 && st.need === 'openers'), side = st.setup.teams[st.next ? st.next.batting : st.innings[st.innings.length - 1].batting].name;
    const now = (st.next || st.innings[st.innings.length - 1]).limit / 6, one = (max, value) => el('input', { type: 'number', min: 1, max, value, required: true });
    const overs = one(st.setup.overs, now), g50 = g50s(), how = select([...(st.setup.overs <= 50 ? [['dls', 'Duckworth-Lewis (D/L)']] : []), ...(chasing ? [['type', 'Type the target from the umpire'], ['rate', "First side's run rate"]] : [['none', 'Same overs for both sides, no D/L']])]);
    const target = one(2000, 1), says = el('p', { class: 'note', role: 'status' }), boxT = el('label', {}, 'New target to win', target), boxG = el('label', {}, 'Level of the match', g50);
    const event = () => ({ t: 'revise', overs: Number(overs.value), ...(how.value === 'dls' ? { dls: true, g50: Number(g50.value) } : chasing ? { target: Number(target.value) } : {}) });
    const paint = () => {
      const dls = how.value === 'dls'; boxT.hidden = dls || !chasing; boxG.hidden = !dls; target.readOnly = how.value === 'rate';
      if (chasing && how.value === 'rate') target.value = Math.floor((first.runs * Number(overs.value || 0)) / (first.limit / 6)) + 1;
      const t = tryOut(event()), x = t.st && (t.st.next || t.st.innings[t.st.innings.length - 1]);
      says.textContent = t.error ? t.error : !chasing ? (dls ? 'The target is worked out when this innings ends.' : 'The side batting second gets the same number of overs.') : t.st.result ? `This ends the match: ${t.st.result.text}` : `${side} will need ${x.target} to win from ${x.limit / 6} overs.`;
    };
    [overs, how, g50, target].forEach((x) => x.addEventListener('input', paint));
    openDialog('Rain: fewer overs', el('div', { class: 'stack' }, el('div', { class: 'grid2' }, el('label', {}, `Total overs for ${side}`, overs), el('label', {}, 'Work out the target with', how), boxT, boxG), says,
      el('p', { class: 'muted small' }, 'D/L uses the published Standard Edition table, which umpires use when the official computer program is not available. That program can give a slightly different target. If your match has an official target, choose to type it.')), 'Change overs', () => (add(event()) ? '' : takeError()));
    paint();
  }
  function penaltyDialog(st, inn) {
    const to = select([['bat', `${st.setup.teams[inn.batting].name} (batting)`], ['field', `${st.setup.teams[inn.bowling].name} (fielding)`]]);
    openDialog('Penalty runs', el('div', { class: 'stack' }, el('label', {}, 'Give 5 runs to', to), el('p', { class: 'muted small' }, 'Use this only when the umpire signals 5 penalty runs. Runs for the fielding side count in its own innings.')), 'Add 5 runs', () => (add({ t: 'penalty', to: to.value }) ? '' : takeError()));
  }
  function noteDialog(st) {
    const b = window.Board.lastBall(st).ball, text = el('input', { maxlength: 160, required: true, value: b.comment || '' });
    openDialog(`Comment on ball ${b.at}`, el('div', { class: 'stack' }, el('label', {}, 'What happened?', text), el('p', { class: 'muted small' }, 'Everyone sees this in the ball-by-ball report.')), 'Save comment', () => (add({ t: 'note', text: text.value }) ? '' : takeError()));
  }
  function bestDialog(st) {
    const list = Stats.match(st).filter((p) => p.bat || p.bowl || p.ct + p.st + p.ro).sort((a, b) => b.pts - a.pts), now = Stats.best(st);
    const s = select(list.map((p) => [`${p.team}|${p.id}`, `${p.name}, ${p.side} (${Stats.did(p) || 'no figures'})`]), now && `${now.team}|${now.id}`);
    openDialog('Best player of the match', el('label', {}, 'Player', s), 'Save best player', () => { const [team, id] = s.value.split('|').map(Number); return add({ t: 'best', team, id }) ? '' : takeError(); });
  }
  function screens() {
    const live = doc.syncedTo === serverUrl(), url = `${serverUrl()}/m/${doc.id}`, copy = el('button', { disabled: !live, on: { click: async () => { copy.textContent = (await copyText(`${url}/overlay`)) ? 'Copied' : 'Copy failed'; setTimeout(() => { copy.textContent = 'Copy stream link'; }, 1500); } } }, 'Copy stream link');
    return el('section', { class: 'card' }, el('h2', {}, 'Big screen and live stream'), el('p', { class: 'small muted' }, 'Show the score on a TV or projector. For a live video, add the stream link in OBS as a Browser source, 1920 by 1080. It puts the score at the bottom of your video.'),
      el('div', { class: 'row' }, el('button', { disabled: !live, on: { click: () => window.open(`${url}/tv`, '_blank', 'noopener') } }, 'Open big screen'), copy));
  }
  function endDialog(st) {
    const test = E.isTest(st), n = st.innings.length, live = st.phase === 'live', sup = st.innings.some((i) => i.sup) || (st.next && st.next.sup), dl = st.setup.overs <= 50 && !sup;
    const what = select([
      ...(live && !(test && n === 4) ? [['close', test ? 'Declare this innings' : n % 2 === 1 ? 'End this innings and start the next' : 'End this innings and decide the result']] : []),
      ...(!test && live && n === 1 && dl ? [['rain', 'Rain: this side cannot bat on (D/L sets the target)']] : []),
      ...(!test && live && n === 2 && dl ? [['stop', 'Rain: stop the match now and use the D/L par score']] : []),
      ...(test ? [['draw', 'End the match as a draw']] : []),
      ['abandon', sup ? 'Stop the super over (match stays tied)' : 'Abandon the match (no result)'],
    ]);
    const g50 = g50s(), boxG = el('label', {}, 'Level of the match', g50), says = el('p', { class: 'note', role: 'status' });
    const event = () => (what.value === 'rain' ? { t: 'close', rain: true, g50: Number(g50.value) } : { t: what.value });
    const paint = () => {
      const k = what.value, t = tryOut(event()); boxG.hidden = k !== 'rain';
      says.textContent = t.error ? t.error : t.st.result ? `Result: ${t.st.result.text}.${k === 'stop' ? ` The par score is ${t.st.result.par}. Most rules need at least 5 overs in the second innings of a T20, or 20 overs of a 50-over match. If fewer were bowled, abandon the match.` : ''}`
        : k === 'rain' ? `${st.setup.teams[t.st.next.batting].name} will need ${t.st.next.target} to win from ${t.st.next.limit / 6} overs. If they get fewer overs, change that next with "Rain: fewer overs".` : E.statusLine(t.st);
    };
    [what, g50].forEach((x) => x.addEventListener('input', paint));
    openDialog(test && live ? 'Declare or end' : 'End early', el('div', { class: 'stack' }, el('label', {}, 'What do you want to do?', what), boxG, says), 'End now', () => (add(event()) ? '' : takeError()), true);
    paint();
  }

  /* ---- WhatsApp ---- */
  const cupLink = (id) => `${shareBase()}/t/${id}`;
  const reach = (live, what) => (!live ? el('p', { class: 'note' }, `The ${what} is not online yet, so the link will not open. You can keep scoring.`)
    : localOnly() && el('p', { class: 'note' }, `${/\/\/(localhost|127\.)/.test(shareBase()) ? 'This link only opens on this computer.' : 'This link only opens on phones using the same Wi-Fi as this computer.'} To reach everyone in the group, add your online server in Settings.`));
  function sendRow(text, live, url, label) {
    const copy = el('button', { on: { click: async () => { copy.textContent = (await copyText(text)) ? 'Copied' : 'Copy failed'; setTimeout(() => { copy.textContent = 'Copy message'; }, 1500); } } }, 'Copy message');
    return el('div', { class: 'row' }, el('button', { class: 'wa', disabled: !live, on: { click: () => window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener') } }, 'Send on WhatsApp'), copy,
      el('button', { disabled: !live, on: { click: () => window.open(url, '_blank', 'noopener') } }, label));
  }
  function whatsapp(st) {
    const inn = st.innings[st.innings.length - 1];
    const live = doc.syncedTo === serverUrl(), lb = window.Board.lastBall(st), big = lb ? Stats.milestones(st).filter((m) => m.b === lb.ball).map((m) => m.text) : [], man = Stats.best(st);
    const suggested = st.phase === 'done' ? 'result' : big.length ? 'big' : !inn ? 'start' : inn.overs.length && inn.overs[inn.overs.length - 1].balls.slice(-1)[0].wicket ? 'wicket' : inn.overs.length ? 'over' : 'start';
    const type = msgType || suggested;
    const head = big.length && type === 'big' ? `🎉 *${big.join('. ').replace(/[*_~`]/g, '')}*\n${E.message(st, 'over', link()).split('\n').slice(1).join('\n')}` : E.message(st, type, link());
    const text = head + (man && type === 'result' ? `\nBest player: ${man.name.replace(/[*_~`]/g, '')}${Stats.did(man) ? `, ${Stats.did(man)}` : ''}` : '') + (cup && type === 'result' ? `\nPoints table: ${cupLink(cup.id)}` : '');
    const types = [['start', 'Match started'], ['over', 'Score'], ['wicket', 'Wicket'], ['big', 'Milestone'], ['result', 'Result']];
    const usable = { start: true, over: !!inn, wicket: !!(inn && inn.fow.length), big: big.length > 0, result: st.phase === 'done' };
    return el('section', { class: 'card' }, el('h2', {}, 'Share to WhatsApp group'),
      reach(live, 'scoreboard'),
      el('div', { class: 'row', role: 'group', 'aria-label': 'Message type' }, types.map(([k, t]) => el('button', { 'aria-pressed': String(type === k), disabled: !usable[k], on: { click: () => { msgType = k; render(); } } }, t))),
      el('pre', { class: 'msg' }, text),
      sendRow(text, live, link(), 'Open scoreboard'), inn && window.Board.picture(() => window.Picture.match(st), 'score'),
      el('p', { class: 'small muted' }, 'WhatsApp opens with this message ready. Choose your group and press Send.'));
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch {
      const a = el('textarea', {}); a.value = t; document.body.append(a); a.select();
      const ok = document.execCommand('copy'); a.remove(); return ok;
    }
  }

  function render() {
    if (!doc) { if (cup) cupUi.render(); return; }
    const st = E.replay(doc.match);
    const inn = st.innings[st.innings.length - 1];
    let panel;
    if (st.phase === 'done') panel = el('section', { class: 'card' }, el('h2', {}, st.result.text), el('p', { class: 'muted' }, 'Share the result with your group. If the last entry was wrong, undo it.'), el('div', { class: 'row' }, st.result.tie && st.result.winner === null && !E.isTest(st) && el('button', { class: 'primary', on: { click: () => add({ t: 'superover' }) } }, st.innings.length > 2 ? 'Play another super over' : 'Play a super over'), Stats.best(st) && el('button', { on: { click: () => bestDialog(st) } }, 'Change best player'), el('button', { on: { click: undo } }, 'Undo last entry')));
    else if (st.need === 'openers') panel = openersPanel(st);
    else if (st.need === 'batter') panel = picker('Who is the next batter?', batters(st, inn), (id) => add({ t: 'batter', id }), `They will be ${inn.strike === null ? 'on strike' : "at the bowler's end"}.`, tools(st));
    else if (st.need === 'bowler') panel = picker('Who bowls the next over?', bowlers(st, inn), (id) => add({ t: 'bowler', id }), null, tools(st));
    else panel = padPanel(st, inn);
    const back = cup && el('button', { class: 'back', on: { click: () => openCup(cup.id) } }, `Back to ${cup.cup.name}`);
    app.replaceChildren(...[back].filter(Boolean), el('div', { class: 'scoring' },
      el('div', {}, board(st), best(st), swapNote(st), crease(st), panel, st.need === 'ball' && tellPanel(st, inn), window.Board.lastBall(st) && el('div', { class: 'row' }, el('button', { on: { click: () => noteDialog(st) } }, 'Comment on the last ball')), inn && report(st, inn, correctBall, 3)),
      el('div', {}, whatsapp(st), screens(), ...st.innings.slice().reverse().map((i) => card(st, i)), el('section', { class: 'card' }, el('h2', {}, 'Match tools'), el('div', { class: 'row' }, el('button', { on: { click: namesDialog } }, 'Edit player names')), el('h3', {}, 'Backup'), el('p', { class: 'small muted' }, 'Saves the whole match, including permission to keep scoring it. Do not share this file in the group.'), el('div', { class: 'row' }, el('button', { on: { click: backup } }, 'Save backup file'))))));
  }

  document.addEventListener('keydown', (ev) => {
    if (!doc || document.querySelector('dialog[open]') || ev.ctrlKey || ev.metaKey || ev.altKey || ev.repeat || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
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
      if (onScreen()) setSync('', 'Sending…');
      sync(); return '';
    });
  }
  const cupUi = window.CupAdmin({
    formatPicker, keepTeams, teamPicker, app, openDialog, closeDialog: () => dlg.close(), select, swatches, loadMatch, dropMatch, home, openCup, openMatch: open, backupCup, serverUrl, cupLink, reach, sendRow,
    newMatch: (setup, id) => { const d = fresh({ cup: id, match: { setup, events: [] } }); store(d); return d; },
    newCup: (c) => { const d = fresh({ cup: c }); storeCup(d); return d; },
    saveCup: (d) => { try { write(`cs.t.${d.id}`, d); } catch { return false; } sync(); return true; },
  });
  $('btn-home').addEventListener('click', home);
  $('btn-settings').addEventListener('click', settingsDialog);
  home();
  if (!desktop && !settings.password) settingsDialog();
})();
