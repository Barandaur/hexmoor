import type { GameState, PlayerId } from '../engine/types';
import { makeBot } from './learned';
import type { Bot } from './types';

const bots = new Map<string, Bot>();

self.onmessage = (e: MessageEvent<{ id: number; key: string; kind: string; state: GameState; p: PlayerId }>) => {
  const { id, key, kind, state, p } = e.data;
  try {
    let b = bots.get(key);
    if (!b) bots.set(key, (b = makeBot(kind)));
    postMessage({ id, action: b.chooseAction(state, p) });
  } catch (err) {
    postMessage({ id, error: String(err) });
  }
};
