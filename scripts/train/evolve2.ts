import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { DEFAULT_EVAL_PARAMS, evaluate } from '../../src/bots/eval';
import { FEATURE_NAMES, N_FEATURES } from '../../src/bots/features';
import { HardBot } from '../../src/bots/hard';
import { RAW_FEATURES, learnedEvaluator, mlpFromVector, mlpVectorLength } from '../../src/bots/model';
import tuned from '../../src/bots/weights/tuned-params.json';
import type { Bot } from '../../src/bots/types';
import { actor, applyAction, createGame, totalVP } from '../../src/engine/game';
import { Rng } from '../../src/engine/rng';

const NP = 4;
const MAX_ACTIONS = 4000;

type SeatKind = { cand: number } | { snap: number } | 'hard' | 'learned';
interface Game {
  seed: number;
  seats: SeatKind[];
}
interface Job {
  games: Game[];
  cands: number[][];
  snaps: number[][];
  nHidden: number;
}

function botFor(k: SeatKind, job: Job): Bot {
  if (k === 'hard') return new HardBot();
  if (k === 'learned') return new HardBot(evaluate, { ...DEFAULT_EVAL_PARAMS, ...tuned });
  const v = 'cand' in k ? job.cands[k.cand] : job.snaps[k.snap];
  return new HardBot(learnedEvaluator(mlpFromVector(v, job.nHidden)));
}

