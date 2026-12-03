// Phase 4 (Nachbarn) und Phase 5 (Land). Läuft im Worker, kennt keine Grafik.
// Computer-Völker mit eigenen Dörfern auf der Karte, Kontakt, Handel, Diplomatie, Krieg in Echtzeit;
// danach Provinzen, Außenposten, Gesetze, Steuern je Schicht, Staatshaushalt und Heer.
// Alles liegt als JSON im Spielstand: g.nations, g.nb (Gebäude der Völker), g.foreign (fremde Figuren),
// g.campaign (eigener Feldzug), g.prov (Provinzen), g.laws, g.bud (Haushalt).

import * as G from './game.js';
import * as V from './village.js';
import * as I from './industry.js';
import { B } from './worldgen.js';

let D = null;
export function setNationData(d) { D = d; }

const rnd = Math.random;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const ND = () => D.nations;
const PLAYER_COLOR = '#d8a030';
const WATER = new Set([B.DEEP, B.OCEAN, B.LAKE, B.RIVER]);
const now = (s) => G.absHours(s.time);
const day = (s) => Math.floor(now(s) / 24);

function inMap(s, x, y) { return x >= 0 && y >= 0 && x < s.world.w && y < s.world.h; }
function landOk(s, x, y) {
  if (!inMap(s, x, y)) return false;
  const b = s.world.biome[y * s.world.w + x];
  return !WATER.has(b) && b !== B.MOUNTAIN && b !== B.SNOW;
}
const isLand = (b) => b !== B.DEEP && b !== B.OCEAN && b !== B.LAKE;

// ---------- Grundzustand ----------
export function ensure(s) {
  const g = s.game;
  if (!D?.nations) return;
  g.foreign ??= [];
  g.nb ??= [];
  g.laws ??= {};
  g.campaign ??= null;
  if (!g.nations) placeNations(s);
  for (const n of g.nations) setLevel(s, n);
  ensureProvinces(s);
}

const LVL_TYPES = [
  { c: 'feuerstelle', h: 'huette', x1: 'trockengestell', x2: 'vorratsgrube', f: null },
  { c: 'versammlungsplatz', h: 'lehmhaus', x1: 'brunnen', x2: 'kornspeicher', f: 'feld' },
  { c: 'versammlungsplatz', h: 'fachwerkhaus', x1: 'taverne', x2: 'wache', f: 'feld' },
  { c: 'versammlungsplatz', h: 'mietshaus', x1: 'fabrik', x2: 'bahnhof', f: 'feld' },
  { c: 'versammlungsplatz', h: 'hochhaus', x1: 'rechenzentrum', x2: 'solarpark', f: 'feld' },
];
const SLOTS = [
  ['c', 0, 0], ['h', -3, -1], ['h', 3, 0], ['h', 0, 3], ['h', -1, -3], ['h', 3, 3], ['h', -3, 2], ['h', 2, -3],
  ['x1', -4, -4], ['x2', 4, -3], ['f', 5, 1], ['f', 5, 2], ['f', 6, 1], ['f', -5, 4], ['f', -5, 5],
];
function nationLevel(s) {
  const i = V.STAGE_ORDER.indexOf(s.stage);
  return i >= 7 ? 4 : i >= 6 ? 3 : i >= 4 ? 2 : i >= 3 ? 1 : 0;
}

function placeNations(s) {
  const g = s.game, w = s.world, nd = ND();
  const want = nd.count[s.sizeKey] ?? 4;
  const minD = Math.max(nd.minDist, w.w * 0.22);
  const cands = [];
  for (let k = 0; k < 4000 && cands.length < 400; k++) {
    const x = 8 + Math.floor(rnd() * (w.w - 16)), y = 8 + Math.floor(rnd() * (w.h - 16));
    if (!landOk(s, x, y)) continue;
    if (Math.hypot(x - g.camp.x, y - g.camp.y) < minD) continue;
    let ok = 0;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (landOk(s, x + dx, y + dy)) ok++;
    if (ok < 66) continue;
    cands.push({ x, y, sc: ok + rnd() * 10 });
  }
  cands.sort((a, b) => b.sc - a.sc);
  const names = nd.names.slice().sort(() => rnd() - 0.5);
  g.nations = [];
  for (const c of cands) {
    if (g.nations.length >= Math.min(want, names.length)) break;
    if (g.nations.some((n) => Math.hypot(n.x - c.x, n.y - c.y) < minD * 0.8)) continue;
    const def = names[g.nations.length];
    const path = G.pathTo(s, { x: g.camp.x, y: g.camp.y }, c.x, c.y);
    const reach = path.length > 0 && Math.hypot(path.length ? (path[path.length - 1] % w.w) - c.x : 99, path.length ? ((path[path.length - 1] / w.w) | 0) - c.y : 99) < 4;
    const pers = def.personality;
    g.nations.push({
      i: g.nations.length, name: def.name, adj: def.adj, color: def.color, pers, likes: def.likes, has: def.has,
      x: c.x, y: c.y, reach, known: false, met: null,
      att: (nd.attitudeBase[pers] ?? 0) + Math.round(rnd() * 10 - 5), rel: 'peace',
      pop: 16 + Math.floor(rnd() * 10), army: 3.5, lvl: -1, weary: 0, trades: 0, lastGift: -999, nextRaid: 0, since: 0,
    });
  }
  for (const n of g.nations) buildVillage(s, n);
}

function buildVillage(s, n) {
  const g = s.game, w = s.world;
  for (const [role, dx, dy] of SLOTS) {
    const x = n.x + dx, y = n.y + dy;
    if (!landOk(s, x, y)) continue;
    if (g.nb.some((b) => b.x === x && b.y === y)) continue;
    const i = y * w.w + x;
    if (w.feature[i]) G.setFeature(s, i, 0);
    g.nb.push({ id: g.nextId++, nat: n.i, role, type: 'huette', x, y, done: true, progress: 0 });
  }
  // Bewohner
  for (let k = 0; k < 4; k++) spawnForeign(s, n, 'v', n.x + Math.round(rnd() * 4 - 2), n.y + Math.round(rnd() * 4 - 2));
}

export function relevel(s) { for (const n of s.game.nations ?? []) setLevel(s, n); }
function setLevel(s, n) {
  const lvl = n.rel === 'annexed' ? Math.max(1, nationLevel(s)) : nationLevel(s);
  if (n.lvl === lvl) return;
  n.lvl = lvl;
  const T = LVL_TYPES[lvl];
  for (const b of s.game.nb) {
    if (b.nat !== n.i) continue;
    const t = T[b.role];
    b.hidden = !t;
    if (t) b.type = t;
    b.crop = t === 'feld' ? { st: 'saat', g: 0.6 } : null;
  }
  G.markBuildingsDirty();
}

export function nationAt(s, x, y, r = 7) {
  return s.game.nations?.find((n) => n.rel !== 'annexed' && Math.hypot(n.x - x, n.y - y) <= r) ?? null;
}

