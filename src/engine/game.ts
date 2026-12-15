import type { RulesConfig } from './config';
import { STANDARD_RULES, validateRules } from './config';
import { generateBoard } from './board';
import { Rng } from './rng';
import { initBeliefs, updateBeliefs } from './belief';
import {
  type Action,
  type DevCard,
  type GameEvent,
  type GameState,
  type PlayerId,
  type PlayerState,
  type Resource,
  type ResourceBag,
  type TradeResponse,
  RESOURCES,
  bagTotal,
  emptyBag,
} from './types';

export interface PlayerSpec {
  name: string;
  isBot: boolean;
  bot?: string;
  color?: string;
}

export function createGame(seed: number, players: PlayerSpec[], config: RulesConfig = STANDARD_RULES, first = 0): GameState {
  const errs = validateRules(config);
  if (errs.length) throw new Error('Invalid rules: ' + errs.join('; '));
  const rng = new Rng(seed >>> 0);
  const board = generateBoard(config, rng);
  const devDeck: DevCard[] = [];
  for (const [card, n] of Object.entries(config.devDeck) as [DevCard, number][])
    for (let i = 0; i < n; i++) devDeck.push(card);
  rng.shuffle(devDeck);
  const n = players.length;
  const seats = [...Array(n).keys()].map((i) => (first + i) % n);
  const setupOrder = [...seats, ...[...seats].reverse()];
  const bank = emptyBag();
  for (const r of RESOURCES) bank[r] = config.bankPerResource;
  const robberHex = board.hexes.find((h) => h.terrain === 'desert')?.id ?? 0;
  return {
    config,
    seed,
    rng: rng.state,
    board,
    players: players.map(
      (p, id): PlayerState => ({
        id,
        name: p.name,
        isBot: p.isBot,
        hand: emptyBag(),
        devCards: [],
        playedKnights: 0,
        piecesLeft: { ...config.pieces },
      }),
    ),
    buildings: {},
    roads: {},
    robberHex,
    bank,
    devDeck,
    phase: 'setupSettlement',
    current: setupOrder[0],
    turn: 0,
    setupOrder,
    setupIndex: 0,
    lastSetupSettlement: null,
    hasRolled: false,
    devPlayedThisTurn: false,
    pendingDiscards: {},
    freeRoads: 0,
    pendingTrade: null,
    tradeOffersThisTurn: 0,
    longestRoadOwner: null,
    largestArmyOwner: null,
    winner: null,
    lastRoll: null,
    stealCandidates: [],
    beliefs: initBeliefs(n),
  };
}

/** Cheap clone: the board and config are immutable and shared. */
export function cloneState(s: GameState): GameState {
  const buildings: GameState['buildings'] = {};
  for (const k in s.buildings) buildings[k] = { ...s.buildings[k] };
  return {
    ...s,
    players: s.players.map((p) => ({
      ...p,
      hand: { ...p.hand },
      devCards: p.devCards.map((d) => ({ ...d })),
      piecesLeft: { ...p.piecesLeft },
    })),
    buildings,
    roads: { ...s.roads },
    bank: { ...s.bank },
    devDeck: [...s.devDeck],
    setupOrder: s.setupOrder,
    pendingDiscards: { ...s.pendingDiscards },
    pendingTrade: s.pendingTrade
      ? {
          ...s.pendingTrade,
          give: { ...s.pendingTrade.give },
          get: { ...s.pendingTrade.get },
          responses: { ...s.pendingTrade.responses },
        }
      : null,
    lastRoll: s.lastRoll ? [s.lastRoll[0], s.lastRoll[1]] : null,
    stealCandidates: [...s.stealCandidates],
  };
}

// ---------------------------------------------------------------- queries

/** The single player who must act next. */
export function actor(s: GameState): PlayerId {
  if (s.phase === 'discard') {
    const ids = Object.keys(s.pendingDiscards).map(Number).sort((a, b) => a - b);
    return ids[0];
  }
  if (s.phase === 'tradeResponse' && s.pendingTrade) {
    const t = s.pendingTrade;
    return t.order.find((p) => t.responses[p].kind === 'pending') ?? t.from;
  }
  return s.current;
}

