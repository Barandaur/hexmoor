import { applyAction, canPlaceRoad, hasBag, longestRoadLength, publicVP, totalVP, vertexFree } from '../engine/game';
import { PIPS } from '../engine/rng';
import { type Action, type GameState, type PlayerId, type Resource, RESOURCES, bagTotal } from '../engine/types';

/**
 * Heuristic position evaluation, in points where 100 ~= one victory point.
 * Shared by the hard bot and the post-game move review so "best move" means the same thing in both.
 */
export const VP_POINTS = 100;

export const DEFAULT_EVAL_PARAMS = {
  rollsPerVp: 7,
  cprPerRoll: 10,
  cprMin: 120,
  cprMax: 600,
  cardPoints: 7,
  earlyVp: 5,
  woodBrickEarly: 1.15,
  woodBrickLate: 0.85,
  wool: 0.85,
  grainEarly: 1.0,
  grainLate: 1.15,
  oreEarly: 0.95,
  oreLate: 1.2,
  spotDiversity: 4,
  spotPortGeneric: 5,
  spotPortSpecific: 7,
  prodKinds: 9,
  near1: 0.45,
  near2: 0.15,
  far1: 0.2,
  far2: 0.06,
  overDiscard: 5,
  overDiscardHalf: 4,
  canCity: 14,
  canSettlement: 12,
  canDev: 4,
  knight: 24,
  roadBuilding: 26,
  yearOfPlenty: 30,
  monopoly: 28,
  armyGap1: 25,
  armyGap2: 10,
  playedKnight: 4,
  roadPerLen: 2,
  roadGap1: 25,
  roadGap2: 10,
  portGeneric: 8,
  portSpecificBase: 4,
  portSpecificYield: 120,
  worstOpp: 0.35,
  avgOpp: 0.1,
  oppDevVp: 0.08,
};
export type EvalParams = typeof DEFAULT_EVAL_PARAMS;

let P: EvalParams = DEFAULT_EVAL_PARAMS;

/** Evaluation reads module-level parameters; bots with their own parameters swap them in for the duration of a decision. */
export function withEvalParams<T>(params: EvalParams | undefined, fn: () => T): T {
  if (!params) return fn();
  const prev = P;
  P = params;
  try {
    return fn();
  } finally {
    P = prev;
  }
}
/**
 * Value of one expected card per roll. It scales with how long the game should still last
 * (about 7 rolls per VP the leader still needs), so early production is worth more than late production.
 */
export function cardPerRollPoints(s: GameState): number {
  let leader = 0;
  for (const p of s.players) leader = Math.max(leader, publicVP(s, p.id));
  const remainingRolls = P.rollsPerVp * Math.max(1, s.config.vpToWin - leader);
  return Math.min(P.cprMax, Math.max(P.cprMin, P.cprPerRoll * remainingRolls));
}

function scarcity(s: GameState): Record<Resource, number> {
  const pips: Record<Resource, number> = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  for (const h of s.board.hexes) if (h.terrain !== 'desert' && h.token) pips[h.terrain] += PIPS[h.token];
  const avg = RESOURCES.reduce((a, r) => a + pips[r], 0) / RESOURCES.length;
  const out = { ...pips };
  for (const r of RESOURCES) out[r] = Math.min(1.4, Math.max(0.7, avg / Math.max(1, pips[r])));
  return out;
}

const scarcityCache = new WeakMap<object, Record<Resource, number>>();
function scarcityOf(s: GameState) {
  let v = scarcityCache.get(s.board);
  if (!v) {
    v = scarcity(s);
    scarcityCache.set(s.board, v);
  }
  return v;
}

export function resourceWeights(s: GameState, p: PlayerId): Record<Resource, number> {
  const sc = scarcityOf(s);
  const vp = publicVP(s, p);
  const early = vp < P.earlyVp;
  const base: Record<Resource, number> = {
    wood: early ? P.woodBrickEarly : P.woodBrickLate,
    brick: early ? P.woodBrickEarly : P.woodBrickLate,
    wool: P.wool,
    grain: early ? P.grainEarly : P.grainLate,
    ore: early ? P.oreEarly : P.oreLate,
  };
  for (const r of RESOURCES) base[r] *= sc[r];
  return base;
}

