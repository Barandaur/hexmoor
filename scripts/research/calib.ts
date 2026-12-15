import { readFileSync } from 'node:fs';
import { RawBot, makeBot } from '../../src/bots/learned';
import { rawEvaluator, type RawNet } from '../../src/bots/raw';
import { observe } from '../../src/bots/view';
import { actor, applyAction, createGame, legalActions } from '../../src/engine/game';
const net = JSON.parse(readFileSync(process.argv[2], 'utf8')) as RawNet;
const ev = rawEvaluator(net);
const N = +(process.argv[3] ?? 200);
let nMid = 0, sMid = 0, sEnd = 0, sWin = 0, nAll = 0, sAll = 0, sAllWin = 0;
for (let seed = 375000000; seed < 375000000 + N; seed++) {
  const me = seed % 4;
  const bots = [0, 1, 2, 3].map((i) => (i === me ? new RawBot(net) : makeBot('hard')));
  let s = createGame(seed, bots.map((_, i) => ({ name: `P${i}`, isBot: true })));
  const rows: [number, number][] = [];
  const all: number[] = [];
  for (let i = 0; i < 4000 && s.phase !== 'gameOver'; i++) {
    const p = actor(s);
    if (p === me && s.phase === 'main') {
      const v = observe(s, p);
      const mid = ev(v, p);
      if (Math.abs(mid) < 1e5) all.push(mid);
      if (legalActions(v).length === 1) {
        const end = ev(applyAction(v, { type: 'endTurn', player: p }).state, p);
        if (Math.abs(end) < 1e5 && Math.abs(mid) < 1e5) rows.push([mid, end]);
      }
    }
    s = applyAction(s, bots[p].chooseAction(s, p)).state;
  }
  const win = s.winner === me ? 1 : 0;
  for (const [m, e] of rows) { nMid++; sMid += m; sEnd += e; sWin += win; }
  for (const m of all) { nAll++; sAll += m; sAllWin += win; }
}
console.log(JSON.stringify({ onlyEndStates: nMid, meanMid: +(sMid / nMid / 10).toFixed(1), meanEnd: +(sEnd / nMid / 10).toFixed(1), winRateThere: +(100 * sWin / nMid).toFixed(1), allMainStates: nAll, meanAllMid: +(sAll / nAll / 10).toFixed(1), winRateAll: +(100 * sAllWin / nAll).toFixed(1) }));
