// Renders the ZFORGE logo (brand/logo-user.png, the user's hammer and anvil on #F7B015) to the PNGs the page needs.
// Needs sharp (npm i --no-save sharp), so ZFORGE itself stays dependency-free.
//   node scripts/icons.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const load = (...ids) => { for (const id of ids) { try { return require(id); } catch { /* try the next */ } } console.error('Install sharp first: npm i --no-save sharp'); process.exit(1); };
const sharp = load('sharp', fileURLToPath(new URL('../../weights/node_modules/sharp', import.meta.url)));
const root = new URL('..', import.meta.url);
const src = fileURLToPath(new URL('brand/logo-user.png', root));
const out = (n) => fileURLToPath(new URL(`web/img/${n}`, root));
// the mark sits at x 262-993, y 290-946 of 1254: a square round it leaves room for the round crop in the bar
const tight = { left: 183, top: 173, width: 890, height: 890 };
for (const [name, size] of [['favicon.png', 64], ['apple-touch-icon.png', 180], ['logo.png', 256]]) await sharp(src).extract(tight).resize(size, size).png().toFile(out(name));
// the share card: the whole square as given
await sharp(src).resize(600, 600).png().toFile(out('og-logo.png'));
console.log('icons written');
