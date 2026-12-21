import { expect, it } from 'vitest';
import { HardBot } from '../src/bots/hard';
import { backward, encodeRaw, forward, initRawNet, type RawNet } from '../src/bots/raw';
import { Rng } from '../src/engine/rng';
import { simulate } from '../src/engine/simulate';

it.each([[false, false, false], [true, false, false], [false, true, false], [true, true, true]])('raw network gradients match finite differences (message passing %s, facts %s, residual %s)', (mp, facts, res) => {
  const r = new Rng(5);
  const net = { ...initRawNet(16, () => r.next(), mp, facts), ...(res ? { res: true } : {}) };
  net.w2 = net.w2.map(() => r.next() - 0.5);
  const { state } = simulate(3, [new HardBot(), new HardBot(), new HardBot(), new HardBot()], undefined, 300);
  const inp = encodeRaw(state, 1, net.nf ?? 0);
  const target = [0.1, 0.6, 0.2, 0.1];
  const zero = (): RawNet => ({ ...net, wv: net.wv.map(() => 0), bv: net.bv.map(() => 0), we: net.we.map(() => 0), be: net.be.map(() => 0), w1: net.w1.map(() => 0), b1: net.b1.map(() => 0), w2: net.w2.map(() => 0), b2: net.b2.map(() => 0), wm: net.wm?.map(() => 0), bm: net.bm?.map(() => 0) });
  const grad = zero();
  backward(net, inp, forward(net, inp), target, grad);
  const lossAt = () => {
    const p = forward(net, inp).probs;
    return -target.reduce((a, t, i) => a + t * Math.log(p[i]), 0);
  };
  for (const key of ['wv', 'we', 'w1', 'w2', 'bv', 'b1', 'wm', 'bm'] as const) {
    for (const idx of [0, 7, 19, 30, ...(key === 'w1' ? [140, 300] : [])]) {
      const arr = net[key];
      if (!arr) continue;
      if (idx >= arr.length) continue;
      const old = arr[idx];
      arr[idx] = old + 1e-4;
      const up = lossAt();
      arr[idx] = old - 1e-4;
      const down = lossAt();
      arr[idx] = old;
      const num = (up - down) / 2e-4;
      expect(Math.abs(num - grad[key]![idx])).toBeLessThan(1e-3 + 1e-2 * Math.abs(num));
    }
  }
});

it('facts and pruning keep a full game legal', async () => {
  const { stateFacts, N_FACTS } = await import('../src/bots/facts');
  const bots = [0, 1, 2, 3].map(() => new HardBot(undefined, undefined, true));
  const { state } = simulate(11, bots, undefined, 3000);
  const f = stateFacts(state, 0);
  expect(f.length).toBe(4 * N_FACTS);
  expect(f.every((x) => Number.isFinite(x))).toBe(true);
});