export function hasBag(hand: ResourceBag, cost: ResourceBag): boolean {
  return RESOURCES.every((r) => hand[r] >= cost[r]);
}

function sub(a: ResourceBag, b: ResourceBag) {
  for (const r of RESOURCES) a[r] -= b[r];
}
function add(a: ResourceBag, b: ResourceBag) {
  for (const r of RESOURCES) a[r] += b[r];
}

export function vertexFree(s: GameState, v: number): boolean {
  if (s.buildings[v]) return false;
  return s.board.vertices[v].neighbors.every((n) => !s.buildings[n]);
}

function edgeTouchesPlayer(s: GameState, e: number, p: PlayerId): boolean {
  const edge = s.board.edges[e];
  for (const v of [edge.a, edge.b]) {
    const b = s.buildings[v];
    if (b && b.owner === p) return true;
    if (b && b.owner !== p) continue; // opponent building blocks extension through this vertex
    if (s.board.vertices[v].edges.some((oe) => oe !== e && s.roads[oe] === p)) return true;
  }
  return false;
}

export function canPlaceRoad(s: GameState, e: number, p: PlayerId): boolean {
  return s.roads[e] === undefined && edgeTouchesPlayer(s, e, p);
}

export function canPlaceSettlement(s: GameState, v: number, p: PlayerId): boolean {
  return vertexFree(s, v) && s.board.vertices[v].edges.some((e) => s.roads[e] === p);
}

export function tradeRate(s: GameState, p: PlayerId, r: Resource): number {
  let rate = s.config.bankRate;
  for (const vid in s.buildings) {
    if (s.buildings[vid].owner !== p) continue;
    const port = s.board.vertices[+vid].port;
    if (port === r) rate = Math.min(rate, s.config.specificPortRate);
    else if (port === 'generic') rate = Math.min(rate, s.config.genericPortRate);
  }
  return rate;
}

export function longestRoadLength(s: GameState, p: PlayerId): number {
  const mine = Object.keys(s.roads)
    .map(Number)
    .filter((e) => s.roads[e] === p);
  if (!mine.length) return 0;
  const used = new Set<number>();
  let best = 0;
  const blocked = (v: number) => {
    const b = s.buildings[v];
    return !!b && b.owner !== p;
  };
  const dfs = (v: number, len: number) => {
    best = Math.max(best, len);
    if (blocked(v) && len > 0) return;
    for (const e of s.board.vertices[v].edges) {
      if (s.roads[e] !== p || used.has(e)) continue;
      used.add(e);
      const edge = s.board.edges[e];
      dfs(edge.a === v ? edge.b : edge.a, len + 1);
      used.delete(e);
    }
  };
  for (const e of mine) {
    const edge = s.board.edges[e];
    dfs(edge.a, 0);
    dfs(edge.b, 0);
  }
  return best;
}

export function publicVP(s: GameState, p: PlayerId): number {
  let vp = 0;
  for (const vid in s.buildings) {
    const b = s.buildings[vid];
    if (b.owner === p) vp += b.kind === 'city' ? 2 : 1;
  }
  if (s.longestRoadOwner === p) vp += 2;
  if (s.largestArmyOwner === p) vp += 2;
  return vp;
}

export function totalVP(s: GameState, p: PlayerId): number {
  return publicVP(s, p) + s.players[p].devCards.filter((d) => d.card === 'victoryPoint').length;
}

function playableDev(s: GameState, p: PlayerId, card: DevCard): boolean {
  if (s.devPlayedThisTurn || p !== s.current) return false;
  if (s.phase !== 'main' && s.phase !== 'roll') return false;
  return s.players[p].devCards.some((d) => d.card === card && d.boughtTurn < s.turn);
}

