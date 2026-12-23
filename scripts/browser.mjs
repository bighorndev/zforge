// A headless Chrome with its own throwaway profile, driven over its debugging socket.
import { spawn } from 'node:child_process'; import { mkdtempSync, rmSync } from 'node:fs'; import { setPriority, tmpdir } from 'node:os'; import { join } from 'node:path';
export const SITE = process.env.SITE || 'http://127.0.0.1:11411';
export async function open(flags = []) {
  try { setPriority(10); } catch {}
  const prof = mkdtempSync(join(tmpdir(), 'zforge-')), child = spawn(process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', ...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const at = await new Promise((ok, no) => { let b = ''; child.stderr.on('data', (d) => { b += d; const m = b.match(/ws:\/\/\S+/); if (m) ok(m[0]); }); child.on('exit', () => no(new Error('no browser'))); });
  const tab = (await (await fetch(`http://127.0.0.1:${new URL(at).port}/json`)).json()).find((t) => t.type === 'page'), ws = new WebSocket(tab.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const waits = new Map(), errors = [], send = (method, params = {}) => new Promise((r) => { const n = ++id; waits.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  ws.onmessage = (m) => { const j = JSON.parse(m.data); if (j.id) { waits.get(j.id)?.(j.result || j); waits.delete(j.id); } else if (j.method === 'Runtime.exceptionThrown') errors.push(j.params.exceptionDetails.exception?.description || j.params.exceptionDetails.text); else if (j.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(j.params.type)) errors.push(j.params.args.map((a) => a.description || a.value).join(' ').slice(0, 1400)); };
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result?.value; };
  const until = async (x, what = x, ms = 30000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (await ev(x).catch(() => false)) return; await new Promise((r) => setTimeout(r, 40)); } throw new Error(`never became true: ${what}`); };
  const size = async (width, height, dpr = 1, calm = false) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: width < 600 }); await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] }); };
  const go = async (path) => { await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: SITE + path }); await until("document.readyState === 'complete'", path + ' ready'); };
  const close = async () => { ws.close(); const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; try { rmSync(prof, { recursive: true, force: true, maxRetries: 5 }); } catch {} };
  await send('Page.enable'); await send('Runtime.enable');
  return { send, ev, until, size, go, close, errors };
}
