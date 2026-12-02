// Prozedurale Grafiken: Bäume, Felsen, Figuren, Tiere, Gebäude.
// Gebäude ab dem Stamm stehen in art2.js.
import { DRAW_B2, carryTextures2 } from './art2.js';
import { DRAW_B3 } from './art3.js';
// Alles wird einmal mit PIXI.Graphics gezeichnet und als Textur gespeichert (danach nur Sprites).
// Licht kommt von links oben: linke/obere Flächen hell, rechte/untere dunkel.

const RES = 3; // Textur-Auflösung (scharf auch beim Hineinzoomen)

// ---------- Farbhilfen ----------
export function shadeC(c, f) {
  let r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  if (f >= 1) { const t = f - 1; r += (255 - r) * t; g += (255 - g) * t; b += (255 - b) * t; }
  else { r *= f; g *= f; b *= f; }
  return ((Math.max(0, Math.min(255, r | 0)) << 16) | (Math.max(0, Math.min(255, g | 0)) << 8) | Math.max(0, Math.min(255, b | 0))) >>> 0;
}
export function mixC(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return ((Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t)) >>> 0;
}
/** kleiner deterministischer Zufall für Varianten */
function seeded(seed) {
  let a = seed * 2654435761 >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function shadow(g, x, y, rx, ry = rx * 0.42, a = 0.22) {
  g.beginFill(0x000000, a * 0.5); g.drawEllipse(x + rx * 0.25, y + 1, rx * 1.15, ry * 1.15); g.endFill();
  g.beginFill(0x000000, a); g.drawEllipse(x + rx * 0.2, y + 0.5, rx * 0.85, ry * 0.85); g.endFill();
}

/** Textur aus einer Zeichenfunktion; Anker liegt am Fußpunkt (0,0). */
export function bake(renderer, draw, region) {
  const g = new PIXI.Graphics();
  draw(g);
  const b = region ?? g.getLocalBounds();
  const rect = region ? new PIXI.Rectangle(region.x, region.y, region.width, region.height) : new PIXI.Rectangle(Math.floor(b.x) - 1, Math.floor(b.y) - 1, Math.ceil(b.width) + 2, Math.ceil(b.height) + 2);
  const tex = renderer.generateTexture(g, { resolution: RES, scaleMode: PIXI.SCALE_MODES.LINEAR, region: rect });
  g.destroy();
  return { tex, ax: -rect.x / rect.width, ay: -rect.y / rect.height };
}

// ---------- Bäume ----------
function canopyBlobs(g, rnd, cx, cy, rx, ry, n, cols) {
  const blobs = [];
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
    blobs.push({ x: cx + Math.cos(a) * rx * r * 0.75, y: cy + Math.sin(a) * ry * r * 0.75, r: (rx + ry) * (0.22 + rnd() * 0.14) });
  }
  blobs.sort((a, b) => a.y - b.y);
  // dunkle Basis (Schatten nach rechts unten)
  g.beginFill(cols[0]);
  for (const b of blobs) g.drawCircle(b.x + 1.2, b.y + 1.4, b.r);
  g.endFill();
  g.beginFill(cols[1]);
  for (const b of blobs) g.drawCircle(b.x, b.y, b.r * 0.92);
  g.endFill();
  // Licht von links oben
  g.beginFill(cols[2]);
  for (const b of blobs) if (b.x - cx < rx * 0.35 && b.y - cy < ry * 0.3) g.drawCircle(b.x - b.r * 0.28, b.y - b.r * 0.32, b.r * 0.55);
  g.endFill();
  g.beginFill(cols[3], 0.9);
  for (let i = 0; i < n * 1.6; i++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
    const x = cx + Math.cos(a) * rx * r, y = cy + Math.sin(a) * ry * r;
    if (x - cx + (y - cy) * 1.2 < -rx * 0.1) g.drawCircle(x, y, 0.6 + rnd() * 0.7);
  }
  g.endFill();
  // dunkle Lücken für Tiefe
  g.beginFill(cols[0], 0.55);
  for (let i = 0; i < n * 0.6; i++) {
    const a = rnd() * Math.PI * 2, r = 0.3 + rnd() * 0.6;
    const x = cx + Math.cos(a) * rx * r, y = cy + Math.sin(a) * ry * r;
    if (x - cx + (y - cy) > 0) g.drawCircle(x, y, 0.7 + rnd() * 0.8);
  }
  g.endFill();
}

function trunk(g, x, y, w, h, col, lean = 0) {
  g.beginFill(shadeC(col, 0.75));
  g.drawPolygon([x - w * 0.55, y, x + w * 0.55, y, x + w * 0.32 + lean, y - h, x - w * 0.32 + lean, y - h]);
  g.endFill();
  g.beginFill(col);
  g.drawPolygon([x - w * 0.55, y, x, y, x + lean, y - h, x - w * 0.32 + lean, y - h]);
  g.endFill();
  g.lineStyle(0.5, shadeC(col, 0.55), 0.7);
  g.moveTo(x - w * 0.15, y - h * 0.2); g.lineTo(x - w * 0.1 + lean * 0.5, y - h * 0.6);
  g.moveTo(x + w * 0.2, y - h * 0.1); g.lineTo(x + w * 0.15 + lean * 0.6, y - h * 0.5);
  g.lineStyle(0);
  // Wurzelansatz
  g.beginFill(shadeC(col, 0.65));
  g.drawEllipse(x + w * 0.1, y, w * 0.85, w * 0.28);
  g.endFill();
}

export function drawTree(g, v) {
  const rnd = seeded(101 + v * 17);
  const h = 8 + rnd() * 3, cy = -h - 6.5 - rnd() * 1.5;
  shadow(g, 1, 0, 9.5);
  trunk(g, 0, 0, 3.2, h + 3, 0x6a4a2c, (rnd() - 0.5) * 1.5);
  // Äste
  g.lineStyle(1.1, 0x5a3d22, 1);
  g.moveTo(0, -h + 1); g.lineTo(-4, -h - 3);
  g.moveTo(0.4, -h); g.lineTo(4.5, -h - 2.5);
  g.lineStyle(0);
  const cols = [[0x2a5320, 0x3d7a2c, 0x5c9c3c, 0x8cc65c], [0x2d5a22, 0x467f2f, 0x68a443, 0x9ccf66], [0x274d1f, 0x3a7230, 0x579241, 0x86bb5c]][v % 3];
  canopyBlobs(g, rnd, 0, cy, 9 + rnd() * 1.5, 7.5 + rnd(), 11 + Math.floor(rnd() * 4), cols);
}

