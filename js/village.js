// Spiellogik ab dem Stamm (Phase 2: Dorf) und der Stadt (Phase 3).
// Felder, Werkstätten und Produktionsketten, Krankheiten, Geburten, Zufriedenheit,
// Entdeckungen durch Tun, Forschung mit Wissen, Geld und Markt, Schichten, Bildung.
// Läuft im Worker, kennt keine Grafik. Alle Zahlen stehen in data/phase2.json und data/phase3.json.

import * as G from './game.js';
import * as N from './nations.js';
import * as I from './industry.js';

let D = null;
export function setVillageData(data) { D = data; }

const rnd = Math.random;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export const STAGE_ORDER = ['einzelperson', 'sippe', 'stamm', 'dorf', 'stadt', 'land', 'imperium', 'planetar', 'superintelligenz'];
export const stageAt = (s, st) => STAGE_ORDER.indexOf(s.stage) >= STAGE_ORDER.indexOf(st);
const V = () => D.village;

// ---------- Grundzustand (auch für alte Spielstände) ----------
export function ensureVillage(s) {
  const g = s.game;
  g.techs ??= {};
  g.counts ??= {};
  g.research ??= { cur: null, prog: {} };
  g.wissen ??= 0;
  g.harvests ??= 0;
  g.fest ??= { until: 0, last: -9999 };
  g.grief ??= 0;
  g.sat ??= { total: 60, parts: {} };
  g.econ ??= null;
  g.villageDays ??= 0;
  for (const k of Object.keys(D.resources)) g.stock[k] ??= 0;
  for (const p of g.people) {
    if (p.skill.holz == null) { const n = makeSkills(); for (const k of Object.keys(n)) if (!['sammeln', 'jagen', 'bauen', 'handwerk'].includes(k)) p.skill[k] = n[k]; }
    p.skill.handwerk ??= +(0.7 + rnd() * 0.6).toFixed(2);
    p.edu ??= 0;
  }
}

// ---------- Naturell: Stärken und Schwächen ----------
export const SKILL_NAMES = { sammeln: 'Sammeln', jagen: 'Jagen', fischen: 'Fischen', holz: 'Holz fällen', stein: 'Steine brechen', bauen: 'Bauen', handwerk: 'Handwerk', feld: 'Feldarbeit' };
const STRONG_TXT = { sammeln: 'findet überall Beeren und Nüsse', jagen: 'geschickt mit dem Speer', fischen: 'hat Geduld am Wasser', holz: 'kräftig mit der Axt', stein: 'stark wie ein Ochse', bauen: 'baut flink und sauber', handwerk: 'geschickte Hände', feld: 'hat ein Händchen für Pflanzen' };
/** Welche Fähigkeit eine Arbeit braucht */
export const JOB_SKILL = { sammeln: 'sammeln', fasern: 'sammeln', kraeuter: 'sammeln', jagen: 'jagen', fischen: 'fischen', holz: 'holz', stein: 'stein', bauen: 'bauen', handwerk: 'handwerk', feld: 'feld' };
export function makeSkills() {
  const sk = {};
  for (const k of Object.keys(SKILL_NAMES)) sk[k] = +(0.8 + rnd() * 0.25).toFixed(2);
  const keys = Object.keys(SKILL_NAMES).sort(() => rnd() - 0.5);
  const nStrong = rnd() < 0.45 ? 2 : 1;
  for (let i = 0; i < nStrong; i++) sk[keys[i]] = +(1.3 + rnd() * 0.3).toFixed(2);
  sk[keys[nStrong]] = +(0.5 + rnd() * 0.15).toFixed(2);
  if (rnd() < 0.4) sk[keys[nStrong + 1]] = +(0.55 + rnd() * 0.15).toFixed(2);
  return sk;
}
export function skillOf(p, job) { const k = JOB_SKILL[job]; return k ? (p.skill?.[k] ?? 1) : 1; }
/** Beschreibung fürs Personen-Panel */
export function traitsOf(p) {
  const e = Object.entries(p.skill ?? {});
  return {
    strong: e.filter(([, v]) => v >= 1.25).sort((a, b) => b[1] - a[1]).map(([k]) => ({ k, name: SKILL_NAMES[k], txt: STRONG_TXT[k] })),
    weak: e.filter(([, v]) => v < 0.72).map(([k]) => ({ k, name: SKILL_NAMES[k] })),
  };
}
/** Passt die Arbeit nicht zum Naturell, wird öfter gefaulenzt. Liefert true, wenn die Person gerade keine Lust hat. */
export function lazyCheck(s, p, job) {
  const f = skillOf(p, job);
  if (f >= 0.8 || p.player) return false;
  if (rnd() >= (0.85 - f) * 1.4) return false;
  const now = G.absHours(s.time);
  p.task = { k: 'idle', until: now + 0.6 + rnd() * 1.2, sit: true };
  p.path = null;
  p.act = `Hat keine Lust auf ${D.jobs[job]?.name ?? job} (liegt ${p.name} nicht)`;
  return true;
}

// ---------- Hilfen ----------
export function hasTech(s, t) { return !t || !!s.game.techs?.[t]; }
export function doneOf(s, type) { return s.game.buildings.filter((b) => b.done && b.type === type); }
export function hasDone(s, type) { return s.game.buildings.some((b) => b.done && b.type === type); }
export const EDIBLE = ['nahrung', 'gemuese', 'brot', 'getreide'];
export function foodValue(k) { return k === 'nahrung' ? 1 : D.resources[k]?.food ?? 0; }
export function edibleUnits(s) { let n = 0; for (const k of EDIBLE) n += (s.game.stock[k] ?? 0) * foodValue(k); return n; }
function adults(s) { return G.members(s).filter((p) => !p.child); }
function count(s, res, amt) { const c = s.game.counts; c[res] = (c[res] ?? 0) + amt; }
export function countAdd(s, res, amt) { count(s, res, amt); }
function variety(s) { return ['nahrung', 'gemuese', 'brot'].filter((k) => (s.game.stock[k] ?? 0) >= 1).length; }
function cover(s, res, perPerson) { const n = Math.max(1, G.members(s).length); return clamp((s.game.stock[res] ?? 0) / (n * perPerson), 0, 1); }

/** Gebäude darf gebaut werden? (Stufe, Entdeckung) – liefert Fehlertext oder null */
export function lockReason(s, type) {
  const def = D.buildings[type];
  if (!def) return 'Unbekannt';
  if (def.stage && !stageAt(s, def.stage)) return `Ab Stufe ${stageLabel(def.stage)}`;
  if (def.req && !hasTech(s, def.req)) {
    const t = D.techs?.[def.req] ?? D.research?.[def.req];
    return `Braucht ${D.techs?.[def.req] ? 'Entdeckung' : 'Forschung'}: ${t?.name ?? def.req}`;
  }
  return null;
}
export function jobLocked(s, job) {
  const j = D.jobs[job];
  if (!j) return true;
  if (j.stage && !stageAt(s, j.stage)) return true;
  if (j.req && !hasTech(s, j.req)) return true;
  return false;
}
function stageLabel(k) { return { stamm: 'Stamm', dorf: 'Dorf', stadt: 'Stadt', sippe: 'Sippe', land: 'Land' }[k] ?? k; }

// ---------- Produktivität ----------
/** Faktor für Arbeitstempo: Schwierigkeit, Zufriedenheit, Werkzeug, Bildung */
export function workMul(s, p, kind) {
  const g = s.game;
  let m = G.DF(s).work;
  if (stageAt(s, 'stamm')) {
    m *= 0.78 + (p.mood ?? 60) / 230;
    if ((g.stock.werkzeug ?? 0) >= 1) m *= 1 + V().toolBonus;
    m *= 1 + (p.edu ?? 0) / 400;
    if (kind === 'craft' && g.techs.mathematik) m *= 1.1;
    if (kind === 'build' && g.techs.baukunst) m *= 1.25;
    if (g.econ && D.economy.publicJobs.includes(p.job) && g.econ.treasury <= 0) m *= 0.7; // kein Lohn
    m *= N.lawWork(s, kind);
    m *= I.workMul(s, kind);
  }
  return m;
}

// ---------- Kapazität ----------
export function addBaseCaps(cap) {
  for (const [k, r] of Object.entries(D.resources)) if (cap[k] == null) cap[k] = r.base ?? 999;
  return cap;
}

