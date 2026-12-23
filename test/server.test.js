'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createServer } = require('../server/server.js');
const P = (n) => Array.from({ length: 11 }, (_, i) => `${n}${i + 1}`);
const match = (n) => ({ setup: { teams: [{ name: '<script>A', players: P('A') }, { name: 'B', players: P('B') }], overs: 5, battingFirst: 0 }, events: [{ t: 'openers', striker: 0, nonStriker: 1, bowler: 0 }, ...Array(n).fill({ t: 'ball', runs: 1, extra: null })] });
const key = 'k'.repeat(40);

test('saving, permissions, live updates and restart', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-'));
  let srv, url;
  const start = async () => { srv = createServer({ dataDir, password: 'pä ss' }); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${srv.address().port}`; };
  const stop = () => new Promise((r) => { srv.close(r); srv.closeAllConnections(); });
  const put = (id, rev, m, h = {}) => fetch(`${url}/api/matches/${id}`, { method: 'PUT', headers: { 'X-Match-Key': key, 'X-Scorer-Password': encodeURIComponent('pä ss'), ...h }, body: JSON.stringify({ rev, match: m }) });
  await start();
  t.after(async () => { await stop(); fs.rmSync(dataDir, { recursive: true }); });
  const id = 'abcdefghjk';

  assert.equal((await put(id, 1, match(0), { 'X-Scorer-Password': 'no' })).status, 401);
  assert.equal((await put(id, 1, match(0))).status, 200);
  assert.equal((await put(id, 2, match(1), { 'X-Match-Key': 'z'.repeat(40) })).status, 403, 'another key cannot change the match');
  assert.equal((await put(id, 2, { ...match(0), events: [{ t: 'ball', runs: 1 }] })).status, 422);
  assert.equal((await put('../../etc/x', 1, match(0))).status, 405);

  const body = await (await fetch(`${url}/api/matches/${id}`)).text();
  assert.ok(!body.includes('keyHash') && !body.includes(key), 'secrets are never public');
  const page = await (await fetch(`${url}/m/${id}`)).text();
  assert.ok(!page.includes('<script>A') && page.includes('&#60;script&#62;A'), 'team names are escaped');
  assert.match(page, /og:title/);

  const live = await fetch(`${url}/api/matches/${id}/live`);
  const reader = live.body.getReader(), dec = new TextDecoder();
  assert.match(dec.decode((await reader.read()).value), /"rev":1/);
  assert.equal((await put(id, 3, match(2))).status, 200);
  assert.match(dec.decode((await reader.read()).value), /"rev":3/);
  await reader.cancel();
  assert.equal((await put(id, 2, match(1))).status, 409, 'an old score cannot replace a newer one');

  await stop(); await start();
  assert.equal((await (await fetch(`${url}/api/matches/${id}`)).json()).rev, 3, 'kept after restart');
  for (let i = 0; i < 10; i++) await put('zzzzzzzzzz', 1, match(0), { 'X-Scorer-Password': 'no' });
  assert.equal((await put('zzzzzzzzzz', 1, match(0))).status, 429, 'password guessing is slowed');
});

test('3D models are served compressed and are not sent twice', async () => {
  const srv = createServer({ dataDir: require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'cs-')), password: 'p' });
  await new Promise((ok) => srv.listen(0, ok));
  try {
    const at = `http://127.0.0.1:${srv.address().port}`, r = await fetch(`${at}/models/ball.glb`);
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-encoding'), 'gzip'); assert.equal(r.headers.get('content-type'), 'model/gltf-binary');
    assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 4).toString(), 'glTF');
    assert.equal((await fetch(`${at}/models/ball.glb`, { headers: { 'If-None-Match': r.headers.get('etag') } })).status, 304);
    assert.equal((await fetch(`${at}/models/..%2f..%2fpackage.json`)).status, 404);
  } finally { srv.closeAllConnections(); srv.close(); }
});
