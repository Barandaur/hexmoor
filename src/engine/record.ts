import type { RulesConfig } from './config';
import { applyAction, cloneState, createGame, IllegalAction, type PlayerSpec } from './game';
import type { Action, GameEvent, GameState } from './types';

/** Full state at a point in the game. Lets a game survive rule changes that make older moves unreplayable. */
export interface Checkpoint {
  index: number;
  state: GameState;
}

/** A complete, replayable game: the seed, rules and players plus every action taken. */
export interface GameRecord {
  version: 1;
  id: string;
  startedAt: string;
  seed: number;
  rules: RulesConfig;
  players: PlayerSpec[];
  /** Seat that places and plays first; absent in records made before it was randomised. */
  first?: number;
  actions: Action[];
  /** State after `snapshot.index` actions; resume loads this instead of replaying. */
  snapshot?: Checkpoint;
  checkpoints?: Checkpoint[];
}

export interface ReplayStep {
  index: number;
  action: Action | null;
  events: GameEvent[];
  before: GameState;
  after: GameState;
  /** True when the state around this action could not be reconstructed (rules changed mid-game). */
  unknown?: boolean;
}

export function newRecord(seed: number, players: PlayerSpec[], rules: RulesConfig, first?: number): GameRecord {
  return {
    version: 1,
    id: `${Date.now().toString(36)}-${seed.toString(36)}`,
    startedAt: new Date().toISOString(),
    seed,
    rules,
    players,
    ...(first ? { first } : {}),
    actions: [],
  };
}

export interface ReplayResult {
  steps: ReplayStep[];
  /** Number of actions whose states had to be skipped because they no longer replay. */
  unknown: number;
  /** True when replay reached the end of the record with a known state. */
  complete: boolean;
}

/**
 * Re-runs a record from its seed. When an action no longer replays under the current rules,
 * jumps to the next checkpoint or snapshot; steps in between are marked unknown.
 */
export function replayRecord(rec: GameRecord): ReplayResult {
  let s = createGame(rec.seed, rec.players, rec.rules, rec.first ?? 0);
  const anchors = [...(rec.checkpoints ?? []), ...(rec.snapshot ? [rec.snapshot] : [])].sort((x, y) => x.index - y.index);
  const steps: ReplayStep[] = [];
  let unknown = 0;
  let skipping = false;
  for (let i = 0; i < rec.actions.length; i++) {
    const anchor = anchors.find((c) => c.index === i);
    if (anchor && skipping) {
      s = cloneState(anchor.state);
      skipping = false;
    }
    if (skipping) {
      steps.push({ index: i, action: rec.actions[i], events: [], before: s, after: s, unknown: true });
      unknown++;
      continue;
    }
    try {
      const before = s;
      const r = applyAction(s, rec.actions[i]);
      s = r.state;
      steps.push({ index: i, action: rec.actions[i], events: r.events, before, after: s });
    } catch (e) {
      if (!(e instanceof IllegalAction)) throw e;
      if (!anchors.some((c) => c.index > i)) return { steps, unknown: unknown + rec.actions.length - i, complete: false };
      skipping = true;
      steps.push({ index: i, action: rec.actions[i], events: [], before: s, after: s, unknown: true });
      unknown++;
    }
  }
  const end = anchors.find((c) => c.index === rec.actions.length);
  if (skipping && end) {
    const last = steps[steps.length - 1];
    if (last) last.after = cloneState(end.state);
    skipping = false;
  }
  return { steps, unknown, complete: !skipping };
}

export function replay(rec: GameRecord): ReplayStep[] {
  return replayRecord(rec).steps;
}

export function finalState(rec: GameRecord): GameState {
  if (rec.snapshot && rec.snapshot.index === rec.actions.length) return cloneState(rec.snapshot.state);
  const { steps } = replayRecord(rec);
  return steps.length ? steps[steps.length - 1].after : createGame(rec.seed, rec.players, rec.rules, rec.first ?? 0);
}
