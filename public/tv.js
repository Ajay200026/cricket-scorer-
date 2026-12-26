/* Big screen (/m/:id/tv) and score bar for a live video (/m/:id/overlay). Read only; follows the match by itself. */
(function () {
  'use strict';
  const E = window.CricketEngine, m = location.pathname.match(/^\/m\/([a-z0-9]{10})\/(tv|overlay)$/), box = document.getElementById('tv'), flash = document.getElementById('flash');
  if (!m) return;
  document.body.className = m[2];
  const el = (tag, cls, ...kids) => { const n = document.createElement(tag); if (cls) n.className = cls; n.append(...kids.flat().filter((x) => x != null && x !== false)); return n; };
  const last = (a) => a[a.length - 1], api = `/api/matches/${m[1]}`;
  let rev = -1, count = null, timer = 0;

  function draw(match) {
    const st = E.replay(match), inn = last(st.innings), t = st.setup.teams, bat = inn ? inn.batting : st.next.batting;
    document.documentElement.style.setProperty('--team', E.COLORS[t[st.result && st.result.winner != null ? st.result.winner : bat].color]);
    const over = inn && last(inn.overs), open = inn && !inn.closed, c = E.chase(st), id = inn && (inn.bowler !== null ? inn.bowler : inn.lastBowler), w = inn && inn.bowlers.find((b) => b.id === id);
    const balls = open && over ? over.balls.map((b) => el('span', `ball${b.wicket ? ' wkt' : b.boundary ? ' hit' : ''}`, b.label)) : [];
    const two = open ? [inn.strike, inn.nonStrike].filter((x) => x !== null).map((x) => ({ on: x === inn.strike, name: E.playerName(st, bat, x), b: inn.batters.find((q) => q.id === x) })) : [];
    const team = inn ? E.innName(st, inn) : t[bat].name, score = inn ? `${inn.runs}/${inn.wickets}` : '0/0', overs = inn ? E.oversText(inn.balls) : '0.0', rates = inn && [`Run rate ${E.rate(inn.runs, inn.balls)}`, c && c.rate && `needed ${c.rate}`, st.par !== null && st.dls && `D/L par ${st.par}`].filter(Boolean).join(', ');
    if (m[2] === 'tv') {
      box.replaceChildren(el('div', 'main', el('div', '', el('p', 'title nm', [st.setup.title || t.map((x) => x.name).join(' vs '), st.setup.venue].filter(Boolean).join(', ')), el('p', 'team nm', team), el('p', 'score', score), el('p', 'overs', inn ? E.oversOf(inn) : E.kind(st.setup)), el('p', 'status', E.statusLine(st))),
        el('div', '', open ? [...two.map((p) => el('div', `row${p.on ? ' on' : ''}`, el('span', 'nm', p.name), el('b', '', String(p.b.runs)), el('span', '', `(${p.b.balls})`))), w && el('div', 'row', el('span', 'nm', E.playerName(st, inn.bowling, id)), el('b', '', `${w.wickets}/${w.runs}`), el('span', '', `(${E.oversText(w.balls)})`))]
          : st.innings.map((i) => el('div', 'row', el('span', 'nm', E.innName(st, i)), el('b', '', E.total(i)), el('span', '', `(${E.oversText(i.balls)})`))))),
      el('div', 'foot', balls.length ? [el('span', '', over.complete ? 'Last over' : 'This over'), ...balls] : [el('span', '', t.map((x) => x.name).join(' vs '))], rates && el('span', 'rate', rates)));
    } else {
      box.replaceChildren(el('div', 'bug', el('p', 'nm', team), el('b', '', score), el('span', '', `${overs} ov`)),
        el('div', 'cell', two.length ? two.map((p) => el('div', `line${p.on ? ' on' : ''}`, el('span', 'nm', p.name), el('b', '', String(p.b.runs)), el('span', '', `(${p.b.balls})`))) : el('span', 'nm', t.map((x) => x.name).join(' vs '))),
        el('div', 'cell', open && w ? [el('div', 'line', el('span', 'nm', E.playerName(st, inn.bowling, id)), el('b', '', `${w.wickets}/${w.runs}`), el('span', '', `(${E.oversText(w.balls)})`)), el('div', 'balls', balls)] : el('span', 'nm', st.setup.venue || st.setup.title || '')),
        el('p', 'status nm', [E.statusLine(st), rates].filter(Boolean).join('.  ')));
    }
    // A short sign for a four, six or wicket, only when a ball has just been added
    const n = st.innings.reduce((k, i) => k + i.overs.reduce((q, o) => q + o.balls.length, 0), 0), b = over && last(over.balls);
    if (count !== null && n > count && b && (b.boundary || b.wicket)) {
      flash.textContent = b.wicket ? 'Wicket' : b.boundary === 6 ? 'Six' : 'Four'; flash.className = b.wicket ? 'out' : ''; flash.hidden = false; clearTimeout(timer); timer = setTimeout(() => { flash.hidden = true; }, 3500);
    } else if (count !== null && n < count) flash.hidden = true;
    count = n;
  }
  function take(d) { if (d.rev > rev) { rev = d.rev; draw(d.match); } }
  async function refresh() { try { const r = await fetch(api, { cache: 'no-store' }); if (r.ok) take(await r.json()); else if (r.status === 404) box.textContent = 'Match not found'; } catch { /* offline: try again later */ } }
  let source; const connect = () => { if (source) source.close(); source = new EventSource(`${api}/live`); source.onmessage = (ev) => take(JSON.parse(ev.data)); };
  refresh(); connect(); setInterval(() => { if (source.readyState !== EventSource.OPEN) { refresh(); if (source.readyState === EventSource.CLOSED) connect(); } }, 5000);
})();
