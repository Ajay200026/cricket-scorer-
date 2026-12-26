/* Live scoreboard server. Node built-ins only.
 *   GET  /              scoring (admin) page
 *   GET  /m/:id         public scoreboard, the link shared on WhatsApp
 *   GET  /api/matches/:id        match as JSON
 *   GET  /api/matches/:id/live   live updates (Server-Sent Events)
 *   PUT  /api/matches/:id        save the match (scorer only)
 *   GET  /t/:id         public tournament page; /api/cups/:id works like /api/matches/:id */
'use strict';
const http = require('node:http');
const zlib = require('node:zlib');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const engine = require('../public/engine.js');
const Cup = require('../public/cup.js');
const Stats = require('../public/stats.js');

const PUBLIC = path.join(__dirname, '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary' };
const FILES = new Set(['admin.html', 'admin.js', 'dls.js', 'engine.js', 'viewer.js', 'stats.js', 'picture.js', 'tv.js', 'tv.css', 'cup.js', 'cup-view.js', 'admin-cup.js', 'style.css', 'preview.png', 'logo.png', 'stage.js', 'stage3d.js', 'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-600-normal.woff2', 'fonts/barlow-condensed-latin-700-normal.woff2']);
for (const f of fs.readdirSync(path.join(PUBLIC, 'models'))) if (f.endsWith('.glb')) FILES.add(`models/${f}`);
const packed = new Map(); // big files, compressed once
const ID = /^[a-z0-9]{10}$/;
const MAX_BODY = 1024 * 1024;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const same = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function createServer({ dataDir, password, publicUrl = '' }) {
  if (!password) throw new Error('A scorer password is required');
  fs.mkdirSync(dataDir, { recursive: true });
  const cache = new Map();     // id -> { keyHash, rev, match }
  const watchers = new Map();  // id -> Set of responses
  const failures = new Map();  // ip -> { n, until }

  const file = (id) => path.join(dataDir, `${id}.json`);
  function load(id) {
    if (cache.has(id)) return cache.get(id);
    try {
      const rec = JSON.parse(fs.readFileSync(file(id), 'utf8'));
      cache.set(id, rec);
      return rec;
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }
  function save(id, rec) {
    const tmp = `${file(id)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(rec)); // write then rename, so a crash cannot leave half a file
    fs.renameSync(tmp, file(id));
    cache.set(id, rec);
  }
  /* A tournament is stored as cup-<id>.json. Its page is filled in from the saved matches, so a ball scored in one
   * of them is also sent to everyone watching the tournament. */
  const cupsOf = new Map(); // match id -> id of the tournament it belongs to
  const link = (id, cup) => { for (const [m, c] of cupsOf) if (c === id) cupsOf.delete(m); for (const f of cup.fixtures) if (f.match && !cupsOf.has(f.match)) cupsOf.set(f.match, id); };
  for (const f of fs.readdirSync(dataDir)) { const m = f.match(/^cup-([a-z0-9]{10})\.json$/); if (m) link(m[1], load(`cup-${m[1]}`).cup); }
  const digests = new Map();
  function digest(id) {
    const rec = load(id);
    if (!rec) return null;
    let d = digests.get(id);
    if (!d || d.rev !== rec.rev) digests.set(id, d = { rev: rec.rev, value: Cup.digest(rec.match) });
    return d.value;
  }
  const figures = new Map(); // match id -> { rev, value }: player figures, worked out once for each change
  function players(cup) {
    return Stats.cup(cup, Cup.view(cup, played(cup)), (id) => {
      const rec = load(id);
      if (!rec) return null;
      if (!figures.has(id) || figures.get(id).rev !== rec.rev) figures.set(id, { rev: rec.rev, value: Stats.match(rec.match) });
      return figures.get(id).value;
    });
  }
  const played = (cup) => Object.fromEntries(cup.fixtures.filter((f) => f.match).map((f) => [f.match, digest(f.match)]).filter(([, d]) => d));
  const publicView = (name) => {
    const rec = load(name);
    if (rec.cup) return { rev: rec.rev, updated: rec.updated, cup: rec.cup, digests: played(rec.cup) };
    const cup = cupsOf.get(name);
    return { rev: rec.rev, updated: rec.updated, match: rec.match, cup: cup ? { id: cup, name: load(`cup-${cup}`).cup.name } : null };
  };
  function tell(name) {
    const set = watchers.get(name);
    if (!set) return;
    const data = `data: ${JSON.stringify(publicView(name))}\n\n`;
    for (const r of set) r.write(data);
  }

  function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...extra });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }
  const html = (res, code, body, csp) => send(res, code, body, TYPES['.html'], { 'Content-Security-Policy': csp, 'X-Frame-Options': 'DENY' });
  const CSP = "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'none'";

  function base(req) {
    if (publicUrl) return publicUrl.replace(/\/+$/, '');
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0] === 'https' ? 'https' : 'http';
    return `${proto}://${req.headers.host || 'localhost'}`;
  }

  function viewerPage(req, res, id, screen) {
    const rec = load(id);
    let title = 'Match not found', desc = 'Check the link, or ask the scorer to send it again.';
    if (rec) {
      const st = engine.replay(rec.match);
      const inn = st.innings[st.innings.length - 1];
      title = `${st.setup.teams[0].name} vs ${st.setup.teams[1].name}`;
      desc = `${inn ? `${engine.scoreLine(st, inn)}. ` : ''}${engine.statusLine(st)}. Tap for the live scoreboard.`;
    }
    page(req, res, screen ? 'tv.html' : 'viewer.html', `/m/${id}${screen || ''}`, !!rec, title, desc);
  }
  function cupPage(req, res, id) {
    const rec = load(`cup-${id}`);
    page(req, res, 'cup.html', `/t/${id}`, !!rec, rec ? rec.cup.name : 'Tournament not found', rec ? `${Cup.headline(rec.cup, Cup.view(rec.cup, played(rec.cup)))}. Tap for the points table, fixtures and live scores.` : 'Check the link, or ask the scorer to send it again.');
  }
  function page(req, res, file, where, found, title, desc) {
    const url = `${base(req)}${where}`;
    const tags = `<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(`${base(req)}/preview.png`)}">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`;
    html(res, found ? 200 : 404, fs.readFileSync(path.join(PUBLIC, file), 'utf8').replace('<!--META-->', () => tags), CSP);
  }

  function live(req, res, id) {
    const rec = load(id);
    if (!rec) return send(res, 404, { error: 'Not found' });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(`retry: 3000\ndata: ${JSON.stringify(publicView(id))}\n\n`);
    if (!watchers.has(id)) watchers.set(id, new Set());
    const set = watchers.get(id);
    set.add(res);
    req.on('close', () => { set.delete(res); if (!set.size) watchers.delete(id); });
  }
  const beat = setInterval(() => { for (const set of watchers.values()) for (const r of set) r.write(': keep-alive\n\n'); }, 20000);
  beat.unref();

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const parts = []; let size = 0;
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(Object.assign(new Error('Match is too large'), { code: 413 })); req.removeAllListeners('data'); req.resume(); } else parts.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
      req.on('error', reject);
    });
  }

  function passwordOk(req) {
    const ip = req.socket.remoteAddress;
    const f = failures.get(ip);
    if (f && f.until > Date.now()) throw Object.assign(new Error('Too many wrong passwords. Wait a minute and try again.'), { code: 429 });
    if (same(req.headers['x-scorer-password'] || '', encodeURIComponent(password))) { failures.delete(ip); return true; }
    const n = f && f.until === 0 ? f.n + 1 : 1;
    failures.set(ip, { n, until: n >= 10 ? Date.now() + 60000 : 0 });
    return false;
  }

  async function put(req, res, id) {
    const body = await readBody(req);
    let data;
    try { data = JSON.parse(body); } catch { return send(res, 400, { error: 'Not valid JSON' }, undefined, CORS); }
    const key = String(req.headers['x-match-key'] || '');
    if (key.length < 32) return send(res, 401, { error: 'Match key is missing' }, undefined, CORS);
    const rec = load(id); // after the await, so nothing can change between check and save
    if (rec) {
      if (!same(sha(key).toString('hex'), rec.keyHash)) return send(res, 403, { error: 'This belongs to another scorer' }, undefined, CORS);
    } else if (!passwordOk(req)) return send(res, 401, { error: 'The scorer password is wrong' }, undefined, CORS);
    if (!data || !Number.isInteger(data.rev) || data.rev < 1) return send(res, 400, { error: 'Revision is missing' }, undefined, CORS);
    if (rec && data.rev < rec.rev) return send(res, 409, { error: 'A newer score is already online', rev: rec.rev }, undefined, CORS);
    if (rec && data.rev === rec.rev) return send(res, 200, { ok: true, rev: rec.rev }, undefined, CORS);
    const isCup = id.startsWith('cup-'), next = { keyHash: rec ? rec.keyHash : sha(key).toString('hex'), rev: data.rev, updated: new Date().toISOString() };
    try {
      if (isCup) next.cup = Cup.check(data.cup);
      else {
        next.match = { setup: engine.checkSetup(data.match && data.match.setup), events: data.match.events };
        engine.replay(next.match);
      }
    } catch (err) {
      if (err instanceof engine.ScoringError) return send(res, 422, { error: err.message }, undefined, CORS);
      throw err;
    }
    save(id, next);
    if (isCup) link(id.slice(4), next.cup);
    tell(id);
    if (cupsOf.has(id)) tell(`cup-${cupsOf.get(id)}`);
    send(res, 200, { ok: true, rev: next.rev }, undefined, CORS);
  }
  // The desktop app saves from its own window, so other origins are allowed. Access is by key, never by cookie.
  const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Match-Key, X-Scorer-Password', 'Access-Control-Max-Age': '600' };

  const server = http.createServer(async (req, res) => {
    try {
      const p = new URL(req.url, 'http://x').pathname;
      const isGet = req.method === 'GET' || req.method === 'HEAD';
      let m;
      if ((m = p.match(/^\/api\/(matches|cups)\/([^/]+)(\/live)?$/)) && ID.test(m[2])) {
        const name = m[1] === 'cups' ? `cup-${m[2]}` : m[2];
        if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
        if (req.method === 'PUT' && !m[3]) return await put(req, res, name);
        if (req.method === 'GET' && m[3]) return live(req, res, name);
        if (isGet) return load(name) ? send(res, 200, publicView(name), undefined, CORS) : send(res, 404, { error: 'Not found' }, undefined, CORS);
      }
      if (isGet && (m = p.match(/^\/api\/cups\/([^/]+)\/players$/)) && ID.test(m[1])) { const rec = load(`cup-${m[1]}`); return rec ? send(res, 200, players(rec.cup), undefined, CORS) : send(res, 404, { error: 'Not found' }, undefined, CORS); }
      if (!isGet) return send(res, 405, { error: 'Not allowed' });
      if (p === '/healthz') return send(res, 200, { ok: true });
      if ((m = p.match(/^\/m\/([^/]+)(\/tv|\/overlay)?$/)) && ID.test(m[1])) return viewerPage(req, res, m[1], m[2]);
      if ((m = p.match(/^\/t\/([^/]+)$/)) && ID.test(m[1])) return cupPage(req, res, m[1]);
      if (p === '/') return html(res, 200, fs.readFileSync(path.join(PUBLIC, 'admin.html')), CSP.replace("connect-src 'self' blob:", 'connect-src *'));
      const name = p.slice(1);
      if (/^(models\/|stage3d)/.test(name) && FILES.has(name)) { // large and rarely changed: compressed, and kept by the phone
        const full = path.join(PUBLIC, name), tag = `"${Math.round(fs.statSync(full).mtimeMs).toString(36)}"`, head = { ETag: tag, 'Cache-Control': name.startsWith('models/') ? 'public, max-age=86400' : 'no-cache', Vary: 'Accept-Encoding' };
        if (req.headers['if-none-match'] === tag) { res.writeHead(304, head); return res.end(); }
        if (!/\bgzip\b/.test(req.headers['accept-encoding'] || '')) return send(res, 200, fs.readFileSync(full), TYPES[path.extname(name)], head);
        if (!packed.has(name)) packed.set(name, new Promise((ok, no) => zlib.gzip(fs.readFileSync(full), { level: 9 }, (e, b) => (e ? no(e) : ok(b)))));
        return send(res, 200, await packed.get(name), TYPES[path.extname(name)], { ...head, 'Content-Encoding': 'gzip' });
      }
      if (FILES.has(name) && name !== 'admin.html') return send(res, 200, fs.readFileSync(path.join(PUBLIC, name)), TYPES[path.extname(name)], { 'Cache-Control': 'no-cache', ...(name === 'logo.png' ? { 'Access-Control-Allow-Origin': '*' } : {}) }); // the desktop window draws the logo into pictures
      send(res, 404, 'Page not found', 'text/plain; charset=utf-8');
    } catch (err) {
      if (!err.code || typeof err.code !== 'number') console.error(err);
      if (!res.headersSent) send(res, typeof err.code === 'number' ? err.code : 500, { error: typeof err.code === 'number' ? err.message : 'Server error' }, undefined, CORS);
      else res.end();
    }
  });
  server.on('close', () => clearInterval(beat));
  return server;
}

module.exports = { createServer };

if (require.main === module) {
  const password = process.env.SCORER_PASSWORD || crypto.randomBytes(6).toString('hex');
  const port = Number(process.env.PORT) || 3210;
  createServer({ dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data'), password, publicUrl: process.env.PUBLIC_URL }).listen(port, () => {
    console.log(`Cricket scorer running at http://localhost:${port}`);
    if (!process.env.SCORER_PASSWORD) console.log(`Scorer password for this run: ${password}  (set SCORER_PASSWORD to choose your own)`);
  });
}