// ---------- Essen ----------
/** Isst eine Mahlzeit aus dem Vorrat; abwechselnd, wenn möglich. Liefert Sättigung oder 0. */
export function eatFromStock(s, p) {
  const g = s.game;
  const opts = EDIBLE.filter((k) => (g.stock[k] ?? 0) >= 1);
  if (!opts.length) return 0;
  opts.sort((a, b) => (a === 'getreide') - (b === 'getreide') || (a === p.lastFood) - (b === p.lastFood) || foodValue(b) - foodValue(a));
  const k = opts[0];
  g.stock[k] -= 1;
  p.lastFood = k;
  used(s, k, 1);
  pay(s, p, k, 1);
  return foodValue(k);
}

// ---------- Geld: Einkommen, Ausgaben ----------
function used(s, k, amt) { const e = s.game.econ; if (e) e.today[k] = (e.today[k] ?? 0) + amt; }
export function usedRes(s, k, amt) { used(s, k, amt); }
export function price(s, k) { const e = s.game.econ; return e ? e.prices[k] ?? D.economy.base[k] ?? 1 : D.economy?.base?.[k] ?? 1; }
function pay(s, p, k, amt) {
  const e = s.game.econ;
  if (!e || p.child) return;
  const cost = price(s, k) * amt;
  if ((p.coins ?? 0) >= cost) { p.coins -= cost; e.pool += cost; e.spent += cost; }
  else { e.pool += p.coins ?? 0; e.spent += p.coins ?? 0; p.coins = 0; p.poor = G.absHours(s.time) + 48; }
}
/** Einkommen aus Arbeit: Der Markt (Händlerkasse) kauft die Ware zum Marktpreis.
 *  Geld entsteht nicht neu: Was die Leute für Essen und Waren zahlen, landet in der Händlerkasse
 *  und wird an die Erzeuger ausgezahlt. Ist die Kasse leer, ist der Markt gesättigt. Steuer geht an die Staatskasse. */
export function earn(s, p, value) {
  const e = s.game.econ;
  if (!e || value <= 0) return;
  value = Math.min(value, e.pool * 0.12);
  if (value <= 0.001) return;
  e.pool -= value;
  const tax = value * N.taxRate(s, p) / 100;
  e.treasury += tax * N.taxBonus(s);
  e.taxToday += tax * N.taxBonus(s);
  N.budAdd(s, 'steuern', tax * N.taxBonus(s));
  p.coins = (p.coins ?? 0) + value - tax;
  p.earned = (p.earned ?? 0) + value - tax;
}
export function earnGoods(s, p, res, amt) { if (s.game.econ) earn(s, p, price(s, res) * amt); }

// ---------- Tägliche Abläufe ----------
export function daily(s) {
  const g = s.game;
  if (!stageAt(s, 'stamm')) return;
  g.villageDays++;
  growCrops(s);
  wearGoods(s);
  houseWood(s);
  diseaseDaily(s);
  birthsAndGrowth(s);
  checkDiscoveries(s);
  educationDaily(s);
  economyDaily(s);
  spoilExtra(s);
}

export function hourly(s) {
  const g = s.game;
  if (!stageAt(s, 'stamm')) return;
  updateSatisfaction(s);
  researchHourly(s);
  // Feuer am Versammlungsplatz brennt bei Festen und abends
  const now = G.absHours(s.time);
  const h = s.time.hour;
  for (const b of doneOf(s, 'versammlungsplatz')) {
    const want = (g.fest.until > now && (h >= 17 || h < 2)) || (h >= 19 && h < 23 && G.members(s).length >= 6);
    if (!!b.burning !== want) { b.burning = want; G.markBuildingsDirty(); }
  }
  docksHourly(s);
  // Wachen gehen Streife: aktiv solange sie arbeiten
  for (const b of g.buildings) {
    if (!b.done || !D.buildings[b.type]?.job) continue;
    const working = g.people.some((p) => p.task?.id === b.id && p.task.phase === 'work');
    if (!!b.active !== working && b.type !== 'heiler') { b.active = working; G.markBuildingsDirty(); }
  }
}

// ---------- Boote ----------
/** Fischen nahe einem Bootssteg bringt mehr */
export function dockBonus(s, tile) {
  const W = s.world.w, x = tile % W, y = (tile / W) | 0;
  return s.game.buildings.some((b) => b.done && b.type === 'bootssteg' && Math.abs(b.x - x) + Math.abs(b.y - y) <= 14) ? 1.6 : 1;
}
function docksHourly(s) {
  const g = s.game;
  for (const b of g.buildings) {
    if (!b.done || (b.type !== 'bootssteg' && b.type !== 'hafen')) continue;
    const on = b.type === 'hafen' ? !!g.expedition : g.people.some((p) => p.task?.k === 'gather' && p.task.job === 'fischen' && Math.abs(p.x - b.x) + Math.abs(p.y - b.y) <= 14);
    if (!!b.active !== on) { b.active = on; G.markBuildingsDirty(); }
  }
}

// Nicht-Nahrung verdirbt langsam (Getreide, Mehl, Bier) und die Gemüse/Brot-Vorräte
function spoilExtra(s) {
  const g = s.game;
  const pottery = (g.stock.keramik ?? 0) >= 2 ? 0.7 : 1;
  const silo = hasDone(s, 'kornspeicher') ? 0.6 : 1;
  for (const [k, r] of Object.entries(D.resources)) {
    if (!r.spoil || !g.stock[k]) continue;
    const f = r.spoil * pottery * (k === 'getreide' || k === 'mehl' ? silo : 1) * G.DF(s).spoil;
    g.stock[k] = Math.max(0, g.stock[k] - Math.max(0.05, g.stock[k] * f));
  }
}

// ---------- Felder und Gärten ----------
function cropDef(b) { return D.buildings[b.type]?.crop; }
export function fieldVariant(b) {
  const c = b.crop;
  if (!c || !b.done) return null;
  if (c.st === 'reif') return 'r';
  if (c.st === 'saat') return c.g < 0.3 ? 's1' : c.g < 0.7 ? 's2' : 's3';
  return 'b';
}
function growCrops(s) {
  const g = s.game;
  const se = G.seasonIdx(s.time);
  let frost = 0, rotten = 0, ripe = 0;
  for (const b of g.buildings) {
    const cd = cropDef(b);
    if (!cd || !b.done) continue;
    b.crop ??= { st: 'brach', g: 0 };
    const c = b.crop;
    const before = fieldVariant(b);
    if (c.st === 'saat') {
      if (se === 3) { c.st = 'brach'; c.g = 0; frost++; }
      else {
        const rate = [1, 1.15, 0.55, 0][se] * (g.weather.kind === 'regen' ? 1.1 : 1);
        c.g += rate / cd.days;
        if (g.weather.kind === 'sturm' && rnd() < 0.2) c.g = Math.max(0, c.g - 0.12);
        if (c.g >= 1) { c.st = 'reif'; c.ripe = 0; ripe++; }
      }
    } else if (c.st === 'reif') {
      c.ripe = (c.ripe ?? 0) + 1;
      if (c.ripe > 24 || se === 3 && c.ripe > 6) { c.st = 'brach'; c.g = 0; rotten++; }
    }
    if (fieldVariant(b) !== before) G.markBuildingsDirty();
  }
  if (frost) G.pushEvent('toast', `Frost: Die Saat auf ${frost} ${frost === 1 ? 'Feld' : 'Feldern'} ist erfroren. Im Frühling neu säen.`);
  if (rotten) G.pushEvent('toast', `${rotten} ${rotten === 1 ? 'Feld wurde' : 'Felder wurden'} nicht rechtzeitig geerntet: die Ernte ist verdorben.`);
  if (ripe) G.pushEvent('tip', `Erntezeit: ${ripe} ${ripe === 1 ? 'Feld ist' : 'Felder sind'} reif. Leute mit „Feldarbeit“ ernten.`, { key: 'ripe' });
  if (se === 0 && s.time.day % 30 === 1 && g.buildings.some((b) => cropDef(b) && b.done && b.crop?.st === 'brach')) {
    G.pushEvent('tip', 'Frühling: Zeit zum Säen! Gib ein paar Leuten „Feldarbeit“, bis Mitte Sommer kann gesät werden.', { key: 'sow' });
  }
}
function fieldNeedsWork(s, b) {
  const cd = cropDef(b);
  if (!cd || !b.done) return null;
  const c = b.crop ?? (b.crop = { st: 'brach', g: 0 });
  if (c.st === 'reif') return 'harvest';
  const doy = s.time.day % 120;
  if (c.st === 'brach' && doy < cd.sowUntil) return 'sow';
  return null;
}
export function fieldsNeedingWork(s) {
  return s.game.buildings.filter((b) => fieldNeedsWork(s, b));
}

