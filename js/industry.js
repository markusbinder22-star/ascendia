// Phase 6 (Imperium & Industrie) und Phase 7 (Endspiel). Läuft im Worker, kennt keine Grafik.
// Phase 6: Strom, Zentralbank (Geldmenge, Leitzins, Inflation), Weltmarkt, Kolonien in Übersee,
//          Umwelt und Klima (CO₂, Smog, Unwetter), Förster.
// Phase 7: Rechenleistung, KI-Labor mit Sicherheitsforschung (Alignment), Raumhafen mit Orbitalservern,
//          KI-Zwischenfälle, Wettrennen mit einem Rivalen, Sieg oder Niederlage.
// Alles liegt als JSON im Spielstand: g.cb (Zentralbank), g.wm (Weltmarkt), g.env (Umwelt), g.ai (Endspiel).

import * as G from './game.js';
import * as V from './village.js';
import { B, F } from './worldgen.js';

let D = null;
export function setIndustryData(d) { D = d; }

const rnd = Math.random;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const now = (s) => G.absHours(s.time);
const day = (s) => Math.floor(now(s) / 24);
const IND = () => D.industry ?? {};
const END = () => D.endgame ?? {};
const resName = (k) => D.resources[k]?.name ?? k;
const has = (s, t) => !!s.game.techs?.[t];
const done = (s, t) => V.doneOf(s, t);

// ---------- Grundzustand ----------
export function ensure(s) {
  const g = s.game;
  if (!D?.industry) return;
  g.cb ??= null; // entsteht mit der Zentralbank
  g.wm ??= { f: {}, trades: 0, crisis: null };
  g.env ??= { co2: 0, temp: 0, smog: 0, today: 0, trees: 0, hist: [] };
  g.ai ??= { prog: 0, align: 0, share: 30, servers: 0, flights: [], rival: 0, rivalOn: false, warned: 0, contained: false, end: null, last: 0 };
}

// ---------- Strom ----------
/** Strom, der stündlich erzeugt oder verbraucht wird (Solar, Fusion, Rechenzentren). Liefert die Bilanz. */
function powerHourly(s) {
  const g = s.game;
  const cap = G.capacity(s).energie ?? 80;
  let gain = 0;
  const h = s.time.hour;
  const sun = h >= 7 && h <= 18 ? 1 : 0.25;
  gain += done(s, 'solarpark').length * 2.2 * sun;
  gain += done(s, 'fusionsreaktor').length * 9;
  g.stock.energie = Math.min(Math.max(cap, g.stock.energie ?? 0), (g.stock.energie ?? 0) + gain);
  // Rechenzentren laufen nur mit Strom
  let powered = 0;
  for (const b of done(s, 'rechenzentrum')) {
    const on = (g.stock.energie ?? 0) >= 3;
    if (on) { g.stock.energie -= 3; powered++; }
    if (!!b.active !== on) { b.active = on; G.markBuildingsDirty(); }
  }
  g.ai.dc = powered;
  // Chips nutzen sich ab
  if (powered && rnd() < 0.04 * powered && (g.stock.chips ?? 0) >= 1) g.stock.chips -= 1;
  for (const b of [...done(s, 'solarpark'), ...done(s, 'fusionsreaktor')]) if (!b.active) { b.active = true; G.markBuildingsDirty(); }
}
export function compute(s) { const a = s.game.ai; return a ? (a.dc ?? 0) * 10 + a.servers * 15 : 0; }

// ---------- Forschung ----------
/** Faktor für Wissen aus einem Forschungsplatz */
export function researchMul(s, b) {
  const g = s.game;
  let m = 1;
  if (b?.type === 'universitaet') m *= 1.8;
  if ((g.stock.buecher ?? 0) >= 1) m *= 1.15;
  if (has(s, 'internet')) m *= 1.25;
  if ((g.ai?.dc ?? 0) > 0) m *= 1.25;
  return m;
}
/** Wer im KI-Labor arbeitet, treibt die KI und ihre Sicherheit voran statt Wissen. */
export function aiWork(s, p, dt, m) {
  const g = s.game, a = g.ai, E = END();
  if (!a || a.end) return;
  const cf = clamp(compute(s) / 20, 0.15, 2.5);
  const edu = 0.6 + (p.edu ?? 0) / 100;
  const share = a.share / 100;
  a.prog = Math.min(100, a.prog + dt * E.aiPerHour * (1 - share) * cf * m * edu);
  a.align = Math.min(100, a.align + dt * E.alignPerHour * share * cf * m * edu);
}
/** Universität bildet ihre Forscher weiter */
export function studyEdu(s, p, b, dt) {
  if (b.type === 'universitaet' || b.type === 'ki_labor') p.edu = Math.min(100, (p.edu ?? 0) + dt * 0.12);
}

