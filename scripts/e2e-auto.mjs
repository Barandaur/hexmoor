// With auto-roll and auto-end on, the human's turns pass without clicking Roll/End turn when nothing is affordable.
// Needs a server on 127.0.0.1:5174.
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5174/');
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify({ botDelay: 0, music: false })); });
await page.goto('http://127.0.0.1:5174/');
await page.click('text=New game');
for (let i = 0; i < 300 && !(await page.locator('.controls button:has-text("Roll")').count()); i++) {
  await page.waitForTimeout(20);
  if (await page.locator('circle.target').count()) await page.locator('circle.target').first().click({ force: true });
  else if (await page.locator('line.target').count()) await page.locator('line.target').first().click({ force: true });
}
await page.click('text=🎲 Auto-roll off');
await page.click('text=⏭ Auto-end off');
let manual = 0;
const t0 = Date.now();
while (Date.now() - t0 < 25000) {
  await page.waitForTimeout(100);
  if (await page.locator('.post').count()) break;
  if (await page.locator('h3:has-text("offers everyone a trade")').count()) { await page.click('.modal button:has-text("Decline")'); continue; }
  if (await page.locator('h3:has-text("Discard")').count()) {
    const plus = page.locator('.modal .stepper button:has-text("+"):not([disabled])').first();
    if (await plus.count()) await plus.click(); else await page.click('.modal button:has-text("Discard")');
    continue;
  }
  if (await page.locator('g.hex.target').count()) { await page.locator('g.hex.target').first().click({ force: true }); continue; }
  const steal = page.locator('.controls button:has-text("Steal"), .controls button:has-text("Nobody")');
  if (await steal.count()) { await steal.first().click(); continue; }
}
const log = await page.evaluate(() => document.body.innerText.match(/Turn \d+: You/g)?.length ?? 0);
await page.click('text=Show log');
const yourTurns = await page.locator('.log div').allTextContents();
const turns = yourTurns.filter((l) => /Turn \d+: You/.test(l)).length;
const rolls = yourTurns.filter((l) => /You rolled/.test(l)).length;
console.log({ yourTurnsSeen: turns, yourRolls: rolls, lastLines: yourTurns.slice(0, 3), errors });
await browser.close();