// ---------- Abnutzung, Heizen ----------
function wearGoods(s) {
  const g = s.game, n = G.members(s).length, v = V();
  const wear = (k, per) => {
    if ((g.stock[k] ?? 0) <= 0) return;
    const amt = Math.min(g.stock[k], n * per);
    g.stock[k] -= amt;
    used(s, k, amt);
    if (g.econ) for (const p of G.members(s)) pay(s, p, k, per);
  };
  wear('werkzeug', v.toolWearPerPersonDay);
  wear('kleidung', v.clothWearPerPersonDay);
  wear('keramik', v.potteryWearPerPersonDay);
}
function houseWood(s) {
  const g = s.game;
  const T = G.temperature(s, g.camp.x, g.camp.y) + 5; // Mittagswert grob
  const houses = g.buildings.filter((b) => b.done && (D.buildings[b.type]?.shelter ?? 0) >= 0.85);
  if (T >= 10 || !houses.length) { g.coldHouses = false; return; }
  let need = houses.length * V().houseWoodPerDayCold;
  if (g.buildings.some((b) => b.done && b.type === 'badehaus')) need += 1;
  if (g.stock.holz >= need) { g.stock.holz -= need; used(s, 'holz', need); g.coldHouses = false; }
  else {
    if (!g.coldHouses) G.pushEvent('tip', 'Kein Brennholz für die Häuser: Sie bleiben kalt. Sammelt mehr Holz für den Winter.', { key: 'housewood' });
    g.stock.holz = 0; g.coldHouses = true;
  }
}

// ---------- Krankheiten ----------
function diseaseDaily(s) {
  const g = s.game, dz = V().disease;
  const ms = G.members(s);
  const se = G.seasonIdx(s.time);
  const bedsN = G.beds(s);
  const sickN = ms.filter((p) => p.sick).length;
  if (sickN) count(s, 'krank', sickN);
  let base = dz.base * G.DF(s).needs;
  const crowd = Math.max(0, ms.length / Math.max(1, bedsN) - 1);
  let f = 1 + crowd * dz.crowd;
  if (!hasDone(s, 'brunnen')) f += dz.noWell;
  if (variety(s) <= 1) f += dz.monotone;
  if (se === 3) f += dz.winter;
  if (hasDone(s, 'badehaus')) f *= 0.55;
  if (g.techs.hygiene) f *= 0.75;
  for (const p of ms) {
    if (p.sick) continue;
    let r = base * f + dz.contagion * sickN / Math.max(4, ms.length) * 2;
    if (p.needs.warmth < 30) r *= 1.6;
    if (p.health > 85) r *= 0.8;
    if (p.child) r *= 1.2;
    if (rnd() < r) {
      const k = se === 3 || se === 2 ? (rnd() < 0.6 ? 'husten' : 'fieber') : (!hasDone(s, 'brunnen') && rnd() < 0.5 ? 'ruhr' : rnd() < 0.5 ? 'fieber' : 'husten');
      const kd = dz.kinds[k];
      p.sick = { k, until: G.absHours(s.time) + kd.days * 24 * (0.7 + rnd() * 0.6), sev: kd.sev, treated: false };
      G.pushEvent('sick', p.player ? `Du hast ${kd.name} und musst dich schonen.` : `${p.name} hat ${kd.name} und muss sich schonen.`, { pid: p.id });
    }
  }
  const nowSick = ms.filter((p) => p.sick).length;
  if (nowSick >= 3 && nowSick >= ms.length * 0.25) {
    G.pushEvent('tip', `Eine Krankheit geht um (${nowSick} krank). Ein Brunnen, abwechslungsreiches Essen, genug Schlafplätze und ein Heiler helfen.`, { key: 'epidemic' });
  }
}
/** Pro Rechenschritt für kranke Personen. Liefert true, wenn die Person gestorben ist. */
export function sickTick(s, p, dt) {
  if (!p.sick) return false;
  const now = G.absHours(s.time);
  p.health -= p.sick.sev * dt * (p.task?.k === 'sleep' && p.task.asleep ? 0.5 : 1);
  if (now >= p.sick.until) {
    const name = D.village.disease.kinds[p.sick.k]?.name ?? 'Krankheit';
    p.sick = null;
    G.pushEvent('healed', `${p.player ? 'Du bist' : p.name + ' ist'} wieder gesund (${name} überstanden).`, { pid: p.id });
    return false;
  }
  if (p.health <= 0 && !p.player) {
    const name = D.village.disease.kinds[p.sick.k]?.name ?? 'einer Krankheit';
    p.status = 'gone';
    s.game.grief = now + 72;
    s.game.stats.died = (s.game.stats.died ?? 0) + 1;
    G.pushEvent('death', `${p.name} ist an ${name} gestorben. Das ganze Dorf trauert.`, { pid: p.id });
    return true;
  }
  if (p.health <= 1 && p.player) p.health = 1; // du selbst stirbst nicht
  return false;
}

// ---------- Geburten, Kinder ----------
function birthsAndGrowth(s) {
  const g = s.game, v = V();
  const now = G.absHours(s.time);
  for (const p of G.members(s)) {
    if (p.child && now - (p.born ?? now) >= v.childYears * 120 * 24) {
      p.child = false; p.age = 14; p.job = 'auto';
      newcomerCoins(s, p);
      G.pushEvent('joined', `${p.name} ist herangewachsen und packt jetzt mit an.`, { pid: p.id });
    }
  }
  const ad = adults(s);
  const ms = G.members(s);
  if (ad.length < 4 || G.foodDays(s) < v.birthMinFoodDays || G.beds(s) <= ms.length || g.sat.total < 50) return;
  const kids = ms.length - ad.length;
  if (kids > ad.length * 0.5) return;
  if (rnd() < v.birthChancePerDay * Math.min(2, ad.length / 8) * (g.sat.total / 70)) {
    const mum = ad[Math.floor(rnd() * ad.length)];
    const c = G.newPerson(s, Math.round(mum.x), Math.round(mum.y), false);
    c.child = true; c.age = 0; c.job = 'frei'; c.born = now;
    c.needs = { hunger: 90, thirst: 90, warmth: 90, energy: 90 };
    g.people.push(c);
    G.pushEvent('birth', `Ein Kind ist geboren: ${c.name}. ${mum.player ? 'Deine' : mum.name + 's'} Familie freut sich.`, { pid: c.id });
  }
}

// ---------- Entdeckungen (durch Tun) ----------
function checkDiscoveries(s) {
  const g = s.game;
  for (const [k, t] of Object.entries(D.techs ?? {})) {
    if (g.techs[k] || (t.stage && !stageAt(s, t.stage))) continue;
    const ok = Object.entries(t.by ?? {}).every(([c, n]) => (g.counts[c] ?? 0) >= n);
    if (ok) {
      g.techs[k] = true;
      G.pushEvent('discovery', `Entdeckung: ${t.name}! ${t.desc} Neu: ${t.unlocks}.`, { tech: k });
    }
  }
}
export function discoveryProgress(s) {
  const g = s.game;
  return Object.entries(D.techs ?? {}).map(([k, t]) => ({
    key: k, name: t.name, desc: t.desc, unlocks: t.unlocks, done: !!g.techs[k], open: !t.stage || stageAt(s, t.stage),
    parts: Object.entries(t.by ?? {}).map(([c, n]) => ({ label: D.counterNames?.[c] ?? c, have: Math.floor(Math.min(n, g.counts[c] ?? 0)), need: n })),
  }));
}

