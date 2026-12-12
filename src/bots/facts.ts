import { hasBag, longestRoadLength, publicVP, totalVP, tradeRate, vertexFree } from '../engine/game';
import { PIPS } from '../engine/rng';
import { type GameState, type PlayerId, RESOURCES, bagTotal } from '../engine/types';
import { expectedYield } from './eval';

/**
 * Measurements a careful player at the table could make, with no judgement of what is good.
 * Opponents' hidden cards (hand contents, dev card types) are never read.
 */
export const FACT_NAMES = [
  'isViewer',
  'vp',
  'vpLeftToWin',
  'isLeader',
  'yieldWood',
  'yieldBrick',
  'yieldWool',
  'yieldGrain',
  'yieldOre',
  'yieldTotal',
  'yieldKinds',
  'yieldBlocked',
  'handWood',
  'handBrick',
  'handWool',
  'handGrain',
  'handOre',
  'handTotal',
  'overDiscard',
  'canCity',
  'canSettlement',
  'canDev',
  'canRoad',
  'devHeld',
  'devKnight',
  'devProgress',
  'devVP',
  'playedKnights',
  'armyMargin',
  'hasArmy',
  'roadLen',
  'roadMargin',
  'hasRoad',
  'roadsLeft',
  'settlementsLeft',
  'citiesLeft',
  'spotPips0',
  'spotPips1',
  'spotPips2',
  'spotPips3',
  'spotsWithin1',
  'spotsWithin2',
  'spotsContested',
  'networks',
  'portGeneric',
  'portSpecific',
  'rateWood',
  'rateBrick',
  'rateWool',
  'rateGrain',
  'rateOre',
  'portsWithin2',
  'rollsUntilMine0',
  'rollsUntilMine1',
  'rollsUntilMine2',
  'rollsUntilMine3',
  'fogOnMe',
  'progress',
  'setup',
  'deckLeft',
] as const;
export const N_FACTS = FACT_NAMES.length;

const MAX_D = 3;

export function vertexPips(s: GameState, v: number): number {
  let n = 0;
  for (const hid of s.board.vertices[v].hexes) {
    const h = s.board.hexes[hid];
    if (h.terrain !== 'desert' && h.token) n += PIPS[h.token];
  }
  return n;
}

export function roadDistances(s: GameState, p: PlayerId): Int8Array {
  const nv = s.board.vertices.length;
  const dist = new Int8Array(nv).fill(MAX_D + 1);
  const deque: number[] = [];
  for (const eid in s.roads) {
    if (s.roads[eid] !== p) continue;
    const e = s.board.edges[+eid];
    for (const v of [e.a, e.b]) if (dist[v] !== 0) ((dist[v] = 0), deque.push(v));
  }
  for (const vid in s.buildings) if (s.buildings[vid].owner === p && dist[+vid] !== 0) ((dist[+vid] = 0), deque.push(+vid));
  for (let qi = 0; qi < deque.length; qi++) {
    const v = deque[qi];
    const b = s.buildings[v];
    if (b && b.owner !== p) continue;
    for (const eid of s.board.vertices[v].edges) {
      const owner = s.roads[eid];
      if (owner !== undefined && owner !== p) continue;
      const e = s.board.edges[eid];
      const w = e.a === v ? e.b : e.a;
      const d = dist[v] + (owner === p ? 0 : 1);
      if (d <= MAX_D && d < dist[w]) {
        dist[w] = d;
        deque.push(w);
      }
    }
  }
  return dist;
}

function networks(s: GameState, p: PlayerId): number {
  const seen = new Set<number>();
  let count = 0;
  const own = new Set<number>();
  for (const eid in s.roads) if (s.roads[eid] === p) own.add(+eid);
  const start: number[] = [];
  for (const vid in s.buildings) if (s.buildings[vid].owner === p) start.push(+vid);
  for (const eid of own) start.push(s.board.edges[eid].a);
  for (const v0 of start) {
    if (seen.has(v0)) continue;
    count++;
    const stack = [v0];
    seen.add(v0);
    while (stack.length) {
      const v = stack.pop()!;
      const b = s.buildings[v];
      if (b && b.owner !== p) continue;
      for (const eid of s.board.vertices[v].edges) {
        if (!own.has(eid)) continue;
        const e = s.board.edges[eid];
        const w = e.a === v ? e.b : e.a;
        if (!seen.has(w)) (seen.add(w), stack.push(w));
      }
    }
  }
  return count;
}

