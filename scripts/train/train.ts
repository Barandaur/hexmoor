import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { HardBot } from '../../src/bots/hard';
import { N_FEATURES, stateFeatures } from '../../src/bots/features';
import { observe } from '../../src/bots/view';
import { H_FEATURE, H_SCALE, initWeights, learnedEvaluator, strength, type ValueModelWeights } from '../../src/bots/model';
import type { Bot } from '../../src/bots/types';
import { actor, applyAction, createGame, legalActions } from '../../src/engine/game';
import { Rng } from '../../src/engine/rng';

const mulberry32 = (seed: number) => {
  const r = new Rng(seed >>> 0);
  return () => r.next();
};
import type { GameState } from '../../src/engine/types';

const NP = 4;
const ROW = NP * N_FEATURES;

interface Job {
  kind: 'selfplay' | 'eval';
  seeds: number[];
  model: ValueModelWeights | null;
  hardShare: number;
  epsilon: number;
  sampleProb: number;
}

interface GameResult {
  seed: number;
  winner: number | null;
  learnedSeat: number;
  samples: Float32Array;
  labels: Int8Array;
  turns: number;
}

function makeBot(model: ValueModelWeights | null): Bot {
  if (!model) return new HardBot();
  const b = new HardBot(learnedEvaluator(model));
  b.id = 'learned';
  b.label = 'Learned';
  return b;
}

function play(job: Job, seed: number): GameResult {
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const learned = makeBot(job.model);
  const hard = new HardBot();
  const learnedSeat = seed % NP;
  const bots: Bot[] = [];
  for (let i = 0; i < NP; i++) {
    if (job.kind === 'eval') bots.push(i === learnedSeat ? learned : hard);
    else bots.push(rand() < job.hardShare ? hard : learned);
  }
  const specs = bots.map((b, i) => ({ name: `${b.label} ${i + 1}`, isBot: true }));
  let s: GameState = createGame(seed, specs);
  const feats: Float32Array[] = [];
  for (let i = 0; i < 6000 && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    if (job.kind === 'selfplay' && rand() < job.sampleProb) feats.push(Float32Array.from(stateFeatures(observe(s, p), p)));
    let a;
    if (job.kind === 'selfplay' && s.phase === 'main' && rand() < job.epsilon) {
      const legal = legalActions(s);
      a = legal[Math.floor(rand() * legal.length)];
    } else a = bots[p].chooseAction(s, p);
    s = applyAction(s, a).state;
  }
  const samples = new Float32Array(feats.length * ROW);
  feats.forEach((f, k) => samples.set(f, k * ROW));
  const labels = new Int8Array(feats.length).fill(s.winner ?? -1);
  return { seed, winner: s.winner, learnedSeat, samples, labels, turns: s.turn };
}

if (!isMainThread) {
  const job = workerData as Job;
  for (const seed of job.seeds) {
    const r = play(job, seed);
    parentPort!.postMessage(r, [r.samples.buffer as ArrayBuffer, r.labels.buffer as ArrayBuffer]);
  }
  parentPort!.postMessage('done');
}

async function runPool(job: Omit<Job, 'seeds'>, seeds: number[], threads: number): Promise<GameResult[]> {
  const chunks: number[][] = Array.from({ length: threads }, () => []);
  seeds.forEach((sd, i) => chunks[i % threads].push(sd));
  const out: GameResult[] = [];
  await Promise.all(
    chunks
      .filter((c) => c.length)
      .map(
        (c) =>
          new Promise<void>((resolve, reject) => {
            const w = new Worker(fileURLToPath(import.meta.url), { workerData: { ...job, seeds: c } });
            w.on('message', (m) => (m === 'done' ? (w.terminate(), resolve()) : out.push(m as GameResult)));
            w.on('error', reject);
          }),
      ),
  );
  return out.sort((a, b) => a.seed - b.seed);
}

interface Dataset {
  x: Float32Array;
  y: Int8Array;
  game: Int32Array;
}

