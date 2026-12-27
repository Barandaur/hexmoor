import { writeFileSync } from 'node:fs';
import { HardBot } from '../../src/bots/hard';
import { RawBot } from '../../src/bots/learned';
import { simulate } from '../../src/engine/simulate';

const { record, state } = simulate(+(process.argv[3] ?? 7), [new HardBot(), new RawBot(), new RawBot(), new RawBot()]);
record.players[0].isBot = false;
record.players[0].name = 'You';
writeFileSync(process.argv[2], JSON.stringify(record));
console.log(state.phase, state.winner, record.actions.length);
