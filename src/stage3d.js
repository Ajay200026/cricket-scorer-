/* 3D replay of one ball, using the "Cricket 3D model kit" models (public/models, made by tools/build-models.mjs).
 * Kit axes, in metres: pitch centre at 0, bowler runs towards +z, striker's stumps at z = 10.06, +x is the off side of a right-hander.
 * The ball's path is drawn only from what the scorer recorded: the delivery needs a length and a line, the shot needs a place.
 * Every frame is worked out from the time alone, so a replay can be shown from any moment. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';

const E = window.CricketEngine, V = (x, y, z) => new THREE.Vector3(x, y, z), RAD = Math.PI / 180;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const STUMPS = 10.06, ROPE = 65, RELEASE = [0.28, 2.07, -9.58];
const BOUNCE = { yorker: 1.5, full: 3.6, good: 6.6, short: 9.4, bouncer: 11 }; // metres in front of the stumps
const RISE = { yorker: 0.15, full: 0.45, good: 0.8, short: 1.15, bouncer: 1.75, fulltoss: 0.75 };
const LINE = { wideoff: 1.05, outoff: 0.5, off: 0.12, middle: 0, leg: -0.12, downleg: -0.55 };
const FLIGHT = { fast: 0.75, medium: 0.95, offspin: 1.2, legspin: 1.2, leftspin: 1.2 };
// where and when bat meets ball in each batting clip
const CLIP = { drive: { t: 0.83, x: 0.3, y: 0.6, z: 7.72 }, loft: { t: 0.83, x: 0.3, y: 0.6, z: 7.72 }, pull: { t: 0.8, x: 0.62, y: 1.12, z: 8.3 }, cut: { t: 0.8, x: 0.75, y: 0.84, z: 9.05 }, sweep: { t: 0.8, x: 0.59, y: 0.43, z: 8.13 } };
const SHOTS = { drive: 'drive', defend: 'drive', edge: 'drive', miss: 'drive', leave: 'drive', loft: 'loft', pull: 'pull', flick: 'pull', cut: 'cut', sweep: 'sweep' };
// kit camera for each score animation: centre height, radius, length of the clip
const EVENTS = { four: [1.75, 2.5, 2.5], six: [2.1, 2.9, 3], wicket: [1.35, 2.0, 2.5], no_ball: [1.45, 1.9, 2.5], wide: [1.35, 2.4, 2.5], bye: [1.25, 2.1, 2.4], leg_bye: [1.25, 2.1, 2.4], dot_ball: [1.3, 1.9, 2.2] };
const FIELD = [[2.4, 18], [30, 8], [27, -12], [14, -29], [-14, -29], [-27, -9], [-30, 9], [-34, 46], [34, 46]];
const MAIN = ['stadium', 'sky', 'ball', 'stumps', 'batter', 'bowler', 'fielder', 'keeper', 'umpire'];

export function plan(st, ball) {
  const i = ball.info || {}, hand = i.hand === 'left' ? -1 : 1, segs = [];
  const p = { ball, info: i, hand, segs, delivery: !!(i.length && i.line), shot: null };
  const still = i.shot === 'miss' || i.shot === 'leave', noShot = ball.kind && !['caught', 'runout'].includes(ball.kind);
  const passed = ['wide', 'bye', 'legbye'].includes(ball.extra);
  const hit = i.spot && !still && !noShot;
  const spot = hit ? [(-i.spot[0] * ROPE) / 100, (-i.spot[1] * ROPE) / 100] : null;
  let clip = SHOTS[i.shot];
  if (!clip && ball.boundary === 6) clip = 'loft';
  if (!clip && spot) { const a = Math.atan2(spot[0] * hand, 8 - spot[1]) / RAD; clip = a > 50 ? 'cut' : a < -50 ? 'pull' : 'drive'; }
  p.clip = clip || 'drive'; const c = CLIP[p.clip];
  p.swing = i.shot === 'leave' || (passed && !i.shot) ? 'leave' : ['defend', 'edge'].includes(i.shot) ? 'defend' : 'full';
  p.lineX = p.delivery ? LINE[i.line] * hand : 0;
  p.release = 1.3;                                                        // 0.8 s of run-up, then the ball leaves the hand
  p.contact = p.delivery ? p.release + (FLIGHT[i.style] || 0.95) : 1.35;
  p.batX = p.delivery && p.swing !== 'leave' ? clamp(p.lineX - c.x * hand, -0.75, 0.75) : 0;     // the batter moves across to the ball
  let t = p.contact;
  const add = (name, len, extra) => { segs.push({ name, a: t, b: t + len, ...extra }); t += len; };
  segs.push({ name: 'bowl', a: 0, b: p.contact });
  if (spot) {
    const from = V(p.batX + c.x * hand, c.y, c.z); let to = V(spot[0], 0, spot[1]);
    if (ball.boundary) { // same direction, on to the rope or into the stand
      const rad = ball.boundary === 6 ? 82 : ROPE + 1, d = to.clone().sub(from).setY(0); if (d.length() < 0.5) d.set(0, 0, -1); d.normalize();
      const f = V(from.x, 0, from.z), b = f.dot(d), q = -b + Math.sqrt(b * b - f.dot(f) + rad * rad);
      to = f.addScaledVector(d, q).setY(ball.boundary === 6 ? 8 : 0);
    }
    const len = Math.hypot(to.x - from.x, to.z - from.z), dir = to.clone().sub(from).setY(0).normalize();
    p.shot = { from, to, len, dir, dur: ball.boundary === 6 ? 2.5 : ball.kind === 'caught' ? 1.1 + len / 55 : 0.8 + len / 50 };
    add('shot', p.shot.dur + (ball.kind === 'caught' ? 0.6 : 0.15));
  } else if (p.delivery) add('through', ['bowled', 'lbw', 'stumped'].includes(ball.kind) ? 0.25 : 0.7);
  if (['bowled', 'stumped', 'hitwicket', 'runout'].includes(ball.kind)) add('stumps', 1.7);
  if (ball.kind === 'lbw') add('appeal', 1.7);
  const runs = ball.boundary || ball.kind ? 0 : Math.min(3, ball.ran || 0);
  if (runs) add('run', runs * 1.15 + 0.2, { runs });
  p.title = t;
  const event = ball.kind ? 'wicket' : ball.boundary === 6 ? 'six' : ball.boundary === 4 ? 'four' : ball.extra === 'wide' ? 'wide' : ball.extra === 'noball' ? 'no_ball' : ball.extra === 'bye' ? 'bye' : ball.extra === 'legbye' ? 'leg_bye' : ball.ran ? null : 'dot_ball';
  if (event) add('event', EVENTS[event][2] - 0.1, { event });
  const signal = ball.kind ? 'Out' : ball.extra ? { wide: 'Wide', noball: 'NoBall', bye: 'Bye', legbye: 'LegBye' }[ball.extra] : { 6: 'Six', 4: 'Four' }[ball.boundary];
  if (signal) add('signal', 1.6, { signal });
  if (st && st.result && st.result.winner != null) add('trophy', 3);
  if (!signal && !event && !runs) add('hold', 0.5);
  p.end = t;
  return p;
}

/** Where the ball is at time t, or null when nobody recorded it. */
export function ballAt(p, t) {
  const c = CLIP[p.clip], zc = p.shot || p.swing !== 'leave' ? c.z : 8.6, len = p.info.length;
  if (t < p.contact) {
    if (!p.delivery || t < p.release) return null;
    const u = (t - p.release) / (p.contact - p.release), z = lerp(RELEASE[2], zc, u), x = lerp(RELEASE[0], p.lineX, u);
    let y;
    if (len === 'fulltoss') y = lerp(RELEASE[1], RISE.fulltoss, u * u);
    else {
      const ub = Math.min(0.97, (STUMPS - BOUNCE[len] - RELEASE[2]) / (zc - RELEASE[2]));
      y = u < ub ? RELEASE[1] * (1 - (u / ub) ** 1.7) + 0.05 : 0.05 + RISE[len] * Math.sin(((u - ub) / (1 - ub)) * Math.PI / 2);
    }
    return V(x, p.shot ? lerp(y, c.y, ease((u - 0.85) / 0.15)) : y, z);
  }
  if (p.shot) {
    const s = p.shot, w = clamp((t - p.contact) / s.dur);
    if (p.ball.boundary === 6) { const q = s.from.clone().lerp(s.to, w); q.y += 4 * 21 * w * (1 - w); return q; }
    if (p.ball.kind === 'caught') { const q = s.from.clone().lerp(V(s.to.x, 1.95, s.to.z), w); q.y += 4 * clamp(s.len / 5, 0.8, 14) * w * (1 - w); return q; }
    const q = s.from.clone().lerp(s.to, 1 - (1 - w) ** 1.7);
    q.y = 0.08 + 0.8 * Math.abs(Math.cos(w * 9)) * (1 - w) ** 3; return q;
  }
  if (!p.delivery) return null;
  const d = t - p.contact, y0 = RISE[len], start = V(p.lineX, y0, zc);
  if (p.ball.kind === 'bowled') {
    const at = V(clamp(p.lineX, -0.11, 0.11), Math.min(0.55, y0), STUMPS), w = d / 0.1;
    return w < 1 ? start.lerp(at, w) : V(at.x + Math.min(1.2, (d - 0.1) * 1.1) * 0.6, Math.max(0.05, at.y - 2.2 * (d - 0.1) ** 2), at.z + Math.min(2.2, (d - 0.1) * 2));
  }
  if (p.ball.kind === 'lbw') return start;
  if (['miss', 'leave'].includes(p.info.shot) || ['wide', 'bye', 'legbye'].includes(p.ball.extra) || p.ball.kind === 'stumped') return start.lerp(V(p.lineX * 1.2, 0.95, p.keeperZ - 0.35), clamp(d / 0.35));
  return null;
}

