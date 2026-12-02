// Prozedurale Grafiken ab dem Stamm: Felder, Werkstätten, Häuser, Stadtgebäude.
// Gleiche Regeln wie art.js: einmal zeichnen, als Textur speichern; Licht von links oben.
// Isometrie: Bodenpunkt (u, v) mit Höhe z -> Bildschirm (u - v, (u + v) / 2 - z).

import { shadeC, mixC } from './art.js';

function seeded(seed) {
  let a = seed * 2654435761 >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const P = (u, v, z = 0) => [u - v, (u + v) / 2 - z];
function poly(g, c, pts, a = 1) { g.beginFill(c, a); g.drawPolygon(pts.flat()); g.endFill(); }
function line(g, w, c, pts, a = 1) { g.lineStyle(w, c, a); g.moveTo(...pts[0]); for (let i = 1; i < pts.length; i++) g.lineTo(...pts[i]); g.lineStyle(0); }
function shadowIso(g, a, b, k = 0.2) {
  poly(g, 0x000000, [P(-a / 2 + 2, -b / 2 + 2), P(a / 2 + 6, -b / 2 + 2), P(a / 2 + 6, b / 2 + 6), P(-a / 2 + 2, b / 2 + 6)], k * 0.6);
  poly(g, 0x000000, [P(-a / 2 + 1, -b / 2 + 1), P(a / 2 + 3, -b / 2 + 1), P(a / 2 + 3, b / 2 + 3), P(-a / 2 + 1, b / 2 + 3)], k);
}
function stone(g, x, y, r, c = 0x8c867c) {
  g.beginFill(shadeC(c, 0.7)); g.drawEllipse(x + 0.3, y + 0.3, r, r * 0.65); g.endFill();
  g.beginFill(c); g.drawEllipse(x, y - 0.2, r * 0.9, r * 0.55); g.endFill();
  g.beginFill(shadeC(c, 1.25)); g.drawEllipse(x - r * 0.3, y - r * 0.35, r * 0.4, r * 0.25); g.endFill();
}
function logEnd(g, x, y, r) { g.beginFill(0xd2ad74); g.drawEllipse(x, y, r * 0.8, r); g.endFill(); g.lineStyle(0.3, 0x8a6238); g.drawEllipse(x, y, r * 0.4, r * 0.5); g.lineStyle(0); }
function woodpile(g, x, y, n = 3) {
  for (let r = 0; r < n; r++) for (let k = 0; k < n - r; k++) {
    const px = x + k * 2.6 + r * 1.3, py = y - r * 2.2 + k * 0.4;
    g.beginFill(0x6e4c2c); g.drawRect(px - 4, py - 1.1, 4, 2.2); g.endFill();
    logEnd(g, px, py, 1.1);
  }
}
function sack(g, x, y, c = 0xd8c8a0) {
  g.beginFill(shadeC(c, 0.75)); g.drawEllipse(x + 0.6, y - 2.5, 2.6, 3.2); g.endFill();
  g.beginFill(c); g.drawEllipse(x, y - 3, 2.4, 3); g.endFill();
  g.beginFill(shadeC(c, 0.85)); g.drawRect(x - 1, y - 6.6, 2, 1.2); g.endFill();
}
function pot(g, x, y, s = 1, c = 0xb8643a) {
  g.beginFill(shadeC(c, 0.75)); g.drawEllipse(x + 0.4 * s, y - 2.4 * s, 2.4 * s, 2.6 * s); g.endFill();
  g.beginFill(c); g.drawEllipse(x, y - 2.6 * s, 2.2 * s, 2.5 * s); g.endFill();
  g.beginFill(shadeC(c, 1.25)); g.drawEllipse(x - 0.8 * s, y - 3.3 * s, 0.7 * s, 1.1 * s); g.endFill();
  g.beginFill(shadeC(c, 0.55)); g.drawEllipse(x, y - 5 * s, 1.2 * s, 0.45 * s); g.endFill();
}
function barrel(g, x, y, s = 1) {
  g.beginFill(0x6a4626); g.drawRoundedRect(x - 2.6 * s, y - 6.5 * s, 5.2 * s, 6.5 * s, 1.6 * s); g.endFill();
  g.beginFill(0x8a5e34); g.drawRoundedRect(x - 2.6 * s, y - 6.5 * s, 2.6 * s, 6.5 * s, 1.4 * s); g.endFill();
  g.lineStyle(0.6 * s, 0x3a2a1a); g.moveTo(x - 2.6 * s, y - 5 * s); g.lineTo(x + 2.6 * s, y - 5 * s); g.moveTo(x - 2.6 * s, y - 1.6 * s); g.lineTo(x + 2.6 * s, y - 1.6 * s); g.lineStyle(0);
  g.beginFill(0x9a7044); g.drawEllipse(x, y - 6.5 * s, 2.6 * s, 0.9 * s); g.endFill();
}

/**
 * Haus mit rechteckigem Grundriss (a entlang u, b entlang v), Wandhöhe h, Satteldach (First entlang u).
 * opts: wall, roof, style ('thatch'|'tile'|'shingle'|'board'), timber, logs, door, windows, rh (Dachhöhe), over (Überstand), stories
 */
function house(g, a, b, h, o = {}) {
  const wall = o.wall ?? 0xb08a5a, roof = o.roof ?? 0xb08f4e, rh = o.rh ?? b * 0.55, ov = o.over ?? 2.5, rnd = seeded(o.seed ?? 7);
  const a2 = a / 2, b2 = b / 2;
  // Wände: links (v = +b/2, hell), rechts (u = +a/2, dunkel)
  const L = [P(-a2, b2), P(a2, b2), P(a2, b2, h), P(-a2, b2, h)];
  const R = [P(a2, b2), P(a2, -b2), P(a2, -b2, h), P(a2, b2, h)];
  poly(g, shadeC(wall, 1.05), L);
  poly(g, shadeC(wall, 0.72), R);
  // Giebeldreieck rechts
  poly(g, shadeC(wall, 0.66), [P(a2, b2, h), P(a2, -b2, h), P(a2, 0, h + rh)]);
  // Wandstruktur
  if (o.logs) {
    for (let z = 2; z < h; z += 2.6) { line(g, 0.5, shadeC(wall, 0.7), [P(-a2, b2, z), P(a2, b2, z)]); line(g, 0.5, shadeC(wall, 0.5), [P(a2, b2, z), P(a2, -b2, z)]); }
  } else if (o.brick) {
    for (let z = 1.6, r = 0; z < h; z += 2, r++) {
      line(g, 0.3, shadeC(wall, 0.8), [P(-a2, b2, z), P(a2, b2, z)], 0.7);
      for (let u = -a2 + (r % 2) * 2; u < a2; u += 4) line(g, 0.3, shadeC(wall, 0.8), [P(u, b2, z - 2), P(u, b2, z)], 0.6);
    }
  } else {
    for (let k = 0; k < (a * h) / 14; k++) { const u = -a2 + rnd() * a, z = rnd() * h; g.beginFill(shadeC(wall, 0.85 + rnd() * 0.3), 0.5); const [x, y] = P(u, b2, z); g.drawEllipse(x, y, 1.2, 0.6); g.endFill(); }
  }
  if (o.timber) {
    const c = 0x4a3020;
    const stories = o.stories ?? 1;
    for (let sI = 0; sI <= stories; sI++) { const z = (h / stories) * sI; line(g, 1, c, [P(-a2, b2, z), P(a2, b2, z)]); line(g, 1, shadeC(c, 0.8), [P(a2, b2, z), P(a2, -b2, z)]); }
    for (let u = -a2; u <= a2 + 0.1; u += a / 4) line(g, 1, c, [P(u, b2, 0), P(u, b2, h)]);
    for (let v = b2; v >= -b2 - 0.1; v -= b / 2) line(g, 1, shadeC(c, 0.8), [P(a2, v, 0), P(a2, v, h)]);
    for (let sI = 0; sI < stories; sI++) {
      const z0 = (h / stories) * sI, z1 = z0 + h / stories;
      line(g, 0.8, c, [P(-a2, b2, z0), P(-a2 + a / 4, b2, z1)]); line(g, 0.8, c, [P(a2, b2, z0), P(a2 - a / 4, b2, z1)]);
      line(g, 0.8, shadeC(c, 0.8), [P(a2, b2, z0), P(a2, 0, z1)]);
    }
  }
  // Fenster und Tür (auf der hellen Seite)
  const winC = o.winC ?? 0x2a2018;
  for (const [u, z] of o.windows ?? []) {
    poly(g, 0x5a4030, [P(u - 2.2, b2, z - 2.2), P(u + 2.2, b2, z - 2.2), P(u + 2.2, b2, z + 2.6), P(u - 2.2, b2, z + 2.6)]);
    poly(g, winC, [P(u - 1.6, b2, z - 1.6), P(u + 1.6, b2, z - 1.6), P(u + 1.6, b2, z + 2), P(u - 1.6, b2, z + 2)]);
    line(g, 0.5, 0x5a4030, [P(u, b2, z - 1.6), P(u, b2, z + 2)]);
  }
  for (const [v, z] of o.rwindows ?? []) {
    poly(g, 0x3a2a20, [P(a2, v - 1.8, z - 1.8), P(a2, v + 1.8, z - 1.8), P(a2, v + 1.8, z + 2.2), P(a2, v - 1.8, z + 2.2)]);
    poly(g, shadeC(winC, 0.8), [P(a2, v - 1.3, z - 1.3), P(a2, v + 1.3, z - 1.3), P(a2, v + 1.3, z + 1.7), P(a2, v - 1.3, z + 1.7)]);
  }
  if (o.door !== false) {
    const du = o.doorU ?? a2 * 0.35, dh = Math.min(h * 0.85, o.doorH ?? 7.5), dw = o.doorW ?? 2.6;
    poly(g, 0x3a2614, [P(du - dw - 0.6, b2, 0), P(du + dw + 0.6, b2, 0), P(du + dw + 0.6, b2, dh + 0.6), P(du - dw - 0.6, b2, dh + 0.6)]);
    poly(g, o.doorC ?? 0x6e4a2a, [P(du - dw, b2, 0), P(du + dw, b2, 0), P(du + dw, b2, dh), P(du - dw, b2, dh)]);
    line(g, 0.4, 0x3a2614, [P(du, b2, 0), P(du, b2, dh)]);
  }
  // Dach: hintere Fläche (oben sichtbar), dann vordere (hell)
  const z0 = h - 0.5;
  const back = [P(-a2 - ov, -b2 - ov, z0 - ov * 0.4), P(a2 + ov, -b2 - ov, z0 - ov * 0.4), P(a2 + ov, 0, h + rh), P(-a2 - ov, 0, h + rh)];
  const front = [P(-a2 - ov, 0, h + rh), P(a2 + ov, 0, h + rh), P(a2 + ov, b2 + ov, z0 - ov * 0.4), P(-a2 - ov, b2 + ov, z0 - ov * 0.4)];
  poly(g, shadeC(roof, 0.7), back);
  poly(g, shadeC(roof, 1.0), front);
  // Dachstruktur
  const st = o.style ?? 'thatch';
  const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  if (st === 'thatch') {
    for (let k = 0; k < 70; k++) {
      const t = rnd(), s2 = 0.15 + rnd() * 0.85;
      const top = lerp(front[0], front[1], t), bot = lerp(front[3], front[2], t);
      const p = lerp(top, bot, s2);
      line(g, 0.4, shadeC(roof, 0.72 + rnd() * 0.2), [p, [p[0] + 0.3, p[1] + 2.4]], 0.8);
    }
    line(g, 1.1, shadeC(roof, 0.78), [front[3], front[2]]);
    for (let k = 0; k < 30; k++) { const t = rnd(); const p = lerp(front[3], front[2], t); line(g, 0.4, shadeC(roof, 0.6), [p, [p[0] + 0.2, p[1] + 1.4]]); }
  } else {
    const rows = st === 'tile' ? 7 : 6;
    for (let r = 1; r < rows; r++) {
      const t = r / rows;
      line(g, 0.5, shadeC(roof, 0.65), [lerp(front[0], front[3], t), lerp(front[1], front[2], t)], 0.9);
      const cols = st === 'tile' ? 14 : 10;
      for (let c = 0; c < cols; c++) {
        const tt = (c + (r % 2) * 0.5) / cols;
        const p0 = lerp(lerp(front[0], front[1], tt), lerp(front[3], front[2], tt), (r - 1) / rows);
        const p1 = lerp(lerp(front[0], front[1], tt), lerp(front[3], front[2], tt), t);
        line(g, 0.35, shadeC(roof, 0.7), [p0, p1], 0.7);
      }
    }
    if (st === 'tile') for (let k = 0; k < 18; k++) { const p = lerp(lerp(front[0], front[1], rnd()), lerp(front[3], front[2], rnd()), rnd()); g.beginFill(shadeC(roof, 1.15), 0.5); g.drawEllipse(p[0], p[1], 1.2, 0.5); g.endFill(); }
  }
  // Firstbalken und Giebelrand
  line(g, 1.2, shadeC(roof, 0.55), [front[0], front[1]]);
  line(g, 0.8, shadeC(roof, 0.5), [P(a2 + ov, 0, h + rh), P(a2 + ov, b2 + ov, z0 - ov * 0.4)]);
  line(g, 0.8, shadeC(roof, 0.45), [P(a2 + ov, 0, h + rh), P(a2 + ov, -b2 - ov, z0 - ov * 0.4)]);
  if (o.chimney) {
    const [cu, cv] = o.chimney;
    const ch = h + rh * (1 - Math.abs(cv) / b2) + 4;
    const cx = P(cu, cv, 0);
    poly(g, 0x8a7a6a, [[cx[0] - 1.8, cx[1] - ch + 4], [cx[0] + 0.2, cx[1] - ch + 4.6], [cx[0] + 0.2, cx[1] - ch - 2], [cx[0] - 1.8, cx[1] - ch - 2.6]]);
    poly(g, 0x6a5a4a, [[cx[0] + 0.2, cx[1] - ch + 4.6], [cx[0] + 2, cx[1] - ch + 4], [cx[0] + 2, cx[1] - ch - 2.6], [cx[0] + 0.2, cx[1] - ch - 2]]);
    poly(g, 0x2a2420, [[cx[0] - 1.8, cx[1] - ch - 2.6], [cx[0] + 0.2, cx[1] - ch - 3.2], [cx[0] + 2, cx[1] - ch - 2.6], [cx[0] + 0.2, cx[1] - ch - 2]]);
  }
  return { top: P(0, 0, h + rh) };
}

/** Pfosten mit Pultdach (offener Schuppen) */
function shed(g, a, b, h, roof = 0x8a6a40, style = 'board') {
  const a2 = a / 2, b2 = b / 2;
  for (const [u, v] of [[-a2, -b2], [a2, -b2], [a2, b2], [-a2, b2]]) {
    const p0 = P(u, v, 0), p1 = P(u, v, h + (v < 0 ? 3 : 0));
    line(g, 1.4, 0x4a3420, [p0, p1]);
  }
  const pts = [P(-a2 - 2, -b2 - 2, h + 3.4), P(a2 + 2, -b2 - 2, h + 3.4), P(a2 + 2, b2 + 2, h - 0.5), P(-a2 - 2, b2 + 2, h - 0.5)];
  poly(g, shadeC(roof, 0.6), [P(a2 + 2, -b2 - 2, h + 3.4), P(a2 + 2, b2 + 2, h - 0.5), P(a2 + 2, b2 + 2, h - 1.5), P(a2 + 2, -b2 - 2, h + 2.4)]);
  poly(g, roof, pts);
  const lerp = (p, q, t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  for (let k = 1; k < 8; k++) line(g, 0.5, shadeC(roof, 0.7), [lerp(pts[0], pts[1], k / 8), lerp(pts[3], pts[2], k / 8)], 0.8);
  if (style === 'thatch') for (let k = 0; k < 30; k++) { const p = lerp(lerp(pts[0], pts[1], Math.random()), lerp(pts[3], pts[2], Math.random()), Math.random()); line(g, 0.4, shadeC(roof, 0.75), [p, [p[0], p[1] + 2]]); }
}

function groundPatch(g, a, b, c, alpha = 0.55) {
  poly(g, c, [P(-a / 2, -b / 2), P(a / 2, -b / 2), P(a / 2, b / 2), P(-a / 2, b / 2)], alpha);
}

// ---------- Felder ----------
function field(g, variant, kind) {
  const rnd = seeded(kind === 'garten' ? 33 : 21);
  const A = 40, B = 40;
  // Ackerboden
  poly(g, 0x000000, [P(-A / 2, -B / 2), P(A / 2, -B / 2), P(A / 2, B / 2), P(-A / 2, B / 2)], 0.12);
  poly(g, variant === 'b' ? 0x6a4a2c : 0x6e5030, [P(-A / 2 + 1, -B / 2 + 1), P(A / 2 - 1, -B / 2 + 1), P(A / 2 - 1, B / 2 - 1), P(-A / 2 + 1, B / 2 - 1)]);
  if (kind === 'garten') {
    // Holzrahmen und drei Beete
    for (let k = 0; k < 3; k++) {
      const v0 = -B / 2 + 3 + k * 12, v1 = v0 + 9;
      poly(g, 0x5a3c22, [P(-A / 2 + 3, v0), P(A / 2 - 3, v0), P(A / 2 - 3, v1), P(-A / 2 + 3, v1)]);
      poly(g, 0x4a321c, [P(-A / 2 + 4, v0 + 1), P(A / 2 - 4, v0 + 1), P(A / 2 - 4, v1 - 1), P(-A / 2 + 4, v1 - 1)]);
      for (let u = -A / 2 + 6; u < A / 2 - 4; u += 4) {
        const v = v0 + 4.5, [x, y] = P(u, v);
        const j = rnd();
        if (variant === 'b') { g.beginFill(0x3a2614, 0.6); g.drawEllipse(x, y, 1.2, 0.5); g.endFill(); continue; }
        if (variant === 's1') { line(g, 0.8, 0x7fb04a, [[x, y], [x - 0.6, y - 1.6]]); line(g, 0.8, 0x8fc05a, [[x, y], [x + 0.6, y - 1.4]]); continue; }
        const big = variant === 's2' ? 1.6 : variant === 's3' ? 2.4 : 2.8;
        if (k === 0) { // Kohl
          g.beginFill(0x4f8a3a); g.drawEllipse(x, y - big * 0.6, big * 1.1, big * 0.8); g.endFill();
          g.beginFill(0x7ab05a); g.drawEllipse(x - big * 0.3, y - big * 0.8, big * 0.6, big * 0.45); g.endFill();
        } else if (k === 1) { // Bohnen an Stangen
          line(g, 0.6, 0x6a4a2a, [[x, y], [x, y - big * 3]]);
          g.beginFill(0x5a9a3a); for (let q = 0; q < 3; q++) g.drawEllipse(x + (q % 2 ? 0.8 : -0.8), y - big * (1 + q * 0.7), 0.9 + big * 0.15, 0.6); g.endFill();
          if (variant === 'r') { g.beginFill(0x9ac04a); g.drawRect(x + 0.6, y - big * 1.5, 0.5, 1.6); g.endFill(); }
        } else { // Rüben/Karotten
          g.beginFill(0x5a9a3a); g.drawPolygon([x, y - big * 2, x - 1, y, x + 1, y]); g.endFill();
          if (variant === 'r') { g.beginFill(j < 0.5 ? 0xe07a2a : 0xa02a4a); g.drawEllipse(x, y + 0.2, 1.2, 0.7); g.endFill(); }
        }
      }
    }
    // Zaun vorne
    for (let u = -A / 2 + 1; u <= A / 2 - 1; u += 5) { const p = P(u, B / 2 - 1); line(g, 0.9, 0x6a4a2a, [p, [p[0], p[1] - 4]]); }
    line(g, 0.7, 0x7a5a34, [P(-A / 2 + 1, B / 2 - 1, 3), P(A / 2 - 1, B / 2 - 1, 3)]);
    for (let v = -B / 2 + 1; v <= B / 2 - 1; v += 5) { const p = P(A / 2 - 1, v); line(g, 0.9, 0x5a3a22, [p, [p[0], p[1] - 4]]); }
    line(g, 0.7, 0x6a4a2a, [P(A / 2 - 1, -B / 2 + 1, 3), P(A / 2 - 1, B / 2 - 1, 3)]);
    return;
  }
  // Furchen entlang u
  for (let v = -B / 2 + 3; v < B / 2 - 1; v += 3) {
    line(g, 1, 0x553a20, [P(-A / 2 + 2, v), P(A / 2 - 2, v)], 0.8);
    line(g, 0.5, 0x8a6a44, [P(-A / 2 + 2, v - 1.2), P(A / 2 - 2, v - 1.2)], 0.5);
  }
  if (variant === 'b') return;
  // Halme
  const H = { s1: 1.5, s2: 3.4, s3: 5.6, r: 6.4 }[variant];
  const col = { s1: 0x7fb04a, s2: 0x6aa83e, s3: 0x9ab84a, r: 0xd8b04a }[variant];
  const col2 = { s1: 0x9ac85a, s2: 0x86c050, s3: 0xb8c860, r: 0xf0d070 }[variant];
  for (let v = -B / 2 + 3; v < B / 2 - 1; v += 3) {
    for (let u = -A / 2 + 3; u < A / 2 - 2; u += variant === 's1' ? 2.4 : 1.4) {
      const [x, y] = P(u + (rnd() - 0.5), v - 0.6);
      const h = H * (0.75 + rnd() * 0.5);
      const lean = (rnd() - 0.3) * h * 0.25;
      line(g, variant === 'r' ? 0.7 : 0.6, rnd() < 0.5 ? col : col2, [[x, y], [x + lean, y - h]]);
      if (variant === 'r' || variant === 's3') { g.beginFill(variant === 'r' ? 0xe8c060 : 0xb0c860); g.drawEllipse(x + lean, y - h - 0.6, 0.55, 1.4); g.endFill(); }
    }
  }
}

// ---------- Gebäude ----------
export const DRAW_B2 = {
  versammlungsplatz(g) {
    // gepflasterter Platz
    g.beginFill(0x000000, 0.1); g.drawEllipse(1, 2, 27, 13); g.endFill();
    g.beginFill(0x8a7a62); g.drawEllipse(0, 0, 26, 12.5); g.endFill();
    const rnd = seeded(12);
    for (let k = 0; k < 60; k++) { const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()); g.beginFill(shadeC(0x9a8a70, 0.85 + rnd() * 0.3)); g.drawEllipse(Math.cos(a) * r * 23, Math.sin(a) * r * 11, 1.8 + rnd(), 0.9 + rnd() * 0.4); g.endFill(); }
    // Feuerstelle in der Mitte
    g.beginFill(0x3a3330); g.drawEllipse(0, 0, 6, 3); g.endFill();
    for (let i = 0; i < 9; i++) { const a = (i / 9) * Math.PI * 2; stone(g, Math.cos(a) * 6.5, Math.sin(a) * 3.2, 1.4, 0x8a8478); }
    // Sitzstämme im Kreis
    for (const a of [0.5, 1.6, 2.7, 3.8, 5.6]) {
      const x = Math.cos(a) * 16, y = Math.sin(a) * 7.5;
      g.beginFill(0x000000, 0.15); g.drawEllipse(x + 1, y + 1.5, 5, 1.6); g.endFill();
      g.beginFill(0x6e4c2c); g.drawRoundedRect(x - 4.5, y - 1.6, 9, 3.2, 1.6); g.endFill();
      g.beginFill(0x8a6238); g.drawRoundedRect(x - 4.5, y - 1.6, 9, 1.4, 0.7); g.endFill();
      logEnd(g, x + 4.5, y, 1.5);
    }
    // Ahnenpfahl hinten links
    const tx = -12, ty = -6;
    g.beginFill(0x000000, 0.2); g.drawEllipse(tx + 2, ty + 1, 3, 1.2); g.endFill();
    g.beginFill(0x7a5434); g.drawRect(tx - 1.8, ty - 30, 3.6, 30); g.endFill();
    g.beginFill(0x9a6e44); g.drawRect(tx - 1.8, ty - 30, 1.5, 30); g.endFill();
    for (const [z, c] of [[-27, 0xb83a2a], [-19, 0x2a6a8a], [-11, 0xd8a830]]) {
      g.beginFill(c); g.drawRect(tx - 2.2, ty + z, 4.4, 4); g.endFill();
      g.beginFill(0x1a1410); g.drawCircle(tx - 0.8, ty + z + 1.4, 0.5); g.drawCircle(tx + 0.8, ty + z + 1.4, 0.5); g.endFill();
    }
    g.beginFill(0xe8e0c8); g.drawPolygon([tx - 5, ty - 31, tx, ty - 34, tx + 5, ty - 31, tx, ty - 29.5]); g.endFill();
    // Wimpel
    line(g, 0.6, 0x5a3d22, [[14, -3], [14, -20]]);
    g.beginFill(0xc04a2a); g.drawPolygon([14, -20, 21, -18, 14, -16]); g.endFill();
  },
  kornspeicher(g) {
    shadowIso(g, 24, 20);
    // Steinfüße
    for (const [u, v] of [[-10, -8], [10, -8], [10, 8], [-10, 8]]) { const [x, y] = P(u, v); stone(g, x, y, 2.2, 0x9a9488); line(g, 1.6, 0x4a3420, [[x, y - 1], [x, y - 6]]); }
    const c = new PIXI.Graphics();
    house(c, 24, 18, 12, { wall: 0x9a7448, roof: 0xb89a58, logs: true, door: true, doorU: -2, doorH: 7, rh: 11, seed: 3 });
    c.position.set(0, -6);
    g.addChild(c);
    // Leiter
    line(g, 0.8, 0x5a3d22, [P(-2, 10, 0), P(-2.5, 9, 6)]); line(g, 0.8, 0x5a3d22, [P(2, 10, 0), P(1.5, 9, 6)]);
    for (let z = 1; z < 6; z += 1.6) line(g, 0.6, 0x7a5a34, [P(-2.2, 10 - z * 0.15, z), P(1.8, 10 - z * 0.15, z)]);
    sack(g, 16, 6); sack(g, 19, 7.5, 0xc8b890);
  },
  muehle(g) {
    shadowIso(g, 18, 16);
    house(g, 16, 14, 10, { wall: 0x9a948a, brick: true, roof: 0xa8884a, rh: 9, doorU: 2, seed: 11 });
    // Mahlstein mit Göpel vorne
    const mx = 10, my = 10;
    g.beginFill(0x000000, 0.15); g.drawEllipse(mx + 1, my + 1, 9, 4); g.endFill();
    g.beginFill(0x7a7468); g.drawEllipse(mx, my, 7.5, 3.6); g.endFill();
    g.beginFill(0x9a948a); g.drawEllipse(mx, my - 1.2, 7.5, 3.6); g.endFill();
    g.beginFill(0x8a8478); g.drawEllipse(mx, my - 2.6, 5, 2.4); g.endFill();
    g.beginFill(0xaaa498); g.drawEllipse(mx - 0.6, my - 3, 4.2, 2); g.endFill();
    g.beginFill(0x6a6458); g.drawEllipse(mx, my - 3, 1, 0.5); g.endFill();
    line(g, 1.2, 0x5a3d22, [[mx, my - 3], [mx + 14, my - 7]]);
    line(g, 1.6, 0x4a3420, [[mx, my - 3], [mx, my - 9]]);
    sack(g, -12, 9); sack(g, -9, 11); sack(g, -14.5, 11.5, 0xc8b890);
  },
  baeckerei(g) {
    shadowIso(g, 22, 16);
    house(g, 18, 14, 10, { wall: 0xc8a070, roof: 0xb8964e, rh: 9, doorU: -3, windows: [[4, 6]], chimney: [5, -3], seed: 21 });
    // Kuppelofen vorne rechts
    const ox = 14, oy = 8;
    g.beginFill(0x000000, 0.18); g.drawEllipse(ox + 1, oy + 1, 8, 3.4); g.endFill();
    g.beginFill(0x9a5a34); g.drawEllipse(ox, oy - 4, 7, 6.5); g.endFill();
    g.beginFill(0xb87048); g.drawEllipse(ox - 1.6, oy - 5.6, 4.2, 4); g.endFill();
    g.beginFill(0x8a4a2a); g.drawRect(ox - 7, oy - 4, 14, 4); g.endFill();
    g.beginFill(0x2a1810); g.drawEllipse(ox - 2, oy - 2.4, 2.4, 2); g.endFill();
    g.beginFill(0xff8a30, 0.8); g.drawEllipse(ox - 2, oy - 1.6, 1.6, 0.9); g.endFill();
    woodpile(g, -15, 9, 3);
    // Brote auf einem Brett
    g.beginFill(0x7a5a34); g.drawRect(2, 11, 8, 1.4); g.endFill();
    for (const x of [3.4, 6, 8.6]) { g.beginFill(0xc08040); g.drawEllipse(x, 10.4, 1.3, 0.9); g.endFill(); g.beginFill(0xe0a860); g.drawEllipse(x - 0.3, 10.1, 0.6, 0.4); g.endFill(); }
  },
  brauerei(g) {
    shadowIso(g, 22, 18);
    house(g, 20, 14, 11, { wall: 0x8a6a44, logs: true, roof: 0x9a7a44, rh: 10, doorU: -4, windows: [[5, 6.5]], chimney: [-5, -2], seed: 31 });
    barrel(g, 13, 10); barrel(g, 17, 8.5, 0.9); barrel(g, 15.5, 12.5, 0.85);
    pot(g, -13, 11, 1.4, 0xa8603a); pot(g, -9.5, 12.5, 1.1, 0x9a5a34);
  },
  lehmgrube(g) {
    // Grube mit nassem Lehm
    g.beginFill(0x000000, 0.12); g.drawEllipse(1, 2, 20, 9); g.endFill();
    g.beginFill(0x7a5a3a); g.drawEllipse(0, 0, 19, 8.5); g.endFill();
    g.beginFill(0x4a3220); g.drawEllipse(0, 1, 15, 6.4); g.endFill();
    g.beginFill(0x9a6a44); g.drawEllipse(-1, 1.6, 12, 4.6); g.endFill();
    g.beginFill(0xb07a50); g.drawEllipse(-3, 1, 6, 2.2); g.endFill();
    g.beginFill(0x6a8aa0, 0.6); g.drawEllipse(5, 2.6, 4, 1.4); g.endFill();
    // gestochene Lehmblöcke
    for (let k = 0; k < 5; k++) {
      const x = 10 + (k % 3) * 3.6, y = -7 - Math.floor(k / 3) * 2.8 + (k % 3) * 0.6;
      poly(g, 0x8a5a38, [[x, y], [x + 3.2, y + 1], [x + 3.2, y + 3], [x, y + 2]]);
      poly(g, 0xb07a4e, [[x, y], [x + 3.2, y + 1], [x + 4.6, y], [x + 1.4, y - 1]]);
    }
    // Spaten
    line(g, 0.9, 0x6a4a2a, [[-14, -2], [-11, -14]]);
    poly(g, 0x8a8a90, [[-15.4, -1], [-13, -1.6], [-13.6, 2], [-15.6, 2.4]]);
  },
  toepferei(g) {
    shadowIso(g, 22, 18);
    shed(g, 18, 14, 11, 0x9a7a4a, 'thatch');
    // Drehscheibe
    g.beginFill(0x5a3d22); g.drawRect(-3, -2, 1.4, 5); g.endFill();
    g.beginFill(0x7a5a34); g.drawEllipse(-2.3, -2.4, 4, 1.6); g.endFill();
    pot(g, -2.3, -2.6, 0.9, 0xb86e44);
    // Brennofen mit Rauch
    const ox = 13, oy = 6;
    g.beginFill(0x000000, 0.18); g.drawEllipse(ox + 1, oy + 1, 7, 3); g.endFill();
    g.beginFill(0x8a4a2a); g.drawEllipse(ox, oy - 5, 6, 7); g.endFill();
    g.beginFill(0xa85a34); g.drawEllipse(ox - 1.6, oy - 6.4, 3.6, 4.6); g.endFill();
    g.beginFill(0x2a1810); g.drawEllipse(ox - 1, oy - 1.4, 2, 1.6); g.endFill();
    g.beginFill(0xff7a2a, 0.85); g.drawEllipse(ox - 1, oy - 1, 1.3, 0.8); g.endFill();
    g.beginFill(0x4a2a1a); g.drawEllipse(ox, oy - 11.6, 1.6, 0.7); g.endFill();
    // Reihe fertiger Töpfe
    const cols = [0xb86e44, 0xa8603a, 0xc88a5a, 0x9a5a34];
    for (let k = 0; k < 5; k++) pot(g, -14 + k * 3.4, 10 + k * 0.9, 0.75 + (k % 2) * 0.2, cols[k % 4]);
  },
  saegeplatz(g) {
    g.beginFill(0xc8a878, 0.35); g.drawEllipse(0, 2, 20, 8); g.endFill(); // Sägemehl
    // Sägebock mit Stamm
    for (const x of [-7, 5]) { line(g, 1.2, 0x5a3d22, [[x - 2.4, 4], [x + 0.6, -5]]); line(g, 1.2, 0x5a3d22, [[x + 2.4, 4], [x - 0.6, -5]]); }
    g.beginFill(0x6e4c2c); g.drawPolygon([-14, -6.5, 12, -3.5, 12, -0.5, -14, -3.5]); g.endFill();
    g.beginFill(0x8a6238); g.drawPolygon([-14, -6.5, 12, -3.5, 12, -2.4, -14, -5.4]); g.endFill();
    logEnd(g, 12, -2, 1.6);
    // Säge
    poly(g, 0xa0a0a8, [[-1, -12], [1, -11.6], [0.6, -3.5], [-1.4, -3.9]]);
    line(g, 1, 0x6a4a2a, [[-1.6, -13], [1.6, -12.2]]);
    // Bretterstapel
    for (let k = 0; k < 5; k++) {
      const y = 9 - k * 1.3;
      poly(g, 0xc8a060, [[2, y], [18, y - 4], [18, y - 3], [2, y + 1]]);
      poly(g, 0xe0bc80, [[2, y], [18, y - 4], [20, y - 4.6], [4, y - 0.6]]);
    }
    woodpile(g, -18, 8, 3);
  },
  werkbank(g) {
    shadowIso(g, 20, 16);
    shed(g, 18, 12, 10, 0x8a6a3e);
    // Werkbank
    poly(g, 0x7a5a34, [P(-6, 2, 4.5), P(6, 2, 4.5), P(6, -2, 4.5), P(-6, -2, 4.5)]);
    poly(g, 0x5a3d22, [P(-6, 2, 4.5), P(6, 2, 4.5), P(6, 2, 3.5), P(-6, 2, 3.5)]);
    for (const [u, v] of [[-5.5, 1.5], [5.5, 1.5]]) line(g, 1, 0x4a3420, [P(u, v, 0), P(u, v, 3.5)]);
    // Werkzeuge
    const [hx, hy] = P(-2, 0, 5); line(g, 0.8, 0x6a4a2a, [[hx, hy], [hx + 5, hy - 1]]); poly(g, 0x7a7a80, [[hx + 4.4, hy - 2.6], [hx + 6, hy - 2.2], [hx + 5.6, hy + 0.4], [hx + 4.2, hy]]);
    const [ax, ay] = P(3, -1, 5); stone(g, ax, ay, 1.4, 0x6a6a70);
    // Schleifstein
    g.beginFill(0x8a8478); g.drawEllipse(14, 4, 2, 4); g.endFill(); g.beginFill(0xaaa498); g.drawEllipse(13.4, 3.6, 1.2, 3); g.endFill();
    line(g, 1, 0x4a3420, [[12, 8], [14, 4]]); line(g, 1, 0x4a3420, [[16, 8], [14, 4]]);
    for (const [x, y, r] of [[-14, 8, 2.4], [-11, 9.5, 2], [-12.4, 6.6, 1.8]]) stone(g, x, y, r);
  },
  gerberei(g) {
    shadowIso(g, 22, 16);
    // Gerbgruben
    for (const [x, y] of [[-8, 4], [0, 8], [8, 4]]) {
      g.beginFill(0x5a4630); g.drawEllipse(x, y, 5.5, 2.8); g.endFill();
      g.beginFill(0x6a4a24); g.drawEllipse(x, y + 0.3, 4.2, 2); g.endFill();
      g.beginFill(0x8a6a34, 0.6); g.drawEllipse(x - 1, y, 1.6, 0.6); g.endFill();
    }
    // Gestell mit aufgespannten Häuten
    for (const x of [-14, 12]) line(g, 1.3, 0x5a3d22, [[x, 0], [x + 1, -18]]);
    line(g, 1.2, 0x5a3d22, [[-14.2, -17], [13.2, -19]]);
    for (const [x, c] of [[-9, 0x9c7650], [-1, 0xb38c62], [7, 0x8a6440]]) {
      g.beginFill(c); g.drawPolygon([x - 3.6, -16.6, x + 3.6, -17.2, x + 4.2, -10, x + 2, -6, x - 2, -6, x - 4, -9.6]); g.endFill();
      g.beginFill(shadeC(c, 1.15)); g.drawPolygon([x - 3.6, -16.6, x - 0.4, -17, x - 0.6, -6.2, x - 2, -6, x - 4, -9.6]); g.endFill();
    }
    barrel(g, 17, 10, 0.8);
  },
  weberei(g) {
    shadowIso(g, 22, 16);
    house(g, 16, 12, 10, { wall: 0xa88a64, logs: true, roof: 0xb8984e, rh: 8, doorU: -2, seed: 41 });
    // Webstuhl vorne
    const wx = 12, wy = 9;
    line(g, 1.2, 0x5a3d22, [[wx - 5, wy], [wx - 4, wy - 16]]); line(g, 1.2, 0x5a3d22, [[wx + 5, wy - 3], [wx + 6, wy - 19]]);
    line(g, 1, 0x5a3d22, [[wx - 4.4, wy - 15], [wx + 5.6, wy - 18]]);
    for (let k = 0; k < 9; k++) { const x0 = wx - 3.6 + k * 1.1; line(g, 0.35, 0xe8dcc0, [[x0, wy - 15 - k * 0.32], [x0, wy - 4 - k * 0.32]]); }
    g.beginFill(0xb83a3a); g.drawPolygon([wx - 3.6, wy - 15, wx + 5.6, wy - 17.8, wx + 5.6, wy - 13.4, wx - 3.6, wy - 10.6]); g.endFill();
    g.beginFill(0xd8a840); g.drawPolygon([wx - 3.6, wy - 13, wx + 5.6, wy - 15.8, wx + 5.6, wy - 15, wx - 3.6, wy - 12.2]); g.endFill();
    for (let k = 0; k < 6; k++) { g.beginFill(0x8a7a6a); g.drawCircle(wx - 3.2 + k * 1.6, wy - 3.6 - k * 0.5, 0.7); g.endFill(); }
    // Faserbündel
    for (const x of [-14, -11]) { line(g, 0.6, 0xc9b25a, [[x, 10], [x - 1, 3]]); line(g, 0.6, 0xb8a04a, [[x + 1, 10], [x + 1.4, 3.4]]); line(g, 0.6, 0xd8c070, [[x + 0.5, 10], [x, 2.6]]); }
  },
  schneiderei(g) {
    shadowIso(g, 20, 16);
    house(g, 16, 12, 10, { wall: 0xc0a078, roof: 0xa88a4a, rh: 8, doorU: -1, windows: [[5, 6]], seed: 51 });
    // Wäscheleine mit Kleidung
    line(g, 1.1, 0x5a3d22, [[-16, 8], [-16, -8]]); line(g, 1.1, 0x5a3d22, [[-4, 14], [-4, -2]]);
    line(g, 0.5, 0xd8d0c0, [[-16, -7], [-4, -1]]);
    const cl = [[-14, 0x4f7aa8], [-10.6, 0xb83a3a], [-7.2, 0x6a8a3a]];
    for (const [x, c] of cl) {
      const y = -7 + (x + 16) * 0.5;
      g.beginFill(c); g.drawPolygon([x - 1.6, y, x + 1.6, y + 0.8, x + 1.8, y + 6.6, x - 1.4, y + 5.8]); g.endFill();
      g.beginFill(shadeC(c, 1.2)); g.drawPolygon([x - 1.6, y, x, y + 0.4, x, y + 6.2, x - 1.4, y + 5.8]); g.endFill();
    }
    pot(g, 14, 10, 0.9, 0x9a7a5a);
  },
  heiler(g) {
    shadowIso(g, 22, 16);
    house(g, 14, 12, 9, { wall: 0x9a8058, logs: true, roof: 0x7a8a4a, rh: 9, doorU: -1, seed: 61 });
    // Kräuterbündel unter dem Vordach
    for (let k = 0; k < 5; k++) { const [x, y] = P(-6 + k * 2.8, 7.5, 8); line(g, 0.4, 0x5a3d22, [[x, y], [x, y + 2]]); g.beginFill(k % 2 ? 0x6a9a4a : 0x8aa84a); g.drawPolygon([x - 1, y + 2, x + 1, y + 2, x + 0.4, y + 6, x - 0.4, y + 6]); g.endFill(); }
    // Kräutergarten
    for (let k = 0; k < 7; k++) { const x = 8 + (k % 4) * 3, y = 9 + Math.floor(k / 4) * 2.6 + (k % 4) * 0.7; g.beginFill([0x5a9a3a, 0x7ab04a, 0x8a6aa8, 0xd8c040][k % 4]); g.drawEllipse(x, y - 1, 1.5, 1.1); g.endFill(); g.beginFill(0x4a7a2a); g.drawEllipse(x - 0.4, y - 1.4, 0.7, 0.5); g.endFill(); }
    // Mörser
    pot(g, -13, 10, 1, 0x8a8478);
    g.beginFill(0x6a4a2a); g.drawRect(-12.6, 2.6, 0.8, 4); g.endFill();
  },
  brunnen(g) {
    g.beginFill(0x000000, 0.18); g.drawEllipse(2, 2, 11, 5); g.endFill();
    // Steinring
    g.beginFill(0x6a645a); g.drawEllipse(0, 0, 8.5, 4.2); g.endFill();
    g.beginFill(0x7a746a); g.drawRect(-8.5, -5, 17, 5); g.endFill();
    g.beginFill(0x8a8478); g.drawEllipse(0, -5, 8.5, 4.2); g.endFill();
    g.beginFill(0x1a2430); g.drawEllipse(0, -5, 6.4, 3); g.endFill();
    g.beginFill(0x3a5a7a, 0.7); g.drawEllipse(-0.6, -4.6, 4, 1.6); g.endFill();
    for (let k = 0; k < 10; k++) { const a = (k / 10) * Math.PI; stone(g, Math.cos(a) * 8.2, -2.4 + Math.sin(a) * 4, 1.3, 0x9a9488); }
    // Kurbeldach
    line(g, 1.3, 0x5a3d22, [[-7, -5], [-7, -20]]); line(g, 1.3, 0x5a3d22, [[7, -5], [7, -20]]);
    line(g, 1, 0x7a5a34, [[-7, -14], [7, -14]]);
    line(g, 0.5, 0x8a7a5a, [[0, -14], [0, -8]]);
    barrel(g, 0, -6.4, 0.5);
    poly(g, 0x9a6a3a, [[-10, -19], [0, -25], [0, -21], [-10, -15.5]]);
    poly(g, 0x7a5230, [[0, -25], [10, -19], [10, -15.5], [0, -21]]);
    line(g, 0.8, 0xa8884a, [[-1, -14], [2, -12]]);
  },
  lehmhaus(g) {
    shadowIso(g, 28, 22);
    house(g, 24, 18, 11, { wall: 0xc89a68, roof: 0xb8984e, rh: 11, doorU: 2, windows: [[-6, 6]], rwindows: [[0, 6]], chimney: [-6, -3], seed: 71 });
    woodpile(g, 14, 11, 2);
    pot(g, -14, 12, 1, 0xa8603a);
  },
  // ---------- Stadt (Phase 3) ----------
  schreibstube(g) {
    shadowIso(g, 28, 22);
    house(g, 24, 16, 12, { wall: 0xb89a74, logs: true, roof: 0x8a5a3a, style: 'shingle', rh: 10, doorU: -4, windows: [[4, 7], [9, 7]], rwindows: [[0, 7]], chimney: [7, -3], seed: 81 });
    // Schild mit Schriftrolle
    const [sx, sy] = P(-10, 9, 10);
    line(g, 0.8, 0x4a3420, [[sx, sy], [sx - 5, sy + 2]]);
    poly(g, 0xe8dcb8, [[sx - 8, sy + 2], [sx - 3, sy + 0.6], [sx - 3, sy + 5], [sx - 8, sy + 6.4]]);
    line(g, 0.4, 0x5a4a3a, [[sx - 7, sy + 3], [sx - 4, sy + 2.2]]); line(g, 0.4, 0x5a4a3a, [[sx - 7, sy + 4.4], [sx - 4, sy + 3.6]]);
  },
  markt(g) {
    g.beginFill(0x000000, 0.1); g.drawEllipse(1, 2, 28, 13); g.endFill();
    g.beginFill(0xa89878); g.drawPolygon([0, -14, 28, 0, 0, 14, -28, 0]); g.endFill();
    const rnd = seeded(91);
    for (let k = 0; k < 70; k++) { const u = (rnd() - 0.5) * 36, v = (rnd() - 0.5) * 36; const [x, y] = P(u, v); g.beginFill(shadeC(0xb8a888, 0.85 + rnd() * 0.3)); g.drawEllipse(x, y, 1.8, 0.9); g.endFill(); }
    const awning = (x, y, c1, c2) => {
      for (let k = 0; k < 6; k++) {
        const t0 = k / 6, t1 = (k + 1) / 6;
        const L0 = [x - 8 + 8 * t0, y - 16 - 4 * t0], L1 = [x - 8 + 8 * t1, y - 16 - 4 * t1];
        poly(g, k % 2 ? c1 : c2, [L0, L1, [L1[0] + 8, L1[1] + 3], [L0[0] + 8, L0[1] + 3]]);
      }
      for (let k = 0; k < 6; k++) { const t = (k + 0.5) / 6; g.beginFill(k % 2 ? c1 : c2); g.drawPolygon([x + 8 * t, y - 13 + 3 * t - 3 * t, x + 8 * t + 1.3, y - 13 + 0.5, x + 8 * t + 0.6, y - 11.4]); g.endFill(); }
    };
    const table = (u, v, c1, c2, goods) => {
      const [x, y] = P(u, v);
      g.beginFill(0x000000, 0.15); g.drawEllipse(x + 2, y + 1, 9, 3); g.endFill();
      poly(g, 0x8a6a40, [[x - 7, y - 4], [x + 1, y - 8], [x + 8, y - 4.5], [x, y - 0.5]]);
      poly(g, 0x5a3d22, [[x - 7, y - 4], [x, y - 0.5], [x, y + 1.6], [x - 7, y - 2]]);
      poly(g, 0x3e2a18, [[x, y - 0.5], [x + 8, y - 4.5], [x + 8, y - 2.4], [x, y + 1.6]]);
      goods(x, y - 4.5);
      for (const [dx, dy] of [[-7, -4], [8, -4.5]]) line(g, 0.9, 0x4a3420, [[x + dx, y + dy], [x + dx, y + dy - 11]]);
      awning(x + 0.5, y + 1.5, c1, c2);
    };
    table(-10, 2, 0xc83a2a, 0xf0e0c0, (x, y) => { for (let k = 0; k < 5; k++) { g.beginFill([0xe07a2a, 0xa02a4a, 0x5a9a3a][k % 3]); g.drawCircle(x - 4 + k * 2, y - 1 + k * 0.4 - 1, 1.1); g.endFill(); } });
    table(8, -8, 0x2a6a9a, 0xf0e0c0, (x, y) => { pot(g, x - 3, y + 0.5, 0.7); pot(g, x, y - 0.5, 0.8, 0xc88a5a); pot(g, x + 3, y - 1.5, 0.6, 0x9a5a34); });
    table(8, 10, 0x4a8a3a, 0xf0e0c0, (x, y) => { for (let k = 0; k < 3; k++) { g.beginFill([0x4f7aa8, 0xb83a3a, 0xd8a840][k]); g.drawRect(x - 4 + k * 2.6, y - 2.4 + k * -0.6, 2.4, 1.6); g.endFill(); } });
    sack(g, -16, 10); sack(g, -13, 12, 0xc8b890); barrel(g, 18, 2, 0.8);
  },
  schule(g) {
    shadowIso(g, 32, 20);
    const r = house(g, 30, 16, 11, { wall: 0xd8c098, timber: true, roof: 0x9a5a3a, style: 'shingle', rh: 10, doorU: 0, windows: [[-9, 6.5], [-4, 6.5], [6, 6.5], [11, 6.5]], seed: 101 });
    // Glockentürmchen
    const [bx, by] = r.top;
    poly(g, 0x7a5a34, [[bx - 2.6, by + 1], [bx + 2.6, by + 1], [bx + 2.6, by - 5], [bx - 2.6, by - 5]]);
    g.beginFill(0xc8a040); g.drawEllipse(bx, by - 2, 1.6, 2); g.endFill();
    poly(g, 0x8a4a2a, [[bx - 3.6, by - 5], [bx, by - 9], [bx + 3.6, by - 5]]);
    // Schiefertafel
    const [tx, ty] = P(-14, 12);
    line(g, 0.8, 0x4a3420, [[tx, ty], [tx, ty - 7]]); line(g, 0.8, 0x4a3420, [[tx + 6, ty - 1], [tx + 6, ty - 8]]);
    poly(g, 0x2a3a34, [[tx - 0.4, ty - 6.6], [tx + 6.4, ty - 8.4], [tx + 6.4, ty - 4], [tx - 0.4, ty - 2.2]]);
    line(g, 0.35, 0xe8e8e0, [[tx + 1, ty - 5], [tx + 4, ty - 6]]); line(g, 0.35, 0xe8e8e0, [[tx + 1, ty - 3.8], [tx + 3, ty - 4.4]]);
  },
  bibliothek(g) {
    shadowIso(g, 30, 22);
    house(g, 26, 18, 14, { wall: 0xd8d0bc, brick: true, roof: 0xa84a32, style: 'tile', rh: 9, doorU: 0, doorH: 9, doorW: 3, windows: [[-8, 8], [8, 8]], rwindows: [[-4, 8], [4, 8]], seed: 111 });
    // Säulen vorne
    for (const u of [-11, -5, 5, 11]) {
      const p0 = P(u, 11.5, 0), p1 = P(u, 11.5, 14);
      g.beginFill(0xe8e4d8); g.drawRect(p0[0] - 1.1, p1[1], 2.2, p0[1] - p1[1]); g.endFill();
      g.beginFill(0xb8b0a0); g.drawRect(p0[0] + 0.3, p1[1], 0.8, p0[1] - p1[1]); g.endFill();
    }
    poly(g, 0xd8d0c0, [P(-13, 12, 14), P(13, 12, 14), P(13, 12, 16), P(-13, 12, 16)]);
    poly(g, 0xbab2a0, [P(-13, 12, 0), P(13, 12, 0), P(13, 13.5, 0), P(-13, 13.5, 0)]);
  },
  fachwerkhaus(g) {
    shadowIso(g, 28, 22);
    house(g, 24, 18, 20, { wall: 0xece2cc, timber: true, stories: 2, roof: 0xb04a2e, style: 'tile', rh: 13, doorU: 3, doorH: 7.5, windows: [[-6, 5], [-6, 14], [6, 14], [10, 5]], rwindows: [[-3, 14], [3, 14], [0, 5]], chimney: [-7, -3], winC: 0x3a4a5a, seed: 121 });
    // Blumenkasten
    const [fx, fy] = P(-6, 9, 12.2);
    g.beginFill(0x7a5a34); g.drawRect(fx - 3, fy - 0.6, 6, 1.4); g.endFill();
    for (let k = 0; k < 4; k++) { g.beginFill([0xd83a4a, 0xf0c040, 0xd83a4a, 0xe8e8f0][k]); g.drawCircle(fx - 2.2 + k * 1.5, fy - 1.2 - k * 0.2, 0.8); g.endFill(); }
  },
  badehaus(g) {
    shadowIso(g, 30, 22);
    house(g, 26, 18, 12, { wall: 0xc8c0b0, brick: true, roof: 0x8a8a92, style: 'tile', rh: 8, doorU: -4, windows: [[4, 7], [9, 7]], chimney: [6, -4], seed: 131 });
    // Becken vorne
    g.beginFill(0x8a8478); g.drawEllipse(-12, 12, 8, 3.4); g.endFill();
    g.beginFill(0x4a8ab0); g.drawEllipse(-12, 11.6, 6.4, 2.5); g.endFill();
    g.beginFill(0xa8d8f0, 0.7); g.drawEllipse(-13.4, 11, 2.6, 0.8); g.endFill();
  },
  taverne(g) {
    shadowIso(g, 28, 22);
    house(g, 24, 18, 13, { wall: 0xd8c8a4, timber: true, roof: 0x7a4a30, style: 'shingle', rh: 11, doorU: -3, windows: [[5, 7], [10, 7]], rwindows: [[0, 7]], chimney: [6, -3], winC: 0x8a6a30, seed: 141 });
    // Wirtshausschild
    const [sx, sy] = P(-12, 9, 11);
    line(g, 0.9, 0x3a2a18, [[sx, sy], [sx - 6, sy + 2.4]]);
    line(g, 0.4, 0x3a2a18, [[sx - 5.4, sy + 2.2], [sx - 5.4, sy + 4]]);
    g.beginFill(0x7a5a34); g.drawRoundedRect(sx - 8.4, sy + 4, 6, 5, 1); g.endFill();
    g.beginFill(0xe0b040); g.drawRect(sx - 6.6, sy + 5, 2.4, 3); g.endFill(); g.beginFill(0xf8f0e0); g.drawRect(sx - 6.6, sy + 4.8, 2.4, 0.9); g.endFill();
    barrel(g, 14, 12, 0.85); barrel(g, 17, 10, 0.75);
    // Bank
    poly(g, 0x6a4a2a, [[-16, 13], [-8, 17], [-8, 18], [-16, 14]]);
  },
  wache(g) {
    shadowIso(g, 18, 18);
    // Steinturm
    const H = 28;
    poly(g, 0xa09a8c, [P(-6, 6), P(6, 6), P(6, 6, H), P(-6, 6, H)]);
    poly(g, 0x7a746a, [P(6, 6), P(6, -6), P(6, -6, H), P(6, 6, H)]);
    for (let z = 3; z < H; z += 3) { line(g, 0.35, 0x6a645a, [P(-6, 6, z), P(6, 6, z)], 0.7); line(g, 0.35, 0x5a544a, [P(6, 6, z), P(6, -6, z)], 0.7); }
    poly(g, 0x2a2018, [P(-1, 6, 0), P(2.4, 6, 0), P(2.4, 6, 6), P(-1, 6, 6)]);
    poly(g, 0x1a1410, [P(-3, 6, 16), P(-1, 6, 16), P(-1, 6, 20), P(-3, 6, 20)]);
    // Holzaufbau mit Dach
    poly(g, 0x7a5a34, [P(-7, 7, H), P(7, 7, H), P(7, 7, H + 2), P(-7, 7, H + 2)]);
    poly(g, 0x5a3d22, [P(7, 7, H), P(7, -7, H), P(7, -7, H + 2), P(7, 7, H + 2)]);
    for (const [u, v] of [[-7, 7], [7, 7], [7, -7]]) line(g, 1, 0x4a3420, [P(u, v, H + 2), P(u, v, H + 7)]);
    poly(g, 0x8a3a2a, [P(-8, 8, H + 7), P(8, 8, H + 7), P(0, 0, H + 14)]);
    poly(g, 0x6a2a1e, [P(8, 8, H + 7), P(8, -8, H + 7), P(0, 0, H + 14)]);
    const [bx, by] = P(0, 0, H + 5); g.beginFill(0xc8a040); g.drawEllipse(bx, by, 1.6, 1.8); g.endFill();
    // Fahne
    const [fx, fy] = P(0, 0, H + 14);
    line(g, 0.6, 0x3a2a18, [[fx, fy], [fx, fy - 8]]);
    poly(g, 0x2a5a9a, [[fx, fy - 8], [fx + 6, fy - 7], [fx, fy - 5]]);
    // Schild und Speer
    line(g, 0.8, 0x6a4a2a, [[-11, 10], [-9, -6]]); poly(g, 0x9a9aa0, [[-9.4, -6], [-8.4, -9], [-8.2, -6]]);
  },
};

// Felder mit Wachstumsstufen: Schlüssel "feld:b", "feld:s1" … und "garten:…"
for (const v of ['b', 's1', 's2', 's3', 'r']) {
  DRAW_B2['feld:' + v] = (g) => field(g, v, 'feld');
  DRAW_B2['garten:' + v] = (g) => field(g, v, 'garten');
}
// Dornenhecke als Feld-Stück: verbindet sich mit Nachbarfeldern (Bitmaske 1=x+1, 2=y+1, 4=x-1, 8=y-1)
function thornClump(g, x, y, rnd, sz) {
  g.beginFill(0x000000, 0.13); g.drawEllipse(x + 1.2, y + 0.8, 3.6 * sz, 1.5 * sz); g.endFill();
  g.lineStyle(0.55, 0x4a3420, 1);
  for (let k = 0; k < 6; k++) { const a = -Math.PI * (0.08 + 0.84 * rnd()); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 4.2 * sz, y + Math.sin(a) * 5.2 * sz); }
  g.lineStyle(0.4, 0x6a4a2a, 1);
  for (let k = 0; k < 4; k++) { const a = -Math.PI * rnd(); const r = 2 + rnd() * 2; g.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); g.lineTo(x + Math.cos(a) * r + (rnd() - 0.5) * 2, y + Math.sin(a) * r - 1.2); }
  g.lineStyle(0);
  g.beginFill(0x3f5f24, 0.95); for (let k = 0; k < 4; k++) g.drawCircle(x + (rnd() - 0.5) * 5 * sz, y - rnd() * 4.5 * sz, 0.75); g.endFill();
  g.beginFill(0x5f8a34, 0.9); for (let k = 0; k < 2; k++) g.drawCircle(x + (rnd() - 0.5) * 4 * sz, y - 1 - rnd() * 4 * sz, 0.55); g.endFill();
  if (rnd() < 0.55) { g.beginFill(0x9a2a2a); g.drawCircle(x + (rnd() - 0.5) * 4, y - rnd() * 3.5, 0.45); g.endFill(); }
}
function hedge(g, m) {
  const rnd = seeded(40 + m);
  const dirs = [[1, 16, 8], [2, -16, 8], [4, -16, -8], [8, 16, -8]].filter(([b]) => m & b);
  const pts = [];
  if (!dirs.length) { for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; pts.push([Math.cos(a) * 9, Math.sin(a) * 4.5]); } }
  else {
    pts.push([0, 0]);
    for (const [, ex, ey] of dirs) for (let t = 1; t <= 5; t++) pts.push([ex * t / 5, ey * t / 5]);
  }
  pts.sort((a, b) => a[1] - b[1]);
  for (const [x, y] of pts) thornClump(g, x + (rnd() - 0.5) * 0.8, y + (rnd() - 0.5) * 0.6, rnd, 1.15 + rnd() * 0.3);
}
for (let m = 0; m < 16; m++) DRAW_B2['dornenhecke:m' + m] = (g) => hedge(g, m);

