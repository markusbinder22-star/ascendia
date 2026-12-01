// Oberfläche: verbindet Simulation (Worker), Grafik (Renderer) und Speichern.

import { IsoRenderer, drawMinimap } from './renderer.js';
import { serialize, deserialize, seasonOf, stageName, GAME_VERSION, DAYS_PER_YEAR } from './state.js';
import * as store from './storage.js';
import { randomSeedText } from './rng.js';
import { FLAG_RIVER, heightToMeters } from './worldgen.js';
import { placeError } from './game.js';

const $ = (id) => document.getElementById(id);

const app = {
  biomes: null,
  features: null,
  renderer: null,
  worker: null,
  world: null,
  meta: null,
  speed: 0,
  lastSpeed: 1,
  pendingUi: null,
  pendingMilestone: false,
  mini: null,
  reqId: 0,
  waiting: new Map(),
  saveTab: 'manual',
  data: null,        // Spieldaten Phase 1
  info: null,        // letzter Stand aus der Simulation (Vorrat, Leute ...)
  buildings: [],
  selPid: null,      // ausgewählte Person (Standard: du selbst)
  selTile: null,
  selAnimal: null,
  placing: null,     // Gebäudetyp im Baumodus
  thumbs: {},
};

// ---------- Start ----------
boot().catch((err) => fatal(err));

async function boot() {
  $('ui-version').textContent = 'v' + GAME_VERSION;
  if (typeof PIXI === 'undefined') throw new Error('Grafik-Bibliothek konnte nicht geladen werden.');
  const res = await fetch('data/biomes.json');
  if (!res.ok) throw new Error('Spieldaten (biomes.json) fehlen.');
  const data = await res.json();
  app.biomes = data.biomes;
  app.features = data.features;
  const res2 = await fetch('data/phase1.json');
  if (!res2.ok) throw new Error('Spieldaten (phase1.json) fehlen.');
  app.data = await res2.json();

  try {
    app.renderer = new IsoRenderer($('game'), app.biomes, { quality: getQuality() });
  } catch (e) {
    throw new Error('WebGL ist in diesem Browser nicht verfügbar. Bitte Chrome, Edge oder Firefox aktuell verwenden (Hardware-Beschleunigung an).');
  }
  app.renderer.onHover = (t) => { if (!app.renderer.selected && !app.selAnimal && !app.placing) showTile(t); };
  app.renderer.onSelect = (t) => onTileClick(t);
  app.renderer.onEntityClick = (ent) => onEntityClick(ent);
  app.renderer.onRightClick = (t, ent) => onRightClick(t, ent);
  app.renderer.ghostValid = (x, y) => !ghostError(x, y);
  app.renderer.onCameraChange = updateMiniView;

  app.worker = new Worker(new URL('./sim.worker.js', import.meta.url), { type: 'module' });
  app.worker.onmessage = onWorkerMessage;
  app.worker.onerror = (e) => fatal(new Error('Simulation abgestürzt: ' + (e.message || 'unbekannter Fehler')));
  app.worker.postMessage({ type: 'init', data: app.data, biomes: app.biomes });

  bindUi();
  $('in-quality').value = getQuality();
  store.requestPersist();
  $('in-seed').value = randomSeedText();
  $('loading').hidden = true;
  await openMenu(false);
}

function onWorkerMessage(e) {
  const m = e.data;
  switch (m.type) {
    case 'world': {
      app.world = m.world;
      app.meta = m.meta;
      app.renderer.setWorld(m.world);
      app.mini = drawMinimap($('minimap'), m.world, app.biomes);
      if (app.pendingUi?.camera) app.renderer.setCameraState(app.pendingUi.camera);
      else { app.renderer.setZoom(1.6, null, true); app.renderer.centerOn(m.world.start.x, m.world.start.y); }
      const isNew = m.kind === 'new';
      app.pendingUi = null;
      app.buildings = m.buildings;
      app.renderer.setBuildings(m.buildings);
      app.renderer.setEntities(m.ents);
      app.selTile = null; app.selAnimal = null; app.placing = null;
      app.renderer.setGhost(null);
      applyInfo(m.info);
      const me = m.info.people.find((p) => p.player);
      app.selPid = me?.id ?? null;
      updateMiniView();
      app.renderer.selectEntity(app.selPid);
      showHud(true);
      updateMiniView();
      closeModals();
      showTile(null);
      setSpeedUi(0);
      updateHud();
      if (isNew) setSpeed(1);
      ensureThumbs();
      checkPerformance();
      if (app.pendingMilestone) {
        app.pendingMilestone = false;
        saveCurrent('milestone', `Neue Welt „${m.meta.seedText}“ – ${stageName(m.meta.stage)}`);
      }
      $('loading').hidden = true;
      break;
    }
    case 'tick':
      app.meta = m.meta;
      app.renderer.setEntities(m.ents);
      if (m.tiles) app.renderer.applyTileChanges(m.tiles);
      if (m.buildings) { app.buildings = m.buildings; app.renderer.setBuildings(m.buildings); app.renderer._placeGhost(); }
      if (m.info) applyInfo(m.info);
      for (const ev of m.events) onGameEvent(ev);
      updateHud();
      break;
    case 'reply': {
      const res = app.waiting.get(m.reqId);
      app.waiting.delete(m.reqId);
      res?.(m.data);
      break;
    }
    case 'speed':
      setSpeedUi(m.speed);
      break;
    case 'state': {
      const res = app.waiting.get(m.reqId);
      app.waiting.delete(m.reqId);
      res?.(m.state);
      break;
    }
    case 'log':
      console.info('[Simulation]', m.text);
      break;
  }
}

