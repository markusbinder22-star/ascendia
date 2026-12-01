// Prozedurale Weltgenerierung. Reine Datenfunktion, keine Grafik.
// Ergebnis: Kachel-Ebenen als Uint8Arrays (Höhe, Biom, Objekt, Flags).

import { createRng, hashSeed } from './rng.js';
import { createNoise2D, fbm } from './noise.js';

export const B = {
  DEEP: 0, OCEAN: 1, LAKE: 2, RIVER: 3, BEACH: 4, GRASS: 5, STEPPE: 6, FOREST: 7,
  TAIGA: 8, SWAMP: 9, DESERT: 10, SAVANNA: 11, TUNDRA: 12, MOUNTAIN: 13, SNOW: 14,
  JUNGLE: 15, HILLS: 16,
};
export const F = { NONE: 0, TREE: 1, PINE: 2, JUNGLE: 3, ROCK: 4, REED: 5, BUSH: 6, CACTUS: 7, ACACIA: 8 };
export const FLAG_RIVER = 1;
export const MAX_LEVEL = 14;
/** Feine Höhe -> Meter (für Anzeige). */
export const heightToMeters = (h) => Math.round((h / 255) * 2400 / 10) * 10;

export const WORLD_SIZES = { klein: 96, mittel: 128, gross: 192 };

const WATER_SHARE = 0.36; // Anteil Wasser an der Karte

