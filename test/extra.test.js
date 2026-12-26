'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../public/engine.js'), Cup = require('../public/cup.js'), Stats = require('../public/stats.js');
const P = (n) => Array.from({ length: 5 }, (_, i) => `${n}${i + 1}`);
const setup = (o = {}) => ({ teams: [{ name: 'A', players: P('a') }, { name: 'B', players: P('b') }], overs: 2, battingFirst: 0, ...o });
const o = (s = 0, n = 1, b = 0) => ({ t: 'openers', striker: s, nonStriker: n, bowler: b }), r = (...x) => x.map((runs) => ({ t: 'ball', runs })), W = { t: 'ball', runs: 0, wicket: { kind: 'bowled' } }, bat = (id) => ({ t: 'batter', id }), bowl = (id) => ({ t: 'bowler', id });
const go = (events, s) => E.replay({ setup: setup(s), events }), one = { overs: 1 };

test('super over: order, two wickets, who may play again, and repeat', () => {
  const tie = [o(), ...r(1, 0, 0, 0, 0, 0), o(), ...r(1, 0, 0, 0, 0, 0)];
  let st = go(tie, one); assert.ok(st.result.tie); assert.throws(() => go([...tie, o()], one), /finished/);
  const so = [...tie, { t: 'superover' }];
  st = go(so, one); assert.equal(st.next.batting, 1, 'the side that batted second starts'); assert.match(E.statusLine(st), /Super over next, B to bat first/);
  const first = [...so, o(0, 1, 0), W, bat(2), ...r(4), W]; // b1 and b3 out... two wickets end it
  st = go(first, one); assert.equal(st.innings[2].closed, 'all out'); assert.equal(st.next.target, 5); assert.equal(st.next.batting, 0);
  st = go([...first, o(0, 1, 0), ...r(6)], one); assert.equal(st.result.winner, 0); assert.match(st.result.text, /A won the super over/); assert.equal(st.result.tie, true);
  const again = [...first, o(0, 1, 0), ...r(4, 0, 0, 0, 0, 0), { t: 'superover' }];
  st = go(again, one); assert.equal(st.next.batting, 0); assert.ok(!st.next.bowlers.includes(0), 'the same bowler cannot bowl the next super over');
  assert.throws(() => go([...again, o(0, 1, 0)], one), /bowled the last super over/);
  st = go([...again, o(0, 1, 1), ...r(0, 0, 0, 0, 0, 0)], one); assert.ok(!st.next.batters.includes(0)); assert.throws(() => go([...again, o(0, 1, 1), ...r(0, 0, 0, 0, 0, 0), o(0, 1, 1)], one), /was out in an earlier super over/);
  assert.throws(() => go([o(), ...r(6, 0, 0, 0, 0, 0), o(), ...r(0, 0, 0, 0, 0, 0), { t: 'superover' }], one), /only for a tied/);
  const d = Cup.digest({ setup: setup(one), events: [...first, o(0, 1, 0), ...r(6)] }); assert.equal(d.inns.length, 2, 'super overs are not in the run rate'); assert.equal(d.winner, 0);
  assert.equal(Stats.match({ setup: setup(one), events: [...first, o(0, 1, 0), ...r(6)] }).find((p) => p.name === 'a1').bat.r, 1, 'nor in player figures');
});

test('rain: fewer overs and a revised target', () => {
  const a = [o(), ...r(6, 6, 6, 0, 0, 0)];
  let st = go([...a, { t: 'revise', overs: 1 }]); assert.equal(st.innings[0].closed, 'overs completed'); assert.equal(st.next.limit, 6); assert.equal(st.next.target, 19);
  const both = [...a, bowl(1), ...r(0, 0, 0, 0, 0, 0)];
  assert.throws(() => go([...both, { t: 'revise', overs: 1 }]), /new target/);
  const cut = [...both, { t: 'revise', overs: 1, target: 13 }]; st = go(cut); assert.match(E.statusLine(st), /B need 13 from 1 overs? to win/);
  st = go([...cut, o(), ...r(6, 6, 0, 0, 0, 0)]); assert.ok(st.result.tie);
  st = go([...cut, o(), ...r(6, 6, 1)]); assert.equal(st.result.text, 'B won by 4 wickets (revised target)');
  st = go([...cut, o(), ...r(0, 0, 0, 0, 0, 0)]); assert.equal(st.result.text, 'A won by 12 runs (revised target)');
  const d = Cup.digest({ setup: setup(), events: [...cut, o(), ...r(0, 0, 0, 0, 0, 0)] }); assert.deepEqual([d.inns[0].nr, d.inns[0].nb, d.inns[0].r], [12, 6, 18]);
  assert.throws(() => go([o(), { t: 'revise', overs: 3 }]), /between 1 and 2/); assert.throws(() => go([...a, bowl(1), ...r(1), { t: 'revise', overs: 1 }]), /already been bowled/);
  st = go([...both, o(), ...r(6, 6), { t: 'revise', overs: 1, target: 10 }]); assert.equal(st.result.winner, 1, 'already past the new target');
});

