# Hexmoor

An offline hex-island trading game (the base-game ruleset of the genre, 4 players: you + 3 hard bots)
that runs in a phone or desktop browser and installs as a PWA. Every game is recorded, so you can
replay it, read the full log, and get a chess-engine-style review of every decision you made.

## Run

```bash
npm install
npm run dev        # http://127.0.0.1:5173 (bound to localhost only)
npm test           # rules, bots, analysis
npm run build      # typecheck + production build into dist/ (with service worker)
npm run preview    # serve dist/ on 127.0.0.1:4173
```

To play on a phone, serve `dist/` from somewhere the phone can reach. Nothing is exposed by default.

## What's in it

| Area | Where | Notes |
|---|---|---|
| Rules engine | `src/engine/` | Pure TypeScript, deterministic (seeded RNG in state). `applyAction(state, action)` → new state + events. Full base rules: snake setup, production with bank shortages, 7 → discard/robber/steal, roads/settlements/cities, ports 3:1/2:1, bank and player trades, 25 dev cards, longest road, largest army, 10 VP. |
| Records & replay | `src/engine/record.ts` | A game = seed + rules + players + action list. Replaying is exact, which drives the replay viewer, the log, the move review and (later) multiplayer sync. |
| Rules config | `src/engine/config.ts` | Board radius, tile mix, number tokens, yield per tile, costs, deck, ports, VP target, discard limit, player count. `BIG_ISLAND_RULES` is an example variant. `validateRules` checks a config. |
| Themes | `src/themes/theme.ts` | Names, icons, colours, optional tile images, music loop and SFX. Swap or add a theme without touching rules. |
| Bots | `src/bots/` | `Bot` interface (`chooseAction`). `HardBot`: evaluation-driven search with trade lookahead, expected-value steals and dev draws, 1:1 trade offers. `LearnedBot` (`learned.ts`): HardBot with evaluator parameters from `weights/tuned-params.json`, tuned by self-play. `EvolvedBot`: HardBot whose evaluator is a linear model over raw per-player features (`features.ts`, `model.ts`), weights in `weights/evolved.json`, evolved from zero. `EasyBot`: Self-taught that picks one of its 2nd-5th best moves on 35% of decisions (11% wins vs 3 Hard, Hard itself 28%). Players see levels 1 Easy (`easy`), 2 Normal (`hard`), 3 Strong (`evolved`), 4 Very strong (`learned`), 5 Expert (`raw`). Each seat's bot kind is stored in the game record (`PlayerSpec.bot`). In the app, bots decide in a Web Worker (`src/bots/bot-worker.ts`, `src/ui/bot-runner.ts`) and fall back to the page thread if the worker fails. |
| Evaluation | `src/bots/eval.ts` | Hand-made position evaluator, in VP-equivalent points, used by the hand-tuned bots. The post-game review grades with the Expert (Self-taught) network (`src/analysis/review.ts`). |
| Luck stats | `src/analysis/luck.ts` | Dice histogram vs expected and a fairness verdict; per player cards from rolls vs expected from their placements, early-roll weighted luck, luck percentile, robber blocks, steals, discards, per-number hits. |
| Building ROI | `src/analysis/roi.ts` | Per settlement/city: cost, cards produced vs expected, payback in rolls (cities count only the upgrade's extra). |
| Move review | `src/analysis/review.ts` | Every decision graded Best / Excellent / Good / Inaccuracy / Mistake / Blunder by eval loss vs the best legal move; accuracy %; losses by category. |
| History | `src/store/history.ts` | Per-game summaries in localStorage (forever) + last 50 full records; coaching insights combine this game with your history. |
| UI | `src/ui/` | SVG board, play screen, post-game report (Summary, Luck & fun, Move review, Building ROI, Replay, Log), history page. Games can be exported/imported as JSON. |

## Tooling

- `BENCH=1 npx vitest run tests/bench.test.ts --silent=false`: 20 hard-bot games, win spread and speed.
- `OUT=/tmp/sample.json npx vitest run tests/sample.test.ts`: writes a finished sample game for import.
- `node scripts/screens.mjs <dir>` with `npx vite preview --port 5174` running: Playwright screenshot smoke test (desktop + phone).
- `node scripts/e2e-{trade,resume,tips,music,info,auto}.mjs`: focused UI checks (same server).
- `node scripts/e2e-watch.mjs <dir>` with a server on 127.0.0.1:5174: watches a bots-only game (dice, sea ripple, pause/step/to-the-end, report perspective).
- `node scripts/e2e-hotseat.mjs <dir>` with the dev server on 127.0.0.1:5173: two people and a bot pass the device (hand-over cover hides every hand, trade between the two people), then a one-person game shows no cover.
- `node scripts/e2e-online.mjs <dir>` with the dev server on 127.0.0.1:5173: two browser contexts connect with the codes, play a two-person game with a bot and a trade between the two people, compare both engine states after every move, check each side shows only its own hand, then disconnect and resume.
- `node scripts/e2e-full.mjs <dir>` with `npx vite preview --port 5174` running: plays a whole game as the human through the UI and checks the report and history.

## What bots can see

Every bot decides on `observe(state, me)` (`src/bots/view.ts`), never on the real state, in the game and in training. Opponents' hands come from public card counting (`state.beliefs`, `src/engine/belief.ts`): everything is public except a steal you were not part of, which shows only that a card moved. Opponents' development cards and the deck order are redealt at random from the cards you have not seen. `tests/hidden.test.ts` checks that swapping hidden cards or the stolen resource does not change any bot's move.

## Player count

2, 3 or 4 players, picked on the home screen. `rulesForPlayers()` in `src/engine/config.ts` applies a preset's `byPlayerCount` overrides; that is where special two-player rules go.

## Playing with friends on one device

On the home screen, set **People playing on this device** (up to the player count) and type each person's name; bots take the
remaining seats. Whenever the move passes from one person to another (their turn, answering a trade offer, a counter-offer
coming back, discarding on a 7), the screen is covered with "Pass to <name>" for the **Hand-over pause** (default 3 seconds,
0 switches straight away) and then shows only that person's cards. While a bot plays, nobody's cards are shown. A person
left as "You" or with no name plays as "Player N". The game report lets you pick whose moves to review.

## Playing online

Two browsers connect directly to each other (WebRTC data channel); there is no game server, so it works from a static
host. On the menu, the host picks **Host online game**, chooses who plays each seat (Host, Guest or a bot; the player
count and rules come from the menu) and presses **Create invite code**. They send that code to the other person by any
chat. The guest picks **Join online game**, pastes it, presses **Create answer code** and sends the answer back; the
host pastes it and presses **Connect**. The game starts on both sides with the guest's name from their own menu.

The host creates the game and runs the bots. Both browsers run the same rules engine on the same move list: each side
sends only its own moves, numbered, and stops with "Out of sync" if a move does not fit. Each browser shows only its
own seats' cards. If the connection drops, both show "Disconnected" and keep the game saved; **Resume online game**
on both menus reconnects with fresh codes, and the host sends the whole move list again. A dropped connection can
take about 15 seconds to show.

Limits: each browser holds the full game state, so anyone opening the browser's developer tools can see every hand
and the deck. The codes contain your network addresses, and the browser asks a public STUN server
(`stun.l.google.com`, set in `ICE_SERVERS` in `src/ui/online.ts`) for your public address; share codes only with the
person you are playing. Some strict networks (carrier-grade NAT on both ends, corporate firewalls) cannot connect
without a TURN relay, which this does not include.

## Training bots

The scripts are bundled with rolldown and run in Node worker threads (one per core):

```
npx rolldown scripts/train/tune.ts -o dist-train/tune.mjs -f esm -p node
node dist-train/tune.mjs --out=tune-league --league=1 --threads=9 --deadline=<ISO time>
node dist-train/tune.mjs --validate=src/bots/weights/tuned-params.json --evalGames=1600 --seedBase=<unused seed range>
```

- `scripts/train/tune.ts`: evolution strategy over the 42 numbers in `DEFAULT_EVAL_PARAMS`, as log-multipliers. Each step plays 16 antithetic candidates on the same seeds; the reward is winning. Add `--league=1` and the opponents are drawn from Hard plus frozen snapshots of the bot itself. `--validate` (with optional `--oppParams`) measures one parameter set on fresh seeds.
- `scripts/train/evolve.ts`: from-scratch evolution of the raw-feature linear evaluator. Four different candidates play each game; fitness is final VP / 10 plus 1 for a win. It also has `--validate`.
- `scripts/train/evolve2.ts`: the current Evolved bot. Raw features plus reachable-spot facts, a small network (8 hidden units), evolved against a pool of Hard, Learned and its own snapshots. `--validate=<snap.json>` checks a snapshot on fresh seeds.
- `scripts/train/td.ts --facts=1 --prune=1`: the current Self-taught bot also reads the shared fact layer (`src/bots/facts.ts`) and skips never-sensible moves (`src/bots/prune.ts`). Shipped snapshot: v3 round 109 (`frozen/self-taught-v3-r109/MANIFEST.md`): v2 round 274 retrained with `--endSample=0.3` (also learns from positions right after its own end of turn). On 2,400 fresh paired games each: 53.0% vs 3 Hard (v2: 49.4%) and 39.6% vs 3 Learned (v2: 35.7%). v2 round 274 is kept as `src/bots/weights/raw-v2-r274.json`. Trade offers (`EXPERT_MARGINS.netOffer`, `HardBot.netOffer`): instead of the hand-coded 1:1 offer, the bot scores every 1:1 and 2:1 offer with its network and makes the best one that gains at least 10 (1% win chance) and that some holder of the card would gain from too. On fresh paired games (seeds 442M-444M) vs the previous Expert: +2.5 pp vs 3 Self-taught (n 3,200, z 2.85), +3.1 pp vs 3 Hard (n 1,600, z 2.52), +2.7 pp vs 3 Learned (n 1,600, z 2.15); about 7 ms per move instead of 3.5. Then mid-turn offers (`offerEager`): the bot also offers when the best trade beats its best move by 5 (0.5% win chance), with a minimum gain of 3. Fresh paired games (seeds 447M-449M) vs the 10-threshold version: +10.7 pp vs 3 Self-taught (39.4% vs 28.7%, n 3,200, z 10.3), +2.4 pp vs 3 Hard (n 1,600, z 1.65), +8.5 pp vs 3 Learned (n 1,600, z 5.7). Easy (which inherits it) now wins 11% vs 3 Hard.
- `scripts/train/td.ts`: the Self-taught bot (`src/bots/raw.ts`). It reads the raw board (per-corner and per-road inputs) and trains by TD(lambda) self-play. `--league=1 --mix=0.5` fills half the seats with its own frozen snapshots, which is what kept it from collapsing. `--mp=1` adds a neighbour message-passing layer; it collapsed in testing. Mixing in Hard or Learned opponents made it worse.
- `scripts/train/train.ts`: value-network experiment (softmax win-probability model, cross-entropy on self-play outcomes). It predicts winners well but plays badly, because it learns correlations such as "players holding cards win" and then hoards; it is kept for later work.
- Only quote numbers measured on seeds the trainer never saw: in-loop evaluations reuse the same seeds and pick the best, so they read about 4 points high. Training writes to `tune-*`, `evolve-out`, `train-out*` and `train-data`, all git-ignored.

## Naming

The game ships with its own name, theme and wording. Don't add another game's name, art or rulebook text to a theme.

## Music

Default music is a playlist of recorded CC0 tracks from OpenGameArt; see `public/music/CREDITS.md` for titles, authors and sources. The menu's *Music* picker also offers single tracks, the generated soundtracks, and *Your music* (audio files you add, stored in the browser's IndexedDB on that device only). Music files are cached on first play rather than precached, to keep the install small.