/** Every distinct way to discard `count` cards from `hand`. */
export function discardOptions(hand: ResourceBag, count: number): ResourceBag[] {
  const out: ResourceBag[] = [];
  const cur = emptyBag();
  const rec = (i: number, left: number) => {
    if (i === RESOURCES.length) {
      if (left === 0) out.push({ ...cur });
      return;
    }
    const r = RESOURCES[i];
    for (let k = Math.min(hand[r], left); k >= 0; k--) {
      cur[r] = k;
      rec(i + 1, left - k);
    }
    cur[r] = 0;
  };
  rec(0, count);
  return out;
}

/**
 * All legal actions for the acting player, except free-form `offerTrade` (validated on apply).
 * Discards are enumerated fully; callers wanting fewer can use `discardOptions` directly.
 */
export function legalActions(s: GameState): Action[] {
  const p = actor(s);
  const out: Action[] = [];
  const me = s.players[p];
  switch (s.phase) {
    case 'gameOver':
      return [];
    case 'setupSettlement':
      for (const v of s.board.vertices) if (vertexFree(s, v.id)) out.push({ type: 'placeSetupSettlement', player: p, vertex: v.id });
      return out;
    case 'setupRoad':
      for (const e of s.board.vertices[s.lastSetupSettlement!].edges)
        if (s.roads[e] === undefined) out.push({ type: 'placeSetupRoad', player: p, edge: e });
      return out;
    case 'discard':
      for (const cards of discardOptions(me.hand, s.pendingDiscards[p])) out.push({ type: 'discard', player: p, cards });
      return out;
    case 'moveRobber':
      for (const h of s.board.hexes) if (h.id !== s.robberHex) out.push({ type: 'moveRobber', player: p, hex: h.id });
      return out;
    case 'steal':
      for (const v of s.stealCandidates) out.push({ type: 'steal', player: p, victim: v });
      if (!s.stealCandidates.length) out.push({ type: 'steal', player: p, victim: null });
      return out;
    case 'roadBuilding':
      for (const e of s.board.edges) if (canPlaceRoad(s, e.id, p)) out.push({ type: 'buildRoad', player: p, edge: e.id });
      return out;
    case 'tradeResponse':
      out.push({ type: 'respondTrade', player: p, accept: false });
      if (hasBag(me.hand, s.pendingTrade!.get)) out.push({ type: 'respondTrade', player: p, accept: true });
      return out;
    case 'tradeChoose': {
      const t = s.pendingTrade!;
      out.push({ type: 'cancelTrade', player: p });
      for (const o of t.order) {
        const r = t.responses[o];
        if (r.kind === 'accept') out.push({ type: 'confirmTrade', player: p, with: o });
        if (r.kind === 'counter' && hasBag(me.hand, r.give)) out.push({ type: 'acceptCounter', player: p, from: o });
      }
      return out;
    }
    case 'roll':
      out.push({ type: 'roll', player: p });
      break;
    case 'main':
      out.push({ type: 'endTurn', player: p });
      if (me.piecesLeft.road > 0 && hasBag(me.hand, s.config.costs.road))
        for (const e of s.board.edges) if (canPlaceRoad(s, e.id, p)) out.push({ type: 'buildRoad', player: p, edge: e.id });
      if (me.piecesLeft.settlement > 0 && hasBag(me.hand, s.config.costs.settlement))
        for (const v of s.board.vertices)
          if (canPlaceSettlement(s, v.id, p)) out.push({ type: 'buildSettlement', player: p, vertex: v.id });
      if (me.piecesLeft.city > 0 && hasBag(me.hand, s.config.costs.city))
        for (const vid in s.buildings) {
          const b = s.buildings[vid];
          if (b.owner === p && b.kind === 'settlement') out.push({ type: 'buildCity', player: p, vertex: +vid });
        }
      if (s.devDeck.length && hasBag(me.hand, s.config.costs.dev)) out.push({ type: 'buyDev', player: p });
      for (const give of RESOURCES) {
        const rate = tradeRate(s, p, give);
        if (me.hand[give] < rate) continue;
        for (const get of RESOURCES) if (get !== give && s.bank[get] > 0) out.push({ type: 'bankTrade', player: p, give, get });
      }
      break;
  }
  // Dev cards in roll or main phase.
  if (playableDev(s, p, 'knight')) out.push({ type: 'playKnight', player: p });
  if (playableDev(s, p, 'roadBuilding') && me.piecesLeft.road > 0) out.push({ type: 'playRoadBuilding', player: p });
  if (playableDev(s, p, 'monopoly')) for (const r of RESOURCES) out.push({ type: 'playMonopoly', player: p, resource: r });
  if (playableDev(s, p, 'yearOfPlenty'))
    for (let i = 0; i < RESOURCES.length; i++)
      for (let j = i; j < RESOURCES.length; j++) {
        const a = RESOURCES[i];
        const b = RESOURCES[j];
        if (s.bank[a] >= (a === b ? 2 : 1) && s.bank[b] >= 1)
          out.push({ type: 'playYearOfPlenty', player: p, resources: [a, b] });
      }
  return out;
}

