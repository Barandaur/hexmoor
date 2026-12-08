import { hasBag, longestRoadLength, publicVP, totalVP } from '../engine/game';
import { type GameState, type PlayerId, RESOURCES, bagTotal } from '../engine/types';
import { devScore, expansionScore, expectedYield, handScore, ownScore, portScore, productionScore, roadScore } from './eval';

/** Opponents' hidden information (dev card types, VP cards, exact hand) is never read, so the model only knows what a player at the table could. */
export const FEATURE_NAMES = [
  'isViewer',
  'vp',
  'vpLeftToWin',
  'yieldWood',
  'yieldBrick',
  'yieldWool',
  'yieldGrain',
  'yieldOre',
  'yieldTotal',
  'yieldKinds',
  'yieldBlocked',
  'handTotal',
  'overDiscard',
  'handWood',
  'handBrick',
  'handWool',
  'handGrain',
  'handOre',
  'canCity',
  'canSettlement',
  'canDev',
  'canRoad',
  'devHeld',
  'devKnight',
  'devProgress',
  'devVP',
  'playedKnights',
  'hasArmy',
  'roadLen',
  'hasRoad',
  'settlementsLeft',
  'citiesLeft',
  'roadsLeft',
  'hProduction',
  'hExpansion',
  'hHand',
  'hDev',
  'hRoad',
  'hPort',
  'hOwn',
  'rollsUntilMine0',
  'rollsUntilMine1',
  'rollsUntilMine2',
  'rollsUntilMine3',
  'progress',
  'setup',
] as const;
export const N_FEATURES = FEATURE_NAMES.length;

export function playerFeatures(s: GameState, i: PlayerId, viewer: PlayerId, out: Float64Array, off: number): void {
  const me = s.players[i];
  const self = i === viewer;
  const vp = self ? totalVP(s, i) : publicVP(s, i);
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
  for (const r of RESOURCES) f(y[r] * 6);
  f(yt * 6);
  f(kinds / 5);
  f((yAllT - yt) * 6);
  f(n / 10);
  f(n > s.config.discardLimit ? 1 : 0);
  for (const r of RESOURCES) f(self ? me.hand[r] / 4 : 0);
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
  f(s.largestArmyOwner === i ? 1 : 0);
  f(longestRoadLength(s, i) / 8);
  f(s.longestRoadOwner === i ? 1 : 0);
  f(me.piecesLeft.settlement / 5);
  f(me.piecesLeft.city / 4);
  f(me.piecesLeft.road / 15);
  f(productionScore(s, i) / 300);
  f(expansionScore(s, i) / 100);
  f(self ? handScore(s, i) / 50 : (n * 7) / 50);
  f(self ? devScore(s, i) / 50 : 0);
  f(roadScore(s, i) / 30);
  f(portScore(s, i) / 30);
  f((self ? ownScore(s, i, true) : ownScore(s, i, false) - handScore(s, i) + n * 7) / 1000);
  const np = s.players.length;
  const until = (i - s.current + np) % np;
  const rolled = s.hasRolled && until === 0 ? np : until;
  for (let j = 0; j < 4; j++) f(Math.min(rolled, 3) === j ? 1 : 0);
  f(Math.min(1, s.turn / 120));
  f(s.phase === 'setupSettlement' || s.phase === 'setupRoad' ? 1 : 0);
}

export function stateFeatures(s: GameState, viewer: PlayerId): Float64Array {
  const out = new Float64Array(s.players.length * N_FEATURES);
  for (const p of s.players) playerFeatures(s, p.id, viewer, out, p.id * N_FEATURES);
  return out;
}
