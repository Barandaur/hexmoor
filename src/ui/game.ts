import type { Bot } from '../bots/types';
import { botRunner } from './bot-runner';
import { actor, applyAction, cloneState, createGame, IllegalAction, legalActions, longestRoadLength, publicVP, totalVP, tradeRate } from '../engine/game';
import { replayRecord, type GameRecord } from '../engine/record';
import { type Action, type GameEvent, type GameState, type Resource, type ResourceBag, RESOURCES, bagTotal, emptyBag } from '../engine/types';
import type { Theme } from '../themes/theme';
import { backupSave, saveInProgress } from '../store/history';
import { renderBoard, type BoardTargets } from './board';
import { clear, h } from './dom';
import { DiceOverlay } from './dice';
import { formatEvents } from './format';
import { buildHelp, devCardHelp, hideTooltip, resourceHelp } from './help';
import { Fx } from './fx';
import { Sea } from './sea';
import { cornerHeat, insightPanel, rollRecord, type RollRecord } from './insight';

type Mode = null | 'road' | 'settlement' | 'city' | 'trade';

export interface GameScreenOptions {
  record: GameRecord;
  theme: Theme;
  bots: Record<number, Bot>;
  /** Seats played by people on this device; empty when spectating a bots-only game. */
  humans: number[];
  /** Seconds the screen stays covered when play passes from one person to another; 0 switches straight away. */
  handover: number;
  botDelay: number;
  spectator?: boolean;
  onFinish: (rec: GameRecord) => void;
  onQuit: () => void;
  /** Online: the seats played here (people and bots) send their moves; every other seat's moves arrive through receive(). */
  online?: { send: (index: number, a: Action, check: string) => void; close: () => void };
  audio: {
    sfx: (k: 'roll' | 'build' | 'steal' | 'win') => void;
    setIntensity: (n: number) => void;
    toggleMusic: () => void;
    readonly musicOn: boolean;
    readonly musicVolume: number;
    setMusicVolume: (v: number) => void;
  };
}

export class GameScreen {
  private state: GameState;
  private mode: Mode = null;
  private log: string[] = [];
  private toast = '';
  private timer: number | null = null;
  private destroyed = false;
  private offer = { give: emptyBag(), get: emptyBag() };
  private counter = { give: emptyBag(), get: emptyBag() };
  private countering = false;
  private tradeTab: 'players' | 'bank' = 'players';
  private bank: { give: Resource | null; get: Resource | null } = { give: null, get: null };
  private discardSel = emptyBag();
  private logOpen = false;
  private showInfo = false;
  private auto: { roll: boolean; end: boolean } = { roll: false, end: false, ...(JSON.parse(localStorage.getItem('hexmoor.auto.v1') ?? '{}') as object) };
  private rolls: RollRecord[] = [];
  private paused = false;
  private viewer: number;
  private coverUntil = 0;
  private broken = '';
  private delay: number;
  private lastWasRoll = false;
  private sea: Sea;
  private dice = new DiceOverlay();
  private fx = new Fx();
  private playersEl = h('div', { class: 'players' });
  private boardHost = h('div', { class: 'board-host' });
  private panelEl = h('div', { class: 'panel' });
  private modalHost = h('div', {});
  private harvestEl = h('div', { class: 'harvest hidden' });
  private harvest: { total: number; at: number; gains: Map<number, ResourceBag> } | null = null;
  private noDeal: { give: ResourceBag; get: ResourceBag; order: number[] } | null = null;

  constructor(private root: HTMLElement, private o: GameScreenOptions) {
    // Rebuild from the record so a resumed game is identical to the original.
    const { steps, complete } = replayRecord(o.record);
    const snap = o.record.snapshot;
    if (snap && snap.index === o.record.actions.length) {
      this.state = cloneState(snap.state);
      const replayed = steps[steps.length - 1]?.after;
      if (!complete || !replayed || replayed.rng !== snap.state.rng || replayed.turn !== snap.state.turn) {
        o.record.checkpoints = [...(o.record.checkpoints ?? []).filter((c) => c.index !== snap.index), { index: snap.index, state: cloneState(snap.state) }];
      }
    } else if (complete) {
      this.state = steps.length ? steps[steps.length - 1].after : replayInitial(o.record);
    } else {
      backupSave(o.record);
      const total = o.record.actions.length;
      const known = steps.filter((st) => !st.unknown).length;
      o.record.actions.length = known;
      this.state = known ? steps[known - 1].after : replayInitial(o.record);
      this.toast = `This save couldn't be fully rebuilt: continuing from move ${known} of ${total}. The full original is kept as a backup.`;
    }
    for (const st of steps) {
      if (st.unknown) continue;
      this.log.push(...formatEvents(st.after, st.events, o.theme));
      const rr = rollRecord(st.events);
      if (rr) this.rolls.push(rr);
      this.trackHarvest(st.events, 0);
    }
    this.delay = o.botDelay;
    this.viewer = o.humans.length === 1 ? o.humans[0] : -1;
    this.syncViewer();
    this.sea = new Sea(o.theme);
    const boardWrap = h('div', { class: 'board-wrap' }, this.sea.canvas, this.boardHost, this.fx.svg, this.dice.el, this.harvestEl);
    boardWrap.addEventListener('pointerdown', (e) => {
      const el = e.target as Element;
      if (!el.closest('.target')) this.sea.ripple(e);
    });
    boardWrap.addEventListener('pointermove', (e) => this.sea.hover(e));
    boardWrap.addEventListener('pointerleave', () => this.sea.hover(null));
    clear(root);
    root.append(h('div', { class: 'game' }, this.playersEl, boardWrap, this.panelEl), this.modalHost);
    this.dice.rest(this.state.lastRoll);
    this.render();
    this.schedule();
  }

  receive(index: number, a: Action, check: string) {
    if (this.destroyed || this.broken) return;
    const expected = this.o.record.actions.length;
    if (index !== expected || this.o.humans.includes(a?.player) || this.o.bots[a?.player] || !wellFormed(a))
      return this.fail(`Out of sync at move ${expected + 1}. Go to the menu and resume the online game on both devices.`);
    this.dispatch(a, true);
    if (!this.broken && this.fingerprint() !== check)
      this.fail(`The two devices disagree after move ${index + 1}: both need the same version of Hexmoor. Reload both, then resume the online game.`);
  }