/* ---- Loading ---- */
const loader = new GLTFLoader(), files = {};
const load = (id) => files[id] || (files[id] = new Promise((ok, no) => loader.load(`/models/${id}.glb`, ok, undefined, no)).catch((e) => { delete files[id]; throw e; }));

function tint(tex, color) { // the kit shirt in the team's colour, with its white lettering kept
  const im = tex.image, c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, 512, 256);
  const d = g.getImageData(0, 0, 512, 256), a = d.data, lum = (r, gg, b) => 0.3 * r + 0.59 * gg + 0.11 * b;
  const base = lum(a[4 * (20 * 512 + 150)], a[4 * (20 * 512 + 150) + 1], a[4 * (20 * 512 + 150) + 2]) || 1, t = new THREE.Color(color).getStyle().match(/\d+/g).map(Number);
  for (let i = 0; i < a.length; i += 4) {
    const lo = Math.min(a[i], a[i + 1], a[i + 2]);
    if (lo > 150) continue;
    const k = clamp(lum(a[i], a[i + 1], a[i + 2]) / base, 0.5, 1.7);
    for (let j = 0; j < 3; j++) a[i + j] = Math.min(255, t[j] * k);
  }
  g.putImageData(d, 0, 0);
  const n = new THREE.CanvasTexture(c); n.colorSpace = THREE.SRGBColorSpace; n.flipY = tex.flipY; n.wrapS = tex.wrapS; n.wrapT = tex.wrapT; n.channel = tex.channel; n.repeat.copy(tex.repeat); n.offset.copy(tex.offset); n.anisotropy = 4;
  return n;
}