// ---------- Forschung (ab Dorf) ----------
function researchHourly(s) {
  const g = s.game;
  const r = g.research;
  if (!r.cur || g.techs[r.cur]) { r.cur = null; return; }
  const t = D.research?.[r.cur];
  if (!t) { r.cur = null; return; }
  const need = t.cost - (r.prog[r.cur] ?? 0);
  const use = Math.min(need, g.wissen);
  if (use > 0) { g.wissen -= use; r.prog[r.cur] = (r.prog[r.cur] ?? 0) + use; }
  if ((r.prog[r.cur] ?? 0) >= t.cost - 1e-6) {
    g.techs[r.cur] = true;
    G.pushEvent('discovery', `Erforscht: ${t.name}! Neu: ${t.unlocks}.`, { tech: r.cur });
    if (r.cur === 'muenzgeld') G.pushEvent('tip', 'Mit Münzgeld könnt ihr einen Marktplatz bauen. Dann beginnt die Geldwirtschaft.', { key: 'muenz' });
    r.cur = null;
    const next = researchList(s).filter((x) => x.avail && !x.done).sort((a, b) => a.cost - b.cost)[0];
    if (next) { r.cur = next.key; G.pushEvent('tip', `Die Gelehrten forschen jetzt an ${next.name}. Ändern könnt ihr das im Überblick → Wissen.`, { key: 'research-next' }); }
  }
}
export function researchList(s) {
  const g = s.game;
  return Object.entries(D.research ?? {}).map(([k, t]) => ({
    key: k, name: t.name, desc: t.desc, unlocks: t.unlocks, cost: t.cost, prog: Math.floor(g.research.prog[k] ?? 0),
    done: !!g.techs[k], cur: g.research.cur === k,
    avail: (t.needs ?? []).every((n) => g.techs[n]), needs: (t.needs ?? []).map((n) => (D.research[n] ?? D.techs[n])?.name ?? n),
  }));
}

// ---------- Bildung ----------
function educationDaily(s) {
  const g = s.game, ed = D.education;
  if (!ed) return;
  let seats = 0;
  for (const b of doneOf(s, 'schule')) if ((b.taught ?? 0) >= 2) seats += D.buildings.schule.seats;
  for (const b of doneOf(s, 'schule')) b.taught = 0;
  if (!seats) return;
  const ms = G.members(s).filter((p) => p.job !== 'lehren').sort((a, b) => (b.child - a.child) || (a.edu - b.edu));
  for (const p of ms.slice(0, seats)) p.edu = clamp((p.edu ?? 0) + (p.child ? ed.perDayChild : ed.perDayStudent) * N.lawEdu(s) * I.eduMul(s), 0, 100);
}

// ---------- Zufriedenheit ----------
const WEIGHTS = {
  stamm: { sicherheit: 0.1, unterkunft: 0.12, gesundheit: 0.12, gemeinschaft: 0.14, abwechslung: 0.1 },
  dorf: { sicherheit: 0.1, unterkunft: 0.1, gesundheit: 0.12, gemeinschaft: 0.12, abwechslung: 0.1, wohlstand: 0.1 },
  stadt: { sicherheit: 0.09, unterkunft: 0.09, gesundheit: 0.1, gemeinschaft: 0.1, abwechslung: 0.09, wohlstand: 0.12, bildung: 0.09 },
};
WEIGHTS.land = WEIGHTS.stadt;
WEIGHTS.imperium = { ...WEIGHTS.stadt, umwelt: 0.07 };
WEIGHTS.planetar = WEIGHTS.imperium;
WEIGHTS.superintelligenz = WEIGHTS.imperium;
export const SAT_LABEL = { sicherheit: 'Sicherheit', unterkunft: 'Unterkunft', gesundheit: 'Gesundheit', gemeinschaft: 'Gemeinschaft', abwechslung: 'Abwechslung beim Essen', wohlstand: 'Wohlstand (Kleidung, Töpferware, Werkzeug)', bildung: 'Bildung', umwelt: 'Umwelt (Luft, Klima)' };
function weights(s) { return WEIGHTS[s.stage] ?? null; }

export function updateSatisfaction(s) {
  const g = s.game;
  const ms = G.members(s);
  const n = Math.max(1, ms.length);
  const now = G.absHours(s.time);
  const parts = {};
  const guards = g.people.filter((p) => p.task?.k === 'patrol').length;
  parts.sicherheit = clamp((g.attract.parts.sicherheit ?? 0) * 5 + guards * 8, 0, 100);
  parts.unterkunft = clamp((G.beds(s) / n) * 100 - (g.coldHouses ? 30 : 0), 0, 100);
  const sick = ms.filter((p) => p.sick).length;
  parts.gesundheit = clamp(100 - (sick / n) * 220 + (hasDone(s, 'heiler') ? 10 : 0) + (hasDone(s, 'brunnen') ? 10 : -10) + (hasDone(s, 'badehaus') ? 10 : 0), 0, 100);
  const beer = (g.stock.bier ?? 0) >= n * 0.2;
  parts.gemeinschaft = clamp((hasDone(s, 'versammlungsplatz') ? 45 : 0) + (g.fest.until > now ? 35 : 0) + (beer ? 10 : 0) + (hasDone(s, 'taverne') && beer ? 15 : 0) - (g.grief > now ? 25 : 0), 0, 100);
  parts.abwechslung = clamp((variety(s) / 3) * 100, 0, 100);
  parts.wohlstand = clamp(cover(s, 'kleidung', 0.5) * 45 + cover(s, 'keramik', 0.4) * 30 + cover(s, 'werkzeug', 0.3) * 25, 0, 100);
  const avgEdu = ms.reduce((a, p) => a + (p.edu ?? 0), 0) / n;
  parts.bildung = clamp((hasDone(s, 'schule') ? 40 : 0) + avgEdu * 0.4 + (hasDone(s, 'bibliothek') ? 20 : 0), 0, 100);
  N.lawSat(s, parts);
  I.satParts(s, parts);
  const w = weights(s) ?? WEIGHTS.stamm;
  const shown = {};
  for (const k of Object.keys(w)) shown[k] = Math.round(parts[k]);
  g.sat.parts = shown;
  g.sat.all = parts;
  const avg = ms.length ? ms.reduce((a, p) => a + (p.mood ?? 60), 0) / ms.length : 60;
  g.sat.total = Math.round(avg);
}

/** Stimmung einer Person ab dem Stamm: Grundbedürfnisse plus die Ebenen darüber. */
export function personMood(s, p, survival) {
  const g = s.game;
  const w = weights(s);
  if (!w) return null;
  const parts = g.sat.all ?? {};
  let ws = 1;
  let m = 0;
  for (const [k, v] of Object.entries(w)) { m += (parts[k] ?? 50) * v; ws -= v; }
  m += survival * ws;
  const now = G.absHours(s.time);
  if (p.sick) m -= 12;
  if (g.grief > now) m -= 8;
  if (g.fest.until > now) m += 6;
  if (p.poor > now) m -= 10;
  if (g.econ) {
    const cls = p.cls;
    const e = g.econ;
    const tx = N.taxRate(s, p);
    if (cls === 'handwerker' && tx > 20) m -= (tx - 20) * 0.5;
    if (cls === 'elite' && tx > 25) m -= (tx - 25) * 0.6;
    m += N.lawMood(s, p);
    m += I.mood(s, p);
    if (cls === 'bauern' && (e.gini ?? 0) > 0.35) m -= Math.min(12, (e.gini - 0.35) * 30);
    if (cls === 'gelehrte') m += hasDone(s, 'bibliothek') ? 6 : -4;
    if (cls === 'elite') m += p.task?.shelter >= 0.95 || g.buildings.some((b) => b.done && b.type === 'fachwerkhaus') ? 4 : -6;
    if (D.economy.publicJobs.includes(p.job) && e.treasury <= 0) m -= 10;
  }
  m = m * 0.9 + p.health * 0.1;
  return clamp(Math.round(m), 0, 100);
}