// ---------- Fremde Figuren ----------
function spawnForeign(s, n, kind, x, y, extra) {
  const g = s.game;
  const f = { id: g.nextId++, nat: n.i, kind, x, y, dir: 1, anim: 'idle', path: [], wait: rnd() * 2, look: { skin: Math.floor(rnd() * 4), hair: Math.floor(rnd() * 5), cloth: 0 }, ...extra };
  g.foreign.push(f);
  return f;
}
function goTo(s, f, x, y) { f.path = G.pathTo(s, f, x, y); return f.path.length > 0; }

/** Läuft jeden Rechenschritt (dt in Spielstunden, schon mit actionSpeed) */
export function step(s, dt) {
  const g = s.game;
  if (!g.foreign?.length) return;
  const night = G.isNight(s.time.hour);
  for (const f of g.foreign) {
    const n = g.nations[f.nat];
    if (!n) { f.dead = true; continue; }
    if (f.kind === 'v') {
      f.inside = night;
      if (night) continue;
      if (f.path?.length) { G.move(s, f, dt, 0.5); continue; }
      f.anim = 'idle';
      f.wait -= dt;
      if (f.wait <= 0) {
        f.wait = 1 + rnd() * 3;
        const a = rnd() * Math.PI * 2, r = 1 + rnd() * 4;
        goTo(s, f, Math.round(n.x + Math.cos(a) * r), Math.round(n.y + Math.sin(a) * r));
      }
      continue;
    }
    // Boten, Händler, Krieger: zum Lager und zurück
    if (f.path?.length) { G.move(s, f, dt, f.kind === 'w' ? 0.9 : 0.8); continue; }
    f.anim = 'idle';
    if (f.phase === 'go') {
      f.phase = 'there';
      f.wait = f.kind === 'w' ? 1.5 : 1;
      arrived(s, f, n);
    } else if (f.phase === 'there') {
      if (f.kind === 'w') f.anim = 'work';
      f.wait -= dt;
      if (f.wait <= 0) {
        f.phase = 'home';
        if (!goTo(s, f, n.x, n.y)) f.dead = true;
      }
    } else if (f.phase === 'home') f.dead = true;
  }
  g.foreign = g.foreign.filter((f) => !f.dead);
}

function arrived(s, f, n) {
  const g = s.game;
  if (f.kind === 'e' && !n.known) meet(s, n, 'envoy');
  if (f.kind === 'w' && f.raid != null) {
    const r = g.raids?.find((x) => x.id === f.raid);
    if (r && !r.done) resolveRaid(s, n, r);
  }
}

export function snapshot(s, ents) {
  const g = s.game;
  for (const f of g.foreign ?? []) {
    const n = g.nations[f.nat];
    ents.push({ id: f.id, nat: f.nat, k: 'p', x: +f.x.toFixed(3), y: +f.y.toFixed(3), a: f.anim, d: f.dir, c: f.kind === 'w' ? 'speer' : f.kind === 't' ? 'buendel' : null, st: 'foreign', fc: n?.rel === 'annexed' ? PLAYER_COLOR : n?.color, lk: f.look, i: f.inside ? 1 : 0, w: f.kind === 'w' ? 1 : 0 });
  }
}

export function buildingsList(s) {
  const g = s.game;
  return (g.nb ?? []).filter((b) => !b.hidden).map((b) => {
    const n = g.nations[b.nat];
    return { id: b.id, type: b.type, x: b.x, y: b.y, done: true, progress: 0, work: 0, burning: b.role === 'c' && G.isNight(s.time.hour), v: b.type === 'feld' ? 's2' : null, line: false, u: false, a: false, crop: null, nat: b.nat, nc: n.rel === 'annexed' ? PLAYER_COLOR : n.color, flag: b.role === 'c' || b.role === 'x2' ? 1 : 0 };
  });
}

// ---------- Kontakt ----------
function meet(s, n, how) {
  if (n.known) return;
  n.known = true;
  n.met = now(s);
  n.since = now(s);
  G.reveal(s, n.x, n.y, 8);
  const mood = n.att >= 20 ? 'freundlich' : n.att >= 0 ? 'abwartend' : n.att >= -15 ? 'misstrauisch' : 'feindselig';
  const intro = how === 'envoy' ? `Ein Bote ${F(n, 'von')} ist in euer Lager gekommen!` : how === 'ship' ? `Euer Schiff ist auf ${F(n, 'acc')} gestoßen!` : `Eure Leute haben ein fremdes Dorf entdeckt: ${F(n, 'nom')}.`;
  G.pushEvent('contact', `${intro} Sie leben im ${G.dirName(n.x - s.game.camp.x, n.y - s.game.camp.y)} und wirken ${mood}. Sie mögen ${n.likes.map(resName).join(' und ')} und haben ${n.has.map(resName).join(', ')}. Überblick → Nachbarn: Handel, Geschenke, Verträge.`, { nat: n.i });
}
export function foundNear(s, x, y, r) {
  const out = [];
  for (const n of s.game.nations ?? []) if (!n.known && Math.hypot(n.x - x, n.y - y) <= r) { meet(s, n, 'ship'); out.push(n.name); }
  return out;
}
function F(n, form) { const d = ND().names.find((x) => x.name === n.name); return d?.[form] ?? (form === 'dat' || form === 'von' ? (form === 'von' ? 'vom ' : 'dem ') + n.name : 'das ' + n.name); }
const ucf = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const isPl = (n) => !!ND().names.find((x) => x.name === n.name)?.pl;
export function nationLabel(n, form) { return F(n, form); }
const resName = (k) => k === 'taler' ? 'Taler' : D.resources[k]?.name ?? k;

// ---------- Heer ----------
export function soldiers(s) { return G.members(s).filter((p) => !p.child && (p.job === 'krieger' || p.task?.job === 'krieger' || p.task?.k === 'march')); }
export function horseMul(s) { return s.game.techs?.pferdezucht ? 1.4 : 1; }
export function soldierPower(s, list) { return (list ?? soldiers(s)).reduce((a, p) => a + ND().soldierPower * (0.6 + 0.4 * (p.health / 100)) * (0.85 + 0.15 * (p.skill?.jagen ?? 1)), 0) * horseMul(s) * V.weaponFx(s).soldier; }
export function homeSoldiers(s) { return soldiers(s).filter((p) => p.task?.k !== 'march'); }
export function allyHelp(s) { return (s.game.nations ?? []).filter((n) => n.rel === 'ally').reduce((a, n) => a + n.army * 0.5, 0); }
export function alliesCount(s) { return (s.game.nations ?? []).filter((n) => n.rel === 'ally' || n.rel === 'vassal' || n.rel === 'annexed').length; }
function nationDefense(n) { return n.army * 1.3 + n.lvl * 2 + 2; }

// ---------- Stündlich ----------
export function hourly(s) {
  const g = s.game;
  if (!g.nations) return;
  const h = Math.floor(s.time.hour);
  const ex = s.world.explored;
  for (const n of g.nations) {
    if (!n.known && ex && ex[n.y * s.world.w + n.x]) meet(s, n, 'explore');
    // Kriegszug der Nachbarn
    if (n.rel === 'war' && n.reach && h === 6 && now(s) >= n.nextRaid && n.army >= 2 && !(g.raids ?? []).some((r) => r.nat === n.i && !r.done)) launchRaid(s, n);
  }
  // Stecken gebliebene Überfälle auflösen
  for (const r of g.raids ?? []) if (!r.done && now(s) > r.until) { const n = g.nations[r.nat]; resolveRaid(s, n, r); }
  if (g.raids) g.raids = g.raids.filter((r) => !r.done || now(s) - r.at < 48);
  campaignHourly(s);
}