// ---------------------------------------------------------------- apply

export class IllegalAction extends Error {}

export interface ApplyResult {
  state: GameState;
  events: GameEvent[];
}

export function applyAction(prev: GameState, a: Action): ApplyResult {
  if (prev.phase === 'gameOver') throw new IllegalAction('game is over');
  if (a.player !== actor(prev)) throw new IllegalAction(`not player ${a.player}'s move`);
  const s = cloneState(prev);
  const ev: GameEvent[] = [];
  const rng = new Rng(s.rng);
  const me = s.players[a.player];
  const fail = (msg: string): never => {
    throw new IllegalAction(msg);
  };

  const pay = (cost: ResourceBag) => {
    if (!hasBag(me.hand, cost)) fail('cannot afford');
    sub(me.hand, cost);
    add(s.bank, cost);
  };

  switch (a.type) {
    case 'placeSetupSettlement': {
      if (s.phase !== 'setupSettlement') fail('wrong phase');
      if (!vertexFree(s, a.vertex)) fail('vertex not free');
      s.buildings[a.vertex] = { owner: a.player, kind: 'settlement' };
      me.piecesLeft.settlement--;
      ev.push({ type: 'built', player: a.player, kind: 'settlement', at: a.vertex });
      if (s.setupIndex >= s.players.length) {
        // Second settlement: collect starting resources.
        for (const hid of s.board.vertices[a.vertex].hexes) {
          const h = s.board.hexes[hid];
          if (h.terrain === 'desert' || s.bank[h.terrain] <= 0) continue;
          me.hand[h.terrain]++;
          s.bank[h.terrain]--;
          ev.push({ type: 'produced', player: a.player, vertex: a.vertex, hex: hid, resource: h.terrain, amount: 1 });
        }
      }
      s.lastSetupSettlement = a.vertex;
      s.phase = 'setupRoad';
      break;
    }
    case 'placeSetupRoad': {
      if (s.phase !== 'setupRoad') fail('wrong phase');
      const edge = s.board.edges[a.edge];
      if (!edge || s.roads[a.edge] !== undefined) fail('edge taken');
      if (edge.a !== s.lastSetupSettlement && edge.b !== s.lastSetupSettlement) fail('road must touch new settlement');
      s.roads[a.edge] = a.player;
      me.piecesLeft.road--;
      ev.push({ type: 'built', player: a.player, kind: 'road', at: a.edge });
      s.setupIndex++;
      if (s.setupIndex >= s.setupOrder.length) {
        s.phase = 'roll';
        s.current = s.setupOrder[0];
        s.turn = 1;
        ev.push({ type: 'turnStarted', player: s.current, turn: 1 });
      } else {
        s.current = s.setupOrder[s.setupIndex];
        s.phase = 'setupSettlement';
      }
      s.lastSetupSettlement = null;
      break;
    }
    case 'roll': {
      if (s.phase !== 'roll') fail('wrong phase');
      const d1 = 1 + rng.int(6);
      const d2 = 1 + rng.int(6);
      const total = d1 + d2;
      s.lastRoll = [d1, d2];
      s.hasRolled = true;
      ev.push({ type: 'rolled', player: a.player, dice: [d1, d2], total });
      if (total === 7) {
        for (const p of s.players) {
          const n = bagTotal(p.hand);
          if (n > s.config.discardLimit) s.pendingDiscards[p.id] = Math.floor(n / 2);
        }
        s.phase = Object.keys(s.pendingDiscards).length ? 'discard' : 'moveRobber';
      } else {
        produce(s, total, ev);
        s.phase = 'main';
      }
      break;
    }
    case 'discard': {
      if (s.phase !== 'discard') fail('wrong phase');
      const need = s.pendingDiscards[a.player];
      if (!wholeBag(a.cards) || bagTotal(a.cards) !== need || !hasBag(me.hand, a.cards)) fail(`must discard exactly ${need} cards you hold`);
      sub(me.hand, a.cards);
      add(s.bank, a.cards);
      delete s.pendingDiscards[a.player];
      ev.push({ type: 'discarded', player: a.player, cards: { ...a.cards } });
      if (!Object.keys(s.pendingDiscards).length) s.phase = 'moveRobber';
      break;
    }
    case 'moveRobber': {
      if (s.phase !== 'moveRobber') fail('wrong phase');
      if (a.hex === s.robberHex || !s.board.hexes[a.hex]) fail('robber must move to another hex');
      s.robberHex = a.hex;
      ev.push({ type: 'robberMoved', player: a.player, hex: a.hex });
      const victims = new Set<PlayerId>();
      for (const v of s.board.hexes[a.hex].vertices) {
        const b = s.buildings[v];
        if (b && b.owner !== a.player && bagTotal(s.players[b.owner].hand) > 0) victims.add(b.owner);
      }
      s.stealCandidates = [...victims].sort((x, y) => x - y);
      s.phase = 'steal';
      break;
    }
    case 'steal': {
      if (s.phase !== 'steal') fail('wrong phase');
      if (a.victim === null) {
        if (s.stealCandidates.length) fail('must steal from someone');
      } else {
        if (!s.stealCandidates.includes(a.victim)) fail('invalid victim');
        const vh = s.players[a.victim].hand;
        const pool: Resource[] = [];
        for (const r of RESOURCES) for (let i = 0; i < vh[r]; i++) pool.push(r);
        const r = pool[rng.int(pool.length)];
        vh[r]--;
        me.hand[r]++;
        ev.push({ type: 'stole', thief: a.player, victim: a.victim, resource: r });
      }
      s.stealCandidates = [];
      s.phase = s.hasRolled ? 'main' : 'roll';
      break;
    }
    case 'buildRoad': {
      if (s.phase === 'roadBuilding') {
        if (!canPlaceRoad(s, a.edge, a.player)) fail('cannot place road there');
        s.freeRoads--;
      } else {
        if (s.phase !== 'main') fail('wrong phase');
        if (me.piecesLeft.road <= 0) fail('no roads left');
        if (!canPlaceRoad(s, a.edge, a.player)) fail('cannot place road there');
        pay(s.config.costs.road);
      }
      s.roads[a.edge] = a.player;
      me.piecesLeft.road--;
      ev.push({ type: 'built', player: a.player, kind: 'road', at: a.edge });
      if (s.phase === 'roadBuilding') {
        const more =
          s.freeRoads > 0 && me.piecesLeft.road > 0 && s.board.edges.some((e) => canPlaceRoad(s, e.id, a.player));
        if (!more) {
          s.freeRoads = 0;
          s.phase = s.hasRolled ? 'main' : 'roll';
        }
      }
      break;
    }
    case 'buildSettlement': {
      if (s.phase !== 'main') fail('wrong phase');
      if (me.piecesLeft.settlement <= 0) fail('no settlements left');
      if (!canPlaceSettlement(s, a.vertex, a.player)) fail('cannot place settlement there');
      pay(s.config.costs.settlement);
      s.buildings[a.vertex] = { owner: a.player, kind: 'settlement' };
      me.piecesLeft.settlement--;
      ev.push({ type: 'built', player: a.player, kind: 'settlement', at: a.vertex });
      break;
    }
    case 'buildCity': {
      if (s.phase !== 'main') fail('wrong phase');
      const b = s.buildings[a.vertex];
      if (!b || b.owner !== a.player || b.kind !== 'settlement') fail('need own settlement');
      if (me.piecesLeft.city <= 0) fail('no cities left');
      pay(s.config.costs.city);
      b.kind = 'city';
      me.piecesLeft.city--;
      me.piecesLeft.settlement++;
      ev.push({ type: 'built', player: a.player, kind: 'city', at: a.vertex });
      break;
    }
    case 'buyDev': {
      if (s.phase !== 'main') fail('wrong phase');
      if (!s.devDeck.length) fail('deck empty');
      pay(s.config.costs.dev);
      const card = s.devDeck.pop()!;
      me.devCards.push({ card, boughtTurn: s.turn });
      ev.push({ type: 'boughtDev', player: a.player, card });
      break;
    }
    case 'playKnight':
    case 'playRoadBuilding':
    case 'playYearOfPlenty':
    case 'playMonopoly': {
      const card: DevCard =
        a.type === 'playKnight'
          ? 'knight'
          : a.type === 'playRoadBuilding'
            ? 'roadBuilding'
            : a.type === 'playYearOfPlenty'
              ? 'yearOfPlenty'
              : 'monopoly';
      if (!playableDev(s, a.player, card)) fail(`cannot play ${card} now`);
      const idx = me.devCards.findIndex((d) => d.card === card && d.boughtTurn < s.turn);
      me.devCards.splice(idx, 1);
      s.devPlayedThisTurn = true;
      ev.push({ type: 'playedDev', player: a.player, card });
      if (a.type === 'playKnight') {
        me.playedKnights++;
        updateLargestArmy(s, ev);
        s.phase = 'moveRobber';
      } else if (a.type === 'playRoadBuilding') {
        s.freeRoads = Math.min(2, me.piecesLeft.road);
        s.phase = 'roadBuilding';
        if (!s.board.edges.some((e) => canPlaceRoad(s, e.id, a.player))) {
          s.freeRoads = 0;
          s.phase = s.hasRolled ? 'main' : 'roll';
        }
      } else if (a.type === 'playYearOfPlenty') {
        for (const r of a.resources) {
          if (s.bank[r] <= 0) fail('bank empty');
          s.bank[r]--;
          me.hand[r]++;
        }
      } else {
        let total = 0;
        for (const o of s.players) {
          if (o.id === a.player) continue;
          total += o.hand[a.resource];
          o.hand[a.resource] = 0;
        }
        me.hand[a.resource] += total;
        ev.push({ type: 'monopolized', player: a.player, resource: a.resource, amount: total });
      }
      break;
    }
    case 'bankTrade': {
      if (s.phase !== 'main') fail('wrong phase');
      if (a.give === a.get) fail('same resource');
      const rate = tradeRate(s, a.player, a.give);
      if (me.hand[a.give] < rate) fail('not enough to trade');
      if (s.bank[a.get] <= 0) fail('bank empty');
      me.hand[a.give] -= rate;
      s.bank[a.give] += rate;
      me.hand[a.get]++;
      s.bank[a.get]--;
      const give = emptyBag();
      give[a.give] = rate;
      const get = emptyBag();
      get[a.get] = 1;
      ev.push({ type: 'traded', from: a.player, to: 'bank', give, get });
      break;
    }
    case 'offerTrade': {
      if (s.phase !== 'main') fail('wrong phase');
      if (s.tradeOffersThisTurn >= MAX_OFFERS_PER_TURN) fail('too many offers this turn');
      if (!validTradeShape(a.give, a.get)) fail('a trade must exchange different resources on both sides');
      if (!hasBag(me.hand, a.give)) fail('you do not hold those cards');
      s.tradeOffersThisTurn++;
      const order = s.players.map((_, i) => (a.player + 1 + i) % s.players.length).filter((x) => x !== a.player);
      const responses: Record<number, TradeResponse> = {};
      for (const o of order) responses[o] = { kind: 'pending' };
      s.pendingTrade = { from: a.player, give: { ...a.give }, get: { ...a.get }, order, responses };
      s.phase = 'tradeResponse';
      ev.push({ type: 'tradeOffered', from: a.player, give: { ...a.give }, get: { ...a.get } });
      // Players who cannot supply what is asked decline automatically.
      for (const o of order) {
        if (hasBag(s.players[o].hand, a.get)) continue;
        responses[o] = { kind: 'reject', auto: true };
        ev.push({ type: 'tradeAnswered', from: a.player, by: o, response: responses[o] });
      }
      settleIfAllAnswered(s, ev);
      break;
    }
    case 'respondTrade':
    case 'counterTrade': {
      if (s.phase !== 'tradeResponse' || !s.pendingTrade) fail('no pending trade');
      const t = s.pendingTrade!;
      let response: TradeResponse;
      if (a.type === 'respondTrade') {
        if (a.accept && !hasBag(me.hand, t.get)) fail('you do not hold the cards asked for');
        response = { kind: a.accept ? 'accept' : 'reject' };
      } else {
        if (!validTradeShape(a.give, a.get)) fail('a counter must exchange different resources on both sides');
        if (!hasBag(me.hand, a.get)) fail('you do not hold the cards your counter gives');
        // A responder cannot see the proposer's hand, so a counter may ask for cards the proposer lacks; it just can't be accepted.
        response = { kind: 'counter', give: { ...a.give }, get: { ...a.get } };
      }
      t.responses[a.player] = response;
      ev.push({ type: 'tradeAnswered', from: t.from, by: a.player, response });
      settleIfAllAnswered(s, ev);
      break;
    }
    case 'confirmTrade':
    case 'acceptCounter':
    case 'cancelTrade': {
      if (s.phase !== 'tradeChoose' || !s.pendingTrade) fail('no trade to settle');
      const t = s.pendingTrade!;
      if (a.type !== 'cancelTrade') {
        const partner = a.type === 'confirmTrade' ? a.with : a.from;
        const r = t.responses[partner];
        let give = t.give;
        let get = t.get;
        if (a.type === 'confirmTrade') {
          if (r?.kind !== 'accept') fail('that player did not accept');
        } else {
          if (r?.kind !== 'counter') fail('that player did not counter');
          if (r.kind === 'counter') {
            give = r.give;
            get = r.get;
          }
        }
        const them = s.players[partner];
        if (!hasBag(them.hand, get) || !hasBag(me.hand, give)) fail('cards no longer available');
        sub(me.hand, give);
        add(them.hand, give);
        sub(them.hand, get);
        add(me.hand, get);
        ev.push({ type: 'traded', from: a.player, to: partner, give: { ...give }, get: { ...get } });
      } else ev.push({ type: 'tradeRejected', from: a.player });
      s.pendingTrade = null;
      s.phase = 'main';
      break;
    }
    case 'endTurn': {
      if (s.phase !== 'main') fail('wrong phase');
      s.current = (s.current + 1) % s.players.length;
      s.turn++;
      s.phase = 'roll';
      s.hasRolled = false;
      s.devPlayedThisTurn = false;
      s.tradeOffersThisTurn = 0;
      ev.push({ type: 'turnStarted', player: s.current, turn: s.turn });
      break;
    }
  }

  if (a.type === 'buildRoad' || a.type === 'buildSettlement' || a.type === 'placeSetupRoad' || a.type === 'placeSetupSettlement')
    updateLongestRoad(s, ev);

  s.rng = rng.state;
  updateBeliefs(prev, s, ev);
  // Victory is only claimed on your own turn.
  if (s.phase !== 'gameOver' && s.turn > 0) {
    const vp = totalVP(s, s.current);
    if (vp >= s.config.vpToWin) {
      s.phase = 'gameOver';
      s.winner = s.current;
      ev.push({ type: 'won', player: s.current, vp });
    }
  }
  return { state: s, events: ev };
}

