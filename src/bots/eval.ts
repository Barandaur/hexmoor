import { applyAction, canPlaceRoad, hasBag, longestRoadLength, publicVP, totalVP, vertexFree } from '../engine/game';
import { PIPS } from '../engine/rng';
import { type Action, type GameState, type PlayerId, type Resource, RESOURCES, bagTotal } from '../engine/types';

/**
 * Heuristic position evaluation, in points where 100 ~= one victory point.
 * Shared by the hard bot and the post-game move review so "best move" means the same thing in both.
 */
export const VP_POINTS = 100;
/**
 * Value of one expected card per roll. It scales with how long the game should still last
 * (about 7 rolls per VP the leader still needs), so early production is worth more than late production.
 */
export function cardPerRollPoints(s: GameState): number {
  let leader = 0;
  for (const p of s.players) leader = Math.max(leader, publicVP(s, p.id));
  const remainingRolls = 7 * Math.max(1, s.config.vpToWin - leader);
  return Math.min(600, Math.max(120, 10 * remainingRolls));
}
const CARD_POINTS = 7;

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
  const early = vp < 5;
  const base: Record<Resource, number> = {
    wood: early ? 1.15 : 0.85,
    brick: early ? 1.15 : 0.85,
    wool: 0.85,
    grain: early ? 1.0 : 1.15,
    ore: early ? 0.95 : 1.2,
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
  val += seen.size * 4;
  if (s.board.vertices[v].port) val += s.board.vertices[v].port === 'generic' ? 5 : 7;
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
  return score + kinds * 9;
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
  const nearScore = (near[0] ?? 0) * 0.45 + (near[1] ?? 0) * 0.15;
  const farScore = (far[0] ?? 0) * 0.2 + (far[1] ?? 0) * 0.06;
  return nearScore + farScore;
}

export function handScore(s: GameState, p: PlayerId): number {
  const me = s.players[p];
  const n = bagTotal(me.hand);
  let score = n * CARD_POINTS;
  if (n > s.config.discardLimit) score -= (n - s.config.discardLimit) * 5 + Math.floor(n / 2) * 4;
  const c = s.config.costs;
  if (me.piecesLeft.city > 0 && hasBag(me.hand, c.city)) score += 14;
  if (me.piecesLeft.settlement > 0 && hasBag(me.hand, c.settlement)) score += 12;
  if (hasBag(me.hand, c.dev) && s.devDeck.length) score += 4;
  return score;
}

export function devScore(s: GameState, p: PlayerId): number {
  const me = s.players[p];
  let score = 0;
  for (const d of me.devCards) {
    if (d.card === 'knight') score += 24;
    else if (d.card === 'roadBuilding') score += 26;
    else if (d.card === 'yearOfPlenty') score += 30;
    else if (d.card === 'monopoly') score += 28;
  }
  const owner = s.largestArmyOwner;
  if (owner !== p) {
    const target = owner === null ? s.config.largestArmyMin : s.players[owner].playedKnights + 1;
    const gap = target - me.playedKnights;
    if (gap <= 1) score += 25;
    else if (gap === 2) score += 10;
  }
  score += me.playedKnights * 4;
  return score;
}

export function roadScore(s: GameState, p: PlayerId): number {
  const len = longestRoadLength(s, p);
  if (s.longestRoadOwner === p) return len * 2;
  const owner = s.longestRoadOwner;
  const target = owner === null ? s.config.longestRoadMin : longestRoadLength(s, owner) + 1;
  const gap = target - len;
  return len * 2 + (gap <= 1 ? 25 : gap === 2 ? 10 : 0);
}

export function portScore(s: GameState, p: PlayerId): number {
  const y = expectedYield(s, p, true);
  let score = 0;
  for (const vid in s.buildings) {
    if (s.buildings[vid].owner !== p) continue;
    const port = s.board.vertices[+vid].port;
    if (!port) continue;
    score += port === 'generic' ? 8 : 4 + y[port] * 120;
  }
  return score;
}

/** Score of a player's own position, ignoring opponents. */
export function ownScore(s: GameState, p: PlayerId, forSelf = true): number {
  const vp = forSelf ? totalVP(s, p) : publicVP(s, p) + 0.4 * s.players[p].devCards.length * 0.2;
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
  return mine - 0.35 * worst - 0.1 * (sum / Math.max(1, s.players.length - 1));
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