export function playerFacts(s: GameState, i: PlayerId, viewer: PlayerId, out: Float64Array, off: number, dists: Int8Array[], vps: number[], roads: number[]): void {
  const me = s.players[i];
  const self = i === viewer;
  const vp = vps[i];
  const y = expectedYield(s, i);
  const yAll = expectedYield(s, i, true);
  let yt = 0;
  let yAllT = 0;
  let kinds = 0;
  for (const r of RESOURCES) {
    yt += y[r];
    yAllT += yAll[r];
    if (yAll[r] > 0) kinds++;
  }
  const n = bagTotal(me.hand);
  const c = s.config.costs;
  let k = 0;
  const f = (v: number) => (out[off + k++] = v);
  f(self ? 1 : 0);
  f(vp / 10);
  f((s.config.vpToWin - vp) / 10);
  f(vp === Math.max(...vps) ? 1 : 0);
  for (const r of RESOURCES) f(y[r] * 6);
  f(yt * 6);
  f(kinds / 5);
  f((yAllT - yt) * 6);
  for (const r of RESOURCES) f(self ? me.hand[r] / 4 : 0);
  f(n / 10);
  f(n > s.config.discardLimit ? 1 : 0);
  f(self && me.piecesLeft.city > 0 && hasBag(me.hand, c.city) ? 1 : 0);
  f(self && me.piecesLeft.settlement > 0 && hasBag(me.hand, c.settlement) ? 1 : 0);
  f(self && s.devDeck.length > 0 && hasBag(me.hand, c.dev) ? 1 : 0);
  f(self && me.piecesLeft.road > 0 && hasBag(me.hand, c.road) ? 1 : 0);
  f(me.devCards.length / 3);
  let knights = 0;
  let progress = 0;
  let vpCards = 0;
  if (self)
    for (const d of me.devCards) {
      if (d.card === 'knight') knights++;
      else if (d.card === 'victoryPoint') vpCards++;
      else progress++;
    }
  f(knights / 2);
  f(progress / 2);
  f(vpCards / 2);
  f(me.playedKnights / 3);
  const rivalsKnights = Math.max(0, ...s.players.filter((q) => q.id !== i).map((q) => q.playedKnights));
  f((me.playedKnights - rivalsKnights) / 3);
  f(s.largestArmyOwner === i ? 1 : 0);
  f(roads[i] / 8);
  const rivalsRoad = Math.max(0, ...roads.filter((_, j) => j !== i));
  f((roads[i] - rivalsRoad) / 4);
  f(s.longestRoadOwner === i ? 1 : 0);
  f(me.piecesLeft.road / 15);
  f(me.piecesLeft.settlement / 5);
  f(me.piecesLeft.city / 4);
  const dist = dists[i];
  const best = [0, 0, 0, 0];
  let within1 = 0;
  let within2 = 0;
  let contested = 0;
  let portsNear = 0;
  for (let v = 0; v < dist.length; v++) {
    if (dist[v] > MAX_D || !vertexFree(s, v)) continue;
    const pips = vertexPips(s, v);
    for (let d = dist[v]; d <= MAX_D; d++) best[d] = Math.max(best[d], pips);
    if (dist[v] <= 1) within1++;
    if (dist[v] <= 2) {
      within2++;
      if (s.board.vertices[v].port) portsNear++;
      if (dists.some((o, j) => j !== i && o[v] <= dist[v])) contested++;
    }
  }
  for (let d = 0; d <= MAX_D; d++) f(best[d] / 13);
  f(within1 / 5);
  f(within2 / 10);
  f(contested / 5);
  f(networks(s, i) / 3);
  let generic = 0;
  let specific = 0;
  for (const vid in s.buildings) {
    if (s.buildings[vid].owner !== i) continue;
    const port = s.board.vertices[+vid].port;
    if (port === 'generic') generic = 1;
    else if (port) specific++;
  }
  f(generic);
  f(specific / 2);
  for (const r of RESOURCES) f((s.config.bankRate - tradeRate(s, i, r)) / 2);
  f(portsNear / 3);
  const np = s.players.length;
  const until = (i - s.current + np) % np;
  const rolled = s.hasRolled && until === 0 ? np : until;
  for (let j = 0; j < 4; j++) f(Math.min(rolled, 3) === j ? 1 : 0);
  const fog = s.board.hexes[s.robberHex];
  f(fog?.token && fog.vertices.some((v) => s.buildings[v]?.owner === i) ? 1 : 0);
  f(Math.min(1, s.turn / 120));
  f(s.phase === 'setupSettlement' || s.phase === 'setupRoad' ? 1 : 0);
  f(s.devDeck.length / 25);
}

/** Facts for every player in seat order; the viewer's own hidden VP count, nobody else's. */
export function stateFacts(s: GameState, viewer: PlayerId): Float64Array {
  const np = s.players.length;
  const out = new Float64Array(np * N_FACTS);
  const dists = s.players.map((p) => roadDistances(s, p.id));
  const vps = s.players.map((p) => (p.id === viewer ? totalVP(s, p.id) : publicVP(s, p.id)));
  const roads = s.players.map((p) => longestRoadLength(s, p.id));
  for (const p of s.players) playerFacts(s, p.id, viewer, out, p.id * N_FACTS, dists, vps, roads);
  return out;
}
