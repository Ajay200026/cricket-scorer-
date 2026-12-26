'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../public/engine.js'), DLS = require('../public/dls.js'), Cup = require('../public/cup.js'), Stats = require('../public/stats.js');
const P = (n, k = 11) => Array.from({ length: k }, (_, i) => `${n}${i + 1}`);

/* Plays exactly `runs` for `wickets` in `balls` from where the match stands. */
function bat(events, setup, runs, wickets, balls) {
  let left = runs, w = wickets;
  for (let i = balls; i > 0;) {
    const st = E.replay({ setup, events }), inn = st.innings[st.innings.length - 1];
    if (st.phase === 'done') return events;
    if (st.need === 'openers') { events.push({ t: 'openers', striker: 0, nonStriker: 1, bowler: 10 }); continue; }
    if (st.need === 'bowler') { events.push({ t: 'bowler', id: inn.lastBowler === 10 ? 9 : 10 }); continue; }
    if (st.need === 'batter') { events.push({ t: 'batter', id: inn.batters.length }); continue; }
    if (w > 0 && i <= w) { events.push({ t: 'ball', runs: 0, wicket: { kind: 'bowled' } }); w--; } else { const r = Math.min(6, Math.max(0, left)); events.push({ t: 'ball', runs: r === 5 ? 4 : r }); left -= r === 5 ? 4 : r; }
    i--;
  }
  assert.equal(left, 0, 'the test asked for too many runs'); return events;
}
const lim = (overs) => ({ teams: [{ name: 'A', players: P('a') }, { name: 'B', players: P('b') }], overs, battingFirst: 0 });
const see = (setup, events) => E.replay({ setup, events });

test('D/L: the worked examples in the ICC document', () => {
  let s = lim(50), ev = bat([], s, 79, 3, 120); // 1: 20 overs lost, 10 by each side
  ev.push({ t: 'revise', overs: 40, dls: true, g50: 245 }); bat(ev, s, 101, 0, 120); assert.equal(see(s, ev).next.target, 185);
  s = lim(45); ev = bat([], s, 212, 0, 270); ev.push({ t: 'revise', overs: 35, dls: true }); assert.equal(see(s, ev).next.target, 185); // 2
  s = lim(50); ev = bat([], s, 250, 0, 300); bat(ev, s, 40, 1, 72); ev.push({ t: 'revise', overs: 40, dls: true }); assert.equal(see(s, ev).innings[1].target, 218); // 3
  bat(ev, s, 58, 2, 60); ev.push({ t: 'revise', overs: 38, dls: true }); assert.equal(see(s, ev).innings[1].target, 209); // 4
  bat(ev, s, 56, 3, 50); const st = see(s, ev); assert.equal(st.par, 159); ev.push({ t: 'stop' }); assert.equal(see(s, ev).result.text, 'A won by 5 runs (D/L method)');
  const d = Cup.digest({ setup: s, events: ev }); assert.deepEqual([d.inns[0].nr, d.inns[0].nb, d.inns[1].nr, d.winner], [159, 182, 154, 0]);
  s = lim(50); ev = bat([], s, 226, 8, 283); ev.push({ t: 'close', rain: true }, { t: 'revise', overs: 33, dls: true }); assert.equal(see(s, ev).next.target, 194); // 5
  bat(ev, s, 140, 2, 150); ev.push({ t: 'revise', overs: 28, dls: true }); assert.equal(see(s, ev).innings[1].target, 158); // 6
});
test('D/L: limits, penalty runs and an ordinary chase', () => {
  const s = lim(20); let ev = bat([], s, 150, 5, 120); assert.equal(see(s, ev).next.target, 151);
  bat(ev, s, 60, 2, 60); const st = see(s, ev), par = st.par; assert.equal(par, Math.floor((150 * (DLS.left(120, 0) - DLS.left(60, 2))) / DLS.left(120, 0)));
  ev.push({ t: 'revise', overs: 15, dls: true }); const t = see(s, ev).innings[1].target; ev.push({ t: 'penalty', to: 'field' }); assert.equal(see(s, ev).innings[1].target, t + 5);
  ev.push({ t: 'revise', overs: 14, dls: true }); const r2 = DLS.left(120, 0) - DLS.left(60, 2) + DLS.left(24, 2); assert.equal(see(s, ev).innings[1].target, Math.floor((150 * r2) / DLS.left(120, 0)) + 6, 'worked out from the first score, then the penalty is added');
  assert.throws(() => see(lim(60), [{ t: 'revise', overs: 40, dls: true }]), /up to 50 overs/); assert.throws(() => see(s, [{ t: 'openers', striker: 0, nonStriker: 1, bowler: 10 }, { t: 'stop' }]), /second side/);
});