export const MAX_OFFERS_PER_TURN = 3;

function settleIfAllAnswered(s: GameState, ev: GameEvent[]) {
  const t = s.pendingTrade;
  if (!t || t.order.some((o) => t.responses[o].kind === 'pending')) return;
  if (t.order.some((o) => t.responses[o].kind === 'accept' || t.responses[o].kind === 'counter')) {
    s.phase = 'tradeChoose';
    return;
  }
  ev.push({ type: 'tradeRejected', from: t.from });
  s.pendingTrade = null;
  s.phase = 'main';
}

/** Copy of `s` after the dice show `total` (not 7), producing exactly as a roll would. */
export function previewRoll(s: GameState, total: number): GameState {
  const n = cloneState(s);
  produce(n, total, []);
  return n;
}

/** Every count is a whole number of cards, zero or more. */
function wholeBag(b: ResourceBag): boolean {
  return RESOURCES.every((r) => Number.isInteger(b[r]) && b[r] >= 0);
}

function validTradeShape(give: ResourceBag, get: ResourceBag): boolean {
  if (!wholeBag(give) || !wholeBag(get)) return false;
  if (bagTotal(give) === 0 || bagTotal(get) === 0) return false;
  return !RESOURCES.some((r) => give[r] > 0 && get[r] > 0);
}

