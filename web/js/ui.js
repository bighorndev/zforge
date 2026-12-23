// Shared bits for the ZFORGE page: selectors, formatting, the bar's chips, reveal on scroll.
import { CA, X } from './config.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const short = (a, n = 4) => (a && a.length > n * 2 + 3 ? `${a.slice(0, n)}…${a.slice(-n)}` : a || '');

export function ago(ts) {
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (!isFinite(s)) return '';
  if (s < 10) return 'just now';
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const ICON = {
  ok: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.4 5 8.8l4.6-5.6"/></svg>',
  no: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5"/></svg>',
  maybe: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 3v3.6M6 8.9v.1"/></svg>',
  ext: '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2.5h5v5M9.5 2.5 3 9"/></svg>',
};
export const mark = (s) => (s === true ? 'ok' : s === false ? 'no' : 'maybe');
export const loadingHTML = (text) => `<div class="v-loading" role="status"><span class="spinner"></span>${esc(text)}</div>`;

const COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const TICK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>';

// Every [data-ca] becomes a copy chip: short address in the bar, the whole one where data-ca="full".
function caChips() {
  $$('[data-ca]').forEach((el) => {
    if (!CA) { el.hidden = true; return; }
    const full = el.dataset.ca === 'full';
    const paint = (done) => { el.innerHTML = `<span class="ca-k">CA</span><span class="ca-v">${done ? 'Copied' : full ? CA : CA.slice(0, 4) + '…' + CA.slice(-4)}</span>${done ? TICK : COPY}`; el.classList.toggle('is-copied', done); };
    paint(false);
    el.hidden = false;
    el.title = CA;
    el.setAttribute('aria-label', 'Copy the ZFORGE contract address ' + CA);
    let t;
    el.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(CA); } catch {
        const r = document.createRange(), v = el.querySelector('.ca-v'); v.textContent = CA; r.selectNodeContents(v); getSelection().removeAllRanges(); getSelection().addRange(r); return;
      }
      paint(true); clearTimeout(t); t = setTimeout(() => paint(false), 1600);
    });
  });
}

export function chrome() {
  caChips();
  $$('[data-x]').forEach((el) => { if (X) { el.href = X; el.hidden = false; } else el.hidden = true; });
  addEventListener('error', (e) => { const t = e.target; if (t instanceof HTMLImageElement && t.classList.contains('v-img')) { const sp = document.createElement('span'); sp.className = 'v-img'; t.replaceWith(sp); } }, true);
  const bar = $('#bar');
  if (bar) {
    const onScroll = () => bar.classList.toggle('is-stuck', scrollY > 8);
    addEventListener('scroll', onScroll, { passive: true }); onScroll();
  }
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  $$('.rv').forEach((el) => io.observe(el));
}
