// Spiellogik Phase 1 (Einzelperson → Sippe → Stamm). Läuft im Worker, kennt keine Grafik.
// Alles hier ist reines JSON im Spielstand (state.game), plus die Kartenebenen der Welt.

import { B, F, FLAG_RIVER } from './worldgen.js';
import { PathFinder } from './path.js';
import { DAYS_PER_YEAR } from './state.js';
import * as V from './village.js';
import * as N from './nations.js';
import * as I from './industry.js';

export const STEP = 0.1; // Spielstunden pro Rechenschritt
const SEASON_TEMP = [12, 22, 9, -3];
const NIGHT_START = 21, NIGHT_END = 5.5;

let D = null;        // Spieldaten (phase1.json)
let BIOMES = null;   // Biome (biomes.json)
let pf = null;       // Wegfinder für die aktuelle Welt
let pfWorld = null;
let events = [];
let dirtyBuildings = false;
let tileChanges = [];

export function setData(data, biomes) { D = data; BIOMES = biomes; V.setVillageData(data); N.setNationData(data); I.setIndustryData(data); }
export function markBuildingsDirty() { dirtyBuildings = true; }

const rnd = Math.random;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function finder(state) {
  if (pfWorld !== state.world) { pf = new PathFinder(state.world, BIOMES); pfWorld = state.world; }
  return pf;
}

// ---------- Schwierigkeit ----------
export const DIFFS = ['leicht', 'normal', 'schwer'];
export function DF(s) { return D.difficulty[s.game?.diff] ?? D.difficulty.normal; }

// ---------- Zeit ----------
export const absHours = (t) => ((t.year - 1) * DAYS_PER_YEAR + t.day) * 24 + (t.hour ?? 8);
export const seasonIdx = (t) => Math.floor((t.day % DAYS_PER_YEAR) / 30);
export const isNight = (h) => h >= NIGHT_START || h < NIGHT_END;

// ---------- Kartenhilfen ----------
const W_ = (s) => s.world.w;
function tileIdx(s, x, y) { return Math.round(y) * s.world.w + Math.round(x); }
function inMap(s, x, y) { return x >= 0 && y >= 0 && x < s.world.w && y < s.world.h; }
function biomeAt(s, i) { return s.world.biome[i]; }
const isFresh = (b) => b === B.RIVER || b === B.LAKE;
const isWaterB = (b) => b === B.DEEP || b === B.OCEAN || b === B.LAKE || b === B.RIVER;
function isLand(s, i) { const b = s.world.biome[i]; return b !== B.DEEP && b !== B.OCEAN && b !== B.LAKE; }
function isTreeF(f) { return f === F.TREE || f === F.PINE || f === F.JUNGLE || f === F.ACACIA; }

/** Breitensuche ab (x,y) nach einer Kachel, die test(i) erfüllt; liefert Index oder -1. */
function nearest(s, x, y, maxR, test) {
  const W = s.world.w, H = s.world.h;
  const sx = Math.round(x), sy = Math.round(y);
  for (let r = 0; r <= maxR; r++) {
    let best = -1, bd = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = sx + dx, ty = sy + dy;
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) continue;
        const i = ty * W + tx;
        if (!test(i)) continue;
        const d = dx * dx + dy * dy + rnd() * 0.5;
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Begehbare Nachbarkachel neben i (für Arbeit am Wasser oder an Gebäuden). */
function standNear(s, i, from) {
  const W = s.world.w;
  const x = i % W, y = (i / W) | 0;
  const P = finder(s);
  if (P.passable(i) && !isWaterB(biomeAt(s, i))) return i;
  let best = -1, bd = Infinity;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (!inMap(s, nx, ny)) continue;
    const ni = ny * W + nx;
    if (!P.passable(ni) || isWaterB(biomeAt(s, ni))) continue;
    const d = from ? Math.hypot(nx - from.x, ny - from.y) : 0;
    if (d < bd) { bd = d; best = ni; }
  }
  return best;
}

// ---------- Ressourcen auf Kacheln ----------
// Wie viel eine Kachel maximal hergibt; was entnommen wurde, steht in g.res[i].
function capOf(s, i, res) {
  const f = s.world.feature[i], b = biomeAt(s, i);
  switch (res) {
    case 'nahrung':
      if (f === F.BUSH) return 8;
      if (f === F.TREE || f === F.JUNGLE) return 4;
      if (f === F.ACACIA || f === F.CACTUS) return 2;
      if (f === F.REED) return 2;
      return 0;
    case 'holz': return isTreeF(f) ? 12 : f === F.BUSH ? 3 : 0;
    case 'stein':
      if (f === F.ROCK) return 10;
      if (b === B.MOUNTAIN || b === B.HILLS) return 999;
      return 0;
    case 'fasern':
      if (f === F.REED) return 10;
      if (b === B.GRASS || b === B.STEPPE || b === B.SAVANNA || b === B.SWAMP) return f ? 0 : 5;
      return 0;
    case 'kraeuter':
      if (f === F.BUSH) return 2;
      if (!f && (b === B.FOREST || b === B.SWAMP || b === B.JUNGLE || b === B.TAIGA)) return 3;
      if (!f && (b === B.GRASS || b === B.HILLS)) return 1.5;
      return 0;
    case 'wasser': return isFresh(b) ? 999 : 0;
    case 'fischen': return isWaterB(b) && b !== B.DEEP ? 999 : 0;
    default: return 0;
  }
}
function taken(g, i, res) { return g.res[i]?.[res] ?? 0; }
function available(s, i, res) { return capOf(s, i, res) - taken(s.game, i, res); }
function take(s, i, res, amt) {
  const g = s.game;
  const r = (g.res[i] ??= {});
  r[res] = (r[res] ?? 0) + amt;
  r.t = absHours(s.time);
  // erschöpfte Bäume/Felsen/Büsche verschwinden von der Karte
  if (available(s, i, res) <= 0.01) {
    const f = s.world.feature[i];
    if ((res === 'holz' && (isTreeF(f) || f === F.BUSH)) || (res === 'stein' && f === F.ROCK)) {
      setFeature(s, i, 0);
      if (isTreeF(f) || f === F.BUSH) g.regrow.push({ i, f, at: absHours(s.time) + 24 * 120 });
      delete g.res[i];
    }
  }
}
export function setFeature(s, i, f) {
  s.world.feature[i] = f;
  tileChanges.push([i, f]);
}

/** Tägliches Nachwachsen: Beeren/Fasern regenerieren, gefällte Bäume wachsen nach einem Jahr wieder. */
function regrowDaily(s) {
  const g = s.game;
  const season = seasonIdx(s.time);
  const rate = season === 3 ? 0 : season === 0 ? 0.08 : 0.06;
  for (const k of Object.keys(g.res)) {
    const r = g.res[k];
    for (const res of ['nahrung', 'fasern', 'kraeuter']) {
      if (r[res]) { r[res] = Math.max(0, r[res] - capOf(s, +k, res) * rate - 0.2); if (r[res] < 0.01) delete r[res]; }
    }
    if (Object.keys(r).length <= 1) delete g.res[k];
  }
  const now = absHours(s.time);
  const keep = [];
  for (const rg of g.regrow) {
    if (now >= rg.at) {
      const occupied = g.buildings.some((b) => tileIdx(s, b.x, b.y) === rg.i);
      if (!occupied && !s.world.feature[rg.i]) setFeature(s, rg.i, rg.f);
    } else keep.push(rg);
  }
  g.regrow = keep;
}

// ---------- Neues Spiel / Laden ----------
export function setupGame(s) {
  const w = s.world;
  s.time.hour ??= 8;
  if (s.game) { s.game.diff ??= 'normal'; V.ensureVillage(s); for (const p of s.game.people) if (p.name === 'Fremde/r') p.name = pickName(s); ensureExplored(s); N.ensure(s); I.ensure(s); return; }
  const diff = DIFFS.includes(s.settings?.diff) ? s.settings.diff : 'normal';
  const st = w.start;
  const camp = { x: st.x, y: st.y };
  const g = {
    nextId: 1,
    camp,
    diff,
    stock: { nahrung: 0, wasser: 0, holz: 0, stein: 0, fasern: 0, felle: 0, ...D.difficulty[diff].start },
    people: [], animals: [], buildings: [],
    res: {}, regrow: [],
    weather: { kind: 'klar', until: 0 },
    attract: { total: 0, parts: {} },
    nextWanderer: 24 * 4,
    stammDays: 0,
    tipsSeen: {},
    log: [],
    stats: { joined: 0, left: 0, rejected: 0 },
  };
  s.game = g;
  // Lagerplatz freiräumen (Bäume und Felsen um den Startpunkt)
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const x = camp.x + dx, y = camp.y + dy;
    if (!inMap(s, x, y)) continue;
    const i = y * w.w + x, f = w.feature[i];
    if (f && ((!dx && !dy) || f === F.ROCK || isTreeF(f))) setFeature(s, i, 0);
  }
  g.buildings.push({ id: g.nextId++, type: 'lagerplatz', x: camp.x, y: camp.y, done: true, progress: 0 });
  plantStartBushes(s, D.difficulty[diff].bushes);
  const p = newPerson(s, camp.x + 1, camp.y, true);
  p.job = 'frei';
  g.people.push(p);
  V.ensureVillage(s);
  ensureExplored(s);
  spawnAnimals(s, true);
  N.ensure(s);
  I.ensure(s);
  updateAttract(s);
  tileChanges = [];
  dirtyBuildings = true;
  pushEvent('tip', 'Willkommen! Du bist allein. Klicke auf einen Busch, Baum oder Fluss und wähle eine Tätigkeit. Baue bald eine Feuerstelle.');
}

/** Sorgt dafür, dass in Lagernähe genug Beerenbüsche stehen (leichter Einstieg). */
function plantStartBushes(s, want) {
  const w = s.world, c = s.game.camp, P = finder(s);
  let have = 0;
  const free = [];
  for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
    const x = c.x + dx, y = c.y + dy, d = Math.hypot(dx, dy);
    if (!inMap(s, x, y) || d > 6) continue;
    const i = y * w.w + x;
    if (w.feature[i] === F.BUSH) have++;
    else if (!w.feature[i] && d >= 2.5 && P.passable(i) && !isWaterB(biomeAt(s, i))) free.push(i);
  }
  for (let k = have; k < want && free.length; k++) {
    const j = Math.floor(rnd() * free.length);
    setFeature(s, free[j], F.BUSH);
    free.splice(j, 1);
  }
}

function pickName(s) {
  const g = s.game;
  const used = new Set(g.people.map((p) => p.name));
  const free = D.names.filter((n) => !used.has(n));
  let name = free.length ? free[Math.floor(rnd() * free.length)] : null;
  for (let k = 0; !name && k < 200; k++) { // Namensliste erschöpft: aus Silben bauen
    const A = ['Ka', 'Le', 'Mo', 'Ri', 'Sa', 'Tu', 'Wen', 'Fa', 'Gor', 'Hel', 'Ina', 'Jo', 'Lu', 'Ner', 'Ola', 'Pia', 'Ras', 'Til', 'Ul', 'Ves'];
    const B = ['ra', 'no', 'lin', 'da', 'mir', 'ko', 'ta', 'rin', 'el', 'ma', 'dor', 'li', 'ven', 'sa', 'ru', 'nik'];
    const c = A[Math.floor(rnd() * A.length)] + B[Math.floor(rnd() * B.length)];
    if (!used.has(c)) name = c;
  }
  name ??= 'Fremde/r';
  return name;
}
export function newPerson(s, x, y, player) {
  const g = s.game;
  const name = pickName(s);
  return {
    id: g.nextId++, name, player: !!player, status: 'member',
    x, y, dir: 1, anim: 'idle', act: 'Ruht',
    needs: { hunger: 80, thirst: 80, warmth: 90, energy: 90 },
    health: 100, mood: 70, lowMood: 0,
    job: 'auto', pref: null, task: null, path: null, carry: null,
    skill: V.makeSkills(),
    edu: 0,
    age: 16 + Math.floor(rnd() * 22),
    look: { skin: Math.floor(rnd() * 4), hair: Math.floor(rnd() * 5), cloth: Math.floor(rnd() * 4) },
  };
}

const ANIMAL_BIOMES = {
  hase: [B.GRASS, B.STEPPE, B.SAVANNA, B.FOREST, B.HILLS, B.TUNDRA],
  hirsch: [B.FOREST, B.GRASS, B.TAIGA, B.HILLS],
  wildschwein: [B.FOREST, B.JUNGLE, B.SWAMP, B.TAIGA],
};
function animalCap(s) { return Math.round((s.world.w * s.world.h) / 260); }

function spawnAnimals(s, initial) {
  const g = s.game, w = s.world;
  const cap = animalCap(s);
  const want = initial ? cap : Math.min(cap - g.animals.length, 2);
  for (let k = 0; k < want; k++) {
    for (let tries = 0; tries < 40; tries++) {
      const x = Math.floor(rnd() * w.w), y = Math.floor(rnd() * w.h);
      const i = y * w.w + x;
      const b = w.biome[i];
      const kinds = Object.keys(ANIMAL_BIOMES).filter((kk) => ANIMAL_BIOMES[kk].includes(b));
      if (!kinds.length) continue;
      if (!initial && Math.hypot(x - g.camp.x, y - g.camp.y) < 14) continue;
      if (initial && Math.hypot(x - g.camp.x, y - g.camp.y) < 5) continue;
      // Hasen häufiger
      const kind = kinds.includes('hase') && rnd() < 0.45 ? 'hase' : kinds[Math.floor(rnd() * kinds.length)];
      g.animals.push({ id: g.nextId++, kind, x, y, dir: 1, anim: 'idle', tx: x, ty: y, wait: rnd() * 4, flee: 0 });
      break;
    }
  }
}

// ---------- Hauptschleife ----------
/** Rechnet `hours` Spielstunden. Liefert Ereignisse für die Oberfläche. */
export function advance(s, hours) {
  const g = s.game;
  let steps = Math.round(hours / STEP);
  while (steps-- > 0) {
    const prevDay = s.time.day, prevHour = s.time.hour;
    s.time.hour += STEP;
    if (s.time.hour >= 24) {
      s.time.hour -= 24;
      s.time.day += 1;
      if (s.time.day >= DAYS_PER_YEAR) { s.time.day = 0; s.time.year += 1; pushEvent('yearEnd'); }
      daily(s);
      if (s.time.day % 10 === 0) pushEvent('autosave');
    }
    if (Math.floor(prevHour) !== Math.floor(s.time.hour)) hourly(s);
    for (const p of g.people) if (p.status !== 'gone') updatePerson(s, p, STEP);
    for (const a of g.animals) updateAnimal(s, a, STEP * D.balance.actionSpeed);
    N.step(s, STEP * D.balance.actionSpeed);
    g.people = g.people.filter((p) => p.status !== 'gone');
    g.animals = g.animals.filter((a) => !a.dead);
    void prevDay;
  }
}

