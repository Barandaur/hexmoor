import type { DevCard, PortKind, Resource, TerrainKind } from '../engine/types';

/**
 * A theme pack: everything presentational. Swap a theme to reskin the game
 * without touching rules. Asset URLs are optional; without them the UI draws vector art.
 */
export interface Theme {
  id: string;
  title: string;
  names: {
    resources: Record<Resource, string>;
    terrain: Record<TerrainKind, string>;
    dev: Record<DevCard, string>;
    robber: string;
    longestRoad: string;
    largestArmy: string;
    settlement: string;
    city: string;
    road: string;
  };
  icons: Record<Resource, string>;
  colors: {
    terrain: Record<TerrainKind, string>;
    sea: string;
    background: string;
    panel: string;
    text: string;
    accent: string;
    players: string[];
  };
  /** Optional per-terrain tile images (URL or data URI). */
  tileImages?: Partial<Record<TerrainKind, string>>;
  /** Background music: a URL to a loop, or `procedural:<style>` for the built-in generated soundtrack. */
  music?: string;
  sfx?: Partial<Record<'roll' | 'build' | 'steal' | 'win', string>>;
  fontFamily: string;
}

export const DEFAULT_THEME: Theme = {
  id: 'hexmoor',
  title: 'Hexmoor',
  names: {
    resources: { wood: 'Timber', brick: 'Clay', wool: 'Fleece', grain: 'Wheat', ore: 'Stone' },
    terrain: { wood: 'Woods', brick: 'Clay pits', wool: 'Meadow', grain: 'Farmland', ore: 'Quarry', desert: 'Dunes' },
    dev: {
      knight: 'Warden',
      victoryPoint: 'Monument',
      roadBuilding: 'Surveyors',
      yearOfPlenty: 'Bounty',
      monopoly: 'Embargo',
    },
    robber: 'Fog',
    longestRoad: 'Longest Trail',
    largestArmy: 'Strongest Watch',
    settlement: 'Hamlet',
    city: 'Town',
    road: 'Trail',
  },
  icons: { wood: '🪵', brick: '🧱', wool: '🐑', grain: '🌾', ore: '🪨' },
  colors: {
    terrain: {
      wood: '#2f6b3f',
      brick: '#b5593a',
      wool: '#8cc265',
      grain: '#e2bf4e',
      ore: '#7d8792',
      desert: '#d8c79a',
    },
    sea: '#1d4f6e',
    background: '#0f2230',
    panel: '#16303f',
    text: '#f1ead8',
    accent: '#e6a83a',
    players: ['#e45b5b', '#4f8fe6', '#f2f2f2', '#f0a03a', '#9b6be0', '#4cc39a'],
  },
  music: 'procedural:hexmoor',
  fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
};

/** A second theme to show reskinning: same rules, different names and palette. */
export const NIGHT_THEME: Theme = {
  ...DEFAULT_THEME,
  id: 'starfall',
  title: 'Starfall Reach',
  names: {
    ...DEFAULT_THEME.names,
    resources: { wood: 'Lumen', brick: 'Ember', wool: 'Silk', grain: 'Dew', ore: 'Iron' },
    terrain: { wood: 'Glowwood', brick: 'Ember fields', wool: 'Silk moor', grain: 'Dew terraces', ore: 'Iron spires', desert: 'Void' },
    robber: 'Eclipse',
  },
  music: 'procedural:starfall',
  icons: { wood: '✨', brick: '🔥', wool: '🕸️', grain: '💧', ore: '⚙️' },
  colors: {
    ...DEFAULT_THEME.colors,
    terrain: { wood: '#3c6e71', brick: '#c2410c', wool: '#a78bfa', grain: '#38bdf8', ore: '#94a3b8', desert: '#1e1b2e' },
    sea: '#0b1026',
    background: '#05060f',
    panel: '#141a33',
    accent: '#a78bfa',
  },
};

export const THEMES: Theme[] = [DEFAULT_THEME, NIGHT_THEME];

export function portLabel(t: Theme, k: PortKind, generic: number, specific: number): string {
  return k === 'generic' ? `${generic}:1` : `${specific}:1 ${t.icons[k]}`;
}