function launchRaid(s, n) {
  const g = s.game;
  const size = Math.max(2, Math.min(Math.floor(n.army), 2 + n.lvl * 2 + Math.floor(rnd() * 2)));
  const id = g.nextId++;
  const r = { id, nat: n.i, n: size, at: now(s), until: now(s) + 40, done: false };
  (g.raids ??= []).push(r);
  for (let k = 0; k < size; k++) {
    const f = spawnForeign(s, n, 'w', n.x + Math.round(rnd() * 2 - 1), n.y + Math.round(rnd() * 2 - 1), { phase: 'go', raid: id });
    if (!goTo(s, f, g.camp.x + Math.round(rnd() * 4 - 2), g.camp.y + Math.round(rnd() * 4 - 2))) f.dead = true;
  }
  n.nextRaid = now(s) + 24 * (5 + Math.floor(rnd() * 5));
  const dist = Math.hypot(n.x - g.camp.x, n.y - g.camp.y);
  G.pushEvent('danger', `Krieg! ${size} Krieger ${F(n, 'von')} ziehen aus dem ${G.dirName(n.x - g.camp.x, n.y - g.camp.y)} heran. Ankunft in etwa ${Math.max(1, Math.round(dist / (D.balance.walkTilesPerHour * D.balance.actionSpeed * 0.9)))} Stunden. Mauern, Wachen und Krieger verteidigen.`, { nat: n.i });
}

function resolveRaid(s, n, r) {
  const g = s.game;
  r.done = true;
  const atk = r.n * 2.2 * (1 + n.lvl * 0.2) * (0.8 + rnd() * 0.4);
  const def = G.defenseOf(s);
  const allies = allyHelp(s);
  const total = def.total + allies;
  for (const f of g.foreign) if (f.raid === r.id && f.phase === 'go') { f.phase = 'there'; f.wait = 0.5; f.path = []; }
  if (total >= atk) {
    const lost = Math.max(1, Math.round(r.n * (0.3 + rnd() * 0.3)));
    n.army = Math.max(0, n.army - lost);
    n.weary += 1;
    const why = [def.soldiers >= 1 && 'eure Krieger', def.hedge >= 2 && 'die Mauern', def.guards && 'die Wachen', allies > 0 && 'eure Verbündeten', def.group >= 2 && 'die vielen Leute'].filter(Boolean).join(', ') || 'eure Leute';
    G.pushEvent('repelled', `Der Angriff ${F(n, 'von')} wurde abgewehrt (${Math.round(total)} gegen ${Math.round(atk)}). Dank an ${why}. Sie verlieren ${lost} Krieger.`);
    for (const p of homeSoldiers(s)) if (rnd() < 0.25) p.health = Math.max(20, p.health - 20);
    return;
  }
  const loot = [];
  const take = (k, frac, max) => { const v = Math.min(max, Math.floor((g.stock[k] ?? 0) * frac)); if (v > 0) { g.stock[k] -= v; loot.push(`${v} ${resName(k)}`); } };
  take('nahrung', 0.25, 60);
  for (const k of ['werkzeug', 'stoff', 'brot', 'felle', 'keramik'].sort(() => rnd() - 0.5).slice(0, 2)) take(k, 0.2, 20);
  if (g.econ) { const c = Math.min(40, Math.floor(g.econ.treasury * 0.2)); if (c > 0) { g.econ.treasury -= c; loot.push(`${c} Taler`); } }
  const adults = G.members(s).filter((p) => !p.child);
  const hurt = [];
  for (let k = 0; k < 2 && adults.length; k++) { const v = adults[Math.floor(rnd() * adults.length)]; v.health = Math.max(15, v.health - 35); if (!hurt.includes(v.name)) hurt.push(v.player ? 'du' : v.name); }
  n.att = Math.min(n.att, -40);
  n.weary += 0.7; // Beute gemacht: Lust auf Krieg sinkt
  G.pushEvent('attack', `Überfall! Die Krieger ${F(n, 'von')} waren zu stark (${Math.round(atk)} gegen eure ${Math.round(total)}). Sie rauben ${loot.join(', ') || 'kaum etwas'}. Verletzt: ${hurt.join(', ') || 'niemand'}. Baut eine Kaserne und Mauern oder schließt Frieden.`);
}

// ---------- Eigener Feldzug ----------
function startCampaign(s, n) {
  const g = s.game;
  if (g.campaign) return 'Eure Krieger sind schon unterwegs.';
  const list = homeSoldiers(s).filter((p) => p.health >= 40);
  if (!list.length) return 'Ihr habt keine einsatzbereiten Krieger. Baut eine Kaserne und stellt Leute auf „Krieger“.';
  const sea = !n.reach;
  if (sea && !V.hasDone(s, 'hafen')) return `${ucf(F(n, 'nom'))} ${isPl(n) ? 'sind' : 'ist'} nur über das Meer erreichbar. Dafür braucht ihr einen Hafen.`;
  const dist = Math.hypot(n.x - g.camp.x, n.y - g.camp.y);
  g.campaign = { nat: n.i, ids: list.map((p) => p.id), at: now(s), sea, until: sea ? now(s) + 24 + dist / 6 : now(s) + 60, fought: false };
  for (const p of list) {
    p.task = { k: 'march', nat: n.i, phase: sea ? 'sail' : 'go' };
    p.path = sea ? [] : G.pathTo(s, p, n.x + Math.round(rnd() * 4 - 2), n.y + 3 + Math.round(rnd() * 2));
    p.act = `Zieht gegen ${F(n, 'acc')}`;
    p.carry = null;
  }
  G.pushEvent('toast', `${list.length} Krieger ziehen ${sea ? 'per Schiff ' : ''}gegen ${F(n, 'acc')}.`);
  return null;
}

/** Aufgabe „march“: zum fremden Dorf, kämpfen, zurück */
export function act(s, p, dt) {
  const t = p.task;
  if (t?.k !== 'march') return false;
  const g = s.game;
  p.needs.energy = Math.max(p.needs.energy, 25);
  if (t.phase === 'go') {
    if (G.move(s, p, dt, 1)) { t.phase = 'wait'; p.act = 'Wartet auf den Angriff'; }
  } else if (t.phase === 'wait' || t.phase === 'sail') {
    p.anim = 'idle';
  } else if (t.phase === 'fight') {
    p.anim = 'work';
    p.act = 'Kämpft';
    if (now(s) >= t.until) { t.phase = 'back'; p.path = G.pathTo(s, p, g.camp.x + Math.round(rnd() * 4 - 2), g.camp.y + Math.round(rnd() * 4 - 2)); p.act = 'Kehrt heim'; }
  } else if (t.phase === 'back') {
    if (G.move(s, p, dt, 1)) { p.task = null; p.path = null; }
  } else if (t.phase === 'sailback') {
    if (now(s) >= t.until) { p.task = null; p.x = g.camp.x + 1; p.y = g.camp.y + 1; }
  }
  return true;
}
export function hiddenMarch(p) { return p.task?.k === 'march' && (p.task.phase === 'sail' || p.task.phase === 'sailback'); }

