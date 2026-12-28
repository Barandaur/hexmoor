import { RawBot } from '../../src/bots/learned';
import { simulate } from '../../src/engine/simulate';

const n = +(process.argv[2] ?? 20);
const c: Record<string, number> = {};
for (let g = 0; g < n; g++) {
  const { record } = simulate(440_000_000 + g, [new RawBot(), new RawBot(), new RawBot(), new RawBot()]);
  for (const a of record.actions) c[a.type] = (c[a.type] ?? 0) + 1;
}
const per = (k: string) => +((c[k] ?? 0) / n).toFixed(2);
console.log(JSON.stringify({ games: n, perGame: { offerTrade: per('offerTrade'), counterTrade: per('counterTrade'), acceptCounter: per('acceptCounter'), confirmTrade: per('confirmTrade'), bankTrade: per('bankTrade'), endTurn: per('endTurn') }, types: Object.keys(c) }));