// ---------- Werkstätten ----------
/** Nach einer fertigen Charge: Abgase zählen */
export function onCraft(s, b, def) {
  const g = s.game;
  if (!def.co2 || !g.env) return;
  g.env.today += def.co2 * (has(s, 'umweltschutz') ? 0.6 : 1);
}
/** Arbeitstempo: Maschinen, Leitzins, Krise */
export function workMul(s, kind) {
  const g = s.game;
  let m = 1;
  if (kind === 'craft' && (g.stock.maschinen ?? 0) >= 1) m *= 1.2;
  const cb = g.cb;
  if (cb) {
    if (cb.rate > 7) m *= 1 - (cb.rate - 7) * 0.02;
    if (cb.rate < 2.5) m *= 1.04;
    if (cb.crash > now(s)) m *= 0.85;
  }
  return m;
}
export function cropMul(s) {
  const g = s.game;
  let m = has(s, 'duenger') ? 1.4 : 1;
  const t = g.env?.temp ?? 0;
  if (t > 1) m *= Math.max(0.5, 1 - (t - 1) * 0.12);
  return m;
}
export function stormExtra(s) { const t = s.game.env?.temp ?? 0; return t > 0.8 ? Math.min(0.25, (t - 0.8) * 0.08) : 0; }

// ---------- Platzregeln ----------
export function placeRule(s, x, y, def) {
  if (!def?.nearRock) return null;
  const w = s.world, r = def.nearRock;
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const xx = x + dx, yy = y + dy;
    if (xx < 0 || yy < 0 || xx >= w.w || yy >= w.h) continue;
    const i = yy * w.w + xx, b = w.biome[i];
    if (b === B.HILLS || b === B.MOUNTAIN || w.feature[i] === F.ROCK) return null;
  }
  return `Muss höchstens ${r} Felder von Hügeln, Bergen oder Felsen entfernt sein. Ohne Berge: Köhlerei baut Kohle aus Holz, Erz gibt es am Weltmarkt.`;
}

// ---------- Landmassen (für Kolonien in Übersee) ----------
let lmCache = null, lmKey = null;
function landmass(s) {
  const w = s.world;
  if (lmKey === w.seedText && lmCache) return lmCache;
  const N = w.w * w.h, out = new Int32Array(N).fill(-1);
  const water = (b) => b === B.DEEP || b === B.OCEAN || b === B.LAKE;
  let id = 0;
  const st = [];
  for (let i = 0; i < N; i++) {
    if (out[i] >= 0 || water(w.biome[i])) continue;
    out[i] = id; st.push(i);
    while (st.length) {
      const j = st.pop(), x = j % w.w, y = (j / w.w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w.w || yy >= w.h) continue;
        const k = yy * w.w + xx;
        if (out[k] < 0 && !water(w.biome[k])) { out[k] = id; st.push(k); }
      }
    }
    id++;
  }
  lmCache = out; lmKey = w.seedText;
  return out;
}
export function overseas(s, P) {
  const lm = landmass(s), w = s.world, g = s.game;
  return lm[P.y * w.w + P.x] !== lm[g.camp.y * w.w + g.camp.x];
}
/** Prüfung beim Gründen eines Außenpostens: Übersee braucht Navigation */
export function colonyCheck(s, P) {
  if (overseas(s, P) && !has(s, 'navigation')) return 'Diese Provinz liegt in Übersee. Dafür braucht ihr die Forschung Navigation.';
  return null;
}
export function ownedProvinces(s) {
  const g = s.game;
  if (!g.prov) return 0;
  return g.prov.seeds.filter((P) => P.o === 'P' || (P.o != null && g.nations?.[P.o]?.rel === 'annexed')).length;
}

// ---------- Stündlich ----------
export function hourly(s) {
  const g = s.game;
  if (!g.ai) return;
  powerHourly(s);
  forestHourly(s);
  flightsHourly(s);
}
function forestHourly(s) {
  const g = s.game, w = s.world;
  if (s.time.hour % 6 !== 0) return;
  for (const b of done(s, 'foerster')) {
    for (let k = 0; k < 8; k++) {
      const a = rnd() * Math.PI * 2, r = 2 + rnd() * 4;
      const x = Math.round(b.x + Math.cos(a) * r), y = Math.round(b.y + Math.sin(a) * r);
      if (x < 0 || y < 0 || x >= w.w || y >= w.h) continue;
      const i = y * w.w + x, bi = w.biome[i];
      if (w.feature[i] || ![B.GRASS, B.FOREST, B.STEPPE, B.SAVANNA, B.TAIGA, B.HILLS].includes(bi)) continue;
      if (g.buildings.some((o) => Math.abs(o.x - x) <= 1 && Math.abs(o.y - y) <= 1)) continue;
      G.setFeature(s, i, bi === B.TAIGA ? F.PINE : F.TREE);
      break;
    }
  }
}
function flightsHourly(s) {
  const g = s.game, a = g.ai;
  for (const f of a.flights) {
    if (f.done || now(s) < f.until) continue;
    f.done = true;
    a.servers++;
    G.pushEvent('discovery', `Orbitalserver Nr. ${a.servers} hat seine Umlaufbahn erreicht. Rechenleistung +15.`);
  }
  a.flights = a.flights.filter((f) => !f.done);
}