function campaignHourly(s) {
  const g = s.game, c = g.campaign;
  if (!c) return;
  const n = g.nations[c.nat];
  const ps = c.ids.map((id) => g.people.find((p) => p.id === id)).filter((p) => p && p.status === 'member' && p.task?.k === 'march');
  if (!ps.length) { g.campaign = null; return; }
  if (!c.fought) {
    const ready = c.sea ? now(s) >= c.until : ps.filter((p) => p.task.phase === 'wait').length >= Math.ceil(ps.length * 0.7) || now(s) >= c.until;
    if (!ready) return;
    c.fought = true;
    const our = soldierPower(s, ps) * (0.85 + rnd() * 0.3);
    const their = nationDefense(n) * (0.85 + rnd() * 0.3);
    const back = c.sea ? now(s) + 24 + Math.hypot(n.x - g.camp.x, n.y - g.camp.y) / 6 : 0;
    for (const p of ps) {
      if (c.sea) { p.task.phase = 'sailback'; p.task.until = back; }
      else { p.task.phase = 'fight'; p.task.until = now(s) + 2; }
    }
    if (our >= their) {
      const lost = Math.max(1, Math.round(n.army * 0.6));
      n.army = Math.max(0, n.army - lost);
      n.weary += 2;
      const loot = {};
      for (const k of n.has) loot[k] = 15 + Math.floor(rnd() * 15);
      const cap = G.capacity(s);
      for (const [k, v] of Object.entries(loot)) g.stock[k] = Math.min((cap[k] ?? 999) + v, (g.stock[k] ?? 0) + v);
      for (const p of ps) if (rnd() < 0.3) p.health = Math.max(25, p.health - 25);
      const was = n.rel;
      n.rel = 'vassal';
      n.att = Math.max(-20, Math.min(n.att, 0));
      n.since = now(s);
      G.pushEvent('victory', `Sieg! Eure Krieger haben ${F(n, 'acc')} besiegt (${Math.round(our)} gegen ${Math.round(their)}). Beute: ${Object.entries(loot).map(([k, v]) => `${v} ${resName(k)}`).join(', ')}. ${was === 'vassal' ? '' : `${ucf(F(n, 'nom'))} ${isPl(n) ? 'sind jetzt eure Vasallen und zahlen' : 'ist jetzt euer Vasall und zahlt'} jeden Tag Tribut.`}`, { nat: n.i });
      for (const o of g.nations) if (o !== n && o.known && o.pers !== 'aggressive') o.att -= 4;
    } else {
      n.weary += 0.5;
      let fallen = null;
      for (const p of ps) p.health = Math.max(15, p.health - 30 - rnd() * 20);
      if (ps.length > 2 && rnd() < 0.35) { fallen = ps[Math.floor(rnd() * ps.length)]; }
      if (fallen && !fallen.player) { fallen.status = 'gone'; g.stats.died = (g.stats.died ?? 0) + 1; }
      G.pushEvent('defeat', `Niederlage: ${ucf(F(n, 'nom'))} ${isPl(n) ? 'waren' : 'war'} zu stark (${Math.round(their)} gegen eure ${Math.round(our)}). Die Krieger kehren verwundet heim${fallen && !fallen.player ? `, ${fallen.name} ist gefallen` : ''}. Mehr Krieger, Pferdezucht oder Verbündete helfen.`);
    }
    return;
  }
  if (ps.every((p) => p.task.phase !== 'fight' && p.task.phase !== 'go' && p.task.phase !== 'wait')) {
    if (!ps.some((p) => p.task.phase === 'sailback')) g.campaign = null;
  }
}

// ---------- Täglich ----------
export function daily(s) {
  const g = s.game;
  if (!g.nations) return;
  const lvl = nationLevel(s);
  for (const n of g.nations) {
    setLevel(s, n);
    if (n.rel === 'annexed') continue;
    n.trades = 0;
    const maxPop = 30 + lvl * 20;
    n.pop = Math.min(maxPop, n.pop + 0.25 + rnd() * 0.2);
    n.army = Math.min(n.pop * 0.2, n.army + 0.35);
    // Stimmung pendelt zur Grundhaltung zurück
    const base = ND().attitudeBase[n.pers] ?? 0;
    if (n.rel === 'war') n.att += (-60 - n.att) * 0.05;
    else n.att += (base - n.att) * 0.03;
    if (n.known && V.hasDone(s, 'gesandtenhaus') && n.rel !== 'war') n.att += 1;
    if (n.rel === 'pact' || n.rel === 'ally') n.att += 0.3;
    n.att = clamp(n.att, -100, 100);
    // Bewohnerzahl der Figuren
    const vs = g.foreign.filter((f) => f.nat === n.i && f.kind === 'v').length;
    if (vs < 3 + n.lvl) spawnForeign(s, n, 'v', n.x, n.y);
    if (!n.known) {
      // Ab dem Dorf finden die Nachbarn euch auch selbst
      if (V.stageAt(s, 'dorf') && rnd() < 0.07) {
        if (n.reach) { const f = spawnForeign(s, n, 'e', n.x, n.y, { phase: 'go' }); if (!goTo(s, f, g.camp.x + 1, g.camp.y + 2)) f.dead = true; }
        else if (V.stageAt(s, 'stadt')) meet(s, n, 'ship');
      }
      continue;
    }
    // Verträge: Waren fließen
    if (n.rel === 'pact' || n.rel === 'ally') {
      const k = n.has[day(s) % n.has.length];
      addStock(s, k, 3);
      const want = n.likes.find((x) => (g.stock[x] ?? 0) >= 6);
      if (want) g.stock[want] -= 2;
      budAdd(s, 'handel', 2);
      if (g.econ) g.econ.treasury += 2;
    }
    if (n.rel === 'vassal') {
      for (const k of n.has) addStock(s, k, 2);
      budAdd(s, 'tribut', 4);
      if (g.econ) g.econ.treasury += 4;
      n.att += 0.2;
    }
    // Krieg und Frieden: die KI entscheidet
    if (n.rel === 'war') {
      n.weary += 0.1;
      if (n.weary >= 4 && rnd() < 0.3) {
        n.rel = 'peace'; n.att = -15; n.weary = 0;
        G.pushEvent('peace', `${ucf(F(n, 'nom'))} ${isPl(n) ? 'bitten um Frieden und ziehen ihre' : 'bittet um Frieden und zieht seine'} Krieger zurück. Der Krieg ist vorbei.`, { nat: n.i });
      }
    } else if (n.rel === 'peace' && V.stageAt(s, 'stadt') && now(s) - n.since > 15 * 24 && n.att < -25 && n.reach) {
      const our = G.defenseOf(s).total;
      const ch = (ND().warChance[n.pers] ?? 0) * (1 + (-n.att - 25) / 50) * (n.army * 1.5 > our ? 1.5 : 0.5);
      if (rnd() < ch) {
        n.rel = 'war'; n.since = now(s); n.weary = 0; n.nextRaid = now(s) + 24 * 2;
        G.pushEvent('war', `${ucf(F(n, 'nom'))} ${isPl(n) ? 'haben' : 'hat'} euch den Krieg erklärt! In den nächsten Tagen ziehen ihre Krieger gegen euch. Mauern, Wachen und eine Kaserne helfen. Frieden könnt ihr im Überblick → Nachbarn anbieten.`, { nat: n.i });
      }
    }
  }
  landDaily(s);
}
function addStock(s, k, v) {
  const g = s.game, cap = G.capacity(s);
  g.stock[k] = Math.min(Math.max(cap[k] ?? 999, g.stock[k] ?? 0), (g.stock[k] ?? 0) + v);
}