// Punkte entlang der Verbindungen eines Linien-Feldes (Mitte → Kantenmitte der Nachbarn)
function linePts(m, n) {
  const dirs = [[1, 16, 8], [2, -16, 8], [4, -16, -8], [8, 16, -8]].filter(([b]) => m & b);
  const pts = [[0, 0]];
  if (!dirs.length) { for (const [ex, ey] of [[6, 3], [-6, -3]]) pts.push([ex, ey]); }
  for (const [, ex, ey] of dirs) for (let t = 1; t <= n; t++) pts.push([ex * t / n, ey * t / n]);
  return pts.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}
function isoBlock(g, x, y, w, h, top, left, right) {
  poly(g, left, [[x - w, y - h], [x, y - h + w / 2], [x, y + w / 2], [x - w, y]]);
  poly(g, right, [[x + w, y - h], [x, y - h + w / 2], [x, y + w / 2], [x + w, y]]);
  poly(g, top, [[x - w, y - h], [x, y - h - w / 2], [x + w, y - h], [x, y - h + w / 2]]);
}
function palisade(g, m) {
  const rnd = seeded(60 + m);
  for (const [x, y] of linePts(m, 6)) { g.beginFill(0x000000, 0.14); g.drawEllipse(x + 2, y + 1, 3, 1.2); g.endFill(); }
  for (const [x, y] of linePts(m, 6)) {
    const h = 13 + rnd() * 3, r = 1.55;
    const c = mixC(0x8a6038, 0x6e4a2a, rnd());
    g.beginFill(shadeC(c, 0.75)); g.drawRect(x, y - h, r, h); g.endFill();
    g.beginFill(c); g.drawRect(x - r, y - h, r, h); g.endFill();
    poly(g, shadeC(c, 1.15), [[x - r, y - h], [x, y - h - 3.2], [x + r, y - h]]);
    g.lineStyle(0.3, 0x3a2614, 0.6); g.moveTo(x - r * 0.4, y - h * 0.8); g.lineTo(x - r * 0.4, y - h * 0.5); g.lineStyle(0);
    // Querbalken-Bindung
    g.beginFill(0x5a3a1e); g.drawRect(x - r, y - h * 0.62, r * 2, 0.9); g.drawRect(x - r, y - h * 0.25, r * 2, 0.9); g.endFill();
  }
}
function wall(g, m) {
  const rnd = seeded(80 + m);
  const pts = linePts(m, 5);
  for (const [x, y] of pts) { g.beginFill(0x000000, 0.16); g.drawEllipse(x + 3, y + 1.5, 4.5, 1.8); g.endFill(); }
  pts.forEach(([x, y], k) => {
    const base = mixC(0xb4ad9e, 0x9c9586, rnd());
    isoBlock(g, x, y, 3.6, 12, shadeC(base, 1.12), shadeC(base, 0.92), shadeC(base, 0.72));
    // Fugen
    g.lineStyle(0.35, 0x6e685c, 0.7);
    for (const fy of [-3.5, -7, -10.5]) { g.moveTo(x - 3.6, y + fy + 0.2); g.lineTo(x, y + fy + 2); g.lineTo(x + 3.6, y + fy + 0.2); }
    g.moveTo(x - 1.8, y - 3.5 + 1.1); g.lineTo(x - 1.8, y - 7 + 1.1); g.moveTo(x + 1.8, y - 7 + 1.1); g.lineTo(x + 1.8, y - 10.5 + 1.1);
    g.lineStyle(0);
    // Zinnen
    if (k % 2 === 0) isoBlock(g, x, y - 12, 2, 3, shadeC(base, 1.18), shadeC(base, 0.95), shadeC(base, 0.75));
    if (rnd() < 0.3) { g.beginFill(0x5a7a3a, 0.8); g.drawCircle(x - 2.5, y - 1, 0.9); g.drawCircle(x - 1.6, y - 0.4, 0.7); g.endFill(); }
  });
}
for (let m = 0; m < 16; m++) { DRAW_B2['palisade:m' + m] = (g) => palisade(g, m); DRAW_B2['steinmauer:m' + m] = (g) => wall(g, m); }
DRAW_B2.palisade = DRAW_B2['palisade:m5'];

