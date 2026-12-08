// Renders every dice sound to <dir>/dice-<n>-<id>.wav. Needs a dev server on 127.0.0.1:5174 (`npx vite --port 5174 --bypass-lock`).
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
const dir = process.argv[2] ?? '.';
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://127.0.0.1:5174/');
await page.waitForFunction(() => '__renderDice' in window);
const ids = ['wood', 'felt', 'cup', 'stone', 'glass', 'bone', 'metal', 'tray', 'snap', 'arcane'];
for (const [i, id] of ids.entries()) {
  const r = await page.evaluate((x) => window.__renderDice(x), id);
  const pcm = Int16Array.from(r.pcm);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length * 2, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(44100, 24);
  h.writeUInt32LE(88200, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length * 2, 40);
  const f = `${dir}/dice-${String(i + 1).padStart(2, '0')}-${id}.wav`;
  writeFileSync(f, Buffer.concat([h, Buffer.from(pcm.buffer)]));
  console.log(f, 'peak', r.peak.toFixed(2));
}
await browser.close();