/** Expected resource cards per dice roll for `p`, per resource (robber excluded). */
export function expectedYield(s: GameState, p: PlayerId, ignoreRobber = false): Record<Resource, number> {
  const out: Record<Resource, number> = { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
  for (const vid in s.buildings) {
    const b = s.buildings[vid];
    if (b.owner !== p) continue;
    const mult = b.kind === 'city' ? 2 : 1;
    for (const hid of s.board.vertices[+vid].hexes) {
      const h = s.board.hexes[hid];
      if (h.terrain === 'desert' || !h.token) continue;
      if (!ignoreRobber && hid === s.robberHex) continue;
      out[h.terrain] += (PIPS[h.token] / 36) * mult * s.config.yieldPerTile[h.terrain];
    }
  }
  return out;
}

/** Quality of an empty vertex as a future settlement spot for `p`. */
export function spotValue(s: GameState, v: number, p: PlayerId): number {
  const w = resourceWeights(s, p);
  let val = 0;
  const seen = new Set<Resource>();
  for (const hid of s.board.vertices[v].hexes) {
    const h = s.board.hexes[hid];
    if (h.terrain === 'desert' || !h.token) continue;
    val += (PIPS[h.token] / 36) * w[h.terrain] * cardPerRollPoints(s);
    seen.add(h.terrain);
  }
  val += seen.size * P.spotDiversity;
  if (s.board.vertices[v].port) val += s.board.vertices[v].port === 'generic' ? P.spotPortGeneric : P.spotPortSpecific;
  return val;
}

export function productionScore(s: GameState, p: PlayerId): number {
  const y = expectedYield(s, p);
  const w = resourceWeights(s, p);
  const k = cardPerRollPoints(s);
  let score = 0;
  let kinds = 0;
  for (const r of RESOURCES) {
    score += y[r] * w[r] * k;
    if (y[r] > 0) kinds++;
  }
  return score + kinds * P.prodKinds;
}

export function expansionScore(s: GameState, p: PlayerId): number {
  if (s.players[p].piecesLeft.settlement <= 0) return 0;
  // Spots buildable now (touching own road) and spots one road further.
  const near: number[] = [];
  const far: number[] = [];
  const reach = new Set<number>();
  for (const eid in s.roads) {
    if (s.roads[eid] !== p) continue;
    const e = s.board.edges[+eid];
    reach.add(e.a);
    reach.add(e.b);
  }
  for (const v of reach) if (vertexFree(s, v)) near.push(spotValue(s, v, p));
  for (const v of reach) {
    const b = s.buildings[v];
    if (b && b.owner !== p) continue;
    for (const e of s.board.vertices[v].edges) {
      if (!canPlaceRoad(s, e, p)) continue;
      const edge = s.board.edges[e];
      const other = edge.a === v ? edge.b : edge.a;
      if (!reach.has(other) && vertexFree(s, other)) far.push(spotValue(s, other, p));
    }
  }
  near.sort((a, b) => b - a);
  far.sort((a, b) => b - a);
  const nearScore = (near[0] ?? 0) * P.near1 + (near[1] ?? 0) * P.near2;
  const farScore = (far[0] ?? 0) * P.far1 + (far[1] ?? 0) * P.far2;
  return nearScore + farScore;
}

export function handScore(s: GameState, p: PlayerId): number {
  const me = s.players[p];
  const n = bagTotal(me.hand);
  let score = n * P.cardPoints;
  if (n > s.config.discardLimit) score -= (n - s.config.discardLimit) * P.overDiscard + Math.floor(n / 2) * P.overDiscardHalf;
  const c = s.config.costs;
  if (me.piecesLeft.city > 0 && hasBag(me.hand, c.city)) score += P.canCity;
  if (me.piecesLeft.settlement > 0 && hasBag(me.hand, c.settlement)) score += P.canSettlement;
  if (hasBag(me.hand, c.dev) && s.devDeck.length) score += P.canDev;
  return score;
}

export function devScore(s: GameState, p: PlayerId): number {
  const me = s.players[p];
  let score = 0;
  for (const d of me.devCards) {
    if (d.card === 'knight') score += P.knight;
    else if (d.card === 'roadBuilding') score += P.roadBuilding;
    else if (d.card === 'yearOfPlenty') score += P.yearOfPlenty;
    else if (d.card === 'monopoly') score += P.monopoly;
  }
  const owner = s.largestArmyOwner;
  if (owner !== p) {
    const target = owner === null ? s.config.largestArmyMin : s.players[owner].playedKnights + 1;
    const gap = target - me.playedKnights;
    if (gap <= 1) score += P.armyGap1;
    else if (gap === 2) score += P.armyGap2;
  }
  score += me.playedKnights * P.playedKnight;
  return score;
}

export function roadScore(s: GameState, p: PlayerId): number {
  const len = longestRoadLength(s, p);
  if (s.longestRoadOwner === p) return len * P.roadPerLen;
  const owner = s.longestRoadOwner;
  const target = owner === null ? s.config.longestRoadMin : longestRoadLength(s, owner) + 1;
  const gap = target - len;
  return len * P.roadPerLen + (gap <= 1 ? P.roadGap1 : gap === 2 ? P.roadGap2 : 0);
}

export function portScore(s: GameState, p: PlayerId): number {
  const y = expectedYield(s, p, true);
  let score = 0;
  for (const vid in s.buildings) {
    if (s.buildings[vid].owner !== p) continue;
    const port = s.board.vertices[+vid].port;
    if (!port) continue;
    score += port === 'generic' ? P.portGeneric : P.portSpecificBase + y[port] * P.portSpecificYield;
  }
  return score;
}

/** Score of a player's own position, ignoring opponents. */
export function ownScore(s: GameState, p: PlayerId, forSelf = true): number {
  const vp = forSelf ? totalVP(s, p) : publicVP(s, p) + P.oppDevVp * s.players[p].devCards.length;
  if (vp >= s.config.vpToWin) return 100000;
  return (
    vp * VP_POINTS +
    productionScore(s, p) +
    expansionScore(s, p) +
    handScore(s, p) +
    devScore(s, p) +
    roadScore(s, p) +
    portScore(s, p)
  );
}

/** Evaluation of `s` from `p`'s point of view: own strength minus the strongest opponent. */
export function evaluate(s: GameState, p: PlayerId): number {
  if (s.winner !== null) return s.winner === p ? 1e6 : -1e6;
  const mine = ownScore(s, p, true);
  let worst = 0;
  let sum = 0;
  for (const o of s.players) {
    if (o.id === p) continue;
    const v = ownScore(s, o.id, false);
    sum += v;
    worst = Math.max(worst, v);
  }
  return mine - P.worstOpp * worst - P.avgOpp * (sum / Math.max(1, s.players.length - 1));
}

/**
 * Expected evaluation after an action, averaging over hidden randomness
 * (which card a steal takes, which dev card is drawn). Dice rolls are not decisions.
 */
export type Evaluator = (s: GameState, p: PlayerId) => number;

export function evaluateAction(s: GameState, a: Action, p: PlayerId, ev: Evaluator = evaluate): number {
  if (a.type === 'steal' && a.victim !== null) {
    const hand = s.players[a.victim].hand;
    const n = bagTotal(hand);
    let total = 0;
    for (const r of RESOURCES) {
      if (!hand[r]) continue;
      const after = applyAction(s, a).state; // structure; patch the card taken
      const taken = Object.keys(after.players[p].hand).find(
        (k) => after.players[p].hand[k as Resource] !== s.players[p].hand[k as Resource],
      ) as Resource | undefined;
      if (taken && taken !== r) {
        after.players[p].hand[taken]--;
        after.players[p].hand[r]++;
        after.players[a.victim].hand[taken]++;
        after.players[a.victim].hand[r]--;
      }
      total += (hand[r] / n) * ev(after, p);
    }
    return total;
  }
  if (a.type === 'buyDev') {
    const counts = new Map<string, number>();
    for (const c of s.devDeck) counts.set(c, (counts.get(c) ?? 0) + 1);
    const after = applyAction(s, a).state;
    const me = after.players[p];
    const drawn = me.devCards[me.devCards.length - 1];
    let total = 0;
    for (const [card, k] of counts) {
      drawn.card = card as typeof drawn.card;
      total += (k / s.devDeck.length) * ev(after, p);
    }
    return total;
  }
  return ev(applyAction(s, a).state, p);
}