function toDataset(games: GameResult[]): Dataset {
  const kept = games.filter((g) => g.winner !== null);
  const n = kept.reduce((a, g) => a + g.labels.length, 0);
  const x = new Float32Array(n * ROW);
  const y = new Int8Array(n);
  const game = new Int32Array(n);
  let k = 0;
  for (const g of kept) {
    x.set(g.samples, k * ROW);
    y.set(g.labels, k);
    game.fill(g.seed, k, k + g.labels.length);
    k += g.labels.length;
  }
  return { x, y, game };
}

function saveDataset(path: string, d: Dataset) {
  const head = new Int32Array([d.y.length]);
  writeFileSync(path, Buffer.concat([Buffer.from(head.buffer), Buffer.from(d.x.buffer), Buffer.from(d.y.buffer), Buffer.from(d.game.buffer)]));
}

function loadDataset(path: string): Dataset {
  const b = readFileSync(path);
  const n = b.readInt32LE(0);
  const ab = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  let o = 4;
  const x = new Float32Array(ab.slice(o, (o += n * ROW * 4)));
  const y = new Int8Array(ab.slice(o, (o += n)));
  const game = new Int32Array(ab.slice(o, o + n * 4));
  return { x, y, game };
}

function concat(ds: Dataset[]): Dataset {
  const n = ds.reduce((a, d) => a + d.y.length, 0);
  const out: Dataset = { x: new Float32Array(n * ROW), y: new Int8Array(n), game: new Int32Array(n) };
  let k = 0;
  for (const d of ds) {
    out.x.set(d.x, k * ROW);
    out.y.set(d.y, k);
    out.game.set(d.game, k);
    k += d.y.length;
  }
  return out;
}

