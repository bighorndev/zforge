// Puts the ZFORGE site on Vercel (project zforge, www.zforge.cash) as a static copy of web/ plus src/ (served at /lib, which the page imports).
// No server of ours runs there: the page reads the Zcash network (Blockchair, 2Miners), prices (NEAR Intents 1Click)
// and, once there is a mining address, the pool account, straight from the browser. Rehearsal ships as data/rehearsal.json.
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

let page = readFileSync(join(dir, 'index.html'), 'utf8');
const og = '<meta property="og:image" content="img/og-logo.png">';
if (!page.includes(og) || !page.includes('<html lang="en">')) die('index.html has changed: could not find the tags this script rewrites');
page = page
  .replace('<html lang="en">', '<html lang="en" data-static="1">')
  .replace(og, `<meta property="og:type" content="website">\n<meta property="og:url" content="${SITE}/">\n<meta property="og:image" content="${SITE}/img/og-logo.png">`);
writeFileSync(join(dir, 'index.html'), page);

const CSP = [
  "default-src 'self'", "img-src 'self' data: https:", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "script-src 'self'",
  "connect-src 'self' https://api.blockchair.com https://zec.2miners.com https://1click.chaindefuser.com",
  'frame-src https://www.youtube-nocookie.com', "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
writeFileSync(join(dir, 'vercel.json'), JSON.stringify({
  framework: null, cleanUrls: true,
  headers: [
    { source: '/(.*)', headers: [{ key: 'Content-Security-Policy', value: CSP }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'X-Frame-Options', value: 'DENY' }] },
    { source: '/fonts/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    { source: '/img/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=3600' }] },
    { source: '/data/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=60' }] },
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
