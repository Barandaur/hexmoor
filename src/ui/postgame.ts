import { describeAction, describeVertex } from '../analysis/describe';
import { EARLY_DEV_ROLLS, luckReport, type LuckReport } from '../analysis/luck';
import { SELF_TAUGHT_GRADER, reviewStep, summarize, type Grade, type MoveReview, type ReviewSummary } from '../analysis/review';
import { buildingRoi, type BuildingRoi } from '../analysis/roi';
import { publicVP, totalVP } from '../engine/game';
import { replay, type GameRecord, type ReplayStep } from '../engine/record';
import type { Action } from '../engine/types';
import { insights, loadHistory, saveFinishedGame, type GameSummary } from '../store/history';
import type { Theme } from '../themes/theme';
import { renderBoard } from './board';
import { barChart } from './charts';
import { clear, h } from './dom';
import { formatEvents } from './format';

type Tab = 'summary' | 'fun' | 'learning' | 'roi' | 'replay' | 'log';

const GRADE_META: Record<Grade, { label: string; icon: string; cls: string }> = {
  best: { label: 'Best', icon: '★', cls: 'g-best' },
  excellent: { label: 'Excellent', icon: '✓✓', cls: 'g-exc' },
  good: { label: 'Good', icon: '✓', cls: 'g-good' },
  inaccuracy: { label: 'Inaccuracy', icon: '?!', cls: 'g-inacc' },
  mistake: { label: 'Mistake', icon: '?', cls: 'g-mist' },
  blunder: { label: 'Blunder', icon: '??', cls: 'g-blun' },
  forced: { label: 'Forced', icon: '·', cls: 'g-forced' },
  ungraded: { label: 'Not graded', icon: '–', cls: 'g-forced' },
};

export interface PostGameOptions {
  record: GameRecord;
  theme: Theme;
  human: number;
  /** Save a summary to history (true for a game just finished, false when re-opening an old one). */
  save: boolean;
  onHome: () => void;
  /** Set when the game had no single human seat (bots only, or people sharing a device): lets you pick whose decisions to review. */
  onPerspective?: (player: number) => void;
}

export class PostGameScreen {
  private steps: ReplayStep[];
  private luck: LuckReport;
  private roi: BuildingRoi[];
  private reviews: MoveReview[] = [];
  private reviewByStep = new Map<number, MoveReview>();
  private summary: ReviewSummary | null = null;
  private progress = 0;
  private tab: Tab = 'summary';
  private replayIndex = 0;
  private gameSummary: GameSummary | null = null;
  private destroyed = false;

  constructor(private root: HTMLElement, private o: PostGameOptions) {
    this.steps = replay(o.record);
    this.luck = luckReport(this.steps);
    this.roi = buildingRoi(this.steps);
    this.replayIndex = this.steps.length - 1;
    this.render();
    this.reviewChunked(0);
  }

  destroy() {
    this.destroyed = true;
  }

  /** Grades every decision without freezing the UI. */
  private reviewChunked(from: number) {
    if (this.destroyed) return;
    const t0 = performance.now();
    let i = from;
    for (; i < this.steps.length && performance.now() - t0 < 30; i++) {
      const st = this.steps[i];
      if (st.action?.player !== this.o.human) continue;
      const r = reviewStep(st);
      if (r) {
        this.reviews.push(r);
        this.reviewByStep.set(st.index, r);
      }
    }
    this.progress = i / this.steps.length;
    if (i < this.steps.length) {
      if (this.tab === 'summary' || this.tab === 'learning') this.render();
      setTimeout(() => this.reviewChunked(i), 0);
      return;
    }
    this.summary = summarize(this.reviews, this.o.human);
    const final = this.steps[this.steps.length - 1]?.after;
    const me = this.luck.players[this.o.human];
    this.gameSummary = {
      id: this.o.record.id,
      finishedAt: new Date().toISOString(),
      rulesId: this.o.record.rules.id,
      seed: this.o.record.seed,
      won: final?.winner === this.o.human,
      winnerName: final && final.winner !== null ? final.players[final.winner].name : '—',
      myVP: final ? totalVP(final, this.o.human) : 0,
      turns: final?.turn ?? 0,
      grader: 'self-taught',
      accuracy: this.summary.accuracy,
      counts: this.summary.counts,
      byCategory: this.summary.byCategory,
      luckCards: me?.diceLuckCards ?? 0,
      luckPercentile: me?.percentile ?? 50,
      discarded: me?.discarded ?? 0,
      blocked: me?.blockedByRobber ?? 0,
    };
    if (this.o.save) saveFinishedGame(this.gameSummary, this.o.record);
    this.render();
  }

