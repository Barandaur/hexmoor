import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { FEATURE_NAMES, N_FEATURES } from '../../src/bots/features';
import { HardBot } from '../../src/bots/hard';
import { RAW_FEATURES, learnedEvaluator, linearModel } from '../../src/bots/model';
import type { Bot } from '../../src/bots/types';
import { actor, applyAction, createGame, totalVP } from '../../src/engine/game';
import { Rng } from '../../src/engine/rng';

const NP = 4;
const RAW = RAW_FEATURES;
const MAX_ACTIONS = 4000;

interface Game {
  seed: number;
  seats: (number | 'hard')[];
}
interface Job {
  games: Game[];
  cands: number[][];
}

function play(g: Game, cands: number[][]) {
  const bots: Bot[] = g.seats.map((c) => (c === 'hard' ? new HardBot() : new HardBot(learnedEvaluator(linearModel(cands[c])))));
  let s = createGame(g.seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
  for (let i = 0; i < MAX_ACTIONS && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    s = applyAction(s, bots[p].chooseAction(s, p)).state;
  }
  return { seats: g.seats, winner: s.winner, vp: s.players.map((p) => totalVP(s, p.id)) };
}

if (!isMainThread) {
  const job = workerData as Job;
  parentPort!.postMessage(job.games.map((g) => play(g, job.cands)));
}

async function runGames(games: Game[], cands: number[][], threads: number) {
  const chunks: Game[][] = Array.from({ length: threads }, () => []);
  games.forEach((g, i) => chunks[i % threads].push(g));
  const parts = await Promise.all(
    chunks
      .filter((c) => c.length)
      .map(
        (c) =>
          new Promise<ReturnType<typeof play>[]>((resolve, reject) => {
            const w = new Worker(fileURLToPath(import.meta.url), { workerData: { games: c, cands } });
            w.once('message', (m) => (w.terminate(), resolve(m)));
            w.on('error', reject);
          }),
      ),
  );
  return parts.flat();
}

function gauss(r: Rng) {
  const u = Math.max(1e-12, r.next());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r.next());
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
  const out = args.out ?? 'evolve-out';
  const threads = +(args.threads ?? Math.max(1, availableParallelism() - 1));
  const lambda = +(args.lambda ?? 8);
  const gamesPer = +(args.games ?? 96);
  const sigma = +(args.sigma ?? 0.5);
  const lr = +(args.lr ?? 0.3);
  const evalEvery = +(args.evalEvery ?? 10);
  const evalGames = +(args.evalGames ?? 400);
  const deadline = args.deadline ? Date.parse(args.deadline) : Infinity;
  mkdirSync(out, { recursive: true });
  const log = (o: object) => {
    const line = JSON.stringify({ t: new Date().toISOString(), ...o });
    console.log(line);
    appendFileSync(`${out}/log.jsonl`, line + '\n');
  };
  if (args.validate) {
    const w = JSON.parse(readFileSync(args.validate, 'utf8'));
    const n = +(args.evalGames ?? 800);
    const base = +(args.seedBase ?? 1_000_000);
    const evg: Game[] = Array.from({ length: n }, (_, g) => ({ seed: base + g, seats: [0, 1, 2, 3].map((s) => (s === (base + g) % NP ? 0 : 'hard')) }));
    const er = await runGames(evg, [w], threads);
    const rate = er.filter((r) => r.winner === r.seats.indexOf(0)).length / n;
    console.log(JSON.stringify({ validate: args.validate, games: n, rate, se: Math.sqrt((rate * (1 - rate)) / n) }));
    return;
  }
  const theta: number[] = existsSync(`${out}/theta.json`) ? JSON.parse(readFileSync(`${out}/theta.json`, 'utf8')) : new Array(N_FEATURES).fill(0);
  const rng = new Rng(+(args.seed ?? 2024));
  const m = new Array(N_FEATURES).fill(0);
  let best = { rate: -1, it: -1 };

  for (let it = +(args.startIter ?? 0); Date.now() < deadline; it++) {
    const eps = Array.from({ length: lambda }, () => theta.map((_, i) => (RAW[i] ? gauss(rng) : 0)));
    const cands: number[][] = [];
    for (const e of eps) {
      cands.push(theta.map((t, i) => t + sigma * e[i]));
      cands.push(theta.map((t, i) => t - sigma * e[i]));
    }
    const games: Game[] = [];
    for (let g = 0; g < gamesPer; g++) {
      const pick = new Rng(it * 7919 + g);
      const order = [...cands.keys()].sort(() => pick.next() - 0.5).slice(0, NP);
      games.push({ seed: 30_000_000 + it * 1000 + g, seats: order });
    }
    const res = await runGames(games, cands, threads);
    const score = new Array(cands.length).fill(0);
    const n = new Array(cands.length).fill(0);
    let unfinished = 0;
    let avgVp = 0;
    for (const r of res) {
      if (r.winner === null) unfinished++;
      r.seats.forEach((c, seat) => {
        if (c === 'hard') return;
        n[c]++;
        score[c] += r.vp[seat] / 10 + (r.winner === seat ? 1 : 0);
        avgVp += r.vp[seat] / (res.length * NP);
      });
    }
    const fit = score.map((v, i) => v / Math.max(1, n[i]));
    const grad = new Array(N_FEATURES).fill(0);
    eps.forEach((e, j) => {
      const d = fit[2 * j] - fit[2 * j + 1];
      for (let i = 0; i < N_FEATURES; i++) grad[i] += (d * e[i]) / (2 * sigma * lambda);
    });
    for (let i = 0; i < N_FEATURES; i++) {
      m[i] = 0.8 * m[i] + grad[i];
      theta[i] += lr * m[i];
    }
    writeFileSync(`${out}/theta.json`, JSON.stringify(theta));
    const rec: Record<string, unknown> = { it, unfinished, avgVp: +avgVp.toFixed(2), meanFit: +(fit.reduce((a, b) => a + b, 0) / fit.length).toFixed(3) };
    if ((it + 1) % evalEvery === 0) {
      const evg: Game[] = Array.from({ length: evalGames }, (_, g) => {
        const seed = 9_000_000 + g;
        return { seed, seats: [0, 1, 2, 3].map((s) => (s === seed % NP ? 0 : 'hard')) };
      });
      const er = await runGames(evg, [theta], threads);
      const wins = er.filter((r) => r.winner === r.seats.indexOf(0)).length;
      const rate = wins / er.length;
      rec.evalVsHard = rate;
      rec.evalVp = +(er.reduce((a, r) => a + r.vp[r.seats.indexOf(0)], 0) / er.length).toFixed(2);
      rec.evalUnfinished = er.filter((r) => r.winner === null).length;
      writeFileSync(`${out}/snap-it${it}.json`, JSON.stringify(theta));
      if (rate > best.rate) {
        best = { rate, it };
        writeFileSync(`${out}/best.json`, JSON.stringify({ ...best, theta }));
      }
      rec.topWeights = FEATURE_NAMES.map((f, i) => [f, +theta[i].toFixed(2)] as const)
        .filter((_, i) => RAW[i])
        .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
        .slice(0, 8);
    }
    log(rec);
  }
}

if (isMainThread) main();
