import { readFileSync } from 'node:fs';
import { RawBot } from '../../src/bots/learned';
import { HardBot } from '../../src/bots/hard';
import { graphEvaluator, loadGraphNet, type GraphWeights } from '../../src/bots/graph';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
const net = loadGraphNet(JSON.parse(readFileSync(process.argv[2], 'utf8')) as GraphWeights);
const g = new HardBot(graphEvaluator(net), undefined, true);
const r = new RawBot();
const pairs: Record<string, number> = {};
let n = 0, same = 0;
for (const seed of [11, 12, 13]) {
  const bots = Array.from({ length: 4 }, () => new RawBot());
  let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
  for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    const a = r.chooseAction(s, p);
    if (s.phase === 'main') {
      const b = g.chooseAction(s, p);
      n++;
      if (JSON.stringify(a) === JSON.stringify(b)) same++;
      else { const k = `${a.type}->${b.type}`; pairs[k] = (pairs[k] ?? 0) + 1; }
    }
    s = applyAction(s, a).state;
  }
}
console.log(JSON.stringify({ n, agree: +(same / n).toFixed(3), disagreements: Object.entries(pairs).sort((x, y) => y[1] - x[1]).slice(0, 12) }));