class Player {
  constructor(gltf) {
    this.root = new THREE.Group(); this.rig = cloneRig(gltf.scene); this.root.add(this.rig);
    this.mixer = new THREE.AnimationMixer(this.rig); this.acts = {}; this.mats = {};
    for (const a of gltf.animations) this.acts[a.name] = this.mixer.clipAction(a);
    this.rig.traverse((o) => { if (!o.isMesh) return; o.castShadow = true; o.frustumCulled = false; const m = o.material; o.material = this.mats[m.name] || (this.mats[m.name] = m.clone()); });
  }
  dress(color) {
    if (this.color === color) return; this.color = color;
    for (const [n, m] of Object.entries(this.mats)) {
      if (n.startsWith('Shirt')) { m.userData.map = m.userData.map || m.map; if (m.map !== m.userData.map) m.map.dispose(); m.map = tint(m.userData.map, color); m.needsUpdate = true; }
      if (n.startsWith('Trousers')) m.color.set(color);
      if (n.startsWith('Pad')) m.color.set(color).lerp(new THREE.Color('#fff'), 0.75);
    }
  }
  pose(name, time, loop) {
    const a = this.acts[name], d = a.getClip().duration;
    if (this.now !== a) { this.mixer.stopAllAction(); a.reset().play(); this.now = a; }
    a.time = loop ? ((time % d) + d) % d : clamp(time, 0, d - 1e-4); this.mixer.update(0);
  }
}
const bone = (rig, name) => rig.getObjectByName(name);

/* ---- The stage ---- */
export async function create(host, colorsOf) {
  const R = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); // throws where 3D is not available
  try {
    const g = Object.fromEntries(await Promise.all(MAIN.map(async (id) => [id, await load(id)])));
    return build(host, R, g, colorsOf);
  } catch (err) { R.dispose(); throw err; }
}

