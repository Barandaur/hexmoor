// Needs a server on 127.0.0.1:5173 (BASE overrides it). Optional argv[2]: screenshot directory.
import { chromium } from 'playwright';
const base = process.env.BASE ?? 'http://127.0.0.1:5173/';
const out = process.argv[2];
const failures = [];
const check = (ok, msg) => ok || failures.push(msg);
const shot = async (page, name) => out && (await page.screenshot({ path: `${out}/${name}.png` }));
const browser = await chromium.launch();

function watchSaves() {
  const canon = (v) =>
    Array.isArray(v) ? `[${v.map(canon)}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)}}` : JSON.stringify(v);
  const fnv = (s) => {
    let x = 2166136261;
    for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
    return (x >>> 0).toString(36);
  };
  window.__saves = [];
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (k === 'hexmoor.inprogress.v1') {
      const r = JSON.parse(v);
      if (r.snapshot) window.__saves.push({ i: r.snapshot.index, h: fnv(canon(r.snapshot.state)) });
    }
    return set.call(this, k, v);
  };
}

async function player(settings) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
  await context.addInitScript(watchSaves);
  const page = await context.newPage();
  page.on('pageerror', (e) => failures.push(`${settings.name}: page error: ${e.message}`));
  await page.goto(base);
  await page.evaluate((st) => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify(st)); }, settings);
  await page.goto(base);
  return { context, page, name: settings.name };
}

async function connect(host, guest, resume) {
  await host.page.click(resume ? 'text=Resume online game' : 'text=Host online game');
  await host.page.click('text=Create invite code');
  await host.page.waitForFunction(() => document.querySelectorAll('textarea')[0]?.value.length > 50, null, { timeout: 15000 });
  const offer = await host.page.locator('textarea').nth(0).inputValue();
  await shot(host.page, resume ? 'online-host-resume' : 'online-host-lobby');
  await guest.page.click(resume ? 'text=Resume online game' : 'text=Join online game');
  await guest.page.locator('textarea').nth(0).fill(offer);
  await guest.page.click('text=Create answer code');
  await guest.page.waitForFunction(() => document.querySelectorAll('textarea')[1]?.value.length > 50, null, { timeout: 15000 });
  const answer = await guest.page.locator('textarea').nth(1).inputValue();
  await shot(guest.page, 'online-guest-join');
  await host.page.locator('textarea').nth(1).fill(answer);
  await host.page.click('button:has-text("Connect")');
  await Promise.all([host.page.waitForSelector('.pcard', { timeout: 20000 }), guest.page.waitForSelector('.pcard', { timeout: 20000 })]);
  return { offer: offer.length, answer: answer.length };
}

const view = (p) =>
  p.page.evaluate(() => {
    const rec = JSON.parse(localStorage.getItem('hexmoor.inprogress.v1') ?? 'null');
    const st = rec?.snapshot?.state;
    return {
      status: document.querySelector('.status')?.textContent ?? '',
      log: document.querySelector('.log-last')?.textContent ?? '',
      handEls: document.querySelectorAll('.hand').length,
      mini: document.querySelectorAll('.mini-hand').length,
      counts: [...document.querySelectorAll('.hand .card .count')].map((e) => Number(e.textContent)),
      devs: document.querySelectorAll('.devs .dev').length,
      hands: st ? st.players.map((q) => ['wood', 'brick', 'wool', 'grain', 'ore'].map((r) => q.hand[r])) : null,
      devCards: st ? st.players.map((q) => q.devCards.length) : null,
      names: st ? st.players.map((q) => q.name) : null,
      moves: rec?.actions.length ?? 0,
    };
  });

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

const own = { checks: 0, wrong: 0 };
function checkOwnHand(p, v, seat) {
  if (!v.hands) return;
  own.checks++;
  const ok = v.handEls === 1 && v.mini === 0 && v.counts.join() === v.hands[seat].join() && v.devs === v.devCards[seat];
  if (!ok) {
    own.wrong++;
    if (own.wrong <= 3) failures.push(`${p.name} shows ${v.counts} (${v.handEls} hands, ${v.devs} dev cards); own hand is ${v.hands[seat]}`);
  }
}