export function drawPine(g, v) {
  const rnd = seeded(211 + v * 31);
  const H = 23 + rnd() * 5, tiers = 4 + (v % 2);
  shadow(g, 1, 0, 7);
  trunk(g, 0, 0, 2.4, 6, 0x4e3420);
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const yb = -4 - t * (H - 6);
    const w = 7.8 * (1 - t * 0.72) + rnd() * 0.6;
    const ht = (H - 4) / tiers * 1.65;
    const base = mixC(0x23473a, 0x2f5a3f, t);
    // rechte Hälfte dunkel, linke hell
    g.beginFill(shadeC(base, 0.78));
    g.drawPolygon([0, yb - ht, w, yb, w * 0.4, yb + 1.6, 0, yb + 0.8]);
    g.endFill();
    g.beginFill(shadeC(base, 1.18));
    g.drawPolygon([0, yb - ht, 0, yb + 0.8, -w * 0.45, yb + 1.6, -w, yb]);
    g.endFill();
    // gezackte Unterkante
    g.beginFill(shadeC(base, 0.6));
    for (let k = -3; k <= 3; k++) g.drawPolygon([k * w / 3.6 - 1, yb + 0.4 + Math.abs(k) * -0.2, k * w / 3.6 + 1, yb + 0.4, k * w / 3.6, yb + 2]);
    g.endFill();
    g.beginFill(0x6fa06a, 0.55);
    for (let k = 0; k < 3; k++) g.drawCircle(-w * (0.25 + rnd() * 0.5), yb - ht * (0.15 + rnd() * 0.3), 0.6);
    g.endFill();
  }
}

export function drawJungle(g, v) {
  const rnd = seeded(307 + v * 13);
  const h = 13 + rnd() * 4;
  shadow(g, 1, 0, 10);
  trunk(g, 0, 0, 3, h + 2, 0x5a4029, (rnd() - 0.5) * 2);
  // Lianen
  g.lineStyle(0.6, 0x3d6a2a, 0.9);
  g.moveTo(-1, -h + 2); g.quadraticCurveTo(-4, -h * 0.5, -2, -2);
  g.lineStyle(0);
  canopyBlobs(g, rnd, 0, -h - 5, 12.5, 6.5, 14, [0x163f20, 0x215a2b, 0x2f7a37, 0x63b05a]);
  // Palmwedel-Akzente
  g.lineStyle(1.2, 0x2f7a37, 1);
  for (let k = 0; k < 4; k++) {
    const a = -Math.PI * (0.15 + k * 0.23);
    g.moveTo(0, -h - 7); g.quadraticCurveTo(Math.cos(a) * 9, -h - 12 + Math.sin(a) * 2, Math.cos(a) * 14, -h - 6);
  }
  g.lineStyle(0);
}

export function drawAcacia(g, v) {
  const rnd = seeded(401 + v * 7);
  const h = 11 + rnd() * 3;
  shadow(g, 2, 0, 12, 4);
  g.lineStyle(1.6, 0x5a4030, 1);
  g.moveTo(0, 0); g.lineTo(0.5, -h * 0.6); g.lineTo(-4, -h);
  g.moveTo(0.5, -h * 0.6); g.lineTo(5, -h - 0.5);
  g.lineStyle(0);
  const top = -h - 2;
  g.beginFill(0x4f6a28); g.drawEllipse(1, top + 1.2, 13, 3.6); g.endFill();
  g.beginFill(0x6f8a35); g.drawEllipse(0, top, 12.5, 3.2); g.endFill();
  g.beginFill(0x8fa848);
  for (let k = 0; k < 7; k++) g.drawEllipse(-8 + k * 2.4, top - 1.2 + rnd() * 0.8, 2.6, 1.2);
  g.endFill();
}

export function drawBush(g, v) {
  const rnd = seeded(503 + v * 19);
  shadow(g, 0, 0, 5.5, 2.4, 0.18);
  canopyBlobs(g, rnd, 0, -3.2, 5.5, 3.4, 7, [0x35602a, 0x4f8034, 0x6c9e45, 0x95c766]);
  if (v % 2 === 0) {
    g.beginFill(0xb3263a);
    for (let k = 0; k < 6; k++) g.drawCircle(-3.5 + rnd() * 7, -5 + rnd() * 4, 0.65);
    g.endFill();
    g.beginFill(0xff8a9a);
    for (let k = 0; k < 3; k++) g.drawCircle(-3 + rnd() * 5, -5.5 + rnd() * 3, 0.25);
    g.endFill();
  }
}

export function drawRock(g, v) {
  const rnd = seeded(601 + v * 23);
  const s = 0.9 + rnd() * 0.35;
  shadow(g, 0, 0, 8 * s, 3, 0.25);
  const pts = [];
  const n = 7;
  for (let i = 0; i < n; i++) {
    const a = Math.PI + (i / (n - 1)) * Math.PI;
    const r = (6 + rnd() * 2.2) * s;
    pts.push([Math.cos(a) * r * 1.15, Math.sin(a) * r * (0.75 + rnd() * 0.3)]);
  }
  const top = [-1.5 * s + rnd(), -7.2 * s - rnd() * 1.5];
  // Flächen: links hell, rechts dunkel, vorne mittel
  g.beginFill(0x6b655d); // Grundkörper
  g.drawPolygon([...pts.flat(), 7 * s, 1.2, -7 * s, 1.2]);
  g.endFill();
  g.beginFill(0x958d81);
  g.drawPolygon([pts[0][0], pts[0][1], pts[1][0], pts[1][1], pts[2][0], pts[2][1], top[0], top[1], -1 * s, -1]);
  g.endFill();
  g.beginFill(0xaaa295);
  g.drawPolygon([pts[2][0], pts[2][1], pts[3][0], pts[3][1], top[0], top[1]]);
  g.endFill();
  g.beginFill(0x5a554e);
  g.drawPolygon([top[0], top[1], pts[4][0], pts[4][1], pts[5][0], pts[5][1], pts[6][0], pts[6][1], 7 * s, 1.2, 1 * s, 0]);
  g.endFill();
  g.beginFill(0x7c766c);
  g.drawPolygon([-1 * s, -1, top[0], top[1], 1 * s, 0, -7 * s, 1.2, pts[0][0], pts[0][1]]);
  g.endFill();
  // Risse
  g.lineStyle(0.45, 0x3d3a35, 0.8);
  g.moveTo(top[0], top[1]); g.lineTo(top[0] + 1.2, top[1] + 3); g.lineTo(top[0] + 0.5, top[1] + 5);
  g.moveTo(pts[3][0] + 1, pts[3][1] + 1); g.lineTo(pts[3][0] + 2.5, pts[3][1] + 3);
  g.lineStyle(0);
  // Moos
  g.beginFill(0x5f7f3a, 0.85);
  for (let k = 0; k < 4; k++) g.drawEllipse(-4 * s + rnd() * 5 * s, -3 * s - rnd() * 3 * s, 1.3, 0.7);
  g.endFill();
  // Kiesel
  g.beginFill(0x80796f);
  g.drawEllipse(8 * s, 1.5, 1.4, 0.8); g.drawEllipse(-8.5 * s, 1, 1, 0.6);
  g.endFill();
}

export function drawReed(g, v) {
  const rnd = seeded(701 + v * 11);
  for (let k = 0; k < 9; k++) {
    const x = -5 + k * 1.25 + (rnd() - 0.5);
    const h = 7 + rnd() * 5;
    const bend = (rnd() - 0.4) * 2.2;
    g.lineStyle(0.8, k % 3 ? 0x7a8a40 : 0x8f9d4c, 1);
    g.moveTo(x, 0); g.quadraticCurveTo(x + bend * 0.3, -h * 0.5, x + bend, -h);
    g.lineStyle(0);
    if (k % 3 === 1) { g.beginFill(0x6b4a2a); g.drawEllipse(x + bend * 0.9, -h + 1.2, 0.7, 1.6); g.endFill(); }
  }
}

