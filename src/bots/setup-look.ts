import { actor, applyAction, legalActions } from '../engine/game';
import type { Action, GameState, PlayerId } from '../engine/types';
import { RawBot } from './learned';
import type { Margins } from './hard';
import { pruneActions } from './prune';
import type { RawNet } from './raw';
import { scoreActions } from './search';
import { observe } from './view';

// Setup has no hidden cards or dice, so one play-out per starting spot is exact against Self-taught opponents.
export class SetupLookBot extends RawBot {
  override id = 'raw-look';
  private inner: RawBot;

  constructor(net?: RawNet | RawNet[], private width = 5, m?: Margins) {
    super(net, undefined, m);
    this.inner = new RawBot(net, undefined, m);
  }

  override chooseAction(s: GameState, p: PlayerId): Action {
    if (s.phase !== 'setupSettlement') return super.chooseAction(s, p);
    const view = observe(s, p);
    const legal = pruneActions(view, p, legalActions(view));
    const top = scoreActions(view, p, legal, this.ev).slice(0, this.width);
    let best = top[0].action;
    let bestV = -Infinity;
    for (const c of top) {
      const v = this.playOut(applyAction(view, c.action).state, p);
      if (v > bestV) {
        bestV = v;
        best = c.action;
      }
    }
    return best;
  }

  private playOut(s: GameState, p: PlayerId): number {
    const ownRoads = (x: GameState) => Object.values(x.roads).filter((o) => o === p).length;
    while ((s.phase === 'setupSettlement' || s.phase === 'setupRoad') && ownRoads(s) < 2) {
      const q = actor(s);
      s = applyAction(s, this.inner.chooseAction(s, q)).state;
    }
    return this.ev(observe(s, p), p);
  }
}
