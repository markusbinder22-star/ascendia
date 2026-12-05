// Spielstand-Format, Serialisierung und Migration.
// Der gesamte Spielstand ist ein JSON-Objekt. Kachel-Ebenen werden als Base64 gespeichert.

export const SAVE_FORMAT = 'ascendia-save';
export const SAVE_VERSION = 3;
export const GAME_VERSION = '0.8.5';

export const DAYS_PER_YEAR = 120; // 4 Jahreszeiten à 30 Tage
export const SEASONS = ['Frühling', 'Sommer', 'Herbst', 'Winter'];

export const STAGES = [
  { key: 'einzelperson', name: 'Einzelperson' },
  { key: 'sippe', name: 'Sippe' },
  { key: 'stamm', name: 'Stamm' },
  { key: 'dorf', name: 'Dorf' },
  { key: 'stadt', name: 'Stadt' },
  { key: 'land', name: 'Land' },
  { key: 'imperium', name: 'Imperium' },
  { key: 'planetar', name: 'Planetare Zivilisation' },
  { key: 'superintelligenz', name: 'Superintelligenz' },
];

export function stageName(key) {
  return STAGES.find((s) => s.key === key)?.name ?? key;
}

export function seasonOf(day) {
  return SEASONS[Math.floor((day % DAYS_PER_YEAR) / 30)];
}

/** Neuer Simulationszustand aus einer generierten Welt. */
export function createState(world, settings) {
  return {
    seedText: world.seedText,
    sizeKey: settings.sizeKey,
    settings: { diff: settings.diff ?? 'normal' },
    stage: 'einzelperson',
    time: { year: 1, day: 0, hour: 8 },
    world,
    game: null, // wird von game.js (setupGame) angelegt
  };
}

// ---------- Base64 für Uint8Arrays ----------
export function u8ToB64(u8) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
  return btoa(s);
}
export function b64ToU8(b64) {
  const s = atob(b64);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

const LAYERS = ['height', 'biome', 'feature', 'flags'];

/** Simulationszustand + UI-Daten -> speicherbares JSON-Objekt. */
export function serialize(state, ui) {
  const w = state.world;
  const world = { w: w.w, h: w.h, seedText: w.seedText, start: w.start, layers: {} };
  for (const k of LAYERS) world.layers[k] = u8ToB64(w[k]);
  if (w.explored) world.layers.explored = u8ToB64(w.explored);
  return {
    format: SAVE_FORMAT,
    version: SAVE_VERSION,
    gameVersion: GAME_VERSION,
    savedAt: new Date().toISOString(),
    state: {
      seedText: state.seedText,
      sizeKey: state.sizeKey,
      stage: state.stage,
      time: { ...state.time },
      world,
      game: state.game ?? null,
    },
    ui: ui ?? {},
  };
}

/** JSON-Objekt -> Simulationszustand. Wirft bei ungültigen Daten einen verständlichen Fehler. */
export function deserialize(save) {
  if (!save || save.format !== SAVE_FORMAT) throw new Error('Das ist kein Ascendia-Spielstand.');
  if (typeof save.version !== 'number') throw new Error('Spielstand ohne Versionsnummer.');
  if (save.version > SAVE_VERSION) {
    throw new Error(`Dieser Spielstand stammt aus einer neueren Spielversion (Format ${save.version}). Bitte Seite neu laden.`);
  }
  save = migrate(save);
  const s = save.state;
  const wd = s.world;
  const world = { w: wd.w, h: wd.h, seedText: wd.seedText, start: wd.start };
  for (const k of LAYERS) {
    world[k] = b64ToU8(wd.layers[k]);
    if (world[k].length !== wd.w * wd.h) throw new Error(`Kartenebene "${k}" ist beschädigt.`);
  }
  if (wd.layers.explored) world.explored = b64ToU8(wd.layers.explored);
  return {
    state: { seedText: s.seedText, sizeKey: s.sizeKey, stage: s.stage, time: { hour: 8, ...s.time }, world, game: s.game ?? null },
    ui: save.ui ?? {},
  };
}

// ---------- Migration ----------
// Jede Formatänderung bekommt hier eine Funktion von Version n auf n+1.
// So bleiben alte Spielstände nach Updates spielbar.
const MIGRATIONS = {
  // 1 -> 2: Höhe war in 14 groben Stufen gespeichert, jetzt fein 0..255 (weiche Hänge)
  1: (save) => {
    const layers = save.state.world.layers;
    const old = b64ToU8(layers.height);
    const fine = new Uint8Array(old.length);
    for (let i = 0; i < old.length; i++) {
      fine[i] = old[i] === 0 ? 0 : Math.min(255, 1 + Math.round(Math.pow(old[i] / 14, 1.2) * 250));
    }
    layers.height = u8ToB64(fine);
    save.version = 2;
    return save;
  },
  // 2 -> 3: Phase 1 (Figuren, Gebäude, Vorrat). Alte Welten bekommen beim Laden
  // eine Startfigur und einen Lagerplatz am Startpunkt; die Tageszeit beginnt morgens.
  2: (save) => {
    save.state.time.hour = 8;
    save.state.game = null;
    save.version = 3;
    return save;
  },
};

export function migrate(save) {
  let s = structuredClone(save);
  while (s.version < SAVE_VERSION) {
    const fn = MIGRATIONS[s.version];
    if (!fn) throw new Error(`Keine Migration von Format ${s.version} vorhanden.`);
    s = fn(s);
  }
  return s;
}
