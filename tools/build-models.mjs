/* Turns the original "Cricket 3D model kit" files into small ones for phones.
 *   node tools/build-models.mjs <folder with the kit's .glb files>
 * Fewer triangles, WebP pictures, compact numbers, and all clips of one player merged into one file. */
import fs from 'node:fs';
import path from 'node:path';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, resample, quantize, textureCompress } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const kit = process.argv[2], out = path.join(import.meta.dirname, '..', 'public', 'models');
if (!kit) throw new Error('Give the folder with the kit files');
fs.mkdirSync(out, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;
const read = (f) => io.read(path.join(kit, `${f}.glb`));
const roots = (d) => d.getRoot().listScenes()[0].listChildren();
const under = (n, set = new Set()) => { set.add(n.getName()); n.listChildren().forEach((c) => under(c, set)); return set; };
const drop = (n) => { n.listChildren().forEach(drop); n.dispose(); };

/** Keep only the named top-level nodes and the animation channels that move them. */
function keep(d, names) {
  for (const n of roots(d)) if (!names.includes(n.getName())) drop(n);
  for (const a of d.getRoot().listAnimations()) for (const c of a.listChannels()) if (!c.getTargetNode()) c.dispose();
}
function addClips(d, from, rename) {
  const byName = new Map(d.getRoot().listNodes().map((n) => [n.getName(), n])), buf = d.getRoot().listBuffers()[0];
  for (const a of from.getRoot().listAnimations()) {
    const name = rename[a.getName()]; if (!name) continue;
    const b = d.createAnimation(name);
    for (const c of a.listChannels()) {
      const node = byName.get(c.getTargetNode() && c.getTargetNode().getName()); if (!node) continue;
      const s = c.getSampler(), acc = (x) => d.createAccessor().setType(x.getType()).setArray(x.getArray().slice()).setBuffer(buf);
      const t = d.createAnimationSampler().setInput(acc(s.getInput())).setOutput(acc(s.getOutput())).setInterpolation(s.getInterpolation());
      b.addSampler(t).addChannel(d.createAnimationChannel().setTargetNode(node).setTargetPath(c.getTargetPath()).setSampler(t));
    }
  }
}
async function save(d, name, { ratio = 1, size = 512, error = 0.004 } = {}) {
  const steps = [dedup(), prune({ keepLeaves: true }), weld()];
  if (ratio < 1) steps.push(simplify({ simplifier: MeshoptSimplifier, ratio, error }));
  steps.push(resample(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [size, size], quality: 78 }), prune({ keepLeaves: true }), quantize({ quantizePosition: 14, quantizeWeight: 8 }));
  await d.transform(...steps);
  await io.write(path.join(out, `${name}.glb`), d);
  const tri = d.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + (p.getIndices() ? p.getIndices().getCount() / 3 : 0), 0);
  console.log(name.padEnd(12), `${Math.round(fs.statSync(path.join(out, `${name}.glb`)).size / 1024)} KB`.padStart(8), `${Math.round(tri)} triangles`);
}

{ const d = await read('shot_straight_drive'); keep(d, ['Batter']); d.getRoot().listAnimations()[0].setName('drive');
  for (const [f, clip, to] of [['shot_lofted', 'LoftedShot', 'loft'], ['shot_pull', 'PullShot', 'pull'], ['shot_cut', 'CutShot', 'cut'], ['shot_sweep', 'SweepShot', 'sweep']]) addClips(d, await read(f), { [clip]: to });
  addClips(d, await read('bowler'), { Run_Loop: 'run' });
  await save(d, 'batter', { ratio: 0.25 }); }
{ const d = await read('ball_release'); console.log('release file:', roots(d).map((n) => n.getName()).join(), d.getRoot().listAnimations().map((a) => a.getName()).join());
  keep(d, ['Bowler']); d.getRoot().listAnimations()[0].setName('release');
  addClips(d, await read('bowler_runup'), { BowlerRunUp: 'runup' }); addClips(d, await read('bowler'), { Appeal: 'appeal' });
  await save(d, 'bowler', { ratio: 0.3 }); }
{ const d = await read('fielder_red'); addClips(d, await read('bowler'), { Run_Loop: 'run' }); await save(d, 'fielder', { ratio: 0.28, size: 256, error: 0.01 }); }
{ const d = await read('wicketkeeper'); await save(d, 'keeper', { ratio: 0.22 }); }
{ const d = await read('umpire'); for (const a of d.getRoot().listAnimations()) if (/AsPictured|DeadBall/.test(a.getName())) { a.listChannels().forEach((c) => c.dispose()); a.listSamplers().forEach((s) => s.dispose()); a.dispose(); } await save(d, 'umpire', { ratio: 0.3 }); }
await save(await read('stadium'), 'stadium', { size: 2048 });
await save(await read('sky_sunset'), 'sky', { size: 1024 });
await save(await read('ball_white'), 'ball', { ratio: 0.35, size: 256 });
{ const d = await read('wicket_stumps_hit'); keep(d, ['Wicket']); await save(d, 'stumps'); }
for (const [f, ratio] of [['four', 1], ['six', 1], ['wicket', 0.6], ['no_ball', 0.5], ['wide', 0.5], ['bye', 0.3], ['leg_bye', 0.3], ['dot_ball', 0.5]]) await save(await read(`event_${f}`), `event_${f}`, { ratio, size: 256 });
await save(await read('fireworks'), 'fireworks');
await save(await read('trophy'), 'trophy', { ratio: 0.5 });