  private fingerprint() {
    const s = this.state;
    return [s.rng, s.turn, s.phase, ...RESOURCES.map((r) => s.bank[r])].join('.');
  }

  disconnected() {
    if (!this.broken) this.fail('Disconnected. The game is saved on this device: reconnect from the menu (Resume online game) with new codes.');
  }

  private fail(message: string) {
    this.broken = message;
    this.o.online?.close();
    if (this.timer) clearTimeout(this.timer);
    this.render();
  }

  destroy() {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    this.sea.destroy();
  }

  private get spectating() {
    return !!this.o.spectator;
  }

  private get shared() {
    return this.o.humans.length > 1;
  }

  private get covered() {
    return this.coverUntil > 0;
  }

  /** On a shared device nobody's private cards show while a bot plays. */
  private get hidden() {
    return this.covered || (this.shared && !this.o.humans.includes(actor(this.state)));
  }

  /** The hand shown in the panel: the person to act (or who acted last), or the acting bot's when spectating. */
  private get me() {
    return this.state.players[this.spectating ? actor(this.state) : this.viewer];
  }

  private syncViewer() {
    const a = actor(this.state);
    if (this.state.phase === 'gameOver' || a === this.viewer || !this.o.humans.includes(a)) return;
    this.viewer = a;
    this.countering = false;
    this.handOver();
  }

  private handOver() {
    if (this.o.handover <= 0) return;
    const running = this.covered;
    this.coverUntil = Date.now() + this.o.handover * 1000;
    if (running) return;
    const tick = () => {
      if (this.destroyed) return;
      const left = Math.ceil((this.coverUntil - Date.now()) / 1000);
      if (left > 0) {
        const n = this.modalHost.querySelector('.handover b');
        if (n) n.textContent = String(left);
        window.setTimeout(tick, 200);
        return;
      }
      this.coverUntil = 0;
      this.render();
      this.schedule();
    };
    window.setTimeout(tick, 200);
  }

  private rollAnimMs() {
    return this.delay < 120 ? 0 : Math.min(900, 350 + this.delay);
  }

  private dispatch(a: Action, remote = false) {
    if (this.broken) return;
    try {
      const prev = this.state;
      const shown = !this.hidden;
      const r = applyAction(this.state, a);
      this.state = r.state;
      this.noDeal = null;
      this.o.record.actions.push(a);
      if (!remote) this.o.online?.send(this.o.record.actions.length - 1, a, this.fingerprint());
      this.syncViewer();
      if (shown && this.hidden) hideTooltip();
      this.log.push(...formatEvents(r.state, r.events, this.o.theme));
      const rr = rollRecord(r.events);
      if (rr) this.rolls.push(rr);
      this.lastWasRoll = false;
      this.trackHarvest(r.events, Date.now() + this.rollAnimMs());
      const rejected = r.events.find((e) => e.type === 'tradeRejected');
      // An offer everyone turns down still gets the answers screen, so its absence never hints at who holds what.
      if (rejected?.type === 'tradeRejected' && a.type !== 'cancelTrade' && rejected.from === this.viewer && this.o.humans.includes(rejected.from)) {
        const n = prev.players.length;
        const offer = prev.pendingTrade ?? (a.type === 'offerTrade' ? a : null);
        if (offer) this.noDeal = { give: { ...offer.give }, get: { ...offer.get }, order: prev.players.map((_, i) => (rejected.from + 1 + i) % n).filter((x) => x !== rejected.from) };
      }
      for (const ev of r.events) {
        if (ev.type === 'rolled') {
          this.lastWasRoll = true;
          const ms = this.rollAnimMs();
          this.dice.show(ev.dice, ms);
          if (ms > 0 || !this.spectating) this.o.audio.sfx('roll');
          if (ms > 0 || !this.spectating) this.celebrate(r.events, ms);
        }
        if (ev.type === 'built') this.o.audio.sfx('build');
        if (ev.type === 'stole') this.o.audio.sfx('steal');
        if (ev.type === 'won') this.o.audio.sfx('win');
      }
      if (!this.lastWasRoll && !this.covered && (this.rollAnimMs() > 0 || !this.spectating)) this.cardFlows(prev, a, r.events);
      this.toast = '';
      if (!this.spectating) saveInProgress(this.state.phase === 'gameOver' ? null : this.o.record, this.state);
    } catch (e) {
      if (remote) return this.fail(`Out of sync at move ${this.o.record.actions.length + 1} (${(e as Error).message}). Go to the menu and resume the online game on both devices.`);
      if (e instanceof IllegalAction) this.toast = e.message;
      else throw e;
    }
    this.mode = null;
    this.render();
    this.schedule();
  }

  private schedule() {
    if (this.destroyed || this.broken) return;
    if (this.state.phase === 'gameOver') {
      return;
    }
    const p = actor(this.state);
    const bot = this.o.bots[p];
    if (!bot && this.o.humans.includes(p)) {
      if (!this.covered) this.scheduleAuto();
      return;
    }
    if (!bot || this.paused) return;
    const wait = this.delay + (this.lastWasRoll ? this.rollAnimMs() : 0);
    this.timer = window.setTimeout(() => {
      if (this.destroyed || this.paused) return;
      this.botMove(bot, p);
    }, wait);
  }