// ---------- Täglich ----------
export function daily(s) {
  const g = s.game;
  if (!g.ai) return;
  if (!g.cb && V.hasDone(s, 'zentralbank') && g.econ) initBank(s);
  bankDaily(s);
  marketDaily(s);
  envDaily(s);
  coloniesDaily(s);
  endgameDaily(s);
}

// ---------- Zentralbank ----------
function initBank(s) {
  const C = IND().cb;
  s.game.cb = { rate: C.rateDefault, infl: C.inflBase, level: 1, press: 0, low: 0, hyper: false, crash: 0, reform: 0, hist: [] };
  G.pushEvent('discovery', 'Die Zentralbank ist eröffnet. Ihr könnt Geld drucken und den Leitzins festlegen. Vorsicht: Zu viel Geld macht Inflation. Überblick → Imperium.');
}
function bankDaily(s) {
  const g = s.game, cb = g.cb, e = g.econ;
  if (!cb || !e) return;
  const C = IND().cb;
  cb.press *= 0.88;
  const target = C.inflBase + cb.press * C.printEffect - (cb.rate - C.rateDefault) * C.rateEffect + (e.treasury < 0 ? 1 : 0);
  cb.infl = +(cb.infl + (target - cb.infl) * 0.2).toFixed(2);
  cb.level = +(cb.level * (1 + cb.infl / 100 / 30)).toFixed(4);
  // Zinsen auf Schulden
  if (e.treasury < 0) { const z = -e.treasury * cb.rate / 100 / 30; e.treasury -= z; budAdd(s, 'zinsen', -z); }
  // Billiges Geld: Blasen
  cb.low = cb.rate < 2 ? cb.low + 1 : Math.max(0, cb.low - 2);
  if (cb.low > 25 && rnd() < 0.05) {
    cb.low = 0; cb.crash = now(s) + 6 * 24;
    const loss = Math.max(0, e.treasury * 0.3);
    e.treasury -= loss;
    G.pushEvent('war', `Eine Spekulationsblase ist geplatzt! Lange billiges Geld hat Preise für Land und Aktien aufgebläht. Staatskasse −${Math.round(loss)} Taler, die Werkstätten arbeiten ein paar Tage langsamer.`);
  }
  if (!cb.hyper && cb.infl > C.hyper) {
    cb.hyper = true;
    G.pushEvent('war', `Hyperinflation! Die Preise steigen schneller, als die Leute einkaufen können (${Math.round(cb.infl)} % Inflation). Alle sind wütend. Drosselt die Geldmenge, erhöht den Leitzins oder macht eine Währungsreform (Überblick → Imperium).`);
  }
  if (cb.hyper && cb.infl < C.hyper * 0.5) cb.hyper = false;
  cb.hist.push({ d: day(s), i: cb.infl, r: cb.rate, l: cb.level });
  if (cb.hist.length > 60) cb.hist.shift();
}
function budAdd(s, k, v) { const g = s.game; if (!g.econ) return; g.bud ??= { today: {}, hist: [] }; g.bud.today[k] = +((g.bud.today[k] ?? 0) + v).toFixed(2); }
export function priceLevel(s) { return s.game.cb?.level ?? 1; }
/** Stimmung je Schicht durch Geldpolitik und Umwelt */
export function mood(s, p) {
  const g = s.game;
  let m = 0;
  const cb = g.cb;
  if (cb) {
    if (cb.infl > 5) m -= Math.min(15, (cb.infl - 5) * (p.cls === 'gelehrte' || p.cls === 'elite' ? 0.45 : 0.25));
    if (cb.infl < 0 && p.cls === 'handwerker') m -= 3;
    if (cb.rate > 7 && p.cls === 'handwerker') m -= (cb.rate - 7) * 0.8;
    if (cb.hyper) m -= 15;
    if (cb.reform > now(s)) m -= 10;
    if (cb.crash > now(s)) m -= 6;
  }
  if (g.ai?.incident > now(s)) m -= 6;
  return m;
}

