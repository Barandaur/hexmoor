import { readFileSync } from 'node:fs';
import { encodeRaw, forward, type RawNet } from '../../src/bots/raw';
import rawNet from '../../src/bots/weights/raw.json';
import { simulate } from '../../src/engine/simulate';
import { HardBot } from '../../src/bots/hard';

const a = rawNet as RawNet;
const b = JSON.parse(readFileSync(process.argv[2], 'utf8')) as RawNet;
let d = 0;
for (const seed of [1, 2, 3]) {
  const { state } = simulate(seed, [0, 1, 2, 3].map(() => new HardBot()), undefined, 200);
  for (const p of [0, 1, 2, 3]) {
    const x = encodeRaw(state, p, 60);
    const pa = forward(a, x).probs;
    const pb = forward(b, x).probs;
    d = Math.max(d, ...pa.map((v, i) => Math.abs(v - pb[i])));
  }
}
console.log(JSON.stringify({ maxDiff: d }));