function getState() {
  const id = ++app.reqId;
  return new Promise((resolve) => {
    app.waiting.set(id, resolve);
    app.worker.postMessage({ type: 'getState', reqId: id });
  });
}

// ---------- Welt erzeugen / laden ----------
function newWorld() {
  const seed = $('in-seed').value.trim() || randomSeedText();
  $('in-seed').value = seed;
  $('loading-text').textContent = 'Erschaffe Welt …';
  $('loading').hidden = false;
  app.pendingUi = null;
  app.pendingMilestone = true;
  app.worker.postMessage({ type: 'newWorld', seedText: seed, sizeKey: $('in-size').value, diff: $('in-diff').value });
}

function loadFromData(data) {
  const { state, ui } = deserialize(data); // wirft verständliche Fehler
  $('loading-text').textContent = 'Lade Spielstand …';
  $('loading').hidden = false;
  app.pendingUi = ui;
  app.worker.postMessage({ type: 'loadState', state },
    [state.world.height.buffer, state.world.biome.buffer, state.world.feature.buffer, state.world.flags.buffer]);
}

// ---------- Speichern ----------
async function currentSaveData() {
  const state = await getState();
  if (!state) throw new Error('Keine Welt geladen.');
  return serialize(state, { camera: app.renderer.getCameraState() });
}

function thumbnail(srcCanvas) {
  const src = srcCanvas || $('minimap');
  const c = document.createElement('canvas');
  const w = 192;
  c.width = w;
  c.height = Math.round(src.height * (w / src.width));
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}

async function saveCurrent(kind, name, existingId, quiet) {
  try {
    const data = await currentSaveData();
    await store.writeSave({ kind, name, data, thumb: thumbnail(), existingId });
    if (!quiet) toast(kind === 'manual' ? `Gespeichert: ${name}` : `${name} gespeichert`);
    if (!$('saves').hidden) renderSaveList();
  } catch (e) {
    toast('Speichern fehlgeschlagen: ' + e.message, true);
  }
}

async function exportCurrent() {
  try {
    const data = await currentSaveData();
    const r = await store.exportToFile(data, app.meta.seedText, $('in-gzip').checked);
    toast(`Exportiert: ${r.fname} (${fmtBytes(r.bytes)})`);
    updateExportHint();
  } catch (e) { toast('Export fehlgeschlagen: ' + e.message, true); }
}

async function exportSlot(id, name) {
  try {
    const data = await store.loadSave(id);
    const r = await store.exportToFile(data, name, $('in-gzip').checked);
    toast(`Exportiert: ${r.fname} (${fmtBytes(r.bytes)})`);
    updateExportHint();
  } catch (e) { toast('Export fehlgeschlagen: ' + e.message, true); }
}

async function importFile(file) {
  try {
    const data = await store.importFromFile(file);
    const check = deserialize(data); // vorab prüfen, bevor etwas gespeichert wird
    const tmp = document.createElement('canvas');
    drawMinimap(tmp, check.state.world, app.biomes);
    const name = `Import: ${file.name.replace(/\.json(\.gz)?$/i, '')}`;
    await store.writeSave({ kind: 'manual', name, data, thumb: thumbnail(tmp) });
    toast('Datei importiert, wird geladen …');
    loadFromData(data);
  } catch (e) {
    toast('Import fehlgeschlagen: ' + e.message, true);
  }
}

function maybeRemindExport() {
  const last = store.lastExport();
  const old = !last || Date.now() - new Date(last).getTime() > 3 * 24 * 3600 * 1000;
  if (old) toast('Tipp: Exportiere deinen Spielstand ab und zu als Datei (Spielstände → Exportieren).');
}

