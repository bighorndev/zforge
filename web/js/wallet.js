// The visitor's own Solana wallet, through Wallet Standard (Phantom, Solflare, Backpack and the rest). The site never
// holds a key: the wallet signs, the site sends the signed bytes. Ported from the Upstream launchpad.
import { base58 } from '../lib/chain.js';

const found = new Map();
const registry = {
  register: (...ws) => {
    ws.forEach((w) => {
      const f = w?.features || {};
      if (w?.name && f['standard:connect'] && (f['solana:signTransaction'] || f['solana:signAndSendTransaction'] || f['solana:signMessage'])) found.set(w.name, w);
    });
    listeners.forEach((fn) => fn(address()));
    return () => {};
  },
};
const state = { w: null, account: null };
const listeners = new Set();
addEventListener('wallet-standard:register-wallet', (e) => { try { e.detail(registry); } catch { /* a broken wallet */ } });
try { dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: registry })); } catch { /* none */ }

const emit = () => listeners.forEach((fn) => fn(address()));
export const address = () => state.account?.address || '';
export const walletName = () => state.w?.name || '';
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
/** The wallets in this browser: [{ name, icon }]. */
export const wallets = () => [...found.values()].map((w) => ({ name: w.name, icon: /^data:image\/|^https:\/\//.test(w.icon || '') ? w.icon : '' }));

/** Connect the wallet called `name` (one of wallets()). */
export async function connect(name) {
  const w = found.get(name);
  if (!w) throw new Error('That wallet is not in this browser.');
  let res;
  try { res = await w.features['standard:connect'].connect(); }
  catch (e) { throw new Error(/reject|denied|cancel/i.test(e?.message || '') ? 'Connection cancelled in the wallet.' : e?.message || 'The wallet could not connect.'); }
  if (!res?.accounts?.[0]) throw new Error('That wallet returned no account.');
  state.w = w; state.account = res.accounts[0];
  w.features['standard:events']?.on('change', ({ accounts: next }) => { if (next) { state.account = next[0] ?? null; emit(); } });
  try { localStorage.setItem('zforge:wallet', w.name); } catch { /* storage off */ }
  emit();
  return state.account.address;
}
/** Reconnect without a popup when this site was approved before. */
export async function resume() {
  let name = ''; try { name = localStorage.getItem('zforge:wallet') || ''; } catch { /* storage off */ }
  if (!name) return '';
  await new Promise((ok) => setTimeout(ok, 300)); // wallets register a moment after load
  const w = found.get(name); if (!w) return '';
  try {
    const res = await w.features['standard:connect'].connect({ silent: true });
    if (!res?.accounts?.[0]) return '';
    state.w = w; state.account = res.accounts[0]; emit();
    return state.account.address;
  } catch { return ''; }
}
export async function disconnect() {
  try { await state.w?.features['standard:disconnect']?.disconnect(); } catch { /* ignore */ }
  try { localStorage.removeItem('zforge:wallet'); } catch { /* storage off */ }
  state.w = null; state.account = null; emit();
}

/** Have the wallet sign `unsigned` (a serialized transaction; other signatures may already be in it) and get it on
 *  chain through `send(base64)`. Returns the transaction id. */
export async function signAndSend(unsigned, { chain = 'solana:mainnet', send }) {
  if (!state.account) throw new Error('Connect a wallet first.');
  const f = state.w.features;
  try {
    if (f['solana:signTransaction']) {
      const [out] = await f['solana:signTransaction'].signTransaction({ account: state.account, transaction: unsigned, chain });
      let s = ''; for (const b of out.signedTransaction) s += String.fromCharCode(b);
      return send(btoa(s));
    }
    if (!f['solana:signAndSendTransaction']) throw new Error('This wallet cannot sign transactions. Use Phantom, Solflare or Backpack.');
    const [out] = await f['solana:signAndSendTransaction'].signAndSendTransaction({ account: state.account, transaction: unsigned, chain });
    return base58(out.signature);
  } catch (e) {
    if (/reject|denied|cancel/i.test(e?.message || '')) throw new Error('Cancelled in the wallet.');
    throw e;
  }
}

/** Have the wallet sign a text message. Returns the 64-byte signature. */
export async function signMessage(text) {
  if (!state.account) throw new Error('Connect a wallet first.');
  const f = state.w.features['solana:signMessage'];
  if (!f) throw new Error('This wallet cannot sign messages. Use Phantom, Solflare or Backpack.');
  try {
    const [out] = await f.signMessage({ account: state.account, message: new TextEncoder().encode(text) });
    return Uint8Array.from(out.signature);
  } catch (e) {
    if (/reject|denied|cancel/i.test(e?.message || '')) throw new Error('Cancelled in the wallet.');
    throw e;
  }
}

/** Whether the connected wallet signs v0 transactions (ones that load accounts from a lookup table). */
export function supportsV0() {
  const f = state.w?.features || {};
  const v = (f['solana:signTransaction'] || f['solana:signAndSendTransaction'])?.supportedTransactionVersions || [];
  return v.includes(0) || v.includes('0');
}
