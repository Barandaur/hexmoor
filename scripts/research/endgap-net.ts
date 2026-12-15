import { RawBot, makeBot } from '../../src/bots/learned';
import { rawEvaluator, type RawNet } from '../../src/bots/raw';
import { readFileSync } from 'node:fs';
const rawNet = JSON.parse(readFileSync(process.argv[2], 'utf8'));
import { observe } from '../../src/bots/view';
import { actor, applyAction, createGame, legalActions } from '../../src/engine/game';
const ev = rawEvaluator(rawNet as RawNet);
const d: number[] = [];
const only: number[] = [];
let lower = 0;
for (let seed = 366000000; seed < 366000015; seed++) {
  const me = seed % 4;
  const bots = [0, 1, 2, 3].map((i) => (i === me ? new RawBot() : makeBot('hard')));
  let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
  for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    if (p === me && s.phase === 'main') {
      const v = observe(s, p);
      const mid = ev(v, p), end = ev(applyAction(v, { type: 'endTurn', player: p }).state, p);
      d.push(end - mid);
      if (legalActions(v).length === 1) only.push(end - mid); if (end < mid) lower++;
    }
    s = applyAction(s, bots[p].chooseAction(s, p)).state;
  }
}
d.sort((a, b) => a - b);
only.sort((a, b) => a - b);
console.log({ onlyEndLegal: only.length, onlyMedian: only.length ? +only[Math.floor(only.length / 2)].toFixed(1) : null });
console.log({ n: d.length, endLowerShare: +(lower / d.length).toFixed(3), mean: +(d.reduce((a, b) => a + b, 0) / d.length).toFixed(1), p10: +d[Math.floor(d.length * 0.1)].toFixed(1), median: +d[Math.floor(d.length / 2)].toFixed(1), p90: +d[Math.floor(d.length * 0.9)].toFixed(1) });
