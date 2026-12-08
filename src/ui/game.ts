import type { Bot } from '../bots/types';
import { actor, applyAction, createGame, IllegalAction, legalActions, longestRoadLength, publicVP, totalVP, tradeRate } from '../engine/game';
import { replay, type GameRecord } from '../engine/record';
import { type Action, type GameEvent, type GameState, type Resource, type ResourceBag, RESOURCES, bagTotal, emptyBag } from '../engine/types';
import type { Theme } from '../themes/theme';
import { saveInProgress } from '../store/history';
import { renderBoard, type BoardTargets } from './board';
import { clear, h } from './dom';
import { DiceOverlay } from './dice';
import { formatEvents } from './format';
import { Fx } from './fx';
import { Sea } from './sea';

type Mode = null | 'road' | 'settlement' | 'city' | 'bank' | 'offer';

export interface GameScreenOptions {
  record: GameRecord;
  theme: Theme;
  bots: Record<number, Bot>;
  /** -1 when spectating a bots-only game. */
  human: number;
  botDelay: number;
  spectator?: boolean;
  onFinish: (rec: GameRecord) => void;
  onQuit: () => void;
  audio: {
    sfx: (k: 'roll' | 'build' | 'steal' | 'win') => void;
    setIntensity: (n: number) => void;
    toggleMusic: () => void;
    readonly musicOn: boolean;
  };
}

export class GameScreen {
  private state: GameState;
  private mode: Mode = null;
  private log: string[] = [];
  private toast = '';
  private timer: number | null = null;
  private destroyed = false;
  private offer = { to: -1, give: emptyBag(), get: emptyBag() };
  private bank: { give: Resource | null; get: Resource | null } = { give: null, get: null };
  private discardSel = emptyBag();
  private logOpen = false;
  private paused = false;
  private delay: number;
  private lastWasRoll = false;
  private sea: Sea;
  private dice = new DiceOverlay();
  private fx = new Fx();
  private playersEl = h('div', { class: 'players' });
  private boardHost = h('div', { class: 'board-host' });
  private panelEl = h('div', { class: 'panel' });
  private modalHost = h('div', {});

