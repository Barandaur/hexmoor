import type { Action, GameState, PlayerId } from '../engine/types';

/**
 * A bot picks the next action for `player` when it is that player's move.
 * Implement this interface to add personalities, search bots or learned policies.
 */
export interface Bot {
  id: string;
  label: string;
  chooseAction(state: GameState, player: PlayerId): Action;
}