// ---------- Stufen ----------
export function stageCheck(s) {
  const g = s.game;
  const n = G.members(s).length;
  if (s.stage === 'stamm') {
    const st = D.stages.dorf;
    if (reqStatus(s, 'dorf').every((r) => r.ok)) {
      s.stage = 'dorf';
      G.pushEvent('stage', st.text, { stage: 'dorf' });
    }
  } else if (s.stage === 'dorf' && D.stages.stadt) {
    if (reqStatus(s, 'stadt').every((r) => r.ok)) {
      s.stage = 'stadt';
      G.pushEvent('stage', D.stages.stadt.text, { stage: 'stadt' });
    }
  } else {
    const nx = nextStage(s);
    if (nx && nx !== 'dorf' && nx !== 'stadt' && reqStatus(s, nx).every((r) => r.ok)) {
      s.stage = nx;
      G.pushEvent('stage', D.stages[nx].text, { stage: nx });
    }
  }
  void n;
}
export function nextStage(s) { const n = { stamm: 'dorf', dorf: 'stadt', stadt: 'land', land: 'imperium', imperium: 'planetar' }[s.stage]; return n && D.stages?.[n] ? n : null; }
/** Bedingungen für die nächste Stufe, für Anzeige und Prüfung */
export function reqStatus(s, stage) {
  const g = s.game;
  const st = D.stages?.[stage];
  if (!st) return [];
  const n = G.members(s).length;
  const out = [];
  out.push({ label: `${st.people} Menschen`, have: `${n}`, ok: n >= st.people });
  for (const t of st.techs ?? []) out.push({ label: `Entdeckung: ${D.techs[t].name}`, ok: !!g.techs[t] });
  for (const t of st.research ?? []) out.push({ label: `Forschung: ${D.research[t].name}`, ok: !!g.techs[t] });
  for (const b of st.buildings ?? []) out.push({ label: D.buildings[b].name, ok: hasDone(s, b) });
  if (st.harvests) out.push({ label: 'Eine Ernte eingebracht', ok: g.harvests >= st.harvests });
  if (st.satisfaction) out.push({ label: `Zufriedenheit ${st.satisfaction}`, have: `${g.sat.total}`, ok: g.sat.total >= st.satisfaction });
  if (st.allies) { const a = N.alliesCount(s); out.push({ label: `${st.allies} Verbündeter oder Vasall`, have: `${a}`, ok: a >= st.allies }); }
  if (st.provinces) { const pv = I.ownedProvinces(s); out.push({ label: `${st.provinces} Provinzen (mit Kernland)`, have: `${pv}`, ok: pv >= st.provinces }); }
  if (st.foodDays) out.push({ label: `Vorrat für ${st.foodDays} Tage`, have: `${Math.floor(G.foodDays(s))}`, ok: G.foodDays(s) >= st.foodDays });
  return out;
}

// ---------- Zuwanderer je Stufe ----------
export function wandererGroup(s) {
  if (s.stage === 'stamm') return { size: 1 + Math.floor(rnd() * 3), kind: 'familie' };
  if (s.stage === 'dorf') return { size: 1 + (rnd() < 0.4 ? 1 : 0), kind: 'handwerker' };
  if (s.stage === 'stadt') return { size: 1 + (rnd() < 0.5 ? 1 : 0), kind: rnd() < 0.5 ? 'haendler' : 'gelehrter' };
  if (stageAt(s, 'imperium')) return { size: 1 + Math.floor(rnd() * 3), kind: rnd() < 0.35 ? 'familie' : rnd() < 0.5 ? 'gelehrter' : rnd() < 0.5 ? 'haendler' : 'handwerker' };
  if (s.stage === 'land') return { size: 1 + Math.floor(rnd() * 3), kind: rnd() < 0.4 ? 'familie' : rnd() < 0.5 ? 'haendler' : 'handwerker' };
  return { size: 1, kind: 'wanderer' };
}
export function attractExtra(s, parts) {
  const g = s.game;
  if (!stageAt(s, 'stamm')) return;
  const now = G.absHours(s.time);
  parts.gemeinschaft = clamp((hasDone(s, 'versammlungsplatz') ? 10 : 0) + (g.fest.until > now ? 6 : 0) + ((g.stock.bier ?? 0) > 2 ? 4 : 0), 0, 20);
  const ms = G.members(s);
  const sick = ms.filter((p) => p.sick).length;
  parts.gesundheit = clamp(14 - (sick / Math.max(1, ms.length)) * 40 + (hasDone(s, 'heiler') ? 3 : 0) + (hasDone(s, 'brunnen') ? 3 : 0), 0, 20);
  if (stageAt(s, 'dorf')) {
    const shops = g.buildings.filter((b) => b.done && D.buildings[b.type]?.prod).length;
    parts.handwerk = clamp(shops * 2.5 + (g.econ ? 4 : 0), 0, 20);
  }
  if (stageAt(s, 'stadt')) parts.bildung = clamp((hasDone(s, 'schule') ? 8 : 0) + (hasDone(s, 'bibliothek') ? 6 : 0) + (hasDone(s, 'markt') ? 6 : 0), 0, 20);
}

// ---------- Arbeit: Felder, Werkstätten, Heilen, Forschen, Lehren, Wache ----------
function claimedBy(s, b, p) { return s.game.people.filter((q) => q !== p && q.task?.id === b.id && ['craft', 'farm', 'study', 'patrol'].includes(q.task.k)).length; }

/** Werkstätten, die im Selbstständig-Modus das gerade wichtigste Produkt wählen statt das erste machbare */
const BEST = new Set(['waffenschmiede', 'fabrik']);
export const STUDY = { forschen: ['schreibstube', 'universitaet', 'ki_labor'], lehren: ['schule'], wache: ['wache'], krieger: ['kaserne'] };
const eduOk = (b, p) => !D.buildings[b.type]?.minEdu || (p?.edu ?? 0) >= D.buildings[b.type].minEdu;
export function freeSlots(s, type, p) {
  const types = Array.isArray(type) ? type : [type];
  let n = 0;
  for (const b of s.game.buildings) if (b.done && types.includes(b.type) && !(b.staff === 'fest' && p?.post !== b.id) && eduOk(b, p)) n += Math.max(0, (D.buildings[b.type].workers ?? 1) - claimedBy(s, b, p));
  return n;
}
/** Welche Werkstatt ist für diese Person gerade am sinnvollsten? */
function pickWorkshop(s, p, job) {
  const g = s.game;
  let best = null, bv = 0.05;
  const cap = G.capacity(s);
  const n = Math.max(1, G.members(s).length);
  for (const b of g.buildings) {
    const def = D.buildings[b.type];
    if (!b.done || !def?.prod) continue;
    if ((def.job ?? 'handwerk') !== job) continue;
    if (claimedBy(s, b, p) >= (def.workers ?? 1)) continue;
    if (b.staff === 'fest' && p.post !== b.id) continue; // fest besetzt: nur eingeteilte Leute
    if (!eduOk(b, p)) continue; // Fachleute nötig (z. B. Chipfabrik)
    let bestR = null, bestV = 0;
    for (let ri = 0; ri < def.prod.length; ri++) {
      if (b.mode != null && b.mode !== ri) continue; // Produkt von Hand gewählt
      const r = def.prod[ri];
      if (!Object.entries(r.in).every(([k, v]) => (g.stock[k] ?? 0) >= v + (k === 'holz' ? 2 : 0))) continue;
      let val = 0;
      for (const [k, v] of Object.entries(r.out)) {
        const target = b.mode != null ? (cap[k] ?? 999) : Math.min(cap[k] ?? 999, targetStock(s, k, n));
        const need = clamp(1 - (g.stock[k] ?? 0) / Math.max(1, target), 0, 1);
        let w = need * v;
        if (g.econ) w *= 0.5 + 0.5 * price(s, k) / (D.economy.base[k] ?? 1);
        if (b.mode == null && g.armsPref && (k === 'waffen' || k === 'schilde')) w *= g.armsPref === k ? 1.6 : 0.6;
        val = Math.max(val, w);
      }
      if (val > bestV) { bestV = val; bestR = ri; }
      if (b.mode == null && !BEST.has(b.type)) break; // erstes machbares Rezept
    }
    if (bestR != null) {
      let val = bestV / (1 + dist(p, b) / 30);
      if (p.post === b.id) val = val * 3 + 0.5;
      if (val > bv) { bv = val; best = { b, ri: bestR }; }
    }
  }
  return best;
}
/** Wie viele Werkstätten (für diesen Job) könnten jetzt sinnvoll arbeiten? */
export function craftDemand(s, job, p) {
  const g = s.game;
  const cap = G.capacity(s);
  const n = Math.max(1, G.members(s).length);
  let c = 0;
  for (const b of g.buildings) {
    const def = D.buildings[b.type];
    if (!b.done || !def?.prod || (def.job ?? 'handwerk') !== job) continue;
    if (claimedBy(s, b, p) >= (def.workers ?? 1)) continue;
    if (b.staff === 'fest' && p?.post !== b.id) continue;
    if (!eduOk(b, p)) continue;
    const feas = def.prod.filter((r, ri) => (b.mode == null || b.mode === ri) && Object.entries(r.in).every(([k, v]) => (g.stock[k] ?? 0) >= v + (k === 'holz' ? 2 : 0)));
    const rs = BEST.has(b.type) ? feas : feas.slice(0, 1);
    if (rs.some((r) => Object.keys(r.out).some((k) => (g.stock[k] ?? 0) < (b.mode != null ? (cap[k] ?? 999) : Math.min(cap[k] ?? 999, targetStock(s, k, n))) * 0.95))) c++;
  }
  return c;
}
/** Wie viel von einem Gut auf Vorrat liegen soll */
export function targetStock(s, k, n) {
  if (k === 'waffen' || k === 'schilde') {
    const fighters = s.game.people.filter((q) => q.status === 'member' && (q.job === 'krieger' || q.job === 'wache' || q.task?.k === 'patrol')).length;
    const hunters = s.game.people.filter((q) => q.status === 'member' && (q.job === 'jagen' || q.task?.job === 'jagen')).length;
    return k === 'waffen' ? Math.ceil(fighters + hunters + n * 0.25 + 3) : Math.ceil(fighters + n * 0.15 + 2);
  }
  const t = { maschinen: 12 + n * 0.15, eisen: 30, kohle: 30, erz: 24, buecher: 6 + n * 0.3, energie: 60, silizium: 16, chips: 30, treibstoff: 60, oel: 30, mehl: 12, brot: n * 3, gemuese: n * 2, lehm: 20, keramik: n * 0.8 + 4, bretter: 30, werkzeug: n * 0.6 + 3, leder: 8, stoff: 8, kleidung: n * 0.8 + 2, medizin: 4 + n * 0.2, bier: n * 0.8 + 4 };
  return t[k] ?? 20;
}
/** Fehlendes Rohmaterial für eine Werkstatt: welcher Sammeljob hilft? */
function missingInputJob(s, job) {
  const g = s.game;
  const gatherFor = { holz: 'holz', stein: 'stein', fasern: 'fasern', wasser: 'wasser', kraeuter: 'kraeuter', felle: 'jagen', getreide: 'feld' };
  for (const b of g.buildings) {
    const def = D.buildings[b.type];
    if (!b.done || !def?.prod || (def.job ?? 'handwerk') !== job) continue;
    for (const [k, v] of Object.entries(def.prod[0].in)) if ((g.stock[k] ?? 0) < v + 1 && gatherFor[k] && !jobLocked(s, gatherFor[k])) return gatherFor[k];
  }
  return null;
}