export function drawCactus(g, v) {
  shadow(g, 0, 0, 4, 1.8, 0.2);
  const arm = (x, y, w, h, dir) => {
    g.beginFill(0x3f7a3d); g.drawRoundedRect(x, y, w, h, w / 2); g.endFill();
    g.beginFill(0x5e9c55); g.drawRoundedRect(x + 0.3, y + 0.3, w * 0.45, h - 0.6, w / 3); g.endFill();
    void dir;
  };
  arm(-1.9, -13 - (v % 2) * 2, 3.8, 13 + (v % 2) * 2, 0);
  arm(-6.2, -9, 2.6, 5.5, -1); arm(-5, -5, 3, 1.6, -1);
  arm(3.5, -10, 2.6, 5.5, 1); arm(1.6, -6, 3.2, 1.6, 1);
  g.lineStyle(0.3, 0x2c5a2c, 0.8);
  for (let y = -12; y < -1; y += 1.5) { g.moveTo(0.8, y); g.lineTo(1.6, y + 0.4); }
  g.lineStyle(0);
}

// ---------- Figuren (Schichten werden eingefärbt) ----------
export const SKIN = [0xf1c9a5, 0xd9a77c, 0xb07a52, 0x7a5236];
export const HAIR = [0x2b1d14, 0x5a3a22, 0x8a5a2b, 0xc89a58, 0x1a1a1a];
export const CLOTH = [0xa07850, 0x8c6a4a, 0x7c7048, 0xb89a70];
export const FIG_REGION = { x: -14, y: -30, width: 28, height: 34 };

// Pose: Beine (lx,rx: Fußversatz), Arme (Hand-Positionen), Körperhöhe
const POSES = {
  idle: { lf: -1.6, rf: 1.6, lh: [-3.6, -10], rh: [3.6, -10], bob: 0 },
  walk0: { lf: -3, rf: 2.5, lh: [2.2, -10.5], rh: [-3, -10.5], bob: 0 },
  walk1: { lf: -1, rf: 0.8, lh: [0.5, -10], rh: [-0.5, -10], bob: -0.6 },
  walk2: { lf: 2.5, rf: -3, lh: [-3, -10.5], rh: [2.2, -10.5], bob: 0 },
  walk3: { lf: 0.8, rf: -1, lh: [-0.5, -10], rh: [0.5, -10], bob: -0.6 },
  work0: { lf: -2, rf: 2, lh: [4.5, -19], rh: [5.5, -18], bob: 0, tool: [5, -18, 9, -24] },
  work1: { lf: -2, rf: 2, lh: [6, -9], rh: [7, -8.5], bob: 1, tool: [6.5, -9, 11, -3] },
  sit: { sit: true },
  sleep: { sleep: true },
};
export const FIG_FRAMES = Object.keys(POSES);

function figLayer(g, pose, layer) {
  const P = POSES[pose];
  if (P.sleep) {
    // liegend, zugedeckt
    if (layer === 'base') { shadow(g, 0, 0, 9, 3, 0.18); g.beginFill(0x6b4a2f); g.drawEllipse(5.5, -1.3, 2, 1.3); g.endFill(); }
    if (layer === 'cloth') {
      g.beginFill(0xd0d0d0); g.drawRoundedRect(-6, -4.2, 12.5, 4.4, 2.2); g.endFill();
      g.beginFill(0xa0a0a0); g.drawRoundedRect(-6, -1.6, 12.5, 1.8, 1); g.endFill();
    }
    if (layer === 'skin') { g.beginFill(0xffffff); g.drawCircle(-7.8, -2.8, 2.8); g.endFill(); }
    if (layer === 'hair') { g.beginFill(0xffffff); g.drawEllipse(-9, -3.4, 2.4, 2.6); g.endFill(); }
    return;
  }
  if (P.sit) {
    if (layer === 'base') {
      shadow(g, 0, 0, 6, 2.4, 0.22);
      g.beginFill(0x6b4a2f); g.drawRoundedRect(-1, -3.5, 7, 2.6, 1.2); g.drawRoundedRect(4.5, -3.5, 2, 3.5, 1); g.endFill();
    }
    if (layer === 'cloth') {
      g.beginFill(0xd8d8d8); g.drawPolygon([-3.6, -13.5, 3, -13.5, 4, -3, -4.5, -3]); g.endFill();
      g.beginFill(0xa8a8a8); g.drawPolygon([0.5, -13.5, 3, -13.5, 4, -3, 1, -3]); g.endFill();
      g.beginFill(0x666666); g.drawRect(-4, -7.6, 8, 0.9); g.endFill();
    }
    if (layer === 'skin') {
      g.beginFill(0xffffff); g.drawCircle(0, -16.6, 3.3); g.endFill();
      g.lineStyle(1.5, 0xffffff, 1); g.moveTo(-2.8, -12); g.lineTo(2.5, -6.5); g.moveTo(2.8, -12); g.lineTo(5, -6.5); g.lineStyle(0);
      g.beginFill(0xc8c8c8); g.drawCircle(1.4, -16.2, 0.5); g.endFill();
    }
    if (layer === 'hair') { g.beginFill(0xffffff); g.drawEllipse(-0.8, -18.6, 3.6, 2.2); g.drawEllipse(-2.4, -16.8, 1.6, 2.6); g.endFill(); }
    return;
  }
  const by = P.bob;
  if (layer === 'base') {
    shadow(g, 0, 0, 5.5, 2.2, 0.25);
    // Beine (Lederwickel) mit Füßen
    const leg = (fx, dark) => {
      g.lineStyle(2.1, dark ? 0x5a3d26 : 0x6f4c30, 1);
      g.moveTo(fx * 0.35 + (dark ? 0.8 : -0.8), -8 + by); g.lineTo(fx, -1);
      g.lineStyle(0);
      g.beginFill(0x3d2a1a); g.drawEllipse(fx + 0.6, -0.6, 1.7, 0.9); g.endFill();
    };
    leg(P.lf, false); leg(P.rf, true);
    if (P.tool) {
      const [x0, y0, x1, y1] = P.tool;
      g.lineStyle(1, 0x6b4a2a, 1); g.moveTo(x0 - (x1 - x0) * 0.3, y0 - (y1 - y0) * 0.3); g.lineTo(x1, y1); g.lineStyle(0);
      g.beginFill(0x8a857c); g.drawPolygon([x1 - 1.5, y1 - 1, x1 + 1.8, y1 - 0.4, x1 + 0.6, y1 + 1.6]); g.endFill();
    }
  }
  if (layer === 'cloth') {
    // Fellkittel: hell links, dunkel rechts, Gürtel, Saum
    g.beginFill(0xdedede); g.drawPolygon([-3.4, -17.5 + by, 3.4, -17.5 + by, 4.6, -7 + by, -4.6, -7 + by]); g.endFill();
    g.beginFill(0xaaaaaa); g.drawPolygon([0.8, -17.5 + by, 3.4, -17.5 + by, 4.6, -7 + by, 1.6, -7 + by]); g.endFill();
    g.beginFill(0x8a8a8a);
    for (let k = -4; k <= 4; k += 2) g.drawPolygon([k - 0.9, -7.2 + by, k + 0.9, -7.2 + by, k, -5.8 + by]);
    g.endFill();
    g.beginFill(0x5a5a5a); g.drawRect(-4, -11.6 + by, 8, 1); g.endFill();
    g.beginFill(0xf4f4f4, 0.6); g.drawPolygon([-3.2, -17.2 + by, -1.5, -17.2 + by, -2.2, -12 + by, -3.6, -12 + by]); g.endFill();
  }
  if (layer === 'skin') {
    // Arme
    const arm = (h, back) => {
      g.lineStyle(1.6, back ? 0xb8b8b8 : 0xffffff, 1);
      g.moveTo(back ? 2.6 : -2.6, -16.5 + by); g.lineTo(h[0], h[1] + by);
      g.lineStyle(0);
      g.beginFill(back ? 0xb8b8b8 : 0xffffff); g.drawCircle(h[0], h[1] + by, 0.95); g.endFill();
    };
    arm(P.rh, true);
    arm(P.lh, false);
    // Hals + Kopf
    g.beginFill(0xd8d8d8); g.drawRect(-0.9, -19.6 + by, 1.8, 2.4); g.endFill();
    g.beginFill(0xffffff); g.drawCircle(0, -21.6 + by, 3.4); g.endFill();
    g.beginFill(0xcfcfcf); g.drawCircle(0.9, -21.2 + by, 2.5); g.endFill();
    g.beginFill(0xffffff); g.drawCircle(-0.4, -22 + by, 2.6); g.endFill();
    // Nase/Auge (nach rechts schauend)
    g.beginFill(0xc0c0c0); g.drawCircle(3.1, -21.3 + by, 0.75); g.endFill();
    g.beginFill(0x222222); g.drawCircle(1.9, -22.3 + by, 0.42); g.endFill();
  }
  if (layer === 'hair') {
    g.beginFill(0xffffff);
    g.drawEllipse(-0.6, -24 + by, 3.7, 2.1);
    g.drawEllipse(-2.4, -21.8 + by, 1.8, 3.1);
    g.endFill();
    g.beginFill(0xcccccc); g.drawEllipse(-2.8, -19.6 + by, 1.2, 1.8); g.endFill();
  }
}

