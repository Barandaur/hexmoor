// Bot tuning benchmark: BENCH=1 npx vitest run tests/bench.test.ts --silent=false
import { it } from 'vitest';
import { HardBot } from '../src/bots/hard';
import { simulate } from '../src/engine/simulate';
import { publicVP } from '../src/engine/game';
it.skipIf(!process.env.BENCH)('bench: 20 hard-bot games', () => {
  const bots = [0, 1, 2, 3].map(() => new HardBot());
  const wins = [0, 0, 0, 0];
  let turns = 0;
  const t0 = Date.now();
  for (let seed = 100; seed < 120; seed++) {
    const { state, record } = simulate(seed, bots);
    wins[state.winner ?? 0]++;
    turns += state.turn;
    if (state.phase !== 'gameOver') console.log('unfinished', seed, state.players.map((p) => publicVP(state, p.id)));
    void record;
  }
  console.log('wins', wins, 'avg turns', turns / 20, 'ms/game', (Date.now() - t0) / 20);
}, 600000);
