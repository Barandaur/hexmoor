import type { GameRecord } from '../engine/record';
import type { GameState } from '../engine/types';
import { SELF_TAUGHT_GRADER, type MistakeCategory, type ReviewSummary } from '../analysis/review';

/** What we keep per finished game for long-term learning. Full records are kept too, for replays. */
export interface GameSummary {
  id: string;
  finishedAt: string;
  rulesId: string;
  seed: number;
  won: boolean;
  winnerName: string;
  myVP: number;
  turns: number;
  /** Absent on games reviewed with the hand-made evaluator, whose losses are in victory points. */
  grader?: 'self-taught';
  accuracy: number;
  counts: ReviewSummary['counts'];
  byCategory: ReviewSummary['byCategory'];
  luckCards: number;
  luckPercentile: number;
  discarded: number;
  blocked: number;
}

const SUMMARY_KEY = 'hexmoor.history.v1';
const RECORD_KEY = (id: string) => `hexmoor.record.v1.${id}`;
const SAVED_GAME_KEY = 'hexmoor.inprogress.v1';
const MAX_RECORDS = 50;

interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function store(): KV {
  if (typeof localStorage !== 'undefined') return localStorage;
  const mem = new Map<string, string>();
  return { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v), removeItem: (k) => void mem.delete(k) };
}
let kv: KV | null = null;
const db = () => (kv ??= store());

export function loadHistory(): GameSummary[] {
  try {
    return JSON.parse(db().getItem(SUMMARY_KEY) ?? '[]') as GameSummary[];
  } catch {
    return [];
  }
}

export function saveFinishedGame(summary: GameSummary, record: GameRecord) {
  const all = loadHistory().filter((g) => g.id !== summary.id);
  all.push(summary);
  db().setItem(SUMMARY_KEY, JSON.stringify(all));
  try {
    db().setItem(RECORD_KEY(summary.id), JSON.stringify(record));
  } catch {
    /* storage full: summaries still saved */
  }
  // Keep only the newest records; summaries are small and kept forever.
  const old = all.slice(0, Math.max(0, all.length - MAX_RECORDS));
  for (const g of old) db().removeItem(RECORD_KEY(g.id));
}

export function loadRecord(id: string): GameRecord | null {
  const raw = db().getItem(RECORD_KEY(id));
  return raw ? (JSON.parse(raw) as GameRecord) : null;
}

export function saveInProgress(rec: GameRecord | null, state?: GameState) {
  if (!rec) return db().removeItem(SAVED_GAME_KEY);
  if (state) rec.snapshot = { index: rec.actions.length, state };
  db().setItem(SAVED_GAME_KEY, JSON.stringify(rec));
}

/** Keeps an untouched copy of a save before anything is dropped from it. */
export function backupSave(rec: GameRecord) {
  try {
    db().setItem(`hexmoor.backup.v1.${rec.id}.${Date.now()}`, JSON.stringify(rec));
  } catch {
    /* storage full: nothing else we can do */
  }
}

export function loadInProgress(): GameRecord | null {
  const raw = db().getItem(SAVED_GAME_KEY);
  return raw ? (JSON.parse(raw) as GameRecord) : null;
}

export function clearHistory() {
  for (const g of loadHistory()) db().removeItem(RECORD_KEY(g.id));
  db().removeItem(SUMMARY_KEY);
}

const CATEGORY_TIPS: Record<MistakeCategory, string> = {
  opening:
    'Opening placement: aim for high total pips (6/8/5/9) across at least 3–4 different resources, and make the second settlement cover what the first lacks.',
  building: 'Build choice: when several builds are affordable, compare which adds more production or VP per card spent.',
  passing:
    'Ending the turn early: you often passed with a useful build or trade available. Spend cards before a 7 can take them.',
  robber: 'Robber placement: block the leader’s best-producing tile, and avoid tiles where you also produce.',
  discard: 'Discards: keep the cards that complete your next build and drop surplus of what you produce most.',
  trade: 'Trades: a 4:1 trade is only worth it when it completes a build this turn. Use ports you own.',
  devCard: 'Development cards: play a warden early when the robber sits on you or the army bonus is in reach.',
  steal: 'Steals: take from the player with the most cards, or the leader.',
};

export interface Insight {
  title: string;
  detail: string;
}

/** Plain-language coaching that combines this game with the stored history. */
export function insights(current: GameSummary, history: GameSummary[]): Insight[] {
  const out: Insight[] = [];
  const past = history.filter((g) => g.id !== current.id);
  const recent = past.slice(-10);

  const cats = Object.entries(current.byCategory) as [MistakeCategory, { count: number; loss: number }][];
  cats.sort((a, b) => b[1].loss - a[1].loss);
  if (cats.length) {
    const [cat, v] = cats[0];
    const recurring = recent.filter((g) => (g.byCategory[cat]?.loss ?? 0) > (g.grader ? SELF_TAUGHT_GRADER.bounds[3] : 0.5)).length;
    out.push({
      title: `Biggest leak this game: ${cat} (−${v.loss.toFixed(1)} ${current.grader ? 'points' : 'VP-equivalent'} over ${v.count} moves)`,
      detail: CATEGORY_TIPS[cat] + (recurring >= 3 ? ` This showed up in ${recurring} of your last ${recent.length} games too.` : ''),
    });
  }
  if (recent.length >= 2) {
    const avgAcc = recent.reduce((a, g) => a + g.accuracy, 0) / recent.length;
    const delta = current.accuracy - avgAcc;
    out.push({
      title: `Accuracy ${current.accuracy.toFixed(0)}% (${delta >= 0 ? '+' : ''}${delta.toFixed(0)} vs your last ${recent.length} games)`,
      detail: delta >= 0 ? 'You are playing closer to the engine than usual.' : 'Below your recent average. Check the mistakes list for the turning points.',
    });
    const winRate = recent.filter((g) => g.won).length / recent.length;
    out.push({ title: `Recent win rate ${(winRate * 100).toFixed(0)}%`, detail: `Over your last ${recent.length} games.` });
  }
  if (current.discarded >= 4)
    out.push({
      title: `You discarded ${current.discarded} cards to 7s`,
      detail: 'Holding more than 7 cards is a risk every roll. Spend, trade or buy a development card first.',
    });
  if (current.luckPercentile <= 20 && !current.won)
    out.push({
      title: 'The dice were against you',
      detail: `Your production was in the bottom ${current.luckPercentile}% of what your placements should give. Judge this game by accuracy, not the result.`,
    });
  return out;
}