export function figureTextures(renderer) {
  const out = {};
  for (const pose of FIG_FRAMES) {
    out[pose] = {};
    for (const layer of ['base', 'cloth', 'skin', 'hair']) out[pose][layer] = bake(renderer, (g) => figLayer(g, pose, layer), FIG_REGION);
  }
  return out;
}

/** Tragelast auf dem Rücken je Ressource */
export function carryTextures(renderer) {
  const R = { x: -10, y: -26, width: 20, height: 22 };
  const at = (g, fn) => { fn(g); };
  const t = {};
  t.holz = bake(renderer, (g) => at(g, () => {
    for (let k = 0; k < 3; k++) { g.beginFill(0x7a5530); g.drawRoundedRect(-8, -20 + k * 2, 8, 2, 1); g.endFill(); g.beginFill(0xc9a26a); g.drawEllipse(-8, -19 + k * 2, 0.9, 1); g.endFill(); }
  }), R);
  t.nahrung = bake(renderer, (g) => {
    g.beginFill(0x9a7440); g.drawPolygon([-8, -19, -1.5, -19, -2.5, -12, -7, -12]); g.endFill();
    g.lineStyle(0.4, 0x6a4a28, 1); for (let y = -18; y < -12; y += 1.5) { g.moveTo(-7.8, y); g.lineTo(-2, y); } g.lineStyle(0);
    g.beginFill(0xb3263a); g.drawCircle(-6, -19.6, 1); g.drawCircle(-4, -20, 1); g.endFill();
    g.beginFill(0x4f8a3a); g.drawCircle(-3, -19.4, 0.9); g.endFill();
  }, R);
  t.stein = bake(renderer, (g) => {
    g.beginFill(0x9a7440); g.drawPolygon([-8, -18, -1.5, -18, -2.5, -12, -7, -12]); g.endFill();
    g.beginFill(0x8c867c); g.drawEllipse(-6, -18.6, 1.8, 1.3); g.drawEllipse(-3.4, -18.9, 1.5, 1.2); g.endFill();
  }, R);
  t.fasern = bake(renderer, (g) => {
    g.lineStyle(0.7, 0xc9b25a, 1);
    for (let k = 0; k < 7; k++) { g.moveTo(-8 + k, -12); g.lineTo(-9 + k * 1.2, -22); }
    g.lineStyle(1, 0x7a5530, 1); g.moveTo(-8.5, -16); g.lineTo(-1.5, -16); g.lineStyle(0);
  }, R);
  t.wasser = bake(renderer, (g) => {
    g.beginFill(0x7a5434); g.drawEllipse(-5, -15, 3.6, 4.2); g.endFill();
    g.beginFill(0x9a7450); g.drawEllipse(-6, -16, 1.8, 2.4); g.endFill();
    g.beginFill(0x5a3a22); g.drawRect(-5.8, -20.5, 1.6, 2); g.endFill();
  }, R);
  t.felle = t.nahrung;
  Object.assign(t, carryTextures2((fn, r) => bake(renderer, fn, r), R));
  t.lehm = t.stein;
  return t;
}

