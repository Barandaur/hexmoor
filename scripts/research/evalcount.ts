import { HardBot } from '../../src/bots/hard';
import { rawEvaluator, type RawNet } from '../../src/bots/raw';
import rawNet from '../../src/bots/weights/raw.json';
import { actor, applyAction, createGame } from '../../src/engine/game';
import { STANDARD_RULES } from '../../src/engine/config';
const net = rawNet as RawNet;
const ev = rawEvaluator(net);
let calls = 0;
const counted = (s: any, p: any) => (calls++, ev(s, p));
const bots = Array.from({ length: 4 }, () => new HardBot(counted, undefined, true));
let s = createGame(42, bots.map((_, i) => ({ name: `P${i}`, isBot: true })), { ...STANDARD_RULES, playerCount: 4 });
const per: number[] = [];
const t0 = Date.now();
for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) { const before = calls; s = applyAction(s, bots[actor(s)].chooseAction(s, actor(s))).state; per.push(calls - before); }
per.sort((a, b) => a - b);
console.log(JSON.stringify({ decisions: per.length, totalEvals: calls, mean: +(calls / per.length).toFixed(1), p50: per[per.length >> 1], p95: per[Math.floor(per.length * 0.95)], max: per[per.length - 1], ms: Date.now() - t0 }));