export function generateWorld(seedText, size) {
  const seed = hashSeed(seedText);
  const W = size, H = size, N = W * H;
  const rng = createRng(seed);
  const nElev = createNoise2D(createRng(seed ^ 0xa1));
  const nRidge = createNoise2D(createRng(seed ^ 0xb2));
  const nMoist = createNoise2D(createRng(seed ^ 0xc3));
  const nTemp = createNoise2D(createRng(seed ^ 0xd4));

  const elev = new Float32Array(N);
  const moist = new Float32Array(N);
  const temp = new Float32Array(N);
  const scale = 1 / 42;

  // 1) Rohhöhe: Kontinent-Form + Rauschen + Gebirgsgrate
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const nx = x / W - 0.5, ny = y / H - 0.5;
      const d = Math.sqrt(nx * nx + ny * ny) * 2; // 0 Mitte, ~1.4 Ecke
      const base = fbm(nElev, x * scale, y * scale, 5);
      const ridge = 1 - Math.abs(fbm(nRidge, x * scale * 0.9 + 50, y * scale * 0.9, 4));
      let e = 0.55 * base + 0.45 * (ridge * ridge) - 0.2;
      e += 0.55 - 0.9 * d * d; // zu den Rändern hin Meer
      elev[i] = e;
    }
  }
  // auf [0,1] normieren
  normalize(elev);

  // 2) Meeresspiegel über Perzentil, damit jede Welt ähnlich viel Land hat
  const sorted = Float32Array.from(elev).sort();
  const sea = sorted[Math.floor(N * WATER_SHARE)];

  // 3) Distanz zum Meer (für Feuchtigkeit & Strände)
  const distWater = bfsDistance(W, H, (i) => elev[i] < sea, 12);

  // 4) Feuchtigkeit und Temperatur
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const m = (fbm(nMoist, x / 34 + 100, y / 34, 4) + 1) / 2;
      moist[i] = clamp01(m * 0.85 + (1 - distWater[i] / 12) * 0.3 - 0.08);
      const lat = y / (H - 1); // oben kalt, unten warm
      const t = (fbm(nTemp, x / 60, y / 60 + 200, 3) + 1) / 2;
      const height = Math.max(0, (elev[i] - sea) / (1 - sea));
      temp[i] = clamp01(0.32 + lat * 0.45 + (t - 0.5) * 0.5 - height * 0.5);
    }
  }

  // 5) Höhenstufen (ganzzahlig, für die Iso-Darstellung)
  const height = new Uint8Array(N); // grobe Stufen 0..14, nur für Biome & Flüsse
  for (let i = 0; i < N; i++) {
    if (elev[i] < sea) { height[i] = 0; continue; }
    const h = (elev[i] - sea) / (1 - sea); // 0..1
    height[i] = Math.min(MAX_LEVEL, 1 + Math.floor(Math.pow(h, 1.6) * (MAX_LEVEL - 0.01)));
  }

  const biome = new Uint8Array(N);
  const feature = new Uint8Array(N);
  const flags = new Uint8Array(N);

  // 6) Biome klassifizieren
  for (let i = 0; i < N; i++) {
    const h = height[i];
    if (h === 0) {
      biome[i] = (sea - elev[i]) > 0.08 ? B.DEEP : B.OCEAN;
      continue;
    }
    const m = moist[i], t = temp[i];
    if (h >= 12) { biome[i] = t < 0.26 ? B.SNOW : B.MOUNTAIN; continue; }
    if (h >= 8) { biome[i] = t < 0.12 ? B.SNOW : B.MOUNTAIN; continue; }
    if (h <= 1 && distWater[i] <= 1) { biome[i] = B.BEACH; continue; }
    if (t < 0.17) { biome[i] = m > 0.5 ? B.TAIGA : B.TUNDRA; continue; }
    if (h >= 6) { biome[i] = m > 0.55 ? (t < 0.45 ? B.TAIGA : B.FOREST) : B.HILLS; continue; }
    if (t > 0.72) {
      if (m < 0.3) biome[i] = B.DESERT;
      else if (m < 0.55) biome[i] = B.SAVANNA;
      else biome[i] = B.JUNGLE;
      continue;
    }
    if (m > 0.78 && h <= 3) { biome[i] = B.SWAMP; continue; }
    if (m > 0.55) biome[i] = t < 0.36 ? B.TAIGA : B.FOREST;
    else if (m > 0.32) biome[i] = B.GRASS;
    else biome[i] = t > 0.55 ? B.DESERT : B.STEPPE;
  }

  // 7) Flüsse: von Quellen im Bergland bergab bis zum Wasser
  carveRivers(W, H, elev, height, biome, flags, rng, sea);

  // 8) Objekte (Bäume, Felsen ...) je Biom
  const featureRules = {
    [B.FOREST]: [[F.TREE, 0.85]],
    [B.TAIGA]: [[F.PINE, 0.85]],
    [B.JUNGLE]: [[F.JUNGLE, 0.9]],
    [B.GRASS]: [[F.TREE, 0.06], [F.BUSH, 0.08]],
    [B.STEPPE]: [[F.BUSH, 0.1], [F.ROCK, 0.03]],
    [B.SAVANNA]: [[F.ACACIA, 0.12], [F.BUSH, 0.08]],
    [B.DESERT]: [[F.CACTUS, 0.05], [F.ROCK, 0.04]],
    [B.SWAMP]: [[F.REED, 0.55], [F.TREE, 0.1]],
    [B.TUNDRA]: [[F.ROCK, 0.08], [F.PINE, 0.04]],
    [B.HILLS]: [[F.ROCK, 0.12], [F.TREE, 0.1], [F.BUSH, 0.08]],
    [B.MOUNTAIN]: [[F.ROCK, 0.35]],
    [B.BEACH]: [[F.ROCK, 0.02]],
  };
  for (let i = 0; i < N; i++) {
    const rules = featureRules[biome[i]];
    if (!rules || flags[i] & FLAG_RIVER) continue;
    let r = rng();
    for (const [f, p] of rules) {
      if (r < p) { feature[i] = f; break; }
      r -= p;
    }
  }

  // Startpunkt: fruchtbares Land nahe Süßwasser, möglichst mittig
  const start = findStart(W, H, height, biome, flags);

  // 9) Feine Höhe 0..255 (0 = Meeresspiegel) für weiche Hänge in der Grafik
  const fine = fineHeights(W, H, elev, sea, height, biome, flags);

  return { w: W, h: H, seedText: String(seedText), height: fine, biome, feature, flags, start };
}

