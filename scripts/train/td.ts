import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { DEFAULT_EVAL_PARAMS, evaluate } from '../../src/bots/eval';
import { DEFAULT_MARGINS, HardBot } from '../../src/bots/hard';
import tuned from '../../src/bots/weights/tuned-params.json';
import { DE, DV, EE, EV, backward, encodeRaw, forward, globalDim, initRawNet, rawEvaluator, type RawInput, type RawNet } from '../../src/bots/raw';
import type { PlanOptions } from '../../src/bots/plan';
import { pruneActions } from '../../src/bots/prune';
import type { Bot } from '../../src/bots/types';
import { actor, applyAction, createGame, legalActions, totalVP } from '../../src/engine/game';
import { Rng } from '../../src/engine/rng';

const NP = 4;

const gLen = (net: RawNet) => globalDim(net) - EV - EE;

interface Job {
  kind: 'selfplay' | 'eval';
  seeds: number[];
  net: RawNet;
  opp?: RawNet | null;
  epsilon: number;
  sampleProb: number;
  maxActions: number;
  mix?: number;
  pool?: RawNet[];
  prune?: boolean;
  endSample?: number;
  plan?: PlanOptions;
  netOffer?: number;
  offerEager?: number;
  heur?: number;
}

interface GameOut {
  seed: number;
  winner: number | null;
  vp: number[];
  netSeat: number;
  nv: number;
  ne: number;
  viewers: Int8Array;
  probs: Float32Array;
  v: Float32Array;
  e: Float32Array;
  g: Float32Array;
}

function play(job: Job, seed: number): GameOut {
  const rand = new Rng(seed ^ 0x5bd1e995);
  const m = { ...DEFAULT_MARGINS, netOffer: job.netOffer, offerEager: job.offerEager };
  const me = new HardBot(rawEvaluator(job.net), undefined, job.prune, job.plan, m);
  const G_LEN = gLen(job.net);
  const netSeat = seed % NP;
  const other: Bot = job.opp ? new HardBot(rawEvaluator(job.opp)) : new HardBot();
  const learned = new HardBot(evaluate, { ...DEFAULT_EVAL_PARAMS, ...tuned });
  const mix = job.mix ?? 1;
  const bots: Bot[] = Array.from({ length: NP }, (_, i) => {
    if (job.kind === 'eval') return i === netSeat ? me : other;
    if (i === netSeat || rand.next() < mix) return me;
    if (job.heur && rand.next() < job.heur) return rand.next() < 0.5 ? other : learned;
    if (job.pool?.length) return new HardBot(rawEvaluator(job.pool[Math.floor(rand.next() * job.pool.length)]), undefined, job.prune, undefined, m);
    return rand.next() < 0.5 ? other : learned;
  });
  let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
  const inputs: RawInput[] = [];
  const viewers: number[] = [];
  const probs: number[] = [];
  for (let i = 0; i < job.maxActions && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    if (job.kind === 'selfplay' && bots[p] === me && rand.next() < job.sampleProb) {
      const inp = encodeRaw(s, p, job.net.nf ?? 0);
      const pr = forward(job.net, inp).probs;
      inputs.push(inp);
      viewers.push(p);
      for (let a = 0; a < NP; a++) probs.push(pr[(a - p + NP) % NP]);
    }
    let a;
    if (job.kind === 'selfplay' && s.phase !== 'tradeResponse' && rand.next() < job.epsilon) {
      const legal = job.prune ? pruneActions(s, p, legalActions(s)) : legalActions(s);
      a = legal[Math.floor(rand.next() * legal.length)];
    } else a = bots[p].chooseAction(s, p);
    s = applyAction(s, a).state;
    if (job.endSample && job.kind === 'selfplay' && a.type === 'endTurn' && bots[p] === me && s.phase !== 'gameOver' && rand.next() < job.endSample) {
      const inp = encodeRaw(s, p, job.net.nf ?? 0);
      const pr = forward(job.net, inp).probs;
      inputs.push(inp);
      viewers.push(p);
      for (let q = 0; q < NP; q++) probs.push(pr[(q - p + NP) % NP]);
    }
  }
  const nv = inputs[0]?.nv ?? 0;
  const ne = inputs[0]?.ne ?? 0;
  const v = new Float32Array(inputs.length * nv * DV);
  const e = new Float32Array(inputs.length * ne * DE);
  const g = new Float32Array(inputs.length * G_LEN);
  inputs.forEach((inp, k) => {
    v.set(inp.v, k * nv * DV);
    e.set(inp.e, k * ne * DE);
    g.set(inp.g, k * G_LEN);
  });
  return {
    seed,
    winner: s.winner,
    vp: s.players.map((pl) => totalVP(s, pl.id)),
    netSeat,
    nv,
    ne,
    viewers: Int8Array.from(viewers),
    probs: Float32Array.from(probs),
    v,
    e,
    g,
  };
}

