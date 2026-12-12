import { applyAction, legalActions } from '../engine/game';
import type { Action, GameState, PlayerId } from '../engine/types';
import { evaluate, evaluateAction, type Evaluator } from './eval';

export interface ScoredAction {
  action: Action;
  value: number;
}

const BUILD_TYPES = new Set(['buildSettlement', 'buildCity', 'buyDev', 'buildRoad']);

/**
 * Scores every legal action for the acting player. Bank trades look one step further
 * (trade then build), because a trade on its own almost always looks like a loss.
 */
export function scoreActions(
  s: GameState,
  p: PlayerId,
  actions: Action[] = legalActions(s),
  ev: Evaluator = evaluate,
  opts: { roadChains?: boolean } = {},
): ScoredAction[] {
  const out: ScoredAction[] = [];
  for (const a of actions) {
    let value = evaluateAction(s, a, p, ev);
    if (a.type === 'bankTrade') {
      const after = applyAction(s, a).state;
      for (const b of legalActions(after)) {
        if (!BUILD_TYPES.has(b.type) || b.type === 'buildRoad') continue;
        value = Math.max(value, evaluateAction(after, b, p, ev) - 1);
      }
    }
    if (a.type === 'playRoadBuilding') {
      let after = applyAction(s, a).state;
      while (after.phase === 'roadBuilding') {
        const roads = legalActions(after).filter((b) => b.type === 'buildRoad');
        if (!roads.length) break;
        let best = roads[0];
        let bestV = -Infinity;
        for (const b of roads) {
          const v = evaluateAction(after, b, p, ev);
          if (v > bestV) [best, bestV] = [b, v];
        }
        value = bestV;
        after = applyAction(after, best).state;
      }
    }
    if (opts.roadChains && a.type === 'buildRoad') {
      const after = applyAction(s, a).state;
      if (after.phase === 'main')
        for (const b of legalActions(after)) if (BUILD_TYPES.has(b.type)) value = Math.max(value, evaluateAction(after, b, p, ev) - 1);
    }
    out.push({ action: a, value });
  }
  out.sort((x, y) => y.value - x.value);
  return out;
}

/** Baseline: what the position is worth if the player just passes. */
export function standPat(s: GameState, p: PlayerId): number {
  return evaluate(s, p);
}