// ---------- Boote und Hafen ----------
function planks(g, a, b, z, c = 0x9a7448) {
  poly(g, shadeC(c, 0.7), [P(-a / 2, b / 2, z), P(a / 2, b / 2, z), P(a / 2, b / 2, z - 1.2), P(-a / 2, b / 2, z - 1.2)]);
  poly(g, shadeC(c, 0.55), [P(a / 2, b / 2, z), P(a / 2, -b / 2, z), P(a / 2, -b / 2, z - 1.2), P(a / 2, b / 2, z - 1.2)]);
  poly(g, c, [P(-a / 2, -b / 2, z), P(a / 2, -b / 2, z), P(a / 2, b / 2, z), P(-a / 2, b / 2, z)]);
  for (let k = -a / 2 + 2; k < a / 2; k += 2.4) line(g, 0.35, shadeC(c, 0.65), [P(k, -b / 2, z), P(k, b / 2, z)]);
}
DRAW_B2.bootssteg = (g) => {
  shadowIso(g, 26, 22, 0.15);
  for (const [u, v] of [[-11, -9], [11, -9], [11, 9], [-11, 9], [0, 9], [0, -9]]) { const [x, y] = P(u, v); line(g, 1.5, 0x4a3420, [[x, y + 1], [x, y - 3]]); }
  planks(g, 24, 20, 3, 0x9a7a50);
  // Netze zum Trocknen
  const [nx, ny] = P(-6, -4, 3);
  line(g, 0.8, 0x5a4028, [[nx - 4, ny], [nx - 4, ny - 9]]); line(g, 0.8, 0x5a4028, [[nx + 4, ny + 2], [nx + 4, ny - 7]]);
  g.lineStyle(0.3, 0x8a8a7a, 0.9);
  for (let k = 0; k < 6; k++) { g.moveTo(nx - 4, ny - 8 + k * 1.3); g.lineTo(nx + 4, ny - 6 + k * 1.3); }
  for (let k = 0; k < 5; k++) { g.moveTo(nx - 3 + k * 1.6, ny - 8.5 + k * 0.4); g.lineTo(nx - 3 + k * 1.6, ny - 1 + k * 0.4); }
  g.lineStyle(0);
  barrel(g, ...P(7, 5, 3), 0.8);
  const [fx, fy] = P(4, -5, 3);
  g.beginFill(0x8aa0a8); g.drawEllipse(fx, fy - 0.8, 2.6, 0.9); g.drawEllipse(fx + 2, fy, 2.2, 0.8); g.endFill(); // Fische
};
DRAW_B2.hafen = (g) => {
  shadowIso(g, 30, 28, 0.18);
  // Kaimauer aus Stein
  poly(g, 0x8e877a, [P(-15, 13), P(15, 13), P(15, 13, 4), P(-15, 13, 4)]);
  poly(g, 0x6e685c, [P(15, 13), P(15, -13), P(15, -13, 4), P(15, 13, 4)]);
  planks(g, 30, 26, 4.2, 0x8a6a44);
  // Lagerhaus
  const c = new PIXI.Graphics();
  house(c, 14, 12, 10, { wall: 0xa88a62, roof: 0x9a4a32, style: 'tile', timber: true, door: true, rh: 7, seed: 9 });
  c.position.set(...P(-6, -5, 4));
  g.addChild(c);
  // Kran
  const [kx, ky] = P(9, 6, 4);
  line(g, 1.4, 0x4a3420, [[kx, ky], [kx, ky - 16]]); line(g, 1.1, 0x4a3420, [[kx, ky - 15], [kx + 8, ky - 13]]);
  line(g, 0.3, 0x2a2a2a, [[kx + 7.5, ky - 13], [kx + 7.5, ky - 6]]); sack(g, kx + 7.5, ky - 4.5);
  for (const [u, v] of [[6, -6], [8, -3], [3, 8]]) barrel(g, ...P(u, v, 4), 0.8);
  sack(g, ...P(-1, 8, 4)); sack(g, ...P(1, 9, 4), 0xc8b890);
};
/** Boote (bewegliche Sprites auf dem Wasser) */
export function boatTextures(bake) {
  const canoe = (g, flip) => {
    g.beginFill(0x000000, 0.18); g.drawEllipse(0, 1, 10, 2.4); g.endFill();
    poly(g, 0x6a4a2a, [[-10, -1.5], [10, -2.5], [8, 1.2], [-8, 1.5]]);
    poly(g, 0x8a6238, [[-10, -1.5], [10, -2.5], [9, -1.2], [-9, -0.4]]);
    // Fischer mit Paddel
    g.beginFill(0x8a5a3a); g.drawRoundedRect(-1.5, -9, 3, 6.5, 1.2); g.endFill();
    g.beginFill(0xd8a878); g.drawCircle(0, -10.5, 1.7); g.endFill();
    line(g, 0.6, 0x5a3a1e, [[2, -9], [6, 2]]);
    g.beginFill(0xd8c8a0, 0.7); g.drawEllipse(6.5, 2.2, 1.6, 0.6); g.endFill();
  };
  const ship = (g) => {
    g.beginFill(0x000000, 0.2); g.drawEllipse(0, 2, 22, 5); g.endFill();
    poly(g, 0x5a3a22, [[-20, -4], [22, -6], [16, 3], [-15, 3.5]]);
    poly(g, 0x7a5232, [[-20, -4], [22, -6], [20, -4], [-18, -2.5]]);
    for (let k = -14; k < 16; k += 5) { g.beginFill(0x3a2614); g.drawCircle(k, -1, 0.7); g.endFill(); }
    line(g, 1.4, 0x4a3420, [[1, -5], [1, -40]]);
    line(g, 0.8, 0x4a3420, [[-9, -34], [12, -36]]); line(g, 0.8, 0x4a3420, [[-8, -12], [11, -13]]);
    poly(g, 0xe8e0c8, [[-8.5, -33], [11.5, -35], [12, -14], [-8, -13]]);
    poly(g, 0xd2c8ae, [[1.5, -34], [11.5, -35], [12, -14], [1.5, -13.5]]);
    poly(g, 0xa03a2a, [[-8.4, -27], [11.6, -28.6], [11.7, -25], [-8.3, -23.6]]);
    poly(g, 0xa03a2a, [[1, -40], [7, -39], [1, -37]]);
    line(g, 0.35, 0x6a5a40, [[1, -40], [-19, -4]]); line(g, 0.35, 0x6a5a40, [[1, -40], [21, -6]]);
  };
  return { boot: bake((g) => canoe(g)), schiff: bake(ship) };
}
DRAW_B2.steinmauer = DRAW_B2['steinmauer:m5'];
DRAW_B2.dornenhecke = DRAW_B2['dornenhecke:m5'];

