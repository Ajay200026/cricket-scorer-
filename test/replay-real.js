/* Replays real matches in Cricsheet JSON format and compares with the published figures.
 *   node test/replay-real.js <folder of json files> */
'use strict';
const fs = require('fs'), path = require('path');
const E = require('../public/engine.js');
const KIND = { bowled: 'bowled', caught: 'caught', 'caught and bowled': 'caught', lbw: 'lbw', 'run out': 'runout', stumped: 'stumped', 'hit wicket': 'hitwicket' };
const dir = process.argv[2];
const out = { files: 0, compared: 0, balls: 0, skipped: {}, failed: [], strikeFixes: 0, strikeFixCatch: 0 };
const skip = (why) => { out.skipped[why] = (out.skipped[why] || 0) + 1; };

for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
  out.files++;
  const d = JSON.parse(fs.readFileSync(path.join(dir, f)));
  const inns = (d.innings || []).filter((i) => !i.super_over);
  const o = d.info.outcome;
  if (inns.length !== 2 || o.result === 'no result') { skip('no full result'); continue; }
  if (o.method) { skip('rain rule (DLS)'); continue; }
  const teams = inns.map((i) => i.team);
  const all = inns.flatMap((i) => i.overs);
  const legalIn = (ov) => ov.deliveries.filter((x) => !(x.extras && (x.extras.wides || x.extras.noballs))).length;
  if (inns.some((i) => i.overs.slice(0, -1).some((ov) => legalIn(ov) !== 6) || i.overs.some((ov) => legalIn(ov) > 6))) { skip('umpire miscounted an over'); continue; }
  if (all.some((ov) => ov.deliveries.some((x) => x.extras && x.extras.penalty))) { skip('penalty runs (not supported)'); continue; }
  if (all.some((ov) => ov.deliveries.some((x) => (x.wickets || []).length > 1 || (x.wickets || []).some((w) => !KIND[w.kind] && !/^retired/.test(w.kind))))) { skip('rare dismissal'); continue; }
  const players = teams.map((t) => d.info.players[t]);
  const setup = { teams: teams.map((name, i) => ({ name, players: players[i] })), overs: d.info.overs, battingFirst: 0 };
  const events = [];
  try {
    const want = [];
    inns.forEach((inn, k) => {
      const B = players[k], F = players[1 - k];
      const flat = inn.overs.flatMap((ov) => ov.deliveries);
      const w = { runs: 0, wkts: 0, bat: {}, bowl: {} };
      let st = null;
      const cur = () => st.innings[k];
      const add = (e) => { events.push(e); st = E.replay({ setup, events }); };
      flat.forEach((x, i) => {
        const s = B.indexOf(x.batter), n = B.indexOf(x.non_striker), bw = F.indexOf(x.bowler);
        const ex = x.extras || {};
        if (i === 0) add({ t: 'openers', striker: s, nonStriker: n, bowler: bw });
        // Some files do not record a batter retiring hurt: they are simply gone on the next ball.
        if (i && st.need !== 'batter') {
          const gone = [cur().strike, cur().nonStrike].find((p) => p !== s && p !== n);
          if (gone !== undefined) { if (st.need === 'bowler') add({ t: 'bowler', id: bw }); add({ t: 'retire', id: gone, hurt: true }); out.unrecorded = (out.unrecorded || 0) + 1; }
        }
        if (st.need === 'batter') add({ t: 'batter', id: [s, n].find((p) => p !== cur().strike && p !== cur().nonStrike) });
        if (st.need === 'bowler') add({ t: 'bowler', id: bw });
        else if (cur().bowler !== bw) add({ t: 'bowler', id: bw });
        if (cur().strike !== s) { out.strikeFixes++; const p = flat[i - 1]; if (p && p.wickets && p.wickets[0].kind !== 'run out') out.strikeFixCatch++; add({ t: 'swap' }); }
        const e = { t: 'ball', extra: null, runs: x.runs.batter };
        if (x.runs.non_boundary) e.ran = true;
        if (ex.wides) { e.extra = 'wide'; e.runs = ex.wides - 1; }
        else if (ex.noballs) { e.extra = 'noball'; const more = (ex.byes || 0) + (ex.legbyes || 0) + ex.noballs - 1; if (more) { e.runs = more; e.nbRuns = ex.legbyes ? 'legbye' : 'bye'; } }
        else if (ex.byes) { e.extra = 'bye'; e.runs = ex.byes; } else if (ex.legbyes) { e.extra = 'legbye'; e.runs = ex.legbyes; }
        let retire = null;
        for (const wk of x.wickets || []) {
          const who = B.indexOf(wk.player_out);
          if (/^retired/.test(wk.kind)) { retire = { t: 'retire', id: who, hurt: wk.kind !== 'retired out' }; if (!retire.hurt) w.wkts++; continue; }
          w.wkts++;
          e.wicket = { kind: KIND[wk.kind], out: who };
          if (wk.kind === 'run out') { // the file does not say which end; use the next ball to tell
            const nx = flat[i + 1]; let end = 'striker';
            if (nx) { const surv = who === s ? n : s; const lastBall = (cur().balls + (ex.wides || ex.noballs ? 0 : 1)) % 6 === 0 && !(ex.wides || ex.noballs);
              const survStrike = B.indexOf(nx.batter) === surv; end = survStrike !== lastBall ? 'bowler' : 'striker'; }
            e.wicket.end = end;
          } else w.bowl[bw] = { r: 0, w: 0, ...(w.bowl[bw]) , w: ((w.bowl[bw] || {}).w || 0) + 1 };
        }
        add(e); out.balls++;
        if (retire && st.phase === 'live' && st.innings.length === k + 1 && !st.innings[k].closed) {
          if (st.need === 'bowler') add({ t: 'bowler', id: F.indexOf(flat[i + 1].bowler) });
          add(retire);
        }
        w.runs += x.runs.total;
        w.bat[s] = (w.bat[s] || 0) + x.runs.batter;
        w.bowl[bw] = w.bowl[bw] || { r: 0, w: 0 };
        // Before October 2017 byes off a no-ball were charged to the bowler; the current Laws charge only the no-ball.
        w.bowl[bw].r += x.runs.total - (ex.byes || 0) - (ex.legbyes || 0) - Math.max(0, (ex.noballs || 0) - 1);
      });
      if (!st.innings[k].closed) add({ t: 'close' });
      want.push(w);
    });
    const st = E.replay({ setup, events });
    const errs = [];
    want.forEach((w, k) => {
      const g = st.innings[k];
      if (g.runs !== w.runs || g.wickets !== w.wkts) errs.push(`innings ${k + 1}: ${g.runs}/${g.wickets}, expected ${w.runs}/${w.wkts}`);
      for (const id in w.bat) { const b = g.batters.find((z) => z.id === +id); if (!b || b.runs !== w.bat[id]) errs.push(`batter ${players[k][id]}`); }
      for (const id in w.bowl) { const b = g.bowlers.find((z) => z.id === +id); if (!b || b.runs !== w.bowl[id].r || b.wickets !== w.bowl[id].w) errs.push(`bowler ${players[1 - k][id]}`); }
    });
    if (o.result === 'tie') { if (st.result.text !== 'Match tied') errs.push(st.result.text); }
    else {
      if (st.setup.teams[st.result.winner]?.name !== o.winner) errs.push(`winner: ${st.result.text}`);
      if (o.by.runs && !st.result.text.includes(`by ${o.by.runs} run`)) errs.push(st.result.text);
      // An 'impact player' squad has 12 names, but still 10 wickets
      if (o.by.wickets && players[1].length === 11 && !st.result.text.includes(`by ${o.by.wickets} wicket`)) errs.push(`${st.result.text}, expected ${o.by.wickets}`);
    }
    if (errs.length) out.failed.push([f, errs.slice(0, 3)]); else out.compared++;
  } catch (err) { out.failed.push([f, err.message, err.eventIndex]); }
}
console.log(JSON.stringify({ ...out, failed: out.failed.length, examples: out.failed }, null, 1));
process.exitCode = out.failed.length ? 1 : 0;