/** Startet die neuen Arbeiten. true = erledigt (Aufgabe gesetzt oder bewusst nichts). */
export function startJobV(s, p, job) {
  const g = s.game;
  if (job === 'feld') {
    const fields = fieldsNeedingWork(s).filter((b) => !g.people.some((q) => q !== p && q.task?.id === b.id));
    if (!fields.length) { fallbackGather(s, p, 'sammeln'); return true; }
    fields.sort((a, b) => (fieldNeedsWork(s, b) === 'harvest') - (fieldNeedsWork(s, a) === 'harvest') || dist(p, a) - dist(p, b));
    const b = fields[0];
    const mode = fieldNeedsWork(s, b);
    const cd = cropDef(b);
    p.task = { k: 'farm', id: b.id, mode, left: mode === 'sow' ? cd.sowWork : cd.harvestWork, job };
    p.path = G.pathTo(s, p, b.x, b.y);
    p.act = mode === 'sow' ? `Sät auf dem ${D.buildings[b.type].name}` : `Erntet ${D.buildings[b.type].name}`;
    return true;
  }
  if (job === 'krieger') return startStudy(s, p, job);
  if (job === 'handwerk' || job === 'heilen' || job === 'forschen' || job === 'lehren' || job === 'wache') {
    if (job === 'heilen' && startHeal(s, p)) return true;
    if (job === 'forschen' || job === 'lehren' || job === 'wache') return startStudy(s, p, job);
    const ws = pickWorkshop(s, p, job);
    if (ws) {
      const def = D.buildings[ws.b.type];
      p.task = { k: 'craft', id: ws.b.id, ri: ws.ri, phase: 'go', job };
      const sp = G.spotAround(s, ws.b, p, 1, 1.5);
      p.path = G.pathTo(s, p, sp.x, sp.y);
      p.act = `Geht zur ${def.name}`;
      return true;
    }
    const miss = missingInputJob(s, job);
    if (miss) { G.startJobRaw(s, p, miss); if (p.task) { p.act = `Holt Material (${D.jobs[miss].name})`; return true; } }
    if (job === 'heilen') { G.startJobRaw(s, p, 'kraeuter'); if (p.task) return true; }
    G.idle(s, p);
    p.act = 'Werkstätten haben gerade nichts zu tun';
    return true;
  }
  return false;
}
function fallbackGather(s, p, job) { G.startJobRaw(s, p, job); if (!p.task) G.idle(s, p); }

function startHeal(s, p) {
  const g = s.game;
  if ((g.stock.medizin ?? 0) < 1) return false;
  const now = G.absHours(s.time);
  const pat = G.members(s).filter((q) => q.sick && !q.sick.treated && q !== p && !g.people.some((o) => o.task?.k === 'heal' && o.task.pid === q.id));
  if (!pat.length) return false;
  const q = G.nearestOf(p, pat);
  p.task = { k: 'heal', pid: q.id, left: 1, job: 'heilen', since: now };
  p.path = G.pathTo(s, p, Math.round(q.x), Math.round(q.y));
  p.act = `Pflegt ${q.name}`;
  return true;
}
function startStudy(s, p, job) {
  const g = s.game;
  const types = STUDY[job];
  const type = types[0];
  const list = g.buildings.filter((b) => b.done && types.includes(b.type) && claimedBy(s, b, p) < (D.buildings[b.type].workers ?? 1) && !(b.staff === 'fest' && p.post !== b.id) && eduOk(b, p));
  if (!list.length) {
    G.idle(s, p);
    p.act = g.buildings.some((b) => types.includes(b.type) && b.staff === 'fest' && p.post !== b.id) ? `${D.buildings[type].name} ist fest besetzt` : g.buildings.some((b) => types.includes(b.type)) ? `Kein freier Platz (${D.buildings[type].name})` : `Braucht ein Gebäude: ${D.buildings[type].name}`;
    return true;
  }
  // Vorrang: eigener Posten, dann KI-Labor (wenn möglich), dann Universität, dann das nächste
  const rank = (b) => (b.id === p.post ? 0 : b.type === 'ki_labor' ? 1 : b.type === 'universitaet' ? 2 : 3);
  list.sort((a, b2) => rank(a) - rank(b2) || Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b2.x - p.x, b2.y - p.y));
  const b = list[0];
  const patrol = job === 'wache' || job === 'krieger';
  p.task = { k: patrol ? 'patrol' : 'study', id: b.id, phase: 'go', job, left: patrol ? 0 : 4 };
  const sp = G.spotAround(s, b, p, 1, 1.5);
  p.path = G.pathTo(s, p, sp.x, sp.y);
  p.act = { forschen: `Geht in: ${D.buildings[b.type].name}`, lehren: 'Geht zur Schule', wache: 'Geht zum Wachhaus', krieger: 'Geht zur Kaserne' }[job];
  return true;
}