export function takeEvents() {
  const e = events; events = [];
  return e;
}
export function takeTileChanges() { const t = tileChanges; tileChanges = []; return t; }
let fogChanges = [];
export function takeFogChanges() { const t = fogChanges; fogChanges = []; return t; }

// ---------- Erkundung: unbekanntes Land liegt im Nebel ----------
const SIGHT = { einzelperson: 6, sippe: 7, stamm: 8, dorf: 9, stadt: 10, land: 12, imperium: 13, planetar: 14, superintelligenz: 14 };
export function reveal(s, x, y, r) {
  const w = s.world, ex = w.explored;
  if (!ex) return 0;
  let n = 0;
  const r2 = r * r, cx = Math.round(x), cy = Math.round(y);
  for (let dy = -r; dy <= r; dy++) {
    const yy = cy + dy;
    if (yy < 0 || yy >= w.h) continue;
    for (let dx = -r; dx <= r; dx++) {
      const xx = cx + dx;
      if (xx < 0 || xx >= w.w || dx * dx + dy * dy > r2) continue;
      const i = yy * w.w + xx;
      if (!ex[i]) { ex[i] = 1; fogChanges.push(i); n++; }
    }
  }
  return n;
}
function ensureExplored(s) {
  const w = s.world, g = s.game;
  if (w.explored && w.explored.length === w.w * w.h) return;
  w.explored = new Uint8Array(w.w * w.h);
  const R = (D.village?.campRadius?.[s.stage] ?? 10) + 8;
  reveal(s, g.camp.x, g.camp.y, R);
  for (const p of g.people) reveal(s, p.x, p.y, 8);
  for (const b of g.buildings) reveal(s, b.x, b.y, 5);
  fogChanges = [];
}
/** Kundschafter: zum nächsten unbekannten Landstück in Lagernähe gehen */
function startScout(s, p) {
  const g = s.game, w = s.world, ex = w.explored;
  let best = null, bd = Infinity;
  for (let k = 0; k < 60; k++) {
    const a = rnd() * Math.PI * 2, r = 8 + rnd() * 50;
    const x = Math.round(g.camp.x + Math.cos(a) * r), y = Math.round(g.camp.y + Math.sin(a) * r);
    if (!inMap(s, x, y)) continue;
    const i = y * w.w + x;
    if (ex?.[i] || isWaterB(biomeAt(s, i)) || biomeAt(s, i) === B.MOUNTAIN || biomeAt(s, i) === B.SNOW) continue;
    const d = Math.hypot(x - g.camp.x, y - g.camp.y) + Math.hypot(x - p.x, y - p.y) * 0.3;
    if (d < bd) { bd = d; best = { x, y }; }
  }
  if (!best) { p.act = 'Kein unbekanntes Land in Reichweite'; p.task = { k: 'idle', until: absHours(s.time) + 2 }; return; }
  p.path = pathTo(s, p, best.x, best.y);
  if (!p.path.length) { p.task = { k: 'idle', until: absHours(s.time) + 0.5 }; return; }
  p.task = { k: 'idle', until: absHours(s.time) + 10, scout: true, job: 'erkunden' };
  p.act = `Erkundet Richtung ${dirName(best.x - g.camp.x, best.y - g.camp.y)}`;
}
// ---------- Erkundungsfahrten übers Meer (Hafen) ----------
export const EXPEDITION_COST = { nahrung: 25, werkzeug: 2 };
function startExpedition(s) {
  const g = s.game, w = s.world;
  const port = g.buildings.find((b) => b.done && b.type === 'hafen');
  if (!port) return 'Dafür braucht ihr einen fertigen Hafen.';
  if (g.expedition) return 'Das Schiff ist schon unterwegs.';
  for (const [k, v] of Object.entries(EXPEDITION_COST)) if ((g.stock[k] ?? 0) < v) return `Für die Fahrt fehlt ${D.resources[k].name} (${v} nötig).`;
  // Ziel: unbekannte Küste möglichst weit weg
  let best = null, bs = -1;
  for (let k = 0; k < 400; k++) {
    const x = Math.floor(rnd() * w.w), y = Math.floor(rnd() * w.h), i = y * w.w + x;
    if (isWaterB(biomeAt(s, i)) || w.explored?.[i]) continue;
    if (nearest(s, x, y, 2, (j) => isWaterB(biomeAt(s, j)) && biomeAt(s, j) !== B.RIVER) < 0) continue;
    const d = Math.hypot(x - port.x, y - port.y);
    const sc = Math.min(d, 70) + rnd() * 15;
    if (sc > bs) { bs = sc; best = { x, y }; }
  }
  if (!best) return 'Es gibt keine unbekannten Küsten mehr. Die Welt ist erkundet!';
  for (const [k, v] of Object.entries(EXPEDITION_COST)) g.stock[k] -= v;
  const days = 2 + Math.min(3, Math.round(Math.hypot(best.x - port.x, best.y - port.y) / 30));
  g.expedition = { x: best.x, y: best.y, until: absHours(s.time) + days * 24, dir: dirName(best.x - port.x, best.y - port.y) };
  pushEvent('toast', `Das Schiff sticht in See Richtung ${g.expedition.dir}. Es ist etwa ${days} Tage unterwegs.`);
  dirtyBuildings = true;
  return null;
}
function expeditionHourly(s) {
  const g = s.game, e = g.expedition;
  if (!e || absHours(s.time) < e.until) return;
  g.expedition = null;
  const n = reveal(s, e.x, e.y, 15);
  const loot = { felle: 4 + Math.floor(rnd() * 8), kraeuter: 4 + Math.floor(rnd() * 10), holz: 10 + Math.floor(rnd() * 15) };
  if (rnd() < 0.5) loot.stein = 8 + Math.floor(rnd() * 10);
  const cap = capacity(s);
  for (const [k, v] of Object.entries(loot)) g.stock[k] = Math.min((cap[k] ?? 999) + v, (g.stock[k] ?? 0) + v);
  const found = N.foundNear(s, e.x, e.y, 18);
  pushEvent('expedition', `Das Schiff ist zurück! Es hat im ${e.dir} ${n > 40 ? 'neues Land' : 'eine kleine Küste'} entdeckt und bringt ${Object.entries(loot).map(([k, v]) => `${v} ${D.resources[k].name}`).join(', ')} mit.${found.length ? ` Dort leben Menschen: ${found.join(', ')}!` : ''}`);
  dirtyBuildings = true;
}
function exploreHourly(s) {
  expeditionHourly(s);
  if (Math.floor(s.time.hour) === 6 || s.game.fogNear == null) { // Anteil unerforschtes Land in 50 Feldern ums Lager (für Späher)
    const g = s.game, ex = s.world.explored; let u = 0, all = 0;
    for (let k = 0; k < 80; k++) { const a = k * 2.399, r = 10 + (k % 10) * 4, x = Math.round(g.camp.x + Math.cos(a) * r), y = Math.round(g.camp.y + Math.sin(a) * r); if (!inMap(s, x, y) || !isLand(s, y * s.world.w + x)) continue; all++; if (ex && !ex[y * s.world.w + x]) u++; }
    g.fogNear = all ? u / all : 0;
  }
  const r = SIGHT[s.stage] ?? 9;
  for (const p of s.game.people) if (p.status === 'member') reveal(s, p.x, p.y, r);
}
export function takeBuildingsDirty() { const d = dirtyBuildings; dirtyBuildings = false; return d; }
export function pushEvent(k, text, extra) { events.push({ k, text, ...extra }); }

function hourly(s) {
  const g = s.game;
  const h = Math.floor(s.time.hour);
  predatorsHourly(s, h);
  exploreHourly(s);
  // Feuer: verbraucht nachts und bei Kälte Holz aus dem Vorrat
  const T = temperature(s, g.camp.x, g.camp.y);
  for (const b of g.buildings) {
    if (b.type !== 'feuerstelle' || !b.done) continue;
    const want = isNight(s.time.hour) || T < 10 || hasNearbyPeopleAwakeCold(s, b);
    if (g.weather.kind === 'sturm' && b.burning && rnd() < 0.15) {
      b.burning = false; b.outUntil = absHours(s.time) + 3; dirtyBuildings = true;
      pushEvent('toast', 'Der Sturm hat das Feuer ausgeblasen.');
      continue;
    }
    if (b.outUntil && absHours(s.time) < b.outUntil) continue;
    if (want) {
      b.fuel = (b.fuel ?? 0) - 1;
      if (b.fuel < 0) {
        if (g.stock.holz >= 1) { g.stock.holz -= 1; b.fuel += 1 / D.balance.fireWoodPerHour; }
        else { b.fuel = 0; if (b.burning) { b.burning = false; dirtyBuildings = true; pushEvent('tip', 'Das Feuer ist aus: kein Holz mehr im Vorrat.', { key: 'nowood' }); } continue; }
      }
      if (!b.burning) { b.burning = true; dirtyBuildings = true; }
    } else if (b.burning) { b.burning = false; dirtyBuildings = true; }
  }
  // Wölfe/Füchse nachts: ohne Feuer und Hecke verschwindet manchmal Nahrung
  if (isNight(s.time.hour) && g.stock.nahrung > 3) {
    const safety = g.attract.parts.sicherheit ?? 0;
    const guards = g.people.filter((p) => p.task?.k === 'patrol').length;
    if (rnd() < 0.012 * DF(s).fox * (1 - safety / 20) / (1 + guards)) {
      const lost = Math.min(g.stock.nahrung, 2 + Math.floor(rnd() * 4));
      g.stock.nahrung -= lost;
      pushEvent('toast', `Ein Fuchs hat nachts ${lost} Nahrung gestohlen. Feuer und Dornenhecke schützen.`);
    }
  }
  updateAttract(s);
  V.hourly(s);
  N.hourly(s);
  I.hourly(s);
  if (h >= 7 && h <= 17) maybeWanderer(s);
  if (h % 3 === 0) tips(s);
}

function hasNearbyPeopleAwakeCold(s, b) {
  return s.game.people.some((p) => p.task?.k === 'warm' && dist(p, b) < 3);
}

function daily(s) {
  const g = s.game;
  regrowDaily(s);
  // Verderb
  const pit = g.buildings.some((b) => b.done && b.type === 'vorratsgrube');
  const dry = g.buildings.some((b) => b.done && b.type === 'trockengestell');
  let spoil = D.balance.foodSpoilPerDay * DF(s).spoil * (pit ? 0.35 : 1) * (dry ? 0.5 : 1) * (seasonIdx(s.time) === 1 ? 1.4 : seasonIdx(s.time) === 3 ? 0.5 : 1);
  if (g.stock.nahrung > 0) g.stock.nahrung = Math.max(0, g.stock.nahrung - Math.max(0.2, g.stock.nahrung * spoil));
  clampStock(s);
  // Wetter
  const se = seasonIdx(s.time);
  const r = rnd();
  const old = g.weather.kind;
  if (se === 3) g.weather.kind = r < 0.3 ? 'schnee' : r < 0.38 ? 'sturm' : r < 0.55 ? 'wolken' : 'klar';
  else g.weather.kind = r < 0.2 ? 'regen' : r < 0.25 ? 'sturm' : r < 0.42 ? 'wolken' : 'klar';
  if (g.weather.kind !== 'sturm' && g.weather.kind !== 'schnee' && rnd() < I.stormExtra(s)) g.weather.kind = 'sturm';
  if (g.weather.kind !== old && (g.weather.kind === 'sturm')) pushEvent('toast', 'Ein Unwetter zieht auf: Schutz und Feuer sind jetzt wichtig.');
  if (seasonIdx(s.time) === 2 && s.time.day % 30 === 15) pushEvent('tip', 'Der Winter kommt in 15 Tagen. Lege Holz und Nahrung auf Vorrat, im Winter wächst kaum etwas.', { key: 'winter' });
  if (s.time.day % 30 === 0) pushEvent('season', null);
  // Tiere nachwachsen
  if (g.animals.filter((a) => !a.pred).length < animalCap(s)) spawnAnimals(s, false);
  V.daily(s);
  N.daily(s);
  I.daily(s);
  // Stufen
  checkStage(s);
}

// ---------- Temperatur und Wetter ----------
function biomeTempOffset(b) {
  switch (b) {
    case B.TUNDRA: case B.TAIGA: return -6;
    case B.SNOW: return -12;
    case B.MOUNTAIN: return -5;
    case B.DESERT: case B.SAVANNA: return 9;
    case B.JUNGLE: return 10;
    default: return 0;
  }
}
export function temperature(s, x, y) {
  const g = s.game, t = s.time;
  const i = tileIdx(s, clamp(x, 0, s.world.w - 1), clamp(y, 0, s.world.h - 1));
  // weicher Übergang zwischen Jahreszeiten
  const d = (t.day % DAYS_PER_YEAR) / 30;
  const a = Math.floor(d) % 4, b = (a + 1) % 4, f = Math.max(0, (d % 1) - 0.5) * 2;
  let T = SEASON_TEMP[a] * (1 - f) + SEASON_TEMP[b] * f;
  T += biomeTempOffset(s.world.biome[i]);
  T -= (s.world.height[i] / 255) * 8;
  const h = t.hour;
  T += -5 * Math.cos(((h - 3) / 24) * Math.PI * 2) - 1; // kältester Punkt gegen 3 Uhr
  const wk = g.weather.kind;
  if (wk === 'regen') T -= 3; else if (wk === 'sturm') T -= 6; else if (wk === 'schnee') T -= 4; else if (wk === 'wolken') T -= 1;
  return T;
}