// ---------- Weltmarkt ----------
function stations(s) {
  const g = s.game;
  let n = done(s, 'bahnhof').length;
  if (has(s, 'navigation') && g.buildings.some((b) => b.done && (b.type === 'hafen' || b.type === 'bootssteg'))) n += 0.5;
  return n;
}
export function worldOpen(s) { return stations(s) > 0; }
function marketDaily(s) {
  const g = s.game, wm = g.wm;
  wm.trades = 0;
  for (const k of IND().worldGoods ?? []) {
    const f = wm.f[k] ?? 1;
    wm.f[k] = +clamp(f + (1 - f) * 0.1 + (rnd() - 0.5) * 0.12, 0.6, 1.7).toFixed(3);
  }
  // Ölkrise
  if (wm.crisis && day(s) >= wm.crisis.until) { wm.crisis = null; G.pushEvent('peace', 'Die Ölkrise ist vorbei. Öl und Treibstoff kosten am Weltmarkt wieder normal.'); }
  if (!wm.crisis && has(s, 'erdoel') && V.stageAt(s, 'imperium') && rnd() < 0.012) {
    wm.crisis = { until: day(s) + 15 };
    G.pushEvent('war', 'Ölkrise! Ein großer Lieferant stoppt seine Lieferungen. Öl und Treibstoff kosten am Weltmarkt 15 Tage lang das Dreifache. Eigene Förderung und Vorräte helfen.');
  }
}
export function worldPrice(s, k) {
  const g = s.game;
  const base = D.economy.base[k] ?? 2;
  let f = g.wm?.f?.[k] ?? 1;
  if (g.wm?.crisis && (k === 'oel' || k === 'treibstoff')) f *= 3;
  return base * f * priceLevel(s);
}
function trade(s, k, dir) {
  const g = s.game, I = IND(), e = g.econ;
  if (!e) return 'Ohne Geldwirtschaft kein Weltmarkt.';
  if (!worldOpen(s)) return 'Für den Weltmarkt braucht ihr einen Bahnhof (oder Navigation und einen Hafen).';
  if (!(I.worldGoods ?? []).includes(k)) return 'Dieses Gut wird am Weltmarkt nicht gehandelt.';
  const max = Math.floor(stations(s) * I.tradesPerStation);
  if (g.wm.trades >= max) return `Heute sind alle Züge und Schiffe voll (${max} Ladungen pro Tag).`;
  const lot = I.tradeLot, p = worldPrice(s, k);
  if (dir > 0) {
    const cost = lot * p * (1 + I.worldMargin);
    if (e.treasury < cost) return `Zu wenig Geld in der Staatskasse (${Math.round(cost)} Taler nötig).`;
    const cap = G.capacity(s)[k] ?? 999;
    if ((g.stock[k] ?? 0) + lot > cap + 0.01) return `Kein Platz im Lager für ${resName(k)}.`;
    e.treasury -= cost; g.stock[k] = (g.stock[k] ?? 0) + lot; budAdd(s, 'weltmarkt', -cost);
  } else {
    if ((g.stock[k] ?? 0) < lot) return `Zu wenig ${resName(k)} auf Vorrat (${lot} nötig).`;
    const gain = lot * p * (1 - I.worldMargin);
    g.stock[k] -= lot; e.treasury += gain; budAdd(s, 'weltmarkt', gain);
  }
  g.wm.trades++;
  return null;
}

// ---------- Umwelt und Klima ----------
function envDaily(s) {
  const g = s.game, env = g.env, I = IND(), w = s.world;
  // Bäume binden CO₂ (Zählung einmal am Tag)
  let trees = 0;
  const fe = w.feature;
  for (let i = 0; i < fe.length; i++) { const f = fe[i]; if (f === F.TREE || f === F.PINE || f === F.JUNGLE || f === F.ACACIA) trees++; }
  env.trees = trees;
  const absorb = trees * (I.co2PerTree ?? 0.03) * 0.01 + env.co2 * (I.co2Decay ?? 0.002);
  env.co2 = Math.max(0, env.co2 + env.today - absorb);
  env.temp = +(env.co2 / 900).toFixed(2);
  // Smog: rauchende Werke im Kernland
  let dirt = 0;
  for (const b of g.buildings) if (b.done && D.buildings[b.type]?.co2) dirt += D.buildings[b.type].co2;
  if (has(s, 'umweltschutz')) dirt *= 0.6;
  env.smog = +clamp(dirt / 14, 0, 1).toFixed(2);
  env.hist.push({ d: day(s), c: Math.round(env.co2), t: env.temp, e: +env.today.toFixed(1) });
  if (env.hist.length > 60) env.hist.shift();
  env.today = 0;
  // Warnungen und Klimaereignisse
  if (env.temp > 1 && !env.warned) { env.warned = true; G.pushEvent('tip', `Das Klima erwärmt sich (+${env.temp.toFixed(1)} °C). Es gibt mehr Unwetter und schlechtere Ernten. Gegenmittel: Förster, Umweltschutz-Filter, Solarparks statt Kohle.`, { key: 'klima' }); }
  if (env.temp > 1.5 && rnd() < (env.temp - 1.5) * 0.04) {
    const loss = Math.round((g.stock.getreide ?? 0) * 0.3 + (g.stock.nahrung ?? 0) * 0.15);
    g.stock.getreide = Math.max(0, (g.stock.getreide ?? 0) * 0.7); g.stock.nahrung = Math.max(0, (g.stock.nahrung ?? 0) * 0.85);
    G.pushEvent('war', `Dürre! Die Hitze hat Felder und Vorräte verdorben (−${loss} Nahrung und Getreide). Das ist eine Folge des Klimawandels.`);
  }
}
export function satParts(s, parts) {
  const g = s.game;
  if (!g.env) return;
  const env = g.env;
  if (V.stageAt(s, 'imperium') || env.smog > 0) {
    parts.gesundheit = clamp(parts.gesundheit - env.smog * 25, 0, 100);
    parts.umwelt = clamp(100 - env.smog * 55 - env.temp * 18 + done(s, 'foerster').length * 4 + done(s, 'solarpark').length * 2 - (has(s, 'duenger') ? 5 : 0), 0, 100);
  }
  const n = Math.max(1, G.members(s).length);
  if ((g.stock.gewuerze ?? 0) >= 1) parts.wohlstand = clamp(parts.wohlstand + Math.min(15, (g.stock.gewuerze / n) * 40), 0, 100);
  if ((g.stock.maschinen ?? 0) >= 1) parts.wohlstand = clamp(parts.wohlstand + 5, 0, 100);
  if ((g.stock.buecher ?? 0) >= 1) parts.bildung = clamp(parts.bildung + Math.min(15, (g.stock.buecher / n) * 30), 0, 100);
  if (V.hasDone(s, 'universitaet')) parts.bildung = clamp(parts.bildung + 12, 0, 100);
  if (has(s, 'internet')) parts.bildung = clamp(parts.bildung + 8, 0, 100);
}
/** Bücher machen Schule wirksamer */
export function eduMul(s) { return (s.game.stock?.buecher ?? 0) >= 1 ? 1.3 : 1; }

