import { evaluate, VP_POINTS } from '../bots/eval';
import { scoreActions } from '../bots/search';
import { legalActions } from '../engine/game';
import type { ReplayStep } from '../engine/record';
import type { Action, PlayerId } from '../engine/types';

export type Grade = 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' | 'forced' | 'ungraded';

export type MistakeCategory =
  | 'opening'
  | 'building'
  | 'passing'
  | 'robber'
  | 'discard'
  | 'trade'
  | 'devCard'
  | 'steal';

export interface MoveReview {
  stepIndex: number;
  player: PlayerId;
  turn: number;
  action: Action;
  grade: Grade;
  category: MistakeCategory | null;
  /** Evaluation loss vs the best move, in victory-point equivalents. */
  loss: number;
  best: Action | null;
  alternatives: { action: Action; value: number }[];
  chosenValue: number;
  positionValue: number;
}

export interface ReviewSummary {
  player: PlayerId;
  accuracy: number;
  counts: Record<Grade, number>;
  byCategory: Partial<Record<MistakeCategory, { count: number; loss: number }>>;
  totalLoss: number;
}

export function gradeFor(loss: number): Grade {
  if (loss <= 0.02) return 'best';
  if (loss <= 0.08) return 'excellent';
  if (loss <= 0.2) return 'good';
  if (loss <= 0.5) return 'inaccuracy';
  if (loss <= 1.2) return 'mistake';
  return 'blunder';
}

export function categoryOf(a: Action): MistakeCategory {
  switch (a.type) {
    case 'placeSetupSettlement':
    case 'placeSetupRoad':
      return 'opening';
    case 'moveRobber':
      return 'robber';
    case 'steal':
      return 'steal';
    case 'discard':
      return 'discard';
    case 'bankTrade':
    case 'offerTrade':
    case 'respondTrade':
    case 'counterTrade':
    case 'confirmTrade':
    case 'acceptCounter':
    case 'cancelTrade':
      return 'trade';
    case 'playKnight':
    case 'playMonopoly':
    case 'playRoadBuilding':
    case 'playYearOfPlenty':
      return 'devCard';
    case 'endTurn':
    case 'roll':
      return 'passing';
    default:
      return 'building';
  }
}

function sameAction(a: Action, b: Action): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Grades one decision: the chosen action against every legal alternative, using the bots' evaluator. */
export function reviewStep(st: ReplayStep): MoveReview | null {
  const a = st.action;
  if (!a) return null;
  const s = st.before;
  const base = {
    stepIndex: st.index,
    player: a.player,
    turn: s.turn,
    action: a,
    positionValue: evaluate(s, a.player),
  };
  if (a.type === 'offerTrade' || a.type === 'counterTrade') {
    return { ...base, grade: 'ungraded', category: 'trade', loss: 0, best: null, alternatives: [], chosenValue: 0 };
  }
  const legal = legalActions(s);
  if (legal.length <= 1 || a.type === 'roll' && !legal.some((x) => x.type === 'playKnight')) {
    return { ...base, grade: 'forced', category: null, loss: 0, best: null, alternatives: [], chosenValue: 0 };
  }
  const scored = scoreActions(s, a.player, legal, evaluate, { roadChains: true });
  const chosen = scored.find((x) => sameAction(x.action, a));
  const chosenValue = chosen ? chosen.value : scoreActions(s, a.player, [a], evaluate, { roadChains: true })[0].value;
  const best = scored[0];
  const loss = Math.max(0, (best.value - chosenValue) / VP_POINTS);
  const grade = gradeFor(loss);
  return {
    ...base,
    grade,
    category: grade === 'best' || grade === 'excellent' || grade === 'good' ? null : categoryOf(a),
    loss,
    best: best.action,
    alternatives: scored.slice(0, 5),
    chosenValue,
  };
}

export function reviewGame(steps: ReplayStep[], player: PlayerId): MoveReview[] {
  const out: MoveReview[] = [];
  for (const st of steps) {
    if (!st.action || st.action.player !== player) continue;
    const r = reviewStep(st);
    if (r) out.push(r);
  }
  return out;
}

export function summarize(reviews: MoveReview[], player: PlayerId): ReviewSummary {
  const counts: Record<Grade, number> = {
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
    forced: 0,
    ungraded: 0,
  };
  const byCategory: ReviewSummary['byCategory'] = {};
  let accSum = 0;
  let graded = 0;
  let totalLoss = 0;
  for (const r of reviews) {
    counts[r.grade]++;
    if (r.grade === 'forced' || r.grade === 'ungraded') continue;
    graded++;
    accSum += 100 * Math.exp(-2 * r.loss);
    totalLoss += r.loss;
    if (r.category) {
      const c = (byCategory[r.category] ??= { count: 0, loss: 0 });
      c.count++;
      c.loss += r.loss;
    }
  }
  return { player, accuracy: graded ? accSum / graded : 100, counts, byCategory, totalLoss };
}
