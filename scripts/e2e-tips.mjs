// Hovers a build button and a player card and checks a tooltip appears. Needs a server on 127.0.0.1:5174.
import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5174/');
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify({ botDelay: 0 })); });
await page.goto('http://127.0.0.1:5174/');
await page.click('text=New game');
await page.hover('.pcard .pstats');
const t1 = await page.locator('.tip').textContent();
for (let i = 0; i < 300 && !(await page.locator('.controls button:has-text("Roll")').count()); i++) {
  await page.waitForTimeout(20);
  if (await page.locator('circle.target').count()) await page.locator('circle.target').first().click({ force: true });
  else if (await page.locator('line.target').count()) await page.locator('line.target').first().click({ force: true });
}
await page.click('.controls button:has-text("Roll")');
await page.waitForTimeout(1500);
for (let i = 0; i < 50 && !(await page.locator('.controls button:has-text("Dev card")').count()); i++) {
  await page.waitForTimeout(50);
  if (await page.locator('g.hex.target').count()) await page.locator('g.hex.target').first().click({ force: true });
  const steal = page.locator('.controls button:has-text("Steal"), .controls button:has-text("Nobody")');
  if (await steal.count()) await steal.first().click();
  const plus = page.locator('.modal .stepper button:has-text("+"):not([disabled])').first();
  if (await page.locator('h3:has-text("Discard")').count()) { if (await plus.count()) await plus.click(); else await page.click('.modal button:has-text("Discard")'); }
}
await page.hover('.controls button:has-text("Dev card")');
const t2 = await page.locator('.tip').textContent();
console.log({ playerTip: t1, devTip: t2, errors });
await browser.close();
