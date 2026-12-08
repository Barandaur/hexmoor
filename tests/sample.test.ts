// Writes a finished sample game when OUT is set: OUT=/path/sample.json npx vitest run tests/sample.test.ts
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { HardBot } from '../src/bots/hard';
import { simulate } from '../src/engine/simulate';
it.skipIf(!process.env.OUT)('sample game for screenshots', () => {
  const { record } = simulate(7, [new HardBot(), new HardBot(), new HardBot(), new HardBot()]);
  record.players[0] = { name: 'You', isBot: false };
  writeFileSync(process.env.OUT!, JSON.stringify(record));
});