// ---------- Lager, Vorrat, Gebäude ----------
export function capacity(s) {
  const cap = V.addBaseCaps({ nahrung: 0, wasser: 0, holz: 999, stein: 999, fasern: 999, felle: 999 });
  for (const b of s.game.buildings) {
    if (!b.done) continue;
    const st = D.buildings[b.type]?.storage;
    if (st) for (const [k, v] of Object.entries(st)) cap[k] += v;
  }
  // Jedes weitere Werkstatt-Gebäude bringt eigenen Lagerplatz für seine Waren mit
  const prodN = {};
  for (const b of s.game.buildings) {
    const pr = b.done && D.buildings[b.type]?.prod;
    if (!pr) continue;
    for (const k of new Set(pr.flatMap((r) => Object.keys(r.out)))) prodN[k] = (prodN[k] ?? 0) + 1;
  }
  for (const [k, n] of Object.entries(prodN)) {
    const base = D.resources[k]?.base ?? 999;
    if (n > 1 && base > 0 && base < 999) cap[k] += base * (n - 1);
  }
  return cap;
}
function clampStock(s) {
  const cap = capacity(s), st = s.game.stock;
  for (const k of Object.keys(st)) st[k] = clamp(st[k], 0, cap[k] ?? 999);
}
export function members(s) { return s.game.people.filter((p) => p.status === 'member'); }
export function beds(s) {
  let n = 0;
  for (const b of s.game.buildings) if (b.done) n += D.buildings[b.type]?.beds ?? 0;
  return n;
}
function burningFires(s) { return s.game.buildings.filter((b) => b.type === 'feuerstelle' && b.done && b.burning); }
function fires(s) { return s.game.buildings.filter((b) => b.type === 'feuerstelle' && b.done); }
function dropPoints(s) { return s.game.buildings.filter((b) => b.done && (b.type === 'lagerplatz' || D.buildings[b.type]?.dropoff)); }
function freshNearCamp(s) {
  const g = s.game;
  if (g.buildings.some((b) => b.done && D.buildings[b.type]?.well)) return true;
  return nearest(s, g.camp.x, g.camp.y, 6, (i) => isFresh(biomeAt(s, i))) >= 0;
}

export function foodDays(s) {
  const n = Math.max(1, members(s).length);
  return V.edibleUnits(s) / (n * (24 * D.balance.hungerPerHour) / D.balance.foodPerMeal);
}
function waterDays(s) {
  const n = Math.max(1, members(s).length);
  return s.game.stock.wasser / (n * (24 * D.balance.thirstPerHour) / D.balance.waterPerDrink);
}

function updateAttract(s) {
  const g = s.game;
  const n = Math.max(1, members(s).length);
  const parts = {};
  parts.nahrung = clamp((foodDays(s) / 7) * 20, 0, 20);
  parts.wasser = freshNearCamp(s) ? 20 : clamp((waterDays(s) / 3) * 20, 0, 20);
  parts.unterkunft = clamp((beds(s) / (n + 1)) * 20, 0, 20);
  const hedge = g.buildings.reduce((a, b) => a + (b.done && D.buildings[b.type]?.guard ? (b.seg ? D.buildings[b.type].guard : 2) : 0), 0);
  parts.sicherheit = clamp((fires(s).length ? 7 : 0) + Math.min(n, 4) * 1.5 + Math.min(11, hedge * 2.4), 0, 20);
  const fr = fires(s);
  parts.feuer = fr.length ? clamp(10 + Math.min(10, g.stock.holz / 1.2), 0, 20) : 0;
  V.attractExtra(s, parts);
  const nParts = Object.keys(parts).length;
  const total = Object.values(parts).reduce((a, b) => a + b, 0) * 5 / nParts;
  g.attract = { total: Math.round(total), parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 10) / 10])) };
}

// ---------- Wanderer ----------
function maybeWanderer(s) {
  const g = s.game;
  if (g.people.some((p) => p.status === 'wanderer')) return;
  const now = absHours(s.time);
  if (now < g.nextWanderer) return;
  const min = (D.balance.wandererMinAttract + DF(s).attract);
  if (g.attract.total < min) {
    g.nextWanderer = now + 24;
    return;
  }
  // je attraktiver, desto häufiger
  const gapDays = (3 + rnd() * 4) * (60 / Math.max(40, g.attract.total)) / (1 + members(s).length / 20);
  g.nextWanderer = now + gapDays * 24;
  const grp = V.wandererGroup(s);
  // Startpunkt in 16–26 Feldern Entfernung, begehbar und erreichbar
  const P = finder(s);
  for (let tries = 0; tries < 30; tries++) {
    const ang = rnd() * Math.PI * 2, r = 16 + rnd() * 10;
    const x = Math.round(g.camp.x + Math.cos(ang) * r), y = Math.round(g.camp.y + Math.sin(ang) * r);
    if (!inMap(s, x, y)) continue;
    const i = y * s.world.w + x;
    if (!P.passable(i) || isWaterB(biomeAt(s, i))) continue;
    const path = P.find(x, y, g.camp.x, g.camp.y);
    if (!path) continue;
    const names = [];
    let first = null;
    for (let k = 0; k < grp.size; k++) {
      const p = newPerson(s, x, y, false);
      p.status = 'wanderer';
      p.job = 'auto';
      p.needs = { hunger: 45 + rnd() * 20, thirst: 50 + rnd() * 20, warmth: 70, energy: 60 };
      p.task = { k: 'arrive', grp: first?.id ?? null };
      p.path = path.slice();
      p.act = 'Kommt näher';
      if (grp.kind === 'familie' && k === grp.size - 1 && grp.size >= 3) { p.child = true; p.age = 4 + Math.floor(rnd() * 6); p.born = absHours(s.time) - 24 * 60; p.job = 'frei'; }
      if (grp.kind === 'handwerker' && !k) p.skill.handwerk = +(1.15 + rnd() * 0.3).toFixed(2);
      if (grp.kind === 'gelehrter' && !k) p.edu = 40 + Math.floor(rnd() * 30);
      if (grp.kind === 'haendler' && !k) p.coins = 30 + Math.floor(rnd() * 30);
      first ??= p;
      names.push(p.name);
      g.people.push(p);
    }
    const label = { familie: grp.size > 1 ? 'Eine Familie' : 'Ein Wanderer', handwerker: 'Handwerker', haendler: 'Ein Händler', gelehrter: 'Eine Gelehrte / ein Gelehrter', wanderer: '' }[grp.kind];
    pushEvent('wanderer', grp.size > 1 || grp.kind !== 'wanderer' ? `${label} (${names.join(', ')}) ${grp.size > 1 ? 'ziehen' : 'zieht'} auf euer Lager zu.` : `${names[0]} wandert auf dein Lager zu.`, { pid: first.id });
    return;
  }
}

function evaluateWanderer(s, p) {
  const g = s.game;
  const n = members(s).length + 1;
  const needFood = n * 3 * (24 * D.balance.hungerPerHour) / D.balance.foodPerMeal;
  const reasons = [];
  if (g.stock.nahrung < needFood) reasons.push(`zu wenig Nahrung (braucht ${Math.ceil(needFood)} für 3 Tage, ihr habt ${Math.floor(g.stock.nahrung)})`);
  if (!freshNearCamp(s) && g.stock.wasser < n * 2) reasons.push('kein Wasser in der Nähe und zu wenig Vorrat');
  if (seasonIdx(s.time) === 3 && beds(s) < n) reasons.push('im Winter ohne Schlafplatz');
  if (V.stageAt(s, 'stamm') && g.sat.total < 35) reasons.push(`die Leute hier wirken unzufrieden (Zufriedenheit ${g.sat.total})`);
  if (!reasons.length) {
    p.status = 'member';
    p.task = null; p.path = null;
    g.stats.joined++;
    V.newcomerCoins(s, p);
    pushEvent('joined', `${p.name} bleibt und gehört jetzt zu euch.`, { pid: p.id });
    checkStage(s);
  } else {
    g.stats.rejected++;
    leave(s, p, `${p.name} zieht weiter: ${reasons.join(', ')}.`, 'rejected');
  }
}

function leave(s, p, text, kind = 'left') {
  const g = s.game;
  p.status = 'leaving';
  p.task = { k: 'leave' };
  p.carry = null;
  p.act = 'Zieht weiter';
  const P = finder(s);
  for (let tries = 0; tries < 20; tries++) {
    const ang = rnd() * Math.PI * 2, r = 20 + rnd() * 8;
    const x = Math.round(g.camp.x + Math.cos(ang) * r), y = Math.round(g.camp.y + Math.sin(ang) * r);
    if (!inMap(s, x, y)) continue;
    const path = P.find(Math.round(p.x), Math.round(p.y), x, y);
    if (path) { p.path = path; break; }
  }
  if (!p.path) p.status = 'gone';
  pushEvent(kind, text, { pid: p.id });
}

// ---------- Stufen ----------
function checkStage(s) {
  const before = s.stage;
  checkStageInner(s);
  if (s.stage !== before) modernize(s);
}
/** Modernisierungs-Welle: beim Aufstieg bauen sich alle Bauten auf den Stand der neuen Stufe um
 *  (Hecke → Palisade → Mauer, Hütte → Lehmhaus → Fachwerk), kostenlos. Die Oberfläche zeigt das als Welle vom Lager aus. */
export function modernize(s) {
  const g = s.game;
  let n = 0;
  for (const b of g.buildings) {
    if (!b.done) continue;
    for (let k = 0; k < 3; k++) {
      const to = D.buildings[b.type]?.upgrade;
      if (!to || !D.buildings[to] || V.lockReason(s, to)) break;
      b.type = to; b.from = null; b.progress = D.buildings[to].work ?? 0; b.unpaid = false;
      if (D.buildings[to].line) b.seg = 1;
      n++;
    }
  }
  N.relevel(s);
  dirtyBuildings = true;
  updateAttract(s);
  pushEvent('wave', n ? `Die Welle des Fortschritts zieht über euer Land: ${n} Bauten werden auf den neuen Stand gebracht.` : null, { x: g.camp.x, y: g.camp.y, n });
}
function checkStageInner(s) {
  const g = s.game;
  const n = members(s).length;
  if (s.stage === 'einzelperson' && n >= 2) {
    s.stage = 'sippe';
    pushEvent('stage', 'Ihr seid jetzt eine Sippe! Teilt die Arbeit auf: einer jagt, einer sammelt Holz.', { stage: 'sippe' });
  }
  if (s.stage === 'sippe') {
    const ms = members(s);
    const ok = n >= D.balance.stammPeople && foodDays(s) >= 2 && ms.every((p) => avgNeeds(p) >= 40);
    if (ok) g.stammDays++; else g.stammDays = 0;
    if (g.stammDays >= D.balance.stammDays) {
      s.stage = 'stamm';
      pushEvent('stage', `Aus deiner Sippe ist ein Stamm geworden: ${n} Menschen, dauerhaft versorgt. Jetzt geht es Richtung Dorf: Ackerbau entdecken, Felder anlegen, einen Versammlungsplatz bauen.`, { stage: 'stamm' });
    }
    return;
  }
  V.stageCheck(s);
}

/** Ziel für die nächste Stufe – ab Einzelperson, für Anzeige (Fortschritt links und Überblick → Ziel) */
export function stageGoal(s) {
  const g = s.game;
  const n = members(s).length;
  if (s.stage === 'einzelperson') {
    const min = D.balance.wandererMinAttract + DF(s).attract;
    const needFood = Math.ceil(2 * 3 * (24 * D.balance.hungerPerHour) / D.balance.foodPerMeal);
    const winter = seasonIdx(s.time) === 3;
    const out = [
      { label: `Attraktivität ${min}, dann kommen Wanderer`, have: `${g.attract.total}`, ok: g.attract.total >= min, how: 'Feuer, Unterkunft, Vorräte und Wasser heben sie (oben auf „Attraktivität“ klicken)' },
      { label: `Nahrung für 3 Tage zu zweit (${needFood})`, have: `${Math.floor(g.stock.nahrung ?? 0)}`, ok: (g.stock.nahrung ?? 0) >= needFood, how: 'Sammeln, Jagen, Fischen. Sonst zieht der Wanderer weiter' },
      { label: 'Wasser in der Nähe oder Vorrat', ok: freshNearCamp(s) || (g.stock.wasser ?? 0) >= 4 },
      { label: winter ? 'Im Winter: Schlafplatz für 2' : 'Schlafplatz für 2 (erst im Winter Pflicht)', have: `${beds(s)}`, ok: !winter || beds(s) >= 2, how: 'Laubhütte bauen' },
      { label: 'Ein Wanderer bleibt bei dir', have: `${n} von 2 Menschen`, ok: n >= 2 },
    ];
    return { key: 'sippe', reqs: out };
  }
  if (s.stage === 'sippe') {
    const ms = members(s);
    const fed = ms.filter((p) => avgNeeds(p) >= 40).length;
    const fd = foodDays(s);
    return { key: 'stamm', reqs: [
      { label: `${D.balance.stammPeople} Menschen`, have: `${n}`, ok: n >= D.balance.stammPeople, how: 'Attraktivität hoch halten, dann kommen weitere Wanderer' },
      { label: 'Nahrung für 2 Tage auf Vorrat', have: `${Math.floor(fd * 10) / 10} Tage`, ok: fd >= 2 },
      { label: 'Alle gut versorgt (Hunger, Durst, Wärme, Kraft)', have: `${fed} von ${ms.length}`, ok: fed === ms.length },
      { label: `${D.balance.stammDays} Tage am Stück so halten`, have: `${g.stammDays} Tage`, ok: g.stammDays >= D.balance.stammDays },
    ] };
  }
  const nx = V.nextStage(s);
  return nx ? { key: nx, reqs: V.reqStatus(s, nx) } : null;
}

// ---------- Personen ----------
function avgNeeds(p) { const n = p.needs; return (n.hunger + n.thirst + n.warmth + n.energy) / 4; }