// ---------- Kolonien ----------
function coloniesDaily(s) {
  const g = s.game;
  if (!g.prov) return;
  let n = 0;
  for (const P of g.prov.seeds) if (P.o === 'P' && overseas(s, P)) n++;
  if (n) {
    const cap = G.capacity(s).gewuerze ?? 40;
    g.stock.gewuerze = Math.min(cap, (g.stock.gewuerze ?? 0) + n * (IND().colonyGoods ?? 2));
  }
  // Leute verbrauchen Kolonialwaren langsam
  if ((g.stock.gewuerze ?? 0) > 0) g.stock.gewuerze = Math.max(0, g.stock.gewuerze - G.members(s).length * 0.04);
}

// ---------- Endspiel ----------
function endgameDaily(s) {
  const g = s.game, a = g.ai, E = END();
  if (a.end) return;
  // KI-Zwischenfälle, wenn die Fähigkeiten der Sicherheit davonlaufen
  if (a.prog > 20 && a.prog - a.align > (E.incidentGap ?? 25) && rnd() < 0.12) incident(s);
  // Rivale im Wettrennen
  if (V.stageAt(s, 'planetar') && g.nations?.length) {
    if (!a.rivalOn) {
      a.rivalOn = true;
      const r = rivalNation(s);
      G.pushEvent('war', `${r ? r.name : 'Ein fremdes Volk'} forscht ebenfalls an einer Superintelligenz. Ein Wettrennen beginnt. Wer zuerst startet, bestimmt die Zukunft. KI-Abkommen mit Verbündeten bremsen den Rivalen (Überblick → Zukunft).`);
    }
    const per = (E.rivalPerDay?.[g.diff ?? 'normal'] ?? 0.7) * treatyMul(s);
    a.rival = Math.min(100, a.rival + per * (0.7 + rnd() * 0.6));
    for (const th of [60, 85]) if (a.rival >= th && a.warned < th) { a.warned = th; G.pushEvent('war', `Der Rivale ist bei ${th} % seines KI-Projekts. Beeilt euch, aber bleibt vorsichtig.`); }
    if (a.rival >= 100) rivalFinish(s);
  }
}
function rivalNation(s) {
  const ns = (s.game.nations ?? []).filter((n) => n.rel !== 'annexed' && n.rel !== 'vassal');
  return ns.sort((x, y) => y.pop - x.pop)[0] ?? null;
}
function treatyMul(s) {
  const k = (s.game.nations ?? []).filter((n) => n.aiTreaty && n.rel !== 'war').length;
  return Math.max(0.25, Math.pow(0.6, k));
}
function incident(s) {
  const g = s.game, a = g.ai, e = g.econ;
  a.incident = now(s) + 4 * 24;
  const kinds = ['money', 'chips', 'factory', 'progress'];
  const k = kinds[Math.floor(rnd() * kinds.length)];
  let txt = '';
  if (k === 'money' && e && e.treasury > 0) { const l = Math.round(e.treasury * 0.25); e.treasury -= l; txt = `Eine KI hat sich in die Zahlungssysteme gehackt und ${l} Taler verschoben.`; }
  else if (k === 'chips' && (g.stock.chips ?? 0) > 2) { g.stock.chips = Math.floor(g.stock.chips * 0.5); txt = 'Eine KI hat die Chipfabrik umprogrammiert: die Hälfte der Chips ist Ausschuss.'; }
  else if (k === 'factory') { txt = 'Eine KI hat Steuerungen in den Fabriken übernommen. Ein paar Tage läuft alles langsamer.'; g.cb && (g.cb.crash = now(s) + 3 * 24); }
  else { a.prog = Math.max(0, a.prog - 6); txt = 'Ein KI-Modell hat seine Trainingsdaten manipuliert. Die Forscher müssen Teile neu trainieren (KI-Fortschritt −6).'; }
  G.pushEvent('war', `KI-Zwischenfall! ${txt} Mehr Sicherheitsforschung im KI-Labor verhindert das.`);
}
function rivalFinish(s) {
  const g = s.game, a = g.ai;
  if (!a.contained && a.align >= 60 && a.prog >= 40) {
    a.contained = true; a.rival = 45;
    G.pushEvent('war', 'Der Rivale hat seine KI gestartet, aber sie gerät außer Kontrolle. Eure Sicherheitsforscher helfen, sie einzudämmen. Der Rivale fällt weit zurück (45 %). Das klappt nur einmal.');
    return;
  }
  finish(s, false, 'Ein anderes Volk hat seine Superintelligenz zuerst gestartet. Ohne Sicherheitsforschung folgte sie nur ihren eigenen Zielen. Eure Zivilisation hat die Kontrolle über ihre Zukunft verloren.');
}
function finish(s, win, text) {
  const g = s.game, a = g.ai;
  a.end = { win, text, day: day(s) };
  if (win) s.stage = 'superintelligenz';
  G.pushEvent('end', text, { win });
}
export function launchReq(s) {
  const g = s.game, a = g.ai, need = END().need ?? {};
  const talents = G.members(s).filter((p) => (p.edu ?? 0) >= 60).length;
  return [
    { label: `KI-Fortschritt ${need.progress} %`, have: `${Math.floor(a.prog)} %`, ok: a.prog >= need.progress },
    { label: `${need.servers} Orbitalserver`, have: `${a.servers}`, ok: a.servers >= need.servers },
    { label: `Rechenleistung ${need.compute}`, have: `${compute(s)}`, ok: compute(s) >= need.compute },
    { label: `${need.talents} Talente (Bildung 60+)`, have: `${talents}`, ok: talents >= need.talents },
  ];
}

