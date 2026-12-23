// Talks to the machine on the hosting site's network. The web door needs HTTP digest login (the firmware's own
// scheme); the API door is a plain TCP socket on 4028 that answers one JSON command and closes.
//   MINER_HOST, MINER_USER (root), MINER_PASS, MINER_DOOR (web | api), MINER_PORT (80 | 4028)
import { createHash, randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { fromApi, fromWeb } from '../src/antminer.js';

const md5 = (s) => createHash('md5').update(s).digest('hex');

/** Parses a WWW-Authenticate: Digest header into its fields. */
export function parseChallenge(h) {
  const out = {};
  for (const m of String(h || '').replace(/^Digest\s+/i, '').matchAll(/(\w+)=(?:"([^"]*)"|([^,\s]*))/g)) out[m[1].toLowerCase()] = m[2] ?? m[3];
  return out;
}

/** The Authorization header answering a digest challenge (RFC 7616, MD5, qop=auth). */
export function digestHeader({ challenge, method, uri, user, pass, nc = 1, cnonce = randomBytes(8).toString('hex') }) {
  const c = parseChallenge(challenge);
  const ha1 = md5(`${user}:${c.realm}:${pass}`), ha2 = md5(`${method}:${uri}`);
  const ncs = nc.toString(16).padStart(8, '0');
  const qop = c.qop ? 'auth' : null;
  const response = qop ? md5(`${ha1}:${c.nonce}:${ncs}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${c.nonce}:${ha2}`);
  return `Digest username="${user}", realm="${c.realm}", nonce="${c.nonce}", uri="${uri}", algorithm=MD5, response="${response}"` + (qop ? `, qop=${qop}, nc=${ncs}, cnonce="${cnonce}"` : '') + (c.opaque ? `, opaque="${c.opaque}"` : '');
}

/** GET a JSON page behind digest login. */
export async function digestJson(base, path, { user, pass, timeoutMs = 6000 }) {
  const url = new URL(path, base);
  const opts = () => ({ signal: AbortSignal.timeout(timeoutMs) });
  let r = await fetch(url, opts());
  if (r.status === 401) {
    const challenge = r.headers.get('www-authenticate');
    await r.arrayBuffer().catch(() => {});
    r = await fetch(url, { ...opts(), headers: { authorization: digestHeader({ challenge, method: 'GET', uri: url.pathname + url.search, user, pass }) } });
  }
  if (r.status === 401) throw new Error('the miner refused the login (check MINER_USER and MINER_PASS)');
  if (!r.ok) throw new Error(`${path} answered ${r.status}`);
  const text = await r.text();
  return JSON.parse(text.replace(/,\s*}/g, '}').replace(/}\s*{/g, '},{')); // some firmware leaves a trailing comma
}

/** One command on the 4028 API: writes it, reads until the miner closes, parses (it ends with a NUL byte). */
export function apiCommand(host, port, command, timeoutMs = 6000) {
  return new Promise((ok, fail) => {
    const sock = connect({ host, port }, () => sock.end(JSON.stringify({ command })));
    const chunks = [];
    const timer = setTimeout(() => { sock.destroy(); fail(new Error(`the miner API did not answer in ${timeoutMs} ms`)); }, timeoutMs);
    sock.on('data', (b) => chunks.push(b));
    sock.on('error', (e) => { clearTimeout(timer); fail(e); });
    sock.on('close', () => {
      clearTimeout(timer);
      const text = Buffer.concat(chunks).toString('utf8').replace(/\0+$/, '').replace(/}{/g, '},{');
      try { ok(JSON.parse(text)); } catch { fail(new Error('the miner API answered something that is not JSON')); }
    });
  });
}

/** Reads the machine through whichever door is configured. Returns the shape of src/antminer.js plus `readAt`. */
export async function readMiner({ host, port, user = 'root', pass = 'root', door = 'web', timeoutMs = 6000 }) {
  if (!host) throw new Error('no MINER_HOST set');
  let m;
  if (door === 'api') {
    const reply = await apiCommand(host, port || 4028, 'summary+stats+pools', timeoutMs);
    m = fromApi(reply);
  } else {
    const base = `http://${host}:${port || 80}`;
    const [summary, stats, pools] = await Promise.all(['summary', 'stats', 'pools'].map((p) => digestJson(base, `/cgi-bin/${p}.cgi`, { user, pass, timeoutMs })));
    m = fromWeb({ summary, stats, pools });
  }
  return { ...m, readAt: Date.now() };
}
