import { readFileSync } from 'node:fs';
import { RawBot, makeBot } from '../../src/bots/learned';
import { encodeRaw, forward, type RawNet } from '../../src/bots/raw';
import { observe } from '../../src/bots/view';
import { actor, applyAction, createGame, legalActions } from '../../src/engine/game';
const net = JSON.parse(readFileSync(process.argv[2], 'utf8')) as RawNet;
const DP = +process.argv[3];
const v0 = (inp: ReturnType<typeof encodeRaw>) => 1000 * forward(net, inp).probs[0];
const res: Record<string, number[]> = { raw: [], fix20: [], fix21: [], fixBoth: [], fixAllG: [] };
for (let seed = 366000000; seed < 366000015; seed++) {
  const me = seed % 4;
  const bots = [0, 1, 2, 3].map((i) => (i === me ? new RawBot() : makeBot('hard')));
  let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
  for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    if (p === me && s.phase === 'main') {
      const v = observe(s, p);
      if (legalActions(v).length === 1) {
        const mid = encodeRaw(v, p, net.nf ?? 0);
        const endS = applyAction(v, { type: 'endTurn', player: p }).state;
        const m = v0(mid);
        const mk = (cols: number[] | 'all') => {
          const e = encodeRaw(endS, p, net.nf ?? 0);
          const g = Float32Array.from(e.g);
          if (cols === 'all') g.set(mid.g); else for (let k = 0; k < 4; k++) for (const c of cols) g[k * DP + c] = mid.g[k * DP + c];
          return v0({ ...e, g });
        };
        res.raw.push(v0(encodeRaw(endS, p, net.nf ?? 0)) - m);
        res.fix20.push(mk([20]) - m);
        res.fix21.push(mk([21]) - m);
        res.fixBoth.push(mk([20, 21]) - m);
        res.fixAllG.push(mk('all') - m);
      }
    }
    s = applyAction(s, bots[p].chooseAction(s, p)).state;
  }
}
for (const [k, d] of Object.entries(res)) { d.sort((a, b) => a - b); console.log(k, d.length, 'median', d[Math.floor(d.length / 2)].toFixed(1)); }