function carveRivers(W, H, elev, height, biome, flags, rng, sea) {
  const N = W * H;
  const candidates = [];
  for (let i = 0; i < N; i++) {
    if (height[i] >= 6 && height[i] <= 11 && biome[i] !== B.SNOW) candidates.push(i);
  }
  const riverCount = Math.round(W / 14);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let r = 0; r < riverCount && candidates.length; r++) {
    let cur = candidates[Math.floor(rng() * candidates.length)];
    const visited = new Set();
    let level = height[cur];
    for (let steps = 0; steps < W * 2; steps++) {
      visited.add(cur);
      if (height[cur] === 0) break; // Meer erreicht
      const cx = cur % W, cy = (cur / W) | 0;
      // niedrigster unbesuchter Nachbar (leichtes Rauschen gegen gerade Linien)
      let best = -1, bestE = Infinity;
      for (const [dx, dy] of dirs) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        if (visited.has(ni)) continue;
        const e = elev[ni] + rng() * 0.004;
        if (e < bestE) { bestE = e; best = ni; }
      }
      // Fluss-Kachel setzen; Höhe darf flussabwärts nie steigen
      level = Math.min(level, height[cur]);
      height[cur] = Math.max(1, level);
      if (biome[cur] !== B.LAKE) biome[cur] = B.RIVER;
      flags[cur] |= FLAG_RIVER;
      if (best < 0) break;
      if (flags[best] & FLAG_RIVER && height[best] > 0) {
        // in einen anderen Fluss gemündet
        break;
      }
      if (elev[best] > elev[cur] + 0.02 && height[best] > 0) {
        // Senke: kleiner See
        makeLake(W, H, cur, height, biome, flags, level);
        break;
      }
      cur = best;
    }
  }
}

function makeLake(W, H, center, height, biome, flags, level) {
  const cx = center % W, cy = (center / W) | 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = y * W + x;
      if (height[i] === 0) continue;
      if (Math.abs(dx) + Math.abs(dy) === 2 && ((x * 7 + y * 13) & 1)) continue;
      biome[i] = B.LAKE;
      height[i] = Math.max(1, Math.min(height[i], level));
      flags[i] |= FLAG_RIVER;
    }
  }
}

/** Kontinuierliche Höhe: geglättet, Flüsse und Seen leicht eingetieft. */
function fineHeights(W, H, elev, sea, level, biome, flags) {
  const N = W * H;
  const raw = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    if (level[i] === 0) continue;
    const h = Math.max(0, (elev[i] - sea) / (1 - sea));
    raw[i] = Math.pow(h, 1.35) * 250;
  }
  // eine Glättung über die Nachbarn (Meer bleibt 0)
  const out = new Uint8Array(N);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (level[i] === 0) continue;
      let sum = raw[i] * 2, n = 2;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        sum += raw[ny * W + nx]; n++;
      }
      let v = sum / n;
      if (flags[i] & FLAG_RIVER) v = Math.min(v, raw[i]) - (biome[i] === B.LAKE ? 4 : 6);
      out[i] = Math.max(1, Math.min(255, Math.round(v + 1)));
    }
  }
  return out;
}

function findStart(W, H, height, biome, flags) {
  let best = { x: W >> 1, y: H >> 1 }, bestScore = -Infinity;
  for (let y = 4; y < H - 4; y += 2) {
    for (let x = 4; x < W - 4; x += 2) {
      const i = y * W + x;
      if (height[i] === 0 || flags[i] & FLAG_RIVER) continue;
      if (![B.GRASS, B.FOREST, B.STEPPE, B.HILLS].includes(biome[i])) continue;
      let water = 0;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
        if (flags[(y + dy) * W + x + dx] & FLAG_RIVER) water = 1;
      }
      const dc = Math.hypot(x - W / 2, y - H / 2) / W;
      const score = water * 2 - dc * 3 + (biome[i] === B.GRASS ? 0.5 : 0);
      if (score > bestScore) { bestScore = score; best = { x, y }; }
    }
  }
  return best;
}

function bfsDistance(W, H, isSource, maxD) {
  const N = W * H;
  const dist = new Uint8Array(N).fill(maxD);
  const queue = new Int32Array(N);
  let qh = 0, qt = 0;
  for (let i = 0; i < N; i++) if (isSource(i)) { dist[i] = 0; queue[qt++] = i; }
  while (qh < qt) {
    const i = queue[qh++];
    const d = dist[i] + 1;
    if (d >= maxD) continue;
    const x = i % W, y = (i / W) | 0;
    if (x > 0 && dist[i - 1] > d) { dist[i - 1] = d; queue[qt++] = i - 1; }
    if (x < W - 1 && dist[i + 1] > d) { dist[i + 1] = d; queue[qt++] = i + 1; }
    if (y > 0 && dist[i - W] > d) { dist[i - W] = d; queue[qt++] = i - W; }
    if (y < H - 1 && dist[i + W] > d) { dist[i + W] = d; queue[qt++] = i + W; }
  }
  return dist;
}

function normalize(arr) {
  let mn = Infinity, mx = -Infinity;
  for (const v of arr) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const r = mx - mn || 1;
  for (let i = 0; i < arr.length; i++) arr[i] = (arr[i] - mn) / r;
}

function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