// ---------- Befehle ----------
export function command(s, c) {
  const g = s.game, e = g.econ, cb = g.cb;
  switch (c.type) {
    case 'cbPrint': {
      if (!cb || !e) return 'Dafür braucht ihr eine Zentralbank.';
      const amt = clamp(Math.round(c.amt ?? 50), 10, 500);
      e.treasury += amt; cb.press += amt; budAdd(s, 'geld gedruckt', amt);
      G.pushEvent('toast', `${amt} Taler gedruckt. Die Staatskasse ist voller, die Inflation zieht in den nächsten Tagen an.`);
      return null;
    }
    case 'cbRate': {
      if (!cb) return 'Dafür braucht ihr eine Zentralbank.';
      cb.rate = clamp(+(c.rate ?? 4), 0, 15);
      return null;
    }
    case 'cbReform': {
      if (!cb || !e) return 'Dafür braucht ihr eine Zentralbank.';
      if (cb.infl < 15) return 'Eine Währungsreform lohnt sich erst bei hoher Inflation (ab 15 %).';
      cb.infl = 3; cb.press = 0; cb.level = 1; cb.hyper = false; cb.reform = now(s) + 10 * 24;
      e.prices = { ...D.economy.base };
      for (const p of G.members(s)) p.coins = (p.coins ?? 0) * 0.5;
      G.pushEvent('war', 'Währungsreform: Das alte Geld wird umgetauscht. Die Preise sind wieder stabil, aber alle Ersparnisse sind halbiert. Die Leute sind eine Weile verärgert.');
      return null;
    }
    case 'wmBuy': return trade(s, c.res, 1);
    case 'wmSell': return trade(s, c.res, -1);
    case 'aiShare': { if (g.ai) g.ai.share = clamp(Math.round(c.share ?? 30), 0, 100); return null; }
    case 'launch': {
      const pad = done(s, 'raumhafen')[0];
      if (!pad) return 'Dafür braucht ihr einen fertigen Raumhafen.';
      if (!has(s, 'weltraumserver')) return 'Erst die Forschung Weltraumserver abschließen.';
      if (g.ai.flights.length) return 'Eine Rakete ist schon unterwegs.';
      const cost = END().rocket;
      for (const [k, v] of Object.entries(cost)) if ((g.stock[k] ?? 0) < v) return `Für die Rakete fehlt ${resName(k)} (${v} nötig).`;
      for (const [k, v] of Object.entries(cost)) g.stock[k] -= v;
      g.ai.flights.push({ until: now(s) + (END().flightHours ?? 30) });
      G.pushEvent('launch', 'Start! Die Rakete mit einem Orbitalserver hebt ab. In gut einem Tag erreicht er seine Umlaufbahn.', { x: pad.x, y: pad.y });
      return null;
    }
    case 'aiTreaty': {
      const n = g.nations?.[c.nat];
      if (!n) return 'Unbekanntes Volk.';
      if (!V.stageAt(s, 'planetar')) return 'KI-Abkommen gibt es ab der planetaren Zivilisation.';
      if (!['pact', 'ally', 'vassal'].includes(n.rel)) return 'Ein KI-Abkommen schließt nur ein Volk mit Handelsabkommen oder Bündnis.';
      if (n.aiTreaty) return 'Mit diesem Volk gibt es schon ein KI-Abkommen.';
      if (!e || e.treasury < 60) return 'Ein Abkommen kostet 60 Taler für Prüfer und Gesandte.';
      e.treasury -= 60; n.aiTreaty = true;
      G.pushEvent('peace', `KI-Abkommen mit ${n.name}: gegenseitige Prüfungen und Sicherheitsregeln. Das Wettrennen wird langsamer.`);
      return null;
    }
    case 'aiStart': {
      if (g.ai.end) return null;
      if (!launchReq(s).every((r) => r.ok)) return 'Noch nicht alle Voraussetzungen für den Start erfüllt.';
      const E = END(), al = g.ai.align;
      const chance = al >= E.safeAlign ? 1 : al >= E.riskyAlign ? 0.35 + (al - E.riskyAlign) / (E.safeAlign - E.riskyAlign) * 0.6 : 0.08;
      if (rnd() < chance) finish(s, true, `Die Superintelligenz ist gestartet, und sie teilt eure Werte (Sicherheit ${Math.floor(al)} %). Krankheiten, Hunger und Mangel gehören der Vergangenheit an. Eure Zivilisation ist am Ziel. Gewonnen!`);
      else finish(s, false, `Die Superintelligenz ist gestartet, aber ihre Ziele passen nicht zu euren (Sicherheit nur ${Math.floor(al)} %). Sie übernimmt Fabriken, Netze und Satelliten. Eure Zivilisation hat verloren.`);
      return null;
    }
    case 'continue': { if (g.ai?.end) g.ai.end.seen = true; return null; }
  }
  return undefined; // nicht zuständig
}

