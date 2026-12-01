// Simulation im Hintergrund (Web Worker). Kennt keine Grafik.
// Nimmt Befehle entgegen, rechnet die Spielzeit, schickt Zustand an die Oberfläche.

import { generateWorld, WORLD_SIZES } from './worldgen.js';
import { createState } from './state.js';
import * as G from './game.js';

const HOURS_PER_SECOND = 0.3; // bei Geschwindigkeit 1: ein Spieltag = 80 Sekunden (Arbeit läuft über balance.actionSpeed schneller)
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
  };
  post({ type: 'world', kind, world: copy, meta: meta(), buildings: G.buildingsList(state), ents: G.snapshot(state), info: G.info(state) },
    [copy.height.buffer, copy.biome.buffer, copy.feature.buffer, copy.flags.buffer]);
  G.takeTileChanges();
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
    acc += dt * speed * HOURS_PER_SECOND;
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
    case 'actions': {
      post({ type: 'reply', reqId: msg.reqId, data: state ? G.tileActions(state, msg.x, msg.y) : [] });
      break;
    }
    case 'debug': {
      // Nur zum Testen (Konsole): ascendia.worker.postMessage({type:'debug'})
      if (state?.game) for (const k of Object.keys(state.game.stock)) state.game.stock[k] += 40;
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
