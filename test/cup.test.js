'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const Cup = require('../public/cup.js');
const T = (n, c) => ({ name: n, color: c || 'blue', players: ['A', 'B', 'C'].map((p) => `${n} ${p}`) });
const make = (n, finals = 4, rules = {}) => Cup.create({ name: 'Cup', overs: 20, maxPerBowler: 4, rules: { win: 2, draw: 1, finals, ...rules }, teams: Array.from({ length: n }, (_, i) => T(`T${i + 1}`)) });
// A finished match: runs and balls for the fixture's first and second team
const dig = (ra, ba, rb, bb, o = {}) => ({ done: true, overs: 20, tie: ra === rb, winner: ra === rb ? null : ra > rb ? 0 : 1, text: 'x', inns: [[0, ra, ba, o.outA], [1, rb, bb, o.outB]].map(([t, r, b, out]) => ({ t, r, w: 5, b, out: !!out, nr: r, nb: out ? 120 : b })), ...o.more });
const mid = (i) => `match${String(i).padStart(5, '0')}`;
function play(cup, results) { const d = {}; cup.fixtures.forEach((f, i) => { const r = results(f, i); if (r) { f.match = mid(i); d[f.match] = r; } }); return d; }

test('every team plays every other team once, and rests are spread out', () => {
  for (let n = 2; n <= 16; n++) {
    const list = Cup.roundRobin(n), pairs = new Set(list.map(([a, b]) => [a, b].sort((x, y) => x - y).join()));
    assert.equal(list.length, (n * (n - 1)) / 2); assert.equal(pairs.size, list.length);
    assert.ok(list.every(([a, b]) => a !== b));
  }
});

test('points and net run rate, worked out by hand', () => {
  const cup = make(3, 0), d = {};
  const set = (a, b, r) => { const i = cup.fixtures.findIndex((f) => f.a + f.b === a + b && [a, b].includes(f.a)), f = cup.fixtures[i]; f.a = a; f.b = b; f.match = mid(i); d[f.match] = r; };
  set(0, 1, dig(160, 120, 120, 90, { outB: true })); // T2 all out in 15 overs: counts as 20
  set(1, 2, dig(150, 120, 151, 108)); // T3 chase it in 18 overs
  set(0, 2, dig(140, 120, 140, 120)); // tie
  const v = Cup.view(cup, d), row = (t) => v.rows.find((r) => r.team === t);
  assert.deepEqual([0, 1, 2].map((t) => row(t).pts), [3, 0, 3]);
  assert.ok(Math.abs(row(0).nrr - (300 / 40 - 260 / 40)) < 1e-9); // +1.000
  assert.ok(Math.abs(row(1).nrr - (270 / 40 - 311 / 38)) < 1e-9);
  assert.ok(Math.abs(row(2).nrr - (291 / 38 - 290 / 40)) < 1e-9); // +0.408
  assert.deepEqual(v.rows.map((r) => r.team), [0, 2, 1], 'level on points: run rate decides');
  assert.equal(Cup.nrrText(row(0).nrr), '+1.000'); assert.equal(Cup.nrrText(-0.0001), '+0.000');
  assert.equal(v.champion, 0);
});

test('abandoned matches and walkovers give points but do not change run rate', () => {
  const cup = make(3, 0), d = {};
  cup.fixtures[0].match = mid(0); d[mid(0)] = { done: true, overs: 20, tie: false, winner: null, text: 'Match abandoned', inns: [{ t: 0, r: 90, w: 1, b: 30, out: false }] };
  cup.fixtures[1].decided = { winner: cup.fixtures[1].a };
  const v = Cup.view(cup, d), f = cup.fixtures[1];
  for (const t of [cup.fixtures[0].a, cup.fixtures[0].b]) assert.ok(v.rows.find((r) => r.team === t).d === 1);
  assert.ok(v.rows.every((r) => r.nrr === 0));
  assert.match(v.games.find((g) => g.id === f.id).text, /won by walkover/);
  assert.equal(v.champion, null, 'one match is still to be played');
});

