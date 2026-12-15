import { applyAction, cloneState, legalActions, previewRoll } from '../engine/game';
import type { Action, GameState, PlayerId } from '../engine/types';
import { evaluateAction, type Evaluator } from './eval';

export interface PlanOptions {
  depth: number;
  beam: number;
  dice: boolean;
  // The value network is trained only on positions where the viewer is the player to act, so 'mid' scores a finished turn just before endTurn.
  leaf: 'mid' | 'end' | 'mixed' | 'any';
}

export const DEFAULT_PLAN: PlanOptions = { depth: 3, beam: 3, dice: true, leaf: 'mid' };

const PLANNED = new Set(['buildRoad', 'buildSettlement', 'buildCity', 'buyDev', 'bankTrade', 'playYearOfPlenty', 'playMonopoly']);
const ODDS = [0, 0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1];

export function endOfTurnValue(s: GameState, p: PlayerId, ev: Evaluator, dice: boolean, leaf: 'mid' | 'end'): number {
  const ended = leaf === 'mid' ? s : applyAction(s, { type: 'endTurn', player: p }).state;
  if (!dice) return ev(ended, p);
  let total = 0;
  // A 7 leaves hands unchanged here; the evaluator already charges for a hand over the discard limit.
  for (let t = 2; t <= 12; t++) total += (ODDS[t] / 36) * ev(t === 7 ? ended : previewRoll(ended, t), p);
  return total;
}

function plannedMoves(s: GameState, actions: Action[]): Action[] {
  return actions.filter((a) => PLANNED.has(a.type));
}

function stopValue(s: GameState, p: PlayerId, ev: Evaluator, o: PlanOptions): number {
  if (o.leaf === 'any') return ev(s, p);
  return endOfTurnValue(s, p, ev, o.dice, o.leaf === 'mixed' ? 'end' : o.leaf);
}

function search(s: GameState, p: PlayerId, ev: Evaluator, o: PlanOptions, depth: number): number {
  if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
  if (o.leaf === 'mixed' && depth === 0) return ev(s, p);
  let best = stopValue(s, p, ev, o);
  if (depth === 0 || s.phase !== 'main') return best;
  for (const a of top(s, p, plannedMoves(s, legalActions(s)), ev, o.beam)) {
    const after = applyAction(s, a).state;
    if (after.phase !== 'main') continue;
    best = Math.max(best, search(after, p, ev, o, depth - 1));
  }
  return best;
}

function top(s: GameState, p: PlayerId, moves: Action[], ev: Evaluator, k: number): Action[] {
  return moves
    .map((a) => ({ a, v: evaluateAction(s, a, p, ev) }))
    .sort((x, y) => y.v - x.v)
    .slice(0, k)
    .map((x) => x.a);
}

export function planMain(s: GameState, p: PlayerId, actions: Action[], ev: Evaluator, o: PlanOptions = DEFAULT_PLAN): { action: Action; value: number } {
  const end = actions.find((a) => a.type === 'endTurn')!;
  let best: { action: Action; value: number } = { action: end, value: endOfTurnValue(cloneState(s), p, ev, o.dice, o.leaf === 'mixed' || o.leaf === 'any' ? 'end' : o.leaf) };
  for (const a of top(s, p, plannedMoves(s, actions), ev, o.beam)) {
    const after = applyAction(s, a).state;
    const v = after.phase === 'main' || after.winner !== null ? search(after, p, ev, o, o.depth - 1) : -Infinity;
    if (v > best.value) best = { action: a, value: v };
  }
  return best;
}