DRAW_B2.feld = DRAW_B2['feld:s3'];
DRAW_B2.garten = DRAW_B2['garten:s3'];

/** Flache Gebäude liegen unter Figuren */
// ---------- Phase 4/5: Kaserne, Gesandtenhaus, Rathaus, Außenposten ----------
function spearRack(g, x, y) {
  line(g, 1, 0x4a3420, [[x - 5, y], [x - 5, y - 9]]); line(g, 1, 0x4a3420, [[x + 5, y + 1], [x + 5, y - 8]]);
  line(g, 0.8, 0x5a3d22, [[x - 5, y - 7], [x + 5, y - 6]]);
  for (let k = -3; k <= 3; k += 2) { line(g, 0.6, 0x6a4a2a, [[x + k, y + 1], [x + k + 1.5, y - 13]]); poly(g, 0xb0a890, [[x + k + 1.1, y - 13], [x + k + 1.9, y - 16], [x + k + 2.3, y - 13]]); }
}
function shield(g, x, y, c) {
  g.beginFill(0x3a2a18); g.drawEllipse(x + 0.4, y + 0.4, 3.2, 3.8); g.endFill();
  g.beginFill(c); g.drawEllipse(x, y, 3, 3.6); g.endFill();
  g.beginFill(0xc8b070); g.drawCircle(x, y, 0.9); g.endFill();
}
DRAW_B2.kaserne = (g) => {
  shadowIso(g, 30, 24);
  // Übungsplatz (Sand) vorne
  groundPatch(g, 30, 22, 0xb8a47a, 0.7);
  const c = new PIXI.Graphics();
  house(c, 22, 12, 10, { wall: 0x9a7a52, roof: 0x7a4a2e, logs: true, rh: 7, door: true, doorU: -6, windows: [[3, 6], [7, 6]], seed: 31 });
  c.position.set(...P(-3, -6));
  g.addChild(c);
  spearRack(g, ...P(9, 4));
  shield(g, ...P(-10, 6, 3), 0x8a2a2a); shield(g, ...P(-6, 8, 3), 0x2a4a8a);
  // Strohpuppe zum Üben
  const [px, py] = P(4, 10);
  line(g, 1, 0x5a3d22, [[px, py], [px, py - 12]]); line(g, 0.9, 0x5a3d22, [[px - 4, py - 9], [px + 4, py - 9]]);
  g.beginFill(0xd8c070); g.drawEllipse(px, py - 8, 2.4, 3.6); g.endFill(); g.beginFill(0xe0c880); g.drawCircle(px, py - 13, 2); g.endFill();
  // Fahne
  const [fx, fy] = P(-12, -10, 0);
  line(g, 0.8, 0x3a2a18, [[fx, fy], [fx, fy - 30]]);
  poly(g, 0x9a2a2a, [[fx, fy - 30], [fx + 9, fy - 28], [fx, fy - 25]]);
};
DRAW_B2.gesandtenhaus = (g) => {
  shadowIso(g, 24, 20);
  house(g, 20, 16, 13, { wall: 0xd8ccb0, roof: 0x3a5a8a, style: 'tile', timber: true, stories: 2, rh: 9, door: true, doorU: 0, windows: [[-6, 4], [6, 4], [-6, 10], [6, 10]], seed: 41 });
  // drei Fahnen fremder Völker
  const cols = [0x3a7ab8, 0xc08a2a, 0x4a7a2a];
  for (let k = 0; k < 3; k++) {
    const [fx, fy] = P(-12 + k * 5, 11 + k * 0.5);
    line(g, 0.8, 0x3a2a18, [[fx, fy], [fx, fy - 22]]);
    poly(g, cols[k], [[fx, fy - 22], [fx + 7, fy - 20.5], [fx + 6, fy - 18], [fx, fy - 17]]);
  }
  barrel(g, ...P(11, 9), 0.8);
};
DRAW_B2.rathaus = (g) => {
  shadowIso(g, 32, 26);
  // Freitreppe
  for (let k = 0; k < 3; k++) poly(g, shadeC(0xa8a090, 1 - k * 0.06), [P(-6, 13 + 3 - k, k), P(6, 13 + 3 - k, k), P(6, 13 + 2 - k, k + 1), P(-6, 13 + 2 - k, k + 1)]);
  house(g, 28, 24, 17, { wall: 0xc8b89a, brick: true, roof: 0x8a3a2a, style: 'tile', rh: 12, door: true, doorU: 0, doorH: 8, windows: [[-9, 6], [9, 6], [-9, 13], [-3, 13], [3, 13], [9, 13]], rwindows: [[6, 8], [-6, 8]], seed: 51 });
  // Turm mit Uhr
  const H = 17 + 12;
  poly(g, 0xb8a888, [P(-3, 3, H - 4), P(3, 3, H - 4), P(3, 3, H + 9), P(-3, 3, H + 9)]);
  poly(g, 0x8a7a62, [P(3, 3, H - 4), P(3, -3, H - 4), P(3, -3, H + 9), P(3, 3, H + 9)]);
  const [cx, cy] = P(0, 3, H + 4); g.beginFill(0xf0e8d0); g.drawEllipse(cx, cy, 2.2, 2.4); g.endFill();
  line(g, 0.4, 0x2a2018, [[cx, cy], [cx, cy - 1.6]]); line(g, 0.4, 0x2a2018, [[cx, cy], [cx + 1.2, cy]]);
  poly(g, 0x6a2a1e, [P(-4, 4, H + 9), P(4, 4, H + 9), P(0, 0, H + 19)]);
  poly(g, 0x4a1e14, [P(4, 4, H + 9), P(4, -4, H + 9), P(0, 0, H + 19)]);
  const [fx, fy] = P(0, 0, H + 19);
  line(g, 0.6, 0x3a2a18, [[fx, fy], [fx, fy - 7]]);
  poly(g, 0xd8a030, [[fx, fy - 7], [fx + 7, fy - 6], [fx, fy - 4]]);
};
DRAW_B2.aussenposten = (g) => {
  shadowIso(g, 24, 22);
  // kleine Palisade rundum
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * Math.PI * 2, [x, y] = P(Math.cos(a) * 11, Math.sin(a) * 11);
    if (k > 3 && k < 6) continue; // Tor
    line(g, 1.6, 0x6a4a2a, [[x, y], [x, y - 7]]); g.beginFill(0x8a6238); g.drawPolygon([x - 0.8, y - 7, x, y - 8.6, x + 0.8, y - 7]); g.endFill();
  }
  const c = new PIXI.Graphics();
  house(c, 12, 10, 8, { wall: 0xa88a62, roof: 0x9a7a3a, logs: true, rh: 6, door: true, seed: 61 });
  c.position.set(...P(-1, -1));
  g.addChild(c);
  woodpile(g, ...P(5, 4), 3);
  const [fx, fy] = P(4, -5);
  line(g, 0.8, 0x3a2a18, [[fx, fy], [fx, fy - 24]]);
  poly(g, 0xd8a030, [[fx, fy - 24], [fx + 8, fy - 22.5], [fx, fy - 20]]);
};
DRAW_B2.waffenschmiede = (g) => {
  shadowIso(g, 28, 22);
  groundPatch(g, 26, 20, 0x6a6258, 0.5);
  // Schmiede aus Stein mit offenem Vordach
  const c = new PIXI.Graphics();
  house(c, 16, 14, 10, { wall: 0x8e877a, brick: true, roof: 0x5a4a3a, rh: 8, door: true, doorU: -3, seed: 71 });
  c.position.set(...P(-4, -4));
  g.addChild(c);
  // Esse mit Glut
  const [ex, ey] = P(6, -2);
  poly(g, 0x6e685c, [[ex - 6, ey], [ex + 6, ey], [ex + 6, ey - 8], [ex - 6, ey - 8]]);
  poly(g, 0x58524a, [[ex + 6, ey], [ex + 10, ey - 3], [ex + 10, ey - 11], [ex + 6, ey - 8]]);
  poly(g, 0x7a746a, [[ex - 6, ey - 8], [ex + 6, ey - 8], [ex + 10, ey - 11], [ex - 2, ey - 11]]);
  g.beginFill(0x2a1a12); g.drawEllipse(ex + 1, ey - 9.5, 4.2, 1.4); g.endFill();
  g.beginFill(0xd85a1c); g.drawEllipse(ex + 1, ey - 9.6, 3.2, 1); g.endFill();
  g.beginFill(0xffb040); g.drawEllipse(ex + 0.6, ey - 9.8, 1.8, 0.6); g.endFill();
  // Kamin
  poly(g, 0x7a746a, [[ex + 2, ey - 11], [ex + 6, ey - 13], [ex + 6, ey - 30], [ex + 2, ey - 28]]);
  poly(g, 0x5e584e, [[ex + 6, ey - 13], [ex + 8, ey - 12], [ex + 8, ey - 29], [ex + 6, ey - 30]]);
  // Amboss auf Holzklotz
  const [ax, ay] = P(2, 8);
  g.beginFill(0x000000, 0.2); g.drawEllipse(ax + 1, ay + 1, 5, 2); g.endFill();
  poly(g, 0x6a4a2a, [[ax - 2.5, ay], [ax + 2.5, ay], [ax + 2.5, ay - 4], [ax - 2.5, ay - 4]]);
  poly(g, 0x3a3a40, [[ax - 5, ay - 4], [ax + 4, ay - 4], [ax + 2.5, ay - 6], [ax - 2.5, ay - 6]]);
  poly(g, 0x5a5a62, [[ax - 5, ay - 6], [ax + 5, ay - 6], [ax + 4, ay - 7.5], [ax - 6.5, ay - 7.5]]);
  line(g, 0.8, 0x4a3420, [[ax + 4, ay - 8], [ax + 8, ay - 11]]); poly(g, 0x6a6a72, [[ax + 7, ay - 12.5], [ax + 9.5, ay - 11], [ax + 8.5, ay - 9.5], [ax + 6, ay - 11]]);
  // Waffengestell: Speere und Bögen
  spearRack(g, ...P(-11, 6));
  const [bx, by] = P(-6, 10);
  for (let k = 0; k < 2; k++) { g.lineStyle(0.9, 0x7a5230, 1); g.arc(bx + k * 3, by - 7, 6, -1.2, 1.2); g.lineStyle(0.3, 0xe8e0c8, 0.9); g.moveTo(bx + k * 3 + 2.2, by - 12.6); g.lineTo(bx + k * 3 + 2.2, by - 1.4); g.lineStyle(0); }
  // Schilde an der Wand
  shield(g, ...P(-8, 3, 5), 0x8a2a2a); shield(g, ...P(-3, 3, 5), 0x3a5a8a);
  barrel(g, ...P(10, 8), 0.7);
};
/** Fahnen der fremden Völker: Stange und weißes Tuch (wird eingefärbt) */
export function bannerTextures(bake) {
  const pole = bake((g) => { line(g, 1.1, 0x3a2a18, [[14, 4], [14, -38]]); g.beginFill(0xc8a040); g.drawCircle(14, -38.5, 1.1); g.endFill(); });
  const cloth = bake((g) => { poly(g, 0xffffff, [[14.5, -37], [27, -35], [25, -31], [27, -27], [14.5, -28]]); poly(g, 0xd8d8d8, [[14.5, -31], [26, -30], [27, -27], [14.5, -28]]); });
  return { pole, cloth };
}