const tm = (o = {}) => ({ ...lim(0), format: 'test', days: 5, maxPerBowler: 0, ...o });
test('Test match: four innings, declaration, target, result by wickets, runs and tie', () => {
  const s = tm(); let ev = bat([], s, 300, 4, 200); ev.push({ t: 'close' }); let st = see(s, ev);
  assert.equal(st.innings[0].closed, 'declared'); assert.equal(E.statusLine(st), 'Innings break. A lead by 300'); assert.match(E.scoreLine(st, st.innings[0]), /^A, 1st innings 300\/4 dec/);
  bat(ev, s, 120, 9, 150); assert.equal(E.statusLine(see(s, ev)), 'B trail by 180'); bat(ev, s, 0, 1, 1); st = see(s, ev); assert.equal(st.next.followOn, 0); assert.equal(st.next.batting, 0);
  bat(ev, s, 100, 2, 90); ev.push({ t: 'close' }); st = see(s, ev); assert.equal(st.next.target, 281); assert.equal(st.next.batting, 1); assert.match(E.statusLine(st), /B need 281 to win/);
  const win = bat(ev.slice(), s, 280, 3, 200); assert.equal(E.statusLine(see(s, win)), 'B need 1 to win'); bat(win, s, 1, 0, 1); assert.equal(see(s, win).result.text, 'B won by 7 wickets');
  const lose = bat(ev.slice(), s, 270, 10, 200); assert.equal(see(s, lose).result.text, 'A won by 10 runs'); const tie = bat(ev.slice(), s, 280, 10, 200); assert.equal(see(s, tie).result.text, 'Match tied'); assert.throws(() => see(s, [...tie, { t: 'superover' }]), /only for a tied/);
  const draw = [...bat(ev.slice(), s, 100, 5, 200), { t: 'draw' }]; assert.equal(see(s, draw).result.text, 'Match drawn'); assert.equal(see(s, draw).result.winner, null);
  assert.throws(() => see(s, [...bat(ev.slice(), s, 10, 0, 6), { t: 'close' }]), /cannot be declared/);
  const p = Stats.match({ setup: s, events: win }), a1 = p.find((x) => x.name === 'a1'), t = Stats.total([{ label: '', players: p }]).find((x) => x.name === 'a1');
  assert.equal(a1.bats.length, 2); assert.equal(t.inn, 2); assert.equal(t.m, 1); assert.equal(t.r, a1.bats[0].r + a1.bats[1].r);
});
test('Test match: follow-on, innings victory, days and breaks', () => {
  const s = tm({ days: 3 }); let ev = bat([], s, 300, 10, 200); ev.push({ t: 'break', kind: 'stumps' }); assert.equal(E.statusLine(see(s, ev)), 'Stumps, day 1. Innings break. A lead by 300');
  bat(ev, s, 150, 10, 200); let st = see(s, ev); assert.equal(st.day, 2); assert.equal(st.next.followOn, 150); assert.equal(st.next.batting, 0);
  ev.push({ t: 'followon' }); st = see(s, ev); assert.equal(st.next.batting, 1); const inn = bat(ev.slice(), s, 100, 10, 200); assert.equal(see(s, inn).result.text, 'A won by an innings and 50 runs');
  bat(ev, s, 200, 10, 200); st = see(s, ev); assert.equal(st.next.batting, 0); assert.equal(st.next.target, 51);
  const near = tm(); const e2 = bat(bat([], near, 300, 10, 200), near, 150, 10, 200); assert.equal(see(near, e2).next.followOn, 0, 'five days need a lead of 200'); assert.throws(() => see(near, [...e2, { t: 'followon' }]), /not available/);
  const pen = bat(bat([], s, 100, 10, 100), s, 10, 0, 6); pen.push({ t: 'penalty', to: 'field' }); st = see(s, pen); assert.equal(st.innings[0].runs, 105); assert.equal(E.statusLine(st), 'B trail by 95');
  assert.throws(() => E.checkSetup(tm({ days: 6 })), /Days/); assert.throws(() => see(s, [{ t: 'revise', overs: 5 }]), /not reduced/); assert.throws(() => see(lim(20), [{ t: 'break', kind: 'stumps' }]), /not valid/);
  const capped = tm({ overs: 10, days: 1 }); st = see(capped, bat([], capped, 40, 1, 60)); assert.equal(st.innings[0].closed, 'overs completed');
});