  /** Cards moving between players and the bank. A steal between two opponents shows a face-down card, since the table cannot see which resource moved. */
  private cardFlows(prev: GameState, a: Action, events: GameEvent[]) {
    const t = this.o.theme;
    const card = (p: number) => () => this.playersEl.children[p] ?? null;
    const bank = () => this.panelEl.querySelector('.bank-chip');
    const moves: { from: () => Element | null; to: () => Element | null; icon: string }[] = [];
    const bagMoves = (bag: Partial<Record<Resource, number>>, from: () => Element | null, to: () => Element | null) => {
      for (const r of RESOURCES) for (let k = 0; k < (bag[r] ?? 0); k++) moves.push({ from, to, icon: t.icons[r] });
    };
    const costs = this.state.config.costs;
    for (const ev of events) {
      if (ev.type === 'produced') {
        const hx = this.state.board.hexes[ev.hex];
        for (let k = 0; k < ev.amount; k++) this.fx.fly(hx, card(ev.player), t.icons[ev.resource], 200 + moves.length * 110 + k * 120);
      } else if (ev.type === 'built' && prev.phase === 'main') bagMoves(costs[ev.kind], card(ev.player), bank);
      else if (ev.type === 'boughtDev') {
        bagMoves(costs.dev, card(ev.player), bank);
        moves.push({ from: bank, to: card(ev.player), icon: '🃏' });
      } else if (ev.type === 'discarded') bagMoves(ev.cards, card(ev.player), bank);
      else if (ev.type === 'traded') {
        const other = ev.to === 'bank' ? bank : card(ev.to);
        bagMoves(ev.give, card(ev.from), other);
        bagMoves(ev.get, other, card(ev.from));
      } else if (ev.type === 'stole') {
        const seen = this.spectating || (!this.hidden && (ev.thief === this.viewer || ev.victim === this.viewer));
        moves.push({ from: card(ev.victim), to: card(ev.thief), icon: seen ? t.icons[ev.resource] : '🂠' });
      } else if (ev.type === 'monopolized') {
        for (const o of prev.players)
          if (o.id !== ev.player) for (let k = 0; k < o.hand[ev.resource]; k++) moves.push({ from: card(o.id), to: card(ev.player), icon: t.icons[ev.resource] });
      }
    }
    if (a.type === 'playYearOfPlenty') for (const r of a.resources) moves.push({ from: bank, to: card(a.player), icon: t.icons[r] });
    window.requestAnimationFrame(() => moves.slice(0, 12).forEach((m, i) => this.fx.flyBetween(m.from(), m.to, m.icon, i * 110)));
  }

  private celebrate(events: GameEvent[], afterMs: number) {
    const t = this.o.theme;
    const perHex = new Map<number, number>();
    const flights: { hex: number; player: number; resource: Resource; amount: number }[] = [];
    for (const ev of events) {
      if (ev.type !== 'produced') continue;
      perHex.set(ev.hex, (perHex.get(ev.hex) ?? 0) + ev.amount);
      flights.push({ hex: ev.hex, player: ev.player, resource: ev.resource, amount: ev.amount });
    }
    const roll = events.find((e) => e.type === 'rolled');
    const total = roll && roll.type === 'rolled' ? roll.total : 0;
    window.setTimeout(() => {
      if (this.destroyed) return;
      const b = this.state.board;
      for (const hx of b.hexes) {
        if (hx.token !== total) continue;
        const pts = hx.vertices.map((v) => `${b.vertices[v].x * 52},${b.vertices[v].y * 52}`).join(' ');
        this.fx.highlight(pts, hx.id === this.state.robberHex);
      }
      this.renderHarvest();
      for (const [hid, amount] of perHex) {
        const hx = this.state.board.hexes[hid];
        if (hx.terrain === 'desert') continue;
        this.fx.produce(hx, amount, t.icons[hx.terrain]);
      }
      flights.forEach((f, i) => {
        const hx = this.state.board.hexes[f.hex];
        for (let k = 0; k < f.amount; k++)
          this.fx.fly(hx, () => this.playersEl.children[f.player] ?? null, t.icons[f.resource], 450 + i * 90 + k * 120);
      });
    }, afterMs);
  }

  /** Auto-roll waits if a development card could be played first; auto-end only fires when nothing is affordable. */
  private scheduleAuto() {
    const s = this.state;
    const legal = legalActions(s);
    const p = this.viewer;
    const playable = legal.some((a) => a.type.startsWith('play'));
    if (s.phase === 'roll' && this.auto.roll && !playable) {
      this.timer = window.setTimeout(() => !this.destroyed && this.state.phase === 'roll' && actor(this.state) === p && this.dispatch({ type: 'roll', player: p }), 500);
      return;
    }
    const useful = new Set(['buildRoad', 'buildSettlement', 'buildCity', 'buyDev', 'bankTrade']);
    if (s.phase === 'main' && this.auto.end && this.mode === null && !this.noDeal && !playable && !legal.some((a) => useful.has(a.type))) {
      this.timer = window.setTimeout(() => !this.destroyed && this.state.phase === 'main' && this.mode === null && actor(this.state) === p && this.dispatch({ type: 'endTurn', player: p }), 1200);
    }
  }

  private toggleAuto(k: 'roll' | 'end') {
    this.auto[k] = !this.auto[k];
    localStorage.setItem('hexmoor.auto.v1', JSON.stringify(this.auto));
    if (this.timer) clearTimeout(this.timer);
    this.render();
    this.schedule();
  }

  private stepOnce() {
    const p = actor(this.state);
    const bot = this.o.bots[p];
    if (bot && this.state.phase !== 'gameOver') this.botMove(bot, p);
  }

  private botMove(bot: Bot, p: number) {
    const s = this.state;
    void botRunner.choose(bot, `${this.o.record.id}:${p}`, s, p).then((a) => {
      if (!this.destroyed && this.state === s) this.dispatch(a);
    });
  }

  // ------------------------------------------------------------- rendering

  /** 0 during setup, 1 in normal play, 2 once anyone is within 2 VP of winning. On a shared device the music must not hint at anyone's hidden VP. */
  private intensity(): number {
    const s = this.state;
    if (s.phase === 'setupSettlement' || s.phase === 'setupRoad') return 0;
    const top = Math.max(...s.players.map((p) => (p.id === this.viewer && !this.shared ? totalVP(s, p.id) : publicVP(s, p.id))));
    return top >= s.config.vpToWin - 2 ? 2 : 1;
  }