test('penalty runs go to the right side', () => {
  const bat1 = [o(), { t: 'penalty', to: 'field' }, { t: 'penalty', to: 'bat' }, ...r(1, 0, 0, 0, 0, 0)];
  let st = go([...bat1, o()], one); assert.equal(st.innings[0].runs, 6); assert.equal(st.innings[1].runs, 5); assert.equal(st.innings[1].target, 7);
  st = go([...bat1, o(), { t: 'penalty', to: 'field' }], one); assert.equal(st.innings[0].runs, 11); assert.equal(st.innings[1].target, 12);
  st = go([...bat1, o(), { t: 'penalty', to: 'bat' }], one); assert.equal(st.result.winner, 1);
  assert.equal(st.innings[1].bowlers[0].runs, 0, 'not charged to the bowler');
});

test('player figures, leaderboards and partnerships', () => {
  const ev = [o(), ...r(4, 6, 1), W, bat(2), ...r(0, 0), bowl(1), ...r(1, 0, 0, 0, 0, 0), o(), { t: 'ball', runs: 0, wicket: { kind: 'caught', fielder: 2 } }, bat(2), ...r(0, 0, 0, 0, 0), bowl(1), ...r(1, 0, 0, 0, 0, 0)];
  const m = { setup: setup(), events: ev }, st = E.replay(m), p = Stats.match(m), get = (n) => p.find((x) => x.name === n);
  assert.deepEqual(get('a1').bat, { r: 12, b: 4, f: 1, s: 1, out: false }); assert.deepEqual(get('a1').bowl, { b: 6, r: 0, w: 1, m: 1 }); assert.equal(get('a1').pts, 12 + 1 + 2 + 20 + 8);
  assert.equal(get('a3').ct, 1); assert.equal(Stats.best(m).name, 'a1');
  assert.deepEqual(st.innings[0].stands.map((s) => [s.runs, s.balls, s.unbroken]), [[11, 4, false], [1, 8, true]]);
  const t = Stats.total([{ label: 'x', players: p }, { label: 'y', players: p }]), a1 = Stats.board(t, 'runs')[0];
  assert.deepEqual([a1.name, a1.r, a1.m, a1.no, Stats.avg(a1), Stats.high(a1), Stats.fig(a1)], ['a1', 24, 2, 2, '-', '12*', '1/0']);
  for (const k of Object.keys(Stats.BOARDS)) Stats.board(t, k);
  assert.equal(st.innings[0].stands.reduce((s, x) => s + x.runs, 0), st.innings[0].runs);
});

test('milestones, match-ups, comments and the chosen best player', () => {
  const ev = [o(), W, bat(2), W, bat(3), W, { t: 'note', text: 'Clean  bowled' }, bat(4), ...r(6, 0, 0), bowl(1), ...r(4, 0, 0, 0, 0, 0), o(), ...r(0, 0, 0, 0, 0, 0), bowl(1), ...r(0, 0, 0, 0, 0, 0)];
  const st = go(ev); assert.equal(st.phase, 'done');
  assert.deepEqual(Stats.milestones(st).map((m) => m.text), ['Hat-trick for b1']);
  const third = st.innings[0].overs[0].balls[2]; assert.equal(third.comment, 'Clean bowled'); assert.match(E.describe(st, st.innings[0], third).detail, /Clean bowled\.$/);
  const m = Stats.matchups(st.innings[0]); assert.equal(m.reduce((s, x) => s + x.b, 0), 12); assert.equal(m.filter((x) => x.out).length, 3);
  assert.equal(go([...ev, { t: 'best', team: 1, id: 2 }]).best.id, 2); assert.equal(Stats.best({ setup: setup(), events: [...ev, { t: 'best', team: 1, id: 2 }] }).name, 'b3');
  assert.throws(() => go([o(), { t: 'best', team: 0, id: 0 }]), /after the match/); assert.throws(() => go([o(), { t: 'note', text: 'x' }]), /Score a ball/); assert.throws(() => go([...ev, { t: 'best', team: 0, id: 9 }]), /Choose a player/);
  const big = go([o(), ...r(6, 6, 6, 6, 6, 6), bowl(1), ...r(0), { t: 'swap' }, ...r(6, 6, 6)]); // openers put on 54, one reaches 50?
  assert.ok(Stats.milestones(big).some((x) => x.text === 'A reach 50')); assert.ok(!Stats.milestones(big).some((x) => /Partnership of 50/.test(x.text)), 'the same ball does not say 50 twice for the team and the stand');
  const t = Stats.total([{ label: '', players: Stats.match(st) }]); assert.equal(Stats.awards(t)[0].title, 'Player of the tournament');
  assert.equal(E.checkSetup({ ...setup(), umpires: ' X  and Y ' }).umpires, 'X and Y');
});