// ---------- Handel und Diplomatie ----------
function priceOf(s, k) { return k === 'taler' ? 1 : V.price(s, k); }
function tradeMul(s, n) {
  let m = clamp(0.75 + n.att / 200, 0.5, 1.25);
  if (n.rel === 'pact' || n.rel === 'ally') m *= 1.15;
  if (n.rel === 'vassal') m *= 1.25;
  if (s.game.laws?.marktfreiheit) m *= 1.2;
  return m;
}
export function offers(s, n) {
  let out = [];
  const give = 10;
  for (const L of n.likes) for (const H of n.has) {
    if (L === H) continue;
    out.push({ give: L, gn: give, get: H, qn: clamp(Math.round(give * priceOf(s, L) / priceOf(s, H) * 1.15 * tradeMul(s, n)), 1, 60) });
  }
  out.sort((a, b) => b.qn * priceOf(s, b.get) - a.qn * priceOf(s, a.get));
  out = out.slice(0, 5);
  if (s.game.econ) {
    for (const H of n.has) out.push({ give: 'taler', gn: Math.max(1, Math.round(10 * priceOf(s, H) / tradeMul(s, n))), get: H, qn: 10 });
    for (const L of n.likes) out.push({ give: L, gn: 10, get: 'taler', qn: Math.max(1, Math.round(10 * priceOf(s, L) * 1.2 * tradeMul(s, n))) });
  }
  return out.slice(0, 10);
}
const MAX_TRADES = (n) => (n.rel === 'pact' || n.rel === 'ally' ? 5 : 3);

export function command(s, c) {
  const g = s.game;
  switch (c.type) {
    case 'nation': {
      const n = g.nations?.[c.nat];
      if (!n || !n.known) return 'Dieses Volk kennt ihr noch nicht.';
      return diplo(s, n, c);
    }
    case 'recruit': {
      if (!V.hasDone(s, 'kaserne')) return 'Erst eine Kaserne bauen.';
      if (c.n > 0) {
        const slots = g.buildings.filter((b) => b.done && b.type === 'kaserne').length * 8 + (g.laws.wehrpflicht ? Math.floor(G.members(s).length / 10) : 0);
        if (soldiers(s).length >= slots) return `Alle ${slots} Plätze in den Kasernen sind belegt.`;
        const cand = G.members(s).filter((p) => !p.child && !p.player && p.job !== 'krieger' && !p.sick).sort((a, b) => (b.skill.jagen + b.skill.stein) - (a.skill.jagen + a.skill.stein) + (a.job === 'auto' ? -1 : 1) - (b.job === 'auto' ? -1 : 1));
        const p = cand[0];
        if (!p) return 'Niemand frei.';
        p.job = 'krieger'; p.task = null; p.path = null; p.pref = null;
        G.pushEvent('toast', `${p.name} wird Krieger.`);
      } else {
        const p = soldiers(s).find((q) => q.task?.k !== 'march');
        if (p) { p.job = 'auto'; p.task = null; p.path = null; G.pushEvent('toast', `${p.name} kehrt zur normalen Arbeit zurück.`); }
      }
      return null;
    }
    case 'law': {
      const L = D.laws?.[c.key];
      if (!L) return null;
      if (!V.stageAt(s, 'land')) return 'Gesetze gibt es ab der Stufe Land.';
      if (c.on) g.laws[c.key] = true; else delete g.laws[c.key];
      G.pushEvent('toast', `${L.name} ${c.on ? 'eingeführt' : 'abgeschafft'}.`);
      return null;
    }
    case 'taxCls': {
      if (!g.econ) return null;
      g.econ.taxCls ??= {};
      g.econ.taxCls[c.cls] = clamp(Math.round(c.value), 0, 60);
      return null;
    }
    case 'colony': return colonize(s, c.prov);
    case 'annex': {
      const n = g.nations?.[c.nat];
      if (!n || n.rel !== 'vassal') return 'Nur Vasallen können eingegliedert werden.';
      if (!V.stageAt(s, 'land') || !V.hasDone(s, 'rathaus')) return 'Eingliedern braucht die Stufe Land und ein Rathaus.';
      n.rel = 'annexed';
      const pi = g.prov?.seeds.findIndex((p) => p.o === n.i);
      if (pi >= 0) { g.prov.seeds[pi].o = 'P'; g.prov.seeds[pi].pop = Math.round(n.pop * 0.6); }
      n.lvl = -1; setLevel(s, n);
      G.pushEvent('stage', `${ucf(F(n, 'nom'))} ${isPl(n) ? 'gehören' : 'gehört'} jetzt zu eurem Land. Seine Provinz bringt Steuern und Waren.`, { stage: 'land' });
      return null;
    }
  }
  return null;
}