export const FLAT = new Set(['feld', 'garten', 'versammlungsplatz', 'lehmgrube', 'markt']);
/** Schornsteine: Position für Rauch, wenn die Werkstatt arbeitet (relativ zum Fußpunkt) */
export const CHIMNEY = {
  baeckerei: [P(5, -3, 0)[0], -26], toepferei: [13, -12], brauerei: [P(-5, -2)[0], -26], lehmhaus: [P(-6, -3)[0], -28],
  schreibstube: [P(7, -3)[0], -28], waffenschmiede: [P(6, -2)[0] + 5, P(6, -2)[1] - 31], fachwerkhaus: [P(-7, -3)[0], -42], badehaus: [P(6, -4)[0], -26], taverne: [P(6, -3)[0], -30],
};
/** Wohnhäuser rauchen im Winter immer */
export const HOME_SMOKE = new Set(['lehmhaus', 'fachwerkhaus']);
/** Feuer auf dem Gebäude (Position relativ zum Fußpunkt) */
export const FIRE_AT = { versammlungsplatz: [0, 0] };

/** Zusätzliche Tragelasten */
export function carryTextures2(bake, R) {
  const t = {};
  t.getreide = bake((g) => {
    for (let k = 0; k < 8; k++) line(g, 0.7, k % 2 ? 0xd8b04a : 0xe8c868, [[-8 + k * 0.8, -11], [-9.5 + k * 1.1, -22]]);
    g.beginFill(0xe8c060); for (let k = 0; k < 8; k++) g.drawEllipse(-9.5 + k * 1.1, -22.4, 0.6, 1.3); g.endFill();
    line(g, 1, 0x8a6a34, [[-9, -15], [-2.5, -15]]);
  }, R);
  t.gemuese = bake((g) => {
    g.beginFill(0x9a7440); g.drawPolygon([-8, -19, -1.5, -19, -2.5, -12, -7, -12]); g.endFill();
    g.beginFill(0xe07a2a); g.drawEllipse(-6, -19.4, 1.4, 1); g.endFill();
    g.beginFill(0x4f8a3a); g.drawCircle(-3.6, -19.8, 1.5); g.endFill();
    g.beginFill(0xa02a4a); g.drawCircle(-5, -20.4, 0.9); g.endFill();
  }, R);
  t.kraeuter = bake((g) => {
    for (let k = 0; k < 6; k++) { line(g, 0.6, 0x5a8a3a, [[-6, -12], [-9 + k * 1.2, -21]]); g.beginFill(k % 2 ? 0x6a9a4a : 0x8ab05a); g.drawEllipse(-9 + k * 1.2, -21, 0.9, 1.3); g.endFill(); }
    line(g, 1, 0x8a6a34, [[-8.4, -14], [-3.5, -14]]);
  }, R);
  t.speer = bake((g) => {
    line(g, 0.9, 0x6a4a2a, [[-7, -6], [3, -27]]);
    poly(g, 0xc0b8a0, [[2.4, -26.5], [4.6, -31], [4, -26]]);
    g.beginFill(0x3a2a18); g.drawEllipse(-5.6, -13, 2.6, 3.2); g.endFill();
    g.beginFill(0x8a3a2a); g.drawEllipse(-6, -13.4, 2.4, 3); g.endFill();
    g.beginFill(0xc8b070); g.drawCircle(-6, -13.4, 0.7); g.endFill();
  }, R);
  t.buendel = bake((g) => {
    g.beginFill(0xb89a6a); g.drawEllipse(-4, -19, 5, 4); g.endFill();
    g.beginFill(0xc8aa78); g.drawEllipse(-4.6, -20, 3.6, 2.6); g.endFill();
    line(g, 0.6, 0x6a4a2a, [[-8.5, -19], [0.5, -19]]);
  }, R);
  return t;
}
export { mixC };
/** Dunkler, dichter Industrierauch (Hochofen, Fabrik, Kraftwerk …) – wird in art3.js gefüllt */
export const DARK_SMOKE = new Set();
export { P, poly, line, shadowIso, house, shed, groundPatch, barrel, woodpile, sack, stone, seeded, isoBlock };
