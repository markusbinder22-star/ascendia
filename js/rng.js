// Deterministischer Zufall: gleiche Seed => gleiche Welt.

/** Wandelt beliebigen Text (oder Zahl) in eine 32-Bit-Seed um. */
export function hashSeed(input) {
  const s = String(input);
  let h = 2166136261 >>> 0; // FNV-1a
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32: schnell, klein, gut genug fürs Spiel. Liefert Zahlen in [0,1). */
export function createRng(seed) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.int = (min, max) => min + Math.floor(rng() * (max - min + 1));
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length)];
  return rng;
}

/** Stabiler Hash für Koordinaten (z. B. Farbvariation je Kachel), Ergebnis [0,1). */
export function hash2(x, y, salt = 0) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Zufällige, gut lesbare Seed für "Neue Welt". */
export function randomSeedText() {
  const silben = ['ka', 'lo', 'mi', 'ra', 'ten', 'vu', 'sel', 'dor', 'an', 'is', 'ru', 'bel', 'go', 'na', 'tir', 'el'];
  let s = '';
  for (let i = 0; i < 3; i++) s += silben[Math.floor(Math.random() * silben.length)];
  return s + '-' + Math.floor(Math.random() * 900 + 100);
}