  private render() {
    clear(this.root);
    const tabs: [Tab, string][] = [
      ['summary', 'Summary'],
      ['fun', 'Luck & fun'],
      ['learning', 'Move review'],
      ['roi', 'Building ROI'],
      ['replay', 'Replay'],
      ['log', 'Log'],
    ];
    this.root.append(
      h(
        'div',
        { class: 'post' },
        h('div', { class: 'post-head' }, h('button', { class: 'link', onclick: () => this.o.onHome() }, '← Menu'), h('h2', {}, 'Game report'), this.perspectivePicker()),
        h('nav', { class: 'tabs' }, ...tabs.map(([id, label]) => h('button', { class: `tab${this.tab === id ? ' on' : ''}`, onclick: () => ((this.tab = id), this.render()) }, label))),
        h('div', { class: 'tab-body' }, this.body()),
      ),
    );
  }

  private perspectivePicker() {
    if (!this.o.onPerspective) return null;
    const sel = h(
      'select',
      { class: 'inp' },
      ...this.o.record.players.map((p, i) => h('option', { value: i, selected: i === this.o.human }, `Review: ${p.name}`)),
    ) as HTMLSelectElement;
    sel.addEventListener('change', () => this.o.onPerspective!(+sel.value));
    return sel;
  }

  private body(): HTMLElement {
    switch (this.tab) {
      case 'summary':
        return this.summaryTab();
      case 'fun':
        return this.funTab();
      case 'learning':
        return this.learningTab();
      case 'roi':
        return this.roiTab();
      case 'replay':
        return this.replayTab();
      case 'log':
        return this.logTab();
    }
  }

  private name(p: number) {
    return this.o.record.players[p]?.name ?? `P${p}`;
  }

  private analysing() {
    return h('div', { class: 'muted' }, `Analysing your moves… ${(this.progress * 100).toFixed(0)}%`);
  }

  private summaryTab() {
    const final = this.steps[this.steps.length - 1]?.after;
    const t = this.o.theme;
    const rows = final
      ? final.players
          .map((p) => ({ p, vp: totalVP(final, p.id) }))
          .sort((a, b) => b.vp - a.vp)
          .map(({ p, vp }) =>
            h('tr', {}, h('td', {}, h('i', { class: 'dot', style: `background:${t.colors.players[p.id]}` }), p.name, final.winner === p.id ? ' 🏆' : ''), h('td', {}, publicVP(final, p.id) !== vp ? `${vp} VP (${publicVP(final, p.id)} VP)` : `${vp} VP`)),
          )
      : [];
    const s = this.summary;
    const ins = this.gameSummary ? insights(this.gameSummary, loadHistory()) : [];
    const worst = [...this.reviews].filter((r) => isMistake(r)).sort((a, b) => b.loss - a.loss).slice(0, 3);
    return h(
      'div',
      {},
      h('table', { class: 'tbl' }, ...rows),
      s
        ? h(
            'div',
            { class: 'acc' },
            h('div', { class: 'hero' }, `${s.accuracy.toFixed(0)}%`),
            h('div', { class: 'muted' }, 'accuracy vs the Self-taught bot'),
            h('div', { class: 'grades' }, ...(['best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder'] as Grade[]).map((g) => h('span', { class: `badge ${GRADE_META[g].cls}` }, `${GRADE_META[g].icon} ${s.counts[g]} ${GRADE_META[g].label}`))),
          )
        : this.analysing(),
      ins.length ? h('div', { class: 'insights' }, h('h3', {}, 'Coaching'), ...ins.map((i) => h('div', { class: 'insight' }, h('b', {}, i.title), h('p', {}, i.detail)))) : null,
      worst.length
        ? h('div', {}, h('h3', {}, 'Turning points'), ...worst.map((r) => this.reviewRow(r)))
        : null,
      final ? h('div', { class: 'final-board' }, h('h3', {}, 'Final board'), h('p', { class: 'muted' }, 'Numbers mark each player’s two free starting settlements, in placement order.'), h('div', { class: 'board-wrap' }, renderBoard(final, t, { labels: this.setupLabels() }))) : null,
    );
  }

  private setupLabels(): Map<number, string> {
    const out = new Map<number, string>();
    const count = new Map<number, number>();
    for (const a of this.o.record.actions) {
      if (a.type !== 'placeSetupSettlement') continue;
      const n = (count.get(a.player) ?? 0) + 1;
      count.set(a.player, n);
      out.set(a.vertex, String(n));
    }
    return out;
  }