if (!isMainThread) {
  const job = workerData as Job;
  for (const seed of job.seeds) {
    const r = play(job, seed);
    parentPort!.postMessage(r, [r.v.buffer as ArrayBuffer, r.e.buffer as ArrayBuffer, r.g.buffer as ArrayBuffer]);
  }
  parentPort!.postMessage('done');
}

async function runPool(job: Omit<Job, 'seeds'>, seeds: number[], threads: number): Promise<GameOut[]> {
  const chunks: number[][] = Array.from({ length: threads }, () => []);
  seeds.forEach((sd, i) => chunks[i % threads].push(sd));
  const out: GameOut[] = [];
  await Promise.all(
    chunks
      .filter((c) => c.length)
      .map(
        (c) =>
          new Promise<void>((resolve, reject) => {
            const w = new Worker(fileURLToPath(import.meta.url), { workerData: { ...job, seeds: c } });
            w.on('message', (m) => (m === 'done' ? (w.terminate(), resolve()) : out.push(m as GameOut)));
            w.on('error', reject);
          }),
      ),
  );
  return out;
}

interface Sample {
  inp: RawInput;
  target: number[];
}

function tdSamples(g: GameOut, lambda: number, nbr: number[][], G_LEN: number): Sample[] {
  const T = g.viewers.length;
  if (!T) return [];
  let terminal: number[];
  if (g.winner !== null) terminal = [0, 1, 2, 3].map((a) => (a === g.winner ? 1 : 0));
  else {
    const w = g.vp.map((x) => Math.exp(x - Math.max(...g.vp)));
    const sum = w.reduce((a, b) => a + b, 0);
    terminal = w.map((x) => x / sum);
  }
  const out: Sample[] = new Array(T);
  let ret = terminal;
  for (let t = T - 1; t >= 0; t--) {
    const next = t === T - 1 ? terminal : Array.from(g.probs.subarray((t + 1) * NP, (t + 2) * NP));
    ret = ret.map((x, a) => (1 - lambda) * next[a] + lambda * x);
    const viewer = g.viewers[t];
    const rel = [0, 1, 2, 3].map((r) => ret[(viewer + r) % NP]);
    out[t] = {
      inp: {
        nv: g.nv,
        ne: g.ne,
        v: g.v.subarray(t * g.nv * DV, (t + 1) * g.nv * DV),
        e: g.e.subarray(t * g.ne * DE, (t + 1) * g.ne * DE),
        g: g.g.subarray(t * G_LEN, (t + 1) * G_LEN),
        nbr,
      },
      target: rel,
    };
  }
  return out;
}

const ALL_KEYS = ['wv', 'bv', 'we', 'be', 'w1', 'b1', 'w2', 'b2', 'wm', 'bm'] as const;
const keysOf = (net: RawNet) => ALL_KEYS.filter((k) => net[k] !== undefined);
const zeros = (net: RawNet): RawNet => ({ ...net, ...Object.fromEntries(keysOf(net).map((k) => [k, new Array(net[k]!.length).fill(0)])) });

