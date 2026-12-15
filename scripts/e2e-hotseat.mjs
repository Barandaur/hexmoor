// Needs a server on 127.0.0.1:5173 (BASE overrides it). Optional argv[2]: screenshot directory.
import { chromium } from 'playwright';
const base = process.env.BASE ?? 'http://127.0.0.1:5173/';
const out = process.argv[2];
const browser = await chromium.launch();
const failures = [];
const check = (ok, msg) => ok || failures.push(msg);

async function freshPage(settings) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => failures.push(`page error: ${e.message}`));
  await page.goto(base);
  await page.evaluate((st) => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify(st)); }, settings);
  await page.goto(base);
  return page;
}

const snapshot = (page) =>
  page.evaluate(() => ({
    cover: document.querySelector('.handover h2')?.textContent ?? null,
    hands: document.querySelectorAll('.hand, .hand .card, .devs, .hand-owner, .mini-hand').length,
    modals: document.querySelectorAll('.modal, .stepper').length,
    tip: document.querySelector('.tip')?.textContent ?? '',
    owner: document.querySelector('.hand-owner')?.textContent ?? null,
    handSum: [...document.querySelectorAll('.hand .card .count')].reduce((a, e) => a + Number(e.textContent), 0),
    counts: [...document.querySelectorAll('.hand .card .count')].map((e) => Number(e.textContent)),
    active: document.querySelector('.pcard.active .pname')?.textContent ?? null,
    cards: Object.fromEntries([...document.querySelectorAll('.pcard')].map((c) => [c.querySelector('.pname').textContent, Number(/🂠(\d+)/.exec(c.querySelector('.pstats').textContent)?.[1])])),
    status: document.querySelector('.status')?.textContent ?? '',
    log: document.querySelector('.log-last')?.textContent ?? '',
  }));

async function clickFirst(page, sel) {
  const l = page.locator(sel).first();
  if (!(await l.count())) return false;
  await l.click({ force: true, timeout: 2000 }).catch(() => {});
  return true;
}

async function genericMove(page) {
  if (await page.locator('h3:has-text("Discard")').count()) {
    const plus = page.locator('.modal .stepper button:has-text("+"):not([disabled])').first();
    if (await plus.count()) await plus.click();
    else await clickFirst(page, '.modal button:has-text("Discard")');
    return true;
  }
  if (await page.locator('h3:has-text("offers everyone a trade")').count()) return clickFirst(page, '.modal button:has-text("Decline")');
  if (await page.locator('h3:has-text("Answers to your offer")').count()) return clickFirst(page, '.modal button:has-text("Withdraw offer")');
  for (const sel of ['circle.target', 'line.target', 'g.hex.target', '.controls button:has-text("Steal"), .controls button:has-text("Nobody")', '.controls button:has-text("Roll")'])
    if (await clickFirst(page, sel)) return true;
  return false;
}

const page = await freshPage({ botDelay: 250, players: 3 });
check(!(await page.locator('label:has-text("Hand-over pause")').count()), 'hand-over pause shown with 1 person');
await page.locator('label:has-text("People playing on this device") select').selectOption('2');
await page.locator('label:has-text("Player 1 name") input').fill('Ann');
await page.locator('label:has-text("Player 1 name") input').press('Tab');
await page.locator('label:has-text("Player 2 name") input').fill('Ben');
await page.locator('label:has-text("Player 2 name") input').press('Tab');
await page.locator('label:has-text("Hand-over pause") input').fill('2');
await page.locator('label:has-text("Hand-over pause") input').press('Tab');
const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hexmoor.settings.v1')));
check(saved.humans === 2 && saved.name === 'Ann' && saved.otherNames[0] === 'Ben' && saved.handover === 2, `settings not saved: ${JSON.stringify(saved)}`);
if (out) await page.screenshot({ path: `${out}/hotseat-menu.png` });
await page.click('text=New game');