/** Fortschritt der neuen Arbeiten. true = Task bekannt und behandelt. */
export function actV(s, p, dt) {
  const g = s.game;
  const t = p.task;
  const face = (b) => { const sx = (b.x - p.x) - (b.y - p.y); if (Math.abs(sx) > 0.05) p.dir = sx > 0 ? 1 : -1; };
  switch (t.k) {
    case 'farm': {
      const b = g.buildings.find((x) => x.id === t.id);
      if (!b || fieldNeedsWork(s, b) !== t.mode) { p.task = null; return true; }
      if (!G.move(s, p, dt)) return true;
      p.anim = 'work';
      t.left -= dt * workMul(s, p, 'farm') * (p.skill.feld ?? 1);
      if (t.left > 0) return true;
      const cd = cropDef(b);
      if (t.mode === 'sow') {
        b.crop = { st: 'saat', g: 0 };
        p.act = 'Hat gesät';
      } else {
        const amt = Math.round(cd.yield * ((g.stock.werkzeug ?? 0) >= 1 ? 1.15 : 1) * G.DF(s).work * I.cropMul(s) * (0.85 + rnd() * 0.3));
        b.crop = { st: 'brach', g: 0 };
        g.harvests++;
        p.carry = { res: cd.res, amt };
        count(s, cd.res, amt);
        earnGoods(s, p, cd.res, amt);
        G.pushEvent('harvest', `Ernte: ${amt} ${D.resources[cd.res].name} vom ${D.buildings[b.type].name}.`);
        G.startDeliver(s, p);
      }
      G.markBuildingsDirty();
      if (t.mode === 'sow') p.task = null;
      return true;
    }
    case 'craft': {
      const b = g.buildings.find((x) => x.id === t.id && x.done);
      const def = b && D.buildings[b.type];
      if (!b) { p.task = null; return true; }
      const r = def.prod[t.ri];
      if (t.phase === 'go') {
        if (!G.move(s, p, dt)) return true;
        if (!Object.entries(r.in).every(([k, v]) => (g.stock[k] ?? 0) >= v)) { p.task = null; return true; }
        for (const [k, v] of Object.entries(r.in)) { g.stock[k] -= v; used(s, k, v); }
        t.phase = 'work';
        t.left = r.h;
        b.active = true; G.markBuildingsDirty();
        p.act = `Arbeitet: ${def.name}`;
      }
      p.anim = 'work';
      face(b);
      t.left -= dt * workMul(s, p, 'craft') * (p.skill.handwerk ?? 1);
      if (t.left > 0) return true;
      const cap = G.capacity(s);
      let value = 0;
      for (const [k, v] of Object.entries(r.out)) {
        g.stock[k] = Math.min(cap[k] ?? 999, (g.stock[k] ?? 0) + v);
        count(s, k, v);
        value += price(s, k) * v;
      }
      if (g.econ) {
        let inV = 0;
        for (const [k, v] of Object.entries(r.in)) inV += price(s, k) * v;
        earn(s, p, Math.max(value * 0.25, value - inV * 0.85));
      }
      I.onCraft(s, b, def);
      b.active = false; G.markBuildingsDirty();
      p.task = null;
      return true;
    }
    case 'heal': {
      const q = g.people.find((x) => x.id === t.pid);
      if (!q || !q.sick || q.status !== 'member') { p.task = null; return true; }
      if (dist(p, q) > 1.6) {
        if (!p.path?.length || (t.repath ?? 0) <= G.absHours(s.time)) { p.path = G.pathTo(s, p, Math.round(q.x), Math.round(q.y)); t.repath = G.absHours(s.time) + 1; }
        G.move(s, p, dt);
        if (G.absHours(s.time) - t.since > 6) p.task = null;
        return true;
      }
      p.anim = 'work';
      face(q);
      t.left -= dt;
      if (t.left > 0) return true;
      if ((g.stock.medizin ?? 0) >= 1) {
        g.stock.medizin -= 1; used(s, 'medizin', 1);
        q.sick.treated = true;
        q.sick.sev *= 0.4;
        q.sick.until = Math.min(q.sick.until, G.absHours(s.time) + 20);
        q.health = Math.min(100, q.health + 15);
        count(s, 'krank', 1);
        G.pushEvent('toast', `${p.player ? 'Du hast' : p.name + ' hat'} ${q.player ? 'dich' : q.name} mit einem Heiltrank versorgt.`);
        if (g.econ && g.econ.treasury >= 1) { g.econ.treasury -= 1; p.coins = (p.coins ?? 0) + 1; N.budAdd(s, 'lohn_heil', -1); }
      }
      p.task = null;
      return true;
    }
    case 'study': {
      const b = g.buildings.find((x) => x.id === t.id && x.done);
      if (!b) { p.task = null; return true; }
      if (t.phase === 'go') { if (!G.move(s, p, dt)) return true; t.phase = 'work'; p.act = t.job === 'lehren' ? 'Unterrichtet' : 'Schreibt und forscht'; }
      p.anim = t.job === 'lehren' ? 'work' : 'sit';
      face(b);
      const m = workMul(s, p, 'study');
      if (t.job === 'forschen') {
        const lib = hasDone(s, 'bibliothek') ? 1.5 : 1;
        if (b.type === 'ki_labor') I.aiWork(s, p, dt, m);
        else g.wissen += dt * 0.3 * m * (0.6 + (p.edu ?? 0) / 100) * lib * I.researchMul(s, b);
        I.studyEdu(s, p, b, dt);
      } else b.taught = (b.taught ?? 0) + dt;
      t.left -= dt;
      if (t.left <= 0) p.task = null;
      return true;
    }
    case 'patrol': {
      const b = g.buildings.find((x) => x.id === t.id && x.done);
      if (!b) { p.task = null; return true; }
      if (!p.path?.length) {
        t.left = (t.left ?? 0) + 1;
        if (t.left > 6) { p.task = null; return true; }
        const r = D.village.campRadius[s.stage] ?? 14;
        const a = rnd() * Math.PI * 2, d = 3 + rnd() * r * 0.8;
        p.path = G.pathTo(s, p, Math.round(g.camp.x + Math.cos(a) * d), Math.round(g.camp.y + Math.sin(a) * d));
      }
      t.phase = 'work';
      G.move(s, p, dt, 0.8);
      p.act = t.job === 'krieger' ? 'Übt und bewacht das Land' : 'Geht Streife';
      return true;
    }
  }
  return false;
}

function t_isSoldier(p) { return p.task?.job === 'krieger' || p.task?.k === 'march'; }
/** Öffentliche Arbeit kostet Lohn aus der Staatskasse (pro Stunde) */
export function payWages(s, p, dt) {
  const e = s.game.econ;
  if (!e || !p.task) return;
  const k = p.task.k;
  const pub = k === 'build' || k === 'study' || k === 'patrol' || k === 'heal' || k === 'march';
  if (!pub || p.anim === 'idle') return;
  const sold = t_isSoldier(p);
  const w = (sold ? N.soldierWage(s) : D.economy.publicWagePerHour) * dt;
  if (w > 0 && e.treasury >= w) {
    // Auch Löhne sind Einkommen: die Steuer darauf fließt gleich zurück in die Kasse
    const tax = w * N.taxRate(s, p) / 100;
    e.treasury -= w - tax * N.taxBonus(s); e.wagesToday += w; e.taxToday += tax * N.taxBonus(s);
    p.coins = (p.coins ?? 0) + w - tax; p.earned = (p.earned ?? 0) + w - tax;
    N.budAdd(s, sold ? 'sold' : wageKey(p), -w);
    N.budAdd(s, 'steuern', tax * N.taxBonus(s));
  }
}
/** Haushaltsposten für den Lohn: nach Beruf getrennt */
function wageKey(p) {
  const t = p.task;
  if (t.k === 'build') return 'lohn_bau';
  if (t.k === 'heal') return 'lohn_heil';
  if (t.k === 'patrol') return 'lohn_wache';
  if (t.k === 'study') return t.job === 'lehren' ? 'lohn_lehre' : 'lohn_forschung';
  return 'lohn';
}

// ---------- Fest ----------
export function startFest(s) {
  const g = s.game;
  const now = G.absHours(s.time);
  if (!hasDone(s, 'versammlungsplatz')) return 'Erst einen Versammlungsplatz bauen.';
  if (now - g.fest.last < V().festCooldownDays * 24) return `Das letzte Fest ist erst kurz her (wieder in ${Math.ceil((V().festCooldownDays * 24 - (now - g.fest.last)) / 24)} Tagen).`;
  const n = G.members(s).length;
  const food = n * V().festCostFoodPerPerson;
  if (edibleUnits(s) < food + n) return `Für ein Fest braucht ihr ${food} Nahrung übrig.`;
  let left = food;
  for (const k of ['nahrung', 'brot', 'gemuese']) { const t = Math.min(left, g.stock[k] ?? 0); g.stock[k] -= t; left -= t; used(s, k, t); }
  const beer = Math.min(g.stock.bier ?? 0, n * 0.5);
  g.stock.bier -= beer; used(s, 'bier', beer);
  g.fest = { until: now + V().festDays * 24 * (beer >= n * 0.4 ? 1.3 : 1), last: now };
  G.pushEvent('fest', `Ihr feiert ein Fest am Versammlungsplatz${beer ? ' mit Bier' : ''}! Die Gemeinschaft wächst für ein paar Tage.`);
  return null;
}