function diplo(s, n, c) {
  const g = s.game;
  const t = now(s);
  switch (c.act) {
    case 'gift': {
      if (n.rel === 'war') return 'Im Krieg nehmen sie keine Geschenke an. Biete zuerst Frieden an.';
      if (t - n.lastGift < 24 * 3) return 'Ihr habt erst vor kurzem etwas geschenkt.';
      const k = n.likes.find((x) => (g.stock[x] ?? 0) >= 10) ?? (['nahrung', 'holz', 'felle'].find((x) => (g.stock[x] ?? 0) >= 15));
      if (!k) return `Für ein Geschenk braucht ihr 10 ${n.likes.map(resName).join(' oder ')} (oder 15 Nahrung, Holz, Felle).`;
      const amt = n.likes.includes(k) ? 10 : 15;
      g.stock[k] -= amt;
      const up = n.likes.includes(k) ? 12 : 6;
      n.att = clamp(n.att + up, -100, 100);
      n.lastGift = t;
      spawnTrader(s, n);
      G.pushEvent('toast', `Geschenk an ${F(n, 'acc')}: ${amt} ${resName(k)}. Beziehung +${up}.`);
      return null;
    }
    case 'trade': {
      if (n.rel === 'war') return 'Mit Kriegsgegnern wird nicht gehandelt.';
      if (n.trades >= MAX_TRADES(n)) return `${ucf(F(n, 'nom'))} ${isPl(n) ? 'haben' : 'hat'} heute genug gehandelt. Morgen wieder${n.rel === 'pact' || n.rel === 'ally' ? '' : ' (mit Handelsabkommen öfter)'}.`;
      const o = offers(s, n)[c.i];
      if (!o) return null;
      if (o.give === 'taler') { if (!g.econ || g.econ.treasury < o.gn) return 'Zu wenig Taler in der Staatskasse.'; g.econ.treasury -= o.gn; budAdd(s, 'handel', -o.gn); }
      else { if ((g.stock[o.give] ?? 0) < o.gn) return `Zu wenig ${resName(o.give)}.`; g.stock[o.give] -= o.gn; }
      if (o.get === 'taler') { g.econ.treasury += o.qn; budAdd(s, 'handel', o.qn); } else addStock(s, o.get, o.qn);
      n.trades++;
      n.att = clamp(n.att + 1, -100, 100);
      spawnTrader(s, n);
      G.pushEvent('toast', `Handel mit ${F(n, 'dat')}: ${o.gn} ${resName(o.give)} gegen ${o.qn} ${resName(o.get)}.`);
      return null;
    }
    case 'pact': {
      if (!g.techs.diplomatie || !V.hasDone(s, 'gesandtenhaus')) return 'Ein Handelsabkommen braucht die Forschung Diplomatie und ein Gesandtenhaus.';
      if (n.rel !== 'peace') return 'Das geht nur im Frieden.';
      if (n.att < 15) return `${ucf(F(n, 'nom'))} ${isPl(n) ? 'vertrauen' : 'vertraut'} euch noch nicht genug (Beziehung ${Math.round(n.att)}, nötig 15). Geschenke und Handel helfen.`;
      n.rel = 'pact'; n.since = t;
      G.pushEvent('peace', `Handelsabkommen mit ${F(n, 'dat')}! Jeden Tag kommen Waren, ihr dürft öfter und günstiger handeln.`, { nat: n.i });
      return null;
    }
    case 'ally': {
      if (n.rel !== 'pact') return 'Ein Bündnis braucht zuerst ein Handelsabkommen.';
      if (n.att < 45) return `Für ein Bündnis braucht es Beziehung 45 (jetzt ${Math.round(n.att)}).`;
      n.rel = 'ally'; n.since = t;
      G.pushEvent('peace', `Bündnis mit ${F(n, 'dat')}! Sie helfen bei der Verteidigung und zählen als Verbündete für die Stufe Land.`, { nat: n.i });
      return null;
    }
    case 'war': {
      if (n.rel === 'war' || n.rel === 'vassal') return null;
      n.rel = 'war'; n.since = t; n.att = Math.min(n.att - 40, -40); n.weary = 0; n.nextRaid = t + 24 * 3;
      for (const o of g.nations) if (o !== n && o.known && o.pers !== 'aggressive') o.att -= 5;
      G.pushEvent('war', `Ihr habt ${F(n, 'dat')} den Krieg erklärt. Schickt eure Krieger (Kaserne) oder rechnet mit Gegenangriffen.`, { nat: n.i });
      return null;
    }
    case 'peace': {
      if (n.rel !== 'war') return null;
      const ours = soldierPower(s) + G.defenseOf(s).total;
      if (n.weary >= 2 || n.att > -35 || n.army * 1.5 < ours * 0.5) {
        n.rel = 'peace'; n.att = Math.max(n.att, -20); n.weary = 0; n.since = t;
        G.pushEvent('peace', `Frieden mit ${F(n, 'dat')}.`, { nat: n.i });
        return null;
      }
      n.att += 3;
      return `${ucf(F(n, 'nom'))} ${isPl(n) ? 'lehnen' : 'lehnt'} ab. Sie fühlen sich stärker. Wehrt ihre Angriffe ab oder besiegt sie, dann sind sie bereit.`;
    }
    case 'attack': {
      const why = attackBlock(s, n);
      if (why) return why;
      return startCampaign(s, n);
    }
  }
  return null;
}
function spawnTrader(s, n) {
  const g = s.game;
  if (!n.reach) return;
  const f = spawnForeign(s, n, 't', n.x, n.y, { phase: 'go' });
  if (!goTo(s, f, g.camp.x + Math.round(rnd() * 3), g.camp.y + 2)) f.dead = true;
}

const REL_NAME = { peace: 'Frieden', pact: 'Handelsabkommen', ally: 'Bündnis', war: 'Krieg', vassal: 'Vasall', annexed: 'eingegliedert' };
const PERS_NAME = { friendly: 'freundlich', neutral: 'zurückhaltend', proud: 'stolz', aggressive: 'kriegerisch' };
/** Warum (noch) nicht angegriffen werden kann – null = Angriff möglich */
export function attackBlock(s, n) {
  const g = s.game;
  if (n.rel !== 'war') return 'Erst den Krieg erklären.';
  if (g.campaign) return `Eure Krieger sind schon unterwegs (Feldzug gegen ${g.nations[g.campaign.nat].name}).`;
  if (!soldiers(s).length) {
    if (!g.techs.bronzeguss) return 'Braucht die Forschung Bronzeguss, dann eine Kaserne und Krieger.';
    if (!V.hasDone(s, 'kaserne')) return 'Braucht eine fertige Kaserne (Bauen → Kaserne), dann Krieger anwerben.';
    return 'Ihr habt keine Krieger. Überblick → Nachbarn → „＋ Krieger anwerben“.';
  }
  if (!homeSoldiers(s).some((p) => p.health >= 40)) return 'Keine einsatzbereiten Krieger zuhause (verletzt oder unterwegs).';
  if (!n.reach && !V.hasDone(s, 'hafen')) return 'Nur über das Meer erreichbar: braucht einen Hafen.';
  return null;
}
export function natBrief(s) {
  return (s.game.nations ?? []).map((n) => n.known ? {
    name: n.name, rel: n.rel, relName: REL_NAME[n.rel], att: Math.round(n.att),
    ...(n.rel === 'war' ? { atkWhy: attackBlock(s, n), power: Math.round(soldierPower(s, homeSoldiers(s).filter((p) => p.health >= 40)) * 10) / 10, def: Math.round(nationDefense(n)), camp: s.game.campaign?.nat === n.i } : {}),
  } : null);
}
export function nationsInfo(s) {
  const g = s.game;
  if (!g.nations) return null;
  const sol = soldiers(s);
  const slots = g.buildings.filter((b) => b.done && b.type === 'kaserne').length * 8 + (g.laws?.wehrpflicht ? Math.floor(G.members(s).length / 10) : 0);
  return {
    list: g.nations.map((n) => n.known ? {
      i: n.i, name: n.name, color: n.color, pers: PERS_NAME[n.pers], rel: n.rel, relName: REL_NAME[n.rel], att: Math.round(n.att), pop: Math.round(n.pop), army: Math.round(n.army * 10) / 10,
      def: Math.round(nationDefense(n)), atkWhy: n.rel === 'war' ? attackBlock(s, n) : null, dir: G.dirName(n.x - g.camp.x, n.y - g.camp.y), dist: Math.round(Math.hypot(n.x - g.camp.x, n.y - g.camp.y)), reach: n.reach,
      likes: n.likes, has: n.has, trades: MAX_TRADES(n) - n.trades, offers: n.rel === 'war' ? [] : offers(s, n), x: n.x, y: n.y,
      giftReady: now(s) - n.lastGift >= 72,
    } : { i: n.i, unknown: true }).filter((n) => !n.unknown),
    unknown: g.nations.filter((n) => !n.known).length,
    army: { n: sol.length, slots, power: Math.round(soldierPower(s) * 10) / 10, home: homeSoldiers(s).length, horse: !!g.techs.pferdezucht, defense: Math.round(G.defenseOf(s).total * 10) / 10, allies: Math.round(allyHelp(s) * 10) / 10, campaign: g.campaign ? g.nations[g.campaign.nat].name : null, wage: g.laws?.wehrpflicht ? 0 : ND().soldierWagePerHour * 24 },
    canDiplo: !!g.techs.diplomatie && V.hasDone(s, 'gesandtenhaus'),
    raids: (g.raids ?? []).filter((r) => !r.done).map((r) => F(g.nations[r.nat], 'von')),
  };
}

