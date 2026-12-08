// Screenshots production vignettes during a watched bots game. Needs a server on 127.0.0.1:5174.
import { chromium } from 'playwright';
const out = process.argv[2] ?? '/tmp';
const browser = await chromium.launch();
const errors = [];
for (const [label, vp] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport: vp });
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  await page.goto('http://127.0.0.1:5174/');
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('hexmoor.settings.v1', JSON.stringify({ botDelay: 300 })); });
  await page.goto('http://127.0.0.1:5174/');
  await page.click('text=Watch bots play');
  const kinds = new Set();
  for (let i = 0; i < 40 && kinds.size < (label === 'phone' ? 1 : 4); i++) {
    await page.waitForSelector('.vig', { timeout: 60000 });
    await page.waitForTimeout(650);
    const k = await page.evaluate(() => [...document.querySelectorAll('.vig')].map((g) => g.getAttribute('class')).join(','));
    if (!k) continue;
    const key = k.split(',')[0];
    if (kinds.has(key)) { await page.waitForSelector('.vig', { state: 'detached', timeout: 10000 }).catch(() => {}); continue; }
    kinds.add(key);
    await page.screenshot({ path: `${out}/fx-${label}-${kinds.size}.png` });
    const box = await page.locator('.vig').first().boundingBox();
    if (box) await page.screenshot({ path: `${out}/fx-${label}-${kinds.size}-zoom.png`, clip: { x: Math.max(0, box.x - 30), y: Math.max(0, box.y - 30), width: box.width + 60, height: box.height + 60 } });
    console.log(label, kinds.size, k, 'fly icons:', await page.locator('.fly').count());
    await page.waitForSelector('.vig', { state: 'detached', timeout: 10000 }).catch(() => {});
  }
  await page.close();
}
await browser.close();
console.log(errors.length ? errors.join('\n') : 'no page errors');
