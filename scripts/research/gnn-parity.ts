import { readFileSync, writeFileSync } from 'node:fs';
import { RawBot } from '../../src/bots/learned';
import { encodeRaw } from '../../src/bots/raw';
import { graphForward, loadGraphNet, tileFeats, type GraphWeights } from '../../src/bots/graph';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
const [wpath, out] = process.argv.slice(2);
const net = loadGraphNet(JSON.parse(readFileSync(wpath, 'utf8')) as GraphWeights);
const bots = Array.from({ length: 4 }, () => new RawBot());
let s = createGame(77, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
const recs: Float32Array[] = [];
let ms = 0, evals = 0;
for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
  const p = actor(s);
  if (s.phase === 'main' && i % 7 === 0) {
    const inp = encodeRaw(s, p, net.nf);
    const t0 = performance.now();
    const probs = graphForward(net, s, p);
    ms += performance.now() - t0; evals++;
    const parts = [new Float32Array([0]), inp.v, inp.e, inp.g, tileFeats(s), Float32Array.from(probs)];
    const buf = new Float32Array(parts.reduce((a, x) => a + x.length, 0));
    let o = 0;
    for (const x of parts) { buf.set(x, o); o += x.length; }
    recs.push(buf);
  }
  s = applyAction(s, bots[p].chooseAction(s, p)).state;
}
const all = new Float32Array(recs.reduce((a, x) => a + x.length, 0));
let o = 0;
for (const r of recs) { all.set(r, o); o += r.length; }
writeFileSync(out, Buffer.from(all.buffer));
console.log(JSON.stringify({ n: recs.length, msPerEval: +(ms / evals).toFixed(2) }));