  private render() {
    const s = this.state;
    this.o.audio.setIntensity(this.intensity());
    const t = this.o.theme;
    const legal = !this.covered && !this.broken && actor(s) === this.viewer ? legalActions(s) : [];
    const targets = this.targets(legal);
    if (this.showInfo && !targets.vertices) targets.heat = cornerHeat(s, t);
    else if (this.showInfo && targets.vertices && (s.phase === 'setupSettlement' || this.mode === 'settlement')) {
      const heat = cornerHeat(s, t);
      targets.heat = new Map([...heat].filter(([v]) => targets.vertices!.has(v)));
    }
    this.playersEl.replaceChildren(...s.players.map((p) => this.playerCard(p.id)));
    this.renderHarvest();
    const board = renderBoard(s, t, targets, { liveSea: true });
    this.boardHost.replaceChildren(board);
    this.fx.syncViewBox(board);
    this.panelEl.replaceChildren(
      ...[
        h(
          'div',
          { class: 'topbar' },
          h('div', { class: 'status' }, this.statusText()),
          h('button', { class: 'btn sm', 'data-tip': this.spectating ? 'Back to the menu' : 'Your game is saved after every move. This returns to the menu; use Resume game there to continue.', onclick: () => (this.state.phase === 'gameOver' ? this.o.onFinish(this.o.record) : this.o.onQuit()) }, this.state.phase === 'gameOver' ? '📊 Report' : this.spectating ? '⏏ Menu' : '💾 Save & menu'),
        ),
        this.racesView(),
        this.toast ? h('div', { class: 'toast' }, this.toast) : null,
        this.spectating ? this.spectatorControls() : null,
        this.showInfo ? insightPanel(s, t, this.rolls) : null,
        this.hidden || !this.me ? null : this.handView(),
        this.spectating ? null : this.controls(legal),
        h(
          'div',
          { class: 'log-wrap' },
          h('button', { class: 'link', onclick: () => ((this.logOpen = !this.logOpen), this.render()) }, this.logOpen ? 'Hide log' : 'Show log'),
          this.logOpen ? h('div', { class: 'log' }, ...this.log.slice(-80).reverse().map((l) => h('div', {}, l))) : h('div', { class: 'log-last' }, ...this.log.slice(-3).map((l) => h('div', {}, l))),
        ),
        h(
          'div',
          { class: 'row-links' },
          h('button', { class: 'link', onclick: () => (this.o.audio.toggleMusic(), this.render()) }, this.o.audio.musicOn ? '🔊 Music on' : '🔇 Music off'),
          this.volumeSlider(),
          h('button', { class: `link${this.showInfo ? ' on' : ''}`, onclick: () => ((this.showInfo = !this.showInfo), this.render()) }, this.showInfo ? '📊 Hide info' : '📊 Info'),
        ),
        this.spectating
          ? null
          : h(
              'div',
              { class: 'row-links' },
              h('button', { class: `toggle${this.auto.roll ? ' on' : ''}`, 'data-tip': 'Roll for you at the start of your turn. Waits if you could play a development card first.', onclick: () => this.toggleAuto('roll') }, `🎲 Auto-roll ${this.auto.roll ? 'on' : 'off'}`),
              h('button', { class: `toggle${this.auto.end ? ' on' : ''}`, 'data-tip': 'Ends your turn for you when you can neither build, buy, bank-trade nor play a card.', onclick: () => this.toggleAuto('end') }, `⏭ Auto-end ${this.auto.end ? 'on' : 'off'}`),
        ),
      ].filter((x): x is HTMLDivElement => !!x),
    );
    const modal = this.covered ? this.coverView() : this.spectating ? null : this.modal(legal);
    this.modalHost.replaceChildren(...(modal ? [modal] : []));
  }

  private coverView() {
    const p = this.state.players[this.viewer];
    return h(
      'div',
      { class: 'handover' },
      h('p', { class: 'muted' }, 'Hand-over'),
      h('h2', { style: `color:${this.o.theme.colors.players[p.id]}` }, `Pass to ${p.name}`),
      h('b', {}, String(Math.ceil((this.coverUntil - Date.now()) / 1000))),
      h('p', { class: 'muted' }, 'Cards stay hidden until the countdown ends.'),
    );
  }

  private volumeSlider() {
    const el = h('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(this.o.audio.musicVolume * 100), class: 'vol', 'aria-label': 'Music volume', 'data-tip': 'Music volume' }) as HTMLInputElement;
    el.addEventListener('input', () => this.o.audio.setMusicVolume(+el.value / 100));
    return el;
  }

  private spectatorControls() {
    const speed = h('input', { type: 'range', min: 0, max: 1500, step: 50, value: this.delay, class: 'slider' }) as HTMLInputElement;
    speed.addEventListener('input', () => (this.delay = +speed.value));
    const t = this.o.theme;
    return h(
      'div',
      { class: 'spectate' },
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn primary', onclick: () => { this.paused = !this.paused; if (this.timer) clearTimeout(this.timer); this.render(); this.schedule(); } }, this.paused ? '▶ Play' : '⏸ Pause'),
        h('button', { class: 'btn', disabled: !this.paused, onclick: () => this.stepOnce() }, 'Step'),
        h('button', { class: 'btn', onclick: () => { this.delay = 0; this.paused = false; if (this.timer) clearTimeout(this.timer); this.render(); this.schedule(); } }, '⏩ To the end'),
      ),
      h('label', { class: 'row muted' }, 'Speed', speed),
      ...this.state.players.map((p) =>
        h('div', { class: 'mini-hand' }, h('b', { style: `color:${t.colors.players[p.id]}` }, p.name), ' ', RESOURCES.map((r) => `${t.icons[r]}${p.hand[r]}`).join(' '), p.devCards.length ? ` · ${p.devCards.map((d) => t.names.dev[d.card]).join(', ')}` : ''),
      ),
    );
  }

  private trackHarvest(events: GameEvent[], at: number) {
    for (const ev of events) {
      if (ev.type === 'turnStarted') this.harvest = null;
      else if (ev.type === 'rolled') this.harvest = { total: ev.total, at, gains: new Map() };
      else if (ev.type === 'produced' && this.harvest) {
        const bag = this.harvest.gains.get(ev.player) ?? emptyBag();
        bag[ev.resource] += ev.amount;
        this.harvest.gains.set(ev.player, bag);
      }
    }
  }

