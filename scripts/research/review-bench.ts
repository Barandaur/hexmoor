import { HardBot } from '../../src/bots/hard';
import { RawBot } from '../../src/bots/learned';
import { replay } from '../../src/engine/record';
import { simulate } from '../../src/engine/simulate';
import { HARD_GRADER, SELF_TAUGHT_GRADER, reviewGame } from '../../src/analysis/review';

const { record } = simulate(5, [new RawBot(), new HardBot(), new RawBot(), new HardBot()]);
const steps = replay(record);
for (const [n, g] of [['hard', HARD_GRADER], ['self-taught', SELF_TAUGHT_GRADER]] as const) {
  const t = performance.now();
  const r = reviewGame(steps, 0, g);
  console.log(n, r.length, 'moves', ((performance.now() - t) / 1000).toFixed(2), 's');
}
