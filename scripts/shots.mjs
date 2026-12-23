// Screenshots of the local site for review: node scripts/shots.mjs [out dir] [path...]
// env: W, H (viewport), FULL=1 (whole page), WAIT (ms), SCROLL (px or #id), DPR, EVAL (script run before the shot), TAG
import { open } from './browser.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const out = process.argv[2] || 'shots', paths = process.argv.slice(3).length ? process.argv.slice(3) : ['/'];
mkdirSync(out, { recursive: true });
const b = await open(['--disable-gpu']), W = Number(process.env.W || 1440), H = Number(process.env.H || 900), FULL = !!process.env.FULL, DPR = Number(process.env.DPR || 1);
await b.size(W, H, DPR);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
for (const p of paths) {
  await b.go(p);
  await pause(Number(process.env.WAIT || 3000));
  if (process.env.EVAL) { await b.ev(process.env.EVAL); await pause(1500); }
  const name = (p.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'home') + (process.env.TAG ? '-' + process.env.TAG : '');
  if (FULL) {
    await b.ev("document.querySelectorAll('.rv').forEach(e=>e.classList.add('is-in'))");
    const h = await b.ev('document.documentElement.scrollHeight');
    await b.size(W, Math.min(h, 12000), DPR); await pause(1500);
  } else if (process.env.SCROLL) {
    const s = process.env.SCROLL;
    await b.ev(/^#/.test(s) ? `scrollTo({ top: document.querySelector('${s}').getBoundingClientRect().top + scrollY - 84, behavior: 'instant' }); document.querySelectorAll('.rv').forEach(e=>e.classList.add('is-in'))` : `scrollTo(0, ${Number(s)})`);
    await pause(1500);
  }
  const s = await b.send('Page.captureScreenshot', { format: 'jpeg', quality: 84 });
  writeFileSync(join(out, `${name}-${W}.jpg`), Buffer.from(s.data, 'base64'));
  if (FULL) await b.size(W, H, DPR);
}
if (b.errors.length) console.log('errors:', b.errors.slice(0, 8));
await b.close();