// ---------- Tiere ----------
const AN_REGION = { x: -16, y: -26, width: 32, height: 30 };
function drawAnimal(g, kind, frame) {
  const step = frame === 'walk0' ? 1 : frame === 'walk1' ? -1 : 0;
  const graze = frame === 'graze';
  if (kind === 'hase') {
    shadow(g, 0, 0, 4, 1.6, 0.22);
    g.beginFill(0x7d6e5c); g.drawEllipse(0, -3.2 - Math.abs(step) * 0.6, 3.8, 2.6); g.endFill();
    g.beginFill(0x9c8a74); g.drawEllipse(-0.8, -3.8 - Math.abs(step) * 0.6, 2.4, 1.6); g.endFill();
    g.beginFill(0xf2efe8); g.drawCircle(-3.8, -3.6, 1); g.endFill();
    const hy = graze ? -2.5 : -5.6;
    g.beginFill(0x8a7a66); g.drawCircle(3, hy, 1.9); g.endFill();
    g.beginFill(0x7d6e5c); g.drawEllipse(2.3, hy - 3, 0.7, 2.6); g.drawEllipse(3.3, hy - 3.2, 0.7, 2.6); g.endFill();
    g.beginFill(0xd8a0a0); g.drawEllipse(3.3, hy - 3, 0.3, 1.6); g.endFill();
    g.beginFill(0x1a1a1a); g.drawCircle(3.8, hy - 0.3, 0.4); g.endFill();
    g.beginFill(0x6a5c4c); g.drawEllipse(-2 + step, -0.7, 1.6, 0.7); g.drawEllipse(1.8 - step, -0.6, 1, 0.6); g.endFill();
    return;
  }
  if (kind === 'hirsch') {
    shadow(g, 0, 0, 8, 2.8, 0.22);
    // Beine
    const leg = (x, dx, dark) => { g.lineStyle(1.1, dark ? 0x5a3a22 : 0x6e4a2c, 1); g.moveTo(x, -8); g.lineTo(x + dx, -0.3); g.lineStyle(0); };
    leg(-4.5, -step * 1.5, true); leg(4, step * 1.5, true); leg(-3.5, step * 1.5); leg(5, -step * 1.5);
    g.beginFill(0x8a5a33); g.drawEllipse(0, -10, 7, 3.6); g.endFill();
    g.beginFill(0xa87447); g.drawEllipse(-1, -11, 5.5, 2.2); g.endFill();
    g.beginFill(0xe8dcc8); g.drawEllipse(0, -7.6, 4.5, 1.1); g.drawCircle(-6.6, -10.4, 1.2); g.endFill();
    const hx = graze ? 7 : 7.5, hy = graze ? -5 : -17;
    g.beginFill(0x8a5a33); g.drawPolygon([4, -12, 6, -12.5, hx + 0.5, hy + 1.5, hx - 1.6, hy + 2.5]); g.endFill();
    g.beginFill(0x93613a); g.drawEllipse(hx, hy, 2.4, 1.6); g.drawEllipse(hx + 2.2, hy + 0.8, 1.6, 1.1); g.endFill();
    g.beginFill(0x1a1a1a); g.drawCircle(hx + 3.6, hy + 1, 0.45); g.drawCircle(hx + 0.6, hy - 0.4, 0.35); g.endFill();
    g.lineStyle(0.7, 0x6b553a, 1);
    g.moveTo(hx - 0.6, hy - 1.2); g.lineTo(hx - 2.5, hy - 6); g.lineTo(hx - 4.5, hy - 8);
    g.moveTo(hx - 1.8, hy - 4.4); g.lineTo(hx - 0.2, hy - 7.2);
    g.moveTo(hx + 0.5, hy - 1.3); g.lineTo(hx + 1, hy - 6.5); g.lineTo(hx + 2.8, hy - 8.5);
    g.moveTo(hx + 0.9, hy - 4.6); g.lineTo(hx + 3, hy - 5.6);
    g.lineStyle(0);
    return;
  }
  if (kind === 'wolf') {
    shadow(g, 0, 0, 7, 2.4, 0.25);
    const leg = (x, dx, c) => { g.lineStyle(1.2, c, 1); g.moveTo(x, -6.5); g.lineTo(x + dx, -0.3); g.lineStyle(0); g.beginFill(c); g.drawEllipse(x + dx + 0.3, -0.3, 0.8, 0.4); g.endFill(); };
    leg(-4, -step * 1.6, 0x4a4844); leg(3.6, step * 1.6, 0x4a4844); leg(-3, step * 1.6, 0x5e5b56); leg(4.6, -step * 1.6, 0x5e5b56);
    // Schwanz
    g.beginFill(0x5c5954); g.drawPolygon([-5.5, -8.2, -9.5, -6.5 + step * 0.4, -10.2, -4.6 + step * 0.4, -6, -6.8]); g.endFill();
    g.beginFill(0x2e2c2a); g.drawEllipse(-9.6, -5.2 + step * 0.4, 0.9, 0.7); g.endFill();
    // Körper: grau, heller Bauch, dunkler Rücken
    g.beginFill(0x6e6a64); g.drawEllipse(0, -8, 6.2, 2.9); g.endFill();
    g.beginFill(0xb8b2a8); g.drawEllipse(0.4, -6.3, 4.6, 1.1); g.endFill();
    g.beginFill(0x4c4946); g.drawEllipse(-0.6, -9.8, 4.8, 1.2); g.endFill();
    g.beginFill(0x7c7870); g.drawEllipse(3.8, -8.8, 2.6, 2.4); g.endFill(); // Halskrause
    const hx = graze ? 7.2 : 7.4, hy = graze ? -4.8 : -11.2;
    g.beginFill(0x6e6a64); g.drawEllipse(hx, hy, 2.2, 1.8); g.endFill();
    g.beginFill(0x8a857c); g.drawPolygon([hx + 1, hy - 0.4, hx + 4.4, hy + 0.6, hx + 4.2, hy + 1.4, hx + 1, hy + 1.4]); g.endFill();
    g.beginFill(0x1a1a1a); g.drawCircle(hx + 4.3, hy + 0.9, 0.45); g.endFill();
    g.beginFill(0xe8c040); g.drawCircle(hx + 0.9, hy - 0.5, 0.42); g.endFill();
    g.beginFill(0x4c4946); g.drawPolygon([hx - 1.2, hy - 1.2, hx - 0.6, hy - 3.8, hx + 0.4, hy - 1.4]); g.drawPolygon([hx + 0.2, hy - 1.4, hx + 0.9, hy - 3.6, hx + 1.5, hy - 1.1]); g.endFill();
    g.lineStyle(0.4, 0x8e8a82, 0.8); for (let k = -4; k <= 3; k += 1.4) { g.moveTo(k, -10.4); g.lineTo(k - 0.5, -11.2); } g.lineStyle(0);
    return;
  }
  if (kind === 'baer') {
    shadow(g, 0, 0, 9, 3.2, 0.28);
    const leg = (x, dx, c) => { g.beginFill(c); g.drawRoundedRect(x - 1.3 + dx, -6, 2.6, 6, 1.1); g.endFill(); g.beginFill(0x2a1c12); g.drawEllipse(x + dx, -0.3, 1.5, 0.6); g.endFill(); };
    leg(-5, -step, 0x4a3220); leg(4, step, 0x4a3220);
    g.beginFill(0x5e4028); g.drawEllipse(0, -9.5, 8, 5); g.endFill();
    g.beginFill(0x6e4c30); g.drawEllipse(-1, -11.5, 6, 2.6); g.endFill();
    g.beginFill(0x7a5636); g.drawEllipse(-2, -12.8, 3.5, 1.1); g.endFill(); // Buckel-Licht
    leg(-3.5, step, 0x5e4028); leg(5.4, -step, 0x5e4028);
    const hx = graze ? 8.6 : 8.4, hy = graze ? -6 : -11;
    g.beginFill(0x5e4028); g.drawCircle(hx, hy, 3); g.endFill();
    g.beginFill(0x8a6a48); g.drawEllipse(hx + 2.8, hy + 0.9, 1.7, 1.3); g.endFill();
    g.beginFill(0x1a1a1a); g.drawCircle(hx + 4.2, hy + 0.6, 0.55); g.drawCircle(hx + 0.8, hy - 0.8, 0.45); g.endFill();
    g.beginFill(0x4a3220); g.drawCircle(hx - 1.6, hy - 2.6, 1.1); g.drawCircle(hx + 1, hy - 2.9, 1.1); g.endFill();
    g.lineStyle(0.45, 0x7a5a3a, 0.7); for (let k = -6; k <= 5; k += 1.6) { g.moveTo(k, -13.2); g.lineTo(k - 0.6, -14); } g.lineStyle(0);
    return;
  }
  // Wildschwein
  shadow(g, 0, 0, 6.5, 2.4, 0.25);
  g.lineStyle(1.4, 0x2e241c, 1);
  g.moveTo(-3.5, -4); g.lineTo(-3.5 - step, -0.3); g.moveTo(3, -4); g.lineTo(3 + step, -0.3);
  g.moveTo(-2.5, -4); g.lineTo(-2.5 + step, -0.3); g.moveTo(4, -4); g.lineTo(4 - step, -0.3);
  g.lineStyle(0);
  g.beginFill(0x3e3128); g.drawEllipse(0, -6.4, 6, 3.6); g.endFill();
  g.beginFill(0x55443a); g.drawEllipse(-1, -7.6, 4.4, 2); g.endFill();
  g.lineStyle(0.6, 0x2a201a, 1); for (let k = -4; k <= 2; k += 1.5) { g.moveTo(k, -9.6); g.lineTo(k + 0.6, -10.8); } g.lineStyle(0);
  const hy = graze ? -3.5 : -6;
  g.beginFill(0x463830); g.drawPolygon([4, -9, 4.5, -3.5, 9, hy + 1.6, 9.2, hy - 1]); g.endFill();
  g.beginFill(0x6a5448); g.drawEllipse(9.3, hy + 0.3, 0.9, 1.3); g.endFill();
  g.beginFill(0xf0e8d8); g.drawPolygon([7.6, hy + 1.2, 8.4, hy + 0.8, 8, hy - 0.6]); g.endFill();
  g.beginFill(0x1a1a1a); g.drawCircle(6.6, hy - 1.2, 0.4); g.endFill();
  g.beginFill(0x2e241c); g.drawPolygon([5, -9, 6, -10.8, 6.4, -8.6]); g.endFill();
}
export function animalTextures(renderer) {
  const out = {};
  for (const kind of ['hase', 'hirsch', 'wildschwein', 'wolf', 'baer']) {
    out[kind] = {};
    for (const f of ['idle', 'walk0', 'walk1', 'graze']) out[kind][f] = bake(renderer, (g) => drawAnimal(g, kind, f), AN_REGION);
  }
  return out;
}