  constructor(private root: HTMLElement, private o: GameScreenOptions) {
    // Rebuild from the record so a resumed game is identical to the original.
    const steps = replay(o.record);
    this.state = steps.length ? steps[steps.length - 1].after : replayInitial(o.record);
    for (const st of steps) this.log.push(...formatEvents(st.after, st.events, o.theme));
    this.delay = o.botDelay;
    this.sea = new Sea(o.theme);
    const boardWrap = h('div', { class: 'board-wrap' }, this.sea.canvas, this.boardHost, this.fx.svg, this.dice.el);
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

  destroy() {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    this.sea.destroy();
  }

  private get spectating() {
    return !!this.o.spectator;
  }

  /** The hand shown in the panel: yours, or the acting bot's when spectating. */
  private get me() {
    return this.state.players[this.spectating ? actor(this.state) : this.o.human];
  }

  private rollAnimMs() {
    return this.delay < 120 ? 0 : Math.min(900, 350 + this.delay);
  }

  private dispatch(a: Action) {
    try {
      const r = applyAction(this.state, a);
      this.state = r.state;
      this.o.record.actions.push(a);
      this.log.push(...formatEvents(r.state, r.events, this.o.theme));
      this.lastWasRoll = false;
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
      this.toast = '';
      if (!this.spectating) saveInProgress(this.state.phase === 'gameOver' ? null : this.o.record);
    } catch (e) {
      if (e instanceof IllegalAction) this.toast = e.message;
      else throw e;
    }
    this.mode = null;
    this.render();
    this.schedule();
  }

  private schedule() {
    if (this.destroyed) return;
    if (this.state.phase === 'gameOver') {
      this.timer = window.setTimeout(() => this.o.onFinish(this.o.record), 1200);
      return;
    }
    const p = actor(this.state);
    const bot = this.o.bots[p];
    if (!bot || this.paused) return;
    const wait = this.delay + (this.lastWasRoll ? this.rollAnimMs() : 0);
    this.timer = window.setTimeout(() => {
      if (this.destroyed || this.paused) return;
      this.dispatch(bot.chooseAction(this.state, p));
    }, wait);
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

  private stepOnce() {
    const p = actor(this.state);
    const bot = this.o.bots[p];
    if (bot && this.state.phase !== 'gameOver') this.dispatch(bot.chooseAction(this.state, p));
  }

  // ------------------------------------------------------------- rendering

  /** 0 during setup, 1 in normal play, 2 once anyone is within 2 VP of winning. */
  private intensity(): number {
    const s = this.state;
    if (s.phase === 'setupSettlement' || s.phase === 'setupRoad') return 0;
    const top = Math.max(...s.players.map((p) => (p.id === this.o.human ? totalVP(s, p.id) : publicVP(s, p.id))));
    return top >= s.config.vpToWin - 2 ? 2 : 1;
  }

  private render() {
    const s = this.state;
    this.o.audio.setIntensity(this.intensity());
    const t = this.o.theme;
    const legal = !this.spectating && actor(s) === this.o.human ? legalActions(s) : [];
    const targets = this.targets(legal);
    this.playersEl.replaceChildren(...s.players.map((p) => this.playerCard(p.id)));
    const board = renderBoard(s, t, targets, { liveSea: true });
    this.boardHost.replaceChildren(board);
    this.fx.syncViewBox(board);
    this.panelEl.replaceChildren(
      ...[
        h('div', { class: 'status' }, this.statusText()),
        this.toast ? h('div', { class: 'toast' }, this.toast) : null,
        this.spectating ? this.spectatorControls() : null,
        this.handView(),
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
          h('button', { class: 'link quit', onclick: () => (this.spectating || confirm('Leave this game? It is saved and you can resume it.')) && this.o.onQuit() }, 'Menu'),
          h('button', { class: 'link', onclick: () => (this.o.audio.toggleMusic(), this.render()) }, this.o.audio.musicOn ? '🔊 Music on' : '🔇 Music off'),
        ),
      ].filter((x): x is HTMLDivElement => !!x),
    );
    const modal = this.spectating ? null : this.modal(legal);
    this.modalHost.replaceChildren(...(modal ? [modal] : []));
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

  private playerCard(id: number) {
    const s = this.state;
    const p = s.players[id];
    const t = this.o.theme;
    const vp = id === this.o.human ? totalVP(s, id) : publicVP(s, id);
    const active = actor(s) === id;
    return h(
      'div',
      { class: `pcard${active ? ' active' : ''}`, style: `--pc:${t.colors.players[id]}` },
      h('div', { class: 'pname' }, p.name),
      h('div', { class: 'pvp' }, `${vp} VP`),
      h(
        'div',
        { class: 'pstats' },
        `🂠${bagTotal(p.hand)}  🃏${p.devCards.length}  🛡${p.playedKnights}  🛤${longestRoadLength(s, id)}`,
      ),
      h(
        'div',
        { class: 'pbadges' },
        s.longestRoadOwner === id ? h('span', { title: t.names.longestRoad }, '🏅') : null,
        s.largestArmyOwner === id ? h('span', { title: t.names.largestArmy }, '🛡️') : null,
      ),
    );
  }

  private statusText(): string {
    const s = this.state;
    const t = this.o.theme;
    const a = actor(s);
    const who = s.players[a].name;
    if (s.phase === 'gameOver') return `🏆 ${s.players[s.winner!].name} wins!`;
    if (this.spectating) return this.paused ? `Paused · ${who} to act (${s.phase})` : `Watching · ${who} to act`;
    if (a !== this.o.human) return `${who} is thinking…`;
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
        return 'You have a trade offer.';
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
    const p = this.o.human;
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
      ...RESOURCES.map((r) =>
        h('div', { class: 'card', style: `--rc:${t.colors.terrain[r]}`, title: t.names.resources[r] }, h('span', { class: 'icon' }, t.icons[r]), h('span', { class: 'count' }, String(me.hand[r]))),
      ),
      me.devCards.length
        ? h(
            'div',
            { class: 'devs' },
            ...me.devCards.map((d) => h('span', { class: `dev${d.boughtTurn >= s.turn ? ' new' : ''}` }, t.names.dev[d.card])),
          )
        : null,
    );
  }

  private controls(legal: Action[]) {
    const s = this.state;
    const t = this.o.theme;
    const p = this.o.human;
    if (actor(s) !== p) return h('div', { class: 'controls' });
    const has = (type: Action['type']) => legal.some((a) => a.type === type);
    const btn = (label: string, enabled: boolean, onclick: () => void, cls = '') => h('button', { class: `btn ${cls}`, disabled: !enabled, onclick }, label);
    const c = s.config.costs;
    const costStr = (b: ResourceBag) => RESOURCES.filter((r) => b[r]).map((r) => `${b[r]}${t.icons[r]}`).join('');
    const devBtns = [
      has('playKnight') && btn(`Play ${t.names.dev.knight}`, true, () => this.dispatch({ type: 'playKnight', player: p }), 'dev'),
      has('playRoadBuilding') && btn(`Play ${t.names.dev.roadBuilding}`, true, () => this.dispatch({ type: 'playRoadBuilding', player: p }), 'dev'),
      has('playYearOfPlenty') && btn(`Play ${t.names.dev.yearOfPlenty}`, true, () => this.pickResources(2, (rs) => this.dispatch({ type: 'playYearOfPlenty', player: p, resources: [rs[0], rs[1]] })), 'dev'),
      has('playMonopoly') && btn(`Play ${t.names.dev.monopoly}`, true, () => this.pickResources(1, (rs) => this.dispatch({ type: 'playMonopoly', player: p, resource: rs[0] })), 'dev'),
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
      btn(`${t.names.road} ${costStr(c.road)}`, has('buildRoad'), toggle('road'), this.mode === 'road' ? 'on' : ''),
      btn(`${t.names.settlement} ${costStr(c.settlement)}`, has('buildSettlement'), toggle('settlement'), this.mode === 'settlement' ? 'on' : ''),
      btn(`${t.names.city} ${costStr(c.city)}`, has('buildCity'), toggle('city'), this.mode === 'city' ? 'on' : ''),
      btn(`Dev card ${costStr(c.dev)}`, has('buyDev'), () => this.dispatch({ type: 'buyDev', player: p })),
      btn('Bank / port', has('bankTrade'), () => ((this.mode = 'bank'), (this.bank = { give: null, get: null }), this.render())),
      btn('Offer trade', bagTotal(this.me.hand) > 0 && s.tradeOffersThisTurn < 3, () => ((this.mode = 'offer'), (this.offer = { to: -1, give: emptyBag(), get: emptyBag() }), this.render())),
      ...devBtns,
      btn('End turn ⏭', true, () => this.dispatch({ type: 'endTurn', player: p }), 'primary'),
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
    const p = this.o.human;
    if (actor(s) !== p) return null;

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

    if (s.phase === 'tradeResponse' && s.pendingTrade) {
      const tr = s.pendingTrade;
      const bagStr = (b: ResourceBag) => RESOURCES.filter((r) => b[r]).map((r) => `${b[r]} ${t.icons[r]}`).join(' ');
      return h(
        'div',
        { class: 'modal' },
        h(
          'div',
          { class: 'modal-box' },
          h('h3', {}, `${s.players[tr.from].name} offers a trade`),
          h('p', {}, `You get ${bagStr(tr.give)} and give ${bagStr(tr.get)}.`),
          h('div', { class: 'res-row' },
            h('button', { class: 'btn primary', disabled: !legal.some((a) => a.type === 'respondTrade' && a.accept), onclick: () => this.dispatch({ type: 'respondTrade', player: p, accept: true }) }, 'Accept'),
            h('button', { class: 'btn', onclick: () => this.dispatch({ type: 'respondTrade', player: p, accept: false }) }, 'Decline'),
          ),
        ),
      );
    }

    if (this.mode === 'bank') {
      const b = this.bank;
      return h(
        'div',
        { class: 'modal' },
        h(
          'div',
          { class: 'modal-box' },
          h('h3', {}, 'Trade with the bank'),
          h('p', { class: 'muted' }, 'Give'),
          h('div', { class: 'res-row' }, ...RESOURCES.map((r) => {
            const rate = tradeRate(s, p, r);
            return h('button', { class: `btn res${b.give === r ? ' on' : ''}`, disabled: this.me.hand[r] < rate, onclick: () => ((b.give = r), this.render()) }, `${rate}${t.icons[r]}`);
          })),
          h('p', { class: 'muted' }, 'Get'),
          h('div', { class: 'res-row' }, ...RESOURCES.map((r) => h('button', { class: `btn res${b.get === r ? ' on' : ''}`, disabled: r === b.give || s.bank[r] <= 0, onclick: () => ((b.get = r), this.render()) }, `1${t.icons[r]}`))),
          h('div', { class: 'res-row' },
            h('button', { class: 'btn primary', disabled: !b.give || !b.get || b.give === b.get, onclick: () => this.dispatch({ type: 'bankTrade', player: p, give: b.give!, get: b.get! }) }, 'Trade'),
            h('button', { class: 'btn', onclick: () => ((this.mode = null), this.render()) }, 'Cancel'),
          ),
        ),
      );
    }

    if (this.mode === 'offer') {
      const o = this.offer;
      const row = (label: string, bag: ResourceBag, max: (r: Resource) => number) =>
        h('div', {}, h('p', { class: 'muted' }, label), ...RESOURCES.map((r) =>
          h('div', { class: 'stepper' },
            h('span', {}, `${t.icons[r]} ${t.names.resources[r]}`),
            h('button', { class: 'btn sm', disabled: bag[r] <= 0, onclick: () => (bag[r]--, this.render()) }, '−'),
            h('b', {}, String(bag[r])),
            h('button', { class: 'btn sm', disabled: bag[r] >= max(r), onclick: () => (bag[r]++, ((bag === o.give ? o.get : o.give)[r] = 0), this.render()) }, '+'),
          )));
      const valid = o.to >= 0 && bagTotal(o.give) > 0 && bagTotal(o.get) > 0;
      return h(
        'div',
        { class: 'modal' },
        h(
          'div',
          { class: 'modal-box' },
          h('h3', {}, 'Offer a trade'),
          h('div', { class: 'res-row' }, ...s.players.filter((x) => x.id !== p).map((x) =>
            h('button', { class: `btn${o.to === x.id ? ' on' : ''}`, onclick: () => ((o.to = x.id), this.render()) }, `${x.name} (${bagTotal(x.hand)})`))),
          row('You give', o.give, (r) => this.me.hand[r]),
          row('You get', o.get, () => 9),
          h('div', { class: 'res-row' },
            h('button', { class: 'btn primary', disabled: !valid, onclick: () => this.dispatch({ type: 'offerTrade', player: p, to: o.to, give: { ...o.give }, get: { ...o.get } }) }, 'Send offer'),
            h('button', { class: 'btn', onclick: () => ((this.mode = null), this.render()) }, 'Cancel'),
          ),
        ),
      );
    }
    return null;
  }
}

function replayInitial(rec: GameRecord): GameState {
  return createGame(rec.seed, rec.players, rec.rules);
}