function play(g: Game, job: Job) {
  const bots = g.seats.map((k) => botFor(k, job));
  let s = createGame(g.seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
  for (let i = 0; i < MAX_ACTIONS && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    s = applyAction(s, bots[p].chooseAction(s, p)).state;
  }
  return { seats: g.seats, winner: s.winner, vp: s.players.map((p) => totalVP(s, p.id)) };
}

if (!isMainThread) {
  const job = workerData as Job;
  parentPort!.postMessage(job.games.map((g) => play(g, job)));
}

async function runGames(games: Game[], job: Omit<Job, 'games'>, threads: number) {
  const chunks: Game[][] = Array.from({ length: threads }, () => []);
  games.forEach((g, i) => chunks[i % threads].push(g));
  const parts = await Promise.all(
    chunks
      .filter((c) => c.length)
      .map(
        (c) =>
          new Promise<ReturnType<typeof play>[]>((resolve, reject) => {
            const w = new Worker(fileURLToPath(import.meta.url), { workerData: { ...job, games: c } });
            w.once('message', (m) => (w.terminate(), resolve(m)));
            w.on('error', reject);
          }),
      ),
  );
  return parts.flat();
}

const mySeat = (seats: SeatKind[]) => seats.findIndex((k) => typeof k === 'object' && 'snap' in k);

function gauss(r: Rng) {
  const u = Math.max(1e-12, r.next());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r.next());
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
  const out = args.out ?? 'evolve2-out';
  const threads = +(args.threads ?? Math.max(1, availableParallelism() - 1));
  const H = +(args.hidden ?? 8);
  const lambda = +(args.lambda ?? 16);
  const gamesPer = +(args.games ?? 192);
  const sigmaLin = +(args.sigma ?? 0.3);
  const sigmaNet = +(args.sigmaNet ?? 0.15);
  const lr = +(args.lr ?? 0.15);
  const evalEvery = +(args.evalEvery ?? 10);
  const evalGames = +(args.evalGames ?? 400);
  const deadline = args.deadline ? Date.parse(args.deadline) : Infinity;
  const L = mlpVectorLength(H);
  const F = N_FEATURES;
  mkdirSync(out, { recursive: true });
  const log = (o: object) => {
    const line = JSON.stringify({ t: new Date().toISOString(), ...o });
    console.log(line);
    appendFileSync(`${out}/log.jsonl`, line + '\n');
  };

  const rng = new Rng(+(args.seed ?? 99));
  const free = Array.from({ length: L }, (_, k) => (k < F ? RAW_FEATURES[k] : k < F + H * F ? RAW_FEATURES[(k - F) % F] : true));
  const scale = Array.from({ length: L }, (_, k) => (k < F ? sigmaLin : sigmaNet));
  let theta: number[];
  if (existsSync(`${out}/theta.json`)) theta = JSON.parse(readFileSync(`${out}/theta.json`, 'utf8'));
  else {
    const init: number[] = args.init ? JSON.parse(readFileSync(args.init, 'utf8')) : [];
    theta = new Array(L).fill(0);
    for (let i = 0; i < F; i++) theta[i] = init[i] ?? 0;
    for (let k = F; k < F + H * F; k++) theta[k] = free[k] ? gauss(rng) * 0.3 : 0;
  }
  if (args.validate) {
    const w = JSON.parse(readFileSync(args.validate, 'utf8'));
    const n = +(args.evalGames ?? 800);
    const base = +(args.seedBase ?? 100_000_000);
    const opp: SeatKind = args.vs === 'learned' ? 'learned' : 'hard';
    const evg: Game[] = Array.from({ length: n }, (_, g) => ({ seed: base + g, seats: [0, 1, 2, 3].map((s) => (s === (base + g) % NP ? { snap: 0 } : opp)) }));
    const er = await runGames(evg, { cands: [], snaps: [w.v], nHidden: w.nHidden }, threads);
    const rate = er.filter((r) => r.winner === mySeat(r.seats)).length / n;
    console.log(JSON.stringify({ validate: args.validate, vs: opp, games: n, rate, se: Math.sqrt((rate * (1 - rate)) / n) }));
    return;
  }

  const snaps: number[][] = [theta.slice()];
  const m = new Array(L).fill(0);
  let best = -1;

  for (let it = +(args.startIter ?? 0); Date.now() < deadline; it++) {
    const eps = Array.from({ length: lambda }, () => theta.map((_, k) => (free[k] ? gauss(rng) : 0)));
    const cands: number[][] = [];
    for (const e of eps) {
      cands.push(theta.map((t, k) => t + scale[k] * e[k]));
      cands.push(theta.map((t, k) => t - scale[k] * e[k]));
    }
    const games: Game[] = [];
    for (let g = 0; g < gamesPer; g++) {
      const pick = new Rng(it * 7919 + g + 1);
      const order = [...cands.keys()].sort(() => pick.next() - 0.5);
      const seats: SeatKind[] = [{ cand: order[0] }, { cand: order[1] }];
      for (let j = 0; j < 2; j++) {
        const r = pick.next();
        seats.push(r < 0.25 ? 'hard' : r < 0.5 ? 'learned' : { snap: Math.floor(pick.next() * snaps.length) });
      }
      const rot = Math.floor(pick.next() * NP);
      games.push({ seed: 40_000_000 + it * 1000 + g, seats: [...seats.slice(rot), ...seats.slice(0, rot)] });
    }
    const res = await runGames(games, { cands, snaps, nHidden: H }, threads);
    const score = new Array(cands.length).fill(0);
    const n = new Array(cands.length).fill(0);
    let winsVsPool = 0;
    let candSeats = 0;
    for (const r of res)
      r.seats.forEach((k, seat) => {
        if (typeof k !== 'object' || !('cand' in k)) return;
        n[k.cand]++;
        candSeats++;
        if (r.winner === seat) winsVsPool++;
        score[k.cand] += r.vp[seat] / 10 + (r.winner === seat ? 1 : 0);
      });
    const fit = score.map((v, i) => v / Math.max(1, n[i]));
    for (let k = 0; k < L; k++) {
      if (!free[k]) continue;
      let g = 0;
      eps.forEach((e, j) => (g += ((fit[2 * j] - fit[2 * j + 1]) * e[k]) / (2 * lambda)));
      m[k] = 0.8 * m[k] + g;
      theta[k] += lr * scale[k] * m[k];
    }
    writeFileSync(`${out}/theta.json`, JSON.stringify(theta));
    const rec: Record<string, unknown> = { it, candWinShare: +(winsVsPool / candSeats).toFixed(3), meanFit: +(fit.reduce((a, b) => a + b, 0) / fit.length).toFixed(3) };
    if ((it + 1) % evalEvery === 0) {
      const evg: Game[] = Array.from({ length: evalGames }, (_, g) => {
        const seed = 9_000_000 + g;
        return { seed, seats: [0, 1, 2, 3].map((s) => (s === seed % NP ? { snap: 0 } : 'hard')) };
      });
      const er = await runGames(evg, { cands: [], snaps: [theta], nHidden: H }, threads);
      const rate = er.filter((r) => r.winner === mySeat(r.seats)).length / er.length;
      rec.evalVsHard = rate;
      writeFileSync(`${out}/snap-it${it}.json`, JSON.stringify({ nHidden: H, v: theta }));
      if (rate > best) {
        best = rate;
        writeFileSync(`${out}/best.json`, JSON.stringify({ nHidden: H, v: theta, it, rate }));
      }
      snaps.push(theta.slice());
      if (snaps.length > 6) snaps.shift();
      rec.topLinear = FEATURE_NAMES.map((f, i) => [f, +theta[i].toFixed(2)] as const)
        .filter((_, i) => RAW_FEATURES[i])
        .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
        .slice(0, 8);
    }
    log(rec);
  }
}

if (isMainThread) main();
