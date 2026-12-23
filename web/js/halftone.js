// Halftone renderer (from ZVAULT, by way of MESH and POCKET): a rotated dot screen of ink, like a printed page,
// with Zcash yellow for the moments something happens. Scenes (scenes.js) return a density per dot; the engine
// handles the grid, buckets, pointer swell, visibility and motion.

const INK = { zec: '247,176,21', gold: '226,146,6', amber: '186,112,0' };
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

export function halftone(canvas, scene, o = {}) {
  const opt = { spacing: 9, angle: 0.36, maxR: 0.62, dark: false, fps: 30, rim: 0.27, tint: 1, pointer: true, ...o };
  const ctx = canvas.getContext('2d');
  if (!ctx) return { stop() {}, pulse() {} };
  let w = 0, h = 0, dpr = 1, xs = new Float32Array(0), ys = new Float32Array(0), n = 0;
  let raf = 0, visible = false, alive = true, last = 0;
  const t0 = performance.now();
  const ptr = { x: -1e4, y: -1e4, k: 0, target: 0 };
  const state = { pulses: [], t: 0 };

  function grid() {
    const s = opt.spacing * (innerWidth < 600 && w > 300 ? 1.15 : 1);
    const ca = Math.cos(opt.angle), sa = Math.sin(opt.angle);
    const span = Math.ceil(Math.hypot(w, h) / s) + 2;
    const cx = w / 2, cy = h / 2;
    const px = [], py = [];
    for (let i = -span; i <= span; i++) {
      for (let j = -span; j <= span; j++) {
        const x = cx + (i * ca - j * sa) * s, y = cy + (i * sa + j * ca) * s;
        if (x < -s || y < -s || x > w + s || y > h + s) continue;
        px.push(x); py.push(y);
      }
    }
    xs = Float32Array.from(px); ys = Float32Array.from(py); n = xs.length;
    state.s = s;
  }

  function resize() {
    const box = canvas.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = box.width; h = box.height;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    grid();
    scene.resize?.(w, h, state);
    paint(reduce ? 3.2 : (performance.now() - t0) / 1000);
  }

  const out = { v: 0, a: 0, ink: 'zec' };
  function paint(t) {
    state.t = t;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!n) return;
    scene.frame?.(t, state);
    ptr.k += (ptr.target - ptr.k) * 0.08;
    const s = state.s, maxR = s * opt.maxR, off = opt.rim;
    const pm = new Path2D(), pg = new Path2D(), pb = new Path2D(), pk = new Path2D();
    const acc = { zec: new Path2D() };
    for (let i = 0; i < n; i++) {
      const x = xs[i], y = ys[i];
      out.v = 0; out.a = 0;
      scene.at(x, y, t, out, state);
      let v = out.v;
      if (opt.pointer && ptr.k > 0.01 && v > 0.02) {
        const d2 = (x - ptr.x) ** 2 + (y - ptr.y) ** 2;
        v = Math.min(1, v + Math.exp(-d2 / 5200) * ptr.k * 0.45);
      }
      if (v < 0.03 && out.a < 0.05) continue;
      const r = 0.35 + Math.sqrt(v) * maxR;
      if (out.a > 0.32) {
        const ra = 0.4 + Math.sqrt(Math.max(v, out.a)) * maxR * 1.04;
        const p = acc.zec;
        p.moveTo(x + ra, y); p.arc(x, y, ra, 0, 6.2832);
        continue;
      }
      // misregistered ink rims only when tinted; plain ink dots otherwise
      if (opt.tint > 0) {
        const d = r * off;
        pm.moveTo(x - d + r, y - d * 0.35); pm.arc(x - d, y - d * 0.35, r, 0, 6.2832);
        pg.moveTo(x + d * 0.85 + r, y - d * 0.55); pg.arc(x + d * 0.85, y - d * 0.55, r, 0, 6.2832);
        pb.moveTo(x + d * 0.15 + r, y + d); pb.arc(x + d * 0.15, y + d, r, 0, 6.2832);
      }
      const rk = opt.tint > 0 ? r * 0.9 : r;
      pk.moveTo(x + rk, y); pk.arc(x, y, rk, 0, 6.2832);
    }
    const ink = opt.ink || (opt.dark ? '246,246,243' : '11,11,13');
    ctx.globalAlpha = 1;
    const k = opt.tint;
    if (k > 0) {
      ctx.fillStyle = `rgba(${INK.zec},${(opt.dark ? 0.85 : 0.8) * k})`; ctx.fill(pm);
      ctx.fillStyle = `rgba(${INK.gold},${(opt.dark ? 0.8 : 0.7) * k})`; ctx.fill(pg);
      ctx.fillStyle = `rgba(${INK.amber},${(opt.dark ? 0.7 : 0.6) * k})`; ctx.fill(pb);
    }
    ctx.fillStyle = `rgba(${ink},${opt.dark ? 0.96 : 0.94})`; ctx.fill(pk);
    ctx.fillStyle = `rgb(${opt.accent || INK.zec})`; ctx.fill(acc.zec);
  }

  const frame = now => {
    raf = 0;
    if (!alive || !visible || document.hidden) return;
    if (now - last > 1000 / opt.fps) { last = now; paint((now - t0) / 1000); }
    raf = requestAnimationFrame(frame);
  };
  const start = () => { if (!reduce && !raf && alive && visible && !document.hidden) raf = requestAnimationFrame(frame); };
  const onMove = e => {
    const b = canvas.getBoundingClientRect();
    ptr.x = e.clientX - b.left; ptr.y = e.clientY - b.top;
    ptr.target = e.pointerType !== 'touch' && ptr.x >= 0 && ptr.y >= 0 && ptr.x <= b.width && ptr.y <= b.height ? 1 : 0;
  };
  const ro = new ResizeObserver(resize);
  const io = new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); start(); }, { rootMargin: '80px' });
  ro.observe(canvas); io.observe(canvas);
  if (!reduce) { if (opt.pointer) addEventListener('pointermove', onMove, { passive: true }); document.addEventListener('visibilitychange', start); }

  return {
    state,
    pulse(dir) { state.pulses.push({ dir, born: state.t }); if (reduce) paint(state.t); },
    stop() { alive = false; ro.disconnect(); io.disconnect(); removeEventListener('pointermove', onMove); cancelAnimationFrame(raf); },
  };
}

