import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { DEFAULT_EVAL_PARAMS, evaluate, type EvalParams } from '../../src/bots/eval';
import { HardBot } from '../../src/bots/hard';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { Rng } from '../../src/engine/rng';

const NP = 4;
const KEYS = Object.keys(DEFAULT_EVAL_PARAMS) as (keyof EvalParams)[];

interface Game {
  seed: number;
  cand: number;
  opp?: number[];
}
interface Job {
  games: Game[];
  cands: EvalParams[];
  pool: EvalParams[];
}

function playOne(seed: number, params: EvalParams, opp: EvalParams[] | null): boolean {
  const seat = seed % NP;
  const tuned = new HardBot(evaluate, params);
  const hard = new HardBot();
  let k = 0;
  const bots = Array.from({ length: NP }, (_, i) => (i === seat ? tuned : opp ? new HardBot(evaluate, opp[k++]) : hard));
  let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
  for (let i = 0; i < 6000 && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    s = applyAction(s, bots[p].chooseAction(s, p)).state;
  }
  return s.winner === seat;
}

if (!isMainThread) {
  const job = workerData as Job;
  const res = job.games.map((g) => ({ ...g, win: playOne(g.seed, job.cands[g.cand], g.opp ? g.opp.map((i) => job.pool[i]) : null) }));
  parentPort!.postMessage(res);
}

async function pool(games: Game[], cands: EvalParams[], threads: number, opponents: EvalParams[] = []) {
  const chunks: Game[][] = Array.from({ length: threads }, () => []);
  games.forEach((g, i) => chunks[i % threads].push(g));
  const parts = await Promise.all(
    chunks
      .filter((c) => c.length)
      .map(
        (c) =>
          new Promise<{ seed: number; cand: number; win: boolean }[]>((resolve, reject) => {
            const w = new Worker(fileURLToPath(import.meta.url), { workerData: { games: c, cands, pool: opponents } });
            w.once('message', (m) => (w.terminate(), resolve(m)));
            w.on('error', reject);
          }),
      ),
  );
  const wins = new Array(cands.length).fill(0);
  const n = new Array(cands.length).fill(0);
  for (const r of parts.flat()) {
    n[r.cand]++;
    if (r.win) wins[r.cand]++;
  }
  return wins.map((w, i) => w / Math.max(1, n[i]));
}

const toParams = (theta: number[]): EvalParams =>
  Object.fromEntries(KEYS.map((k, i) => [k, DEFAULT_EVAL_PARAMS[k] * Math.exp(theta[i])])) as EvalParams;

function gauss(r: Rng) {
  const u = Math.max(1e-12, r.next());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r.next());
}