// ---------- Gebäude ----------
function isoEllipsePts(cx, cy, rx, ry, n = 20, a0 = 0, a1 = Math.PI * 2) {
  const p = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * (i / n); p.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry); }
  return p;
}
function log(g, x, y, len, r, ang = 0) {
  // liegender Stamm in Iso-Optik
  const dx = Math.cos(ang) * len, dy = Math.sin(ang) * len * 0.5;
  g.beginFill(0x6e4c2c);
  g.drawPolygon([x, y - r, x + dx, y + dy - r, x + dx, y + dy + r, x, y + r]);
  g.endFill();
  g.beginFill(0x8a6238); g.drawPolygon([x, y - r, x + dx, y + dy - r, x + dx, y + dy - r * 0.2, x, y - r * 0.2]); g.endFill();
  g.beginFill(0xd2ad74); g.drawEllipse(x, y, r * 0.55, r); g.endFill();
  g.lineStyle(0.3, 0x8a6238, 1); g.drawEllipse(x, y, r * 0.3, r * 0.55); g.lineStyle(0);
}
function stone(g, x, y, r, c = 0x8c867c) {
  g.beginFill(shadeC(c, 0.7)); g.drawEllipse(x + 0.3, y + 0.3, r, r * 0.65); g.endFill();
  g.beginFill(c); g.drawEllipse(x, y - 0.2, r * 0.9, r * 0.55); g.endFill();
  g.beginFill(shadeC(c, 1.25)); g.drawEllipse(x - r * 0.3, y - r * 0.35, r * 0.4, r * 0.25); g.endFill();
}

