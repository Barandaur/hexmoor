import { appendFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { RawBot, makeBot } from '../../src/bots/learned';
import type { PlanOptions } from '../../src/bots/plan';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
const VARIANTS: Record<string, PlanOptions | undefined> = {
  base: undefined,
  plan: { depth: 3, beam: 3, dice: true, leaf: 'end' },
  nodice: { depth: 3, beam: 3, dice: false, leaf: 'end' },
  d1dice: { depth: 1, beam: 3, dice: true, leaf: 'end' },
  mid: { depth: 3, beam: 3, dice: false, leaf: 'mid' },
  middice: { depth: 3, beam: 3, dice: true, leaf: 'mid' },
  mid1dice: { depth: 1, beam: 3, dice: true, leaf: 'mid' },
  mixed1: { depth: 1, beam: 3, dice: false, leaf: 'mixed' },
  mixed2: { depth: 2, beam: 3, dice: false, leaf: 'mixed' },
  mixed3: { depth: 3, beam: 3, dice: false, leaf: 'mixed' },
  mixed3b5: { depth: 3, beam: 5, dice: false, leaf: 'mixed' },
};
if (!isMainThread) {
  const { seeds, variants, opp, np } = workerData as { seeds: number[]; variants: string[]; opp: string; np: number };
  for (const seed of seeds) {
    const me = seed % np;
    for (const v of variants) {
      const bots = Array.from({ length: np }, (_, i) => (i === me ? new RawBot(undefined, VARIANTS[v]) : makeBot(opp)));
      let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: np });
      let ms = 0, dec = 0, maxMs = 0;
      for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
        const p = actor(s);
        const t0 = performance.now();
        const a = bots[p].chooseAction(s, p);
        if (p === me) { const d = performance.now() - t0; ms += d; dec++; maxMs = Math.max(maxMs, d); }
        s = applyAction(s, a).state;
      }
      parentPort!.postMessage({ seed, v, opp, np, win: s.winner === me ? 1 : 0, vp: s.players[me].vp ?? null, turns: s.turn, msPerDecision: ms / dec, maxMs });
    }
  }
  parentPort!.postMessage('done');
} else {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => x.replace(/^--/, '').split('=')));
  const N = +(a.n ?? 100), T = +(a.threads ?? 14), base = +(a.seedBase ?? 360_000_000), np = +(a.np ?? 4);
  const variants = (a.variants ?? 'base,plan').split(','), opp = a.opp ?? 'hard', out = a.out;
  const chunks = Array.from({ length: T }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % T === t));
  const rows: any[] = [];
  await Promise.all(chunks.map((seeds) => new Promise<void>((r, j) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds, variants, opp, np } });
    wk.on('message', (m) => { if (m === 'done') { wk.terminate(); r(); } else { rows.push(m); if (out) appendFileSync(out, JSON.stringify(m) + '\n'); } });
    wk.on('error', j);
  })));
  for (const v of variants) {
    const g = rows.filter((x) => x.v === v), w = g.reduce((s, x) => s + x.win, 0), n = g.length, r = w / n;
    const ms = g.reduce((s, x) => s + x.msPerDecision, 0) / n, mx = Math.max(...g.map((x) => x.maxMs));
    console.log(JSON.stringify({ v, opp, np, wins: w, n, rate: +r.toFixed(4), ci95: +(1.96 * Math.sqrt((r * (1 - r)) / n)).toFixed(4), msPerDecision: +ms.toFixed(2), maxMs: +mx.toFixed(0) }));
  }
  const by = new Map<number, Record<string, number>>();
  for (const x of rows) { const m = by.get(x.seed) ?? {}; m[x.v] = x.win; by.set(x.seed, m); }
  for (const v of variants.slice(1)) {
    let plus = 0, minus = 0;
    for (const m of by.values()) { if (m[v] > m.base) plus++; else if (m[v] < m.base) minus++; }
    const z = (plus - minus) / Math.sqrt(plus + minus || 1);
    console.log(JSON.stringify({ paired: `${v} vs base`, gamesWonOnlyBy: { [v]: plus, base: minus }, z: +z.toFixed(2) }));
  }
}
