// Simulation im Hintergrund (Web Worker). Kennt keine Grafik.
// Nimmt Befehle entgegen, rechnet Ticks, schickt Zustand an die Oberfläche.

import { generateWorld, WORLD_SIZES } from './worldgen.js';
import { createState, DAYS_PER_YEAR } from './state.js';

let state = null;
let speed = 0; // Tage pro Sekunde, 0 = Pause
let timer = null;
let acc = 0;
let last = 0;

const TICK_MS = 100;

function post(msg, transfer) { self.postMessage(msg, transfer || []); }

function sendWorld(kind) {
  const w = state.world;
  // Kopien schicken, damit der Worker sein Original behält
  const copy = {
    w: w.w, h: w.h, seedText: w.seedText, start: w.start,
    height: w.height.slice(), biome: w.biome.slice(), feature: w.feature.slice(), flags: w.flags.slice(),
  };
  post({ type: 'world', kind, world: copy, meta: meta() },
    [copy.height.buffer, copy.biome.buffer, copy.feature.buffer, copy.flags.buffer]);
}

function meta() {
  return { seedText: state.seedText, sizeKey: state.sizeKey, stage: state.stage, time: { ...state.time } };
}

function tick() {
  const now = performance.now();
  const dt = (now - last) / 1000;
  last = now;
  if (!state || speed <= 0) return;
  acc += dt * speed;
  let changed = false;
  while (acc >= 1) {
    acc -= 1;
    state.time.day += 1;
    changed = true;
    if (state.time.day >= DAYS_PER_YEAR) {
      state.time.day = 0;
      state.time.year += 1;
      post({ type: 'yearEnd', meta: meta() });
    }
  }
  if (changed) post({ type: 'time', meta: meta() });
}

self.onmessage = (e) => {
  const msg = e.data;
  switch (msg.type) {
    case 'newWorld': {
      const size = WORLD_SIZES[msg.sizeKey] ?? WORLD_SIZES.mittel;
      const t0 = performance.now();
      const world = generateWorld(msg.seedText, size);
      state = createState(world, { sizeKey: msg.sizeKey });
      speed = 0; acc = 0;
      sendWorld('new');
      post({ type: 'log', text: `Welt generiert in ${Math.round(performance.now() - t0)} ms` });
      break;
    }
    case 'loadState': {
      state = msg.state;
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
    case 'getState': {
      // strukturierte Kopie; Serialisierung macht die Oberfläche
      post({ type: 'state', reqId: msg.reqId, state });
      break;
    }
  }
};

last = performance.now();
timer = setInterval(tick, TICK_MS);
