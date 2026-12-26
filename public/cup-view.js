/* Drawing of the points table and fixtures (shared with the scoring page) and the live tournament page. */
(function () {
  'use strict';
  const E = window.CricketEngine, C = window.Cup, Stats = window.Stats, { el } = window.Board;
  const color = (cup, t) => E.COLORS[cup.teams[t].color];
  const dot = (cup, t) => el('i', { class: 'dot', style: { background: t === null ? '#54707f' : color(cup, t) } });

  function table(cup, v) {
    const top = cup.rules.finals, go = top === 4 ? 'The top 4 go to the semi-finals.' : top === 2 ? 'The top 2 play the final.' : 'The team at the top wins the tournament.';
    return el('section', { class: 'card' }, el('h2', {}, 'Points table'),
      el('table', { class: 'points' },
        el('thead', {}, el('tr', {}, [['Team'], ['P', 'Played'], ['W', 'Won'], ['L', 'Lost'], ['T/NR', 'Tied or no result'], ['NRR', 'Net run rate'], ['Pts', 'Points']].map(([t, long]) => el('th', { scope: 'col' }, long ? el('abbr', { title: long }, t) : t)))),
        el('tbody', {}, v.rows.map((r, i) => el('tr', { class: top && i === top - 1 && i < v.rows.length - 1 ? 'cut' : null },
          el('td', {}, el('div', { class: 'who' }, el('span', { class: 'pos' }, String(i + 1)), dot(cup, r.team), el('span', {}, cup.teams[r.team].name))), [r.p, r.w, r.l, r.d].map((n) => el('td', {}, String(n))), el('td', {}, r.p ? C.nrrText(r.nrr) : '-'), el('td', { class: 'pts' }, String(r.pts)))))),
      el('p', { class: 'small muted' }, `${go} ${cup.rules.win} points for a win, ${cup.rules.draw} each for a tie or no result. Net run rate (NRR) decides when points are level.`));
  }

  /* One match. act: buttons for the scorer; href: where the scoreboard is. */
  function game(cup, x, act, href) {
    const runs = (side) => { const i = x.dig && x.dig.inns.find((q) => q.t === side); return i ? el('span', { class: 'runs' }, `${i.r}/${i.w}`, el('small', {}, ` (${E.oversText(i.b)})`)) : null; };
    const side = (t, name, k) => el('div', { class: `side${x.winner !== null && t === x.winner ? ' won' : ''}${t === null ? ' tba' : ''}` }, dot(cup, t), el('span', { class: 'nm' }, name), runs(k));
    const info = [x.label, C.whenText(x.when), x.venue].filter(Boolean).join(', ');
    return el('li', { class: `game ${x.status}` }, el('div', { class: 'info' }, el('span', {}, info), x.status === 'live' && !x.pick && el('b', { class: 'livetag' }, 'Live')),
      side(x.a, x.names[0], 0), side(x.b, x.names[1], 1), x.text && el('p', { class: 'small muted' }, x.text),
      (act || href) && el('div', { class: 'row' }, act, href && el('a', { class: 'btn', href }, x.status === 'done' ? 'Scorecard' : 'Watch live')));
  }
  function games(cup, title, list, act, href, empty) {
    if (!list.length) return empty ? el('section', { class: 'card' }, el('h2', {}, title), el('p', { class: 'muted' }, empty)) : null;
    return el('section', { class: 'card' }, el('h2', {}, title), el('ul', { class: 'games' }, list.map((x) => game(cup, x, act && act(x), href && href(x)))));
  }
  function head(cup, v, corner) {
    const t = v.champion !== null ? v.champion : v.rows[0].team;
    return el('section', { class: `board cuphead${v.champion !== null ? ' champ' : ''}`, style: { '--team': color(cup, t) } }, el('div', { class: 'top' }, el('span', {}, `${cup.teams.length} teams, ${cup.overs} over${cup.overs === 1 ? '' : 's'} a side`), corner),
      el('h1', { class: 'team' }, cup.name), el('p', { class: 'status' }, C.headline(cup, v)));
  }
  /* Leaderboards. list: Stats.total(...). Tapping a name opens that player's own figures. */
  let board = 'runs', dlg = null;
  function profile(t) {
    if (!dlg) document.body.append(dlg = el('dialog', { class: 'profile' }));
    const pair = (k, v) => el('div', {}, el('dt', {}, k), el('dd', {}, String(v)));
    dlg.replaceChildren(el('h2', {}, t.name), el('p', { class: 'muted' }, `${t.side}, ${t.m} match${t.m === 1 ? '' : 'es'}`),
      el('h3', {}, 'Batting'), el('dl', {}, pair('Runs', t.r), pair('Innings', t.inn), pair('Average', Stats.avg(t)), pair('Strike rate', Stats.sr(t)), pair('Highest', Stats.high(t)), pair('Fours', t.f), pair('Sixes', t.s), pair('50s / 100s', `${t.fifty} / ${t.hundred}`)),
      el('h3', {}, 'Bowling'), el('dl', {}, pair('Wickets', t.w), pair('Overs', E.oversText(t.bb)), pair('Runs given', t.br), pair('Economy', Stats.econ(t)), pair('Best', Stats.fig(t)), pair('Maidens', t.md)),
      el('h3', {}, 'Fielding'), el('dl', {}, pair('Catches', t.ct), pair('Stumpings', t.st), pair('Run outs', t.ro)),
      el('h3', {}, 'Recent matches'), el('ul', { class: 'form' }, t.games.slice(-5).reverse().map((g) => el('li', {}, el('span', {}, `${g.label ? `${g.label}, ` : ''}vs ${g.vs}`), el('span', { class: 'num' }, [Stats.batText(g), Stats.bowlText(g)].filter(Boolean).join(', ') || 'Did not bat or bowl')))),
      el('div', { class: 'row' }, el('button', { class: 'primary', on: { click: () => dlg.close() } }, 'Close')));
    dlg.showModal(); dlg.scrollTop = 0;
  }
  function leaders(list, redraw, title = 'Top players') {
    const [, , , cols, note] = Stats.BOARDS[board], rows = Stats.board(list, board).slice(0, 20);
    return el('section', { class: 'card' }, el('h2', {}, title),
      el('div', { class: 'row pickone', role: 'group', 'aria-label': 'Leaderboard' }, Object.entries(Stats.BOARDS).map(([k, [t]]) => el('button', { 'aria-pressed': String(board === k), on: { click: () => { board = k; redraw(); } } }, t))),
      rows.length ? el('table', { class: `leaders${cols.length > 4 ? ' many' : ''}` }, el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Player'), cols.map(([h]) => el('th', { scope: 'col' }, h)))),
        el('tbody', {}, rows.map((t, i) => el('tr', {}, el('td', {}, el('div', { class: 'who' }, el('span', { class: 'pos' }, String(i + 1)), el('div', {}, el('button', { class: 'name', on: { click: () => profile(t) } }, t.name), el('small', {}, t.side)))), cols.map(([, f], k) => el('td', { class: k === cols.length - 1 ? 'pts' : null }, String(f(t)))))))) : el('p', { class: 'muted' }, 'Nobody is on this list yet.'),
      note && el('p', { class: 'small muted' }, note));
  }
  function awards(list) {
    return el('section', { class: 'card' }, el('h2', {}, 'Tournament awards'), el('ul', { class: 'awards' }, Stats.awards(list).map((a) => el('li', {}, el('span', { class: 'muted' }, a.title), el('strong', {}, a.name), el('span', {}, `${a.side}, ${a.text}`)))));
  }
  /* A team's players, record and results */
  function team(cup, v, i) {
    const r = v.rows.find((x) => x.team === i), played = [...v.games, ...v.finals].filter((x) => x.status === 'done' && (x.a === i || x.b === i));
    const mark = (x) => (x.winner === null ? 'T' : x.winner === i ? 'W' : 'L'), word = { W: 'Won', L: 'Lost', T: 'Tied or no result' };
    return el('section', { class: 'card' }, el('h2', {}, dot(cup, i), cup.teams[i].name),
      el('p', {}, r.p ? `League: played ${r.p}, won ${r.w}, lost ${r.l}, ${r.d} tied or no result.` : 'No matches played yet.'),
      played.length > 0 && el('ul', { class: 'form' }, played.map((x) => el('li', {}, el('span', {}, `${x.label}, vs ${x.names[x.a === i ? 1 : 0]}`), el('span', { class: `res ${mark(x)}` }, word[mark(x)])))),
      el('h3', {}, 'Players'), el('p', { class: 'muted' }, cup.teams[i].players.join(', ')));
  }
  window.CupBoard = { table, games, head, dot, leaders, awards };

  const box = document.getElementById('cup'), m = location.pathname.match(/^\/t\/([a-z0-9]{10})$/);
  if (!box || !m) return;

  /* ---- Live page ---- */
  const api = `/api/cups/${m[1]}`;
  let data = null, connected = false, source = null, tab = 'table', people = null, asked = '', later = 0;
  /* Player figures are fetched only while that page is open, and at most every few seconds. */
  async function getPeople() {
    if (tab !== 'players' || later) return;
    const now = JSON.stringify([data.rev, data.digests]);
    if (asked === now) return;
    asked = now; later = setTimeout(() => { later = 0; getPeople(); }, 5000);
    try { const r = await fetch(`${api}/players`, { cache: 'no-store' }); if (!r.ok) throw new Error(); people = await r.json(); draw(); } catch { asked = ''; }
  }
  function draw() {
    if (!data) return;
    const { cup } = data, v = C.view(cup, data.digests), all = [...v.games, ...v.finals], href = (x) => (x.match && x.dig ? `/m/${x.match}` : null);
    const live = all.filter((x) => x.status === 'live'), next = v.games.filter((x) => x.status === 'ready'), done = [...v.finals.slice().reverse(), ...v.games.slice().reverse()].filter((x) => x.status === 'done');
    const panels = {
      table: ['Table', [table(cup, v), window.Board.picture(() => window.Picture.table(cup, v), 'points-table')]],
      games: ['Fixtures', [games(cup, 'Coming matches', next, null, null, 'All league matches have been played.'), games(cup, 'Finals', v.finals, null, href)]],
      results: ['Results', [games(cup, 'Results', done, null, href, 'Results appear here after the first match.')]],
      players: ['Players', [people && v.champion !== null && people.length > 0 && awards(people), people ? leaders(people, draw) : el('p', { class: 'card muted' }, 'Loading the players…')]],
      teams: ['Teams', cup.teams.map((t, i) => team(cup, v, i))],
    };
    const buttons = Object.entries(panels).map(([k, [t]]) => el('button', { role: 'tab', id: `t-${k}`, 'aria-controls': `p-${k}`, 'aria-selected': String(tab === k), on: { click: () => { tab = k; draw(); getPeople(); document.getElementById(`t-${k}`).focus({ preventScroll: true }); } } }, t));
    const old = box.querySelector('.tabs'), sx = old ? old.scrollLeft : 0;
    box.replaceChildren(head(cup, v, el('span', { class: 'conn' }, v.champion !== null ? 'Finished' : connected ? '● Live' : 'Reconnecting…')),
      ...[games(cup, 'Playing now', live, null, href)].filter(Boolean), el('div', { class: 'tabs', role: 'tablist' }, buttons),
      ...Object.entries(panels).map(([k, [, kids]]) => el('div', { class: 'panel', id: `p-${k}`, role: 'tabpanel', 'aria-labelledby': `t-${k}`, hidden: tab !== k }, kids)));
    box.querySelector('.tabs').scrollLeft = sx; getPeople();
    document.title = `${cup.name} - points table and live scores`;
    document.getElementById('announce').textContent = 'This page updates by itself.';
  }
  const missing = () => box.replaceChildren(el('div', { class: 'card' }, el('h2', {}, 'Tournament not found'), el('p', {}, 'Check the link, or ask the scorer to send it again.')));
  const setConnected = (c) => { if (connected !== c) { connected = c; draw(); } };
  async function refresh() {
    try {
      const r = await fetch(api, { cache: 'no-store' });
      if (r.status === 404) return missing();
      if (r.ok) { data = await r.json(); draw(); }
    } catch { /* offline; the next attempt will catch up */ }
  }
  function connect() {
    if (source) source.close();
    source = new EventSource(`${api}/live`);
    source.onopen = () => setConnected(true);
    source.onmessage = (ev) => { data = JSON.parse(ev.data); connected = true; draw(); };
    source.onerror = () => setConnected(false);
  }
  refresh(); connect();
  setInterval(() => { if (!connected && !document.hidden) { refresh(); if (source.readyState === EventSource.CLOSED) connect(); } }, 10000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); if (source.readyState !== EventSource.OPEN) connect(); } });
})();
