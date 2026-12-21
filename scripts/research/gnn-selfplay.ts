import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { RawBot } from '../../src/bots/learned';
import { HardBot } from '../../src/bots/hard';
import { graphEvaluator, graphForward, loadGraphNet, tileFeats, type GraphWeights } from '../../src/bots/graph';
import { encodeRaw } from '../../src/bots/raw';
import { actor, applyAction, createGame, legalActions } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
import { Rng } from '../../src/engine/rng';

if (!isMainThread) {
  const { seeds, weights, out, sample, eps } = workerData as { seeds: number[]; weights: string; out: string; sample: number; eps: number };
  const net = loadGraphNet(JSON.parse(readFileSync(weights, 'utf8')) as GraphWeights);
  const fd = openSync(out, 'w');
  for (const seed of seeds) {
    const rnd = new Rng(seed ^ 0x7f4a7c15);
    const me = seed % 4;
    const bots = Array.from({ length: 4 }, (_, i) => (i === me ? new HardBot(graphEvaluator(net), undefined, true) : new RawBot()));
    let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
    const rows: Float32Array[] = [];
    for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
      const p = actor(s);
      const legal = p === me && s.phase === 'main' && rnd.next() < eps ? legalActions(s) : null;
      const a = legal ? legal[Math.floor(rnd.next() * legal.length)] : bots[p].chooseAction(s, p);
      s = applyAction(s, a).state;
      if (p === me && s.phase !== 'gameOver' && rnd.next() < sample) {
        const inp = encodeRaw(s, me, net.nf);
        const parts = [inp.v, inp.e, inp.g, tileFeats(s), Float32Array.from(graphForward(net, s, me))];
        const buf = new Float32Array(1 + parts.reduce((x, y) => x + y.length, 0) + 2);
        let o = 1;
        for (const x of parts) { buf.set(x, o); o += x.length; }
        buf[o] = seed % 1_000_000; buf[o + 1] = rows.length;
        rows.push(buf);
      }
    }
    if (s.winner !== null) for (const r of rows) { r[0] = (s.winner - me + 4) % 4; writeSync(fd, Buffer.from(r.buffer)); }
    parentPort!.postMessage({ seed, win: s.winner === me ? 1 : 0, n: s.winner !== null ? rows.length : 0 });
  }
  closeSync(fd);
  parentPort!.postMessage('done');
} else {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => x.replace(/^--/, '').split('=')));
  const N = +(a.games ?? 480), T = +(a.threads ?? 9), base = +(a.seedBase ?? 800_000_000);
  const rows: { win: number; n: number }[] = [];
  const chunks = Array.from({ length: T }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % T === t));
  const t0 = Date.now();
  await Promise.all(chunks.map((seeds, t) => new Promise<void>((r, j) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds, weights: a.weights, out: `${a.out}/part-${t}.bin`, sample: +(a.sample ?? 0.3), eps: +(a.eps ?? 0.03) } });
    wk.on('message', (m) => { if (m === 'done') { wk.terminate(); r(); } else rows.push(m); });
    wk.on('error', j);
  })));
  const w = rows.reduce((s, x) => s + x.win, 0);
  console.log(JSON.stringify({ games: rows.length, wins: w, rate: +(w / rows.length).toFixed(4), samples: rows.reduce((s, x) => s + x.n, 0), sec: Math.round((Date.now() - t0) / 1000) }));
}
