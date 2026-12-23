// Puts the ZFORGE site on Vercel (project zforge, www.zforge.cash) as a static copy of web/ plus src/ (served at /lib, which the page imports).
// The pages read the Zcash network (Blockchair, 2Miners), prices (NEAR Intents 1Click), the coin on Solana and, once
// there is a mining address, the pool account, straight from the browser. Rehearsal ships as data/rehearsal.json.
// Two functions run there: api/register.js, which checks a holder's signed payout address and keeps it in a private
// Vercel Blob store (BLOB_READ_WRITE_TOKEN, set by connecting the store to the project), and api/launches.js, which lists
// coins launched from the mining room once their pump.fun creator reads as the forge on Solana (same store).
//   node scripts/publish.mjs --stage                                          only build the copy
//   VC_LOGIN=<vercel config folder> VC_SCOPE=<team> node scripts/publish.mjs    build, link and deploy
// The copy is built outside the git repository, because Vercel refuses deployments whose commit author is not on the team.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), NAME = process.env.VC_PROJECT || 'zforge', dir = join(tmpdir(), 'zforge-deploy', NAME);
const SITE = (process.env.SITE_URL || 'https://www.zforge.cash').replace(/\/$/, '');
const LOGIN = process.env.VC_LOGIN, SCOPE = process.env.VC_SCOPE, STAGE = process.argv.includes('--stage');
const die = (m) => { console.error(m); process.exit(1); };
if (!STAGE && (!LOGIN || !SCOPE)) die('Set VC_LOGIN and VC_SCOPE first: this script does not guess which Vercel account to use.');
if (!existsSync(join(ROOT, 'web/data/rehearsal.json'))) die('No web/data/rehearsal.json to ship. Run node scripts/rehearse.mjs first.');

mkdirSync(dir, { recursive: true });
for (const x of readdirSync(dir)) if (x !== '.vercel') rmSync(join(dir, x), { recursive: true, force: true });
cpSync(join(ROOT, 'web'), dir, { recursive: true });
mkdirSync(join(dir, 'lib'));
for (const f of readdirSync(join(ROOT, 'src'))) if (f.endsWith('.js')) cpSync(join(ROOT, 'src', f), join(dir, 'lib', f));

for (const [file, path] of [['index.html', '/'], ['room.html', '/room']]) {
  let page = readFileSync(join(dir, file), 'utf8');
  const og = '<meta property="og:image" content="/img/og-logo.png">';
  if (!page.includes(og) || !page.includes('<html lang="en">')) die(`${file} has changed: could not find the tags this script rewrites`);
  page = page
    .replace('<html lang="en">', '<html lang="en" data-static="1">')
    .replace(og, `<meta property="og:type" content="website">\n<meta property="og:url" content="${SITE}${path}">\n<meta property="og:image" content="${SITE}/img/og-logo.png">`);
  writeFileSync(join(dir, file), page);
}

// the registration function: its imports point at the copy's layout, and it brings its one dependency
mkdirSync(join(dir, 'api'));
for (const name of readdirSync(join(ROOT, 'api')).filter((x) => x.endsWith('.js'))) {
  const fn = readFileSync(join(ROOT, 'api', name), 'utf8').replaceAll("'../src/", "'../lib/").replace("'../web/js/config.js'", "'../js/config.js'");
  if (fn.split('\n').some((l) => l.startsWith('import') && /\.\.\/(src|web)\//.test(l))) die(`api/${name} imports something this script does not move`);
  writeFileSync(join(dir, 'api', name), fn);
}
writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'zforge-site', private: true, type: 'module', engines: { node: '22.x' }, dependencies: { '@vercel/blob': '2.9.0' } }, null, 2));

const CSP = [
  "default-src 'self'", "img-src 'self' data: blob: https:", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "script-src 'self'",
  "connect-src 'self' https://api.blockchair.com https://zec.2miners.com https://1click.chaindefuser.com https://solana-rpc.publicnode.com https://api.mainnet-beta.solana.com https://upload.ardrive.io",
  'frame-src https://www.youtube-nocookie.com', "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
writeFileSync(join(dir, 'vercel.json'), JSON.stringify({
  framework: null, cleanUrls: true,
  // the homepage's sections at their own paths, and the old names for the mining room
  rewrites: [...['/how-it-works', '/numbers', '/books', '/payouts', '/before-you-buy'].map((source) => ({ source, destination: '/' })), { source: '/launch', destination: '/room' }],
  redirects: ['/dashboard', '/mining-room'].map((source) => ({ source, destination: '/room', permanent: true })),
  headers: [
    { source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: CSP }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'X-Frame-Options', value: 'DENY' }] },
    { source: '/fonts/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    { source: '/img/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=3600' }] },
    { source: '/data/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=60' }] },
    { source: '/api/register', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
  ],
}, null, 2));
if (STAGE) { console.log(`staged in ${dir}`); process.exit(0); }

const vc = (args) => spawnSync('npx', ['vercel', ...args, '-Q', `"${LOGIN}"`, '--scope', SCOPE], { cwd: dir, shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CI: '1', MSYS_NO_PATHCONV: '1' } });
const link = join(dir, '.vercel/project.json');
if (!existsSync(link) && vc(['link', '--yes', '--project', NAME]).status !== 0) die('Vercel could not link the project.');
const { projectName } = JSON.parse(readFileSync(link, 'utf8'));
if (projectName !== NAME) die(`This copy is linked to "${projectName}", not ${NAME}. Refusing to deploy over it.`);
rmSync(join(dir, '.env.local'), { force: true }); // linking leaves a token here
const r = vc(['deploy', '--prod', '--yes']);
if (r.status !== 0) die('The publish failed.\n' + r.stdout);
console.log(r.stdout.trim().split('\n').pop());
