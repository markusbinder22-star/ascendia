// Prozedurale Grafiken für Phase 6 (Imperium & Industrie) und Phase 7 (Endspiel).
// Gleiche Regeln wie art2.js: einmal zeichnen, als Textur speichern; Licht von links oben.
// Isometrie: Bodenpunkt (u, v) mit Höhe z -> Bildschirm (u - v, (u + v) / 2 - z).

import { shadeC, mixC } from './art.js';
import { P, poly, line, shadowIso, house, groundPatch, barrel, woodpile, stone, seeded, CHIMNEY, DARK_SMOKE, HOME_SMOKE } from './art2.js';

// ---------- Bausteine ----------
/** Quader mit Mittelpunkt (u, v), Grundfläche a × b, Höhe h, ab Höhe z */
function box(g, u, v, a, b, h, c, z = 0, o = {}) {
  const a2 = a / 2, b2 = b / 2;
  poly(g, shadeC(c, o.lf ?? 1.0), [P(u - a2, v + b2, z), P(u + a2, v + b2, z), P(u + a2, v + b2, z + h), P(u - a2, v + b2, z + h)]);
  poly(g, shadeC(c, o.rf ?? 0.72), [P(u + a2, v + b2, z), P(u + a2, v - b2, z), P(u + a2, v - b2, z + h), P(u + a2, v + b2, z + h)]);
  if (o.top !== false) poly(g, shadeC(c, o.tf ?? 1.16), [P(u - a2, v - b2, z + h), P(u + a2, v - b2, z + h), P(u + a2, v + b2, z + h), P(u - a2, v + b2, z + h)]);
}
/** Fensterraster auf der hellen Seite (v = v0 + b/2) */
function winsL(g, u, v, a, b, z0, h, rows, cols, c, o = {}) {
  const a2 = a / 2, vv = v + b / 2, mu = o.mu ?? 1.6, mz = o.mz ?? 1.4;
  const cw = (a - mu * 2) / cols, rh = (h - mz * 2) / rows;
  const ww = cw * (o.fw ?? 0.6), wh = rh * (o.fh ?? 0.55);
  const rnd = seeded(o.seed ?? 3);
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const uc = u - a2 + mu + cw * (k + 0.5), zc = z0 + mz + rh * (r + 0.5);
    const lit = o.lit && rnd() < o.lit;
    poly(g, lit ? 0xf0d890 : c, [P(uc - ww / 2, vv, zc - wh / 2), P(uc + ww / 2, vv, zc - wh / 2), P(uc + ww / 2, vv, zc + wh / 2), P(uc - ww / 2, vv, zc + wh / 2)]);
    if (o.shine) poly(g, 0xffffff, [P(uc - ww / 2, vv, zc + wh / 2), P(uc - ww / 2 + ww * 0.35, vv, zc + wh / 2), P(uc - ww / 2, vv, zc + wh * 0.05)], 0.25);
  }
}
/** Fensterraster auf der dunklen Seite (u = u0 + a/2) */
function winsR(g, u, v, a, b, z0, h, rows, cols, c, o = {}) {
  const uu = u + a / 2, b2 = b / 2, mv = o.mv ?? 1.6, mz = o.mz ?? 1.4;
  const cw = (b - mv * 2) / cols, rh = (h - mz * 2) / rows;
  const ww = cw * (o.fw ?? 0.6), wh = rh * (o.fh ?? 0.55);
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    const vc = v + b2 - mv - cw * (k + 0.5), zc = z0 + mz + rh * (r + 0.5);
    poly(g, c, [P(uu, vc + ww / 2, zc - wh / 2), P(uu, vc - ww / 2, zc - wh / 2), P(uu, vc - ww / 2, zc + wh / 2), P(uu, vc + ww / 2, zc + wh / 2)]);
  }
}
/** Stehender Zylinder (Bildschirmkoordinaten des Fußpunkts) */
function cyl(g, x, y, r, h, c, o = {}) {
  const ry = r * 0.5;
  g.beginFill(shadeC(c, 0.72)); g.drawRect(x - r, y - h, r * 2, h); g.drawEllipse(x, y, r, ry); g.endFill();
  g.beginFill(shadeC(c, 1.0)); g.drawRect(x - r, y - h, r * 1.15, h); g.endFill();
  g.beginFill(shadeC(c, 1.08)); g.drawRect(x - r * 0.75, y - h, r * 0.35, h); g.endFill();
  if (o.bands) for (const t of o.bands) { g.beginFill(o.bandC ?? shadeC(c, 0.6)); g.drawRect(x - r, y - h * t - 0.6, r * 2, 1.2); g.endFill(); }
  g.beginFill(o.topC ?? shadeC(c, 1.18)); g.drawEllipse(x, y - h, r, ry); g.endFill();
  if (o.open) { g.beginFill(0x1a1614); g.drawEllipse(x, y - h, r * 0.78, ry * 0.78); g.endFill(); }
}
/** Hoher Industrieschornstein */
function stack(g, x, y, r, h, c = 0x8a4a3a, o = {}) {
  g.beginFill(shadeC(c, 0.7)); g.drawPolygon([x - r, y, x + r, y, x + r * 0.7, y - h, x - r * 0.7, y - h]); g.endFill();
  g.beginFill(c); g.drawPolygon([x - r, y, x + r * 0.1, y, x, y - h, x - r * 0.7, y - h]); g.endFill();
  if (o.stripes) for (const t of [0.78, 0.9]) { g.beginFill(t > 0.85 ? 0xd8d8d8 : 0xc83a2a); const w = r * (1 - t * 0.3); g.drawRect(x - w, y - h * t - 1.6, w * 2, 3.2); g.endFill(); }
  else for (let t = 0.12; t < 1; t += 0.12) { g.beginFill(shadeC(c, 0.55), 0.6); const w = r * (1 - t * 0.3); g.drawRect(x - w, y - h * t, w * 2, 0.5); g.endFill(); }
  g.beginFill(0x2a2420); g.drawEllipse(x, y - h, r * 0.7, r * 0.32); g.endFill();
  g.beginFill(shadeC(c, 0.85)); g.drawRect(x - r * 0.78, y - h - 0.8, r * 1.56, 1.6); g.endFill();
}
/** Gitterturm (Bohrturm, Startturm) zwischen zwei Bildschirmpunkten */
function lattice(g, x, y, w, h, c = 0x6a6a72, taper = 0.4) {
  const top = w * taper;
  const L = (t) => [x - w + (w - top) * t, y - h * t], R = (t) => [x + w - (w - top) * t, y - h * t];
  line(g, 1.1, c, [L(0), L(1)]); line(g, 1.1, shadeC(c, 0.7), [R(0), R(1)]);
  const n = Math.max(3, Math.round(h / 7));
  for (let k = 0; k <= n; k++) { const t = k / n; line(g, 0.6, c, [L(t), R(t)]); if (k < n) { line(g, 0.4, shadeC(c, 0.85), [L(t), R((k + 1) / n)]); line(g, 0.4, shadeC(c, 0.85), [R(t), L((k + 1) / n)]); } }
}
function rails(g, u0, u1, v, c = 0x5a524a) {
  for (let u = u0; u <= u1; u += 2.2) line(g, 1, 0x6a4a2a, [P(u, v - 2.2), P(u, v + 2.2)]);
  line(g, 0.7, c, [P(u0, v - 1.4), P(u1, v - 1.4)]); line(g, 0.7, c, [P(u0, v + 1.4), P(u1, v + 1.4)]);
}
function cart(g, u, v, load) {
  box(g, u, v, 5, 4, 3, 0x5a4a3e, 1);
  const [x, y] = P(u, v, 4);
  g.beginFill(load); g.drawEllipse(x, y - 0.4, 3.2, 1.4); g.endFill();
  g.beginFill(shadeC(load, 1.3)); g.drawCircle(x - 1, y - 0.9, 0.6); g.drawCircle(x + 1.2, y - 0.5, 0.5); g.endFill();
  for (const du of [-1.6, 1.6]) { const [wx, wy] = P(u + du, v + 2, 1); g.beginFill(0x2a2a2a); g.drawEllipse(wx, wy, 1, 1.1); g.endFill(); }
}
function heap(g, x, y, rx, ry, c, rnd) {
  g.beginFill(shadeC(c, 0.7)); g.drawEllipse(x + 1, y, rx, ry * 0.6); g.endFill();
  g.beginFill(c); g.drawPolygon([x - rx, y, x - rx * 0.4, y - ry, x + rx * 0.2, y - ry * 1.05, x + rx, y]); g.endFill();
  for (let k = 0; k < 14; k++) { g.beginFill(shadeC(c, 0.75 + rnd() * 0.6)); g.drawCircle(x + (rnd() - 0.5) * rx * 1.4, y - rnd() * ry * 0.8, 0.5 + rnd() * 0.6); g.endFill(); }
}
function tree(g, x, y, s = 1, c = 0x4f8a3a) {
  line(g, 1 * s, 0x5a3a22, [[x, y], [x, y - 4 * s]]);
  g.beginFill(shadeC(c, 0.75)); g.drawCircle(x + 0.8 * s, y - 6 * s, 3 * s); g.endFill();
  g.beginFill(c); g.drawCircle(x, y - 6.5 * s, 2.7 * s); g.endFill();
  g.beginFill(shadeC(c, 1.3)); g.drawCircle(x - 0.9 * s, y - 7.6 * s, 1.1 * s); g.endFill();
}
function columns(g, u0, u1, v, z, h, n, c) {
  for (let k = 0; k < n; k++) {
    const u = u0 + (u1 - u0) * (k / (n - 1));
    const [x, y] = P(u, v, z);
    g.beginFill(shadeC(c, 0.78)); g.drawRect(x - 1.1, y - h, 2.2, h); g.endFill();
    g.beginFill(shadeC(c, 1.05)); g.drawRect(x - 1.1, y - h, 1.1, h); g.endFill();
    g.beginFill(shadeC(c, 1.15)); g.drawRect(x - 1.6, y - h - 0.8, 3.2, 1); g.drawRect(x - 1.6, y - 0.6, 3.2, 1); g.endFill();
  }
}
function glow(g, x, y, r, c, a = 0.35) { for (let k = 3; k >= 1; k--) { g.beginFill(c, a / k); g.drawEllipse(x, y, r * k * 0.6, r * k * 0.36); g.endFill(); } }