const people = ['Ann', 'Ben'];
const lastHand = {};
const covers = [];
let offer = null;
let pvp = { answered: false, settled: false };
let endTurns = 0;
let tipsSeen = 0;
let botTurn = { checks: 0, leaks: 0 };
for (let i = 0; i < 6000 && !(covers.length >= 8 && pvp.settled); i++) {
  await page.waitForTimeout(20);
  let s = await snapshot(page);
  if (s.cover) {
    const name = s.cover.replace('Pass to ', '');
    check(s.hands === 0 && s.modals === 0 && !s.tip, `cover ${covers.length + 1} (${name}): ${s.hands} hand and ${s.modals} dialog elements, tooltip "${s.tip}" in the page`);
    if (out && covers.length === 0) await page.screenshot({ path: `${out}/hotseat-cover.png` });
    await page.waitForSelector('.handover', { state: 'detached', timeout: 10000 });
    s = await snapshot(page);
    check(s.owner === `${name}'s cards`, `after cover for ${name}: hand shown is "${s.owner}"`);
    check(s.active === name, `after cover for ${name}: active player is ${s.active}`);
    check(s.handSum === s.cards[name], `after cover for ${name}: hand holds ${s.handSum} cards, table shows ${s.cards[name]}`);
    covers.push({ name, status: s.status });
    if (out && covers.length === 1) await page.screenshot({ path: `${out}/hotseat-after-cover.png` });
    if (offer) offer.coveredSince = true;
    continue;
  }
  if (s.tip) tipsSeen++;
  if (s.status.includes('thinking')) {
    botTurn.checks++;
    if (s.hands || s.modals) botTurn.leaks++;
    if (out && botTurn.checks === 20) await page.screenshot({ path: `${out}/hotseat-bot-turn.png` });
    continue;
  }
  const me = s.owner?.replace("'s cards", '');
  if (me) lastHand[me] = s.counts;
  const incoming = page.locator('h3:has-text("offers everyone a trade")');
  if (offer && (await incoming.count()) && people.includes(me) && me !== offer.from) {
    check(offer.coveredSince, 'a person answered a trade without a hand-over');
    if (out) await page.screenshot({ path: `${out}/hotseat-trade.png` });
    await page.click('.modal button:has-text("Counter…")');
    await page.click('.modal button:has-text("Send counter")');
    pvp.answered = true;
    continue;
  }
  if (offer && me === offer.from && (await page.locator('h3:has-text("Answers to your offer")').count())) {
    const take = page.locator(`.modal .answer.counter:has-text("${offer.to}") button:not([disabled])`);
    if (await take.count()) {
      await take.click();
      await page.waitForTimeout(50);
      const log = (await snapshot(page)).log;
      check(log.includes(`${offer.from} traded`) && log.includes(`with ${offer.to}`), `trade between people not in the log: ${log}`);
      pvp.settled = true;
    } else await page.click('.modal button:has-text("Withdraw offer")');
    offer = null;
    continue;
  }
  if (await genericMove(page)) continue;
  if (!(await page.locator('.controls button:has-text("End turn")').count())) continue;
  if (!pvp.settled && !offer && people.includes(me)) {
    const other = people.find((p) => p !== me);
    const theirs = lastHand[other] ?? [];
    const give = s.counts.findIndex((n) => n > 0);
    const get = theirs.findIndex((n, k) => n > 0 && k !== give);
    if (give >= 0 && get >= 0) {
      await page.click('.controls button:has-text("Trade")');
      const steppers = page.locator('.modal .stepper');
      await steppers.nth(give).locator('button:has-text("+")').click();
      await steppers.nth(5 + get).locator('button:has-text("+")').click();
      await page.click('.modal button:has-text("Offer to everyone")');
      offer = { from: me, to: other, coveredSince: false, at: endTurns };
      continue;
    }
  }
  if (offer && offer.at !== endTurns) offer = null;
  if (offer && !(await page.locator('.modal').count())) offer = null;
  await page.click('.controls button:has-text("End turn")');
  endTurns++;
}
check(covers.length >= 8, `only ${covers.length} hand-overs seen`);
check(botTurn.checks > 0 && botTurn.leaks === 0, `bot turns with two people: ${JSON.stringify(botTurn)}`);
check(pvp.answered && pvp.settled, `trade between the two people: ${JSON.stringify(pvp)}`);
console.log('two people:', JSON.stringify({ handovers: covers.length, names: covers.map((c) => c.name).join(' '), pvp, endTurns, tipsSeen, botTurn }));
await page.close();

const solo = await freshPage({ botDelay: 200, players: 3 });
await solo.click('text=New game');
let soloMoves = 0;
let soloCover = 0;
let soloOwner = 0;
let soloHand = 0;
let soloBot = { checks: 0, withHand: 0 };
let soloNames = [];
for (let i = 0; i < 1500 && soloMoves < 30; i++) {
  await solo.waitForTimeout(20);
  const s = await snapshot(solo);
  if (s.cover) soloCover++;
  if (s.owner) soloOwner++;
  if (s.counts.length === 5) soloHand++;
  soloNames = Object.keys(s.cards);
  if (s.status.includes('thinking')) {
    soloBot.checks++;
    if (s.counts.length === 5) soloBot.withHand++;
    continue;
  }
  if (await genericMove(solo)) { soloMoves++; continue; }
  if (await clickFirst(solo, '.controls button:has-text("End turn")')) soloMoves++;
}
check(soloCover === 0, `1-person game showed the cover ${soloCover} times`);
check(soloOwner === 0, '1-person game labels the hand');
check(soloBot.checks > 0 && soloBot.withHand === soloBot.checks, `1-person game, hand during bot turns: ${JSON.stringify(soloBot)}`);
check(soloNames.includes('You'), `1-person game names: ${soloNames}`);
check(soloHand > 0 && soloMoves >= 30, `1-person game: ${soloMoves} moves, hand seen ${soloHand} times`);
if (out) await solo.screenshot({ path: `${out}/hotseat-solo.png` });
console.log('one person:', JSON.stringify({ moves: soloMoves, covers: soloCover, soloBot, names: soloNames }));
await solo.close();

const unnamed = await freshPage({ botDelay: 0, players: 3, humans: 2, name: 'You', otherNames: [' '] });
await unnamed.click('text=New game');
await unnamed.waitForSelector('.handover h2', { timeout: 15000 });
const cover = await unnamed.locator('.handover h2').textContent();
const seats = Object.keys((await snapshot(unnamed)).cards);
check(/^Pass to Player [12]$/.test(cover) && seats.includes('Player 1') && seats.includes('Player 2') && !seats.includes('You'), `unnamed people: cover "${cover}", seats ${seats}`);
console.log('unnamed people:', JSON.stringify({ cover, seats }));
await browser.close();
console.log(failures.length ? `FAIL\n${failures.join('\n')}` : 'PASS');
process.exit(failures.length ? 1 : 0);