function updatePerson(s, p, dt) {
  const g = s.game;
  const B_ = D.balance;
  const n = p.needs;
  const T = temperature(s, p.x, p.y);
  const sleeping = p.task?.k === 'sleep' && p.task.asleep;
  const working = p.anim === 'work';
  // Bedürfnisse
  const df = DF(s);
  n.hunger -= B_.hungerPerHour * dt * (working ? 1.15 : 1) * df.needs;
  n.thirst -= B_.thirstPerHour * dt * (T > 26 ? 1.5 : 1) * (sleeping ? 0.6 : 1) * df.needs;
  if (sleeping) n.energy += (p.task.bed ? 13 : 8) * dt;
  else n.energy -= (working ? B_.energyPerHourWork : 2.2) * dt;
  // Wärme
  const nearFire = burningFires(s).some((f) => dist(p, f) < 2.6);
  if (nearFire) n.warmth += 12 * dt;
  else if (T >= 12) n.warmth += 3 * dt;
  else {
    let loss = (12 - T) * 0.2;
    if (p.anim === 'walk' || p.anim === 'work') loss *= 0.6; // Bewegung hält warm
    if (sleeping) loss *= p.task.bed ? 1 - (p.task.shelter ?? 0.5) : 0.75;
    if ((g.stock.kleidung ?? 0) >= members(s).length * 0.5 && g.stock.kleidung >= 1) loss *= 0.5;
    else if (g.stock.felle >= members(s).length && g.stock.felle > 0) loss *= 0.6;
    if (g.weather.kind === 'regen' || g.weather.kind === 'sturm' || g.weather.kind === 'schnee') loss *= sleeping && p.task.bed ? 1 : 1.3;
    n.warmth -= loss * dt * df.cold;
  }
  for (const k of ['hunger', 'thirst', 'warmth', 'energy']) n[k] = clamp(n[k], 0, 100);

  // Essen und Trinken aus dem Vorrat (Wasserschlauch, Proviant) – passiert nebenbei
  const isMember = p.status === 'member';
  if (n.hunger < 55) {
    const cooked = fires(s).length ? 1.25 : 1;
    const fv = isMember ? V.eatFromStock(s, p) : 0;
    if (fv) n.hunger += B_.foodPerMeal * cooked * fv;
    else if (p.carry?.res === 'nahrung' && p.carry.amt >= 1) { p.carry.amt -= 1; n.hunger += B_.foodPerMeal; }
  }
  if (n.thirst < 60) {
    const here = tileIdx(s, p.x, p.y);
    if (nearest(s, p.x, p.y, 1, (i) => isFresh(biomeAt(s, i))) >= 0 || isFresh(biomeAt(s, here))) n.thirst = 100;
    else if (isMember && g.buildings.some((b) => b.done && D.buildings[b.type]?.well && dist(p, b) < 14)) n.thirst = 100;
    else if (isMember && g.stock.wasser >= 1) { g.stock.wasser -= 1; V.usedRes(s, 'wasser', 1); n.thirst += B_.waterPerDrink; }
    else if (p.carry?.res === 'wasser' && p.carry.amt >= 1) { p.carry.amt -= 1; n.thirst += B_.waterPerDrink; }
  }
  n.hunger = Math.min(100, n.hunger); n.thirst = Math.min(100, n.thirst);

  // Gesundheit
  let zero = 0;
  for (const k of ['hunger', 'thirst', 'warmth', 'energy']) if (n[k] <= 0) zero++;
  if (zero) p.health -= 2 * zero * dt;
  else if (Math.min(n.hunger, n.thirst, n.warmth, n.energy) > 35) p.health += 1 * dt;
  if (p.sick && !zero) p.health -= 1 * dt; // keine Erholung während der Krankheit
  p.health = clamp(p.health, 0, 100);
  if (p.sick && V.sickTick(s, p, dt)) return;
  const vm = V.personMood(s, p, avgNeeds(p));
  p.mood = vm ?? Math.round(clamp(avgNeeds(p) * 0.6 + g.attract.total * 0.25 + p.health * 0.15, 0, 100));

  if (p.health <= 0) { collapse(s, p); return; }
  if (g.econ && isMember) V.payWages(s, p, dt);

  // Unzufriedene ziehen weiter (nicht du selbst)
  if (isMember && !p.player && !p.child) {
    if (p.mood < 28) p.lowMood += dt; else p.lowMood = Math.max(0, p.lowMood - dt * 0.5);
    if (p.lowMood > 72) { leave(s, p, `${p.name} ist unzufrieden und verlässt euch.`); g.stats.left++; return; }
  }

  think(s, p, T);
  act(s, p, dt * B_.actionSpeed);
}

function collapse(s, p) {
  const g = s.game;
  if (p.player) {
    p.health = 30;
    p.needs.hunger = Math.max(p.needs.hunger, 35);
    p.needs.thirst = Math.max(p.needs.thirst, 40);
    p.needs.warmth = Math.max(p.needs.warmth, 40);
    p.task = { k: 'sleep', asleep: true, until: absHours(s.time) + 10, forced: true };
    p.path = null;
    p.carry = null;
    pushEvent('collapse', 'Du bist vor Erschöpfung zusammengebrochen und hast dich mühsam erholt. Achte auf Essen, Wasser und Wärme.');
  } else if (p.status === 'member') {
    g.stats.left++;
    p.health = 25;
    leave(s, p, `${p.name} ist entkräftet und zieht weg, um zu überleben.`);
  } else {
    p.status = 'gone';
  }
}

/** Entscheidet, was eine Person als Nächstes tut, wenn sie gerade nichts Dringendes macht. */
function think(s, p, T) {
  const g = s.game;
  const n = p.needs;
  const k = p.task?.k;
  if (p.status === 'wanderer' || p.status === 'leaving') return;
  const night = isNight(s.time.hour);
  if (k === 'sleep' || k === 'drink' || k === 'march') return;
  if (k === 'warm' && !night && n.energy >= 12) return;
  // Schlafen
  const ordered = (p.orderUntil ?? 0) > absHours(s.time) && n.energy >= 12;
  if ((night && k !== 'deliver' && !ordered) || n.energy < 12) {
    if (n.energy < 12 && p.orderUntil && k && k !== 'deliver') { p.orderUntil = 0; pushEvent('toast', `${p.player ? 'Du bist' : p.name + ' ist'} zu erschöpft und ${p.player ? 'musst' : 'muss'} erst schlafen.`); }
    if (p.carry && p.carry.amt > 0 && k !== 'deliver' && dropPoints(s).some((d) => dist(p, d) < 12)) { startDeliver(s, p); return; }
    startSleep(s, p);
    return;
  }
  // Wärmen
  if (n.warmth < 28 && T < 14) {
    const f = (g.stock.holz >= 1 ? nearestOf(p, fires(s)) : null) ?? nearestOf(p, burningFires(s));
    if (f) { const sp = spotAround(s, f, p, 1, 1.8); p.task = { k: 'warm', id: f.id, until: absHours(s.time) + 3 }; p.path = pathTo(s, p, sp.x, sp.y); p.act = 'Wärmt sich am Feuer'; return; }
    const hut = nearestOf(p, g.buildings.filter((b) => b.done && D.buildings[b.type]?.shelter));
    if (hut) { p.task = { k: 'warm', id: hut.id, hut: D.buildings[hut.type].shelter, until: absHours(s.time) + 3 }; p.path = pathTo(s, p, hut.x, hut.y + 1); p.act = 'Wärmt sich in der Hütte'; return; }
  }
  // Trinken, wenn kein Vorrat
  if (n.thirst < 25 && g.stock.wasser < 1 && !(p.carry?.res === 'wasser' && p.carry.amt >= 1)) {
    const wi = nearest(s, p.x, p.y, 40, (i) => isFresh(biomeAt(s, i)));
    if (wi >= 0) {
      const st = standNear(s, wi, p);
      if (st >= 0) { p.task = { k: 'drink' }; p.path = pathTo(s, p, st % W_(s), (st / W_(s)) | 0); p.act = 'Geht trinken'; return; }
    }
  }
  if (k) return; // beschäftigt
  // Krank: im Bett oder am Feuer ausruhen
  if (p.sick) {
    startSleep(s, p);
    p.task.until = absHours(s.time) + 4;
    p.act = `Krank (${D.village.disease.kinds[p.sick.k]?.name ?? 'krank'})${p.sick.treated ? ', versorgt' : ''}`;
    return;
  }
  // Kinder spielen in Lagernähe
  if (p.child) { idle(s, p); p.act = 'Spielt'; return; }
  // Arbeit
  let job = p.job;
  if (job !== 'auto' && job !== 'frei' && V.jobLocked(s, job)) job = 'auto';
  if (job === 'auto') job = chooseAutoJob(s, p);
  if (job === 'frei') {
    // „Nur auf Befehl“ heißt trotzdem: sich selbst versorgen, wenn nichts mehr da ist
    if (n.hunger < 35 && g.stock.nahrung < 1) {
      const fishable = nearest(s, p.x, p.y, 6, (i) => capOf(s, i, 'fischen') > 0) >= 0;
      startJob(s, p, seasonIdx(s.time) === 3 && fishable ? 'fischen' : 'sammeln');
      if (p.task) { p.act = 'Sucht sich etwas zu essen'; return; }
    }
    idle(s, p);
    return;
  }
  startJob(s, p, job);
}

export function nearestOf(p, list) {
  let best = null, bd = Infinity;
  for (const b of list) { const d = dist(p, b); if (d < bd) { bd = d; best = b; } }
  return best;
}

export function pathTo(s, p, x, y) {
  const P = finder(s);
  let ti = tileIdx(s, clamp(x, 0, s.world.w - 1), clamp(y, 0, s.world.h - 1));
  if (!P.passable(ti) || isWaterB(biomeAt(s, ti)) && biomeAt(s, ti) !== B.RIVER) { const st = standNear(s, ti, p); if (st >= 0) ti = st; }
  const tx = ti % W_(s), ty = (ti / W_(s)) | 0;
  return P.find(Math.round(p.x), Math.round(p.y), tx, ty) ?? [];
}

const JOB_RES = { sammeln: 'nahrung', holz: 'holz', stein: 'stein', fasern: 'fasern', wasser: 'wasser', fischen: 'fischen', kraeuter: 'kraeuter' };

function chooseAutoJob(s, p) {
  const g = s.game;
  const others = {};
  for (const q of members(s)) {
    if (q === p) continue;
    const j = q.task?.job ?? (q.job !== 'auto' ? q.job : null);
    if (j) others[j] = (others[j] ?? 0) + 1;
  }
  const fd = foodDays(s);
  const sc = {};
  const sites = openSites(s);
  sc.bauen = sites.length ? 6 + Math.min(sites.length, 8) : 0;
  const season = seasonIdx(s.time);
  // Im Herbst für den Winter vorsorgen: Lager möglichst voll
  const capFood = capacity(s).nahrung;
  const fill = g.stock.nahrung / Math.max(1, capFood);
  let food = fd < 2 ? 9 : fd < 5 ? 6 : fd < 10 ? 3 : 1;
  if (season === 2 && fill < 0.9) food = Math.max(food, 5);
  const animalsNear = g.animals.some((a) => !a.pred && Math.hypot(a.x - g.camp.x, a.y - g.camp.y) < 22);
  sc.sammeln = food * (season === 3 ? 0.3 : 1);
  const needHides = g.stock.felle < 3 && g.buildings.some((b) => b.type === 'laubhuette') ? 1 : 0;
  sc.jagen = animalsNear ? (food * 0.8 + needHides) * Math.pow(0.6, p.huntFails ?? 0) : 0;
  sc.fischen = nearest(s, g.camp.x, g.camp.y, 10, (i) => capOf(s, i, 'fischen') > 0) >= 0 ? food * (season === 3 ? 0.8 : 0.5) : 0;
  sc.wasser = freshNearCamp(s) ? 0 : waterDays(s) < 2 ? 8 : waterDays(s) < 4 ? 3 : 0.5;
  const wood = g.stock.holz;
  sc.holz = wood < 5 ? 5 : wood < 15 ? 3 : wood < 30 ? 1.5 : 0.3;
  if (season === 2 || season === 3) sc.holz *= 1.5;
  if (season === 2 && wood < 40) sc.holz = Math.max(sc.holz, 3);
  sc.fasern = g.stock.fasern < 6 ? 2.5 : g.stock.fasern < 15 ? 1 : 0.2;
  sc.stein = g.stock.stein < 6 ? 2.2 : g.stock.stein < 15 ? 0.8 : 0.1;
  // Ohne Feuerstelle zuerst Material dafür
  if (!g.buildings.some((b) => b.type === 'feuerstelle')) {
    if (g.stock.stein < 4) sc.stein = Math.max(sc.stein, 6);
    if (g.stock.holz < 5) sc.holz = Math.max(sc.holz, 6);
  }
  if (V.stageAt(s, 'stamm')) {
    const fw = V.fieldsNeedingWork(s).length;
    if (!V.jobLocked(s, 'feld')) sc.feld = fw ? 4 + Math.min(6, fw * 1.5) : 0;
    const shops = V.craftDemand(s, 'handwerk', p);
    sc.handwerk = shops ? 2.4 + shops * 0.8 : 0;
    const sickN = members(s).filter((q) => q.sick).length;
    if (!V.jobLocked(s, 'heilen') && g.buildings.some((b) => b.done && b.type === 'heiler')) sc.heilen = (sickN ? 5 : 0) + ((g.stock.medizin ?? 0) < 3 ? 1.5 : 0);
    const atWar = (g.nations ?? []).some((n) => n.rel === 'war');
    for (const [j, type, v] of [['forschen', V.STUDY.forschen, 3], ['lehren', 'schule', 3], ['wache', 'wache', 1.8], ['krieger', 'kaserne', atWar ? 4 : 0.9]]) {
      if (!V.jobLocked(s, j) && V.freeSlots(s, type, p) > 0) sc[j] = v * (j === 'forschen' && !g.research?.cur ? 0.6 : 1);
    }
    if (!V.jobLocked(s, 'erkunden') && (g.fogNear ?? 0) > 0.15 && !members(s).some((q) => q !== p && q.task?.job === 'erkunden')) sc.erkunden = 0.8;
    const needHerbs = g.buildings.some((b) => b.done && b.type === 'heiler') || !g.techs?.heilkunde;
    sc.kraeuter = needHerbs && (g.stock.kraeuter ?? 0) < 8 ? 1.2 : 0.1;
    if (g.econ) {
      // Preise lenken: knappe (teure) Güter locken mehr Leute an
      const pr = (r) => V.price(s, r) / (D.economy.base[r] ?? 1);
      for (const [j, r] of Object.entries({ sammeln: 'nahrung', holz: 'holz', stein: 'stein', fasern: 'fasern', fischen: 'nahrung', kraeuter: 'kraeuter' })) if (sc[j]) sc[j] *= 0.6 + 0.4 * pr(r);
    }
  }
  let best = 'sammeln', bv = -1;
  for (const [j, v] of Object.entries(sc)) {
    // Naturell: was jemand gut kann, macht er/sie lieber
    const val = v * Math.pow(V.skillOf(p, j), 1.6) / (1 + (others[j] ?? 0) * 1.4);
    if (val > bv) { bv = val; best = j; }
  }
  return best;
}

