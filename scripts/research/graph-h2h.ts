import { readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { makeBot } from '../../src/bots/learned';
import { HardBot } from '../../src/bots/hard';
import { graphEvaluator, loadGraphNet, type GraphWeights } from '../../src/bots/graph';
import type { PlanOptions } from '../../src/bots/plan';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
if (!isMainThread) {
  const { seeds, weights, opp, plan } = workerData as { seeds: number[]; weights: string; opp: string; plan?: PlanOptions };
  const net = loadGraphNet(JSON.parse(readFileSync(weights, 'utf8')) as GraphWeights);
  for (const seed of seeds) {
    const me = seed % 4;
    const bots = Array.from({ length: 4 }, (_, i) => (i === me ? new HardBot(graphEvaluator(net), undefined, true, plan) : makeBot(opp)));
    let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
    let ms = 0, n = 0;
    for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
      const p = actor(s);
      const t0 = performance.now();
      const a = bots[p].chooseAction(s, p);
      if (p === me) { ms = Math.max(ms, performance.now() - t0); n++; }
      s = applyAction(s, a).state;
    }
    parentPort!.postMessage({ seed, win: s.winner === me ? 1 : 0, maxMs: ms });
  }
  parentPort!.postMessage('done');
} else {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => x.replace(/^--/, '').split('=')));
  const N = +(a.n ?? 400), T = +(a.threads ?? 14), base = +(a.seedBase ?? 380_000_000);
  const plan = a.plan ? (JSON.parse(a.plan) as PlanOptions) : undefined;
  const rows: { win: number; maxMs: number }[] = [];
  const chunks = Array.from({ length: T }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % T === t));
  await Promise.all(chunks.map((seeds) => new Promise<void>((r, j) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds, weights: a.weights, opp: a.opp ?? 'raw', plan } });
    wk.on('message', (m) => { if (m === 'done') { wk.terminate(); r(); } else rows.push(m); });
    wk.on('error', j);
  })));
  const w = rows.reduce((s, x) => s + x.win, 0);
  const ms = rows.map((x) => x.maxMs).sort((x, y) => x - y);
  console.log(JSON.stringify({ weights: a.weights, opp: a.opp ?? 'raw', wins: w, n: rows.length, rate: +(w / rows.length).toFixed(4), maxMsP50: Math.round(ms[ms.length >> 1]), maxMsMax: Math.round(ms[ms.length - 1]) }));
}