// ---------- Phase 5: Provinzen ----------
const SYL1 = ['Ober', 'Unter', 'Hoch', 'Grün', 'Stein', 'Wald', 'See', 'Fels', 'Eich', 'Linden', 'Birk', 'Moor', 'Sonn', 'Wind', 'Kalt', 'Roß', 'Hirsch', 'Bären', 'Gold', 'Silber', 'Schön', 'Mühl'];
const SYL2 = ['au', 'tal', 'berg', 'feld', 'mark', 'gau', 'heim', 'land', 'wald', 'ach', 'hof', 'stein', 'bach', 'wies'];
function provName(k) { return SYL1[(k * 7 + 3) % SYL1.length] + SYL2[(k * 5 + 1) % SYL2.length]; }

function ensureProvinces(s) {
  const g = s.game, w = s.world;
  if (g.prov || !D.provinces) return;
  const want = D.provinces.count[s.sizeKey] ?? 14;
  const seeds = [{ x: g.camp.x, y: g.camp.y, o: 'P', pop: 0 }];
  for (const n of g.nations) seeds.push({ x: n.x, y: n.y, o: n.i, pop: 0 });
  let land = 0;
  for (let i = 0; i < w.w * w.h; i++) if (isLand(w.biome[i])) land++;
  const sp = Math.sqrt(land / want) * 0.85;
  for (let k = 0; k < 6000 && seeds.length < want; k++) {
    const x = Math.floor(rnd() * w.w), y = Math.floor(rnd() * w.h);
    if (!landOk(s, x, y)) continue;
    if (seeds.some((q) => Math.hypot(q.x - x, q.y - y) < sp)) continue;
    seeds.push({ x, y, o: null, pop: 0 });
  }
  seeds.forEach((q, k) => { q.n = k === 0 ? 'Kernland' : provName(k + (w.w % 7)); });
  g.prov = { seeds };
}
let pmCache = null, pmKey = null;
/** Provinz je Kachel (-1 = Wasser). Wird in Worker und Oberfläche gleich berechnet. */
export function computeProvMap(w, seeds) {
  const out = new Int16Array(w.w * w.h).fill(-1);
  for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
    const i = y * w.w + x;
    if (!isLand(w.biome[i])) continue;
    let best = -1, bd = Infinity;
    for (let k = 0; k < seeds.length; k++) { const d = (seeds[k].x - x) ** 2 + (seeds[k].y - y) ** 2; if (d < bd) { bd = d; best = k; } }
    out[i] = best;
  }
  return out;
}
function provMap(s) {
  const key = s.world.seedText + s.game.prov.seeds.length;
  if (pmKey !== key) { pmCache = computeProvMap(s.world, s.game.prov.seeds); pmKey = key; }
  return pmCache;
}
export function provinceAt(s, x, y) {
  if (!s.game.prov || !inMap(s, x, y)) return -1;
  return provMap(s)[y * s.world.w + x];
}

function colonize(s, pi) {
  const g = s.game;
  const P = g.prov?.seeds[pi];
  if (!P) return null;
  if (!V.stageAt(s, 'land') || !V.hasDone(s, 'rathaus')) return 'Außenposten gibt es ab der Stufe Land (mit Rathaus).';
  if (P.o !== null) return 'Diese Provinz gehört schon jemandem.';
  if (!s.world.explored?.[P.y * s.world.w + P.x]) return 'Diese Provinz ist noch unerforscht.';
  const oc = I.colonyCheck(s, P);
  if (oc) return oc;
  const cost = D.provinces.colonyCost;
  for (const [k, v] of Object.entries(cost)) if ((g.stock[k] ?? 0) < v) return `Für einen Außenposten fehlt ${resName(k)} (${v} nötig).`;
  const free = G.members(s).filter((p) => !p.child && !p.player && p.job !== 'krieger').sort((a, b) => (a.mood ?? 50) - (b.mood ?? 50));
  const nCol = D.provinces.colonists;
  if (free.length < nCol + 10) return `Ihr braucht genug Leute: ${nCol} ziehen als Siedler fort.`;
  // Bauplatz nahe dem Provinzzentrum
  let spot = null;
  for (let r = 0; r < 6 && !spot; r++) for (let k = 0; k < 16 && !spot; k++) {
    const a = (k / 16) * Math.PI * 2, x = Math.round(P.x + Math.cos(a) * r), y = Math.round(P.y + Math.sin(a) * r);
    if (landOk(s, x, y) && !g.buildings.some((b) => b.x === x && b.y === y) && !g.nb.some((b) => b.x === x && b.y === y)) spot = { x, y };
  }
  if (!spot) return 'Kein Bauplatz in dieser Provinz.';
  for (const [k, v] of Object.entries(cost)) g.stock[k] -= v;
  const go = free.slice(0, nCol);
  for (const p of go) { p.status = 'gone'; }
  const i = spot.y * s.world.w + spot.x;
  if (s.world.feature[i]) G.setFeature(s, i, 0);
  g.buildings.push({ id: g.nextId++, type: 'aussenposten', x: spot.x, y: spot.y, done: true, progress: 0, prov: pi });
  P.o = 'P';
  P.pop = nCol;
  G.reveal(s, P.x, P.y, 10);
  G.markBuildingsDirty();
  G.pushEvent('built', `${I.overseas(s, P) ? 'Kolonie' : 'Außenposten'} in ${P.n} gegründet! ${go.map((p) => p.name).join(', ')} siedeln dort. Die Provinz bringt jeden Tag Steuern und Waren${I.overseas(s, P) ? ', dazu Kolonialwaren (Gewürze, Kaffee, Tee)' : ''}.`);
  return null;
}

const PROV_GOODS = { [B.FOREST]: 'holz', [B.TAIGA]: 'holz', [B.JUNGLE]: 'holz', [B.HILLS]: 'stein', [B.MOUNTAIN]: 'stein', [B.STEPPE]: 'felle', [B.TUNDRA]: 'felle', [B.GRASS]: 'nahrung', [B.SAVANNA]: 'nahrung', [B.SWAMP]: 'kraeuter', [B.BEACH]: 'nahrung', [B.DESERT]: 'stein' };
function provGood(s, P) { return PROV_GOODS[s.world.biome[P.y * s.world.w + P.x]] ?? 'nahrung'; }