function fit(d: Dataset, prev: ValueModelWeights | null, opts: { hidden: number; epochs: number; lr: number; l2: number; seed: number; alphaOnly?: boolean }) {
  const rand = mulberry32(opts.seed);
  const n = d.y.length;
  const isVal = (i: number) => d.game[i] % 10 === 0;
  const trainIdx: number[] = [];
  const valIdx: number[] = [];
  for (let i = 0; i < n; i++) (isVal(i) ? valIdx : trainIdx).push(i);

  const mean = new Array(N_FEATURES).fill(0);
  const sq = new Array(N_FEATURES).fill(0);
  for (const i of trainIdx)
    for (let p = 0; p < NP; p++)
      for (let j = 0; j < N_FEATURES; j++) {
        const v = d.x[i * ROW + p * N_FEATURES + j];
        mean[j] += v;
        sq[j] += v * v;
      }
  const cnt = trainIdx.length * NP;
  const std = mean.map((m, j) => {
    const mu = m / cnt;
    return Math.sqrt(Math.max(0, sq[j] / cnt - mu * mu)) || 1;
  });
  for (let j = 0; j < N_FEATURES; j++) mean[j] /= cnt;

  const m: ValueModelWeights =
    prev && prev.nHidden === opts.hidden ? { ...structuredClone(prev), mean, std } : initWeights(opts.hidden, mean, std, rand);
  const H = m.nHidden;
  const params = [m.w1, m.b1, m.w2, m.lin];
  const grads = params.map((p) => new Float64Array(p.length));
  const m1 = params.map((p) => new Float64Array(p.length));
  const m2 = params.map((p) => new Float64Array(p.length));
  let gb2 = 0;
  let mb2 = 0;
  let vb2 = 0;
  let ga = 0;
  let ma = 0;
  let va = 0;
  if (m.alpha === undefined) m.alpha = 1;
  let step = 0;
  const xrow = new Float64Array(ROW);
  const hid = Array.from({ length: NP }, () => new Float64Array(H));
  const xn = new Float64Array(N_FEATURES);

  const loss = (idx: number[]) => {
    let L = 0;
    for (const i of idx) {
      for (let k = 0; k < ROW; k++) xrow[k] = d.x[i * ROW + k];
      const z = [0, 1, 2, 3].map((p) => strength(m, xrow, p * N_FEATURES));
      const mx = Math.max(...z);
      const lse = mx + Math.log(z.reduce((a, v) => a + Math.exp(v - mx), 0));
      L += lse - z[d.y[i]];
    }
    return L / Math.max(1, idx.length);
  };

  const batch = 256;
  for (let ep = 0; ep < opts.epochs; ep++) {
    for (let i = trainIdx.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [trainIdx[i], trainIdx[j]] = [trainIdx[j], trainIdx[i]];
    }
    for (let b0 = 0; b0 < trainIdx.length; b0 += batch) {
      for (const g of grads) g.fill(0);
      gb2 = 0;
      ga = 0;
      const bEnd = Math.min(trainIdx.length, b0 + batch);
      for (let bi = b0; bi < bEnd; bi++) {
        const i = trainIdx[bi];
        for (let k = 0; k < ROW; k++) xrow[k] = d.x[i * ROW + k];
        const z = [0, 1, 2, 3].map((p) => strength(m, xrow, p * N_FEATURES, hid[p]));
        const mx = Math.max(...z);
        const e = z.map((v) => Math.exp(v - mx));
        const se = e.reduce((a, v) => a + v, 0);
        for (let p = 0; p < NP; p++) {
          const dz = e[p] / se - (d.y[i] === p ? 1 : 0);
          gb2 += dz;
          ga += dz * H_SCALE * xrow[p * N_FEATURES + H_FEATURE];
          if (opts.alphaOnly) continue;
          for (let j = 0; j < N_FEATURES; j++) xn[j] = (xrow[p * N_FEATURES + j] - m.mean[j]) / m.std[j];
          for (let j = 0; j < N_FEATURES; j++) grads[3][j] += dz * xn[j];
          for (let h = 0; h < H; h++) {
            const a = hid[p][h];
            grads[2][h] += dz * a;
            const dpre = dz * m.w2[h] * (1 - a * a);
            grads[1][h] += dpre;
            const row = h * N_FEATURES;
            for (let j = 0; j < N_FEATURES; j++) grads[0][row + j] += dpre * xn[j];
          }
        }
      }
      const bs = bEnd - b0;
      step++;
      const b1c = 1 - 0.9 ** step;
      const b2c = 1 - 0.999 ** step;
      if (!opts.alphaOnly) params.forEach((p, pi) => {
        const g = grads[pi];
        for (let k = 0; k < p.length; k++) {
          const gk = g[k] / bs + opts.l2 * p[k];
          m1[pi][k] = 0.9 * m1[pi][k] + 0.1 * gk;
          m2[pi][k] = 0.999 * m2[pi][k] + 0.001 * gk * gk;
          p[k] -= (opts.lr * (m1[pi][k] / b1c)) / (Math.sqrt(m2[pi][k] / b2c) + 1e-8);
        }
      });
      const gk = gb2 / bs;
      mb2 = 0.9 * mb2 + 0.1 * gk;
      vb2 = 0.999 * vb2 + 0.001 * gk * gk;
      m.b2 -= (opts.lr * (mb2 / b1c)) / (Math.sqrt(vb2 / b2c) + 1e-8);
      const gak = ga / bs;
      ma = 0.9 * ma + 0.1 * gak;
      va = 0.999 * va + 0.001 * gak * gak;
      m.alpha! -= (opts.lr * (ma / b1c)) / (Math.sqrt(va / b2c) + 1e-8);
    }
  }
  return { model: m, trainLoss: loss(trainIdx.slice(0, 20000)), valLoss: loss(valIdx), nTrain: trainIdx.length, nVal: valIdx.length };
}

