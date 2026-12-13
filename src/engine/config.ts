import type { DevCard, Resource, ResourceBag, TerrainKind, PortKind } from './types';

/**
 * Everything that defines the rules of a game. Swap or tweak a preset to make variants:
 * board size, tile mix, number tokens, yields per tile, costs, deck, VP target.
 */
export interface RulesConfig {
  id: string;
  label: string;
  /** Hex radius of the land board (2 => 19 hexes). */
  boardRadius: number;
  /** How many land tiles of each terrain. Total must equal the hex count of the radius. */
  terrainCounts: Record<TerrainKind, number>;
  /** Number tokens to distribute over non-desert tiles. Length must equal non-desert count. */
  numberTokens: number[];
  /** Resource units a tile yields per matching roll, per settlement (cities yield twice this). */
  yieldPerTile: Record<Resource, number>;
  /** Forbid 6 and 8 tokens from touching each other. */
  separateHotNumbers: boolean;
  ports: PortKind[];
  costs: { road: ResourceBag; settlement: ResourceBag; city: ResourceBag; dev: ResourceBag };
  pieces: { road: number; settlement: number; city: number };
  devDeck: Record<DevCard, number>;
  bankPerResource: number;
  vpToWin: number;
  discardLimit: number;
  longestRoadMin: number;
  largestArmyMin: number;
  bankRate: number;
  genericPortRate: number;
  specificPortRate: number;
  playerCount: number;
  /**
   * Changes that apply only at a given table size, merged over the rest by rulesForPlayers().
   * This is where special two-player rules go: plain numbers (VP target, discard limit, deck)
   * work as soon as they are listed here; rules that change play need a flag here and a branch
   * in engine/game.ts that reads it.
   */
  byPlayerCount?: Partial<Record<number, Partial<Omit<RulesConfig, 'byPlayerCount' | 'playerCount'>>>>;
}

const bag = (p: Partial<ResourceBag>): ResourceBag => ({ wood: 0, brick: 0, wool: 0, grain: 0, ore: 0, ...p });

/** The classic base-game rule set, 4 players. */
export const STANDARD_RULES: RulesConfig = {
  id: 'standard-4p',
  label: 'Standard',
  boardRadius: 2,
  terrainCounts: { wood: 4, brick: 3, wool: 4, grain: 4, ore: 3, desert: 1 },
  numberTokens: [2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12],
  yieldPerTile: { wood: 1, brick: 1, wool: 1, grain: 1, ore: 1 },
  separateHotNumbers: true,
  ports: ['generic', 'generic', 'generic', 'generic', 'wood', 'brick', 'wool', 'grain', 'ore'],
  costs: {
    road: bag({ wood: 1, brick: 1 }),
    settlement: bag({ wood: 1, brick: 1, wool: 1, grain: 1 }),
    city: bag({ grain: 2, ore: 3 }),
    dev: bag({ wool: 1, grain: 1, ore: 1 }),
  },
  pieces: { road: 15, settlement: 5, city: 4 },
  devDeck: { knight: 14, victoryPoint: 5, roadBuilding: 2, yearOfPlenty: 2, monopoly: 2 },
  bankPerResource: 19,
  vpToWin: 10,
  discardLimit: 7,
  longestRoadMin: 5,
  largestArmyMin: 3,
  bankRate: 4,
  genericPortRate: 3,
  specificPortRate: 2,
  playerCount: 4,
};

/** A deliberately weird variant to prove the config is the single source of truth. */
export const BIG_ISLAND_RULES: RulesConfig = {
  ...STANDARD_RULES,
  id: 'big-island',
  label: 'Big island (37 hexes, ore-rich)',
  boardRadius: 3,
  terrainCounts: { wood: 7, brick: 6, wool: 7, grain: 7, ore: 8, desert: 2 },
  numberTokens: [
    2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5, 5, 6, 6, 6, 8, 8, 8, 9, 9, 9, 9, 10, 10, 10, 11, 11, 11, 12, 12, 4, 10, 3, 11, 5,
  ],
  ports: ['generic', 'generic', 'generic', 'generic', 'generic', 'wood', 'brick', 'wool', 'grain', 'ore', 'ore'],
  vpToWin: 12,
};

/** A preset set up for `n` players, with any table-size changes it defines applied. */
export function rulesForPlayers(base: RulesConfig, n: number): RulesConfig {
  return { ...base, ...(base.byPlayerCount?.[n] ?? {}), playerCount: n };
}

export const PLAYER_COUNTS = [2, 3, 4] as const;

export const RULE_PRESETS: RulesConfig[] = [STANDARD_RULES, BIG_ISLAND_RULES];

export function hexCountForRadius(r: number): number {
  return 3 * r * (r + 1) + 1;
}

export function validateRules(c: RulesConfig): string[] {
  const errs: string[] = [];
  const total = Object.values(c.terrainCounts).reduce((a, b) => a + b, 0);
  if (total !== hexCountForRadius(c.boardRadius))
    errs.push(`terrain total ${total} != hex count ${hexCountForRadius(c.boardRadius)}`);
  const land = total - c.terrainCounts.desert;
  if (c.numberTokens.length !== land) errs.push(`numberTokens ${c.numberTokens.length} != producing tiles ${land}`);
  if (c.numberTokens.some((n) => n < 2 || n > 12 || n === 7)) errs.push('numberTokens must be in 2..12 and not 7');
  if (c.playerCount < 2 || c.playerCount > 6) errs.push('playerCount must be 2..6');
  return errs;
}