test('top four go to the semi-finals, 1st v 4th and 2nd v 3rd, then the final', () => {
  const cup = make(5), better = (f) => (f.a < f.b ? dig(150, 120, 100 + f.a, 120) : dig(100 + f.b, 120, 150, 120));
  const d = play(cup, (f, i) => (f.stage === 'league' && i > 0 ? better(f) : null));
  assert.deepEqual(Cup.view(cup, d).finals[0].names, ['1st in the table', '4th in the table'], 'not decided while a league match is left');
  cup.fixtures[0].match = mid(0); d[mid(0)] = better(cup.fixtures[0]);
  let v = Cup.view(cup, d);
  assert.deepEqual(v.finals.map((x) => [x.a, x.b, x.status]), [[0, 3, 'ready'], [1, 2, 'ready'], [null, null, 'waiting']]);
  const [s1, s2, fin] = cup.fixtures.filter((f) => f.stage !== 'league');
  Object.assign(s1, { a: 0, b: 3, match: mid(90) }); d[mid(90)] = dig(100, 120, 100, 120); // tied semi-final
  v = Cup.view(cup, d); assert.equal(v.finals[0].pick, true); assert.equal(v.finals[2].a, null);
  s1.decided = { winner: 3 };
  Object.assign(s2, { a: 1, b: 2, match: mid(91) }); d[mid(91)] = dig(120, 120, 100, 120);
  v = Cup.view(cup, d); assert.deepEqual([v.finals[2].a, v.finals[2].b], [3, 1]); assert.equal(v.champion, null);
  Object.assign(fin, { a: 3, b: 1, match: mid(92) }); d[mid(92)] = dig(99, 120, 120, 100);
  Cup.check(cup); v = Cup.view(cup, d);
  assert.equal(v.champion, 1); assert.equal(Cup.headline(cup, v), 'T2 are the champions');
  assert.match(Cup.message(cup, v, 'table', 'http://x/t/1'), /1\. T1: \*8 pts\* \(4 played, 4 won, NRR \+/);
  // finals do not count in the points table
  assert.equal(v.rows.find((r) => r.team === 0).p, 4);
});

test('digest reads a real scored match, including all out and tie', () => {
  const setup = { teams: [T('X'), T('Y', 'red')], overs: 1, battingFirst: 1 }, o = { t: 'openers', striker: 0, nonStriker: 1, bowler: 0 }, dot = { t: 'ball', runs: 0 }, out = { t: 'ball', runs: 0, wicket: { kind: 'bowled' } };
  const y = [o, { t: 'ball', runs: 4 }, out, { t: 'batter', id: 2 }, out];
  let d = Cup.digest({ setup, events: [...y, o, { t: 'ball', runs: 4 }, dot, dot, dot, dot, dot] });
  assert.deepEqual(d.inns, [{ t: 1, r: 4, w: 2, b: 3, out: true, nr: 4, nb: 6 }, { t: 0, r: 4, w: 0, b: 6, out: false, nr: 4, nb: 6 }]);
  assert.ok(d.done && d.tie && d.winner === null);
  d = Cup.digest({ setup, events: [...y, o, { t: 'ball', runs: 6 }] });
  assert.equal(d.winner, 0); assert.equal(d.tie, false);
  assert.equal(Cup.digest({ setup, events: [o, { t: 'abandon' }] }).tie, false);
});

test('wrong tournaments are refused', () => {
  assert.throws(() => make(3, 4), /at least 4 teams/); assert.throws(() => make(1, 0), /2 to 16/);
  assert.throws(() => make(4, 4, { win: 1, draw: 2 }), /more points/);
  const c = make(4), bad = (fn) => { const x = structuredClone(c); fn(x); return () => Cup.check(x); };
  assert.throws(bad((x) => { x.teams[1].name = 't1'; }), /Two teams/);
  assert.throws(bad((x) => { x.fixtures[0].b = x.fixtures[0].a; }), /play itself/);
  assert.throws(bad((x) => { x.fixtures[0].match = '../../etc'; }), /not valid/);
  assert.throws(bad((x) => { x.fixtures.pop(); }), /not complete/);
  assert.throws(bad((x) => { x.fixtures[0].decided = { winner: 9 }; }), /one of the two/);
});
