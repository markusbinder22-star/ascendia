// Simulation im Hintergrund (Web Worker). Kennt keine Grafik.
// Nimmt Befehle entgegen, rechnet die Spielzeit, schickt Zustand an die Oberfläche.

import { generateWorld, WORLD_SIZES } from './worldgen.js';
import { createState } from './state.js';
import * as G from './game.js';
import * as V from './village.js';
import * as N from './nations.js';
import * as I from './industry.js';

// Bei Geschwindigkeit 1: der helle Tag (5:30–21 Uhr) dauert ca. 2 Minuten, die Nacht nur ca. 20 Sekunden
const HOURS_PER_SECOND_DAY = 0.13, HOURS_PER_SECOND_NIGHT = 0.45; // Arbeit läuft über balance.actionSpeed schneller
const TICK_MS = 100;

let state = null;
let speed = 0; // Faktor, 0 = Pause
let last = 0;
let acc = 0;
let infoAt = 0;
let ready = false;
const queue = [];

function post(msg, transfer) { self.postMessage(msg, transfer || []); }

function sendWorld(kind) {
  const w = state.world;
  const copy = {
    w: w.w, h: w.h, seedText: w.seedText, start: w.start,
    height: w.height.slice(), biome: w.biome.slice(), feature: w.feature.slice(), flags: w.flags.slice(),
    explored: w.explored ? w.explored.slice() : null,
  };
  post({ type: 'world', kind, world: copy, meta: meta(), buildings: G.buildingsList(state), ents: G.snapshot(state), info: G.info(state) },
    [copy.height.buffer, copy.biome.buffer, copy.feature.buffer, copy.flags.buffer]);
  G.takeTileChanges();
  G.takeFogChanges();
  G.takeBuildingsDirty();
}

function meta() {
  return { seedText: state.seedText, sizeKey: state.sizeKey, stage: state.stage, time: { ...state.time } };
}

/** Zustand an die Oberfläche: Figuren immer, Info gedrosselt, Karte/Gebäude nur bei Änderung. */
function sendUpdate(force) {
  const now = performance.now();
  const msg = { type: 'tick', meta: meta(), ents: G.snapshot(state), events: G.takeEvents() };
  const tiles = G.takeTileChanges();
  if (tiles.length) msg.tiles = tiles;
  const fog = G.takeFogChanges();
  if (fog.length) msg.fog = fog;
  if (G.takeBuildingsDirty()) msg.buildings = G.buildingsList(state);
  if (force || now - infoAt > 250 || msg.events.length) { msg.info = G.info(state); infoAt = now; }
  post(msg);
}

function tick() {
  const now = performance.now();
  const dt = Math.min(0.5, (now - last) / 1000);
  last = now;
  if (!state) return;
  if (speed > 0) {
    acc += dt * speed * (G.isNight(state.time.hour) ? HOURS_PER_SECOND_NIGHT : HOURS_PER_SECOND_DAY);
    const steps = Math.floor(acc / G.STEP);
    if (steps > 0) {
      acc -= steps * G.STEP;
      G.advance(state, steps * G.STEP);
    }
  }
  sendUpdate(false);
}

function handle(msg) {
  switch (msg.type) {
    case 'newWorld': {
      const size = WORLD_SIZES[msg.sizeKey] ?? WORLD_SIZES.mittel;
      const t0 = performance.now();
      const world = generateWorld(msg.seedText, size);
      state = createState(world, { sizeKey: msg.sizeKey, diff: msg.diff });
      G.setupGame(state);
      speed = 0; acc = 0;
      sendWorld('new');
      post({ type: 'log', text: `Welt generiert in ${Math.round(performance.now() - t0)} ms` });
      break;
    }
    case 'loadState': {
      state = msg.state;
      G.setupGame(state); // ergänzt fehlende Spieldaten bei alten Spielständen
      speed = 0; acc = 0;
      sendWorld('loaded');
      break;
    }
    case 'setSpeed': {
      speed = msg.speed;
      last = performance.now();
      post({ type: 'speed', speed });
      break;
    }
    case 'cmd': {
      if (!state) return;
      G.command(state, msg.cmd);
      sendUpdate(true);
      break;
    }
    case 'overview': {
      const g = state?.game;
      post({ type: 'reply', reqId: msg.reqId, data: g ? {
        disc: V.discoveryProgress(state), research: V.researchList(state), wissen: Math.floor(g.wissen ?? 0), cur: g.research?.cur ?? null,
        econ: V.economyInfo(state), ...(() => { const gl = G.stageGoal(state); return { next: gl?.reqs ?? null, nextKey: gl?.key ?? null }; })(),
        nations: N.nationsInfo(state), land: N.landInfo(state),
        imp: I.info(state), fut: I.endInfo(state),
        stage: state.stage, stats: g.stats, harvests: g.harvests ?? 0,
        scholars: g.people.filter((p) => p.task?.k === 'study' && p.task.job === 'forschen').length,
        edu: G.members(state).length ? Math.round(G.members(state).reduce((a, p) => a + (p.edu ?? 0), 0) / G.members(state).length) : 0,
      } : null });
      break;
    }
    case 'provinces': {
      post({ type: 'reply', reqId: msg.reqId, data: state?.game ? N.provinceOverlay(state) : null });
      break;
    }
    case 'actions': {
      post({ type: 'reply', reqId: msg.reqId, data: state ? G.tileActions(state, msg.x, msg.y) : [] });
      break;
    }
    case 'debug': {
      // Nur zum Testen (Konsole): ascendia.worker.postMessage({type:'debug'})
      // optional: {type:'debug', people: 10, techs: true, research: true, wissen: 100, stage: 'stamm'}
      if (state?.game) V.debugBoost(state, msg);
      sendUpdate(true);
      break;
    }
    case 'getState': {
      post({ type: 'state', reqId: msg.reqId, state });
      break;
    }
  }
}

self.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    G.setData(msg.data, msg.biomes);
    ready = true;
    while (queue.length) handle(queue.shift());
    return;
  }
  if (!ready) { queue.push(msg); return; }
  handle(msg);
};

last = performance.now();
setInterval(tick, TICK_MS);
