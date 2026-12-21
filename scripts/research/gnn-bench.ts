import { readFileSync } from 'node:fs';
import { RawBot } from '../../src/bots/learned';
import { graphForward, loadGraphNet, type GraphWeights } from '../../src/bots/graph';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
import type { GameState } from '../../src/engine/types';
const net = loadGraphNet(JSON.parse(readFileSync(process.argv[2], 'utf8')) as GraphWeights);
const bots = Array.from({ length: 4 }, () => new RawBot());
let s = createGame(5, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
const states: GameState[] = [];
for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) { if (i % 5 === 0) states.push(s); s = applyAction(s, bots[actor(s)].chooseAction(s, actor(s))).state; }
for (let r = 0; r < 2; r++) {
  const t0 = performance.now();
  for (const st of states) graphForward(net, st, actor(st));
  console.log(JSON.stringify({ round: r, n: states.length, msPerEval: +((performance.now() - t0) / states.length).toFixed(2) }));
}
import { encodeRaw, forward, type RawNet } from '../../src/bots/raw';
import rawNet from '../../src/bots/weights/raw.json';
{
  const t0 = performance.now();
  for (const st of states) encodeRaw(st, actor(st), 60);
  const t1 = performance.now();
  for (const st of states) forward(rawNet as RawNet, encodeRaw(st, actor(st), 60));
  console.log(JSON.stringify({ encodeMs: +((t1 - t0) / states.length).toFixed(2), selfTaughtMs: +((performance.now() - t1) / states.length).toFixed(2) }));
}