export function startJobRaw(s, p, job) { return startJob(s, p, job); }
function startJob(s, p, job) {
  const g = s.game;
  // Andere Ladung zuerst abliefern
  if (p.carry && p.carry.amt > 0 && (JOB_RES[job] !== p.carry.res || job === 'bauen' || job === 'jagen')) { startDeliver(s, p); return; }
  if (job !== 'bauen') { (p.jobs ??= []).push(job); if (p.jobs.length > 8) p.jobs.shift(); }
  if (job === 'erkunden') { startScout(s, p); return; }
  if (V.lazyCheck(s, p, job)) return;
  if (V.startJobV(s, p, job)) return;
  if (job === 'bauen') {
    const sites = openSites(s);
    if (p.pref?.site && !sites.some((b) => b.id === p.pref.site)) nextQueued(s, p, sites);
    const site = p.pref?.site ? sites.find((b) => b.id === p.pref.site) ?? nearestOf(p, sites) : nearestOf(p, sites);
    if (!site) {
      if (g.buildings.some((b) => !b.done && b.unpaid) && !p.waitMsg) { p.waitMsg = true; pushEvent('toast', `Baustelle wartet auf Material: ${matList(s)}.`); } if (p.pref?.site) p.pref = null; if (p.after) { p.job = p.after; p.after = null; } else if (p.job === 'bauen') idle(s, p); return; }
    p.task = { k: 'build', id: site.id, job };
    const sp = spotAround(s, site, p, 1, 1.5);
    p.path = pathTo(s, p, sp.x, sp.y);
    p.act = `Baut ${D.buildings[site.type].name}`;
    return;
  }
  if (job === 'jagen') {
    const from = p.pref ?? g.camp;
    let best = null, bd = Infinity;
    for (const a of g.animals) {
      if (a.pred) continue;
      const d = Math.hypot(a.x - from.x, a.y - from.y) + Math.hypot(a.x - p.x, a.y - p.y) * 0.5;
      if (d < bd && Math.hypot(a.x - g.camp.x, a.y - g.camp.y) < 30 && !p.badA?.includes(a.id) && !g.people.some((q) => q !== p && q.task?.aid === a.id)) { bd = d; best = a; }
    }
    if (!best) { p.act = 'Kein Wild in der Nähe'; idle(s, p); return; }
    p.task = { k: 'hunt', aid: best.id, job, since: absHours(s.time), tries: 0 };
    p.path = pathTo(s, p, best.x, best.y);
    p.act = `Jagt ${D.animals[best.kind].name}`;
    return;
  }
  const res = JOB_RES[job];
  if (!res) { idle(s, p); return; }
  const from = p.pref ?? (dist(p, g.camp) < 14 ? p : g.camp);
  const claimed = new Set(g.people.filter((q) => q !== p && q.task?.tile != null).map((q) => q.task.tile));
  const ti = nearest(s, from.x, from.y, 28, (i) => !claimed.has(i) && available(s, i, res) >= 1 && (res !== 'nahrung' || seasonIdx(s.time) !== 3 || s.world.feature[i] !== F.BUSH || true));
  if (ti < 0) {
    p.act = `Nichts mehr zu finden (${D.jobs[job].name})`;
    p.pref = null;
    idle(s, p);
    if (p.player) pushEvent('tip', `In der Nähe gibt es nichts mehr für „${D.jobs[job].name}“. Such dir ein anderes Feld.`, { key: 'none-' + job });
    return;
  }
  const st = standNear(s, ti, p);
  if (st < 0) { p.pref = null; idle(s, p); return; }
  p.task = { k: 'gather', tile: ti, res, job, stand: st };
  p.path = finder(s).find(Math.round(p.x), Math.round(p.y), st % W_(s), (st / W_(s)) | 0) ?? [];
  p.act = `${D.jobs[job].name}`;
}

/** Freier Platz rund um ein Gebäude/Feuer (kein Wasser, kein anderes Gebäude). */
export function spotAround(s, c, p, rMin = 1.2, rMax = 2) {
  const P = finder(s);
  const g = s.game;
  for (let tries = 0; tries < 14; tries++) {
    const a = rnd() * Math.PI * 2, r = rMin + rnd() * (rMax - rMin);
    const x = Math.round(c.x + Math.cos(a) * r), y = Math.round(c.y + Math.sin(a) * r);
    if (!inMap(s, x, y) || (x === c.x && y === c.y)) continue;
    const i = y * s.world.w + x;
    if (!P.passable(i) || isWaterB(biomeAt(s, i))) continue;
    if (g.buildings.some((b) => b.x === x && b.y === y)) continue;
    return { x, y };
  }
  return { x: c.x + 1, y: c.y };
}

export function idle(s, p) {
  const g = s.game;
  const spots = fires(s).concat(g.buildings.filter((b) => b.done && (b.type === 'versammlungsplatz' || (b.type === 'taverne' && s.time.hour >= 17))));
  const f = (g.fest?.until > absHours(s.time) ? spots.find((b) => b.type === 'versammlungsplatz') : null) ?? nearestOf(p, spots) ?? g.camp;
  const d = dist(p, f);
  const now = absHours(s.time);
  const onBuilding = g.buildings.some((b) => b.x === Math.round(p.x) && b.y === Math.round(p.y));
  if (d > 2.4 || d < 0.9 || onBuilding) {
    const sp = spotAround(s, f, p);
    p.task = { k: 'idle', until: now + 1.5 + rnd() * 2, sit: true, fx: f.x, fy: f.y };
    p.path = finder(s).find(Math.round(p.x), Math.round(p.y), sp.x, sp.y) ?? [];
  } else {
    p.task = { k: 'idle', until: now + 1 + rnd() * 2, sit: true, fx: f.x, fy: f.y };
    p.path = null;
  }
  p.act = p.job === 'frei' ? 'Wartet auf Befehle' : 'Ruht am Feuer';
}

export function startDeliver(s, p) {
  const d = nearestOf(p, dropPoints(s)) ?? s.game.camp;
  p.task = { k: 'deliver', id: d.id };
  const sp = spotAround(s, d, p, 1, 1.5);
  p.path = pathTo(s, p, sp.x, sp.y);
  p.act = 'Bringt Vorrat ins Lager';
}

export function startSleep(s, p) {
  const g = s.game;
  // freier Schlafplatz in einer Hütte?
  const used = {};
  for (const q of g.people) if (q !== p && q.task?.k === 'sleep' && q.task.bed) used[q.task.bed] = (used[q.task.bed] ?? 0) + 1;
  let bed = null;
  const huts = g.buildings.filter((b) => b.done && D.buildings[b.type]?.beds).sort((a, b) => (D.buildings[b.type].shelter ?? 0) - (D.buildings[a.type].shelter ?? 0));
  for (const h of huts) if ((used[h.id] ?? 0) < D.buildings[h.type].beds) { bed = h; break; }
  const target = bed ?? nearestOf(p, fires(s)) ?? g.camp;
  const cold = g.coldHouses && bed && D.buildings[bed.type].shelter >= 0.85 ? 0.65 : 1;
  p.task = { k: 'sleep', bed: bed?.id ?? null, shelter: bed ? D.buildings[bed.type].shelter * cold : 0, asleep: false };
  const sp = bed ? { x: bed.x, y: bed.y + 1 } : spotAround(s, target, p, 1.2, 2.2);
  p.path = pathTo(s, p, sp.x, sp.y);
  p.act = bed ? `Geht schlafen (${D.buildings[bed.type].name})` : 'Schläft unter freiem Himmel';
}

/** Bewegung entlang des Pfads. true = angekommen. */
export function move(s, p, dt, speedMul = 1) {
  if (!p.path || !p.path.length) return true;
  const W = W_(s);
  let budget = D.balance.walkTilesPerHour * dt * speedMul;
  if (p.needs && (p.needs.energy < 15 || p.health < 30 || p.sick)) budget *= 0.65;
  if (p.child) budget *= 0.8;
  while (budget > 0 && p.path.length) {
    const ni = p.path[0];
    const tx = ni % W, ty = (ni / W) | 0;
    const dx = tx - p.x, dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    const cost = BIOMES[s.world.biome[ni]].moveCost;
    const c = cost >= 99 ? 1 : Math.max(1, cost);
    const stepLen = budget / c;
    if (d <= stepLen) {
      p.x = tx; p.y = ty; p.path.shift();
      budget -= d * c;
    } else {
      p.x += (dx / d) * stepLen; p.y += (dy / d) * stepLen;
      budget = 0;
    }
    // Blickrichtung auf dem Bildschirm: x-y wächst nach rechts
    const sx = dx - dy;
    if (Math.abs(sx) > 0.05) p.dir = sx > 0 ? 1 : -1;
  }
  p.anim = 'walk';
  return !p.path.length;
}

function act(s, p, dt) {
  const g = s.game;
  const t = p.task;
  p.anim = 'idle';
  if (!t) return;
  const now = absHours(s.time);
  if (N.act(s, p, dt)) return;
  if (V.actV(s, p, dt)) return;
  switch (t.k) {
    case 'arrive': {
      if (move(s, p, dt)) evaluateWanderer(s, p);
      break;
    }
    case 'leave': {
      if (move(s, p, dt)) p.status = 'gone';
      break;
    }
    case 'idle': {
      const arrived = move(s, p, dt, t.scout ? 1 : 0.7);
      if (t.scout) {
        const lk = Math.round(p.x) * 10000 + Math.round(p.y);
        if (lk !== t.lk) { t.lk = lk; reveal(s, p.x, p.y, (SIGHT[s.stage] ?? 9) + 2); }
        if (arrived) { p.task = null; break; }
        p.anim = 'walk';
      }
      if (!arrived) break;
      p.anim = t.sit ? 'sit' : 'idle';
      if (t.fx != null) { const sx = (t.fx - p.x) - (t.fy - p.y); if (Math.abs(sx) > 0.05) p.dir = sx > 0 ? 1 : -1; }
      if (now >= t.until) p.task = null;
      break;
    }
    case 'sleep': {
      if (!t.asleep) {
        if (!move(s, p, dt)) break;
        t.asleep = true;
      }
      p.anim = 'sleep';
      p.act = t.bed ? 'Schläft in der Hütte' : t.forced ? 'Erholt sich' : 'Schläft am Feuer';
      const night = isNight(s.time.hour);
      if ((t.until && now >= t.until) || (!t.until && !night && p.needs.energy > 70) || (!t.until && p.needs.energy >= 99 && !night)) p.task = null;
      if (p.needs.thirst < 15 || p.needs.hunger < 8) { if (!t.forced) p.task = null; }
      break;
    }
    case 'warm': {
      if (!move(s, p, dt)) break;
      p.anim = 'idle';
      const f = g.buildings.find((b) => b.id === t.id);
      if (!f) { p.task = null; break; }
      p.anim = 'sit';
      { const sx = (f.x - p.x) - (f.y - p.y); if (Math.abs(sx) > 0.05) p.dir = sx > 0 ? 1 : -1; }
      if (t.hut) p.needs.warmth += 6 * t.hut * dt;
      else if (!f.burning && g.stock.holz < 1) { p.task = null; break; }
      if (p.needs.warmth >= 85 || now >= t.until) p.task = null;
      break;
    }
    case 'drink': {
      if (move(s, p, dt)) { p.needs.thirst = 100; p.task = null; }
      break;
    }
    case 'deliver': {
      if (!move(s, p, dt)) break;
      if (p.carry && p.carry.amt > 0) {
        const cap = capacity(s);
        const before = g.stock[p.carry.res] ?? 0;
        g.stock[p.carry.res] = Math.min(cap[p.carry.res] ?? 999, before + p.carry.amt);
        const lost = before + p.carry.amt - g.stock[p.carry.res];
        const got = p.carry.amt - Math.max(0, lost);
        if (p.carry.res !== 'getreide') { V.countAdd(s, p.carry.res, got); V.earnGoods(s, p, p.carry.res, got); }
        if (lost > 0.5 && p.carry.res === 'nahrung') pushEvent('tip', 'Das Lager ist voll, Nahrung verdirbt. Eine Vorratsgrube schafft Platz.', { key: 'fullfood' });
        if (lost > 0.5 && p.carry.res === 'wasser') pushEvent('tip', 'Kein Platz mehr für Wasser. Wasserschläuche schaffen Platz.', { key: 'fullwater' });
        if (p.carry.hide) { g.stock.felle += p.carry.hide; V.countAdd(s, 'felle', p.carry.hide); V.earnGoods(s, p, 'felle', p.carry.hide); }
      }
      p.carry = null;
      p.task = null;
      updateAttract(s);
      break;
    }
    case 'gather': {
      if (!move(s, p, dt)) break;
      const res = t.res;
      const avail = available(s, t.tile, res);
      const cap = D.balance.carry;
      if (avail < 0.05 || (p.carry && p.carry.amt >= cap)) {
        if (p.carry && p.carry.amt >= cap * 0.5) startDeliver(s, p);
        else { p.pref = { x: t.tile % W_(s), y: (t.tile / W_(s)) | 0 }; p.task = null; }
        break;
      }
      p.anim = 'work';
      const tx = t.tile % W_(s), ty = (t.tile / W_(s)) | 0;
      if (tx !== Math.round(p.x) || ty !== Math.round(p.y)) { const sx = (tx - p.x) - (ty - p.y); if (Math.abs(sx) > 0.05) p.dir = sx > 0 ? 1 : -1; }
      const se = seasonIdx(s.time);
      let rate = { nahrung: 2.4, holz: 2.2, stein: 1.6, fasern: 3, wasser: 8, fischen: 1.1, kraeuter: 1.2 }[res];
      if (res === 'nahrung') rate *= [0.8, 1, 1.3, 0.25][se];
      if (res === 'fischen') rate *= [1, 1.1, 1, 0.85][se] * (biomeAt(s, t.tile) === B.RIVER ? 1.2 : 1) * V.dockBonus(s, t.tile);
      rate *= V.skillOf(p, res === 'nahrung' ? 'sammeln' : res); // Naturell: wer es kann, holt mehr
      rate *= V.workMul(s, p, 'gather');
      const amt = Math.min(rate * dt, avail, cap - (p.carry?.amt ?? 0));
      const carryRes = res === 'fischen' ? 'nahrung' : res;
      if (!p.carry || p.carry.res !== carryRes) p.carry = { res: carryRes, amt: 0 };
      p.carry.amt += amt;
      if (capOf(s, t.tile, res) < 999) take(s, t.tile, res, amt);
      p.act = { nahrung: 'Sammelt', holz: 'Fällt Holz', stein: 'Bricht Steine', fasern: 'Schneidet Fasern', wasser: 'Schöpft Wasser', fischen: 'Fischt', kraeuter: 'Sucht Kräuter' }[res];
      if (p.carry.amt >= cap - 0.01) startDeliver(s, p);
      break;
    }
    case 'hunt': {
      const a = g.animals.find((x) => x.id === t.aid);
      if (!a) { p.task = null; break; }
      if (now - t.since > 8) { p.act = 'Jagd erfolglos'; p.task = null; huntFail(p); break; }
      const d = Math.hypot(a.x - p.x, a.y - p.y);
      if (d > 1.3) {
        // Ziel verfolgen, Pfad gelegentlich neu
        if (!p.path || !p.path.length || (t.repath ?? 0) <= now) {
          p.path = finder(s).find(Math.round(p.x), Math.round(p.y), Math.round(a.x), Math.round(a.y), 6000) ?? [];
          t.repath = now + 0.6;
          if (!p.path.length && d > 2) { (p.badA ??= []).push(a.id); if (p.badA.length > 8) p.badA.shift(); p.task = null; huntFail(p); break; }
        }
        move(s, p, dt, 1.1);
        if (d < 4 && a.flee <= 0 && rnd() < 0.15 * dt * (1.4 - p.skill.jagen * 0.6)) startle(s, a, p);
        break;
      }
      p.path = null;
      p.anim = 'work';
      const sx = (a.x - p.x) - (a.y - p.y);
      if (Math.abs(sx) > 0.05) p.dir = sx > 0 ? 1 : -1;
      t.cd = (t.cd ?? 0) - dt;
      if (t.cd > 0) break;
      t.cd = 0.5;
      const info = D.animals[a.kind];
      const spear = info.predator ? (g.techs?.werkzeug ? 1 : 0.55) : 1;
      const wf = V.weaponFx(s);
      if (rnd() < info.chance * p.skill.jagen * spear * (1 + wf.hunt)) {
        a.dead = true;
        const meat = Math.max(1, Math.round(info.meat * (0.6 + 0.4 * p.skill.jagen) * (1 + wf.meat)));
        if (wf.hunt > 0) { g.stock.waffen = Math.max(0, (g.stock.waffen ?? 0) - D.weapons.wearPerHunt); V.usedRes(s, 'waffen', D.weapons.wearPerHunt); }
        // Felle: großes Wild zwei, Hasen manchmal eins; gute Jäger bringen mehr
        const hideBase = info.hide ? info.hide * 2 : (rnd() < 0.5 ? 1 : 0);
        const hide = hideBase ? Math.round(hideBase * (0.6 + 0.4 * p.skill.jagen)) + (p.skill.jagen >= 1.25 ? 1 : 0) : 0;
        p.carry = { res: 'nahrung', amt: meat, hide };
        p.huntFails = 0;
        pushEvent('hunt', `${p.player ? 'Du hast' : p.name + ' hat'} ${info.art} ${info.name} erlegt (+${meat} Nahrung${hide ? `, +${hide} ${hide > 1 ? 'Felle' : 'Fell'}` : ''})${wf.hunt > 0.05 ? ' · mit Jagdwaffen' : ''}.`);
        startDeliver(s, p);
      } else if (info.predator && rnd() < 0.3) {
        // Raubtiere wehren sich: verletzt, aber nicht tödlich
        p.health = Math.max(15, p.health - (a.kind === 'baer' ? 35 : 20));
        pushEvent('attack', `${p.player ? 'Du wurdest' : p.name + ' wurde'} vom ${info.name} verletzt.`);
        startle(s, a, p); p.task = null; huntFail(p);
      } else {
        startle(s, a, p);
      }
      break;
    }
    case 'build': {
      const b = g.buildings.find((x) => x.id === t.id && !x.done);
      if (b && b.unpaid && !payFor(s, b)) { p.task = null; p.path = null; p.act = 'Wartet auf Material'; break; }
      if (!b) { p.task = null; if (p.pref?.site) p.pref = null; if (p.after) { p.job = p.after; p.after = null; } break; }
      if (!move(s, p, dt)) break;
      p.anim = 'work';
      const sx = (b.x - p.x) - (b.y - p.y);
      if (Math.abs(sx) > 0.05) p.dir = sx > 0 ? 1 : -1;
      b.progress += dt * p.skill.bauen * V.workMul(s, p, 'build');
      const work = D.buildings[b.type].work;
      dirtyBuildings = true;
      if (b.progress >= work) {
        b.done = true;
        b.progress = work;
        if (b.type === 'feuerstelle') { b.fuel = 0; }
        if (D.buildings[b.type].crop) b.crop = { st: 'brach', g: 0 };
        pushEvent('built', `${D.buildings[b.type].name} ist fertig.`, { bid: b.id });
        updateAttract(s);
        p.task = null;
        let own = p.pref?.site === b.id;
        p.waitMsg = false;
        if (own && nextQueued(s, p, openSites(s))) own = false;
        else if (own) p.pref = null;
        if (p.after && (own || !g.buildings.some((x) => !x.done))) { p.job = p.after; p.after = null; }
      }
      break;
    }
  }
}

