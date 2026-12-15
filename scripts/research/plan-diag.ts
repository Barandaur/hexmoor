import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { RawBot, makeBot } from '../../src/bots/learned';
import type { PlanOptions } from '../../src/bots/plan';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { bagTotal } from '../../src/engine/types';
const V: Record<string, PlanOptions | undefined> = { base: undefined, mid: { depth: 3, beam: 3, dice: false, leaf: 'mid' }, mid1dice: { depth: 1, beam: 3, dice: true, leaf: 'mid' } };
if (!isMainThread) {
  const { seeds } = workerData as { seeds: number[] };
  const out: Record<string, Record<string, number>> = {};
  for (const v of Object.keys(V)) {
    const c: Record<string, number> = (out[v] = { games: 0 });
    for (const seed of seeds) {
      const me = seed % 4;
      const bots = [0, 1, 2, 3].map((i) => (i === me ? new RawBot(undefined, V[v]) : makeBot('hard')));
      let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
      c.games++;
      for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
        const p = actor(s);
        const a = bots[p].chooseAction(s, p);
        if (p === me) {
          c[a.type] = (c[a.type] ?? 0) + 1;
          if (a.type === 'endTurn') c.endHand = (c.endHand ?? 0) + bagTotal(s.players[me].hand);
          if (a.type === 'discard') c.discarded = (c.discarded ?? 0) + bagTotal(a.cards);
        }
        s = applyAction(s, a).state;
      }
      if (s.winner === me) c.wins = (c.wins ?? 0) + 1;
    }
  }
  parentPort!.postMessage(out);
} else {
  const T = 14, N = 140, base = 365000000;
  const chunks = Array.from({ length: T }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % T === t));
  const res = await Promise.all(chunks.map((seeds) => new Promise<any>((r, j) => { const w = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds } }); w.on('message', r); w.on('error', j); })));
  const tot: Record<string, Record<string, number>> = {};
  for (const o of res) for (const [v, c] of Object.entries(o as Record<string, Record<string, number>>)) for (const [k, x] of Object.entries(c)) ((tot[v] ??= {})[k] = (tot[v][k] ?? 0) + x);
  for (const [v, c] of Object.entries(tot)) {
    const g = c.games;
    const per = Object.fromEntries(Object.entries(c).filter(([k]) => k !== 'games').map(([k, x]) => [k, +(x / g).toFixed(2)]));
    per.handAtEndTurn = +(c.endHand / c.endTurn).toFixed(2);
    console.log(v, JSON.stringify(per));
  }
}