export const DRAW_B3 = {};

// ---------- Phase 6 ----------
DRAW_B3.erzmine = (g) => {
  const rnd = seeded(101);
  shadowIso(g, 28, 24);
  groundPatch(g, 28, 24, 0x7a6a5a, 0.55);
  // Felsflanke mit Stollen
  const [mx, my] = P(-6, -8);
  g.beginFill(0x7a7268); g.drawPolygon([mx - 16, my + 6, mx - 10, my - 10, mx - 2, my - 15, mx + 8, my - 9, mx + 14, my + 6]); g.endFill();
  g.beginFill(0x948a7e); g.drawPolygon([mx - 16, my + 6, mx - 10, my - 10, mx - 2, my - 15, mx - 2, my + 6]); g.endFill();
  for (let k = 0; k < 10; k++) stone(g, mx - 12 + rnd() * 24, my - 8 + rnd() * 12, 1 + rnd() * 1.2, 0x8c867c);
  g.beginFill(0x1a1410); g.drawPolygon([mx - 4, my + 6, mx - 4, my - 3, mx - 1, my - 6, mx + 2, my - 3, mx + 2, my + 6]); g.endFill();
  line(g, 1.4, 0x6a4a2a, [[mx - 4.6, my + 6], [mx - 4.6, my - 3.6]]); line(g, 1.4, 0x5a3a22, [[mx + 2.6, my + 6], [mx + 2.6, my - 3.6]]); line(g, 1.4, 0x7a5a34, [[mx - 5.4, my - 3.8], [mx + 3.4, my - 3.8]]);
  // Förderturm
  const [tx, ty] = P(6, -2);
  line(g, 1.3, 0x5a3a22, [[tx - 5, ty], [tx, ty - 24]]); line(g, 1.3, 0x4a2e1a, [[tx + 5, ty + 1], [tx, ty - 24]]); line(g, 1, 0x5a3a22, [[tx - 3, ty - 9], [tx + 3, ty - 9]]);
  g.lineStyle(1, 0x3a3a40); g.drawCircle(tx, ty - 22, 3.4); g.lineStyle(0.5, 0x3a3a40); g.moveTo(tx - 3.4, ty - 22); g.lineTo(tx + 3.4, ty - 22); g.moveTo(tx, ty - 25.4); g.lineTo(tx, ty - 18.6); g.lineStyle(0);
  line(g, 0.4, 0x2a2a2a, [[tx + 3.2, ty - 22], [tx + 3.2, ty - 6]]);
  // Gleis, Lore, Erzhaufen
  rails(g, -4, 12, 7);
  cart(g, 6, 7, 0x8a4a32);
  heap(g, ...P(10, 0), 6, 5, 0x8a4a32, rnd);
  barrel(g, ...P(-10, 9), 0.7);
};
DRAW_B3.kohlemine = (g) => {
  const rnd = seeded(102);
  shadowIso(g, 28, 24);
  groundPatch(g, 28, 24, 0x4a4440, 0.6);
  // Maschinenhaus aus Backstein
  const c = new PIXI.Graphics();
  house(c, 12, 10, 9, { wall: 0x9a5a44, brick: true, roof: 0x4a4a52, style: 'tile', rh: 5, door: true, seed: 81, windows: [[-3, 5], [3, 5]] });
  c.position.set(...P(-7, -5)); g.addChild(c);
  // stählernes Fördergerüst mit zwei Rädern
  const [tx, ty] = P(5, -3);
  lattice(g, tx, ty, 5, 28, 0x4a4a52, 0.45);
  for (const dx of [-2, 2]) { g.lineStyle(1.1, 0x2a2a30); g.drawCircle(tx + dx, ty - 28, 3.2); g.lineStyle(0.4, 0x2a2a30); for (let a = 0; a < 3; a++) { const an = a * Math.PI / 3; g.moveTo(tx + dx - Math.cos(an) * 3.2, ty - 28 - Math.sin(an) * 3.2); g.lineTo(tx + dx + Math.cos(an) * 3.2, ty - 28 + Math.sin(an) * 3.2); } g.lineStyle(0); }
  line(g, 0.4, 0x1a1a1a, [[tx - 5, ty - 28], [...P(-7, -5, 12)]]);
  rails(g, -2, 12, 7);
  cart(g, 8, 7, 0x1e1c1a);
  heap(g, ...P(-10, 6), 7, 6, 0x23211e, rnd);
  heap(g, ...P(11, -6), 5, 4, 0x2a2724, rnd);
};
DRAW_B3.koehlerei = (g) => {
  const rnd = seeded(103);
  shadowIso(g, 26, 22);
  groundPatch(g, 26, 22, 0x4a3a2c, 0.55);
  // Meiler: Kuppel aus Erde mit Rauchlöchern
  const [x, y] = P(2, 0);
  g.beginFill(0x2e2620); g.drawEllipse(x + 1, y + 1, 12, 5); g.endFill();
  g.beginFill(0x4a3a2c); g.drawEllipse(x, y - 4, 11, 9); g.endFill();
  g.beginFill(0x5e4a38); g.drawEllipse(x - 3, y - 7, 6, 5); g.endFill();
  for (let k = 0; k < 16; k++) { g.beginFill(shadeC(0x4a3a2c, 0.7 + rnd() * 0.6)); g.drawEllipse(x + (rnd() - 0.5) * 18, y - 1 - rnd() * 10, 1.2, 0.6); g.endFill(); }
  for (const [dx, dy] of [[-4, -8], [3, -10], [6, -5]]) { g.beginFill(0x1a1410); g.drawEllipse(x + dx, y + dy, 0.9, 0.5); g.endFill(); g.beginFill(0xe06a2a, 0.8); g.drawEllipse(x + dx, y + dy, 0.5, 0.25); g.endFill(); }
  woodpile(g, ...P(-10, 7), 3);
  woodpile(g, ...P(-6, 10), 2);
  const c = new PIXI.Graphics();
  house(c, 7, 6, 5, { wall: 0x8a6a48, roof: 0x7a6a3a, logs: true, rh: 4, door: true, seed: 83 });
  c.position.set(...P(9, -7)); g.addChild(c);
};
DRAW_B3.hochofen = (g) => {
  const rnd = seeded(104);
  shadowIso(g, 30, 26);
  groundPatch(g, 30, 26, 0x5a524a, 0.6);
  // Gießhalle
  box(g, -6, 3, 14, 12, 8, 0x8a5a44);
  poly(g, 0x4a4a52, [P(-13, -3, 8), P(1, -3, 8), P(1, 3, 12), P(-13, 3, 12)]);
  poly(g, 0x3a3a42, [P(-13, 3, 12), P(1, 3, 12), P(1, 9, 8), P(-13, 9, 8)]);
  winsL(g, -6, 3, 14, 12, 0, 8, 1, 4, 0x2a1a12, { lit: 0.8, seed: 9 });
  // Ofenturm: konischer Backsteinschacht
  const [x, y] = P(5, -3);
  g.beginFill(0x6a3a2c); g.drawPolygon([x - 8, y, x + 8, y, x + 5, y - 30, x - 5, y - 30]); g.endFill();
  g.beginFill(0x8a4a38); g.drawPolygon([x - 8, y, x, y, x, y - 30, x - 5, y - 30]); g.endFill();
  for (let t = 4; t < 30; t += 4) { g.beginFill(0x4a2a1e, 0.7); g.drawRect(x - 8 + t * 0.1, y - t, 16 - t * 0.2, 0.6); g.endFill(); }
  for (const t of [8, 18, 26]) { g.beginFill(0x3a3a42); g.drawRect(x - 8 + t * 0.1 - 0.4, y - t - 1, 16.8 - t * 0.2, 1.6); g.endFill(); }
  g.beginFill(0x2a1a12); g.drawEllipse(x, y - 30, 5, 2); g.endFill();
  glow(g, x, y - 30, 4, 0xff8a30, 0.5);
  // Abstich: glühende Rinne
  const [ax, ay] = P(5, 6);
  g.beginFill(0x2a1a12); g.drawEllipse(x, y - 2, 3, 1.5); g.endFill();
  line(g, 1.6, 0xff7a20, [[x, y - 1], [ax, ay]]); line(g, 0.6, 0xffe080, [[x, y - 1], [ax, ay]]);
  glow(g, ax, ay, 3, 0xff6a20, 0.55);
  // Schrägaufzug
  line(g, 1, 0x4a4a52, [P(14, 8), [x + 4, y - 26]]); line(g, 1, 0x3a3a42, [P(16, 6), [x + 6, y - 26]]);
  heap(g, ...P(13, 10), 4, 3, 0x8a4a32, rnd);
  heap(g, ...P(-12, 11), 5, 3, 0x4a4844, rnd);
};
DRAW_B3.foerster = (g) => {
  shadowIso(g, 24, 22);
  groundPatch(g, 26, 22, 0x5a7a3a, 0.45);
  const c = new PIXI.Graphics();
  house(c, 11, 9, 7, { wall: 0x8a6a48, roof: 0x3e6a3a, style: 'shingle', logs: true, rh: 6, door: true, seed: 91, windows: [[-3, 4]] });
  c.position.set(...P(-4, -4)); g.addChild(c);
  // Baumschule: Reihen junger Bäume
  for (let r = 0; r < 3; r++) for (let k = 0; k < 4; k++) { const [x, y] = P(3 + k * 3.2, 2 + r * 3.4); tree(g, x, y, 0.45 + (k + r) * 0.05, r === 1 ? 0x5a9a4a : 0x4f8a3a); }
  // Gießkanne und Spaten
  const [kx, ky] = P(-9, 8);
  g.beginFill(0x6a8aa0); g.drawRoundedRect(kx - 2, ky - 3.2, 4, 3.2, 0.8); g.endFill(); line(g, 0.6, 0x6a8aa0, [[kx + 2, ky - 2], [kx + 4.4, ky - 4]]);
  line(g, 0.8, 0x6a4a2a, [P(-12, 4), P(-12, 4, 9)]);
};
DRAW_B3.druckerei = (g) => {
  shadowIso(g, 26, 22);
  house(g, 22, 16, 12, { wall: 0xb08a6a, brick: true, roof: 0x5a3a2e, style: 'tile', rh: 8, door: true, doorU: 5, seed: 93, windows: [[-7, 5], [-2, 5], [-7, 10], [-2, 10], [4, 10], [8, 10]], rwindows: [[3, 6], [-3, 6]], chimney: [-6, -3] });
  // Wirtshausschild mit Buch
  const [x, y] = P(11, 8, 9);
  line(g, 0.7, 0x2a2018, [[x, y], [x + 5, y - 2]]);
  g.beginFill(0x3a2a1a); g.drawRect(x + 2, y - 2, 5, 4); g.endFill();
  g.beginFill(0xf0e8d0); g.drawPolygon([x + 2.5, y - 1.4, x + 4.5, y - 0.8, x + 4.5, y + 1.4, x + 2.5, y + 0.8]); g.drawPolygon([x + 4.5, y - 0.8, x + 6.5, y - 1.4, x + 6.5, y + 0.8, x + 4.5, y + 1.4]); g.endFill();
  // Papierballen
  for (let k = 0; k < 3; k++) box(g, 11 + k * 0.3, -6 + k * 3.2, 3, 3, 2.4 + (k % 2), 0xe8e0cc);
};
DRAW_B3.universitaet = (g) => {
  shadowIso(g, 34, 28);
  groundPatch(g, 34, 28, 0x9a9484, 0.5);
  // Flügel
  box(g, 0, -2, 30, 18, 15, 0xd8ccb0);
  winsL(g, 0, -2, 30, 18, 0, 15, 2, 7, 0x3a4a5a, { shine: true, seed: 5 });
  winsR(g, 0, -2, 30, 18, 0, 15, 2, 4, 0x2a3a4a);
  poly(g, 0x8a4a3a, [P(-16, -12, 15), P(16, -12, 15), P(16, 8, 15), P(-16, 8, 15)]);
  poly(g, 0x6a3a2e, [P(16, -12, 15), P(16, 8, 15), P(16, 8, 14), P(16, -12, 14)]);
  // Portikus mit Säulen und Giebel
  box(g, 0, 9, 14, 4, 1.4, 0xc8bca0);
  columns(g, -6, 6, 10, 1.4, 11, 5, 0xe8e0cc);
  poly(g, 0xe0d6bc, [P(-8, 11, 12.4), P(8, 11, 12.4), P(0, 11, 18)]);
  poly(g, 0xb8ac90, [P(-8, 11, 12.4), P(8, 11, 12.4), P(8, 11, 11.6), P(-8, 11, 11.6)]);
  // Sternwarte-Kuppel
  const [dx, dy] = P(-6, -6, 15);
  g.beginFill(0x5a8a8a); g.drawEllipse(dx, dy - 1, 6, 3); g.endFill();
  g.beginFill(0x6aa0a0); g.drawEllipse(dx, dy - 4, 5.6, 5.2); g.endFill();
  g.beginFill(0x8ac0c0); g.drawEllipse(dx - 2, dy - 6, 2.2, 2); g.endFill();
  g.beginFill(0x2a3a3a); g.drawRect(dx - 0.6, dy - 9, 1.2, 5); g.endFill();
  // Wimpel
  const [fx, fy] = P(10, -6, 15);
  line(g, 0.6, 0x3a2a18, [[fx, fy], [fx, fy - 10]]); poly(g, 0x2a4a8a, [[fx, fy - 10], [fx + 6, fy - 9], [fx, fy - 7.6]]);
};
DRAW_B3.fabrik = (g) => {
  shadowIso(g, 34, 26);
  groundPatch(g, 34, 26, 0x5a524a, 0.55);
  // lange Halle mit Sheddach
  box(g, -2, 0, 28, 16, 10, 0x9a5a44);
  winsL(g, -2, 0, 28, 16, 0, 10, 1, 8, 0x2a2420, { fh: 0.65, lit: 0.4, seed: 4 });
  winsR(g, -2, 0, 28, 16, 0, 10, 1, 3, 0x241e1a);
  for (let k = 0; k < 5; k++) {
    const u0 = -16 + k * 5.6, u1 = u0 + 5.6;
    poly(g, 0x6a6a72, [P(u0, -8, 10), P(u1, -8, 10), P(u1, 8, 13.5), P(u0, 8, 13.5)]);
    poly(g, 0x3a4a5a, [P(u0, 8, 13.5), P(u1, 8, 13.5), P(u1, 8, 10), P(u0, 8, 10)]);
    poly(g, 0x9ac0d8, [P(u0 + 0.5, 8, 13.2), P(u1 - 0.5, 8, 13.2), P(u1 - 0.5, 8, 10.4), P(u0 + 0.5, 8, 10.4)], 0.6);
  }
  // Schornsteine
  stack(g, ...P(9, -6), 2.6, 34, 0x8a4a3a);
  stack(g, ...P(3, -6), 2.2, 28, 0x8a4a3a);
  // Wasserturm
  const [wx, wy] = P(-13, -7);
  lattice(g, wx, wy, 3, 16, 0x5a4a3e, 0.8);
  cyl(g, wx, wy - 16, 4, 6, 0x6a5a4e, { bands: [0.3, 0.7] });
  // Kisten, Fässer
  for (let k = 0; k < 3; k++) box(g, 10 + k * 0.2, 11 - k * 3.4, 3, 3, 3, 0x9a7448);
  barrel(g, ...P(-14, 11), 0.8);
};
DRAW_B3.bahnhof = (g) => {
  shadowIso(g, 34, 28);
  // Gleise und Bahnsteig
  rails(g, -18, 18, 9);
  box(g, 0, 3, 32, 6, 1.4, 0xb0a898);
  // Empfangsgebäude
  const c = new PIXI.Graphics();
  house(c, 18, 10, 11, { wall: 0xc8a878, brick: true, roof: 0x4a4a5a, style: 'tile', rh: 6, door: true, doorU: 0, seed: 95, windows: [[-6, 5], [6, 5], [-6, 9], [6, 9]] });
  c.position.set(...P(-2, -6)); g.addChild(c);
  // Uhr
  const [cx, cy] = P(-2, -1, 14); g.beginFill(0xf0e8d0); g.drawCircle(cx, cy, 1.8); g.endFill(); line(g, 0.35, 0x2a2018, [[cx, cy], [cx, cy - 1.3]]); line(g, 0.35, 0x2a2018, [[cx, cy], [cx + 1, cy]]);
  // Bahnsteigdach
  for (const u of [-12, -4, 4, 12]) line(g, 0.8, 0x3a3a42, [P(u, 4, 1.4), P(u, 4, 8)]);
  poly(g, 0x5a6a7a, [P(-15, 1, 8), P(15, 1, 8), P(15, 7, 7), P(-15, 7, 7)]);
  poly(g, 0x3a4a5a, [P(-15, 7, 7), P(15, 7, 7), P(15, 7, 6.4), P(-15, 7, 6.4)]);
  // Lokomotive
  const lu = 6, lv = 9;
  box(g, lu, lv, 10, 4, 3, 0x2a2a30, 1.2);
  const [kx, ky] = P(lu - 2, lv, 4.2);
  g.beginFill(0x1e1e22); g.drawRoundedRect(kx - 6, ky - 3.6, 9, 3.6, 1.6); g.endFill();
  g.beginFill(0x3a3a42); g.drawRoundedRect(kx - 6, ky - 3.6, 9, 1.4, 1); g.endFill();
  box(g, lu + 3.5, lv, 3.5, 4, 4.5, 0x3a2a2a, 4.2);
  const [sx, sy] = P(lu - 5, lv, 7.6); g.beginFill(0x1a1a1e); g.drawRect(sx - 0.8, sy - 3, 1.6, 3); g.drawEllipse(sx, sy - 3, 1.3, 0.5); g.endFill();
  for (const du of [-4, -1, 2]) { const [wx, wy] = P(lu + du, lv + 2, 1.2); g.beginFill(0xa02a1e); g.drawCircle(wx, wy, 1.3); g.endFill(); g.beginFill(0x2a1a14); g.drawCircle(wx, wy, 0.4); g.endFill(); }
  const [lx, ly] = P(lu - 5, lv, 3); g.beginFill(0xffe8a0); g.drawCircle(lx, ly, 0.6); g.endFill();
};
DRAW_B3.zentralbank = (g) => {
  shadowIso(g, 32, 28);
  // Freitreppe
  for (let k = 0; k < 4; k++) box(g, 0, 2 + k * 0.6, 28 - k * 0.4, 22 - k * 1.2, 0.9, 0xc8c0b0, k * 0.9, { top: k === 3 });
  box(g, 0, -1, 24, 16, 14, 0xd8d0c0, 3.6);
  winsR(g, 0, -1, 24, 16, 3.6, 14, 1, 3, 0x3a3a44, { fh: 0.7 });
  // Säulenfront
  columns(g, -10, 10, 8, 3.6, 12, 6, 0xeae4d6);
  poly(g, 0xd0c8b4, [P(-12, 9, 16), P(12, 9, 16), P(12, 9, 17.6), P(-12, 9, 17.6)]);
  poly(g, 0xe4dccb, [P(-12, 9, 17.6), P(12, 9, 17.6), P(0, 9, 24)]);
  poly(g, 0xb8b0a0, [P(12, 9, 17.6), P(12, -9, 17.6), P(0, -9, 24), P(0, 9, 24)]);
  poly(g, 0xcac2b0, [P(-12, -9, 17.6), P(0, -9, 24), P(0, 9, 24), P(-12, 9, 17.6)]);
  // Münze im Giebel
  const [mx, my] = P(0, 9, 20); g.beginFill(0xd8a030); g.drawCircle(mx, my, 1.6); g.endFill(); g.beginFill(0xf0c860); g.drawCircle(mx - 0.4, my - 0.4, 0.7); g.endFill();
  // Tor
  poly(g, 0x2a2420, [P(-2, 8, 3.6), P(2, 8, 3.6), P(2, 8, 10), P(-2, 8, 10)]);
};
DRAW_B3.kraftwerk = (g) => {
  shadowIso(g, 34, 28);
  groundPatch(g, 34, 28, 0x5a5a58, 0.55);
  // Kühlturm (Hyperboloid)
  const [cx, cy] = P(-8, -6);
  const kt = (t) => 7.5 - Math.sin(t * Math.PI) * 2.4;
  const pts = []; for (let k = 0; k <= 10; k++) pts.push([cx - kt(k / 10), cy - k * 2.6]);
  const ptsR = []; for (let k = 10; k >= 0; k--) ptsR.push([cx + kt(k / 10), cy - k * 2.6]);
  g.beginFill(0xa8a49c); g.drawPolygon([...pts, ...ptsR].flat()); g.endFill();
  const ptsM = []; for (let k = 10; k >= 0; k--) ptsM.push([cx - kt(k / 10) * 0.1, cy - k * 2.6]);
  g.beginFill(0xc4c0b6); g.drawPolygon([...pts, ...ptsM].flat()); g.endFill();
  g.beginFill(0x3a3a3a); g.drawEllipse(cx, cy - 26, kt(1) * 0.9, kt(1) * 0.4); g.endFill();
  g.beginFill(0xb8b4aa); g.drawRect(cx - 7.6, cy - 1.6, 15.2, 1.6); g.endFill();
  // Turbinenhalle
  box(g, 6, 4, 16, 12, 10, 0x8a7a6a);
  winsL(g, 6, 4, 16, 12, 0, 10, 2, 5, 0x2a3440, { shine: true });
  poly(g, 0x4a4a52, [P(-2, -2, 10), P(14, -2, 10), P(14, 10, 10), P(-2, 10, 10)]);
  // Schlot rot-weiß
  stack(g, ...P(12, -6), 2.4, 40, 0x9a9a9a, { stripes: true });
  // Trafo und Strommast
  box(g, -2, 11, 4, 3, 3, 0x5a6a5a);
  const [mx, my] = P(15, 12);
  lattice(g, mx, my, 2.4, 16, 0x6a6a72, 0.3);
  line(g, 0.8, 0x6a6a72, [[mx - 4, my - 13], [mx + 4, my - 13]]);
  line(g, 0.3, 0x2a2a2a, [[mx - 4, my - 13], [mx - 14, my - 16]]); line(g, 0.3, 0x2a2a2a, [[mx + 4, my - 13], [mx + 10, my - 10]]);
};
DRAW_B3.mietshaus = (g) => {
  shadowIso(g, 26, 22);
  box(g, 0, 0, 22, 18, 22, 0xa8604a);
  // Gesimse
  for (const z of [5.5, 11, 16.5]) { poly(g, 0xd8c8a8, [P(-11, 9, z), P(11, 9, z), P(11, 9, z + 0.7), P(-11, 9, z + 0.7)]); poly(g, 0xa89878, [P(11, 9, z), P(11, -9, z), P(11, -9, z + 0.7), P(11, 9, z + 0.7)]); }
  winsL(g, 0, 0, 22, 18, 0, 22, 4, 5, 0x2a2a34, { lit: 0.3, seed: 12, shine: true });
  winsR(g, 0, 0, 22, 18, 0, 22, 4, 4, 0x22222a);
  // Haustür
  poly(g, 0x3a2614, [P(-1.6, 9, 0), P(1.6, 9, 0), P(1.6, 9, 4.4), P(-1.6, 9, 4.4)]);
  // flaches Dach mit Kaminen und Brüstung
  poly(g, 0x5a5a62, [P(-11, -9, 22), P(11, -9, 22), P(11, 9, 22), P(-11, 9, 22)]);
  poly(g, 0x8a4a3a, [P(-11, 9, 22), P(11, 9, 22), P(11, 9, 23.4), P(-11, 9, 23.4)]);
  poly(g, 0x6a3a2e, [P(11, 9, 22), P(11, -9, 22), P(11, -9, 23.4), P(11, 9, 23.4)]);
  for (const [u, v] of [[-7, -5], [-1, -5], [6, -5]]) box(g, u, v, 2, 2, 4, 0x8a4a3a, 22);
};
CHIMNEY.mietshaus = [P(-7, -5, 27)[0], P(-7, -5, 27)[1]];