function evalStats(games: GameResult[]) {
  const n = games.length;
  const wins = games.filter((g) => g.winner === g.learnedSeat).length;
  const rate = wins / n;
  return { n, wins, rate, se: Math.sqrt((rate * (1 - rate)) / n), unfinished: games.filter((g) => g.winner === null).length };
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
  const out = args.out ?? 'train-out';
  const rounds = +(args.rounds ?? 20);
  const games = +(args.games ?? 3000);
  const evalGames = +(args.evalGames ?? 800);
  const hidden = +(args.hidden ?? 32);
  const threads = +(args.threads ?? Math.max(1, availableParallelism() - 1));
  const deadline = args.deadline ? Date.parse(args.deadline) : Infinity;
  mkdirSync(out, { recursive: true });
  const log = (o: object) => {
    const line = JSON.stringify({ t: new Date().toISOString(), ...o });
    console.log(line);
    appendFileSync(`${out}/log.jsonl`, line + '\n');
  };
  const evalSeeds = Array.from({ length: evalGames }, (_, i) => 9_000_000 + i);
  if (args.evalModel) {
    const model = JSON.parse(readFileSync(args.evalModel, 'utf8'));
    const ev = evalStats(await runPool({ kind: 'eval', model, hardShare: 0, epsilon: 0, sampleProb: 0 }, evalSeeds, threads));
    log({ evalModel: args.evalModel, evalVsHard: ev });
    return;
  }

  let best: ValueModelWeights | null = existsSync(`${out}/best.json`) ? JSON.parse(readFileSync(`${out}/best.json`, 'utf8')) : null;
  let bestRate = best ? +(args.bestRate ?? 0) : 0.25;
  let current = best;
  const history: Dataset[] = [];
  const startRound = +(args.startRound ?? 0);

  for (let r = startRound; r < startRound + rounds && Date.now() < deadline; r++) {
    const t0 = Date.now();
    const seeds = Array.from({ length: games }, (_, i) => (r + 1) * 1_000_000 + i);
    const cache = args.dataDir && !current ? `${args.dataDir}/hard-${r}-${games}.bin` : null;
    let sp: GameResult[] = [];
    if (cache && existsSync(cache)) history.push(loadDataset(cache));
    else {
      sp = await runPool({ kind: 'selfplay', model: current, hardShare: current ? 0.25 : 1, epsilon: 0.02, sampleProb: 0.06 }, seeds, threads);
      const ds = toDataset(sp);
      if (cache) saveDataset(cache, ds);
      history.push(ds);
    }
    if (history.length > 4) history.shift();
    const t1 = Date.now();
    const f = fit(concat(history), current, { hidden, epochs: +(args.epochs ?? 4), lr: +(args.lr ?? 2e-3), l2: +(args.l2 ?? 1e-3), seed: r, alphaOnly: args.alphaOnly === '1' });
    log({ round: r, alpha: f.model.alpha, trainLoss: f.trainLoss, valLoss: f.valLoss });
    const t2 = Date.now();
    writeFileSync(`${out}/round-${r}.json`, JSON.stringify(f.model));
    const ev = evalStats(await runPool({ kind: 'eval', model: f.model, hardShare: 0, epsilon: 0, sampleProb: 0 }, evalSeeds, threads));
    const t3 = Date.now();
    const improved = ev.rate > bestRate;
    if (improved) {
      best = f.model;
      bestRate = ev.rate;
      writeFileSync(`${out}/best.json`, JSON.stringify(best));
    }
    current = f.model;
    log({
      round: r,
      selfplayGames: sp.length, cached: sp.length === 0,
      selfplayUnfinished: sp.filter((g) => g.winner === null).length,
      avgTurns: sp.length ? sp.reduce((a, g) => a + g.turns, 0) / sp.length : null,
      samples: f.nTrain + f.nVal,
      trainLoss: +f.trainLoss.toFixed(4),
      valLoss: +f.valLoss.toFixed(4),
      uniformLoss: +Math.log(NP).toFixed(4),
      evalVsHard: ev,
      improved,
      bestRate,
      secs: { selfplay: (t1 - t0) / 1000, fit: (t2 - t1) / 1000, eval: (t3 - t2) / 1000 },
    });
  }
}

if (isMainThread) main();