// ---------- Tiere ----------
function huntFail(p) { p.huntFails = Math.min(5, (p.huntFails ?? 0) + 1); }

function startle(s, a, from) {
  const dx = a.x - from.x, dy = a.y - from.y, d = Math.hypot(dx, dy) || 1;
  a.flee = 1.2;
  a.tx = Math.round(a.x + (dx / d) * 6 + (rnd() - 0.5) * 3);
  a.ty = Math.round(a.y + (dy / d) * 6 + (rnd() - 0.5) * 3);
  a.wait = 0;
}

function updateAnimal(s, a, dt) {
  const P = finder(s);
  a.anim = 'idle';
  if (a.flee > 0) a.flee -= dt;
  if (a.wait > 0) { a.wait -= dt; if (rnd() < 0.02) a.anim = 'graze'; return; }
  const dx = a.tx - a.x, dy = a.ty - a.y, d = Math.hypot(dx, dy);
  if (d < 0.1 && a.pred) { predatorTarget(s, a); return; }
  if (d < 0.1) {
    a.wait = 0.5 + rnd() * 4;
    // neues Ziel in der Nähe, passendes Gelände
    for (let tries = 0; tries < 6; tries++) {
      const nx = Math.round(a.x + (rnd() - 0.5) * 8), ny = Math.round(a.y + (rnd() - 0.5) * 8);
      if (!inMap(s, nx, ny)) continue;
      const i = ny * s.world.w + nx;
      if (!P.passable(i) || isWaterB(biomeAt(s, i))) continue;
      if (!ANIMAL_BIOMES[a.kind].includes(biomeAt(s, i)) && rnd() < 0.8) continue;
      a.tx = nx; a.ty = ny; break;
    }
    return;
  }
  const sp = D.animals[a.kind].speed * (a.flee > 0 ? 1.6 : a.pred ? 0.5 : 0.35) * dt;
  const st = Math.min(sp, d);
  const nx = a.x + (dx / d) * st, ny = a.y + (dy / d) * st;
  const ni = tileIdx(s, clamp(nx, 0, s.world.w - 1), clamp(ny, 0, s.world.h - 1));
  if (!P.passable(ni) || (isWaterB(biomeAt(s, ni)) && biomeAt(s, ni) !== B.RIVER)) { a.tx = Math.round(a.x); a.ty = Math.round(a.y); a.x = a.tx; a.y = a.ty; return; }
  a.x = nx; a.y = ny;
  const sx = dx - dy;
  if (Math.abs(sx) > 0.05) a.dir = sx > 0 ? 1 : -1;
  a.anim = a.flee > 0 ? 'run' : 'walk';
}

// ---------- Raubtiere ----------
// Wölfe aus dem Wald, selten ein Bär aus den Bergen. Vorher eine Warnung, Angriff nur nachts.
// Schutz: brennendes Feuer, Dornenhecke, viele Leute, Wachen, Speere (Werkzeug). Angriffe verletzen, töten aber nicht.
const PRED_BIOMES = { wolf: () => [B.FOREST, B.TAIGA], baer: () => [B.MOUNTAIN, B.HILLS] };
const DIR_NAMES = ['Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten', 'Norden', 'Nordosten'];
export function dirName(dx, dy) {
  const sx = dx - dy, sy = dx + dy; // Bildschirmrichtung (oben = Norden)
  const a = Math.atan2(sy, sx);
  return DIR_NAMES[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8];
}
function predatorSpot(s, kind) {
  const g = s.game, w = s.world, ok = PRED_BIOMES[kind]();
  for (let t = 0; t < 80; t++) {
    const a = rnd() * Math.PI * 2, r = 13 + rnd() * 17;
    const x = Math.round(g.camp.x + Math.cos(a) * r), y = Math.round(g.camp.y + Math.sin(a) * r);
    if (!inMap(s, x, y)) continue;
    if (ok.includes(w.biome[y * w.w + x])) return { x, y };
  }
  return null;
}
export function defenseOf(s) {
  const g = s.game;
  const ms = members(s).filter((p) => !p.child);
  const fire = fires(s).some((b) => b.burning) ? 3 : 0;
  const hedge = Math.min(7, g.buildings.reduce((a, b) => a + (b.done && D.buildings[b.type]?.guard ? (b.seg ? D.buildings[b.type].guard : 2) : 0), 0));
  const group = Math.min(3, ms.length * 0.35);
  const guards = g.people.filter((p) => p.task?.k === 'patrol' && p.task.job !== 'krieger').length * 2;
  const spears = g.techs?.werkzeug ? 1 : 0;
  const wf = V.weaponFx(s);
  const weapons = +wf.def.toFixed(1), shields = +wf.armor.toFixed(1);
  const soldiers = N.soldierPower(s, N.homeSoldiers(s));
  return { fire, hedge, group, guards, spears, weapons, shields, soldiers, total: fire + hedge + group + guards + spears + weapons + shields + soldiers };
}
function predatorsHourly(s, h) {
  const g = s.game;
  if (!V.stageAt(s, 'sippe') || absHours(s.time) < 12 * 24) return;
  const P = (g.pred ??= {});
  if (h === 7 && P.night) { // Morgen: Raubtiere ziehen sich zurück
    for (const a of g.animals) if (a.pred) a.dead = true;
    P.night = null;
  }
  if (h === 18 && !P.night && (P.last ?? 0) + 24 * 3 < absHours(s.time)) {
    const season = seasonIdx(s.time), df = DF(s).fox;
    let kind = null;
    if (rnd() < 0.11 * df * (season === 3 ? 2 : season === 2 ? 1.3 : 1)) kind = 'wolf';
    else if (season !== 3 && rnd() < 0.035 * df) kind = 'baer';
    const spot = kind && predatorSpot(s, kind);
    if (spot) {
      const n = kind === 'wolf' ? 2 + (rnd() < 0.5 ? 1 : 0) + (season === 3 ? 1 : 0) : 1;
      P.night = { kind, x: spot.x, y: spot.y, n, spawned: false, done: false };
      P.last = absHours(s.time);
      const where = dirName(spot.x - g.camp.x, spot.y - g.camp.y);
      const def = defenseOf(s);
      const hint = def.fire ? '' : ' Haltet das Feuer in der Nacht am Brennen!';
      pushEvent('danger', kind === 'wolf' ? `Wolfsgeheul im ${where}! Heute Nacht könnte ein Rudel kommen. Feuer, Dornenhecke und viele Leute am Lager schützen.${hint}` : `Ein Bär brummt im ${where}. Er könnte heute Nacht ans Lager kommen.${hint}`);
    }
  }
  const N = P.night;
  if (!N) return;
  if (!N.spawned && h === 20) {
    N.spawned = true;
    for (let k = 0; k < N.n; k++) {
      const x = N.x + (rnd() - 0.5) * 2, y = N.y + (rnd() - 0.5) * 2;
      g.animals.push({ id: g.nextId++, kind: N.kind, x, y, dir: 1, anim: 'idle', tx: x, ty: y, wait: rnd(), flee: 0, pred: true, home: { x: N.x, y: N.y } });
    }
  }
  if (N.spawned && !N.done && isNight(s.time.hour)) {
    const preds = g.animals.filter((a) => a.pred);
    if (!preds.some((a) => Math.hypot(a.x - g.camp.x, a.y - g.camp.y) < 7)) return;
    N.done = true;
    const def = defenseOf(s);
    const strength = preds.reduce((t, a) => t + (D.animals[a.kind].strength ?? 2), 0) + (rnd() - 0.5) * 3;
    const name = N.kind === 'wolf' ? (preds.length > 1 ? 'Die Wölfe' : 'Der Wolf') : 'Der Bär';
    for (const a of preds) { a.scared = true; startle(s, a, g.camp); }
    if (def.total >= strength) {
      const why = [def.fire && 'das Feuer', def.hedge >= 1 && (g.buildings.some((b) => b.done && b.type === 'steinmauer') ? 'die Mauer' : g.buildings.some((b) => b.done && b.type === 'palisade') ? 'die Palisade' : 'die Dornenhecke'), def.guards && 'die Wachen', def.group >= 2 && 'die vielen Leute'].filter(Boolean).join(' und ') || 'eure Wachsamkeit';
      const single = N.kind === 'baer' || preds.length === 1;
      pushEvent('repelled', `${name} ${single ? 'umkreiste' : 'umkreisten'} das Lager, aber ${why} ${why.includes(' und ') || why.startsWith('die vielen') || why.startsWith('die Wachen') ? 'hielten' : 'hielt'} ${single ? 'ihn' : 'sie'} fern.`);
      return;
    }
    const food = Math.min(g.stock.nahrung ?? 0, Math.round(4 + rnd() * (N.kind === 'baer' ? 14 : 8)));
    g.stock.nahrung -= food;
    const adults = members(s).filter((p) => !p.child);
    const victim = adults[Math.floor(rnd() * adults.length)];
    let hurt = '';
    if (victim) {
      victim.health = Math.max(15, victim.health - (N.kind === 'baer' ? 45 : 30));
      hurt = ` ${victim.player ? 'Du wurdest' : victim.name + ' wurde'} verletzt und muss sich erholen.`;
    }
    pushEvent('attack', `${name} ${N.kind === 'baer' || preds.length === 1 ? 'hat' : 'haben'} das Lager angegriffen und ${food} Nahrung geraubt.${hurt} Mehr Schutz: Feuer brennen lassen, Dornenhecke ziehen, mehr Leute.`);
  }
}
function predatorTarget(s, a) {
  const g = s.game;
  a.wait = 0.2 + rnd() * 0.6;
  const hunting = (s.time.hour >= 19 || isNight(s.time.hour)) && !a.scared;
  const goal = hunting ? g.camp : a.home;
  const vx = goal.x - a.x, vy = goal.y - a.y, L = Math.hypot(vx, vy);
  if (L < 2.5) {
    if (goal === a.home) { a.dead = true; return; }
    a.wait = 0.5 + rnd();
  }
  const P = finder(s);
  for (let t = 0; t < 6; t++) {
    const st = Math.min(5, Math.max(1.5, L));
    const nx = Math.round(a.x + (vx / (L || 1)) * st + (rnd() - 0.5) * 3), ny = Math.round(a.y + (vy / (L || 1)) * st + (rnd() - 0.5) * 3);
    if (!inMap(s, nx, ny)) continue;
    const i = ny * s.world.w + nx;
    if (!P.passable(i) || isWaterB(biomeAt(s, i))) continue;
    a.tx = nx; a.ty = ny; return;
  }
}