  /** Who collected on this turn's roll, with each collector's hand size now. */
  private renderHarvest() {
    const hv = this.harvest;
    const show = !!hv && Date.now() >= hv.at;
    this.harvestEl.classList.toggle('hidden', !show);
    if (!hv || !show) return this.harvestEl.replaceChildren();
    const s = this.state;
    const t = this.o.theme;
    const rows = [...hv.gains].sort(([a], [b]) => a - b);
    this.harvestEl.replaceChildren(
      h('div', { class: 'hv-title' }, `🎲 ${hv.total}${rows.length ? '' : ': nobody collects'}`),
      ...rows.map(([id, bag]) =>
        h(
          'div',
          { class: 'hv-row' },
          h('b', { style: `color:${t.colors.players[id]}` }, s.players[id].name),
          h('span', { class: 'hv-gain' }, RESOURCES.filter((r) => bag[r]).map((r) => `+${bag[r]}${t.icons[r]}`).join(' ')),
          h('span', { class: 'hv-hand' }, `🂠${bagTotal(s.players[id].hand)}`),
        ),
      ),
    );
  }

  private playerCard(id: number) {
    const s = this.state;
    const p = s.players[id];
    const t = this.o.theme;
    const reveal = s.phase === 'gameOver' || (id === this.viewer && !this.hidden);
    const vp = reveal ? totalVP(s, id) : publicVP(s, id);
    const shown = publicVP(s, id);
    const hidden = id !== this.viewer && s.phase === 'gameOver' && vp !== shown;
    const active = actor(s) === id;
    return h(
      'div',
      { class: `pcard${active ? ' active' : ''}`, style: `--pc:${t.colors.players[id]}` },
      h('div', { class: 'pname' }, p.name),
      h('div', { class: 'pvp', 'data-tip': hidden ? `${vp - shown} hidden victory point card${vp - shown > 1 ? 's' : ''} revealed` : undefined }, hidden ? `${vp} VP (${shown} VP)` : `${vp} VP`),
      h(
        'div',
        { class: 'pstats', 'data-tip': `🂠 resource cards in hand · 🃏 development cards · 🛡 ${t.names.dev.knight}s played · 🛤 longest ${t.names.road.toLowerCase()}` },
        `🂠${bagTotal(p.hand)}  🃏${p.devCards.length}  🛡${p.playedKnights}  🛤${longestRoadLength(s, id)}`,
      ),
      h(
        'div',
        { class: 'pbadges' },
        s.longestRoadOwner === id ? h('span', { class: 'badge', 'data-tip': `${t.names.longestRoad}: +2 VP` }, `🛤 ${t.names.longestRoad}`) : null,
        s.largestArmyOwner === id ? h('span', { class: 'badge', 'data-tip': `${t.names.largestArmy}: +2 VP` }, `⚔ ${t.names.largestArmy}`) : null,
      ),
    );
  }

  private racesView() {
    const s = this.state;
    const t = this.o.theme;
    const name = (id: number | null) => (id === null ? null : s.players[id].name);
    const road = name(s.longestRoadOwner);
    const army = name(s.largestArmyOwner);
    const roadLen = s.longestRoadOwner === null ? 0 : longestRoadLength(s, s.longestRoadOwner);
    const armySize = s.largestArmyOwner === null ? 0 : s.players[s.largestArmyOwner].playedKnights;
    return h(
      'div',
      { class: 'races' },
      h('span', { 'data-tip': `+2 VP for the longest unbroken ${t.names.road.toLowerCase()}, at least ${s.config.longestRoadMin} long. A tie keeps it with the current holder.` }, `🛤 ${road ? `${road} (${roadLen})` : `nobody yet (needs ${s.config.longestRoadMin})`}`),
      h('span', { 'data-tip': `+2 VP for the most ${t.names.dev.knight}s played, at least ${s.config.largestArmyMin}.` }, `⚔ ${army ? `${army} (${armySize})` : `nobody yet (needs ${s.config.largestArmyMin})`}`),
      h('span', { 'data-tip': 'Development cards left in the deck.' }, `🃏 ${s.devDeck.length} left`),
      h('span', { class: 'bank-chip', 'data-tip': `Bank: ${RESOURCES.map((r) => `${t.icons[r]}${s.bank[r]}`).join(' ')}` }, '🏦 Bank'),
    );
  }

  private statusText(): string {
    const s = this.state;
    const t = this.o.theme;
    const a = actor(s);
    const who = s.players[a].name;
    if (s.phase === 'gameOver') return `🏆 ${s.players[s.winner!].name} wins!`;
    if (this.spectating) return this.paused ? `Paused · ${who} to act (${s.phase})` : `Watching · ${who} to act`;
    if (this.broken) return this.broken;
    if (this.covered) return `Passing to ${who}…`;
    if (a !== this.viewer) return `${who} is thinking…`;
    switch (s.phase) {
      case 'setupSettlement':
        return `Place a starting ${t.names.settlement.toLowerCase()} (tap a glowing corner).`;
      case 'setupRoad':
        return `Place a ${t.names.road.toLowerCase()} next to it.`;
      case 'roll':
        return 'Your turn: roll the dice.';
      case 'discard':
        return `Too many cards: discard ${s.pendingDiscards[a]}.`;
      case 'moveRobber':
        return `Move the ${t.names.robber} (tap a tile).`;
      case 'steal':
        return 'Choose who to steal from.';
      case 'roadBuilding':
        return `Place a free ${t.names.road.toLowerCase()} (${s.freeRoads} left).`;
      case 'tradeResponse':
        return 'A trade offer is open: accept, decline or counter.';
      case 'tradeChoose':
        return 'Pick who to trade with, or call it off.';
      case 'main':
        if (this.mode === 'road') return `Tap where to build a ${t.names.road.toLowerCase()}.`;
        if (this.mode === 'settlement') return `Tap where to build a ${t.names.settlement.toLowerCase()}.`;
        if (this.mode === 'city') return `Tap a ${t.names.settlement.toLowerCase()} to upgrade.`;
        return 'Build, trade, or end your turn.';
    }
  }