// ---------- Phase 7 ----------
DRAW_B3.oelbohrturm = (g) => {
  shadowIso(g, 28, 24);
  groundPatch(g, 28, 24, 0x6a5e4e, 0.55);
  // Bohrturm
  const [tx, ty] = P(-6, -6);
  lattice(g, tx, ty, 6, 32, 0x8a8a92, 0.25);
  poly(g, 0x6a6a72, [[tx - 7, ty], [tx + 7, ty], [tx + 7, ty - 2], [tx - 7, ty - 2]]);
  // Pferdekopfpumpe
  const [px, py] = P(6, 4);
  box(g, 6, 4, 10, 4, 1.4, 0x5a5a62);
  line(g, 1.4, 0x3a3a42, [[px - 1, py - 1.4], [px, py - 9]]); line(g, 1.4, 0x2a2a32, [[px + 2, py - 1], [px, py - 9]]);
  line(g, 1.8, 0x2a2a32, [[px - 9, py - 7], [px + 8, py - 11]]);
  g.beginFill(0xd8a030); g.drawPolygon([px - 12, py - 9, px - 8, py - 9.6, px - 8, py - 4.6, px - 11, py - 4]); g.endFill();
  line(g, 0.4, 0x1a1a1a, [[px - 11, py - 4.4], [px - 11, py]]);
  g.beginFill(0x3a3a42); g.drawCircle(px + 6, py - 4, 2.4); g.endFill(); g.beginFill(0x5a5a62); g.drawCircle(px + 6, py - 4, 1); g.endFill();
  // Tanks
  cyl(g, ...P(8, -8), 4, 6, 0xc8c0b0, { bands: [0.5] });
  barrel(g, ...P(-10, 10), 0.8); barrel(g, ...P(-7, 11), 0.8);
  g.beginFill(0x0a0a0a, 0.6); g.drawEllipse(...P(-4, 8), 3, 1.2); g.endFill();
};
DRAW_B3.raffinerie = (g) => {
  shadowIso(g, 34, 28);
  groundPatch(g, 34, 28, 0x6a6a68, 0.55);
  // Kugeltanks
  for (const [u, v] of [[-10, 6], [-4, 10]]) { const [x, y] = P(u, v); line(g, 0.8, 0x6a6a72, [[x - 3, y], [x - 3, y - 4]]); line(g, 0.8, 0x5a5a62, [[x + 3, y], [x + 3, y - 4]]); g.beginFill(0xd8d4cc); g.drawCircle(x, y - 7, 4.4); g.endFill(); g.beginFill(0xf0ece4); g.drawCircle(x - 1.4, y - 8.4, 1.8); g.endFill(); }
  // Destillationskolonnen
  cyl(g, ...P(2, -6), 2.6, 30, 0xb8b4ac, { bands: [0.25, 0.5, 0.75] });
  cyl(g, ...P(7, -3), 2, 22, 0xa8a49c, { bands: [0.3, 0.6] });
  cyl(g, ...P(-4, -8), 1.8, 18, 0xb0aca4, { bands: [0.5] });
  // Rohre
  line(g, 1, 0x8a8a92, [P(-4, -8, 10), P(2, -6, 12)]); line(g, 1, 0x8a8a92, [P(2, -6, 16), P(7, -3, 14)]); line(g, 1, 0x7a7a82, [P(7, -3, 4), P(-10, 6, 4)]);
  // Fackel
  const [fx, fy] = P(12, -10);
  lattice(g, fx, fy, 1.2, 26, 0x7a7a82, 0.6);
  g.beginFill(0xff8a2a); g.drawEllipse(fx, fy - 28, 1.4, 2.6); g.endFill(); g.beginFill(0xffe080); g.drawEllipse(fx, fy - 27.4, 0.7, 1.4); g.endFill();
  glow(g, fx, fy - 28, 3, 0xff8a30, 0.4);
  box(g, 11, 9, 6, 5, 4, 0x8a8a92);
};
DRAW_B3.siliziumwerk = (g) => {
  shadowIso(g, 30, 26);
  box(g, -2, 0, 22, 16, 11, 0xd8dce0);
  poly(g, 0x2a5a8a, [P(-13, 8, 4), P(9, 8, 4), P(9, 8, 8), P(-13, 8, 8)]);
  poly(g, 0x6ab0e0, [P(-13, 8, 7.6), P(9, 8, 7.6), P(9, 8, 6.8), P(-13, 8, 6.8)], 0.7);
  winsR(g, -2, 0, 22, 16, 0, 11, 1, 3, 0x2a4a6a);
  // Silos
  for (const [u, v] of [[11, -7], [11, -2], [11, 3]]) cyl(g, ...P(u, v), 2.6, 15, 0xc8ccd0, { bands: [0.8] });
  // Kristall-Logo
  const [x, y] = P(-2, 8, 2);
  g.beginFill(0x7ad0f0); g.drawPolygon([x, y - 3, x + 1.6, y - 1.4, x, y + 0.4, x - 1.6, y - 1.4]); g.endFill();
  // Lüfter
  for (const u of [-8, -2, 4]) { const [lx, ly] = P(u, -2, 11); g.beginFill(0x9aa0a6); g.drawEllipse(lx, ly - 1, 2.2, 1.1); g.endFill(); g.beginFill(0x4a5056); g.drawEllipse(lx, ly - 1.2, 1.4, 0.7); g.endFill(); }
};
DRAW_B3.chipfabrik = (g) => {
  shadowIso(g, 34, 28);
  groundPatch(g, 34, 28, 0x8a9a8a, 0.4);
  box(g, 0, 0, 28, 20, 12, 0xeceef0);
  // Glasband
  poly(g, 0x2a6aa0, [P(-14, 10, 5), P(14, 10, 5), P(14, 10, 10), P(-14, 10, 10)]);
  for (let u = -12; u < 14; u += 3.5) line(g, 0.4, 0x9ac8e8, [P(u, 10, 5), P(u, 10, 10)]);
  poly(g, 0xffffff, [P(-14, 10, 10), P(-6, 10, 10), P(-14, 10, 5.4)], 0.18);
  poly(g, 0x1a4a7a, [P(14, 10, 5), P(14, -10, 5), P(14, -10, 10), P(14, 10, 10)]);
  // Dachaggregate
  for (const [u, v] of [[-8, -4], [-2, -4], [4, -4], [-8, 3]]) box(g, u, v, 4, 4, 2.4, 0xb8bcc0, 12);
  for (const [u, v] of [[8, 2], [8, -5]]) { const [x, y] = P(u, v, 12); cyl(g, x, y, 2, 2.4, 0xa8acb0, { open: true }); }
  // Logo-Chip
  const [x, y] = P(-6, 10, 2.4);
  g.beginFill(0x2a2a30); g.drawRect(x - 2, y - 2, 4, 3); g.endFill();
  g.lineStyle(0.3, 0xd8b040); for (let k = 0; k < 4; k++) { g.moveTo(x - 2.8, y - 1.6 + k * 0.8); g.lineTo(x - 2, y - 1.6 + k * 0.8); g.moveTo(x + 2, y - 1.6 + k * 0.8); g.lineTo(x + 2.8, y - 1.6 + k * 0.8); } g.lineStyle(0);
  // Eingang
  poly(g, 0x5aa0d0, [P(6, 10, 0), P(10, 10, 0), P(10, 10, 4), P(6, 10, 4)]);
};
DRAW_B3.rechenzentrum = (g) => {
  shadowIso(g, 32, 26);
  box(g, -1, 0, 26, 18, 10, 0x4a4e56);
  // Lichterreihen der Server
  const rnd = seeded(77);
  for (let r = 0; r < 3; r++) for (let k = 0; k < 20; k++) {
    const u = -13 + 1 + k * 1.25, z = 2.4 + r * 2.6;
    const c = rnd() < 0.7 ? 0x4ad0ff : rnd() < 0.5 ? 0x5aff8a : 0xffb040;
    const [x, y] = P(u, 9, z); g.beginFill(c, 0.95); g.drawRect(x - 0.3, y - 0.3, 0.6, 0.6); g.endFill();
  }
  poly(g, 0x2a2e36, [P(-14, 9, 1.6), P(12, 9, 1.6), P(12, 9, 1.2), P(-14, 9, 1.2)]);
  poly(g, 0x3a3e46, [P(12, 9, 0), P(12, -9, 0), P(12, -9, 10), P(12, 9, 10)]);
  for (let v = -7; v <= 7; v += 3.5) poly(g, 0x2a2e36, [P(12, v - 1.2, 2), P(12, v + 1.2, 2), P(12, v + 1.2, 8), P(12, v - 1.2, 8)]);
  // Kühler auf dem Dach
  for (const [u, v] of [[-8, -4], [-2, -4], [4, -4], [-8, 3], [-2, 3], [4, 3]]) {
    box(g, u, v, 4, 4, 1.6, 0x8a9098, 10);
    const [x, y] = P(u, v, 11.6); g.beginFill(0x2a2e36); g.drawEllipse(x, y, 1.6, 0.8); g.endFill(); g.lineStyle(0.3, 0x8a9098); g.moveTo(x - 1.6, y); g.lineTo(x + 1.6, y); g.lineStyle(0);
  }
  // Antenne
  const [ax, ay] = P(9, -6, 10); line(g, 0.6, 0x8a9098, [[ax, ay], [ax, ay - 10]]); g.beginFill(0xff4040); g.drawCircle(ax, ay - 10, 0.6); g.endFill();
};
DRAW_B3.solarpark = (g) => {
  shadowIso(g, 32, 28, 0.12);
  groundPatch(g, 32, 28, 0x6a8a4a, 0.4);
  // Modulreihen
  for (let r = 0; r < 4; r++) {
    const v = -10 + r * 6;
    for (let k = 0; k < 2; k++) {
      const u0 = -14 + k * 13, u1 = u0 + 11;
      line(g, 0.6, 0x5a5a62, [P(u0 + 1, v + 1.4, 0), P(u0 + 1, v + 1.4, 1.4)]); line(g, 0.6, 0x5a5a62, [P(u1 - 1, v + 1.4, 0), P(u1 - 1, v + 1.4, 1.4)]);
      poly(g, 0x1e3a6a, [P(u0, v - 1.4, 3.4), P(u1, v - 1.4, 3.4), P(u1, v + 2, 1.2), P(u0, v + 2, 1.2)]);
      for (let t = 1; t < 5; t++) { const u = u0 + (u1 - u0) * t / 5; line(g, 0.3, 0x6a8ac0, [P(u, v - 1.4, 3.4), P(u, v + 2, 1.2)]); }
      line(g, 0.3, 0x6a8ac0, [P(u0, v + 0.3, 2.3), P(u1, v + 0.3, 2.3)]);
      poly(g, 0xffffff, [P(u0, v - 1.4, 3.4), P(u0 + 3, v - 1.4, 3.4), P(u0, v + 0.6, 2.1)], 0.18);
    }
  }
  // Zwei Windräder
  for (const [u, v, h] of [[12, -12, 40], [-14, -14, 34]]) {
    const [x, y] = P(u, v);
    g.beginFill(0xd8dce0); g.drawPolygon([x - 1.1, y, x + 1.1, y, x + 0.5, y - h, x - 0.5, y - h]); g.endFill();
    g.beginFill(0xf0f2f4); g.drawPolygon([x - 1.1, y, x, y, x, y - h, x - 0.5, y - h]); g.endFill();
    g.beginFill(0xe8eaec); g.drawRoundedRect(x - 1.6, y - h - 1.2, 3.6, 2.2, 1); g.endFill();
    for (let k = 0; k < 3; k++) { const a = -Math.PI / 2 + k * (Math.PI * 2 / 3) + 0.3; const bx = x + Math.cos(a) * h * 0.42, by = y - h + Math.sin(a) * h * 0.42; g.beginFill(0xf4f6f8); g.drawPolygon([x - Math.sin(a) * 0.7, y - h + Math.cos(a) * 0.7, bx, by, x + Math.sin(a) * 0.7, y - h - Math.cos(a) * 0.7]); g.endFill(); }
    g.beginFill(0xb8bcc0); g.drawCircle(x, y - h, 0.9); g.endFill();
  }
};
DRAW_B3.fusionsreaktor = (g) => {
  shadowIso(g, 34, 30);
  groundPatch(g, 34, 30, 0x8a8e94, 0.45);
  // Rundbau
  const [x, y] = P(0, 0);
  g.beginFill(0x9aa0a8); g.drawEllipse(x, y, 15, 7.5); g.endFill();
  g.beginFill(0xb8bec6); g.drawRect(x - 15, y - 10, 30, 10); g.endFill();
  g.beginFill(0xd0d6de); g.drawRect(x - 15, y - 10, 16, 10); g.endFill();
  g.beginFill(0x8a9098); g.drawEllipse(x, y, 15, 7.5); g.endFill();
  g.beginFill(0xb8bec6); g.drawRect(x - 15, y - 10, 30, 10); g.drawEllipse(x, y, 15, 7.5); g.endFill();
  g.beginFill(0xd0d6de); g.drawRect(x - 15, y - 10, 13, 10); g.endFill();
  // Kuppel
  g.beginFill(0xe8ecf0); g.drawEllipse(x, y - 10, 15, 7.5); g.endFill();
  g.beginFill(0xdfe4ea); g.drawEllipse(x, y - 14, 12, 9); g.endFill();
  g.beginFill(0xf4f6f8); g.drawEllipse(x - 4, y - 18, 5, 3.4); g.endFill();
  // leuchtender Ring (Plasma)
  g.lineStyle(1.6, 0x7a4aff, 0.9); g.drawEllipse(x, y - 6, 15.6, 7.8); g.lineStyle(0.8, 0x9af0ff, 1); g.drawEllipse(x, y - 6, 15.6, 7.8); g.lineStyle(0);
  glow(g, x, y - 6, 9, 0x8a6aff, 0.25);
  // Fensterband
  for (let k = 0; k < 9; k++) { const a = Math.PI * (0.1 + k * 0.1); const wx = x - Math.cos(a) * 14, wy = y - 3 + Math.sin(a) * 3; g.beginFill(0x2a3a5a); g.drawRect(wx - 0.8, wy - 1.4, 1.6, 2.2); g.endFill(); }
  // Leitung
  box(g, 13, 10, 5, 4, 4, 0x8a9098);
};
DRAW_B3.ki_labor = (g) => {
  shadowIso(g, 30, 26);
  groundPatch(g, 30, 26, 0x7a9a7a, 0.4);
  // Glasbau, gestaffelt
  box(g, -2, 0, 22, 16, 9, 0x1e3a50);
  box(g, -4, -2, 14, 10, 7, 0x24465e, 9);
  // Glasraster
  for (let z = 1.5; z < 9; z += 2.5) line(g, 0.35, 0x6ab0d8, [P(-13, 8, z), P(9, 8, z)], 0.8);
  for (let u = -12; u < 9; u += 3) line(g, 0.35, 0x6ab0d8, [P(u, 8, 0), P(u, 8, 9)], 0.8);
  poly(g, 0xffffff, [P(-13, 8, 9), P(-5, 8, 9), P(-13, 8, 3)], 0.15);
  // neuronales Netz im Glas
  const nodes = [[-10, 3], [-10, 6.5], [-5, 2], [-5, 5], [-5, 7.6], [0, 3.5], [0, 6.5], [5, 5]];
  const pt = (n) => P(n[0], 8, n[1]);
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) if (Math.abs(nodes[j][0] - nodes[i][0]) === 5) line(g, 0.3, 0x8af0ff, [pt(nodes[i]), pt(nodes[j])], 0.6);
  for (const n of nodes) { const [x, y] = pt(n); g.beginFill(0xc0ffff); g.drawCircle(x, y, 0.6); g.endFill(); }
  // Dachgarten und Antennenschüssel
  const [tx, ty] = P(-8, -5, 16); tree(g, tx, ty, 0.5);
  const [dx, dy] = P(0, -4, 16);
  line(g, 0.6, 0xb8bcc0, [[dx, dy], [dx, dy - 4]]);
  g.beginFill(0xe0e4e8); g.drawEllipse(dx, dy - 5, 3, 1.6); g.endFill(); g.beginFill(0xb0b4b8); g.drawEllipse(dx + 0.4, dy - 5.2, 2, 1); g.endFill();
  glow(g, ...P(-2, 8, 4), 6, 0x4ad0ff, 0.15);
};
DRAW_B3.raumhafen = (g) => {
  shadowIso(g, 36, 32);
  groundPatch(g, 36, 32, 0x8a8a88, 0.6);
  // Startplatte
  box(g, 2, -2, 16, 16, 2, 0x9a9a98);
  const [px, py] = P(2, -2, 2);
  g.beginFill(0x3a3a3a); g.drawEllipse(px, py, 4.5, 2.2); g.endFill();
  // Startturm
  const [tx, ty] = P(-5, -6, 2);
  lattice(g, tx, ty, 2.2, 40, 0xc04a2a, 0.9);
  line(g, 0.8, 0xc04a2a, [[tx, ty - 30], [px - 2, py - 30]]); line(g, 0.8, 0xc04a2a, [[tx, ty - 20], [px - 2, py - 20]]);
  // Rakete
  rocketShape(g, px, py, 1);
  // Montagehalle
  box(g, -10, 10, 12, 10, 12, 0xe0e2e4);
  poly(g, 0x5a6a7a, [P(-16, 15, 0), P(-6, 15, 0), P(-6, 15, 10), P(-16, 15, 10)]);
  for (let z = 1.5; z < 10; z += 1.6) line(g, 0.3, 0x3a4a5a, [P(-16, 15, z), P(-6, 15, z)]);
  // Tanks
  cyl(g, ...P(12, 8), 3, 9, 0xe8e8e8, { bands: [0.5] });
  cyl(g, ...P(15, 3), 2.4, 7, 0xd8d8d8);
  const [fx, fy] = P(13, 13); line(g, 0.6, 0x3a3a3a, [[fx, fy], [fx, fy - 14]]); poly(g, 0xd8a030, [[fx, fy - 14], [fx + 6, fy - 13], [fx, fy - 11.4]]);
};
/** Rakete (für Raumhafen und Startanimation) */
export function rocketShape(g, x, y, s = 1) {
  const h = 30 * s, w = 2.6 * s;
  g.beginFill(0xd8dce0); g.drawRect(x - w, y - h, w * 2, h - 2 * s); g.endFill();
  g.beginFill(0xf4f6f8); g.drawRect(x - w, y - h, w * 1.1, h - 2 * s); g.endFill();
  g.beginFill(0x2a2a30); g.drawRect(x - w, y - h * 0.55, w * 2, 1.2 * s); g.drawRect(x - w, y - h * 0.25, w * 2, 1.2 * s); g.endFill();
  g.beginFill(0xd8dce0); g.drawPolygon([x - w, y - h, x, y - h - 6 * s, x + w, y - h]); g.endFill();
  g.beginFill(0xf4f6f8); g.drawPolygon([x - w, y - h, x, y - h - 6 * s, x, y - h]); g.endFill();
  g.beginFill(0x2a2a30); g.drawPolygon([x - w, y - 2 * s, x - w - 2.6 * s, y + 1 * s, x - w, y - 8 * s]); g.drawPolygon([x + w, y - 2 * s, x + w + 2.6 * s, y + 1 * s, x + w, y - 8 * s]); g.endFill();
  g.beginFill(0x3a3a42); g.drawRect(x - w * 0.7, y - 2 * s, w * 1.4, 2 * s); g.endFill();
  g.beginFill(0x2a5a9a); g.drawCircle(x - 0.4 * s, y - h * 0.75, 0.9 * s); g.endFill();
}
DRAW_B3.hochhaus = (g) => {
  shadowIso(g, 24, 22);
  const H = 46;
  box(g, 0, 0, 18, 16, H, 0x5a7a96, 0, { lf: 1.05, rf: 0.68 });
  // Glasraster
  for (let z = 3; z < H; z += 3.6) { line(g, 0.4, 0xa8c4d8, [P(-9, 8, z), P(9, 8, z)], 0.8); line(g, 0.4, 0x7a96aa, [P(9, 8, z), P(9, -8, z)], 0.8); }
  for (let u = -9; u <= 9; u += 3) line(g, 0.4, 0xa8c4d8, [P(u, 8, 0), P(u, 8, H)], 0.7);
  for (let v = 8; v >= -8; v -= 4) line(g, 0.4, 0x7a96aa, [P(9, v, 0), P(9, v, H)], 0.7);
  const rnd = seeded(22);
  for (let k = 0; k < 18; k++) { const u = -9 + 1.5 + Math.floor(rnd() * 6) * 3, z = 3 + Math.floor(rnd() * 12) * 3.6; poly(g, 0xf0d890, [P(u - 1.3, 8, z + 0.4), P(u + 1.3, 8, z + 0.4), P(u + 1.3, 8, z + 3.2), P(u - 1.3, 8, z + 3.2)], 0.85); }
  poly(g, 0xffffff, [P(-9, 8, H), P(-2, 8, H), P(-9, 8, H * 0.55)], 0.16);
  // Dach mit Technik und Antenne
  box(g, 0, 0, 18.4, 16.4, 1.2, 0x3a4a5a, H);
  box(g, -2, -2, 6, 6, 3, 0x8a9098, H + 1.2);
  const [ax, ay] = P(4, -3, H + 1.2); line(g, 0.7, 0x9aa0a8, [[ax, ay], [ax, ay - 12]]); g.beginFill(0xff4040); g.drawCircle(ax, ay - 12, 0.7); g.endFill();
  // Eingang
  poly(g, 0x2a3a4a, [P(-2.5, 8, 0), P(2.5, 8, 0), P(2.5, 8, 4), P(-2.5, 8, 4)]);
  box(g, 0, 10, 8, 2, 0.6, 0x9aa0a8, 4.2);
};

// Rauch: Position relativ zum Fußpunkt
Object.assign(CHIMNEY, {
  hochofen: [P(5, -3)[0], P(5, -3)[1] - 32],
  fabrik: [P(9, -6)[0], P(9, -6)[1] - 35],
  kraftwerk: [P(12, -6)[0], P(12, -6)[1] - 41],
  koehlerei: [P(2, 0)[0] + 3, P(2, 0)[1] - 10],
  kohlemine: [P(-7, -5)[0], P(-7, -5)[1] - 16],
  raffinerie: [P(12, -10)[0], P(12, -10)[1] - 31],
  druckerei: [P(-6, -3)[0], -28],
});
for (const k of ['hochofen', 'fabrik', 'kraftwerk', 'koehlerei', 'raffinerie']) DARK_SMOKE.add(k);
HOME_SMOKE.add('mietshaus');
export { mixC };