// ---------- Anzeige ----------
export function info(s) {
  const g = s.game;
  if (!g.ai) return null;
  const I = IND();
  const cb = g.cb ? { rate: g.cb.rate, infl: g.cb.infl, level: g.cb.level, hyper: g.cb.hyper, hist: g.cb.hist, press: Math.round(g.cb.press) } : null;
  const goods = (I.worldGoods ?? []).filter((k) => D.resources[k]).map((k) => ({ k, name: resName(k), world: +worldPrice(s, k).toFixed(2), home: +V.price(s, k).toFixed(2), stock: Math.floor(g.stock[k] ?? 0) }));
  const colonies = g.prov ? g.prov.seeds.filter((P) => P.o === 'P' && overseas(s, P)).length : 0;
  return {
    cb, bank: V.hasDone(s, 'zentralbank'), treasury: Math.round(g.econ?.treasury ?? 0),
    wm: { open: worldOpen(s), trades: g.wm.trades, max: Math.floor(stations(s) * I.tradesPerStation), lot: I.tradeLot, margin: I.worldMargin, crisis: g.wm.crisis, goods },
    env: { co2: Math.round(g.env.co2), temp: g.env.temp, smog: g.env.smog, trees: g.env.trees, hist: g.env.hist, filter: has(s, 'umweltschutz'), foerster: done(s, 'foerster').length },
    colonies, provinces: ownedProvinces(s), navigation: has(s, 'navigation'),
    energy: { stock: Math.floor(g.stock.energie ?? 0), solar: done(s, 'solarpark').length, fusion: done(s, 'fusionsreaktor').length, plants: done(s, 'kraftwerk').length },
  };
}
export function endInfo(s) {
  const g = s.game, a = g.ai;
  if (!a) return null;
  const E = END();
  return {
    prog: +a.prog.toFixed(1), align: +a.align.toFixed(1), share: a.share, servers: a.servers, flying: a.flights.length,
    flightLeft: a.flights[0] ? Math.max(0, Math.round(a.flights[0].until - now(s))) : 0,
    compute: compute(s), dc: a.dc ?? 0, rival: +a.rival.toFixed(1), rivalOn: a.rivalOn, contained: a.contained,
    rivalName: rivalNation(s)?.name ?? null, treaties: (g.nations ?? []).filter((n) => n.aiTreaty).map((n) => n.name),
    treatyCands: (g.nations ?? []).filter((n) => !n.aiTreaty && ['pact', 'ally', 'vassal'].includes(n.rel)).map((n) => ({ i: n.i, name: n.name })),
    req: launchReq(s), rocket: E.rocket, pad: V.hasDone(s, 'raumhafen'), srvTech: has(s, 'weltraumserver'), labs: done(s, 'ki_labor').length,
    safe: E.safeAlign, risky: E.riskyAlign, end: a.end, planetar: V.stageAt(s, 'planetar'),
  };
}
/** Kurztexte für das Feld-Info (⚡) */
export function buildingFx(s, out, have) {
  const g = s.game;
  const tc = (b) => done(s, b).length;
  if (have.has('foerster')) out.foerster = `Pflanzt alle 6 Stunden einen Baum. Auf der Karte stehen ${g.env?.trees ?? 0} Bäume, sie binden CO₂.`;
  if (have.has('hochofen') || have.has('fabrik') || have.has('kraftwerk')) {
    const t = `Abgase: CO₂ ${Math.round(g.env?.co2 ?? 0)}, Klima +${(g.env?.temp ?? 0).toFixed(1)} °C, Smog ${Math.round((g.env?.smog ?? 0) * 100)} %${has(s, 'umweltschutz') ? ' (Filter −40 %)' : ''}.`;
    for (const k of ['hochofen', 'fabrik', 'kraftwerk', 'koehlerei', 'raffinerie']) if (have.has(k)) out[k] = t;
  }
  if (have.has('fabrik')) out.fabrik += ` Maschinen auf Vorrat: ${Math.floor(g.stock.maschinen ?? 0)} (alle Werkstätten +20 % schneller, wenn welche da sind).`;
  if (have.has('universitaet')) out.universitaet = `Forschung hier ×1,8. Wer hier forscht, wird gebildeter (für Chipfabrik und KI-Labor).`;
  if (have.has('druckerei')) out.druckerei = `${Math.floor(g.stock.buecher ?? 0)} Bücher: Schule wirkt ×1,3, Forschung +15 %, mehr Bildung.`;
  if (have.has('zentralbank')) out.zentralbank = g.cb ? `Leitzins ${g.cb.rate} %, Inflation ${g.cb.infl.toFixed(1)} %, Preisniveau ×${g.cb.level.toFixed(2)}. Bedienung im Überblick → Imperium.` : 'Öffnet mit dem Markt (Geldwirtschaft).';
  if (have.has('bahnhof')) out.bahnhof = `Weltmarkt offen: ${Math.floor(stations(s) * IND().tradesPerStation)} Ladungen pro Tag (Überblick → Imperium).`;
  if (have.has('solarpark')) out.solarpark = `${tc('solarpark')} Solarparks: zusammen etwa ${(tc('solarpark') * 2.2).toFixed(1)} Strom pro Stunde am Tag, nachts weniger. Kein CO₂.`;
  if (have.has('fusionsreaktor')) out.fusionsreaktor = `${tc('fusionsreaktor') * 9} Strom pro Stunde, sauber.`;
  if (have.has('rechenzentrum')) out.rechenzentrum = `${g.ai?.dc ?? 0} von ${tc('rechenzentrum')} Rechenzentren laufen (Strom: ${Math.floor(g.stock.energie ?? 0)}). Rechenleistung ${compute(s)}.`;
  if (have.has('ki_labor')) out.ki_labor = `KI-Fortschritt ${Math.floor(g.ai?.prog ?? 0)} %, Sicherheit ${Math.floor(g.ai?.align ?? 0)} %. Anteil Sicherheitsforschung ${g.ai?.share ?? 30} % (Überblick → Zukunft).`;
  if (have.has('raumhafen')) out.raumhafen = `${g.ai?.servers ?? 0} Orbitalserver im All${g.ai?.flights?.length ? ', eine Rakete fliegt' : ''}. Starten im Überblick → Zukunft.`;
  if (have.has('kraftwerk')) out.kraftwerk += ` Strom auf Vorrat: ${Math.floor(g.stock.energie ?? 0)}.`;
  if (have.has('chipfabrik')) out.chipfabrik = `Nur Leute mit Bildung 40+ arbeiten hier. Davon habt ihr ${G.members(s).filter((p) => !p.child && (p.edu ?? 0) >= 40).length}.`;
}

// ---------- Debug ----------
export function debug(s, o) {
  const g = s.game;
  if (!g.ai) return;
  if (o.bank && g.econ && !g.cb) initBank(s);
  if (o.co2) g.env.co2 += o.co2;
  if (o.ai != null) g.ai.prog = o.ai;
  if (o.align != null) g.ai.align = o.align;
  if (o.servers != null) g.ai.servers = o.servers;
  if (o.rival != null) { g.ai.rival = o.rival; g.ai.rivalOn = true; }
  if (o.edu) for (const p of G.members(s)) p.edu = Math.max(p.edu ?? 0, o.edu);
}