const DRAW_B = {
  lagerplatz(g) {
    shadow(g, 0, 2, 20, 8, 0.15);
    // getretener Boden
    g.beginFill(0x7a6446, 0.35); g.drawEllipse(0, 2, 22, 10); g.endFill();
    // Holzstapel
    for (let row = 0; row < 3; row++) for (let k = 0; k < 3 - row; k++) log(g, -16 + k * 3.2 + row * 1.6, -2 - row * 2.6 - k * 0.6, 11, 1.4, 0.35);
    // Steinhaufen
    for (const [x, y, r] of [[8, 3, 2.4], [11, 2, 2], [9.5, 0.5, 1.8], [12.5, 4, 1.6]]) stone(g, x, y, r);
    // Fellgestell
    g.lineStyle(1, 0x5a3d22, 1); g.moveTo(2, 0); g.lineTo(3, -16); g.moveTo(10, -2); g.lineTo(11, -18); g.moveTo(1.8, -15); g.lineTo(11.4, -17); g.lineStyle(0);
    g.beginFill(0x9c7650); g.drawPolygon([3.4, -14.5, 10.4, -16, 10.6, -6, 7, -4, 3.6, -5.5]); g.endFill();
    g.beginFill(0xb38c62); g.drawPolygon([3.4, -14.5, 6.6, -15.2, 6.6, -5, 3.6, -5.5]); g.endFill();
    // Korb
    g.beginFill(0x9a7440); g.drawPolygon([-4, -6, 2, -6, 1.2, 1, -3.2, 1]); g.endFill();
    g.lineStyle(0.4, 0x6a4a28, 1); for (let y = -5; y < 1; y += 1.4) { g.moveTo(-3.8, y); g.lineTo(1.8, y); } g.lineStyle(0);
    g.beginFill(0xb3263a); g.drawCircle(-2, -6.4, 0.9); g.drawCircle(0, -6.6, 0.9); g.endFill();
  },
  feuerstelle(g) {
    shadow(g, 0, 1, 13, 6, 0.12);
    g.beginFill(0x3a3330); g.drawEllipse(0, 0, 10, 5); g.endFill();
    g.beginFill(0x55504a); g.drawEllipse(0, 0.2, 7, 3.4); g.endFill();
    // Holz kreuz
    log(g, -5, 0.5, 9, 1.1, -0.1); log(g, -2, -2.4, 7, 1, 0.7);
    // Steinring (hinten zuerst)
    const n = 11;
    const ring = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; ring.push([Math.cos(a) * 10.5, Math.sin(a) * 5.2]); }
    ring.sort((a, b) => a[1] - b[1]);
    for (const [x, y] of ring) stone(g, x, y, 2.1 + ((x * 7) % 0.6), 0x8a8478);
  },
  laubhuette(g) {
    shadow(g, 2, 2, 22, 9, 0.18);
    // Rückwand (schräg) + Seitenflächen aus Ästen und Laub
    const L = [-18, 4], R = [16, -4], T1 = [-8, -20], T2 = [8, -24], B1 = [-4, 10], B2 = [20, 6];
    g.beginFill(0x2d2418); g.drawPolygon([...L, ...T1, ...T2, ...R, ...B2, ...B1]); g.endFill();
    // linke (beleuchtete) Dachfläche
    g.beginFill(0x7a6a3a); g.drawPolygon([...L, ...T1, ...T2, 12, 0, -2, 7]); g.endFill();
    // Laub darauf
    const rnd = seeded(77);
    for (let k = 0; k < 60; k++) {
      const u = rnd(), v = rnd();
      const x = L[0] + (T2[0] - L[0]) * u + (12 - L[0]) * v * 0.6, y = L[1] + (T1[1] - L[1]) * u * 1.05 + 3 * v;
      g.beginFill([0x6f8a3a, 0x8a7a3a, 0x5d7a32, 0x9a8448][k % 4]); g.drawEllipse(x, y + v * 2, 2.2, 1.2); g.endFill();
    }
    // Firstbalken und Stangen
    g.lineStyle(1.4, 0x5a3d22, 1); g.moveTo(T1[0] - 1, T1[1] + 1); g.lineTo(T2[0] + 1.5, T2[1] - 0.5);
    g.moveTo(T1[0], T1[1]); g.lineTo(-5, 9); g.moveTo(T2[0], T2[1]); g.lineTo(19, 5);
    g.lineStyle(0);
    // dunkler Eingang (vorne rechts)
    g.beginFill(0x1a140c); g.drawPolygon([T2[0], T2[1] + 4, 17, 4, 4, 8]); g.endFill();
    g.beginFill(0x4a3a24); g.drawPolygon([T2[0] + 0.5, T2[1] + 4, 13, 1.8, 10, 2]); g.endFill();
  },
  huette(g) {
    shadow(g, 3, 3, 24, 10, 0.2);
    const rx = 16, ry = 8, wallH = 12, roofH = 30;
    // Wand (Flechtwerk mit Lehm): vordere Hälfte sichtbar
    // Schattierung der Wand: rechts dunkler
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * Math.PI, a1 = ((i + 1) / 24) * Math.PI;
      const x0 = Math.cos(a0) * rx, y0 = Math.sin(a0) * ry, x1 = Math.cos(a1) * rx, y1 = Math.sin(a1) * ry;
      const lit = 0.75 + 0.5 * (Math.cos(a0 - Math.PI * 0.75) * 0.5 + 0.5);
      g.beginFill(shadeC(0x8f6e4a, lit)); g.drawPolygon([x0, y0, x1, y1, x1, y1 - wallH, x0, y0 - wallH]); g.endFill();
      if (i % 2 === 0) { g.lineStyle(0.35, 0x5a4028, 0.7); g.moveTo(x0, y0); g.lineTo(x0, y0 - wallH); g.lineStyle(0); }
    }
    // Flechtwerk-Linien
    g.lineStyle(0.35, 0x6a4c30, 0.8);
    for (let h = 3; h < wallH; h += 3) { const pts = isoEllipsePts(0, -h, rx, ry, 20, 0.05, Math.PI - 0.05); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); }
    g.lineStyle(0);
    // Tür
    g.beginFill(0x1e150c); g.drawPolygon([2, 7.8, 9, 6.2, 9, -4, 5.5, -7, 2, -3.5]); g.endFill();
    g.beginFill(0x9c7650); g.drawPolygon([2.2, 7.6, 4.4, 7.2, 4.4, -5.6, 2.2, -3.6]); g.endFill();
    // Strohdach: Kegel, Flächen nach Licht schattiert
    const rrx = rx + 4.5, rry = ry + 2.4, ry0 = -wallH + 1.5;
    for (let i = 0; i < 32; i++) {
      const a0 = (i / 32) * Math.PI * 2, a1 = ((i + 1) / 32) * Math.PI * 2;
      if (Math.sin((a0 + a1) / 2) < -0.2) continue;
      const lit = 0.72 + 0.55 * (Math.cos((a0 + a1) / 2 - Math.PI * 0.8) * 0.5 + 0.5);
      g.beginFill(shadeC(0xb08f4e, lit));
      g.drawPolygon([Math.cos(a0) * rrx, ry0 + Math.sin(a0) * rry, Math.cos(a1) * rrx, ry0 + Math.sin(a1) * rry, 0, -roofH]);
      g.endFill();
    }
    // Strohhalme
    const rnd = seeded(5);
    g.lineStyle(0.35, 0x7a6030, 0.8);
    for (let k = 0; k < 40; k++) { const a = rnd() * Math.PI; const t = 0.3 + rnd() * 0.7; const x = Math.cos(a) * rrx * t, y = -roofH + (ry0 + Math.sin(a) * rry + roofH) * t; g.moveTo(x, y); g.lineTo(x * 1.08, y + 2.2); }
    g.lineStyle(0);
    // Traufkante
    g.lineStyle(1, 0x8a6a34, 1); const e = isoEllipsePts(0, ry0, rrx, rry, 24, 0, Math.PI); g.moveTo(e[0], e[1]); for (let i = 2; i < e.length; i += 2) g.lineTo(e[i], e[i + 1]); g.lineStyle(0);
    // Rauchloch + Spitze
    g.beginFill(0x5a4a2a); g.drawEllipse(0, -roofH + 1.5, 2.2, 1.1); g.endFill();
    g.lineStyle(1, 0x5a3d22, 1); g.moveTo(-1.5, -roofH + 1); g.lineTo(-3, -roofH - 3); g.moveTo(1.5, -roofH + 1); g.lineTo(3, -roofH - 3); g.lineStyle(0);
  },
  vorratsgrube(g) {
    shadow(g, 0, 1, 15, 6, 0.12);
    g.beginFill(0x5a4630); g.drawEllipse(0, 0, 13, 6.5); g.endFill();
    g.beginFill(0x1e170f); g.drawEllipse(0, 0.5, 10, 4.8); g.endFill();
    // Deckel aus Planken, halb offen
    for (let k = 0; k < 4; k++) {
      g.beginFill(k % 2 ? 0x8a6238 : 0x9a6f40);
      g.drawPolygon([-9 + k * 3.2, -1.5 + k * 1.2, -6.4 + k * 3.2, -1.5 + k * 1.2 - 0.5, -2 + k * 3.2, 4 + k * 0.4, -4.6 + k * 3.2, 4.5 + k * 0.4]);
      g.endFill();
    }
    // Steinrand
    const ring = [];
    for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; ring.push([Math.cos(a) * 13, Math.sin(a) * 6.5]); }
    ring.sort((a, b) => a[1] - b[1]);
    for (const [x, y] of ring) if (y > -3 || Math.abs(x) > 6) stone(g, x, y, 1.9);
    // Körbe daneben
    g.beginFill(0x9a7440); g.drawPolygon([9, -6, 15, -6, 14, 0, 10, 0]); g.endFill();
    g.beginFill(0xd9b04a); g.drawEllipse(12, -6.3, 3, 1); g.endFill();
  },
  wassergestell(g) {
    shadow(g, 0, 1, 12, 5, 0.12);
    g.lineStyle(1.3, 0x5a3d22, 1);
    g.moveTo(-9, 2); g.lineTo(-8, -16); g.moveTo(9, -2); g.lineTo(10, -19); g.moveTo(-9, -15); g.lineTo(10.5, -18.5);
    g.lineStyle(0);
    for (const [x, y] of [[-5, -14], [0.5, -15], [6, -16]]) {
      g.lineStyle(0.5, 0x3a2a18, 1); g.moveTo(x, y); g.lineTo(x, y + 2); g.lineStyle(0);
      g.beginFill(0x6e4a2c); g.drawEllipse(x + 0.2, y + 6, 2.6, 4); g.endFill();
      g.beginFill(0x8f6642); g.drawEllipse(x - 0.6, y + 5, 1.2, 2.6); g.endFill();
    }
    // Tonkrug
    g.beginFill(0x9a5a38); g.drawEllipse(-2, 2, 3.6, 3); g.endFill();
    g.beginFill(0xb87048); g.drawEllipse(-2.8, 1, 1.6, 1.8); g.endFill();
    g.beginFill(0x7a4228); g.drawEllipse(-2, -1, 1.8, 0.7); g.endFill();
  },
  trockengestell(g) {
    shadow(g, 0, 1, 13, 5, 0.12);
    g.lineStyle(1.2, 0x5a3d22, 1);
    g.moveTo(-11, 3); g.lineTo(-8, -15); g.moveTo(-5, 3); g.lineTo(-8, -15);
    g.moveTo(8, -1); g.lineTo(11, -19); g.moveTo(14, -1); g.lineTo(11, -19);
    g.moveTo(-9, -14); g.lineTo(12, -18);
    g.moveTo(-9, -8); g.lineTo(12, -12);
    g.lineStyle(0);
    const rnd = seeded(9);
    for (let k = 0; k < 6; k++) {
      const x = -6 + k * 3.2, y = -13.5 - k * 0.65;
      g.beginFill(k % 3 === 2 ? 0x8a9aa6 : 0x9c3a2a); g.drawPolygon([x - 0.8, y, x + 0.8, y, x + 0.6, y + 4 + rnd() * 1.5, x - 0.6, y + 4]); g.endFill();
      const y2 = -7.5 - k * 0.65;
      g.beginFill(0x7a2e22); g.drawPolygon([x - 0.7, y2, x + 0.7, y2, x + 0.5, y2 + 3.5, x - 0.5, y2 + 3.2]); g.endFill();
    }
  },
  dornenhecke(g) {
    const rnd = seeded(31);
    // Bogen aus Dornenzweigen (vorne um das Lager)
    const pts = [];
    for (let i = 0; i <= 14; i++) { const a = Math.PI * 0.05 + (i / 14) * Math.PI * 0.9; pts.push([Math.cos(a) * 26, Math.sin(a) * 12 - 6]); }
    for (const [x, y] of pts) { g.beginFill(0x000000, 0.12); g.drawEllipse(x + 1.5, y + 1, 4, 1.6); g.endFill(); }
    for (const [x, y] of pts) {
      g.lineStyle(0.6, 0x4a3420, 1);
      for (let k = 0; k < 7; k++) { const a = -Math.PI * rnd(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 4.5, y + Math.sin(a) * 5); }
      g.lineStyle(0);
      g.beginFill(0x4a6a2a, 0.9); for (let k = 0; k < 4; k++) g.drawCircle(x + (rnd() - 0.5) * 6, y - rnd() * 4, 0.8); g.endFill();
      g.beginFill(0x8a2a2a); if (rnd() < 0.5) g.drawCircle(x + (rnd() - 0.5) * 4, y - rnd() * 3, 0.45); g.endFill();
    }
  },
  baustelle(g) {
    shadow(g, 0, 1, 16, 7, 0.08);
    g.beginFill(0x7a6446, 0.35); g.drawPolygon([0, -12, 22, 0, 0, 11, -22, 0]); g.endFill();
    g.lineStyle(0.5, 0xd8c8a0, 0.9); g.drawPolygon([0, -11, 20, 0, 0, 10, -20, 0]); g.lineStyle(0);
    for (const [x, y] of [[0, -11], [20, 0], [0, 10], [-20, 0]]) {
      g.lineStyle(1.2, 0x6a4a2a, 1); g.moveTo(x, y); g.lineTo(x, y - 6); g.lineStyle(0);
    }
    log(g, -8, 3, 8, 1.1, 0.3); log(g, -7, 1, 8, 1.1, 0.3);
    stone(g, 7, 3, 1.8); stone(g, 9, 4.5, 1.5);
  },
};
Object.assign(DRAW_B, DRAW_B2, DRAW_B3);
export const BUILDING_TYPES = Object.keys(DRAW_B);
export function buildingTextures(renderer) {
  const out = {};
  for (const [k, fn] of Object.entries(DRAW_B)) out[k] = bake(renderer, fn);
  return out;
}