function landDaily(s) {
  const g = s.game;
  if (!g.prov) return;
  const inc = D.provinces.incomePerProvince;
  if (V.stageAt(s, 'land')) {
    g.prov.seeds.forEach((P, k) => {
      if (P.o !== 'P' || k === 0) return;
      P.pop = Math.min(30, (P.pop ?? 4) + (rnd() < 0.15 ? 1 : 0));
      const t = inc + P.pop * 0.2;
      if (g.econ) { g.econ.treasury += t; budAdd(s, 'provinzen', t); }
      addStock(s, provGood(s, P), 2 + Math.round(P.pop * 0.15));
      const pb = s.world.biome[P.y * s.world.w + P.x];
      if (g.techs?.eisenverhuettung && (pb === B.HILLS || pb === B.MOUNTAIN)) addStock(s, 'erz', 2);
    });
    // Gesetze kosten Geld
    if (g.econ) {
      let cost = 0;
      if (g.laws.schulpflicht) cost += 2 * V.doneOf(s, 'schule').length;
      if (g.laws.armenfuersorge) cost += 0.15 * G.members(s).length;
      if (g.laws.gerichte) cost += 1.5;
      g.econ.treasury -= cost;
      budAdd(s, 'gesetze', -cost);
    }
  }
  // Haushalt: Tageswerte ablegen
  if (g.bud) {
    g.bud.hist.push({ d: day(s), ...g.bud.today });
    if (g.bud.hist.length > 30) g.bud.hist.shift();
    g.bud.today = {};
  }
}

export function landInfo(s) {
  const g = s.game;
  if (!g.prov) return null;
  const pm = provMap(s);
  const size = new Array(g.prov.seeds.length).fill(0);
  for (let i = 0; i < pm.length; i++) if (pm[i] >= 0) size[pm[i]]++;
  const ex = s.world.explored;
  const provs = g.prov.seeds.map((P, k) => ({ k, n: P.n, o: P.o, pop: P.pop ?? 0, size: size[k], known: !!ex?.[P.y * s.world.w + P.x], good: provGood(s, P), x: P.x, y: P.y, owner: P.o === 'P' ? 'Euer Land' : P.o == null ? 'frei' : g.nations[P.o]?.name ?? '?' }));
  const hist = g.bud?.hist ?? [];
  const last7 = hist.slice(-7);
  const avg = {};
  for (const h of last7) for (const [k, v] of Object.entries(h)) if (k !== 'd') avg[k] = (avg[k] ?? 0) + v / last7.length;
  return {
    provs, laws: g.laws, land: V.stageAt(s, 'land'), rathaus: V.hasDone(s, 'rathaus'),
    taxCls: { ...(g.econ?.taxCls ?? {}) }, tax: g.econ?.tax ?? 0,
    bud: { today: g.bud?.today ?? {}, avg, days: last7.length },
    colonyCost: D.provinces.colonyCost, colonists: D.provinces.colonists,
  };
}
export function provinceOverlay(s) {
  const g = s.game;
  if (!g.prov) return null;
  return { seeds: g.prov.seeds.map((P) => ({ x: P.x, y: P.y, n: P.n, c: P.o === 'P' ? PLAYER_COLOR : P.o == null ? null : g.nations[P.o]?.rel === 'annexed' ? PLAYER_COLOR : g.nations[P.o]?.color })) };
}

// ---------- Haushalt ----------
export function budAdd(s, k, v) {
  const g = s.game;
  if (!g.econ) return;
  g.bud ??= { today: {}, hist: [] };
  g.bud.today[k] = +((g.bud.today[k] ?? 0) + v).toFixed(2);
}

// ---------- Gesetze: Wirkungen ----------
export function taxRate(s, p) {
  const e = s.game.econ;
  if (!e) return 0;
  if (V.stageAt(s, 'land') && p?.cls && e.taxCls?.[p.cls] != null) return e.taxCls[p.cls];
  return e.tax;
}
export function taxBonus(s) { return s.game.laws?.abgaben ? 1.15 : 1; }
export function lawMood(s, p) {
  const L = s.game.laws;
  if (!L || !V.stageAt(s, 'land')) return 0;
  let m = 0;
  const c = p.cls;
  if (L.abgaben && c === 'bauern') m -= 3;
  if (L.wehrpflicht) m -= c === 'bauern' ? 5 : 3;
  if (L.armenfuersorge && c === 'bauern') m += 6;
  if (L.zunft && c === 'handwerker') m += 5;
  if (L.marktfreiheit) m += c === 'handwerker' ? -3 : c === 'elite' ? 4 : 0;
  if (L.landrecht) m += c === 'elite' ? 5 : c === 'bauern' ? -2 : 0;
  // Steuer je Schicht
  const t = taxRate(s, p);
  if (c === 'bauern' && t > 25) m -= (t - 25) * 0.5;
  if (c === 'gelehrte' && t > 25) m -= (t - 25) * 0.4;
  return m;
}
export function lawWork(s, kind) {
  const L = s.game.laws;
  if (!L || !V.stageAt(s, 'land')) return 1;
  let m = 1;
  if (L.festtage) m *= 0.95;
  if (L.zunft && kind === 'craft') m *= 1.15;
  if (L.landrecht && kind === 'farm') m *= 1.1;
  return m;
}
export function lawSat(s, parts) {
  const L = s.game.laws;
  if (!L || !V.stageAt(s, 'land')) return;
  if (L.gerichte) parts.sicherheit = clamp(parts.sicherheit + 15, 0, 100);
  if (L.festtage) parts.gemeinschaft = clamp(parts.gemeinschaft + 10, 0, 100);
}
export function lawEdu(s) { return s.game.laws?.schulpflicht && V.stageAt(s, 'land') ? 1.5 : 1; }
export function soldierWage(s) { return s.game.laws?.wehrpflicht && V.stageAt(s, 'land') ? 0 : ND()?.soldierWagePerHour ?? 0.3; }

// ---------- Debug ----------
export function debug(s, o) {
  const g = s.game;
  if (!g.nations) return;
  if (o.meet) for (const n of g.nations) meet(s, n, 'envoy');
  if (o.war) { const n = g.nations.find((x) => x.known && x.reach) ?? g.nations[0]; if (n) { n.known = true; n.rel = 'war'; n.since = now(s); n.nextRaid = 0; n.army = Math.max(n.army, 4); launchRaid(s, n); } }
  if (o.ally) { const n = g.nations.find((x) => x.known && x.rel !== 'war') ?? g.nations[0]; if (n) { meet(s, n, 'envoy'); n.rel = 'ally'; n.att = 60; } }
  if (o.vassal) { const n = g.nations.find((x) => x.rel === 'peace') ?? g.nations[0]; if (n) { meet(s, n, 'envoy'); n.rel = 'vassal'; } }
  if (o.soldiers) {
    for (const p of G.members(s).filter((q) => !q.child && !q.player).slice(0, o.soldiers)) { p.job = 'krieger'; p.task = null; p.path = null; }
  }
}