  private targets(legal: Action[]): BoardTargets {
    const t: BoardTargets = {};
    const vs = (type: Action['type']) => new Set(legal.filter((a) => a.type === type).map((a) => (a as { vertex: number }).vertex));
    const es = (type: Action['type']) => new Set(legal.filter((a) => a.type === type).map((a) => (a as { edge: number }).edge));
    const p = this.viewer;
    const s = this.state;
    if (s.phase === 'setupSettlement') {
      t.vertices = vs('placeSetupSettlement');
      t.onVertex = (v) => this.dispatch({ type: 'placeSetupSettlement', player: p, vertex: v });
    } else if (s.phase === 'setupRoad') {
      t.edges = es('placeSetupRoad');
      t.onEdge = (e) => this.dispatch({ type: 'placeSetupRoad', player: p, edge: e });
    } else if (s.phase === 'roadBuilding' || this.mode === 'road') {
      t.edges = es('buildRoad');
      t.onEdge = (e) => this.dispatch({ type: 'buildRoad', player: p, edge: e });
    } else if (this.mode === 'settlement') {
      t.vertices = vs('buildSettlement');
      t.onVertex = (v) => this.dispatch({ type: 'buildSettlement', player: p, vertex: v });
    } else if (this.mode === 'city') {
      t.vertices = vs('buildCity');
      t.onVertex = (v) => this.dispatch({ type: 'buildCity', player: p, vertex: v });
    } else if (s.phase === 'moveRobber') {
      t.hexes = new Set(legal.filter((a) => a.type === 'moveRobber').map((a) => (a as { hex: number }).hex));
      t.onHex = (hx) => this.dispatch({ type: 'moveRobber', player: p, hex: hx });
    }
    return t;
  }

  private handView() {
    const t = this.o.theme;
    const me = this.me;
    const s = this.state;
    return h(
      'div',
      { class: 'hand' },
      this.shared ? h('div', { class: 'hand-owner' }, `${me.name}'s cards`) : null,
      ...RESOURCES.map((r) =>
        h('div', { class: 'card', style: `--rc:${t.colors.terrain[r]}`, 'data-tip': resourceHelp(t, r) }, h('span', { class: 'icon' }, t.icons[r]), h('span', { class: 'count' }, String(me.hand[r]))),
      ),
      me.devCards.length
        ? h(
            'div',
            { class: 'devs' },
            ...me.devCards.map((d) =>
              h('span', { class: `dev${d.boughtTurn >= s.turn ? ' new' : ''}`, 'data-tip': devCardHelp(t, s.config, d.card) + (d.boughtTurn >= s.turn ? ' (bought this turn: playable from next turn)' : '') }, t.names.dev[d.card]),
            ),
          )
        : null,
    );
  }

  private controls(legal: Action[]) {
    const s = this.state;
    const t = this.o.theme;
    const p = this.viewer;
    if (this.covered || this.broken || actor(s) !== p) return h('div', { class: 'controls' });
    const has = (type: Action['type']) => legal.some((a) => a.type === type);
    const btn = (label: string, enabled: boolean, onclick: () => void, cls = '', tip?: string) => h('button', { class: `btn ${cls}`, disabled: !enabled, onclick, 'data-tip': tip }, label);
    const c = s.config.costs;
    const costStr = (b: ResourceBag) => RESOURCES.filter((r) => b[r]).map((r) => `${b[r]}${t.icons[r]}`).join('');
    const devBtns = [
      has('playKnight') && btn(`Play ${t.names.dev.knight}`, true, () => this.dispatch({ type: 'playKnight', player: p }), 'dev', devCardHelp(t, s.config, 'knight')),
      has('playRoadBuilding') && btn(`Play ${t.names.dev.roadBuilding}`, true, () => this.dispatch({ type: 'playRoadBuilding', player: p }), 'dev', devCardHelp(t, s.config, 'roadBuilding')),
      has('playYearOfPlenty') && btn(`Play ${t.names.dev.yearOfPlenty}`, true, () => this.pickResources(2, (rs) => this.dispatch({ type: 'playYearOfPlenty', player: p, resources: [rs[0], rs[1]] })), 'dev', devCardHelp(t, s.config, 'yearOfPlenty')),
      has('playMonopoly') && btn(`Play ${t.names.dev.monopoly}`, true, () => this.pickResources(1, (rs) => this.dispatch({ type: 'playMonopoly', player: p, resource: rs[0] })), 'dev', devCardHelp(t, s.config, 'monopoly')),
    ].filter(Boolean) as HTMLElement[];

    if (s.phase === 'roll') return h('div', { class: 'controls' }, btn('🎲 Roll', true, () => this.dispatch({ type: 'roll', player: p }), 'primary'), ...devBtns);
    if (s.phase === 'steal')
      return h(
        'div',
        { class: 'controls' },
        ...(s.stealCandidates.length
          ? s.stealCandidates.map((v) => btn(`Steal from ${s.players[v].name} (${bagTotal(s.players[v].hand)} cards)`, true, () => this.dispatch({ type: 'steal', player: p, victim: v })))
          : [btn('Nobody to steal from', true, () => this.dispatch({ type: 'steal', player: p, victim: null }))]),
      );
    if (s.phase !== 'main') return h('div', { class: 'controls' });
    const toggle = (m: Mode) => () => ((this.mode = this.mode === m ? null : m), this.render());
    return h(
      'div',
      { class: 'controls' },
      btn(`${t.names.road} ${costStr(c.road)}`, has('buildRoad'), toggle('road'), this.mode === 'road' ? 'on' : '', buildHelp(t, s.config, 'road')),
      btn(`${t.names.settlement} ${costStr(c.settlement)}`, has('buildSettlement'), toggle('settlement'), this.mode === 'settlement' ? 'on' : '', buildHelp(t, s.config, 'settlement')),
      btn(`${t.names.city} ${costStr(c.city)}`, has('buildCity'), toggle('city'), this.mode === 'city' ? 'on' : '', buildHelp(t, s.config, 'city')),
      btn(`Dev card ${costStr(c.dev)}`, has('buyDev'), () => this.dispatch({ type: 'buyDev', player: p }), '', buildHelp(t, s.config, 'dev')),
      btn('🔁 Trade', true, () => {
        this.mode = 'trade';
        this.bank = { give: null, get: null };
        this.offer = { give: emptyBag(), get: emptyBag() };
        this.render();
      }),
      ...devBtns,
      btn('End turn ⏭', true, () => this.dispatch({ type: 'endTurn', player: p }), 'primary'),
    );
  }

