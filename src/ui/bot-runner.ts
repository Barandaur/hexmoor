import type { Bot } from '../bots/types';
import type { Action, GameState, PlayerId } from '../engine/types';

const WORKER_KINDS = new Set(['easy', 'hard', 'learned', 'evolved', 'raw']);

class BotRunner {
  private w: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, (a: Action | null) => void>();

  constructor() {
    if (typeof Worker === 'undefined') return;
    try {
      this.w = new Worker(new URL('../bots/bot-worker.ts', import.meta.url), { type: 'module' });
      this.w.onmessage = (e: MessageEvent<{ id: number; action?: Action }>) => {
        this.pending.get(e.data.id)?.(e.data.action ?? null);
        this.pending.delete(e.data.id);
      };
      this.w.onerror = () => this.fail();
    } catch {
      this.w = null;
    }
  }

  private fail() {
    this.w?.terminate();
    this.w = null;
    for (const r of this.pending.values()) r(null);
    this.pending.clear();
  }

  async choose(bot: Bot, key: string, s: GameState, p: PlayerId): Promise<Action> {
    if (this.w && WORKER_KINDS.has(bot.id)) {
      const id = ++this.seq;
      const a = await new Promise<Action | null>((r) => {
        this.pending.set(id, r);
        try {
          this.w!.postMessage({ id, key, kind: bot.id, state: s, p });
        } catch {
          this.pending.delete(id);
          r(null);
        }
      });
      if (a) return a;
    }
    return bot.chooseAction(s, p);
  }
}

export const botRunner = new BotRunner();