// ---------- Oberfläche ----------
function bindUi() {
  $('btn-new').onclick = newWorld;
  $('ui-diff').onchange = (e) => { app.worker.postMessage({ type: 'cmd', cmd: { type: 'setDiff', diff: e.target.value } }); e.target.blur(); };
  $('btn-dice').onclick = () => { $('in-seed').value = randomSeedText(); };
  $('in-seed').addEventListener('keydown', (e) => { if (e.key === 'Enter') newWorld(); });
  $('btn-continue').onclick = async () => {
    const list = await store.listSaves();
    if (list[0]) loadSlot(list[0].id);
  };
  $('btn-resume').onclick = () => closeModals();
  $('btn-menu').onclick = () => openMenu(true);
  $('btn-saves').onclick = () => openSaves();
  $('btn-menu-saves').onclick = () => openSaves();
  $('btn-quicksave').onclick = () => quickSave();
  $('btn-import').onclick = $('btn-import2').onclick = () => $('file-import').click();
  $('file-import').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) importFile(f);
  };
  $('btn-export-current').onclick = exportCurrent;
  $('btn-build').onclick = () => toggleBuildMenu();
  $('btn-build-close').onclick = () => { $('buildmenu').hidden = true; };
  $('btn-attract').onclick = () => { $('attract-pop').hidden = !$('attract-pop').hidden; renderAttract(); };
  $('paused').onclick = () => setSpeed(app.lastSpeed || 1);
  $('tip-close').onclick = () => { $('tipbox').hidden = true; };
  $('stage-ok').onclick = () => { $('stagebox').hidden = true; setSpeed(app.lastSpeed || 1); };
  $('in-quality').onchange = (e) => {
    try { localStorage.setItem('ascendia.quality', e.target.value); } catch { /* egal */ }
    app.renderer.setQuality(e.target.value);
    toast(e.target.value === 'hoch' ? 'Grafik: Hoch' : 'Grafik: Einfach');
  };
  $('btn-save-new').onclick = () => {
    const name = $('in-savename').value.trim() || defaultSaveName();
    $('in-savename').value = '';
    saveCurrent('manual', name);
  };
  $('in-savename').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btn-save-new').click(); });
  document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => closeSaves(); });
  document.querySelectorAll('.tabs button').forEach((b) => {
    b.onclick = () => {
      app.saveTab = b.dataset.tab;
      document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
      renderSaveList();
    };
  });
  document.querySelectorAll('.speed button').forEach((b) => {
    b.onclick = () => setSpeed(+b.dataset.speed);
  });

  // Minimap: klicken/ziehen springt dorthin
  const mm = $('minimap');
  const jump = (e) => {
    if (!app.mini) return;
    const r = mm.getBoundingClientRect();
    const mx = (e.clientX - r.left) * (mm.width / r.width);
    const my = (e.clientY - r.top) * (mm.height / r.height);
    const t = app.mini.miniToTile(mx, my);
    app.renderer.centerOn(t.x, t.y);
  };
  let mmDown = false;
  mm.addEventListener('pointerdown', (e) => { mmDown = true; mm.setPointerCapture(e.pointerId); jump(e); });
  mm.addEventListener('pointermove', (e) => { if (mmDown) jump(e); });
  mm.addEventListener('pointerup', () => { mmDown = false; });

  window.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    const inGame = !$('topbar').hidden && $('menu').hidden && $('saves').hidden;
    if (e.key === 'Escape') {
      if (app.placing) { stopPlacing(); return; }
      if (!$('buildmenu').hidden) { $('buildmenu').hidden = true; return; }
      if (!$('attract-pop').hidden) { $('attract-pop').hidden = true; return; }
      if (!$('saves').hidden) closeSaves();
      else if (!$('menu').hidden && app.world) closeModals();
      else if (app.renderer.selected) { app.renderer.selected = null; app.renderer._drawOverlay(); showTile(null); }
      return;
    }
    if (e.key === 'F5') { e.preventDefault(); if (app.world) quickSave(); return; }
    if (e.key === 'F9') { e.preventDefault(); openSaves(); return; }
    if (!inGame) return;
    if (e.key === ' ') { e.preventDefault(); setSpeed(app.speed > 0 ? 0 : app.lastSpeed); }
    if (e.key === 'b' || e.key === 'B') toggleBuildMenu();
    if (e.key === '1') setSpeed(1);
    if (e.key === '2') setSpeed(3);
    if (e.key === '3') setSpeed(10);
  });
  window.addEventListener('resize', () => updateMiniView());
}

function getQuality() {
  try { return localStorage.getItem('ascendia.quality') || 'hoch'; } catch { return 'hoch'; }
}

let perfChecked = false;
/** Einmal pro Sitzung: ruckelt es bei hoher Grafik, auf die einfache Stufe hinweisen. */
function checkPerformance() {
  if (perfChecked || app.renderer.quality !== 'hoch') return;
  perfChecked = true;
  const t = app.renderer.app.ticker;
  let sum = 0, n = 0;
  const sample = () => { sum += t.FPS; n++; };
  setTimeout(() => {
    t.add(sample);
    setTimeout(() => {
      t.remove(sample);
      if (n && sum / n < 24) toast('Ruckelt es? Im Menü kannst du die Grafik auf „Einfach“ stellen.');
    }, 3000);
  }, 1500);
}

function quickSave() {
  saveCurrent('manual', 'Schnellspeicherstand', 'quick');
}

function defaultSaveName() {
  const t = app.meta?.time;
  return t ? `Jahr ${t.year}, ${seasonOf(t.day)}` : 'Spielstand';
}

function setSpeed(s) {
  if (!app.world) return;
  if (s > 0) app.lastSpeed = s;
  app.worker.postMessage({ type: 'setSpeed', speed: s });
}

function setSpeedUi(s) {
  app.speed = s;
  $('paused').hidden = s !== 0 || !app.world;
  document.querySelectorAll('.speed button').forEach((b) => b.classList.toggle('on', +b.dataset.speed === s));
}