  private responsesView() {
    const tr = this.state.pendingTrade;
    if (!tr) return null;
    const t = this.o.theme;
    return h(
      'div',
      { class: 'answers' },
      ...tr.order.map((o) => {
        const r = tr.responses[o];
        const label = r.kind === 'pending' ? '…' : r.kind === 'accept' ? '✅ accepts' : r.kind === 'reject' ? '✋ declines' : `🔄 counters ${RESOURCES.filter((x) => r.get[x]).map((x) => `${r.get[x]}${t.icons[x]}`).join('')} for ${RESOURCES.filter((x) => r.give[x]).map((x) => `${r.give[x]}${t.icons[x]}`).join('')}`;
        return h('div', { class: 'muted' }, `${this.state.players[o].name}: ${label}`);
      }),
    );
  }

  private pickResources(n: number, done: (rs: Resource[]) => void) {
    const t = this.o.theme;
    const chosen: Resource[] = [];
    const overlay = h('div', { class: 'modal' });
    const box = h('div', { class: 'modal-box' });
    const redraw = () => {
      clear(box);
      box.append(
        h('h3', {}, n === 1 ? 'Choose a resource' : `Choose ${n} resources (${chosen.length}/${n})`),
        h(
          'div',
          { class: 'res-row' },
          ...RESOURCES.map((r) =>
            h('button', {
              class: 'btn res',
              onclick: () => {
                chosen.push(r);
                if (chosen.length === n) {
                  overlay.remove();
                  done(chosen);
                } else redraw();
              },
            }, `${t.icons[r]} ${t.names.resources[r]}`),
          ),
        ),
        h('button', { class: 'link', onclick: () => overlay.remove() }, 'Cancel'),
      );
    };
    redraw();
    overlay.append(box);
    this.root.append(overlay);
  }

