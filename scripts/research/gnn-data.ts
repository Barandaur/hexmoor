import { mkdirSync, openSync, writeSync, closeSync, writeFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { RawBot, makeBot } from '../../src/bots/learned';
import { encodeRaw, forward, type RawNet } from '../../src/bots/raw';
import rawNet from '../../src/bots/weights/raw.json';
import { actor, applyAction, createGame, legalActions } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
import { DT, tileFeats } from '../../src/bots/graph';
import { Rng } from '../../src/engine/rng';

const opts = () => ({ ...STANDARD_RULES, playerCount: 4 });

if (!isMainThread) {
  const { seeds, out, sample, eps, kind } = workerData as { seeds: number[]; out: string; sample: number; eps: number; kind: string };
  const net = rawNet as RawNet;
  const fd = openSync(out, 'w');
  let n = 0;
  for (const seed of seeds) {
    const rnd = new Rng(seed ^ 0x2545f491);
    const bots = Array.from({ length: 4 }, () => (kind === 'raw' ? new RawBot() : makeBot(kind)));
    let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), opts());
    const rows: { viewer: number; buf: Float32Array }[] = [];
    for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
      const p = actor(s);
      const legal = s.phase === 'main' && rnd.next() < eps ? legalActions(s) : null;
      const a = legal ? legal[Math.floor(rnd.next() * legal.length)] : bots[p].chooseAction(s, p);
      s = applyAction(s, a).state;
      // The evaluator scores the state right after the mover's action, from the mover's side, so sample exactly those.
      if (s.phase !== 'gameOver' && rnd.next() < sample) {
        const inp = encodeRaw(s, p, net.nf ?? 0);
        const base = forward(net, inp).probs;
        const t = tileFeats(s);
        const buf = new Float32Array(inp.v.length + inp.e.length + inp.g.length + t.length + 4);
        let o = 0;
        for (const x of [inp.v, inp.e, inp.g, t, Float32Array.from(base)]) { buf.set(x, o); o += x.length; }
        rows.push({ viewer: p, buf });
      }
    }
    if (s.winner !== null) {
      for (const r of rows) {
        const lab = new Float32Array(1);
        lab[0] = (s.winner - r.viewer + 4) % 4;
        writeSync(fd, Buffer.from(lab.buffer));
        writeSync(fd, Buffer.from(r.buf.buffer));
        n++;
      }
    }
    parentPort!.postMessage({ seed, n });
  }
  closeSync(fd);
  parentPort!.postMessage('done');
} else {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => x.replace(/^--/, '').split('=')));
  const N = +(a.games ?? 100), T = +(a.threads ?? 14), base = +(a.seedBase ?? 500_000_000);
  const dir = a.out!;
  mkdirSync(dir, { recursive: true });
  const s = createGame(base, Array.from({ length: 4 }, (_, i) => ({ name: `P${i}`, isBot: true })), opts());
  const inp = encodeRaw(s, 0, (rawNet as RawNet).nf ?? 0);
  writeFileSync(`${dir}/meta.json`, JSON.stringify({
    nv: inp.nv, ne: inp.ne, nt: s.board.hexes.length, dv: inp.v.length / inp.nv, de: inp.e.length / inp.ne, dg: inp.g.length, dt: DT,
    vv: s.board.vertices.map((x) => x.neighbors), vt: s.board.vertices.map((x) => x.hexes), ve: s.board.vertices.map((x) => x.edges),
    ev: s.board.edges.map((x) => [x.a, x.b]), tv: s.board.hexes.map((x) => x.vertices),
  }));
  let done = 0, pos = 0;
  const t0 = Date.now();
  const chunks = Array.from({ length: T }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % T === t));
  await Promise.all(chunks.map((seeds, t) => new Promise<void>((r, j) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds, out: `${dir}/part-${t}.bin`, sample: +(a.sample ?? 0.08), eps: +(a.eps ?? 0.03), kind: a.kind ?? 'raw' } });
    let last = 0;
    wk.on('message', (m) => {
      if (m === 'done') { wk.terminate(); r(); return; }
      done++; pos += m.n - last; last = m.n;
      if (done % 50 === 0) console.log(JSON.stringify({ done, pos, sec: Math.round((Date.now() - t0) / 1000) }));
    });
    wk.on('error', j);
  })));
  console.log(JSON.stringify({ done, pos, sec: Math.round((Date.now() - t0) / 1000) }));
}
