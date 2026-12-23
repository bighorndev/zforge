// What the halftone engine draws for ZFORGE: the machine itself (an Antminer Z15 Pro at its real proportions,
// 428 x 195 x 290 mm, seen from the front corner, two fans turning in its end plate), the empty rack slot it will go
// into, and four small scenes for "how it works". Every scene answers one question per dot: how much ink here, and
// is this dot Zcash yellow right now?
import { smooth } from './halftone.js';

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const hash = (x, y) => (((Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1) + 1) % 1;

// The Zcash Z inside a unit box (u, v in -0.5..0.5): two bars and the diagonal between them.
function onZ(u, v) {
  if (Math.abs(u) > 0.36 || Math.abs(v) > 0.4) return false;
  if (v < -0.26 || v > 0.26) return true; // top and bottom bars
  const k = (v + 0.26) / 0.52; // 0 at the top bar, 1 at the bottom one
  return Math.abs(u - (0.3 - 0.6 * k)) < 0.11; // the diagonal runs top right to bottom left
}

/* ------------------------------------------------------------------------------------------------ the machine */
const W = 195, H = 290, L = 428; // mm: front width, height, length
const FANS = [{ w: 97.5, h: 78 }, { w: 97.5, h: 212 }];
const FAN_R = 58;

/**
 * The machine. Options: scale (the box's height against the canvas), ghost (only the slot it will fill, dashed),
 * cam (a steadier, plainer view for the room's camera), shares (yellow solutions leave the exhaust), spin (fan speed).
 * Pulses: 'share' (one solution leaves the exhaust), 'block' (the fan rings light: the pool found a block).
 */
export function minerScene({ scale = 0.62, ghost = false, cam = false, shares = 0.55, spin = 2.4, sway = 0.035, ox = 0, oy = 0 } = {}) {
  let cx = 0, cy = 0, R = 1, t0 = 0;
  // the view: the fan end turned toward you, the long side running back to the right, the top just showing
  const VIEW = { ew: 0.21, lw: 0.9, el: -0.5, ll: 0.56 };
  const vec = (a, len) => [Math.cos(a) * len, Math.sin(a) * len];
  let EW = vec(VIEW.ew, VIEW.lw), EL = vec(VIEW.el, VIEW.ll);
  let inv = null;
  const parts = [];
  let nextShare = 0.5, nextBlock = 5, blockAt = -99;
  const solve = (px, py, u, v) => { const det = u[0] * v[1] - u[1] * v[0]; return [(px * v[1] - py * v[0]) / det, (u[0] * py - u[1] * px) / det]; };
  const at3 = (w, h, l) => [w * EW[0] + l * EL[0], w * EW[1] + l * EL[1] - h];
  return {
    resize(w, h) {
      // fit the box's projected corners into the canvas
      const pts = [];
      for (const a of [0, W]) for (const b of [0, H]) for (const c of [0, L]) pts.push(at3(a, b, c));
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
      R = (Math.min(w, h) * scale) / Math.max(bw, bh);
      cx = w / 2 - ((Math.max(...xs) + Math.min(...xs)) / 2) * R + ox * w;
      cy = h / 2 - ((Math.max(...ys) + Math.min(...ys)) / 2) * R + oy * h;
    },
    frame(t, st) {
      t0 = t;
      const a = cam ? 0 : sway * Math.sin(t * 0.13);
      EW = vec(VIEW.ew + a * 0.6, VIEW.lw);
      EL = vec(VIEW.el + a, VIEW.ll);
      inv = { front: [EW, [0, -1]], side: [EL, [0, -1]], top: [EW, EL] };
      if (ghost) return;
      // ambient: solutions leave the exhaust end, and now and then the pool finds a block
      if (shares && t > nextShare) { st.pulses.push({ dir: 'share', born: t }); nextShare = t + (0.35 + Math.random() * 0.6) / shares; }
      if (!cam && t > nextBlock) { st.pulses.push({ dir: 'block', born: t }); nextBlock = t + 7 + Math.random() * 4; }
      for (let i = st.pulses.length - 1; i >= 0; i--) {
        const p = st.pulses[i];
        if (p.dir === 'share') {
          // leave from a point on the top face near the rear (exhaust) end, drift up and away
          const w = 30 + Math.random() * 140, l = L - 18 - Math.random() * 40;
          const [sx, sy] = at3(w, H, l);
          parts.push({ born: p.born, x: sx, y: sy, vx: 22 + Math.random() * 26, vy: -60 - Math.random() * 40, r: 5 + Math.random() * 4 });
        } else if (p.dir === 'block') {
          blockAt = p.born;
          for (let k = 0; k < 9; k++) {
            const [sx, sy] = at3(97, H * (0.15 + 0.7 * Math.random()), 0);
            parts.push({ born: p.born + k * 0.05, x: sx, y: sy, vx: -60 - Math.random() * 70, vy: -50 + Math.random() * 60, r: 6 + Math.random() * 5 });
          }
        }
        st.pulses.splice(i, 1);
      }
      for (let i = parts.length - 1; i >= 0; i--) if (t - parts[i].born > 2.4) parts.splice(i, 1);
    },
    at(x, y, t, out) {
      if (!inv) return;
      const px = (x - cx) / R, py = (y - cy) / R;
      const e = 3.2 / R + 2.2; // an edge's half width in mm, at least a dot wide
      let v = 0, a = 0;
      // front end plate (l = 0)
      const [fw, fh] = solve(px, py, inv.front[0], inv.front[1]);
      const [sl, sh] = solve(px - W * EW[0], py - W * EW[1], inv.side[0], inv.side[1]);
      const [tw, tl] = solve(px, py + H, inv.top[0], inv.top[1]);
      if (ghost) {
        // the slot: the box's outline, dashed, and the shelf it stands on
        const dash = (s) => (Math.floor(s / 14) % 2 === 0 ? 1 : 0);
        if (fw > -e && fw < W + e && fh > -e && fh < H + e && (Math.abs(fw) < e || Math.abs(fw - W) < e || Math.abs(fh) < e || Math.abs(fh - H) < e)) v = 0.55 * dash(Math.abs(fw - W) < e || Math.abs(fw) < e ? fh : fw);
        if (sl > -e && sl < L + e && sh > -e && sh < H + e && (Math.abs(sl - L) < e || Math.abs(sh) < e || Math.abs(sh - H) < e)) v = Math.max(v, 0.4 * dash(Math.abs(sl - L) < e ? sh : sl));
        if (tw > -e && tw < W + e && tl > -e && tl < L + e && (Math.abs(tw) < e || Math.abs(tl - L) < e)) v = Math.max(v, 0.4 * dash(Math.abs(tw) < e ? tl : tw));
        const [gw, gl] = solve(px, py, inv.top[0], inv.top[1]); // the shelf, at h = 0
        if (gw > -60 && gw < W + 90 && gl > -80 && gl < L + 60 && (v < 0.1)) v = Math.max(v, 0.16 + 0.06 * Math.sin(gl * 0.2));
        out.v = v;
        return;
      }
      if (fw >= 0 && fw <= W && fh >= 0 && fh <= H) {
        v = 0.34;
        if (fw < e * 1.6 || fw > W - e * 1.6 || fh < e * 1.6 || fh > H - e * 1.6) v = 0.95;
        for (let k = 0; k < 2; k++) {
          const f = FANS[k], du = fw - f.w, dv = fh - f.h, d = Math.hypot(du, dv);
          if (d < FAN_R + 4) {
            if (d > FAN_R - 6) { v = 0.95; if (t0 - blockAt < 1.6) a = 0.95 * (1 - smooth(0.9, 1.6, t0 - blockAt)); }
            else if (d < FAN_R * 0.26) v = 0.92;
            else {
              // blades turning behind a finger guard: the guard's rings and spokes stay put, the blades show between
              const ang = Math.atan2(dv, du);
              const th = ang - t0 * spin * (k ? 1.04 : 1);
              v = Math.sin(7 * (th + 0.35 * (d / FAN_R))) > 0.1 ? 0.5 : 0.05;
              if (Math.abs(d - FAN_R * 0.5) < 2.4 || Math.abs(d - FAN_R * 0.75) < 2.4) v = 0.9;
              const sp = ((ang % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
              if (Math.min(sp, Math.PI / 2 - sp) * d < 2.6) v = 0.9;
            }
          }
          // the fan housing's corner screws
          if (Math.abs(Math.abs(du) - 52) < 4 && Math.abs(Math.abs(dv) - 52) < 4) v = 0.95;
        }
        // status LED and the network port, between the fans
        if (Math.hypot(fw - 26, fh - 145) < 4.5) { v = 0.9; a = Math.max(a, (Math.sin(t0 * 3.2) > -0.2 ? 0.95 : 0)); }
        if (fw > 140 && fw < 170 && fh > 139 && fh < 152) v = 0.95;
      } else if (sl >= 0 && sl <= L && sh >= 0 && sh <= H) {
        // the long side: three hash boards behind a plain case, a label with the mark
        v = 0.2 + 0.03 * Math.sin(sl * 0.9);
        if (sl < e * 1.4 || sl > L - e * 1.4 || sh < e * 1.4 || sh > H - e * 1.4) v = 0.9;
        if (Math.abs(sh - 97) < 2.6 || Math.abs(sh - 193) < 2.6) v = Math.max(v, 0.6);
        // the mark, big on the side: a black plate, the yellow chip, the black Z
        const cu = (sl - 214) / 96, cv = (sh - 145) / -96;
        if (Math.abs(cu) < 0.62 && Math.abs(cv) < 0.62) {
          v = 0.93;
          if (Math.abs(cu) < 0.5 && Math.abs(cv) < 0.5) { if (onZ(cu, cv)) v = 0.95; else { v = 0.6; a = 0.92; } }
        }
        if ((Math.abs(sl - 12) < 3.5 || Math.abs(sl - L + 12) < 3.5) && (Math.abs(sh - 14) < 3.5 || Math.abs(sh - H + 14) < 3.5)) v = 0.95;
      } else if (tw >= 0 && tw <= W && tl >= 0 && tl <= L) {
        v = 0.1 + 0.03 * Math.sin(tl * 0.7);
        if (tw < e * 1.2 || tw > W - e * 1.2 || tl < e * 1.2 || tl > L - e * 1.2) v = 0.88;
        if (Math.abs(tw - W / 2) < 1.4) v = Math.max(v, 0.36);
        if ((Math.abs(tw - 14) < 3 || Math.abs(tw - W + 14) < 3) && (Math.abs(tl - 16) < 3 || Math.abs(tl - L + 16) < 3)) v = 0.8;
      } else {
        // the floor: a soft shadow thrown forward and to the right
        const [gw, gl] = solve(px, py, inv.top[0], inv.top[1]);
        const out1 = Math.max(-gl, gw - W, 0);
        if (gw > -8 && gw < W + 70 && gl > -70 && gl < L + 8 && out1 > 0) {
          const k = Math.exp(-out1 / (cam ? 16 : 26));
          if (hash(x, y) < k * 0.9) v = 0.14 + 0.22 * k;
        }
      }
      // solutions in flight
      for (const p of parts) {
        const age = t0 - p.born;
        if (age < 0) continue;
        const qx = p.x + p.vx * age, qy = p.y + p.vy * age + 18 * age * age;
        const r = p.r * (1 - smooth(1.4, 2.4, age));
        const dd = (px - qx) ** 2 + (py - qy) ** 2;
        if (dd < r * r) { v = Math.max(v, 0.85); a = Math.max(a, 0.95); }
      }
      out.v = v;
      if (a > 0) { out.a = a; out.ink = 'zec'; }
    },
  };
}

/* ------------------------------------------------------------------------------------------------ steps */
const inBox = (x, y, b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h;
function boxEdge(x, y, b, th) {
  const inside = x > b.x - th && x < b.x + b.w + th && y > b.y - th && y < b.y + b.h + th;
  const core = x > b.x + th && x < b.x + b.w - th && y > b.y + th && y < b.y + b.h - th;
  return inside && !core;
}

export function stepScene(kind) {
  let Wd = 1, Hd = 1;
  const loop = 5.2;
  return {
    resize(w, h) { Wd = w; Hd = h; },
    at(x, y, t, out) {
      const p = (t % loop) / loop, th = Math.max(3.5, Wd * 0.014);
      let v = 0;
      if (kind === 'fees') {
        // trades on the left drop fees into the budget bar, which fills in yellow
        const bar = { x: Wd * 0.12, y: Hd * 0.66, w: Wd * 0.76, h: Hd * 0.13 };
        if (boxEdge(x, y, bar, th * 0.5)) v = 0.85;
        const fill = bar.x + bar.w * (0.08 + 0.84 * smooth(0.04, 0.9, p));
        if (inBox(x, y, { x: bar.x + th, y: bar.y + th, w: fill - bar.x - th, h: bar.h - th * 2 })) { v = 0.6; out.a = 0.9; }
        for (let k = 0; k < 6; k++) { const tx = bar.x + (bar.w * (k + 1)) / 7; if (Math.abs(x - tx) < th * 0.3 && y > bar.y + bar.h && y < bar.y + bar.h + th * 2) v = 0.5; }
        for (let n = 0; n < 5; n++) {
          const ph = (p * 2.2 + n / 5) % 1;
          const sx = Wd * (0.16 + n * 0.15), top = Hd * 0.12;
          const py2 = top + (bar.y - top) * smooth(0, 0.8, ph);
          const d = Math.hypot(x - sx, y - py2), r = Wd * 0.032 * (1 - smooth(0.8, 0.95, ph));
          if (d < r) { v = Math.max(v, d > r * 0.6 ? 0.88 : 0.4); if (ph > 0.5) out.a = Math.max(out.a, 0.9); }
        }
      } else if (kind === 'rack') {
        // the machine slides into its slot on the shelf, the cord goes in, the LED lights
        const shelf = Hd * 0.76;
        if (Math.abs(y - shelf) < th * 0.6 && x > Wd * 0.06 && x < Wd * 0.94) v = 0.85;
        if (Math.abs(y - Hd * 0.14) < th * 0.4 && x > Wd * 0.06 && x < Wd * 0.94) v = 0.4;
        for (const px of [Wd * 0.08, Wd * 0.92]) if (Math.abs(x - px) < th * 0.6 && y > Hd * 0.1 && y < shelf + th) v = 0.7;
        const slide = 1 - smooth(0.05, 0.45, p);
        const box = { x: Wd * 0.2 + Wd * 0.62 * slide, y: Hd * 0.34, w: Wd * 0.5, h: shelf - Hd * 0.34 - th * 0.6 };
        if (inBox(x, y, box)) {
          v = Math.max(v, 0.55);
          if (boxEdge(x, y, box, th * 0.5)) v = 0.92;
          const fcx = box.x + box.w * 0.24, fcy = box.y + box.h / 2, fr = box.h * 0.34;
          const d = Math.hypot(x - fcx, y - fcy);
          if (d < fr) { const b = Math.sin(7 * (Math.atan2(y - fcy, x - fcx) - t * (p > 0.6 ? 6 : 0.2))); v = d > fr * 0.84 ? 0.9 : b > 0.2 ? 0.75 : 0.15; }
          if (Math.hypot(x - (box.x + box.w * 0.62), y - (box.y + box.h * 0.3)) < th * 1.1 && p > 0.62) { v = 0.9; out.a = 0.95; }
        }
        // the power cord, plugged once the box is home
        const cordX = box.x + box.w;
        if (p > 0.48 && Math.abs(y - (box.y + box.h * 0.7)) < th * 0.35 && x > cordX && x < cordX + (Wd * 0.94 - cordX) * smooth(0.48, 0.6, p)) v = 0.8;
      } else if (kind === 'mine') {
        // a fan turns, solutions leave it, a Z coin fills in yellow on the right
        const fcx = Wd * 0.27, fcy = Hd * 0.5, fr = Math.min(Wd, Hd) * 0.27;
        const d = Math.hypot(x - fcx, y - fcy);
        if (d < fr) {
          if (d > fr * 0.86) v = 0.9;
          else if (d < fr * 0.26) v = 0.85;
          else v = Math.sin(7 * (Math.atan2(y - fcy, x - fcx) - t * 2.6 + 0.9 * (d / fr))) > 0.2 ? 0.75 : 0.12;
        }
        const ccx = Wd * 0.78, ccy = Hd * 0.5, cr = Math.min(Wd, Hd) * 0.2;
        const dc = Math.hypot(x - ccx, y - ccy);
        if (dc < cr) {
          const level = ccy + cr - 2 * cr * smooth(0.05, 0.92, p);
          v = Math.max(v, dc > cr * 0.82 ? 0.88 : 0.3);
          if (dc <= cr * 0.82 && y > level) { v = 0.6; out.a = 0.92; }
          if (onZ((x - ccx) / (cr * 1.25), (y - ccy) / (cr * 1.25))) { v = 0.95; out.a = 0; }
        }
        for (let n = 0; n < 6; n++) {
          const ph = (p * 3 + n / 6) % 1;
          const sx = fcx + fr + (ccx - cr - fcx - fr) * smooth(0, 1, ph), sy = fcy + Math.sin(ph * Math.PI + n) * Hd * 0.12;
          if (Math.hypot(x - sx, y - sy) < Wd * 0.022 && ph < 0.96) { v = Math.max(v, 0.85); out.a = Math.max(out.a, 0.95); }
        }
      } else {
        // a month's ZEC: costs come off first, then 70 to holders and 30 kept
        const coin = { x: Wd * 0.5, y: Hd * 0.22, r: Math.min(Wd, Hd) * 0.15 };
        const dc = Math.hypot(x - coin.x, y - coin.y);
        if (dc < coin.r) { v = dc > coin.r * 0.82 ? 0.88 : 0.5; if (dc <= coin.r * 0.82) out.a = 0.9; if (onZ((x - coin.x) / (coin.r * 1.25), (y - coin.y) / (coin.r * 1.25))) { v = 0.95; out.a = 0; } }
        // the cost cut, a grey block that leaves to the left first
        const cost = smooth(0.08, 0.3, p);
        const cb = { x: Wd * 0.1 - cost * Wd * 0.05, y: Hd * 0.5, w: Wd * 0.14, h: Hd * 0.12 };
        if (p > 0.08 && inBox(x, y, cb)) v = Math.max(v, 0.5);
        // holders: five wallets on the floor fill in yellow; the kept share drops into a box on the right
        for (let k = 0; k < 5; k++) {
          const wx = Wd * (0.3 + k * 0.1), wy = Hd * 0.8, wr = Wd * 0.03;
          const ph = smooth(0.35 + k * 0.05, 0.6 + k * 0.05, p);
          if (Math.hypot(x - wx, y - wy) < wr) { v = Math.max(v, 0.85); if (ph > 0.99) out.a = 0.92; }
          const dy = coin.y + coin.r + (wy - wr - coin.y - coin.r) * ph, dx = coin.x + (wx - coin.x) * ph;
          if (ph > 0.01 && ph < 0.99 && Math.hypot(x - dx, y - dy) < wr * 0.55) { v = Math.max(v, 0.8); out.a = 0.95; }
        }
        const keep = { x: Wd * 0.8, y: Hd * 0.62, w: Wd * 0.12, h: Hd * 0.26 };
        if (boxEdge(x, y, keep, th * 0.5) && !(y < keep.y + th && x > keep.x + th && x < keep.x + keep.w - th)) v = Math.max(v, 0.8);
        const kl = keep.y + keep.h - (keep.h - th) * 0.4 * smooth(0.6, 0.85, p);
        if (x > keep.x + th && x < keep.x + keep.w - th && y > kl && y < keep.y + keep.h - th) { v = Math.max(v, 0.55); out.a = 0.85; }
      }
      out.v = v;
      if (out.a) out.ink = 'zec';
    },
  };
}

/* ------------------------------------------------------------------------------------------------ one fan */
/** A single fan seen face on: frame, guard, seven blades turning, the chip mark on its hub. For the closing card. */
export function fanScene({ scale = 0.42, spin = 1.6 } = {}) {
  let cx = 0, cy = 0, R = 1;
  return {
    resize(w, h) { R = Math.min(w, h) * scale; cx = w / 2; cy = h / 2; },
    at(x, y, t, out) {
      const u = (x - cx) / R, v = (y - cy) / R, d = Math.hypot(u, v);
      let val = 0, a = 0;
      if (Math.abs(u) < 1.12 && Math.abs(v) < 1.12) {
        val = 0.22; // the housing
        if (Math.abs(Math.abs(u) - 0.96) < 0.05 && Math.abs(Math.abs(v) - 0.96) < 0.05) val = 0.95; // screws
      }
      if (d < 1.04) {
        if (d > 0.95) val = 0.92;
        else if (d < 0.3) {
          val = 0.85;
          const cu = u / 0.42, cv = v / 0.42; // the chip mark on the hub
          if (Math.abs(cu) < 0.5 && Math.abs(cv) < 0.5) { if (onZ(cu, cv)) val = 0.95; else { val = 0.5; a = 0.9; } }
        } else {
          const th = Math.atan2(v, u) - t * spin;
          val = Math.sin(7 * (th + 0.95 * d)) > 0.2 ? 0.78 : 0.08;
          if (Math.abs(d - 0.62) < 0.02) val = Math.max(val, 0.5);
        }
      }
      out.v = val;
      if (a) { out.a = a; out.ink = 'zec'; }
    },
  };
}