function build(host, R, g) {
  R.toneMapping = THREE.NeutralToneMapping; R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap; R.autoClear = false;
  const canvas = R.domElement; canvas.setAttribute('role', 'img');
  const S = new THREE.Scene(), O = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 1, 0.1, 900), ocam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  const env = new THREE.PMREMGenerator(R).fromScene(new RoomEnvironment(), 0.04).texture; S.environment = env; O.environment = env; S.environmentIntensity = 0.5; O.environmentIntensity = 0.9;
  const sun = new THREE.DirectionalLight('#fff1dc', 2.1), rim = new THREE.DirectionalLight('#8fb0ff', 0.8), key = new THREE.DirectionalLight('#fff', 1.6);
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; S.add(sun, sun.target, rim, rim.target); key.position.set(2, 4, 6); O.add(key);
  Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 13, bottom: -13, near: 1, far: 90 }); sun.shadow.camera.updateProjectionMatrix();

  const stadium = g.stadium.scene; let screen = null;
  stadium.traverse((o) => {
    if (o.name === 'Wicket_Striker') o.visible = false; // drawn by the stumps model, which can break
    if (!o.isMesh) return; o.receiveShadow = !o.material.transparent; if (o.material.map) o.material.map.anisotropy = 8; if (o.material.transparent) o.material.depthWrite = false;
    if (o.material.name === 'Screen_Display') screen = o.material;
  });
  S.add(stadium, g.sky.scene);
  const board = document.createElement('canvas'); board.width = 1024; board.height = 512;
  const boardTex = new THREE.CanvasTexture(board); boardTex.colorSpace = THREE.SRGBColorSpace; boardTex.flipY = false;
  if (screen) { if (screen.map) screen.map = boardTex; if (screen.emissiveMap) screen.emissiveMap = boardTex; screen.needsUpdate = true; }

  const striker = new Player(g.batter), partner = new Player(g.batter), bowler = new Player(g.bowler), keeper = new Player(g.keeper), umpire = new Player(g.umpire);
  const field = FIELD.map(() => new Player(g.fielder)), people = [striker, partner, bowler, keeper, umpire, ...field];
  people.forEach((x) => S.add(x.root));
  // the bat is its own bone: remember how the hands hold it, so it stays in the hands while running
  striker.pose('drive', 0); striker.root.updateMatrixWorld(true);
  const grip = bone(striker.rig, 'handR').matrixWorld.clone().invert().multiply(bone(striker.rig, 'bat').matrixWorld);
  function running(pl, phase) {
    pl.pose('run', phase, true); pl.root.updateMatrixWorld(true);
    const bat = bone(pl.rig, 'bat'), m = bat.parent.matrixWorld.clone().invert().multiply(bone(pl.rig, 'handR').matrixWorld).multiply(grip);
    m.decompose(bat.position, bat.quaternion, bat.scale);
  }
  const wicket = g.stumps.scene; S.add(wicket); wicket.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  const wmix = new THREE.AnimationMixer(wicket), wact = wmix.clipAction(g.stumps.animations[0]); wact.play();
  const ball = g.ball.scene; S.add(ball); ball.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  const glowMat = (c, o) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: o, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
  const halo = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), glowMat('#fff', 0.28)), mark = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.23, 40), glowMat('#ffd166', 0.95)); mark.rotation.x = -Math.PI / 2; S.add(halo, mark);
  const spot = new THREE.Group(); [1, 1.8, 2.6].forEach((r, i) => { const m = new THREE.Mesh(new THREE.RingGeometry(r - 0.2, r, 40), glowMat('#fff', 0.8 - 0.22 * i)); m.rotation.x = -Math.PI / 2; spot.add(m); }); S.add(spot);
  let trail = null, dtrail = null; const N = 80;
  function tube(points, radii, color) {
    const c = new THREE.CatmullRomCurve3(points); c.getPointAt = c.getPoint; c.getTangentAt = c.getTangent; const grp = new THREE.Group();
    radii.forEach((r, i) => grp.add(new THREE.Mesh(new THREE.TubeGeometry(c, N, r, 8), glowMat(i ? color : '#fff', [0.95, 0.5, 0.16][i])))); S.add(grp); return grp;
  }
  const grow = (grp, u) => { grp.visible = u > 0.01; grp.children.forEach((m) => m.geometry.setDrawRange(0, Math.floor(N * clamp(u)) * 8 * 6)); };
  const undo = (grp) => { if (!grp) return; S.remove(grp); grp.children.forEach((m) => { m.geometry.dispose(); m.material.dispose(); }); };

  // score animations are drawn over the ground
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: '#060d1c', transparent: true, opacity: 0, toneMapped: false, depthTest: false, depthWrite: false })); const dim = new THREE.Scene(); dim.add(shade);
  const extras = {};
  async function need(id) {
    if (extras[id]) return extras[id];
    const f = await load(id); f.scene.traverse((o) => { if (o.isMesh) { o.frustumCulled = false; if (o.material.transparent) o.material.depthWrite = false; } });
    const mixer = new THREE.AnimationMixer(f.scene), act = f.animations[0] ? mixer.clipAction(f.animations[0]) : null; if (act) act.play();
    f.scene.visible = false; (id === 'fireworks' ? S : O).add(f.scene);
    if (id === 'fireworks') f.scene.scale.setScalar(5);
    return (extras[id] = { scene: f.scene, at(t) { if (act) { const d = act.getClip().duration; act.time = clamp(t, 0, d - 1e-3); mixer.update(0); } } });
  }

  const tag = document.createElement('div'); tag.className = 'tag3'; tag.hidden = true; const big = document.createElement('b'), small = document.createElement('span'); tag.append(big, small);
  host.append(canvas, tag);

  let W = 0, H = 0, raf = 0, cur = null, t0 = 0, scale = Math.min(window.devicePixelRatio || 1, 2), slow = 0, lastFrame = 0, live = true;
  const size = () => { const r = host.getBoundingClientRect(); if (!r.width) return; W = r.width; H = r.height; R.setPixelRatio(scale); R.setSize(W, H, false); if (!raf) draw(cur ? cur.p.end : 0); };
  const view = (pos, at, fov) => { cam.aspect = W / H; cam.fov = cam.aspect < 1.5 ? Math.min(85, (2 * Math.atan((Math.tan((fov * RAD) / 2) * 1.5) / cam.aspect)) / RAD) : fov; cam.updateProjectionMatrix(); cam.position.copy(pos); cam.lookAt(at); };

  function paintBoard(st, inn) {
    const c = board.getContext('2d'), T = st.setup.teams[inn.batting], text = (s, x, y, px, color, w) => { let f = px; do { c.font = `700 ${f}px "Barlow Condensed","Arial Narrow",sans-serif`; f -= 4; } while (c.measureText(s).width > w && f > 20); c.fillStyle = color; c.fillText(s, x, y); };
    c.fillStyle = '#0a1230'; c.fillRect(0, 0, 1024, 512); c.fillStyle = cur.colors[0]; c.fillRect(0, 0, 1024, 150); c.textAlign = 'center'; c.textBaseline = 'middle';
    text(T.name, 512, 78, 116, '#fff', 960); text(`${inn.runs}/${inn.wickets}`, 512, 275, 220, '#fff', 900); text(`${E.oversText(inn.balls)} overs`, 512, 440, 88, '#ffd166', 900); boardTex.needsUpdate = true;
  }

  function draw(t) {
    if (!cur || !W || !live) return;
    const { p } = cur, b0 = p.ball, s = p.shot, seg = p.segs.find((x) => t < x.b) || p.segs[p.segs.length - 1], k = t - seg.a, name = seg.name;
    const seen = (n) => p.segs.find((x) => x.name === n);
    const c = CLIP[p.clip], sg = p.hand;
    // people
    const rt = t < 0.8 ? 1.2 + t : t - 0.8;
    if (t < 0.8) bowler.pose('runup', rt); else bowler.pose('release', rt); bowler.root.position.set(0, 0, 0);
    striker.root.scale.x = sg; striker.root.position.set(p.batX * ease((t - p.release) / 0.5), 0, 0); striker.root.rotation.y = 0; striker.root.visible = true;
    const ct = t - p.contact + c.t; striker.pose(p.clip, p.swing === 'leave' ? Math.min(ct, 0.35) : p.swing === 'defend' ? Math.min(ct, c.t + 0.04) : ct);
    partner.root.rotation.y = 0; partner.root.position.set(-1.7 * sg, 0, -9); running(partner, 0.1);
    keeper.root.rotation.y = Math.PI; keeper.root.position.set(p.delivery && !s && p.info.shot !== 'defend' ? p.lineX * 1.2 : 0.4 * sg, 0, p.keeperZ);
    const taken = p.delivery && !s && t > p.contact - 0.25; keeper.pose(taken ? 'Take_Ball' : 'Ready', taken ? t - p.contact + 0.35 : t, !taken);
    field.forEach((f, i) => {
      const home = V(FIELD[i][0] * sg, 0, FIELD[i][1]); f.root.position.copy(home); let to = V(0, 0, 8), clip = ['Ready', t + i * 0.2, true];
      if (i === p.chaser && t > p.contact) {
        const w = clamp((t - p.contact) / s.dur), stop = s.to.clone().setY(0).addScaledVector(s.dir, 0.35), run = home.distanceTo(stop) > 1.5;
        f.root.position.lerpVectors(home, stop, Math.min(1, w / 0.85)); if (w < 0.85 && run) { to = stop; clip = ['run', t, true]; }
        else if (b0.kind === 'caught') clip = ['Catch', t - (p.contact + s.dur) + 0.5];
      }
      f.pose(...clip); if (f.root.position.distanceTo(to) > 0.1) f.root.lookAt(to);
    });
    umpire.root.visible = name === 'signal'; umpire.root.position.set(0, 0, -13);
    wact.time = 0; const st0 = seen('stumps'); if (st0 && t > st0.a) wact.time = Math.min(2.19, 0.42 + (t - st0.a) * 0.75); else if (b0.kind === 'bowled' && t > p.contact + 0.1) wact.time = 0.42 + (t - p.contact - 0.1) * 0.5; wmix.update(0);

    // ball and its path
    const b = ['run', 'appeal'].includes(name) || t > p.title ? (s && t > p.title ? s.to : null) : ballAt(p, t), far = s && t > p.contact ? ease((t - p.contact) / 0.4) : 0;
    ball.visible = halo.visible = !!b;
    if (b) { const r = lerp(1.7, 9, far); ball.position.copy(b); ball.scale.setScalar(r); ball.rotation.set(t * 11, t * 3, 0); halo.position.copy(b); halo.scale.setScalar(0.036 * r * 1.9); }
    if (dtrail) grow(dtrail, name === 'bowl' || name === 'through' ? (t - p.release) / (p.contact - p.release) : 0);
    if (trail) grow(trail, ['run', 'stumps', 'signal', 'trophy'].includes(name) ? 0 : (t - p.contact) / s.dur);
    mark.visible = false;
    if (p.delivery && p.info.length !== 'fulltoss') { const u = (STUMPS - BOUNCE[p.info.length] - RELEASE[2]) / (c.z - RELEASE[2]); if (t > lerp(p.release, p.contact, Math.min(0.97, u)) && t < p.contact + 0.9) { mark.visible = true; mark.position.set(lerp(RELEASE[0], p.lineX, u), 0.02, STUMPS - BOUNCE[p.info.length]); } }
    const down = s ? (t - p.contact - s.dur) / 0.3 : 0; spot.visible = down > 0 && b0.boundary !== 6 && !['run', 'event', 'signal', 'trophy'].includes(name); if (spot.visible) { spot.position.set(s.to.x, 0.06, s.to.z); spot.scale.setScalar(0.3 + 0.7 * ease(down)); }

    // camera
    let near_ = 0, pos = V(-1.5 * sg, 3.3, -20.5), at = V(0, 1.05, 4), fov = lerp(30, p.delivery ? 15 : 24, ease((t - 0.7) / (p.contact - 0.7))), focus = V(0, 0, 0);
    if (s && ['shot', 'event'].includes(name)) {
      const q = ease((t - p.contact) / 0.8), d = clamp(s.len / 60, 0.35, 1), side = s.dir.x >= 0 ? 1 : -1;
      const pB = V(s.from.x - s.dir.x * 26 * d + s.dir.z * 19 * d * side, 4 + 10 * d, s.from.z - s.dir.z * 26 * d - s.dir.x * 19 * d * side), base = s.from.clone().addScaledVector(s.dir, s.len * 0.6).setY(2);
      if (b0.boundary === 6 && b) base.lerp(b, 0.5);
      pos.lerp(pB, q); at.lerp(base, q); fov = lerp(fov, 40, q);
      if (b0.kind === 'caught' || !b0.boundary) { const z = ease((t - p.contact - s.dur * 0.45) / (s.dur * 0.55)), near = s.to.clone().addScaledVector(s.dir, b0.kind ? -7 : -11).add(V(-s.dir.z * 3, 0, s.dir.x * 3)).setY(2.6); pos.lerp(near, z); at.lerp(V(s.to.x, 1.1, s.to.z), z); fov = lerp(fov, 32, z); if (z > 0.5) focus = s.to; near_ = z; }
    } else if (name === 'stumps' || (name === 'event' && st0)) { pos = V(1.9, 0.95, 14.4 - 0.12 * Math.min(k, 3)); at = V(0.1, 0.5, 10.2); fov = 22; focus = V(0, 0, 9); }
    else if (name === 'appeal' || (name === 'event' && b0.kind === 'lbw')) { bowler.pose('appeal', name === 'appeal' ? k + 0.1 : 1.8); bowler.root.position.set(0.3, 0, -6.4); pos = V(1.2, 1.5, -1.6); at = V(0.3, 1.25, -6.4); fov = 28; }
    else if (name === 'run' || (seen('run') && t > seen('run').b && name !== 'signal' && name !== 'trophy')) {
      const r = seen('run'), n = r.runs, u = clamp((t - r.a) / (r.b - r.a - 0.2)) * n, leg = Math.min(n - 1, Math.floor(u)), w = u - leg, zz = (up) => lerp(up ? 8.4 : -8.4, up ? -8.4 : 8.4, w), up0 = leg % 2 === 0;
      [[striker, up0, 1.5], [partner, !up0, -1.5]].forEach(([q, up, x]) => { q.root.scale.x = 1; q.root.position.set(x * sg, 0, zz(up)); q.root.rotation.y = up ? Math.PI : 0; running(q, u >= n ? 0.1 : t); });
      pos = V(17, 3.4, 5); at = V(0, 0.9, 0); fov = 40;
    } else if (name === 'signal') { umpire.pose(`Signal_${seg.signal}`, Math.min(1.45, k)); const q = 5.3 - 0.35 * ease(k / 1.6); pos = V(0.5, 1.45, -13 + q); at = V(0, W / H < 1.5 ? 1.0 : 1.05, -13); fov = 27; focus = V(0, 0, -13); bowler.root.visible = false; }
    bowler.root.visible = name !== 'signal' && !(name === 'run'); partner.root.visible = name !== 'signal'; striker.root.visible = !['signal', 'stumps'].includes(name) && !(name === 'event' && st0);
    if (name === 'trophy') { pos = V(0, 7, 40); at = V(0, 12, -60); fov = 45; }
    if (b && near_) { const q = lerp(9, 2.4, near_); ball.scale.setScalar(q); halo.scale.setScalar(0.036 * q * 1.9); } // life-size again in the close view
    if (trail) trail.children.forEach((m, i) => { m.material.opacity = [0.95, 0.5, 0.16][i] * (1 - near_); });
    view(pos, at, fov);
    sun.position.set(focus.x + 14, 30, focus.z + 20); sun.target.position.copy(focus); rim.position.set(focus.x - 20, 12, focus.z - 25); rim.target.position.copy(focus);

    // score animation over the top
    const over = name === 'event' ? seg.event : name === 'trophy' ? 'trophy' : null;
    for (const [id, x] of Object.entries(extras)) if (id !== 'fireworks') x.scene.visible = id === over;
    const party = extras.fireworks; if (party) { party.scene.visible = name === 'trophy' || (b0.boundary === 6 && name === 'event'); if (party.scene.visible) { const d = V(0, 0, -1).applyQuaternion(cam.quaternion).setY(0).normalize(); party.scene.position.copy(cam.position).addScaledVector(d, 75).setY(8); party.scene.rotation.y = Math.atan2(-d.x, -d.z); party.at(name === 'trophy' ? 0.6 + k * 0.8 : k * 1.2); } }
    R.clear(); R.render(S, cam);
    if (over && extras[over]) {
      const [cy, r] = over === 'trophy' ? cur.trophy : EVENTS[over]; extras[over].at(k); if (over === 'trophy') extras.trophy.scene.rotation.y = 0.5 + k * 0.8;
      ocam.aspect = W / H; const need_ = over === 'trophy' ? 1 : 1.35; ocam.fov = ocam.aspect < need_ ? (2 * Math.atan((Math.tan(15 * RAD) * need_) / ocam.aspect)) / RAD : 30; ocam.updateProjectionMatrix(); const d = (r * 0.96) / Math.sin(15 * RAD); ocam.position.set(0, cy + d * 0.08, d); ocam.lookAt(0, cy - r * 0.1, 0);
      shade.position.set(0, cy, -8); shade.material.opacity = 0.5 * ease(k / 0.25); R.render(dim, ocam); R.clearDepth(); R.render(O, ocam);
    }
    const word = name === 'trophy' ? cur.won : !p.segs.some((x) => x.name === 'event') || (name !== 'event' && t > p.title) ? cur.words : null, showTag = t >= p.title - (seen('run') && !b0.extra ? 1.0 : 0) && word;
    tag.hidden = !showTag; if (showTag) { big.textContent = word[0]; small.textContent = word[1]; tag.classList.toggle('out', !!b0.kind && name !== 'trophy'); }
  }

  function frame(now) {
    const t = (now - t0) / 1000;
    if (lastFrame && now - lastFrame > 55) slow++; lastFrame = now;
    if (slow === 14) { scale = 1; R.setPixelRatio(1); R.setSize(W, H, false); } // weaker phones: fewer pixels, then no shadows
    if (slow === 40) sun.castShadow = false;
    draw(Math.min(t, cur.p.end)); raf = t < cur.p.end ? requestAnimationFrame(frame) : 0;
  }
  const play = () => { cancelAnimationFrame(raf); lastFrame = 0; t0 = performance.now(); raf = requestAnimationFrame(frame); };
  let turn = 0;
  async function show(st, inn, b, animate) {
    const my = ++turn, text = E.describe(st, inn, b), T = st.setup.teams, colors = [E.COLORS[T[inn.batting].color], E.COLORS[T[inn.bowling].color]];
    const who = E.playerName(st, inn.batting, b.kind ? b.out : b.striker), bat = b.kind ? inn.batters.find((x) => x.id === b.out) : null;
    const p = plan(st, b); p.keeperZ = STUMPS + (['offspin', 'legspin', 'leftspin'].includes(p.info.style) || b.kind === 'stumped' ? 1.4 : 7.5);
    p.chaser = -1; if (p.shot && !b.boundary) { let best = 1e9; FIELD.forEach((f, i) => { const d = Math.hypot(f[0] * p.hand - p.shot.to.x, f[1] - p.shot.to.z); if (d < best) { best = d; p.chaser = i; } }); }
    const ids = p.segs.map((x) => (x.name === 'event' ? `event_${x.event}` : x.name === 'trophy' ? 'trophy' : null)).filter(Boolean); if (b.boundary === 6 || ids.includes('trophy')) ids.push('fireworks');
    const got = await Promise.all(ids.map((id) => need(id).then((x) => [id, x]))).catch(() => []); if (my !== turn) return;
    for (const [id, x] of got) if (id.startsWith('event_')) extras[id.slice(6)] = x;
    cancelAnimationFrame(raf); raf = 0;
    cur = { p, colors, words: [text.title, b.kind ? `${who} ${bat.runs} (${bat.balls}). ${text.result}` : `${who} ${b.batRuns} (${b.batBalls})`], won: st.result ? [st.result.winner != null ? T[st.result.winner].name.toUpperCase() : '', st.result.text] : null };
    if (extras.trophy) { const box = new THREE.Box3().setFromObject(extras.trophy.scene), h = box.max.y - box.min.y; cur.trophy = [box.min.y + h * 0.36, h * 0.92]; }
    [striker, partner].forEach((x) => x.dress(colors[0])); [bowler, keeper, ...field].forEach((x) => x.dress(colors[1]));
    undo(trail); undo(dtrail); trail = dtrail = null;
    const path = (a, z, n = 40) => Array.from({ length: n + 1 }, (_, i) => ballAt(p, Math.min(lerp(a, z, i / n), z - 1e-4))).filter(Boolean);
    if (p.shot) trail = tube(path(p.contact, p.contact + p.shot.dur), b.boundary === 6 ? [0.09, 0.2, 0.4] : [0.07, 0.17, 0.36], b.kind ? '#ff3b30' : b.boundary === 6 ? '#1c84ff' : b.boundary === 4 ? '#19d13a' : '#ffd166');
    if (p.delivery) dtrail = tube(path(p.release, p.contact), [0.012, 0.03], '#4db8ff');
    paintBoard(st, inn);
    canvas.setAttribute('aria-label', `3D replay of the last ball. ${text.who}. ${text.result}. ${text.detail}`);
    if (animate) play(); else draw(p.end);
  }
  new ResizeObserver(size).observe(host); size();
  return {
    show, canvas, kind: '3d', replay() { if (cur) play(); }, at(t) { cancelAnimationFrame(raf); raf = 0; draw(t); }, get plan() { return cur && cur.p; }, get busy() { return !!raf; },
    onLost(fn) { canvas.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); live = false; cancelAnimationFrame(raf); raf = 0; fn(); }); },
    remove() { live = false; canvas.remove(); tag.remove(); R.dispose(); },
  };
}