  private funTab() {
    const L = this.luck;
    const t = this.o.theme;
    const me = L.players[this.o.human];
    const sorted = [...L.players].sort((a, b) => a.z - b.z);
    const unlucky = sorted[0];
    const lucky = sorted[sorted.length - 1];
    const ord = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
    const sign = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1)}`;
    const luckWord = (pct: number) =>
      pct >= 90 ? 'blessed' : pct >= 70 ? 'lucky' : pct >= 30 ? 'average' : pct >= 10 ? 'unlucky' : 'cursed';
    const hitsChart = me.numbers.length
      ? barChart('Your numbers: how often each came up vs expected', me.numbers.map((n) => ({ label: String(n.total), actual: n.rolled, expected: n.expected })))
      : null;
    const cardsChart = me.numbers.length
      ? barChart(
          'Your numbers weighted by stake: cards each number paid you vs expected (one per building on it, two per town)',
          me.numbers.map((n) => ({ label: String(n.total), actual: n.cards, expected: n.expectedCards })),
        )
      : null;
    const dice = barChart(
      `All dice: ${L.totalRolls} rolls (${L.diceFairness.verdict})`,
      Object.keys(L.rollCounts).map((k) => ({ label: k, actual: L.rollCounts[+k], expected: L.expectedCounts[+k] })),
    );
    const fogLine = me.fogRolls
      ? `☁ The ${t.names.robber} sat on one of your tiles for ${me.fogRolls} rolls. Its number came up ${me.fogHits} time${me.fogHits === 1 ? '' : 's'} (expected ${me.fogExpectedHits.toFixed(1)}), costing you ${me.blockedByRobber} card${me.blockedByRobber === 1 ? '' : 's'}${me.fogHits > me.fogExpectedHits + 0.5 ? ': unlucky' : me.fogHits + 0.5 < me.fogExpectedHits ? ': it mostly sat idle' : ''}.`
      : `The ${t.names.robber} never sat on your tiles.`;
    const pressure =
      me.fogRolls === 0
        ? null
        : `☁ ${t.names.robber} pressure: it sat on your tiles for ${me.fogRolls} of ${L.totalRolls} rolls (${me.fogRollsLeading} of them while you led on points) and blocked ${me.blockedByRobber} card${me.blockedByRobber === 1 ? '' : 's'}. ` +
          `Where opponents put it is their choice, not luck, so it is left out of the luck percentile.`;
    const progressNames = `${t.names.dev.monopoly}, ${t.names.dev.yearOfPlenty} or ${t.names.dev.roadBuilding}`;
    const devLine = me.earlyDevDraws
      ? `🃏 Early development cards: you bought ${me.earlyDevDraws} in the first ${EARLY_DEV_ROLLS} rolls, and ${me.earlyProgress} ${me.earlyProgress === 1 ? 'was' : 'were'} ${progressNames} (expected ${me.earlyProgressExpected.toFixed(1)} from what was left in the deck)` +
        `${me.earlyProgress > me.earlyProgressExpected + 0.5 ? ': lucky draws' : me.earlyProgress + 0.5 < me.earlyProgressExpected ? ': unlucky draws' : ''}.`
      : null;
    return h(
      'div',
      {},
      h('h3', {}, 'Simple'),
      h(
        'div',
        { class: 'acc' },
        h('div', { class: 'hero' }, ord(me.percentile)),
        h('div', { class: 'muted' }, `dice luck percentile: you were ${luckWord(me.percentile)}`),
        h(
          'p',
          {},
          `The dice paid you ${me.actualCards + me.blockedByRobber} cards; your placements should have given about ${Math.round(me.expectedCards)}.` +
            (me.blockedByRobber ? ` The ${t.names.robber} kept ${me.blockedByRobber} of them, so you got ${me.actualCards}.` : ''),
        ),
      ),
      pressure ? h('p', {}, pressure) : null,
      me.fogRolls ? h('p', {}, fogLine) : null,
      devLine ? h('p', {}, devLine) : null,
      h(
        'div',
        { class: 'awards' },
        h('div', { class: 'award' }, '🍀 Luckiest: ', h('b', {}, this.name(lucky.player)), ` (${ord(lucky.percentile)} pct)`),
        h('div', { class: 'award' }, '🌧 Unluckiest: ', h('b', {}, this.name(unlucky.player)), ` (${ord(unlucky.percentile)} pct)`),
      ),
      hitsChart,
      h(
        'details',
        { class: 'advanced', open: true },
        h('summary', {}, h('h3', { style: 'display:inline' }, 'Advanced')),
        h(
          'p',
          {},
          `Dice luck in cards: ${sign(me.diceLuckCards)} vs the ${me.expectedCards.toFixed(1)} your placements should have produced. ` +
            `After the ${t.names.robber} took ${me.blockedByRobber}: ${sign(me.luckCards)}. ` +
            `Weighting early rolls more, because early cards snowball: ${sign(me.weightedLuckCards)}.`,
        ),
        cardsChart,
        dice,
        h(
          'table',
          { class: 'tbl' },
          h('tr', {}, h('th', {}, 'Player'), h('th', {}, 'Cards vs exp.'), h('th', {}, 'Dice only'), h('th', {}, 'Luck pct'), h('th', {}, `${t.names.robber} hits / exp.`), h('th', {}, `${t.names.robber} blocked`), h('th', {}, 'Stolen from'), h('th', {}, 'Discarded'), h('th', {}, `Early progress cards / exp.`)),
          ...L.players.map((p) =>
            h('tr', {}, h('td', {}, this.name(p.player)), h('td', {}, `${p.actualCards} / ${p.expectedCards.toFixed(1)}`), h('td', {}, sign(p.diceLuckCards)), h('td', {}, `${p.percentile}`), h('td', {}, `${p.fogHits} / ${p.fogExpectedHits.toFixed(1)}`), h('td', {}, String(p.blockedByRobber)), h('td', {}, String(p.stolenFrom)), h('td', {}, String(p.discarded)), h('td', {}, p.earlyDevDraws ? `${p.earlyProgress} of ${p.earlyDevDraws} / ${p.earlyProgressExpected.toFixed(1)}` : '–')),
          ),
        ),
      ),
    );
  }

  private reviewRow(r: MoveReview) {
    const st = this.steps[r.stepIndex];
    const g = GRADE_META[r.grade];
    const t = this.o.theme;
    return h(
      'div',
      {
        class: 'move',
        onclick: () => {
          this.replayIndex = r.stepIndex;
          this.tab = 'replay';
          this.render();
        },
      },
      h('span', { class: `badge ${g.cls}` }, g.icon),
      h(
        'div',
        { class: 'move-text' },
        h('div', {}, `T${r.turn}: ${describeAction(st.before, r.action, t)}`),
        r.best && r.grade !== 'best'
          ? h('div', { class: 'muted' }, `Best: ${describeAction(st.before, r.best, t)} (${signed((r.alternatives[0].value - r.chosenValue) / SELF_TAUGHT_GRADER.unit)}% win chance)`)
          : null,
      ),
    );
  }

  private learningTab() {
    if (!this.summary) return this.analysing();
    const s = this.summary;
    const cats = Object.entries(s.byCategory).sort((a, b) => b[1]!.loss - a[1]!.loss);
    const graded = this.reviews.filter((r) => r.grade !== 'forced');
    return h(
      'div',
      {},
      h('p', { class: 'muted' }, 'Every decision you made, graded by the Self-taught bot: how much each choice changed your chances of winning. Tap a move to see it on the board, with the engine’s choice in green.'),
      cats.length
        ? h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, 'Where you lost value'), h('th', {}, 'Moves'), h('th', {}, 'Points lost')), ...cats.map(([c, v]) => h('tr', {}, h('td', {}, c), h('td', {}, String(v!.count)), h('td', {}, v!.loss.toFixed(1)))))
        : h('p', {}, 'No inaccuracies. Clean game!'),
      h('div', { class: 'moves' }, ...graded.map((r) => this.reviewRow(r))),
    );
  }

  private roiTab() {
    const t = this.o.theme;
    const mine = this.roi.filter((r) => r.player === this.o.human);
    const final = this.steps[this.steps.length - 1]?.after;
    if (!final) return h('div', {});
    const row = (r: BuildingRoi) =>
      h(
        'tr',
        {},
        h('td', {}, `${r.kind === 'city' ? t.names.city : t.names.settlement}${r.setup ? ' (start)' : ''}`),
        h('td', {}, describeVertex(final, r.vertex, t)),
        h('td', {}, `T${r.builtAtTurn}`),
        h('td', {}, String(r.cost)),
        h('td', {}, `${r.produced.toFixed(0)} / ${r.expected.toFixed(1)}`),
        h('td', {}, r.cost === 0 ? '—' : r.paybackRolls === null ? 'never' : `${r.paybackRolls} rolls`),
      );
    const all = [...this.roi].sort((a, b) => b.produced - a.produced)[0];
    return h(
      'div',
      {},
      h('p', { class: 'muted' }, 'What each building cost, what it produced (vs expected from its numbers), and how many rolls it took to pay back. A town counts only its extra production.'),
      h('table', { class: 'tbl' }, h('tr', {}, h('th', {}, 'Building'), h('th', {}, 'Where'), h('th', {}, 'Built'), h('th', {}, 'Cost'), h('th', {}, 'Made / exp.'), h('th', {}, 'Payback')), ...mine.map(row)),
      all ? h('p', {}, `🏭 Hardest-working building of the game: ${this.name(all.player)}'s ${all.kind} on ${describeVertex(final, all.vertex, t)}, ${all.produced.toFixed(0)} cards.`) : null,
    );
  }

  private marks(a: Action | null) {
    if (!a) return undefined;
    if ('vertex' in a) return { vertex: a.vertex };
    if ('edge' in a) return { edge: a.edge };
    if ('hex' in a) return { hex: a.hex };
    return undefined;
  }

  private replayTab() {
    const t = this.o.theme;
    const i = Math.max(0, Math.min(this.replayIndex, this.steps.length - 1));
    const st = this.steps[i];
    if (!st) return h('div', {}, 'Nothing to replay.');
    const rev = this.reviewByStep.get(i);
    const board = renderBoard(st.before, t, {
      markPlayed: this.marks(st.action),
      markBest: rev && rev.best && rev.grade !== 'best' ? this.marks(rev.best) : undefined,
    });
    const go = (n: number) => () => {
      this.replayIndex = Math.max(0, Math.min(this.steps.length - 1, n));
      this.render();
    };
    const nextMistake = () => {
      const n = this.reviews.find((r) => r.stepIndex > i && isMistake(r));
      if (n) go(n.stepIndex)();
    };
    const slider = h('input', { type: 'range', min: 0, max: this.steps.length - 1, value: i, class: 'slider' }) as HTMLInputElement;
    slider.addEventListener('input', () => go(+slider.value)());
    const g = rev ? GRADE_META[rev.grade] : null;
    return h(
      'div',
      { class: 'replay' },
      h('div', { class: 'board-wrap' }, board),
      h(
        'div',
        { class: 'replay-ctl' },
        h('button', { class: 'btn sm', onclick: go(0) }, '⏮'),
        h('button', { class: 'btn sm', onclick: go(i - 1) }, '◀'),
        slider,
        h('button', { class: 'btn sm', onclick: go(i + 1) }, '▶'),
        h('button', { class: 'btn sm', onclick: go(this.steps.length - 1) }, '⏭'),
        h('button', { class: 'btn sm', onclick: nextMistake }, 'Next mistake'),
      ),
      h('div', { class: 'muted' }, `Step ${i + 1}/${this.steps.length} · turn ${st.before.turn} · ${this.name(st.action!.player)}`),
      h('div', { class: 'replay-action' }, describeAction(st.before, st.action!, t)),
      ...formatEvents(st.after, st.events, t).map((l) => h('div', { class: 'muted' }, l)),
      rev && g
        ? h(
            'div',
            { class: 'review-card' },
            h('span', { class: `badge ${g.cls}` }, `${g.icon} ${g.label}`),
            rev.alternatives.length
              ? h(
                  'div',
                  {},
                  h('div', { class: 'muted' }, 'Engine’s top choices here:'),
                  ...rev.alternatives.slice(0, 3).map((alt) => h('div', {}, `${describeAction(st.before, alt.action, t)} · ${signed((alt.value - rev.chosenValue) / SELF_TAUGHT_GRADER.unit)}% win chance vs yours`)),
                )
              : null,
          )
        : null,
    );
  }

  private logTab() {
    const lines: string[] = [];
    for (const st of this.steps) lines.push(...formatEvents(st.after, st.events, this.o.theme));
    const text = lines.join('\n');
    return h(
      'div',
      {},
      h('button', { class: 'btn sm', onclick: () => navigator.clipboard?.writeText(text) }, 'Copy log'),
      h('button', { class: 'btn sm', onclick: () => download(`game-${this.o.record.id}.json`, JSON.stringify(this.o.record)) }, 'Export game file'),
      h('pre', { class: 'log full' }, text),
    );
  }
}

export function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const isMistake = (r: MoveReview) => r.grade === 'inaccuracy' || r.grade === 'mistake' || r.grade === 'blunder';
const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(1)}`;