// ---------- Tipps ----------
function tips(s) {
  const g = s.game;
  const now = absHours(s.time);
  const show = (key, text, everyH = 48) => {
    const last = g.tipsSeen[key];
    if (last != null && now - last < everyH) return false;
    g.tipsSeen[key] = now;
    pushEvent('tip', text, { key });
    return true;
  };
  const me = g.people.find((p) => p.player);
  const hasFire = g.buildings.some((b) => b.type === 'feuerstelle');
  if (!hasFire && now > 10) { if (show('fire', 'Tipp: Baue eine Feuerstelle (Bauen-Knopf unten). Sie wärmt, schützt nachts und lockt Wanderer an.', 36)) return; }
  if (me && me.needs.thirst < 35 && !freshNearCamp(s) && g.stock.wasser < 2) { if (show('water', 'Du hast Durst. Hol Wasser aus einem Fluss oder See: Feld anklicken → „Wasser holen“.', 24)) return; }
  if (foodDays(s) < 1.5) { if (show('food', 'Vorrat knapp: Sammle Beeren an Büschen oder jage Wild.', 30)) return; }
  if (me && me.needs.warmth < 35) { if (show('cold', 'Dir ist kalt. Ein Feuer und eine Hütte halten warm, Felle als Kleidung helfen auch.', 30)) return; }
  if (!beds(s) && now > 24 * 3) { if (show('shelter', 'Tipp: Eine Laubhütte gibt einen Schlafplatz. Unterkunft macht dein Lager für Wanderer attraktiver.', 72)) return; }
  if (g.attract.total < (D.balance.wandererMinAttract + DF(s).attract) && now > 24 * 4) {
    const parts = g.attract.parts;
    const low = Object.entries(parts).sort((a, b) => a[1] - b[1])[0];
    const names = { nahrung: 'mehr Nahrungsvorrat', wasser: 'Wasser in der Nähe oder Vorrat', unterkunft: 'eine Unterkunft', sicherheit: 'mehr Sicherheit (Feuer, Hecke)', feuer: 'ein Feuer mit Holzvorrat' };
    if (show('attract', `Wanderer kommen ab Attraktivität ${(D.balance.wandererMinAttract + DF(s).attract)}. Am meisten fehlt: ${names[low[0]]}.`, 60)) return;
  }
  if (s.stage === 'sippe' && members(s).length >= 2 && g.people.every((p) => p.job === 'auto' || p.job === 'frei')) {
    if (show('jobs', 'Tipp: Gib deinen Leuten feste Aufgaben (Leute-Leiste links), dann arbeiten sie geübter.', 96)) return;
  }
}

// ---------- Befehle von der Oberfläche ----------
export function command(s, c) {
  const g = s.game;
  const p = c.pid != null ? g.people.find((q) => q.id === c.pid) : g.people.find((q) => q.player);
  switch (c.type) {
    case 'setJob': {
      if (!p || p.status !== 'member') return;
      p.job = c.job; p.pref = null; p.after = null; p.post = null;
      if (p.task && !['sleep', 'warm', 'drink'].includes(p.task.k) || p.task?.k === 'idle') { p.task = null; p.path = null; }
      p.act = D.jobs[c.job].name;
      break;
    }
    case 'order': {
      if (!p || p.status !== 'member') return;
      p.job = c.job;
      p.after = null;
      p.pref = { x: c.x, y: c.y };
      if (c.job === 'bauen' && c.site) p.pref.site = c.site;
      if (p.task?.k === 'sleep' && p.task.forced) { pushEvent('toast', `${p.player ? 'Du erholst dich' : p.name + ' erholt sich'} gerade und ${p.player ? 'machst' : 'macht'} das danach.`); return; }
      if (p.needs.energy < 15) { pushEvent('toast', `${p.player ? 'Du bist' : p.name + ' ist'} zu erschöpft und ${p.player ? 'machst' : 'macht'} das nach dem Schlafen.`); if (p.task?.k !== 'sleep') { p.task = null; p.path = null; } return; }
      if (isNight(s.time.hour)) {
        p.orderUntil = absHours(s.time) + 4; // nachts: noch ein paar Stunden arbeiten, dann schlafen
        pushEvent('toast', `Es ist Nacht. ${p.player ? 'Du arbeitest' : p.name + ' arbeitet'} noch ein paar Stunden, dann wird geschlafen.`);
      }
      p.task = null; p.path = null;
      if (c.aid && c.job === 'jagen') {
        const a = g.animals.find((x) => x.id === c.aid);
        if (a) { p.task = { k: 'hunt', aid: a.id, job: 'jagen', since: absHours(s.time), tries: 0 }; p.path = pathTo(s, p, a.x, a.y); p.act = `Jagt ${D.animals[a.kind].name}`; return; }
      }
      if (p.carry && p.carry.amt > 0 && JOB_RES[c.job] !== p.carry.res) { startDeliver(s, p); return; }
      startJob(s, p, c.job);
      break;
    }
    case 'fest': {
      const err = V.startFest(s);
      if (err) pushEvent('toast', err);
      break;
    }
    case 'research': {
      const t = D.research?.[c.tech];
      if (!t || g.techs[c.tech] || !(t.needs ?? []).every((n) => g.techs[n])) return;
      g.research.cur = c.tech;
      pushEvent('toast', `Forschung: ${t.name}`);
      break;
    }
    case 'tax': {
      V.setTax(s, c.value);
      break;
    }
    case 'setDiff': {
      if (!DIFFS.includes(c.diff)) return;
      g.diff = c.diff;
      pushEvent('toast', `Schwierigkeit: ${D.difficulty[c.diff].name}.`);
      updateAttract(s);
      break;
    }
    case 'goto': {
      if (!p || p.status !== 'member') return;
      p.task = { k: 'idle', until: absHours(s.time) + 3 };
      p.path = finder(s).find(Math.round(p.x), Math.round(p.y), c.x, c.y) ?? [];
      p.job = p.job === 'auto' ? 'auto' : 'frei';
      p.act = 'Geht dorthin';
      break;
    }
    case 'build': {
      const def = D.buildings[c.btype];
      if (!def) return;
      const tiles = def.line && Array.isArray(c.tiles) ? c.tiles.slice(0, 80) : [{ x: c.x, y: c.y }];
      const made = [];
      let firstErr = null, waiting = 0;
      for (const t of tiles) {
        const err = canPlace(s, c.btype, t.x, t.y);
        if (err) { firstErr ??= err; continue; }
        const old = g.buildings.find((o) => o.x === t.x && o.y === t.y);
        if (old) { if (upgradeBuilding(s, old)) { made.push(old); if (old.unpaid) waiting++; } continue; }
        const i = t.y * s.world.w + t.x;
        if (s.world.feature[i]) setFeature(s, i, 0);
        const b = { id: g.nextId++, type: c.btype, x: t.x, y: t.y, done: false, progress: 0 };
        if (def.line) b.seg = 1;
        if (!payFor(s, b)) { b.unpaid = true; waiting++; }
        g.buildings.push(b);
        made.push(b);
      }
      if (!made.length) { if (firstErr) pushEvent('toast', firstErr); return; }
      dirtyBuildings = true;
      // Die ausgewählte Person (sonst du selbst) bekommt den Bauauftrag
      const w = p && p.status === 'member' ? p : g.people.find((q) => q.player && q.status === 'member');
      if (w) {
        if (w.job !== 'bauen') w.after = w.job;
        w.job = 'bauen';
        w.pref = { x: made[0].x, y: made[0].y, site: made[0].id, queue: made.slice(1).map((b) => b.id) };
        const busy = (w.task?.k === 'sleep' && w.task.forced) || w.needs.energy < 15;
        if (!busy && w.task?.k !== 'drink') {
          if (isNight(s.time.hour)) w.orderUntil = absHours(s.time) + 4;
          w.task = null; w.path = null;
          if (w.carry && w.carry.amt > 0) startDeliver(s, w); else startJob(s, w, 'bauen');
        }
      }
      const who = w ? ` · ${w.player ? 'du baust' : w.name + ' baut'}` : '';
      const n = made.length > 1 ? `${made.length} Felder ` : '';
      pushEvent('toast', `Baustelle: ${n}${def.name}${who}${waiting ? ` · ${waiting} ${waiting > 1 ? 'warten' : 'wartet'} auf Material` : ''}`);
      break;
    }
    case 'upgrade': {
      const b0 = g.buildings.find((x) => x.id === c.id);
      if (!b0) return;
      const list = c.all ? g.buildings.filter((x) => x.type === b0.type && x.done) : [b0];
      const to = D.buildings[b0.type]?.upgrade;
      const lock = to && V.lockReason(s, to);
      if (!to || lock) { pushEvent('toast', lock ? `${D.buildings[to].name}: ${lock}.` : 'Hier gibt es nichts auszubauen.'); return; }
      const made = list.filter((b) => upgradeBuilding(s, b));
      if (!made.length) return;
      const w = p && p.status === 'member' ? p : g.people.find((q) => q.player && q.status === 'member');
      if (w) {
        if (w.job !== 'bauen') w.after = w.job;
        w.job = 'bauen';
        w.pref = { x: made[0].x, y: made[0].y, site: made[0].id, queue: made.slice(1).map((b) => b.id) };
        if (w.task?.k !== 'sleep' && w.task?.k !== 'drink') { w.task = null; w.path = null; startJob(s, w, 'bauen'); }
      }
      const waiting = made.filter((b) => b.unpaid).length;
      pushEvent('toast', `Ausbau: ${made.length > 1 ? made.length + ' Felder ' : ''}${D.buildings[to].name}${waiting ? ` · ${waiting} ${waiting > 1 ? 'warten' : 'wartet'} auf Material` : ''}`);
      break;
    }
    case 'expedition': {
      const err = startExpedition(s);
      if (err) pushEvent('toast', err);
      break;
    }
    case 'cancelBuild': {
      const b = g.buildings.find((x) => x.id === c.id);
      if (!b || b.type === 'lagerplatz') return;
      const def = D.buildings[b.type];
      for (const q of g.people) if (q.task?.id === b.id && q.task.k !== 'sleep') { q.task = null; q.path = null; }
      const refund = b.unpaid ? 0 : b.done ? 0.5 : 1;
      for (const [k, v] of Object.entries(def.cost ?? {})) g.stock[k] += Math.floor(v * refund);
      if (!b.done && b.from) { // Ausbau abbrechen: das alte Gebäude bleibt
        b.type = b.from; b.from = null; b.done = true; b.progress = D.buildings[b.type].work; b.unpaid = false;
        dirtyBuildings = true; updateAttract(s);
        pushEvent('toast', `Ausbau abgebrochen, ${D.buildings[b.type].name} bleibt (Material zurück).`);
        break;
      }
      g.buildings = g.buildings.filter((x) => x !== b);
      dirtyBuildings = true;
      updateAttract(s);
      pushEvent('toast', b.done ? `${def.name} abgerissen (halbes Material zurück).` : `Baustelle ${def.name} aufgegeben (Material zurück).`);
      break;
    }
    case 'setMode': {
      const b = g.buildings.find((x) => x.id === c.id);
      if (!b || !D.buildings[b.type]?.prod) return;
      b.mode = c.mode == null || c.mode === 'auto' ? null : +c.mode;
      for (const q of g.people) if (q.task?.k === 'craft' && q.task.id === b.id && q.task.phase !== 'work') { q.task = null; q.path = null; }
      pushEvent('toast', `${D.buildings[b.type].name}: ${b.mode == null ? 'stellt selbstständig her, was gebraucht wird' : 'stellt nur noch ' + (D.buildings[b.type].prod[b.mode].name ?? Object.keys(D.buildings[b.type].prod[b.mode].out).map((k) => D.resources[k].name).join(', ')) + ' her'}.`);
      dirtyBuildings = true;
      break;
    }
    case 'armsPref': { g.armsPref = c.pref || null; break; }
    case 'staff': {
      const b = g.buildings.find((x) => x.id === c.id);
      if (!b) return;
      b.staff = c.mode === 'fest' ? 'fest' : null;
      if (b.staff) for (const q of g.people) if (q.task?.id === b.id && q.post !== b.id && ['craft', 'patrol', 'study'].includes(q.task.k)) { q.task = null; q.path = null; }
      pushEvent('toast', `${D.buildings[b.type].name}: ${b.staff ? 'nur fest eingeteilte Leute arbeiten hier' : 'wird selbstständig besetzt'}.`);
      dirtyBuildings = true;
      break;
    }
    case 'assign': {
      const b = g.buildings.find((x) => x.id === c.id && x.done);
      const def = b && D.buildings[b.type];
      if (!def || !(def.job || def.prod)) return;
      const job = def.job ?? 'handwerk';
      if (c.n > 0) {
        const posted = g.people.filter((q) => q.post === b.id && q.status === 'member').length;
        if (posted >= (def.workers ?? 1)) { pushEvent('toast', `${def.name}: alle ${def.workers ?? 1} Plätze sind schon fest besetzt.`); return; }
        const cand = members(s).filter((q) => !q.child && !q.player && q.post == null && q.job !== 'krieger' && !q.sick).sort((a, z) => (V.skillOf(z, job) - V.skillOf(a, job)) + ((a.job === 'auto' ? 0 : 0.3) - (z.job === 'auto' ? 0 : 0.3)));
        const q = cand[0];
        if (!q) { pushEvent('toast', 'Niemand frei.'); return; }
        q.job = job; q.post = b.id; q.task = null; q.path = null; q.pref = null;
        pushEvent('toast', `${q.name} arbeitet jetzt fest bei ${def.name} (${D.jobs[job]?.name ?? job}).`);
      } else {
        const q = g.people.find((x) => x.post === b.id && x.status === 'member');
        if (q) { q.post = null; q.job = 'auto'; q.task = null; q.path = null; pushEvent('toast', `${q.name} sucht sich wieder selbst Arbeit.`); }
      }
      break;
    }
    default: {
      const ie = I.command(s, c);
      if (ie !== undefined) { if (ie) pushEvent('toast', ie); dirtyBuildings = true; break; }
      const err = N.command(s, c);
      if (err) pushEvent('toast', err);
      dirtyBuildings = true;
    }
  }
}