function fit(net: RawNet, samples: Sample[], opt: { lr: number; epochs: number; batch: number; adam: { m: RawNet; v: RawNet; t: number } }, rand: Rng) {
  let total = 0;
  let count = 0;
  for (let ep = 0; ep < opt.epochs; ep++) {
    for (let i = samples.length - 1; i > 0; i--) {
      const j = Math.floor(rand.next() * (i + 1));
      [samples[i], samples[j]] = [samples[j], samples[i]];
    }
    for (let b0 = 0; b0 < samples.length; b0 += opt.batch) {
      const grad = zeros(net);
      const end = Math.min(samples.length, b0 + opt.batch);
      for (let i = b0; i < end; i++) {
        total += backward(net, samples[i].inp, forward(net, samples[i].inp), samples[i].target, grad);
        count++;
      }
      const bs = end - b0;
      const a = opt.adam;
      a.t++;
      const c1 = 1 - 0.9 ** a.t;
      const c2 = 1 - 0.999 ** a.t;
      for (const k of keysOf(net)) {
        const p = net[k]!;
        const g = grad[k]!;
        const m = a.m[k]!;
        const v = a.v[k]!;
        for (let q = 0; q < p.length; q++) {
          const gq = g[q] / bs;
          m[q] = 0.9 * m[q] + 0.1 * gq;
          v[q] = 0.999 * v[q] + 0.001 * gq * gq;
          p[q] -= (opt.lr * (m[q] / c1)) / (Math.sqrt(v[q] / c2) + 1e-8);
        }
      }
    }
  }
  return total / Math.max(1, count);
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
  const out = args.out ?? 'td-out';
  const threads = +(args.threads ?? Math.max(1, availableParallelism() - 1));
  const games = +(args.games ?? 480);
  const hidden = +(args.hidden ?? 64);
  const lambda = +(args.lambda ?? 0.8);
  const evalEvery = +(args.evalEvery ?? 5);
  const evalGames = +(args.evalGames ?? 240);
  const deadline = args.deadline ? Date.parse(args.deadline) : Infinity;
  mkdirSync(out, { recursive: true });
  const log = (o: object) => {
    const line = JSON.stringify({ t: new Date().toISOString(), ...o });
    console.log(line);
    appendFileSync(`${out}/log.jsonl`, line + '\n');
  };
  const rand = new Rng(+(args.seed ?? 31337));
  const net: RawNet = existsSync(`${out}/net.json`) ? JSON.parse(readFileSync(`${out}/net.json`, 'utf8')) : initRawNet(hidden, () => rand.next(), args.mp === '1', args.facts === '1');
  const prune = args.prune === '1';
  const G_LEN = gLen(net);
  const NBR = createGame(1, [0, 1, 2, 3].map((i) => ({ name: `P${i}`, isBot: true }))).board.vertices.map((x) => x.neighbors);
  const adam = { m: zeros(net), v: zeros(net), t: 0 };
  let replay: Sample[] = [];
  const anchors: RawNet[] = args.anchors ? args.anchors.split(',').map((f: string) => JSON.parse(readFileSync(f, 'utf8'))) : [];
  const snaps: RawNet[] = args.league === '1' ? [...(args.pool ? args.pool.split(',').map((f: string) => JSON.parse(readFileSync(f, 'utf8'))) : []), structuredClone(net)] : [];

  if (args.validate) {
    const w = JSON.parse(readFileSync(args.validate, 'utf8'));
    const seeds = Array.from({ length: +(args.evalGames ?? 800) }, (_, i) => +(args.seedBase ?? 200_000_000) + i);
    const res = await runPool({ kind: 'eval', net: w, prune, epsilon: 0, sampleProb: 0, maxActions: 4000 }, seeds, threads);
    const rate = res.filter((r) => r.winner === r.netSeat).length / res.length;
    console.log(JSON.stringify({ validate: args.validate, games: res.length, rate, se: Math.sqrt((rate * (1 - rate)) / res.length) }));
    return;
  }

  for (let r = +(args.startRound ?? 0); Date.now() < deadline; r++) {
    const t0 = Date.now();
    const epsilon = Math.max(+(args.minEps ?? 0.03), +(args.eps0 ?? 0.15) * 0.97 ** r);
    const seeds = Array.from({ length: games }, (_, i) => 50_000_000 + r * 10_000 + i);
    const res = await runPool({ kind: 'selfplay', net, epsilon, sampleProb: +(args.sampleProb ?? 0.05), maxActions: +(args.maxActions ?? 1500), mix: +(args.mix ?? 1), endSample: +(args.endSample ?? 0), plan: args.plan ? (JSON.parse(args.plan) as PlanOptions) : undefined, netOffer: args.netOffer === undefined ? undefined : +args.netOffer, offerEager: args.offerEager === undefined ? undefined : +args.offerEager, pool: args.league === '1' ? [...anchors, ...snaps.slice(-6)] : undefined, heur: +(args.heur ?? 0), prune }, seeds, threads);
    const fresh = res.flatMap((g) => tdSamples(g, lambda, NBR, G_LEN));
    replay = [...replay.slice(-fresh.length), ...fresh];
    const t1 = Date.now();
    const loss = fit(net, replay.slice(), { lr: +(args.lr ?? 1e-3), epochs: 1, batch: 64, adam }, rand);
    writeFileSync(`${out}/net.json`, JSON.stringify(net));
    const rec: Record<string, unknown> = {
      round: r,
      epsilon: +epsilon.toFixed(3),
      games: res.length,
      unfinished: res.filter((g) => g.winner === null).length,
      avgVp: +(res.reduce((a, g) => a + g.vp.reduce((x, y) => x + y, 0), 0) / (res.length * NP)).toFixed(2),
      samples: fresh.length,
      loss: +loss.toFixed(4),
      secs: { play: (t1 - t0) / 1000, fit: (Date.now() - t1) / 1000 },
    };
    if ((r + 1) % evalEvery === 0) {
      const evalSeeds = Array.from({ length: evalGames }, (_, i) => 9_000_000 + i);
      const ev = await runPool({ kind: 'eval', net, prune, opp: null, epsilon: 0, sampleProb: 0, maxActions: 4000 }, evalSeeds, threads);
      rec.evalVsHard = ev.filter((g) => g.winner === g.netSeat).length / ev.length;
      rec.evalVp = +(ev.reduce((a, g) => a + g.vp[g.netSeat], 0) / ev.length).toFixed(2);
      if (snaps.length) {
        const old = snaps[Math.max(0, snaps.length - 4)];
        const h2h = await runPool({ kind: 'eval', net, prune, opp: old, epsilon: 0, sampleProb: 0, maxActions: 4000 }, evalSeeds.slice(0, 160), threads);
        rec.vsOlderSnapshot = h2h.filter((g) => g.winner === g.netSeat).length / h2h.length;
      }
      snaps.push(structuredClone(net));
      writeFileSync(`${out}/snap-r${r}.json`, JSON.stringify(net));
    }
    log(rec);
  }
}

if (isMainThread) main();