// ---------- Geldwirtschaft ----------
function economyDaily(s) {
  const g = s.game;
  if (!g.econ && hasDone(s, 'markt')) initEconomy(s);
  const e = g.econ;
  if (!e) return;
  const E = D.economy;
  const ms = G.members(s);
  // Preise aus Angebot (Vorrat) und Nachfrage (Verbrauch der letzten Tage)
  let idx = 0, nIdx = 0;
  for (const [k, base] of Object.entries(E.base)) {
    e.use[k] = (e.use[k] ?? 0) * 0.8 + (e.today[k] ?? 0) * 0.2;
    const demand = e.use[k] * 7 + 2;
    const supply = (g.stock[k] ?? 0) + 2;
    const f = clamp(Math.sqrt(demand / supply), E.minFactor, E.maxFactor);
    const old = e.prices[k] ?? base;
    e.prices[k] = +(old * (1 - E.k) + base * I.priceLevel(s) * f * E.k).toFixed(3);
    if (e.use[k] > 0.05) { idx += e.prices[k] / base; nIdx++; }
  }
  e.index = nIdx ? +(idx / nIdx * 100).toFixed(1) : 100;
  e.hist.push({ d: g.villageDays, i: e.index, t: Math.round(e.treasury), tax: +e.taxToday.toFixed(1), w: +e.wagesToday.toFixed(1) });
  if (e.hist.length > 60) e.hist.shift();
  e.today = {}; e.taxToday = 0; e.wagesToday = 0;
  // Wer Geld hat, gibt einen Teil aus (Dienste, kleine Annehmlichkeiten): das Geld bleibt im Umlauf
  for (const p of ms) {
    if (p.child || (p.coins ?? 0) <= 10) continue;
    const sp = (p.coins - 10) * E.spendShare;
    p.coins -= sp; e.pool += sp;
  }
  // Schichten
  const coins = ms.filter((p) => !p.child).map((p) => p.coins ?? 0).sort((a, b) => a - b);
  const median = coins.length ? coins[Math.floor(coins.length / 2)] : 0;
  e.gini = gini(coins);
  for (const p of ms) {
    if (p.child) { p.cls = null; continue; }
    const hist = p.jobs ?? [];
    const cnt = {};
    for (const j of hist) cnt[j] = (cnt[j] ?? 0) + 1;
    let j = p.job !== 'auto' && p.job !== 'frei' ? p.job : Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'sammeln';
    const skilled = ['forschen', 'lehren', 'heilen', 'handwerk'].find((k) => (cnt[k] ?? 0) >= 3);
    if ((p.job === 'auto' || p.job === 'frei') && skilled) j = skilled;
    let cls = 'bauern';
    for (const [ck, c] of Object.entries(D.classes)) if (ck !== '_info' && c.jobs?.includes(j)) cls = ck;
    if ((p.coins ?? 0) >= Math.max(50, median * 4)) cls = 'elite';
    p.cls = cls;
  }
}
/** Wer neu mitarbeitet (Zugezogene, Herangewachsene), bringt etwas Geld mit: Die Geldmenge wächst mit der Bevölkerung */
export function newcomerCoins(s, p) {
  const e = s.game.econ;
  if (!e || p.child) return;
  p.coins = (p.coins ?? 0) + D.economy.startCoinsPerPerson;
}
function initEconomy(s) {
  const g = s.game, E = D.economy;
  g.econ = { tax: E.taxDefault, treasury: E.startTreasury, pool: E.startPool, prices: { ...E.base }, use: {}, today: {}, spent: 0, taxToday: 0, wagesToday: 0, gini: 0, index: 100, hist: [] };
  for (const p of G.members(s)) if (!p.child) p.coins = E.startCoinsPerPerson;
  G.pushEvent('discovery', 'Der Markt ist eröffnet: Ab jetzt gibt es Geld (Taler), Preise, Löhne und Steuern. Überblick → Wirtschaft.');
}
function gini(sorted) {
  const n = sorted.length;
  if (n < 2) return 0;
  const sum = sorted.reduce((a, b) => a + b, 0);
  if (sum <= 0) return 0;
  let acc = 0;
  for (let i = 0; i < n; i++) acc += (2 * (i + 1) - n - 1) * sorted[i];
  return +(acc / (n * sum)).toFixed(3);
}
export function setTax(s, v) { if (s.game.econ) s.game.econ.tax = clamp(Math.round(v), 0, 50); }

export function economyInfo(s) {
  const g = s.game, e = g.econ;
  if (!e) return null;
  const ms = G.members(s).filter((p) => !p.child);
  const classes = {};
  for (const [ck, c] of Object.entries(D.classes)) {
    if (ck === '_info') continue;
    const ps = ms.filter((p) => p.cls === ck);
    classes[ck] = { name: c.name, color: c.color, n: ps.length, mood: ps.length ? Math.round(ps.reduce((a, p) => a + p.mood, 0) / ps.length) : null, coins: ps.length ? Math.round(ps.reduce((a, p) => a + (p.coins ?? 0), 0) / ps.length) : 0, edu: ps.length ? Math.round(ps.reduce((a, p) => a + (p.edu ?? 0), 0) / ps.length) : 0 };
  }
  const goods = Object.keys(D.economy.base).map((k) => ({ k, name: D.resources[k]?.name ?? k, stock: Math.floor(g.stock[k] ?? 0), use: +(e.use[k] ?? 0).toFixed(1), price: +(e.prices[k] ?? 0).toFixed(2), base: D.economy.base[k] }));
  return { tax: e.tax, treasury: Math.round(e.treasury), pool: Math.round(e.pool), gini: e.gini, index: e.index, hist: e.hist, classes, goods, money: Math.round(ms.reduce((a, p) => a + (p.coins ?? 0), 0)) };
}

// ---------- Debug ----------
export function debugBoost(s, opts = {}) {
  const g = s.game;
  for (const k of Object.keys(g.stock)) g.stock[k] += 40;
  if (opts.people) {
    for (let i = 0; i < opts.people; i++) {
      const p = G.newPerson(s, g.camp.x + Math.round(rnd() * 4 - 2), g.camp.y + Math.round(rnd() * 4 - 2), false);
      g.people.push(p);
    }
  }
  if (opts.techs) { for (const k of Object.keys(D.techs ?? {})) g.techs[k] = true; }
  if (opts.research) { for (const k of Object.keys(D.research ?? {})) g.techs[k] = true; }
  if (opts.wissen) g.wissen += opts.wissen;
  if (opts.stage && opts.stage !== s.stage) { s.stage = opts.stage; G.modernize(s); }
  if (opts.hour != null) s.time.hour = opts.hour;
  if (opts.day != null) s.time.day = opts.day;
  if (opts.finish) for (const b of g.buildings) if (!b.done) { b.done = true; b.progress = D.buildings[b.type].work; if (D.buildings[b.type].crop) b.crop = { st: 'brach', g: 0 }; G.markBuildingsDirty(); }
  if (opts.pred) for (let k = 0; k < 3; k++) { const kind = k === 2 ? 'baer' : 'wolf'; const x = g.camp.x + 4 + k * 1.5, y = g.camp.y + 2 + k; g.animals.push({ id: g.nextId++, kind, x, y, dir: 1, anim: 'idle', tx: x, ty: y, wait: 50, flee: 0, pred: true, home: { x: x + 15, y } }); }
  N.debug(s, opts);
  I.debug(s, opts);
  if (opts.ripe) for (const b of g.buildings) if (b.crop && b.done) { b.crop = { st: 'saat', g: Math.random() }; if (Math.random() < 0.3) b.crop.st = 'reif'; G.markBuildingsDirty(); }
}

// ---------- Waffen: Wirkung von Jagdwaffen und Schilden auf Vorrat ----------
export function weaponFx(s) {
  const g = s.game, W = D.weapons;
  if (!W) return { hunt: 0, meat: 0, def: 0, armor: 0, soldier: 1, waffen: 0, schilde: 0 };
  const waffen = Math.floor(g.stock.waffen ?? 0), schilde = Math.floor(g.stock.schilde ?? 0);
  const hunters = Math.max(1, g.people.filter((q) => q.status === 'member' && (q.task?.job === 'jagen' || q.job === 'jagen')).length);
  const cover = Math.min(1, waffen / hunters);
  const sol = g.people.filter((q) => q.status === 'member' && (q.job === 'krieger' || q.task?.job === 'krieger')).length;
  return {
    waffen, schilde,
    hunt: W.huntMax * cover, meat: W.meatMax * cover,
    def: Math.min(W.defMax, waffen * W.defPerWeapon), armor: Math.min(W.armorMax, schilde * W.defPerShield),
    soldier: 1 + W.soldierWeapon * Math.min(1, waffen / Math.max(1, sol)) + W.soldierShield * Math.min(1, schilde / Math.max(1, sol)),
  };
}
