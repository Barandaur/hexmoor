// Writes a WAV preview of a music style: node scripts/audio-sample.mjs <style> <intensity> <seconds> <out.wav>
// Needs `npx vite --port 5174 --bypass-lock` (5173 stays free for playing; the lock flag lets it run next to your dev server).
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
const [style = 'hexmoor', intensity = '1', seconds = '20', out = 'sample.wav'] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('http://127.0.0.1:5174/');
await page.waitForFunction(() => '__renderMusic' in window);
const r = await page.evaluate(([s, i, n]) => window.__renderMusic(s, +i, +n, true), [style, intensity, seconds]);
await browser.close();
const pcm = Int16Array.from(r.pcm);
const header = Buffer.alloc(44);
header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length * 2, 4); header.write('WAVE', 8);
header.write('fmt ', 12); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(44100, 24); header.writeUInt32LE(88200, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
header.write('data', 36); header.writeUInt32LE(pcm.length * 2, 40);
writeFileSync(out, Buffer.concat([header, Buffer.from(pcm.buffer)]));
console.log(out, { rms: r.rms.toFixed(3), peak: r.peak.toFixed(3), clipped: r.clipped });
