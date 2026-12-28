import { DEFAULT_EVAL_PARAMS, evaluate, type EvalParams } from './eval';
import { DEFAULT_MARGINS, HardBot, type Margins } from './hard';
import type { PlanOptions } from './plan';
import { evolvedModel, learnedEvaluator } from './model';
import evolved from './weights/evolved.json';
import { rawEnsemble, type RawNet } from './raw';
import rawNet from './weights/raw.json';
import tuned from './weights/tuned-params.json';
import type { Bot } from './types';
import { legalActions } from '../engine/game';
import { Rng } from '../engine/rng';
import type { Action, GameState, PlayerId } from '../engine/types';
import { pruneActions } from './prune';
import { scoreActions } from './search';
import { observe } from './view';

export class LearnedBot extends HardBot {
  override id = 'learned';
  override label = 'Learned';
  constructor(params: EvalParams = { ...DEFAULT_EVAL_PARAMS, ...tuned }) {
    super(evaluate, params);
  }
}

export const BOT_KINDS: [string, string][] = [
  ['raw', '5 Expert (Self-taught, strongest)'],
  ['learned', '4 Very strong (Learned)'],
  ['evolved', '3 Strong (Evolved)'],
  ['hard', '2 Normal (hand-tuned)'],
  ['easy', '1 Easy (Expert that often picks a weaker move)'],
];

export const BOT_LEVEL: Record<string, string> = { raw: 'Expert', learned: 'Very strong', evolved: 'Strong', hard: 'Normal', easy: 'Easy' };

export const EXPERT_MARGINS: Margins = { ...DEFAULT_MARGINS, netOffer: 3, offerEager: 5 };

export class RawBot extends HardBot {
  override id = 'raw';
  override label = 'Self-taught';
  constructor(net: RawNet | RawNet[] = rawNet as RawNet, plan?: PlanOptions, m: Margins = EXPERT_MARGINS) {
    const nets = Array.isArray(net) ? net : [net];
    super(rawEnsemble(nets), undefined, !!nets[0].nf, plan, m);
  }
}

/** Self-taught that, on a share of its decisions, picks one of its next-best options instead of the best. */
export class EasyBot extends RawBot {
  override id = 'easy';
  override label = 'Easy';
  private rng: Rng;

  constructor(private slip = 0.35, private spread = 4, seed = 0x5eed) {
    super();
    this.rng = new Rng(seed);
  }

  override chooseAction(s: GameState, p: PlayerId): Action {
    if (s.phase === 'tradeResponse' || s.phase === 'tradeChoose' || this.rng.next() >= this.slip) return super.chooseAction(s, p);
    const view = observe(s, p);
    const scored = scoreActions(view, p, pruneActions(view, p, legalActions(view)), this.ev);
    if (scored.length < 2) return super.chooseAction(s, p);
    return scored[1 + this.rng.int(Math.min(this.spread, scored.length - 1))].action;
  }
}

export class EvolvedBot extends HardBot {
  override id = 'evolved';
  override label = 'Evolved';
  constructor(w: number[] | { nHidden: number; v: number[] } = evolved as number[] | { nHidden: number; v: number[] }) {
    super(learnedEvaluator(evolvedModel(w)));
  }
}

export function makeBot(kind: string | undefined): Bot {
  if (kind === 'learned') return new LearnedBot();
  if (kind === 'evolved') return new EvolvedBot();
  if (kind === 'raw') return new RawBot();
  if (kind === 'easy') return new EasyBot();
  return new HardBot();
}
