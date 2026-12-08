// Opens the Trade panel as the human, checks both tabs, sends a public offer and reaches the answers screen.
// Needs a server on 127.0.0.1:5174.
import { chromium } from 'playwright';
const out = process.argv[2] ?? '/tmp';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5174/');
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify({ botDelay: 0 })); });
await page.goto('http://127.0.0.1:5174/');
await page.click('text=New game');
let result = 'no offer made';
for (let turn = 0; turn < 40 && result === 'no offer made'; turn++) {
  for (let i = 0; i < 200; i++) {
    await page.waitForTimeout(20);
    if (await page.locator('h3:has-text("offers everyone a trade")').count()) { await page.click('.modal button:has-text("Decline")'); continue; }
    if (await page.locator('h3:has-text("Discard")').count()) {
      const plus = page.locator('.modal .stepper button:has-text("+"):not([disabled])').first();
      if (await plus.count()) await plus.click(); else await page.click('.modal button:has-text("Discard")');
      continue;
    }
    if (await page.locator('circle.target').count()) { await page.locator('circle.target').first().click({ force: true }); continue; }
    if (await page.locator('line.target').count()) { await page.locator('line.target').first().click({ force: true }); continue; }
    if (await page.locator('g.hex.target').count()) { await page.locator('g.hex.target').first().click({ force: true }); continue; }
    const steal = page.locator('.controls button:has-text("Steal"), .controls button:has-text("Nobody")');
    if (await steal.count()) { await steal.first().click(); continue; }
    if (await page.locator('.controls button:has-text("Roll")').count()) { await page.click('.controls button:has-text("Roll")'); continue; }
    if (await page.locator('.controls button:has-text("Trade")').count()) break;
  }
  if (!(await page.locator('.controls button:has-text("Trade")').count())) continue;
  await page.click('.controls button:has-text("Trade")');
  await page.click('.modal button.tab:has-text("Bank / port")');
  const rates = await page.locator('.modal p.muted').first().textContent();
  await page.click('.modal button.tab:has-text("Players")');
  const steppers = page.locator('.modal .stepper');
  let giveIdx = -1;
  for (let k = 0; k < 5; k++) if (await steppers.nth(k).locator('button:has-text("+"):not([disabled])').count()) { giveIdx = k; break; }
  if (giveIdx >= 0) {
    await steppers.nth(giveIdx).locator('button:has-text("+")').click();
    await steppers.nth(5 + ((giveIdx + 1) % 5)).locator('button:has-text("+")').click();
    await page.click('.modal button:has-text("Offer to everyone")');
    await page.waitForTimeout(300);
    if (await page.locator('h3:has-text("Answers to your offer")').count()) {
      await page.screenshot({ path: `${out}/trade-answers.png` });
      const answers = await page.locator('.modal .answer').allTextContents();
      await page.click('.modal button:has-text("Withdraw offer")');
      result = JSON.stringify({ rates, answers });
    } else result = JSON.stringify({ rates, answers: 'nobody interested (back to main)', log: await page.locator('.log-last').textContent() });
  } else await page.click('.modal button:has-text("Close")');
  void 0;
  if (result === 'no offer made') await page.click('.controls button:has-text("End turn")');
}
console.log(result, errors);
await browser.close();