async function play(players, seats, until) {
  const st = { endTurns: 0, offer: null, pvp: false };
  for (let i = 0; i < 5000 && !until(st); i++) {
    await players[0].page.waitForTimeout(15);
    for (const p of players) {
      const v = await view(p);
      checkOwnHand(p, v, seats[p.name]);
      if (v.status.includes('thinking') || v.status.includes('Disconnected') || v.status.includes('sync')) continue;
      const page = p.page;
      const other = players.find((q) => q !== p);
      if (st.offer && st.offer.to === p.name && (await page.locator('h3:has-text("offers everyone a trade")').count())) {
        await page.click('.modal button:has-text("Counter…")');
        await page.click('.modal button:has-text("Send counter")');
        continue;
      }
      if (st.offer && st.offer.from === p.name && (await page.locator('h3:has-text("Answers to your offer")').count())) {
        const take = page.locator(`.modal .answer.counter:has-text("${other.name}") button:not([disabled])`);
        if (await take.count()) {
          await take.click();
          await page.waitForTimeout(300);
          for (const q of players) {
            const log = (await view(q)).log;
            check(log.includes(`${p.name} traded`) && log.includes(`with ${other.name}`), `${q.name} does not log the trade: ${log}`);
          }
          await shot(players[0].page, 'online-host');
          await shot(players[1].page, 'online-guest');
          st.pvp = true;
        } else await page.click('.modal button:has-text("Withdraw offer")');
        st.offer = null;
        continue;
      }
      if (await genericMove(page)) continue;
      if (!(await page.locator('.controls button:has-text("End turn")').count())) continue;
      if (!st.pvp && !st.offer && v.hands) {
        const give = v.hands[seats[p.name]].findIndex((n) => n > 0);
        const get = v.hands[seats[other.name]].findIndex((n, k) => n > 0 && k !== give);
        if (give >= 0 && get >= 0) {
          await page.click('.controls button:has-text("Trade")');
          const steppers = page.locator('.modal .stepper');
          await steppers.nth(give).locator('button:has-text("+")').click();
          await steppers.nth(5 + get).locator('button:has-text("+")').click();
          await page.click('.modal button:has-text("Offer to everyone")');
          st.offer = { from: p.name, to: other.name, at: st.endTurns };
          continue;
        }
      }
      if (st.offer && !(await page.locator('.modal').count())) st.offer = null;
      await page.click('.controls button:has-text("End turn")');
      st.endTurns++;
    }
  }
  return st;
}

async function compareStates(a, b) {
  const [sa, sb] = await Promise.all([a.page.evaluate(() => window.__saves), b.page.evaluate(() => window.__saves)]);
  const ma = new Map(sa.map((x) => [x.i, x.h]));
  const mb = new Map(sb.map((x) => [x.i, x.h]));
  const common = [...ma.keys()].filter((i) => mb.has(i));
  const differ = common.filter((i) => ma.get(i) !== mb.get(i));
  const lo = Math.max(Math.min(...ma.keys()), Math.min(...mb.keys()));
  const hi = Math.min(Math.max(...ma.keys()), Math.max(...mb.keys()));
  const missing = [];
  for (let i = lo; i <= hi; i++) if (!ma.has(i) || !mb.has(i)) missing.push(i);
  check(common.length > 0 && differ.length === 0 && missing.length === 0, `states: ${common.length} compared, differ at ${differ.slice(0, 5)}, missing ${missing.slice(0, 5)}`);
  return { compared: common.length, from: lo, to: hi, differ: differ.length };
}

const ann = await player({ name: 'Ann', players: 3, botDelay: 150 });
const ben = await player({ name: 'Ben', botDelay: 150 });
const codes = await connect(ann, ben, false);
const names = (await view(ann)).names ?? (await ann.page.locator('.pcard .pname').allTextContents());
const seats = { Ann: names.indexOf('Ann'), Ben: names.indexOf('Ben') };
check(seats.Ann === 0 && seats.Ben === 1 && (await ben.page.locator('.pcard .pname').allTextContents()).join() === names.join(), `seats: ${names}`);
const first = await play([ann, ben], seats, (st) => st.pvp && st.endTurns >= 6);
check(first.pvp, 'no trade between the two people');
const states1 = await compareStates(ann, ben);
const moves1 = (await view(ann)).moves;
console.log('online:', JSON.stringify({ codes, seats, endTurns: first.endTurns, moves: moves1, states: states1 }));

const closedAt = Date.now();
await ben.page.close();
const lost = await ann.page.waitForSelector('.status:has-text("Disconnected")', { timeout: 45000 }).then(() => true, () => false);
check(lost, 'host never showed Disconnected');
const detectMs = Date.now() - closedAt;
await shot(ann.page, 'online-disconnected');
const hostSaved = await ann.page.evaluate(() => JSON.parse(localStorage.getItem('hexmoor.inprogress.v1'))?.actions.length);
const guestSaved = await ben.context.newPage().then(async (page) => {
  ben.page = page;
  page.on('pageerror', (e) => failures.push(`Ben: page error: ${e.message}`));
  await page.goto(base);
  return page.evaluate(() => JSON.parse(localStorage.getItem('hexmoor.inprogress.v1'))?.actions.length);
});
check(hostSaved >= moves1 && guestSaved >= moves1 && guestSaved <= hostSaved, `saved after disconnect: host ${hostSaved}, guest ${guestSaved}, moves ${moves1}`);

await ann.page.click('button:has-text("Save & menu")');
await connect(ann, ben, true);
const resumed = await Promise.all([view(ann), view(ben)]);
check(resumed[0].moves === hostSaved && resumed[1].moves === hostSaved, `after resume: host ${resumed[0].moves}, guest ${resumed[1].moves} moves, expected the host's ${hostSaved}`);
const second = await play([ann, ben], seats, (st) => st.endTurns >= 3);
const states2 = await compareStates(ann, ben);
console.log('resumed:', JSON.stringify({ detectMs, hostSaved, guestSaved, endTurns: second.endTurns, moves: (await view(ann)).moves, states: states2, ownHandChecks: own }));
check(own.checks > 0 && own.wrong === 0, `own-hand checks: ${JSON.stringify(own)}`);

await browser.close();
console.log(failures.length ? `FAIL\n${failures.join('\n')}` : 'PASS');
process.exit(failures.length ? 1 : 0);