function produce(s: GameState, total: number, ev: GameEvent[]) {
  // Gather demand per resource first so bank shortages follow the official rule.
  type Grant = { player: PlayerId; vertex: number; hex: number; resource: Resource; amount: number };
  const grants: Grant[] = [];
  for (const h of s.board.hexes) {
    if (h.token !== total || h.terrain === 'desert') continue;
    const res = h.terrain;
    for (const v of h.vertices) {
      const b = s.buildings[v];
      if (!b) continue;
      const amount = (b.kind === 'city' ? 2 : 1) * s.config.yieldPerTile[res];
      if (h.id === s.robberHex) {
        ev.push({ type: 'blocked', hex: h.id, player: b.owner, resource: res, amount });
        continue;
      }
      grants.push({ player: b.owner, vertex: v, hex: h.id, resource: res, amount });
    }
  }
  for (const r of RESOURCES) {
    const gs = grants.filter((g) => g.resource === r);
    if (!gs.length) continue;
    const demand = gs.reduce((x, g) => x + g.amount, 0);
    const recipients = new Set(gs.map((g) => g.player));
    if (demand > s.bank[r]) {
      ev.push({ type: 'bankShort', resource: r });
      if (recipients.size > 1) continue; // nobody gets any
      // Single recipient takes what is left.
      let left = s.bank[r];
      for (const g of gs) {
        const amt = Math.min(left, g.amount);
        left -= amt;
        if (amt > 0) {
          s.players[g.player].hand[r] += amt;
          s.bank[r] -= amt;
          ev.push({ type: 'produced', ...g, amount: amt });
        }
      }
      continue;
    }
    for (const g of gs) {
      s.players[g.player].hand[r] += g.amount;
      s.bank[r] -= g.amount;
      ev.push({ type: 'produced', ...g });
    }
  }
}

function updateLongestRoad(s: GameState, ev: GameEvent[]) {
  const lens = s.players.map((p) => longestRoadLength(s, p.id));
  const max = Math.max(...lens);
  const owner = s.longestRoadOwner;
  let next: PlayerId | null;
  if (owner !== null && lens[owner] === max && max >= s.config.longestRoadMin) next = owner;
  else {
    const top = lens.map((l, i) => (l === max ? i : -1)).filter((i) => i >= 0);
    next = max >= s.config.longestRoadMin && top.length === 1 ? top[0] : null;
  }
  if (next !== owner) {
    s.longestRoadOwner = next;
    ev.push({ type: 'longestRoad', player: next, length: next === null ? 0 : lens[next] });
  }
}

function updateLargestArmy(s: GameState, ev: GameEvent[]) {
  const me = s.players[s.current];
  const owner = s.largestArmyOwner;
  if (me.playedKnights < s.config.largestArmyMin || owner === me.id) return;
  if (owner === null || me.playedKnights > s.players[owner].playedKnights) {
    s.largestArmyOwner = me.id;
    ev.push({ type: 'largestArmy', player: me.id, knights: me.playedKnights });
  }
}