function updateHud() {
  const m = app.meta;
  if (!m) return;
  $('ui-stage').textContent = stageName(m.stage);
  $('ui-year').textContent = m.time.year;
  $('ui-season').textContent = `${seasonOf(m.time.day)} · Tag ${(m.time.day % 30) + 1}`;
  $('ui-season').title = `Tag ${m.time.day + 1} von ${DAYS_PER_YEAR}`;
  const h = m.time.hour ?? 8;
  $('ui-clock').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 6) * 10).padStart(2, '0')}`;
  if (app.info) app.renderer.setEnvironment(h, m.time.day % DAYS_PER_YEAR, app.info.weather);
}

function showHud(on) {
  for (const id of ['topbar', 'tileinfo', 'minimap-wrap', 'help', 'people', 'bottombar', 'eventlog']) $(id).hidden = !on;
  if (!on) $('paused').hidden = true;
  if (!on) { $('buildmenu').hidden = true; $('attract-pop').hidden = true; $('tipbox').hidden = true; }
}

function showTile(t) {
  const el = $('tileinfo');
  el.classList.toggle('empty', !t);
  if (!t || !app.world) {
    el.innerHTML = '<span class="hint">Klicke auf ein Feld oder eine Person. Rechtsklick auf ein Feld: die ausgewählte Person arbeitet dort.</span>';
    return;
  }
  const w = app.world;
  const i = t.y * w.w + t.x;
  const b = app.biomes[w.biome[i]];
  const lvl = w.height[i];
  const feat = w.feature[i] ? app.features[w.feature[i]] : null;
  const river = (w.flags[i] & FLAG_RIVER) && !b.water ? ' · am Fluss' : '';
  const bld = app.buildings.find((x) => x.x === t.x && x.y === t.y);
  let bhtml = '';
  if (bld) {
    const def = app.data.buildings[bld.type];
    const prog = bld.done ? '' : `<dt>Bau</dt><dd><div class="bar"><i style="width:${Math.round((bld.progress / Math.max(1, bld.work)) * 100)}%"></i></div></dd>`;
    const state = bld.type === 'feuerstelle' && bld.done ? (bld.burning ? ' · brennt' : ' · aus') : bld.done ? '' : ' · Baustelle';
    bhtml = `<h3>${esc(def.name)}${state}</h3><p class="sub2">${esc(def.desc)}</p><dl>${prog}</dl>
      ${bld.type !== 'lagerplatz' ? `<div class="actions"><button data-cancel="${bld.id}" class="danger">${bld.done ? 'Abreißen (halbes Material zurück)' : 'Baustelle aufgeben'}</button></div>` : ''}<hr style="border:none;border-top:1px solid var(--line);margin:8px 0">`;
  }
  el.innerHTML = `${bhtml}
    <h3><span class="swatch" style="background:${b.color}"></span>${b.name}${river}</h3>
    <dl>
      <dt>Feld</dt><dd>${t.x} / ${t.y} · ${lvl === 0 ? 'Meeresspiegel' : `ca. ${heightToMeters(lvl)} m`}</dd>
      ${feat ? `<dt>Bewuchs</dt><dd>${feat}</dd>` : ''}
      <dt>Bewegung</dt><dd>${b.moveCost >= 99 ? 'nur per Boot' : `${b.moveCost}× Aufwand`}</dd>
    </dl>
    <div class="actions" id="tile-actions"></div>`;
  el.querySelector('[data-cancel]')?.addEventListener('click', (e) => sendCmd({ type: 'cancelBuild', id: +e.currentTarget.dataset.cancel }));
  if (app.selTile && app.selTile.x === t.x && app.selTile.y === t.y) loadTileActions(t);
}

async function loadTileActions(t) {
  const list = await request({ type: 'actions', x: t.x, y: t.y });
  const box = $('tile-actions');
  if (!box || !app.selTile || app.selTile.x !== t.x || app.selTile.y !== t.y) return;
  const who = selPerson();
  if (!who) { box.innerHTML = ''; return; }
  if (who.status !== 'member') { box.innerHTML = `<span class="who">${esc(who.name)} gehört (noch) nicht zu euch.</span>`; return; }
  const whoName = who.player ? 'Du' : who.name;
  box.innerHTML = `<span class="who">${esc(whoName)}${who.player ? '' : ' (ausgewählt)'}:</span>` +
    (list.length ? '' : '<span class="hint">Hier gibt es nichts zu holen.</span>') +
    list.map((a, k) => `<button data-k="${k}">${esc(a.label)}${a.amount != null ? ` <span class="hint">(${a.amount})</span>` : ''}</button>`).join('') +
    `<button data-goto="1">Hierher gehen</button>`;
  box.querySelectorAll('[data-k]').forEach((btn) => {
    btn.onclick = () => { const a = list[+btn.dataset.k]; order(who.id, a.job, t, a.aid); };
  });
  box.querySelector('[data-goto]').onclick = () => sendCmd({ type: 'goto', pid: who.id, x: t.x, y: t.y });
}

function order(pid, job, t, aid) {
  sendCmd({ type: 'order', pid, job, x: t.x, y: t.y, aid });
  const p = app.info?.people.find((q) => q.id === pid);
  toast(`${p?.player ? 'Du' : p?.name ?? 'Person'}: ${app.data.jobs[job].name}`);
}

function selPerson() {
  const ps = app.info?.people ?? [];
  return ps.find((p) => p.id === app.selPid) ?? ps.find((p) => p.player);
}

function onTileClick(t) {
  if (app.placing) {
    if (!t) return;
    const err = ghostError(t.x, t.y);
    if (err) { toast(err, true); return; }
    sendCmd({ type: 'build', btype: app.placing, x: t.x, y: t.y });
    stopPlacing();
    return;
  }
  app.selAnimal = null;
  app.selTile = t;
  showTile(t);
}

function onEntityClick(ent) {
  if (ent.kind === 'p') {
    const p = app.info?.people.find((q) => q.id === ent.id);
    if (p && p.status === 'member') selectPerson(ent.id, false);
    else if (p) toast(`${p.name}: ${p.status === 'wanderer' ? 'ein Wanderer, schaut sich dein Lager an' : 'zieht weiter'}`);
    return true;
  }
  // Tier: Jagdauftrag anbieten
  app.selAnimal = ent.id;
  const who = selPerson();
  const name = app.data.animals[ent.kind]?.name ?? 'Tier';
  $('tileinfo').innerHTML = `<h3>${esc(name)}</h3><p class="sub2">Wildtier. Jagen bringt Fleisch${app.data.animals[ent.kind]?.hide ? ' und ein Fell' : ''}.</p>
    <div class="actions"><span class="who">${esc(who?.player ? 'Du' : who?.name ?? '')}:</span><button id="btn-hunt">${esc(name)} jagen</button></div>`;
  $('btn-hunt').onclick = () => { if (who) order(who.id, 'jagen', app.renderer.hover ?? { x: 0, y: 0 }, ent.id); };
  return true;
}

async function onRightClick(t, ent) {
  if (app.placing) { stopPlacing(); return; }
  const who = selPerson();
  if (!who || who.status !== 'member') return;
  if (ent && ent.kind !== 'p') { order(who.id, 'jagen', t ?? { x: 0, y: 0 }, ent.id); return; }
  if (!t) return;
  const list = await request({ type: 'actions', x: t.x, y: t.y });
  if (list.length) order(who.id, list[0].job, t, list[0].aid);
  else sendCmd({ type: 'goto', pid: who.id, x: t.x, y: t.y });
}

function selectPerson(id, center) {
  app.selPid = id;
  app.renderer.selectEntity(id);
  const p = app.info?.people.find((q) => q.id === id);
  if (center && p) app.renderer.centerOn(p.x, p.y);
  renderPeople(true);
}

function sendCmd(cmd) {
  app.worker.postMessage({ type: 'cmd', cmd });
  // Wer einen Auftrag gibt, will das Ergebnis sehen: pausiertes Spiel läuft weiter
  if (app.speed === 0 && ['order', 'goto', 'build', 'setJob'].includes(cmd.type) && $('stagebox').hidden) {
    setSpeed(app.lastSpeed || 1);
    toast('Spiel läuft weiter');
  }
}
function request(msg) {
  const id = ++app.reqId;
  return new Promise((resolve) => { app.waiting.set(id, resolve); app.worker.postMessage({ ...msg, reqId: id }); });
}

// ---------- Simulationsdaten anzeigen ----------
// Holz- und Stein-Emoji fehlen in älteren Windows-Schriften: eigene kleine Bilder
const RES_SVG = {
  holz: '<svg class="ico" viewBox="0 0 16 16"><rect x="1" y="5" width="12" height="6" rx="3" fill="#8a5a2e"/><rect x="1" y="5" width="12" height="2.5" rx="1.2" fill="#a8743e"/><ellipse cx="13" cy="8" rx="2.2" ry="3" fill="#e0b878"/><ellipse cx="13" cy="8" rx="1" ry="1.5" fill="#b8884a"/></svg>',
  stein: '<svg class="ico" viewBox="0 0 16 16"><path d="M2 12 4 6l5-2 5 3 1 5Z" fill="#7c766c"/><path d="M4 6l5-2 1 4-5 1Z" fill="#a8a094"/><path d="M10 8l4-1 1 5-6 0Z" fill="#5f5a53"/></svg>',
};
function resIcon(k) { return RES_SVG[k] ?? app.data.resources[k]?.icon ?? ''; }

function applyInfo(info) {
  app.info = info;
  for (const p of info.people) app.renderer.setEntityName(p.id, p.player ? `${p.name} (du)` : p.name);
  renderStock();
  renderPeople(false);
  renderAttractChip();
  if (!$('attract-pop').hidden) renderAttract();
  if (!$('buildmenu').hidden) renderBuildMenu();
  const wIcon = { klar: info.night ? '🌙' : '☀️', wolken: '☁️', regen: '🌧️', sturm: '⛈️', schnee: '🌨️' }[info.weather] ?? '';
  const wName = { klar: 'klar', wolken: 'bewölkt', regen: 'Regen', sturm: 'Unwetter', schnee: 'Schnee' }[info.weather] ?? '';
  $('ui-weather').textContent = `${wIcon} ${info.temp} °C`;
  $('ui-weather').title = wName;
  if (info.diff && $('ui-diff').value !== info.diff && document.activeElement !== $('ui-diff')) $('ui-diff').value = info.diff;
}

function renderStock() {
  const i = app.info;
  const R = app.data.resources;
  const parts = Object.keys(R).map((k) => {
    const v = i.stock[k] ?? 0;
    const cap = i.cap[k] < 900 ? `<span class="cap">/${i.cap[k]}</span>` : '';
    const low = (k === 'nahrung' && i.foodDays < 2) || (k === 'holz' && v < 3 && app.buildings.some((b) => b.type === 'feuerstelle' && b.done));
    return `<span class="res${low ? ' low' : ''}" title="${R[k].name}: ${R[k].hint}${k === 'nahrung' ? ` · reicht ca. ${i.foodDays} Tage` : ''}">${resIcon(k)} ${v}${cap}</span>`;
  });
  const html = parts.join('');
  if ($('stock').innerHTML !== html) $('stock').innerHTML = html;
}

function needBar(label, v) {
  const cls = v < 25 ? 'low' : v < 50 ? 'mid' : '';
  return `<div class="need" title="${label}: ${v}"><span>${label}</span><div class="bar"><i class="${cls}" style="width:${v}%"></i></div></div>`;
}

let peopleKey = '';
function renderPeople(force) {
  const i = app.info;
  if (!i) return;
  const list = $('people-list');
  const ps = i.people;
  const key = ps.map((p) => `${p.id}:${p.status}:${p.job}`).join('|') + '#' + app.selPid;
  const jobs = app.data.jobs;
  if (force || key !== peopleKey || list.querySelector('select:focus') == null) {
    if (force || key !== peopleKey) {
      peopleKey = key;
      list.innerHTML = ps.map((p) => {
        const member = p.status === 'member';
        const opts = Object.entries(jobs).map(([k, j]) => `<option value="${k}"${k === p.job ? ' selected' : ''}>${j.name}</option>`).join('');
        return `<div class="pcard${p.id === app.selPid ? ' sel' : ''}${member ? '' : ' wand'}" data-id="${p.id}">
          <div class="nm">${esc(p.name)}${p.player ? '<span class="you">DU</span>' : ''}${!member ? `<span class="hint">${p.status === 'wanderer' ? 'Wanderer' : 'zieht weiter'}</span>` : ''}</div>
          <div class="mood" data-f="mood"></div>
          <div class="act" data-f="act"></div>
          <div class="needs" data-f="needs"></div>
          ${member ? `<select data-job="${p.id}" title="${esc(jobs[p.job]?.desc ?? '')}">${opts}</select>` : ''}
        </div>`;
      }).join('');
      list.querySelectorAll('.pcard').forEach((c) => {
        c.addEventListener('click', (e) => {
          if (e.target.closest('select')) return;
          const p = app.info.people.find((q) => q.id === +c.dataset.id);
          if (p?.status === 'member') selectPerson(p.id, true);
          else if (p) app.renderer.centerOn(p.x, p.y);
        });
      });
      list.querySelectorAll('select[data-job]').forEach((sel) => {
        sel.onchange = () => {
          sendCmd({ type: 'setJob', pid: +sel.dataset.job, job: sel.value });
          sel.title = jobs[sel.value].desc;
        };
      });
    }
  }
  // Werte aktualisieren, ohne die Liste neu zu bauen
  for (const p of ps) {
    const c = list.querySelector(`.pcard[data-id="${p.id}"]`);
    if (!c) continue;
    const moodIcon = p.mood >= 70 ? '😊' : p.mood >= 45 ? '🙂' : p.mood >= 28 ? '😕' : '😣';
    c.querySelector('[data-f=mood]').textContent = moodIcon;
    c.querySelector('[data-f=mood]').title = `Zufriedenheit ${p.mood} · Gesundheit ${p.health}`;
    const carry = p.carry ? ` · trägt ${p.carry.amt} ${resIcon(p.carry.res)}` : '';
    c.querySelector('[data-f=act]').innerHTML = esc(p.act ?? '') + carry;
    const n = p.needs;
    c.querySelector('[data-f=needs]').innerHTML = needBar('Hunger', n.hunger) + needBar('Durst', n.thirst) + needBar('Wärme', n.warmth) + needBar('Kraft', n.energy);
  }
  $('ui-people-count').textContent = `${i.members} ${i.members === 1 ? 'Person' : 'Personen'}`;
  const st = app.meta?.stage;
  let prog = '';
  if (st === 'einzelperson') prog = `Ziel: Wanderer anlocken. Sie kommen ab Attraktivität ${i.minAttract}.`;
  else if (st === 'sippe') prog = i.members < i.stammNeed ? `Sippe: ${i.members} von ${i.stammNeed} Menschen für einen Stamm.` : `Stamm in ${Math.max(0, i.stammDaysNeed - i.stammDays)} Tagen, wenn alle gut versorgt bleiben.`;
  else if (st === 'stamm') prog = 'Stamm erreicht. Phase 2 (Dorf) folgt im nächsten Update.';
  $('stage-progress').textContent = prog;
}

const ATTR_LABEL = { nahrung: 'Nahrung', wasser: 'Wasser', unterkunft: 'Unterkunft', sicherheit: 'Sicherheit', feuer: 'Feuer' };
function renderAttractChip() {
  const a = app.info.attract;
  $('ui-attract').textContent = a.total;
  $('ui-attract-bar').style.width = a.total + '%';
  $('ui-attract-bar').style.background = a.total >= app.info.minAttract ? 'var(--good)' : 'var(--accent)';
  $('ui-attract-min').style.left = app.info.minAttract + '%';
}
function renderAttract() {
  const a = app.info.attract;
  const rows = Object.entries(ATTR_LABEL).map(([k, l]) => {
    const v = a.parts[k] ?? 0;
    return `<div class="arow"><span>${l}</span><div class="bar"><i class="${v < 7 ? 'low' : v < 13 ? 'mid' : ''}" style="width:${v * 5}%"></i></div><span class="v">${Math.round(v)}/20</span></div>`;
  }).join('');
  $('attract-pop').innerHTML = `<h3>Attraktivität: ${a.total} von 100</h3>${rows}
    <p class="hint">Ab ${app.info.minAttract} kommen Wanderer vorbei. Sie bleiben nur, wenn genug Nahrung für alle für 3 Tage da ist${'.'}</p>`;
}

// ---------- Bauen ----------
function toggleBuildMenu() {
  if (!app.world) return;
  if (app.placing) stopPlacing();
  const m = $('buildmenu');
  m.hidden = !m.hidden;
  if (!m.hidden) renderBuildMenu();
}

let thumbsLoading = false;
async function ensureThumbs() {
  if (thumbsLoading) return;
  thumbsLoading = true;
  for (const k of Object.keys(app.data.buildings)) {
    if (!app.thumbs[k]) { try { app.thumbs[k] = await app.renderer.buildingThumb(k); } catch { app.thumbs[k] = ''; } }
  }
  thumbsLoading = false;
  if (!$('buildmenu').hidden) renderBuildMenu();
}

function renderBuildMenu() {
  const B = app.data.buildings, R = app.data.resources;
  const stock = app.info?.stock ?? {};
  const types = Object.keys(B).filter((k) => B[k].buildable !== false);
  if (types.some((k) => app.thumbs[k] == null)) ensureThumbs();
  const html = types.map((k) => {
    const d = B[k];
    let ok = true;
    const cost = Object.entries(d.cost).map(([r, v]) => {
      const miss = (stock[r] ?? 0) < v;
      if (miss) ok = false;
      return `<span class="${miss ? 'miss' : ''}" title="${R[r].name}: ${stock[r] ?? 0} vorhanden">${resIcon(r)} ${v}</span>`;
    }).join('');
    const count = app.buildings.filter((b) => b.type === k).length;
    const maxed = d.max && count >= d.max;
    if (maxed) ok = false;
    return `<button class="bcard" data-b="${k}"${ok ? '' : ' disabled'} title="${esc(d.desc)}">
      <img src="${app.thumbs[k] || 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'}" alt="">
      <span class="bn">${esc(d.name)}${count ? ` <span class="hint">(${count})</span>` : ''}</span>
      <span class="cost">${cost}</span>
      <span class="hint">${maxed ? `Höchstens ${d.max}× auf dieser Stufe` : `Bauzeit ca. ${d.work} h`}</span>
      <span class="bd">${esc(d.desc)}</span>
    </button>`;
  }).join('');
  const list = $('build-list');
  if (list.dataset.html === html) return;
  list.dataset.html = html;
  list.innerHTML = html;
  list.querySelectorAll('.bcard').forEach((b) => {
    b.onclick = () => { if (!b.disabled) startPlacing(b.dataset.b); };
  });
}

function startPlacing(type) {
  app.placing = type;
  $('buildmenu').hidden = true;
  app.renderer.setGhost(type);
  $('build-hint').textContent = `${app.data.buildings[type].name}: Platz nahe dem Lager anklicken · Rechtsklick/Esc bricht ab`;
  $('build-hint').hidden = false;
}
function stopPlacing() {
  app.placing = null;
  app.renderer.setGhost(null);
  $('build-hint').hidden = true;
}
function ghostError(x, y) {
  if (!app.info) return 'Noch nicht bereit.';
  return placeError({ world: app.world, game: { buildings: app.buildings, camp: app.info.camp } }, x, y);
}

// ---------- Ereignisse ----------
function onGameEvent(ev) {
  switch (ev.k) {
    case 'tip': showTip(ev.text); break;
    case 'toast': toast(ev.text); logEvent(ev.text, 'info'); break;
    case 'joined': toast(ev.text); logEvent(ev.text, 'good'); break;
    case 'rejected': case 'left': case 'collapse': toast(ev.text, true); logEvent(ev.text, 'bad'); if (ev.k === 'collapse') showTip(ev.text); break;
    case 'wanderer': case 'hunt': logEvent(ev.text, ev.k === 'hunt' ? 'good' : 'info'); if (ev.k === 'wanderer') toast(ev.text); break;
    case 'built': logEvent(ev.text, 'good'); toast(ev.text); if (app.selTile) showTile(app.selTile); break;
    case 'stage': {
      logEvent(ev.text, 'good');
      $('stage-title').textContent = ev.stage === 'stamm' ? 'Ein Stamm ist entstanden' : 'Eine Sippe entsteht';
      $('stage-text').textContent = ev.text;
      $('stagebox').hidden = false;
      setSpeed(0);
      saveCurrent('milestone', `${stageName(ev.stage)} erreicht – Jahr ${app.meta.time.year}`, null, true);
      break;
    }
    case 'autosave': saveCurrent('auto', `Autosave Jahr ${app.meta.time.year}, Tag ${(app.meta.time.day % DAYS_PER_YEAR) + 1}`, null, true); break;
    case 'yearEnd': if (app.meta.time.year % 3 === 0) maybeRemindExport(); break;
  }
}

let tipTimer = null;
function showTip(text) {
  $('tip-text').textContent = text;
  $('tipbox').hidden = false;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { $('tipbox').hidden = true; }, 14000);
}

function logEvent(text, cls) {
  const ul = $('eventlog');
  const lastLi = ul.lastElementChild;
  if (lastLi && lastLi.dataset.text === text) {
    lastLi.dataset.n = +(lastLi.dataset.n || 1) + 1;
    lastLi.textContent = `${text} (${lastLi.dataset.n}×)`;
    lastLi.classList.remove('old');
    return;
  }
  const li = document.createElement('li');
  li.dataset.text = text;
  li.className = cls;
  li.textContent = text;
  ul.appendChild(li);
  while (ul.children.length > 6) ul.removeChild(ul.firstChild);
  setTimeout(() => li.classList.add('old'), 20000);
}

function updateMiniView() {
  const v = $('minimap-view');
  if (!app.mini || !app.renderer) return;
  if (app.info?.camp) {
    const mm0 = $('minimap');
    const c = app.mini.tileToMini(app.info.camp.x, app.info.camp.y);
    $('minimap-camp').style.left = 6 + c.x * (mm0.clientWidth / mm0.width) + 'px';
    $('minimap-camp').style.top = 6 + c.y * (mm0.clientHeight / mm0.height) + 'px';
  }
  const r = app.renderer;
  const W = r.app.screen.width, H = r.app.screen.height;
  const toTile = (px, py) => {
    const p = r.camera.toLocal(new PIXI.Point(px, py));
    return { x: (p.x / 32 + p.y / 16) / 2, y: (p.y / 16 - p.x / 32) / 2 };
  };
  const a = app.mini.tileToMini(...Object.values(toTile(0, 0)));
  const b = app.mini.tileToMini(...Object.values(toTile(W, H)));
  const mm = $('minimap');
  const sx = mm.clientWidth / mm.width, sy = mm.clientHeight / mm.height;
  const left = Math.max(0, a.x * sx), top = Math.max(0, a.y * sy);
  const right = Math.min(mm.clientWidth, b.x * sx), bottom = Math.min(mm.clientHeight, b.y * sy);
  v.style.left = 6 + left + 'px';
  v.style.top = 6 + top + 'px';
  v.style.width = Math.max(4, right - left) + 'px';
  v.style.height = Math.max(4, bottom - top) + 'px';
}

// ---------- Menüs ----------
async function openMenu(inGame) {
  if (inGame) setSpeed(0);
  const list = await store.listSaves().catch(() => []);
  $('btn-continue').hidden = inGame || list.length === 0;
  $('btn-resume').hidden = !app.world;
  $('menu').hidden = false;
}

function closeModals() {
  $('menu').hidden = true;
  $('saves').hidden = true;
}

function closeSaves() {
  $('saves').hidden = true;
}

async function openSaves() {
  if (app.world) setSpeed(0);
  $('new-save-row').hidden = !app.world;
  $('btn-export-current').hidden = !app.world;
  $('in-savename').placeholder = app.world ? `Name, z. B. „${defaultSaveName()}“` : '';
  if (!store.canGzip()) { $('in-gzip').checked = false; $('in-gzip').disabled = true; }
  $('saves').hidden = false;
  updateExportHint();
  await renderSaveList();
}

function updateExportHint() {
  const last = store.lastExport();
  const el = $('export-hint');
  if (!last) {
    el.textContent = 'Noch nie exportiert. Spielstände im Browser gehen verloren, wenn du die Browserdaten löschst.';
    el.className = 'export-hint warn';
  } else {
    el.textContent = `Letzter Datei-Export: ${new Date(last).toLocaleString('de-AT')}`;
    el.className = 'export-hint';
  }
}

async function renderSaveList() {
  const ul = $('save-list');
  let list;
  try { list = await store.listSaves(); } catch (e) {
    ul.innerHTML = `<li class="empty">Browser-Speicher nicht verfügbar: ${esc(e.message)}</li>`;
    return;
  }
  const items = list.filter((s) => s.kind === app.saveTab);
  const counts = { manual: 0, auto: 0, milestone: 0 };
  list.forEach((s) => counts[s.kind]++);
  document.querySelectorAll('.tabs button').forEach((b) => {
    const base = { manual: 'Eigene', auto: 'Autosaves', milestone: 'Meilensteine' }[b.dataset.tab];
    b.textContent = `${base} (${counts[b.dataset.tab]})`;
  });
  if (!items.length) {
    const msg = {
      manual: 'Noch keine eigenen Spielstände. Oben einen Namen eingeben und „Neu speichern“.',
      auto: `Das Spiel speichert automatisch alle 10 Spieltage. Die letzten ${store.AUTOSAVE_KEEP} bleiben erhalten.`,
      milestone: 'Meilensteine entstehen bei einer neuen Welt und bei jedem Stufenaufstieg. Sie werden nie überschrieben.',
    }[app.saveTab];
    ul.innerHTML = `<li class="empty">${msg}</li>`;
  } else {
    ul.innerHTML = '';
    for (const s of items) {
      const li = document.createElement('li');
      const date = new Date(s.savedAt).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' });
      li.innerHTML = `
        ${s.thumb ? `<img src="${s.thumb}" alt="">` : '<img alt="">'}
        <div><div class="name">${esc(s.name)}</div>
          <div class="meta">Jahr ${s.year} · ${esc(stageName(s.stage))} · Welt „${esc(s.seedText)}“ · ${date}</div></div>
        <div class="actions">
          <button data-act="load" class="primary">Laden</button>
          ${s.kind === 'manual' && app.world ? '<button data-act="overwrite" title="Mit aktuellem Stand überschreiben">Überschreiben</button>' : ''}
          <button data-act="export">Export</button>
          ${s.kind !== 'milestone' ? '<button data-act="delete" class="danger" title="Löschen">🗑</button>' : ''}
        </div>`;
      li.querySelector('[data-act=load]').onclick = () => loadSlot(s.id);
      li.querySelector('[data-act=export]').onclick = () => exportSlot(s.id, s.name);
      const ow = li.querySelector('[data-act=overwrite]');
      if (ow) ow.onclick = () => saveCurrent('manual', s.name, s.id);
      const del = li.querySelector('[data-act=delete]');
      if (del) {
        let armed = false;
        del.onclick = async () => {
          if (!armed) { armed = true; del.textContent = 'Wirklich löschen?'; setTimeout(() => { armed = false; del.textContent = '🗑'; }, 3000); return; }
          await store.deleteSave(s.id);
          renderSaveList();
        };
      }
      ul.appendChild(li);
    }
  }
  const est = await store.storageEstimate();
  $('storage-info').textContent = est
    ? `Browser-Speicher: ${fmtBytes(est.usage)} belegt von ca. ${fmtBytes(est.quota)} verfügbar`
    : '';
}

async function loadSlot(id) {
  try {
    const data = await store.loadSave(id);
    loadFromData(data);
  } catch (e) {
    $('loading').hidden = true;
    toast('Laden fehlgeschlagen: ' + e.message, true);
  }
}

// ---------- Helfer ----------
let toastTimer = null;
function toast(text, isErr) {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('err', !!isErr);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), isErr ? 6000 : 3500);
}

function fatal(err) {
  console.error(err);
  $('loading').hidden = true;
  $('fatal-text').textContent = err.message || String(err);
  $('fatal').hidden = false;
}

function fmtBytes(n) {
  if (n == null) return '?';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 ** 3).toFixed(1) + ' GB';
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Für Tests in der Browser-Konsole
window.ascendia = app;
