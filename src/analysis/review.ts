import { evaluate, VP_POINTS, type Evaluator } from '../bots/eval';
import { rawEvaluator, type RawNet } from '../bots/raw';
import { scoreActions } from '../bots/search';
import { observe } from '../bots/view';
import rawNet from '../bots/weights/raw.json';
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
  /** Loss vs the best move, in the grader's unit (win-chance points for Self-taught). */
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

export interface Grader {
  ev: Evaluator;
  /** Evaluator points per unit of `loss`. */
  unit: number;
  /** Loss of `chosen` vs `best`, both in evaluator points. */
  loss: (best: number, chosen: number) => number;
  /** Upper loss bounds for best, excellent, good, inaccuracy, mistake. */
  bounds: [number, number, number, number, number];
  /** Accuracy of a move is 100 * exp(-loss / decay). */
  decay: number;
  /** Positions are judged from the mover's public view. */
  publicView: boolean;
}

const SELF_TAUGHT_BOUNDS: Grader['bounds'] = [0.5, 1.5, 4, 9, 15];
const SELF_TAUGHT_DECAY = 3;

/**
 * Self-taught values are 1000 x win chance. A move is judged by how much it changes the odds, in win-chance points
 * at an even game (log-odds x 25), so a player who is far behind still loses points for bad moves.
 */
function evenGameLoss(best: number, chosen: number): number {
  const lo = (v: number) => {
    const p = Math.min(1 - 1e-6, Math.max(1e-6, v / 1000));
    return Math.log(p / (1 - p));
  };
  return 25 * (lo(best) - lo(chosen));
}

export const HARD_GRADER: Grader = { ev: evaluate, unit: VP_POINTS, loss: (b, c) => (b - c) / VP_POINTS, bounds: [0.02, 0.08, 0.2, 0.5, 1.2], decay: 0.5, publicView: false };
export const SELF_TAUGHT_GRADER: Grader = { ev: rawEvaluator(rawNet as RawNet), unit: 10, loss: evenGameLoss, bounds: SELF_TAUGHT_BOUNDS, decay: SELF_TAUGHT_DECAY, publicView: true };

export function gradeFor(loss: number, g: Grader = SELF_TAUGHT_GRADER): Grade {
  const [b, e, gd, i, m] = g.bounds;
  if (loss <= b) return 'best';
  if (loss <= e) return 'excellent';
  if (loss <= gd) return 'good';
  if (loss <= i) return 'inaccuracy';
  if (loss <= m) return 'mistake';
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
export function reviewStep(st: ReplayStep, g: Grader = SELF_TAUGHT_GRADER): MoveReview | null {
  const a = st.action;
  if (!a) return null;
  const s = g.publicView ? observe(st.before, a.player) : st.before;
  const ev = g.ev;
  const base = {
    stepIndex: st.index,
    player: a.player,
    turn: s.turn,
    action: a,
    positionValue: ev(s, a.player),
  };
  if (a.type === 'offerTrade' || a.type === 'counterTrade') {
    return { ...base, grade: 'ungraded', category: 'trade', loss: 0, best: null, alternatives: [], chosenValue: 0 };
  }
  const legal = legalActions(s);
  if (legal.length <= 1 || a.type === 'roll' && !legal.some((x) => x.type === 'playKnight')) {
    return { ...base, grade: 'forced', category: null, loss: 0, best: null, alternatives: [], chosenValue: 0 };
  }
  const scored = scoreActions(s, a.player, legal, ev, { roadChains: true });
  const chosen = scored.find((x) => sameAction(x.action, a));
  const chosenValue = chosen ? chosen.value : scoreActions(s, a.player, [a], ev, { roadChains: true })[0].value;
  const best = scored[0];
  const loss = Math.max(0, g.loss(best.value, chosenValue));
  const grade = gradeFor(loss, g);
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

export function reviewGame(steps: ReplayStep[], player: PlayerId, g: Grader = SELF_TAUGHT_GRADER): MoveReview[] {
  const out: MoveReview[] = [];
  for (const st of steps) {
    if (!st.action || st.action.player !== player) continue;
    const r = reviewStep(st, g);
    if (r) out.push(r);
  }
  return out;
}

export function summarize(reviews: MoveReview[], player: PlayerId, g: Grader = SELF_TAUGHT_GRADER): ReviewSummary {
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
    accSum += 100 * Math.exp(-r.loss / g.decay);
    totalLoss += r.loss;
    if (r.category) {
      const c = (byCategory[r.category] ??= { count: 0, loss: 0 });
      c.count++;
      c.loss += r.loss;
    }
  }
  return { player, accuracy: graded ? accSum / graded : 100, counts, byCategory, totalLoss };
}
