'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const E = require('../public/engine.js');
const P = (n, k = 11) => Array.from({ length: k }, (_, i) => `${n}${i + 1}`);
const setup = (o = {}) => ({ teams: [{ name: 'Lions', players: P('L', o.k) }, { name: 'Tigers', players: P('T', o.k) }], overs: o.overs || 2, maxPerBowler: 0, battingFirst: 0 });
const open = { t: 'openers', striker: 0, nonStriker: 1, bowler: 10 };
const b = (runs, extra = null, more = {}) => ({ t: 'ball', runs, extra, ...more });
const play = (events, o) => E.replay({ setup: setup(o), events: [{ ...open, bowler: (o && o.k ? o.k : 11) - 1 }, ...events] });
const W = (kind, more = {}) => ({ wicket: { kind, ...more } });

test('singles rotate strike and an over change swaps ends', () => {
  assert.equal(play([b(1)]).innings[0].strike, 1);
  assert.equal(play([b(0), b(0), b(0), b(0), b(0), b(1)]).innings[0].strike, 0);
  assert.equal(play([b(0), b(0), b(0), b(0), b(0), b(0)]).innings[0].strike, 1);
});
test('wides and no-balls add a run and are not legal balls', () => {
  const i = play([b(0, 'wide'), b(4, 'wide'), b(4, 'noball'), b(2, 'noball', { nbRuns: 'bye' })]).innings[0];
  assert.equal(i.runs, 1 + 5 + 5 + 3); assert.equal(i.balls, 0);
  assert.deepEqual(i.extras, { wide: 6, noball: 2, bye: 2, legbye: 0, penalty: 0 });
  assert.equal(i.batters[0].runs, 4); assert.equal(i.batters[0].balls, 2);
  assert.equal(i.bowlers[0].runs, 6 + 5 + 1);
});
test('byes do not count against the bowler, so the over is a maiden', () => {
  const i = play([b(0), b(2, 'bye'), b(0), b(0), b(0), b(0)]).innings[0];
  assert.equal(i.runs, 2); assert.equal(i.bowlers[0].runs, 0); assert.equal(i.bowlers[0].maidens, 1);
});
test('new batter takes the end where the wicket fell', () => {
  const c = play([b(0, null, W('caught', { fielder: 3 })), { t: 'batter', id: 2 }]).innings[0];
  assert.deepEqual([c.strike, c.nonStrike], [2, 1]);
  // Run one, turn for two, out at the bowler's end: survivor is on strike
  const r = play([b(1, null, W('runout', { out: 0, end: 'bowler' })), { t: 'batter', id: 2 }]).innings[0];
  assert.deepEqual([r.strike, r.nonStrike], [1, 2]);
  assert.equal(r.runs, 1); assert.equal(r.bowlers[0].wickets, 0);
});
test('wicket on the last ball of an over asks for batter then bowler', () => {
  const ev = [b(0), b(0), b(0), b(0), b(0), b(0, null, W('bowled'))];
  assert.equal(play(ev).need, 'batter');
  const s = play([...ev, { t: 'batter', id: 2 }]);
  assert.equal(s.need, 'bowler'); assert.deepEqual([s.innings[0].strike, s.innings[0].nonStrike], [1, 2]);
});
test('impossible dismissals and choices are refused', () => {
  assert.throws(() => play([b(0, 'noball', W('bowled'))]), /no-ball/);
  assert.throws(() => play([b(0, 'wide', W('caught'))]), /wide/);
  assert.throws(() => play([b(0), b(0), b(0), b(0), b(0), b(0), { t: 'bowler', id: 10 }]), /two overs in a row/);
  assert.throws(() => play([b(0, null, W('bowled')), b(1)]), /next batter/);
  assert.throws(() => play([b(0, null, W('bowled')), { t: 'batter', id: 0 }]), /already batted/);
});
test('results: win by wickets, by runs, tie', () => {
  const o = { overs: 1 };
  const first = [b(4), b(0), b(0), b(0), b(0), b(0)];
  const w = play([...first, open, b(4), b(1)], o); assert.equal(w.result.text, 'Tigers won by 10 wickets');
  const r = play([...first, open, b(0), b(0), b(0), b(0), b(0), b(1)], o); assert.equal(r.result.text, 'Lions won by 3 runs');
  const t = play([...first, open, ...first], o); assert.equal(t.result.text, 'Match tied');
  assert.throws(() => play([...first, open, ...first, b(1)], o), /finished/);
});
test('small sides are all out when nobody is left, and retired hurt can return', () => {
  const s = play([b(0, null, W('bowled')), { t: 'batter', id: 2 }, b(0, null, W('bowled'))], { k: 3 });
  assert.equal(s.innings[0].closed, 'all out');
  const h = play([{ t: 'retire', id: 0, hurt: true }, { t: 'batter', id: 2 }, b(0, null, W('bowled')), { t: 'batter', id: 0 }], { k: 3 });
  assert.equal(h.innings[0].closed, null); assert.equal(h.innings[0].strike, 0); assert.equal(h.innings[0].wickets, 1);
});
test('WhatsApp message carries score and link, and names cannot break formatting', () => {
  const m = { setup: setup(), events: [open, b(4)] }; m.setup.teams[0].name = 'Li*ons';
  const text = E.message(E.replay(m), 'over', 'https://x.test/m/abc');
  assert.match(text, /\*Lions 4\/0 \(0\.1 ov\)\*/); assert.match(text, /https:\/\/x\.test\/m\/abc$/);
});