async function main() {
  const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, '').split('=')));
  const out = args.out ?? 'tune-out';
  const threads = +(args.threads ?? Math.max(1, availableParallelism() - 1));
  const lambda = +(args.lambda ?? 8);
  const gamesPer = +(args.games ?? 120);
  const sigma = +(args.sigma ?? 0.15);
  const lr = +(args.lr ?? 0.05);
  const evalGames = +(args.evalGames ?? 800);
  const evalEvery = +(args.evalEvery ?? 10);
  const deadline = args.deadline ? Date.parse(args.deadline) : Infinity;
  mkdirSync(out, { recursive: true });
  const log = (o: object) => {
    const line = JSON.stringify({ t: new Date().toISOString(), ...o });
    console.log(line);
    appendFileSync(`${out}/log.jsonl`, line + '\n');
  };
  let theta: number[] = existsSync(`${out}/theta.json`) ? JSON.parse(readFileSync(`${out}/theta.json`, 'utf8')) : new Array(KEYS.length).fill(0);
  let best = existsSync(`${out}/best.json`) ? JSON.parse(readFileSync(`${out}/best.json`, 'utf8')) : { rate: 0.25, params: DEFAULT_EVAL_PARAMS };
  const rng = new Rng(+(args.seed ?? 12345));
  const evalSeeds = Array.from({ length: evalGames }, (_, i) => 9_000_000 + i);
  const m = new Array(KEYS.length).fill(0);
  if (args.validate) {
    const params = { ...DEFAULT_EVAL_PARAMS, ...JSON.parse(readFileSync(args.validate, 'utf8')) };
    const seeds = Array.from({ length: evalGames }, (_, i) => +(args.seedBase ?? 8_000_000) + i);
    const opp = args.oppParams ? [{ ...DEFAULT_EVAL_PARAMS, ...JSON.parse(readFileSync(args.oppParams, 'utf8')) }] : [];
    const [rate] = await pool(seeds.map((seed) => ({ seed, cand: 0, opp: opp.length ? [0, 0, 0] : undefined })), [params], threads, opp);
    console.log(JSON.stringify({ validate: args.validate, opp: args.oppParams ?? 'hard', games: evalGames, rate, se: Math.sqrt((rate * (1 - rate)) / evalGames) }));
    return;
  }

  const league = args.league === '1';
  const leaguePool: EvalParams[] = [DEFAULT_EVAL_PARAMS, toParams(theta)];
  const leagueSize = +(args.leagueSize ?? 7);
  const pickOpp = (r: Rng) => [0, 1, 2].map(() => (r.next() < 0.3 ? 0 : 1 + Math.floor(r.next() * (leaguePool.length - 1))));

  for (let it = +(args.startIter ?? 0); Date.now() < deadline; it++) {
    const eps = Array.from({ length: lambda }, () => KEYS.map(() => gauss(rng)));
    const cands: EvalParams[] = [];
    for (const e of eps) {
      cands.push(toParams(theta.map((t, i) => t + sigma * e[i])));
      cands.push(toParams(theta.map((t, i) => t - sigma * e[i])));
    }
    const base = 20_000_000 + it * 10_000;
    const games: Game[] = [];
    const opps = Array.from({ length: gamesPer }, () => pickOpp(rng));
    for (let c = 0; c < cands.length; c++)
      for (let g = 0; g < gamesPer; g++) games.push({ seed: base + g, cand: c, opp: league ? opps[g] : undefined });
    const rates = await pool(games, cands, threads, leaguePool);
    const grad = new Array(KEYS.length).fill(0);
    eps.forEach((e, j) => {
      const d = rates[2 * j] - rates[2 * j + 1];
      for (let i = 0; i < KEYS.length; i++) grad[i] += (d * e[i]) / (2 * sigma * lambda);
    });
    for (let i = 0; i < KEYS.length; i++) {
      m[i] = 0.8 * m[i] + grad[i];
      theta[i] = Math.max(-1.5, Math.min(1.5, theta[i] + lr * m[i]));
    }
    writeFileSync(`${out}/theta.json`, JSON.stringify(theta));
    const rec: Record<string, unknown> = { it, meanCandRate: rates.reduce((a, b) => a + b, 0) / rates.length, maxCandRate: Math.max(...rates) };
    if ((it + 1) % evalEvery === 0) {
      const params = toParams(theta);
      const [rate] = await pool(evalSeeds.map((seed) => ({ seed, cand: 0 })), [params], threads);
      rec.evalRate = rate;
      rec.evalSe = Math.sqrt((rate * (1 - rate)) / evalGames);
      if (league) {
        const lr2 = new Rng(4242);
        const snapOnly = () => [0, 1, 2].map(() => 1 + Math.floor(lr2.next() * (leaguePool.length - 1)));
        const [vsLeague] = await pool(
          evalSeeds.slice(0, 400).map((seed) => ({ seed, cand: 0, opp: snapOnly() })),
          [params],
          threads,
          leaguePool,
        );
        rec.vsLeagueSnapshots = vsLeague;
        rec.leagueSize = leaguePool.length - 1;
        leaguePool.push(params);
        if (leaguePool.length > leagueSize + 1) leaguePool.splice(1, 1);
        writeFileSync(`${out}/snap-it${it}.json`, JSON.stringify(params));
      }
      if (rate > best.rate) {
        best = { rate, it, params };
        writeFileSync(`${out}/best.json`, JSON.stringify(best, null, 1));
      }
      rec.bestRate = best.rate;
      rec.biggestMoves = KEYS.map((k, i) => [k, +Math.exp(theta[i]).toFixed(2)] as const)
        .sort((a, b) => Math.abs(Math.log(b[1])) - Math.abs(Math.log(a[1])))
        .slice(0, 6);
    }
    log(rec);
  }
}

if (isMainThread) main();
