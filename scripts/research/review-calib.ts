import { writeFileSync } from 'node:fs';
import { HardBot } from '../../src/bots/hard';
import { LearnedBot, RawBot } from '../../src/bots/learned';
import { legalActions } from '../../src/engine/game';
import { replay } from '../../src/engine/record';
import { Rng } from '../../src/engine/rng';
import { simulate } from '../../src/engine/simulate';
import { HARD_GRADER, SELF_TAUGHT_GRADER, reviewStep } from '../../src/analysis/review';
import type { GameState } from '../../src/engine/types';

const a = Object.fromEntries(process.argv.slice(2).map((x) => { const i = x.indexOf('='); return [x.slice(2, i), x.slice(i + 1)]; }));
const games = +(a.games ?? 12), base = +(a.seedBase ?? 410_000_000);
const rng = new Rng(7);
const noisy = (p: number) => {
  const h = new RawBot();
  return { id: 'noisy', label: 'Noisy', chooseAction: (s: GameState, q: number) => (rng.next() < p ? legalActions(s)[rng.int(legalActions(s).length)] : h.chooseAction(s, q)) };
};
const rows: { kind: string; seed: number; old: number; best: number; chosen: number }[] = [];
for (let g = 0; g < games; g++) {
  const rand = { id: 'random', label: 'Random', chooseAction: (s: GameState) => legalActions(s)[rng.int(legalActions(s).length)] };
  const lineup = g % 2 ? [new HardBot(), new LearnedBot(), new RawBot(), noisy(0.15)] : [rand, new HardBot(), new RawBot(), noisy(0.15)];
  const kinds = g % 2 ? ['hard', 'learned', 'raw', 'noisy'] : ['random', 'hard', 'raw', 'noisy'];
  const { record } = simulate(base + g, lineup);
  for (const st of replay(record)) {
    if (!st.action) continue;
    const o = reviewStep(st, HARD_GRADER), n = reviewStep(st, SELF_TAUGHT_GRADER);
    if (!o || !n || o.grade === 'forced' || o.grade === 'ungraded') continue;
    rows.push({ kind: kinds[st.action.player], seed: base + g, old: o.loss, best: n.alternatives[0]?.value ?? n.chosenValue, chosen: n.chosenValue });
  }
}
writeFileSync(a.out ?? 'review-calib.json', JSON.stringify(rows));
console.log(rows.length);
