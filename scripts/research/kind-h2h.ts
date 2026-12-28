import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { EasyBot, makeBot } from '../../src/bots/learned';
const bot = (k: string) => (k.startsWith('easy:') ? new EasyBot(+k.slice(5)) : makeBot(k));
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
if (!isMainThread) {
  const { seeds, kinds, opp } = workerData as { seeds: number[]; kinds: string[]; opp: string };
  for (const seed of seeds) {
    const me = seed % 4;
    for (const k of kinds) {
      const bots = Array.from({ length: 4 }, (_, i) => bot(i === me ? k : opp));
      let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
      for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) s = applyAction(s, bots[actor(s)].chooseAction(s, actor(s))).state;
      parentPort!.postMessage({ seed, k, win: s.winner === me ? 1 : 0 });
    }
  }
  parentPort!.postMessage('done');
} else {
  const a = Object.fromEntries(process.argv.slice(2).map((x) => x.replace(/^--/, '').split('=')));
  const N = +(a.n ?? 400), T = +(a.threads ?? 14), base = +(a.seedBase ?? 380_000_000);
  const kinds = (a.kinds ?? 'evolved,raw').split(','), opp = a.opp ?? 'hard';
  const rows: { k: string; win: number }[] = [];
  const chunks = Array.from({ length: T }, (_, t) => Array.from({ length: N }, (_, i) => base + i).filter((_, i) => i % T === t));
  await Promise.all(chunks.map((seeds) => new Promise<void>((r, j) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { seeds, kinds, opp } });
    wk.on('message', (m) => { if (m === 'done') { wk.terminate(); r(); } else rows.push(m); });
    wk.on('error', j);
  })));
  for (const k of kinds) { const g = rows.filter((x) => x.k === k), w = g.reduce((s, x) => s + x.win, 0); console.log(JSON.stringify({ k, opp, wins: w, n: g.length, rate: +(w / g.length).toFixed(4) })); }
}