/** Gebäude an Ort und Stelle zur nächsten Stufe ausbauen (Hecke → Palisade → Mauer, Hütte → Lehmhaus …) */
function upgradeBuilding(s, b) {
  const to = D.buildings[b.type]?.upgrade;
  if (!to || !b.done || V.lockReason(s, to)) return false;
  b.from = b.type; b.type = to; b.done = false; b.progress = 0; b.burning = false;
  if (D.buildings[to].line) b.seg = 1;
  if (!payFor(s, b)) b.unpaid = true;
  dirtyBuildings = true;
  updateAttract(s);
  return true;
}
/** Nächste Baustelle aus der eigenen Auftragsliste (z. B. Hecke Feld für Feld) */
function nextQueued(s, p, sites) {
  const q = p.pref?.queue;
  while (q && q.length) {
    const id = q.shift();
    const b = sites.find((x) => x.id === id);
    if (b) { p.pref.site = b.id; p.pref.x = b.x; p.pref.y = b.y; return true; }
  }
  return false;
}
function matList(s) {
  const need = {};
  for (const b of s.game.buildings) if (!b.done && b.unpaid) for (const [k, v] of Object.entries(D.buildings[b.type].cost)) need[k] = (need[k] ?? 0) + v;
  return Object.entries(need).filter(([k, v]) => (s.game.stock[k] ?? 0) < v).map(([k]) => D.resources[k].name).join(', ') || 'Material';
}
/** Material für eine Baustelle abbuchen, wenn genug da ist */
function payFor(s, b) {
  const cost = D.buildings[b.type].cost;
  for (const [k, v] of Object.entries(cost)) if ((s.game.stock[k] ?? 0) < v) return false;
  for (const [k, v] of Object.entries(cost)) s.game.stock[k] -= v;
  b.unpaid = false;
  return true;
}
function affordable(s, b) { return !b.unpaid || Object.entries(D.buildings[b.type].cost).every(([k, v]) => (s.game.stock[k] ?? 0) >= v); }
/** Baustellen, an denen gerade gearbeitet werden kann (Material da oder bezahlbar) */
function openSites(s) { return s.game.buildings.filter((b) => !b.done && affordable(s, b)); }

export function canPlace(s, type, x, y) {
  const g = s.game;
  const def = D.buildings[type];
  if (!def || def.buildable === false) return 'Unbekanntes Gebäude.';
  const lock = V.lockReason(s, type);
  if (lock) return `${def.name}: ${lock}.`;
  if (!def.line) for (const [k, v] of Object.entries(def.cost)) if ((g.stock[k] ?? 0) < v) return `Zu wenig ${D.resources[k].name}.`;
  if (def.max && g.buildings.filter((b) => b.type === type).length >= def.max) return `Mehr als ${def.max}× ${def.name} braucht es auf dieser Stufe nicht.`;
  return placeError(s, x, y, type);
}

/** Geometrische Prüfung (läuft auch in der Oberfläche für die grün/rot-Vorschau). */
export function placeError(s, x, y, type) {
  const g = s.game;
  if (!inMap(s, x, y)) return 'Außerhalb der Karte.';
  const i = y * s.world.w + x;
  const b = biomeAt(s, i);
  const def = type ? D?.buildings[type] : null;
  if (isWaterB(b)) return 'Nicht im Wasser.';
  if (b === B.SNOW || b === B.MOUNTAIN) return 'Zu steil und felsig.';
  if (s.world.feature[i] === F.ROCK) return 'Hier liegt ein Felsen.';
  const here = g.buildings.find((o) => o.x === x && o.y === y);
  if (here && !(here.done && type && D.buildings[here.type]?.upgrade === type)) return 'Hier steht schon etwas.';
  if (here) return null; // Ausbau an Ort und Stelle
  if (g.nb?.some((o) => !o.hidden && o.x === x && o.y === y)) return 'Hier steht ein fremdes Haus.';
  const nat = N.nationAt(s, x, y, 7);
  if (nat) return `Das ist das Land ${N.nationLabel(nat, 'von')}.`;
  const tight = def?.tight;
  if (!def?.line && g.buildings.some((o) => Math.abs(o.x - x) <= 1 && Math.abs(o.y - y) <= 1 && !D.buildings[o.type]?.line && !(tight && D.buildings[o.type]?.tight))) return 'Zu nah an einem anderen Gebäude.';
  const R = D?.village?.campRadius?.[s.stage] ?? 10;
  if (Math.hypot(x - g.camp.x, y - g.camp.y) > R) return `Zu weit vom Lager (max. ${R} Felder).`;
  if (def?.shore) {
    if (nearest(s, x, y, def.shore, (j) => isWaterB(biomeAt(s, j))) < 0) return 'Muss direkt am Wasser stehen (Ufer, Küste oder Fluss).';
  }
  const ir = I.placeRule(s, x, y, def);
  if (ir) return ir;
  if (def?.nearWater) {
    const near = nearest(s, x, y, def.nearWater, (j) => isFresh(biomeAt(s, j)) || biomeAt(s, j) === B.SWAMP || (s.world.flags[j] & FLAG_RIVER)) >= 0;
    if (!near) return `Muss höchstens ${def.nearWater} Felder von Fluss, See oder Sumpf entfernt sein.`;
  }
  return null;
}

// ---------- Daten für die Oberfläche ----------
export function snapshot(s) {
  const g = s.game;
  const ents = [];
  for (const p of g.people) {
    const t = p.task;
    const inside = N.hiddenMarch(p) ? 1 : t && ((t.k === 'sleep' && t.asleep && t.bed) || (t.k === 'warm' && t.hut && !(p.path && p.path.length))) ? 1 : 0;
    ents.push({ id: p.id, k: 'p', x: +p.x.toFixed(3), y: +p.y.toFixed(3), a: p.anim, d: p.dir, c: p.carry?.amt > 0.5 ? p.carry.res : null, pl: p.player, st: p.status, lk: p.look, i: inside, sk: p.sick ? 1 : 0, ch: p.child ? 1 : 0, cl: p.cls ?? null });
  }
  for (const a of g.animals) ents.push({ id: a.id, k: a.kind, x: +a.x.toFixed(3), y: +a.y.toFixed(3), a: a.anim, d: a.dir });
  N.snapshot(s, ents);
  return ents;
}

export function buildingsList(s) {
  const lineAt = new Map();
  for (const b of s.game.buildings) if (D.buildings[b.type]?.line) lineAt.set(b.x + ',' + b.y, b.type);
  const mask = (b) => (lineAt.get((b.x + 1) + ',' + b.y) === b.type ? 1 : 0) | (lineAt.get(b.x + ',' + (b.y + 1)) === b.type ? 2 : 0) | (lineAt.get((b.x - 1) + ',' + b.y) === b.type ? 4 : 0) | (lineAt.get(b.x + ',' + (b.y - 1)) === b.type ? 8 : 0);
  return s.game.buildings.map((b) => ({ id: b.id, type: b.type, x: b.x, y: b.y, done: b.done, progress: b.progress, work: D.buildings[b.type]?.work ?? 0, burning: !!b.burning, v: D.buildings[b.type]?.line ? 'm' + mask(b) : V.fieldVariant(b), line: !!D.buildings[b.type]?.line, u: !!b.unpaid, a: !!b.active, crop: b.crop ? { st: b.crop.st, g: Math.round(b.crop.g * 100) } : null, m: b.mode ?? null, sf: b.staff ?? null })).concat(N.buildingsList(s));
}

export function info(s) {
  const g = s.game;
  const ms = members(s);
  const me = g.people.find((p) => p.player);
  const goal = stageGoal(s);
  return {
    exp: g.expedition ? { dir: g.expedition.dir, h: Math.max(0, Math.round(g.expedition.until - absHours(s.time))) } : null,
    stock: Object.fromEntries(Object.entries(g.stock).map(([k, v]) => [k, Math.floor(v + 1e-6)])),
    cap: capacity(s),
    attract: g.attract,
    minAttract: (D.balance.wandererMinAttract + DF(s).attract),
    diff: g.diff ?? 'normal',
    weather: g.weather.kind,
    temp: Math.round(temperature(s, me?.x ?? g.camp.x, me?.y ?? g.camp.y)),
    night: isNight(s.time.hour),
    foodDays: Math.round(foodDays(s) * 10) / 10,
    beds: beds(s),
    stammDays: g.stammDays,
    sat: g.sat,
    techs: g.techs,
    counts: g.counts,
    wissen: Math.floor(g.wissen ?? 0),
    research: g.research?.cur ?? null,
    fest: (g.fest?.until ?? 0) > absHours(s.time),
    festReady: absHours(s.time) - (g.fest?.last ?? -9999) >= (D.village?.festCooldownDays ?? 12) * 24,
    festWait: Math.max(0, (D.village?.festCooldownDays ?? 12) * 24 - (absHours(s.time) - (g.fest?.last ?? -9999))),
    festLeft: Math.max(0, (g.fest?.until ?? 0) - absHours(s.time)),
    econ: g.econ ? { tax: g.econ.tax, treasury: Math.round(g.econ.treasury), index: g.econ.index, gini: g.econ.gini } : null,
    next: goal?.reqs ?? null,
    nextKey: goal?.key ?? null,
    war: (g.nations ?? []).filter((n) => n.rel === 'war').map((n) => n.name),
    soldiers: N.soldiers(s).length,
    nat: N.natBrief(s),
    fx: buildingFx(s),
    armsPref: g.armsPref ?? null,
    def: defenseOf(s),
    sick: members(s).filter((p) => p.sick).length,
    harvests: g.harvests ?? 0,
    env: g.env ? { smog: g.env.smog, temp: g.env.temp } : null,
    end: g.ai?.end ?? null,
    people: g.people.filter((p) => p.status !== 'gone').map((p) => ({
      id: p.id, name: p.name, player: p.player, status: p.status, job: p.job, act: p.act,
      needs: Object.fromEntries(Object.entries(p.needs).map(([k, v]) => [k, Math.round(v)])),
      health: Math.round(p.health), mood: p.mood, age: p.age, skill: p.skill, tr: p.child ? null : V.traitsOf(p),
      sick: p.sick ? D.village.disease.kinds[p.sick.k]?.name ?? 'krank' : null, child: !!p.child, edu: Math.round(p.edu ?? 0),
      coins: g.econ ? Math.floor(p.coins ?? 0) : null, cls: p.cls ?? null, post: p.post ?? null, tid: p.task?.id ?? null,
      carry: p.carry && p.carry.amt >= 0.5 ? { res: p.carry.res, amt: Math.floor(p.carry.amt) } : null,
      x: p.x, y: p.y,
    })),
    members: ms.length,
    camp: g.camp,
    stammNeed: D.balance.stammPeople,
    stammDaysNeed: D.balance.stammDays,
  };
}

/** Was kann man auf diesem Feld tun? (für die Aktionsknöpfe) */
export function tileActions(s, x, y) {
  if (!inMap(s, x, y)) return [];
  const i = y * s.world.w + x;
  const out = [];
  const add = (job, label, amount) => out.push({ job, label, amount });
  const se = seasonIdx(s.time);
  const food = available(s, i, 'nahrung');
  if (food >= 1) add('sammeln', se === 3 ? 'Sammeln (Winter: wenig)' : s.world.feature[i] === F.BUSH ? 'Beeren sammeln' : 'Nüsse/Früchte sammeln', Math.floor(food));
  if (available(s, i, 'holz') >= 1) add('holz', s.world.feature[i] === F.BUSH ? 'Zweige schneiden' : 'Baum fällen', Math.floor(available(s, i, 'holz')));
  if (available(s, i, 'stein') >= 1) add('stein', 'Steine sammeln', capOf(s, i, 'stein') >= 999 ? null : Math.floor(available(s, i, 'stein')));
  if (available(s, i, 'fasern') >= 1) add('fasern', s.world.feature[i] === F.REED ? 'Schilf schneiden' : 'Gras/Fasern sammeln', Math.floor(available(s, i, 'fasern')));
  if (V.stageAt(s, 'stamm') && available(s, i, 'kraeuter') >= 1) add('kraeuter', 'Kräuter suchen', Math.floor(available(s, i, 'kraeuter')));
  if (capOf(s, i, 'wasser') > 0) add('wasser', 'Wasser holen', null);
  if (capOf(s, i, 'fischen') > 0) add('fischen', 'Fischen', null);
  const near = s.game.animals.filter((a) => Math.hypot(a.x - x, a.y - y) < 2.5);
  if (near.length) add('jagen', `${D.animals[near[0].kind].name} jagen`, null);
  return out.map((o) => ({ ...o, aid: o.job === 'jagen' ? near[0].id : undefined }));
}

// ---------- Wirkung der Gebäude (für die Feld-Info) ----------
function buildingFx(s) {
  const g = s.game;
  const have = new Set(g.buildings.filter((b) => b.done).map((b) => b.type));
  const out = {};
  const d = defenseOf(s);
  const pct = (v) => Math.round(v * 100);
  if (have.has('werkbank')) out.werkbank = (g.stock.werkzeug ?? 0) >= 1 ? `Werkzeug auf Vorrat: alle arbeiten ${pct(D.village.toolBonus)} % schneller, Speere schützen vor Raubtieren.` : 'Kein Werkzeug auf Vorrat: gerade kein Bonus.';
  if (have.has('waffenschmiede')) {
    const wf = V.weaponFx(s);
    out.waffenschmiede = wf.waffen || wf.schilde ? `Jetzt: Jagd +${pct(wf.hunt)} % Trefferchance und +${pct(wf.meat)} % Fleisch, Verteidigung +${(wf.def + wf.armor).toFixed(1)}, Krieger +${pct(wf.soldier - 1)} % Kampfkraft (${wf.waffen} Jagdwaffen, ${wf.schilde} Schilde auf Vorrat).` : 'Noch keine Waffen auf Vorrat: noch keine Wirkung. Jede Waffe stärkt Jagd und Verteidigung.';
  }
  const defLine = `Verteidigung am Lager gesamt ${d.total.toFixed(1)}: Feuer ${d.fire}, Mauern ${d.hedge.toFixed(1)}, Wachen ${d.guards}, Waffen ${(d.weapons + d.spears).toFixed(1)}, Schilde ${d.shields}, Krieger ${d.soldiers.toFixed(1)}, viele Leute ${d.group.toFixed(1)}.`;
  for (const t of ['dornenhecke', 'palisade', 'steinmauer']) if (have.has(t)) out[t] = `Alle Mauerstücke zusammen: Verteidigung +${d.hedge.toFixed(1)} (höchstens 7). ${defLine}`;
  if (have.has('feuerstelle')) out.feuerstelle = `Brennt nachts: Wärme, Licht und Verteidigung +3. ${defLine}`;
  if (have.has('wache')) out.wache = `Wachen auf Streife: Verteidigung +${d.guards}, mehr Sicherheit. ${defLine}`;
  if (have.has('kaserne')) out.kaserne = `${N.soldiers(s).length} Krieger, Kampfkraft am Lager ${d.soldiers.toFixed(1)}. ${defLine}`;
  if (have.has('bootssteg')) out.bootssteg = 'Fischen bis 14 Felder um den Steg bringt 60 % mehr.';
  if (have.has('gesandtenhaus')) out.gesandtenhaus = 'Beziehung zu allen bekannten Völkern +1 pro Tag. Handelsabkommen und Bündnisse möglich.';
  if (have.has('kornspeicher')) out.kornspeicher = 'Getreide und Mehl verderben 40 % langsamer.';
  I.buildingFx(s, out, have);
  return out;
}
