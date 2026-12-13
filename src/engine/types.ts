export const RESOURCES = ['wood', 'brick', 'wool', 'grain', 'ore'] as const;
export type Resource = (typeof RESOURCES)[number];
export type TerrainKind = Resource | 'desert';
export type ResourceBag = Record<Resource, number>;

export const DEV_CARDS = ['knight', 'victoryPoint', 'roadBuilding', 'yearOfPlenty', 'monopoly'] as const;
export type DevCard = (typeof DEV_CARDS)[number];

export type PlayerId = number;

export interface Hex {
  id: number;
  q: number;
  r: number;
  terrain: TerrainKind;
  token: number | null;
  vertices: number[]; // 6 vertex ids
  /** Pixel centre for rendering, unit hex size 1, pointy-top. */
  x: number;
  y: number;
}

export interface Vertex {
  id: number;
  x: number;
  y: number;
  hexes: number[];
  edges: number[];
  neighbors: number[];
  port: PortKind | null;
}

export interface Edge {
  id: number;
  a: number;
  b: number;
  hexes: number[];
}

export type PortKind = 'generic' | Resource;

export interface Port {
  kind: PortKind;
  edge: number;
}

export interface Board {
  hexes: Hex[];
  vertices: Vertex[];
  edges: Edge[];
  ports: Port[];
}

export interface Building {
  owner: PlayerId;
  kind: 'settlement' | 'city';
}

export interface DevCardHeld {
  card: DevCard;
  boughtTurn: number;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  isBot: boolean;
  hand: ResourceBag;
  devCards: DevCardHeld[];
  playedKnights: number;
  piecesLeft: { road: number; settlement: number; city: number };
}

export type Phase =
  | 'setupSettlement'
  | 'setupRoad'
  | 'roll'
  | 'discard'
  | 'moveRobber'
  | 'steal'
  | 'main'
  | 'roadBuilding'
  | 'tradeResponse'
  | 'tradeChoose'
  | 'gameOver';

export type TradeResponse =
  | { kind: 'pending' }
  | { kind: 'accept' }
  | { kind: 'reject'; auto?: boolean }
  /** A counter-proposal, expressed from the proposer's side: what the proposer would give and get. */
  | { kind: 'counter'; give: ResourceBag; get: ResourceBag };

/** A public offer: every other player answers, then the proposer picks a partner or cancels. */
export interface TradeOffer {
  from: PlayerId;
  give: ResourceBag; // what `from` gives
  get: ResourceBag; // what `from` receives
  order: PlayerId[];
  responses: Record<number, TradeResponse>;
}

export interface GameState {
  config: import('./config').RulesConfig;
  seed: number;
  rng: number;
  board: Board;
  players: PlayerState[];
  buildings: Record<number, Building>; // vertex id -> building
  roads: Record<number, PlayerId>; // edge id -> owner
  robberHex: number;
  bank: ResourceBag;
  devDeck: DevCard[];
  phase: Phase;
  current: PlayerId;
  turn: number; // increments every endTurn (and per setup placement)
  setupOrder: PlayerId[];
  setupIndex: number;
  lastSetupSettlement: number | null;
  hasRolled: boolean;
  devPlayedThisTurn: boolean;
  pendingDiscards: Record<number, number>; // player -> count still to discard
  freeRoads: number;
  pendingTrade: TradeOffer | null;
  tradeOffersThisTurn: number;
  longestRoadOwner: PlayerId | null;
  largestArmyOwner: PlayerId | null;
  winner: PlayerId | null;
  lastRoll: [number, number] | null;
  /** Players the robber's current placement can steal from. */
  stealCandidates: PlayerId[];
  /** Public card counting: what each player can know about every hand (see engine/belief.ts). */
  beliefs: number[][];
}

export type Action =
  | { type: 'placeSetupSettlement'; player: PlayerId; vertex: number }
  | { type: 'placeSetupRoad'; player: PlayerId; edge: number }
  | { type: 'roll'; player: PlayerId }
  | { type: 'discard'; player: PlayerId; cards: ResourceBag }
  | { type: 'moveRobber'; player: PlayerId; hex: number }
  | { type: 'steal'; player: PlayerId; victim: PlayerId | null }
  | { type: 'buildRoad'; player: PlayerId; edge: number }
  | { type: 'buildSettlement'; player: PlayerId; vertex: number }
  | { type: 'buildCity'; player: PlayerId; vertex: number }
  | { type: 'buyDev'; player: PlayerId }
  | { type: 'playKnight'; player: PlayerId }
  | { type: 'playRoadBuilding'; player: PlayerId }
  | { type: 'playYearOfPlenty'; player: PlayerId; resources: [Resource, Resource] }
  | { type: 'playMonopoly'; player: PlayerId; resource: Resource }
  | { type: 'bankTrade'; player: PlayerId; give: Resource; get: Resource }
  | { type: 'offerTrade'; player: PlayerId; give: ResourceBag; get: ResourceBag }
  | { type: 'respondTrade'; player: PlayerId; accept: boolean }
  | { type: 'counterTrade'; player: PlayerId; give: ResourceBag; get: ResourceBag }
  | { type: 'confirmTrade'; player: PlayerId; with: PlayerId }
  | { type: 'acceptCounter'; player: PlayerId; from: PlayerId }
  | { type: 'cancelTrade'; player: PlayerId }
  | { type: 'endTurn'; player: PlayerId };

export type GameEvent =
  | { type: 'rolled'; player: PlayerId; dice: [number, number]; total: number }
  | { type: 'produced'; player: PlayerId; vertex: number; hex: number; resource: Resource; amount: number }
  | { type: 'blocked'; hex: number; player: PlayerId; resource: Resource; amount: number }
  | { type: 'bankShort'; resource: Resource }
  | { type: 'stole'; thief: PlayerId; victim: PlayerId; resource: Resource }
  | { type: 'discarded'; player: PlayerId; cards: ResourceBag }
  | { type: 'built'; player: PlayerId; kind: 'road' | 'settlement' | 'city'; at: number }
  | { type: 'boughtDev'; player: PlayerId; card: DevCard }
  | { type: 'playedDev'; player: PlayerId; card: DevCard }
  | { type: 'monopolized'; player: PlayerId; resource: Resource; amount: number }
  | { type: 'traded'; from: PlayerId; to: PlayerId | 'bank'; give: ResourceBag; get: ResourceBag }
  | { type: 'tradeOffered'; from: PlayerId; give: ResourceBag; get: ResourceBag }
  | { type: 'tradeAnswered'; from: PlayerId; by: PlayerId; response: TradeResponse }
  | { type: 'tradeRejected'; from: PlayerId }
  | { type: 'longestRoad'; player: PlayerId | null; length: number }
  | { type: 'largestArmy'; player: PlayerId | null; knights: number }
  | { type: 'robberMoved'; player: PlayerId; hex: number }
  | { type: 'won'; player: PlayerId; vp: number }
  | { type: 'turnStarted'; player: PlayerId; turn: number };

export function emptyBag(): ResourceBag {
  return { wood: 0, brick: 0, wool: 0, grain: 0, ore: 0 };
}

export function bagTotal(b: ResourceBag): number {
  return b.wood + b.brick + b.wool + b.grain + b.ore;
}

export function bagOf(partial: Partial<ResourceBag>): ResourceBag {
  return { ...emptyBag(), ...partial };
}