/** Flammen-Frames (animiert) und Glut */
export function fireTextures(renderer) {
  const R = { x: -8, y: -20, width: 16, height: 22 };
  const frames = [];
  for (let f = 0; f < 6; f++) {
    frames.push(bake(renderer, (g) => {
      const rnd = seeded(900 + f);
      const tongue = (x, h, w, c) => { g.beginFill(c); g.drawPolygon([x - w, 0, x - w * 0.6, -h * 0.45, x + (rnd() - 0.5) * 2, -h, x + w * 0.6, -h * 0.5, x + w, 0]); g.endFill(); };
      tongue(-2.4, 8 + rnd() * 3, 2.4, 0xd9481c);
      tongue(2.2, 9 + rnd() * 3, 2.4, 0xd9481c);
      tongue(0, 12 + rnd() * 4, 3.4, 0xf07a22);
      tongue(-0.6, 8 + rnd() * 3, 2.2, 0xffb63a);
      tongue(0.4, 5 + rnd() * 2, 1.4, 0xffe9a0);
      g.beginFill(0xffd27a, 0.8); for (let k = 0; k < 3; k++) g.drawCircle((rnd() - 0.5) * 6, -12 - rnd() * 6, 0.45); g.endFill();
    }, R));
  }
  const ember = bake(renderer, (g) => {
    g.beginFill(0xb0301a, 0.9); g.drawEllipse(0, -0.5, 4, 1.6); g.endFill();
    g.beginFill(0xff7a2a, 0.9); g.drawCircle(-1, -0.8, 0.8); g.drawCircle(1.4, -0.4, 0.6); g.endFill();
  }, R);
  return { frames, ember };
}

/** Weiche runde Lichtquelle (für Feuerschein bei Nacht) */
export function glowTexture(size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const gr = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, 'rgba(255,190,110,1)');
  gr.addColorStop(0.25, 'rgba(255,150,70,0.55)');
  gr.addColorStop(0.6, 'rgba(255,110,40,0.16)');
  gr.addColorStop(1, 'rgba(255,90,30,0)');
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, size, size);
  return PIXI.Texture.from(c);
}

export function smokeTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d');
  const gr = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, 'rgba(200,200,200,0.55)');
  gr.addColorStop(1, 'rgba(200,200,200,0)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, 32, 32);
  return PIXI.Texture.from(c);
}

/** Regen- und Schnee-Texturen (kachelbar) */
export function weatherTextures() {
  const mk = (draw) => { const c = document.createElement('canvas'); c.width = c.height = 256; draw(c.getContext('2d')); return PIXI.Texture.from(c); };
  const rnd = seeded(4242);
  const rain = mk((ctx) => {
    ctx.strokeStyle = 'rgba(200,215,235,0.55)'; ctx.lineWidth = 1;
    for (let i = 0; i < 140; i++) { const x = rnd() * 256, y = rnd() * 256, l = 8 + rnd() * 10; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - l * 0.25, y + l); ctx.stroke(); }
  });
  const snow = mk((ctx) => {
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    for (let i = 0; i < 120; i++) { const x = rnd() * 256, y = rnd() * 256, r = 0.6 + rnd() * 1.6; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  });
  for (const t of [rain, snow]) t.baseTexture.wrapMode = PIXI.WRAP_MODES.REPEAT;
  return { rain, snow };
}