  private modal(legal: Action[]): HTMLElement | null {
    const s = this.state;
    const t = this.o.theme;
    const p = this.viewer;
    if (this.broken || actor(s) !== p) return null;


    if (s.phase === 'discard') {
      const need = s.pendingDiscards[p];
      const sel = this.discardSel;
      const total = bagTotal(sel);
      return h(
        'div',
        { class: 'modal' },
        h(
          'div',
          { class: 'modal-box' },
          h('h3', {}, `Discard ${need} cards (${total}/${need})`),
          ...RESOURCES.map((r) =>
            h(
              'div',
              { class: 'stepper' },
              h('span', {}, `${t.icons[r]} ${t.names.resources[r]} (${this.me.hand[r]})`),
              h('button', { class: 'btn sm', disabled: sel[r] <= 0, onclick: () => (sel[r]--, this.render()) }, '−'),
              h('b', {}, String(sel[r])),
              h('button', { class: 'btn sm', disabled: sel[r] >= this.me.hand[r] || total >= need, onclick: () => (sel[r]++, this.render()) }, '+'),
            ),
          ),
          h('button', { class: 'btn primary', disabled: total !== need, onclick: () => { const cards = { ...sel }; this.discardSel = emptyBag(); this.dispatch({ type: 'discard', player: p, cards }); } }, 'Discard'),
        ),
      );
    }

    const bagStr = (b: ResourceBag) => RESOURCES.filter((r) => b[r]).map((r) => `${b[r]}${t.icons[r]}`).join(' ') || 'nothing';
    const stepRows = (o: { give: ResourceBag; get: ResourceBag }, giveLabel: string, getLabel: string, giveMax: (r: Resource) => number, getMax: (r: Resource) => number) => {
      const row = (label: string, bag: ResourceBag, other: ResourceBag, max: (r: Resource) => number) =>
        h('div', {}, h('p', { class: 'muted' }, label), ...RESOURCES.map((r) =>
          h('div', { class: 'stepper' },
            h('span', {}, `${t.icons[r]} ${t.names.resources[r]}`),
            h('button', { class: 'btn sm', disabled: bag[r] <= 0, onclick: () => (bag[r]--, this.render()) }, '−'),
            h('b', {}, String(bag[r])),
            h('button', { class: 'btn sm', disabled: bag[r] >= max(r), onclick: () => (bag[r]++, (other[r] = 0), this.render()) }, '+'),
          )));
      return [row(giveLabel, o.give, o.get, giveMax), row(getLabel, o.get, o.give, getMax)];
    };

    if (this.noDeal) {
      const nd = this.noDeal;
      const close = () => ((this.noDeal = null), this.render(), this.schedule());
      return h(
        'div',
        { class: 'modal' },
        h(
          'div',
          { class: 'modal-box' },
          h('h3', {}, 'Answers to your offer'),
          h('p', { class: 'muted' }, `You offered ${bagStr(nd.give)} for ${bagStr(nd.get)}.`),
          ...nd.order.map((o) => h('div', { class: 'answer no' }, `✋ ${s.players[o].name} declines`)),
          h('button', { class: 'btn', onclick: close }, 'Withdraw offer'),
        ),
      );
    }

    if (s.phase === 'tradeResponse' && s.pendingTrade) {
      const tr = s.pendingTrade;
      const c = this.counter;
      const canAccept = legal.some((a) => a.type === 'respondTrade' && a.accept);
      const proposer = s.players[tr.from];
      const counterValid = bagTotal(c.give) > 0 && bagTotal(c.get) > 0;
      return h(
        'div',
        { class: 'modal' },
        h(
          'div',
          { class: 'modal-box' },
          h('h3', {}, `${proposer.name} offers everyone a trade`),
          h('p', {}, `You'd get ${bagStr(tr.give)} and give ${bagStr(tr.get)}.`),
          this.responsesView(),
          h('div', { class: 'res-row' },
            h('button', { class: 'btn primary', disabled: !canAccept, onclick: () => this.dispatch({ type: 'respondTrade', player: p, accept: true }) }, 'Accept'),
            h('button', { class: 'btn', onclick: () => this.dispatch({ type: 'respondTrade', player: p, accept: false }) }, 'Decline'),
            h('button', { class: `btn${this.countering ? ' on' : ''}`, onclick: () => { this.countering = !this.countering; this.counter = { give: { ...tr.give }, get: { ...tr.get } }; this.render(); } }, 'Counter…'),
          ),
          this.countering
            ? h(
                'div',
                { class: 'counter' },
                h('p', { class: 'muted' }, `Propose different terms. ${proposer.name} then accepts or declines.`),
                ...stepRows(c, `${proposer.name} gives you`, 'You give', () => bagTotal(proposer.hand), (r) => this.me.hand[r]),
                h('button', { class: 'btn primary', disabled: !counterValid, onclick: () => { this.countering = false; this.dispatch({ type: 'counterTrade', player: p, give: { ...c.give }, get: { ...c.get } }); } }, 'Send counter'),
              )
            : null,
        ),
      );
    }

    if (s.phase === 'tradeChoose' && s.pendingTrade) {
      const tr = s.pendingTrade;
      return h(
        'div',
        { class: 'modal' },
        h(
          'div',
          { class: 'modal-box' },
          h('h3', {}, 'Answers to your offer'),
          h('p', { class: 'muted' }, `You offered ${bagStr(tr.give)} for ${bagStr(tr.get)}.`),
          ...tr.order.map((o) => {
            const r = tr.responses[o];
            const name = s.players[o].name;
            if (r.kind === 'accept')
              return h('div', { class: 'answer ok' }, h('span', {}, `✅ ${name} accepts`), h('button', { class: 'btn primary sm', onclick: () => this.dispatch({ type: 'confirmTrade', player: p, with: o }) }, 'Trade'));
            if (r.kind === 'counter')
              return h('div', { class: 'answer counter' }, h('span', {}, `🔄 ${name}: you give ${bagStr(r.give)}, get ${bagStr(r.get)}`), h('button', { class: 'btn sm', disabled: !RESOURCES.every((x) => s.players[p].hand[x] >= r.give[x]), title: 'You need the cards this counter asks for', onclick: () => this.dispatch({ type: 'acceptCounter', player: p, from: o }) }, 'Accept counter'));
            return h('div', { class: 'answer no' }, `✋ ${name} declines`);
          }),
          h('button', { class: 'btn', onclick: () => this.dispatch({ type: 'cancelTrade', player: p }) }, 'Withdraw offer'),
        ),
      );
    }

    if (this.mode === 'trade') {
      const tabs = h('div', { class: 'tabs' },
        h('button', { class: `tab${this.tradeTab === 'players' ? ' on' : ''}`, onclick: () => ((this.tradeTab = 'players'), this.render()) }, 'Players (public offer)'),
        h('button', { class: `tab${this.tradeTab === 'bank' ? ' on' : ''}`, onclick: () => ((this.tradeTab = 'bank'), this.render()) }, 'Bank / port'),
      );
      const close = h('button', { class: 'btn', onclick: () => ((this.mode = null), this.render()) }, 'Close');
      let body: HTMLElement;
      if (this.tradeTab === 'bank') {
        const b = this.bank;
        const ports = Object.keys(s.buildings)
          .filter((v) => s.buildings[+v].owner === p && s.board.vertices[+v].port)
          .map((v) => s.board.vertices[+v].port!);
        const portText = ports.length
          ? `Your ports: ${[...new Set(ports)].map((k) => (k === 'generic' ? `${s.config.genericPortRate}:1 any` : `${s.config.specificPortRate}:1 ${t.icons[k]}`)).join(', ')}`
          : `No ports yet: everything trades at ${s.config.bankRate}:1. Build on a ⚓ coast spot for better rates.`;
        body = h('div', {},
          h('p', { class: 'muted' }, portText),
          h('p', { class: 'muted' }, 'Give (your rate shown)'),
          h('div', { class: 'res-row' }, ...RESOURCES.map((r) => {
            const rate = tradeRate(s, p, r);
            return h('button', { class: `btn res${b.give === r ? ' on' : ''}`, disabled: this.me.hand[r] < rate, title: `${rate}:1`, onclick: () => ((b.give = r), this.render()) }, `${rate}${t.icons[r]} → 1`);
          })),
          h('p', { class: 'muted' }, 'Get'),
          h('div', { class: 'res-row' }, ...RESOURCES.map((r) => h('button', { class: `btn res${b.get === r ? ' on' : ''}`, disabled: r === b.give || s.bank[r] <= 0, onclick: () => ((b.get = r), this.render()) }, `1${t.icons[r]}`))),
          h('div', { class: 'res-row' },
            h('button', { class: 'btn primary', disabled: !b.give || !b.get || b.give === b.get || this.me.hand[b.give] < tradeRate(s, p, b.give), onclick: () => this.dispatch({ type: 'bankTrade', player: p, give: b.give!, get: b.get! }) }, 'Trade with bank'),
            close,
          ),
        );
      } else {
        const o = this.offer;
        const valid = bagTotal(o.give) > 0 && bagTotal(o.get) > 0;
        const left = 3 - s.tradeOffersThisTurn;
        body = h('div', {},
          h('p', { class: 'muted' }, `Goes to every player. You choose who to trade with from those who accept or counter. ${left} offer${left === 1 ? '' : 's'} left this turn.`),
          ...stepRows(o, 'You give', 'You get', (r) => this.me.hand[r], () => 9),
          h('div', { class: 'res-row' },
            h('button', { class: 'btn primary', disabled: !valid || left <= 0, onclick: () => this.dispatch({ type: 'offerTrade', player: p, give: { ...o.give }, get: { ...o.get } }) }, '📣 Offer to everyone'),
            close,
          ),
        );
      }
      return h('div', { class: 'modal' }, h('div', { class: 'modal-box' }, h('h3', {}, 'Trade'), tabs, body));
    }
    return null;
  }
}

const isResource = (r: unknown) => (RESOURCES as readonly unknown[]).includes(r);

/** The engine does not check these resource fields; that only matters for moves from another device. */
function wellFormed(a: Action): boolean {
  if (a.type === 'bankTrade') return isResource(a.give) && isResource(a.get);
  if (a.type === 'playMonopoly') return isResource(a.resource);
  if (a.type === 'playYearOfPlenty') return Array.isArray(a.resources) && a.resources.length === 2 && a.resources.every(isResource);
  return true;
}

function replayInitial(rec: GameRecord): GameState {
  return createGame(rec.seed, rec.players, rec.rules, rec.first ?? 0);
}
