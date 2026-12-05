// Oberfläche: verbindet Simulation (Worker), Grafik (Renderer) und Speichern.

import { IsoRenderer, drawMinimap } from './renderer.js';
import { serialize, deserialize, seasonOf, stageName, GAME_VERSION, DAYS_PER_YEAR } from './state.js';
import * as store from './storage.js';
import { randomSeedText } from './rng.js';
import { FLAG_RIVER, heightToMeters } from './worldgen.js';
import { placeError, setData as setGameData } from './game.js';
import { loadData } from './data.js';
import { lockReason, jobLocked, SAT_LABEL } from './village.js';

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
  app.data = await loadData();
  setGameData(app.data, app.biomes); // für die Platz-Vorschau (grün/rot)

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
  app.renderer.isLine = (t) => !!app.data.buildings[t]?.line;
  app.renderer.onLinePlace = (tiles) => {
    if (!app.placing) return;
    const ok = tiles.filter((t) => !ghostError(t.x, t.y));
    if (!ok.length) { toast(ghostError(tiles[0].x, tiles[0].y), true); return; }
    sendCmd({ type: 'build', btype: app.placing, tiles: ok, pid: selPerson()?.id });
    stopPlacing();
  };
  app.renderer.onLineChange = (tiles) => {
    if (!app.placing) return;
    const d = app.data.buildings[app.placing];
    if (!tiles) { $('build-hint').textContent = placeHint(app.placing); return; }
    const n = tiles.filter((t) => !ghostError(t.x, t.y)).length;
    const cost = Object.entries(d.cost).map(([r, v]) => `${v * n} ${app.data.resources[r].name}`).join(', ');
    $('build-hint').textContent = `${d.name}: ${n} Felder · braucht ${cost} · loslassen zum Bauen`;
  };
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
      if (m.fog) { app.renderer.applyFog(m.fog); app.miniDirty = true; if (app.provOn) app.provDirty = true; }
      if (app.provDirty && performance.now() - (app.provAt ?? 0) > 3000) { app.provDirty = false; refreshProvinces(); }
      if (app.miniDirty && performance.now() - (app.miniAt ?? 0) > 1500) { app.miniDirty = false; app.miniAt = performance.now(); app.mini = drawMinimap($('minimap'), app.world, app.biomes); }
      for (const ev of m.events) { if (ev.k === 'wave') app.renderer.startWave(ev.x, ev.y); else if (ev.k === 'launch') app.renderer.launchRocket?.(ev.x, ev.y); }
      if (m.buildings) { app.buildings = m.buildings; app.renderer.setBuildings(m.buildings); app.renderer._placeGhost(); }
      if (m.info) applyInfo(m.info);
      for (const ev of m.events) onGameEvent(ev);
      if (app.renderer.wave?.hold && $('stagebox').hidden) releaseWave();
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
  $('btn-attract').onclick = () => { $('attract-pop').hidden = !$('attract-pop').hidden; $('sat-pop').hidden = true; renderAttract(); };
  $('btn-sat').onclick = () => { $('sat-pop').hidden = !$('sat-pop').hidden; $('attract-pop').hidden = true; renderSat(); };
  $('btn-overview').onclick = () => openOverview();
  $('btn-money').onclick = () => openOverview('wirtschaft');
  $('btn-ov-close').onclick = () => { $('overview').hidden = true; };
  document.querySelectorAll('.ov-tabs button').forEach((b) => { b.onclick = () => openOverview(b.dataset.ov); });
  $('paused').onclick = () => setSpeed(app.lastSpeed || 1);
  $('tip-close').onclick = () => { $('tipbox').hidden = true; };
  $('stage-ok').onclick = () => { $('stagebox').hidden = true; setSpeed(app.lastSpeed || 1); if (app.renderer.wave?.hold) releaseWave(); };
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
  document.querySelectorAll('#saves .tabs button').forEach((b) => {
    b.onclick = () => {
      app.saveTab = b.dataset.tab;
      document.querySelectorAll('#saves .tabs button').forEach((x) => x.classList.toggle('on', x === b));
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
      if (!$('sat-pop').hidden) { $('sat-pop').hidden = true; return; }
      if (!$('overview').hidden) { $('overview').hidden = true; return; }
      if (!$('saves').hidden) closeSaves();
      else if (!$('menu').hidden && app.world) closeModals();
      else if (app.renderer.selected) { app.renderer.selected = null; app.renderer._drawOverlay(); showTile(null); }
      return;
    }
    if (e.key === 'F5') { e.preventDefault(); if (app.world) quickSave(); return; }
    if (e.key === 'F9') { e.preventDefault(); openSaves(); return; }
    if (!inGame) return;
    if (e.key === 'Delete') { deleteSelected(); return; }
    if (e.key === ' ') { e.preventDefault(); setSpeed(app.speed > 0 ? 0 : app.lastSpeed); }
    if (e.key === 'b' || e.key === 'B') toggleBuildMenu();
    if ((e.key === 'u' || e.key === 'U') && !$('btn-overview').hidden) { if ($('overview').hidden) openOverview(); else $('overview').hidden = true; }
    if ((e.key === 'p' || e.key === 'P') && app.data.provinces) toggleProvinces();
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
  if (app.info) app.renderer.setEnvironment(h, m.time.day % DAYS_PER_YEAR, app.info.weather, app.info.env?.smog ?? 0);
}

function showHud(on) {
  for (const id of ['topbar', 'tileinfo', 'minimap-wrap', 'help', 'people', 'bottombar', 'eventlog']) $(id).hidden = !on;
  if (!on) $('paused').hidden = true;
  if (!on) { $('buildmenu').hidden = true; $('attract-pop').hidden = true; $('sat-pop').hidden = true; $('overview').hidden = true; $('tipbox').hidden = true; }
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
  if (w.explored && !w.explored[i]) { el.innerHTML = '<h3>Unerforschtes Land</h3><p class="sub2">Hier war noch niemand. Stelle jemanden auf die Arbeit <b>Erkunden</b>, oder schick ab der Stadt ein Schiff vom Hafen los.</p>'; return; }
  const b = app.biomes[w.biome[i]];
  const lvl = w.height[i];
  const feat = w.feature[i] ? app.features[w.feature[i]] : null;
  const river = (w.flags[i] & FLAG_RIVER) && !b.water ? ' · am Fluss' : '';
  const bld = app.buildings.find((x) => x.x === t.x && x.y === t.y);
  let bhtml = '';
  if (bld && bld.nat != null) {
    const nn = app.info?.nat?.[bld.nat];
    const def = app.data.buildings[bld.type];
    bhtml = `<h3><span class="swatch" style="background:${bld.nc}"></span>${nn ? esc(nn.name) : 'Fremdes Dorf'}</h3><p class="sub2">${esc(def?.name ?? '')} eines fremden Volkes.${nn ? ` Beziehung: ${esc(nn.relName)} (${nn.att}).` : ' Ihr hattet noch keinen Kontakt.'}</p>
      ${nn && nn.rel === 'war' ? `<div class="actions"><button data-atk="${bld.nat}" class="danger"${nn.atkWhy ? ' disabled' : ''}>⚔ Angreifen <span class="hint">(eure ${nn.power} gegen ca. ${nn.def})</span></button></div>${nn.atkWhy ? `<p class="warnline" style="margin:4px 0">${nn.camp ? '⚔ Feldzug läuft.' : '⚠ ' + esc(nn.atkWhy)}</p>` : ''}` : ''}
      ${nn ? '<div class="actions"><button data-ovn="1">🤝 Nachbarn öffnen</button></div>' : ''}<hr style="border:none;border-top:1px solid var(--line);margin:8px 0">`;
  } else if (bld) {
    const def = app.data.buildings[bld.type];
    const prog = bld.done ? '' : `<dt>Bau</dt><dd><div class="bar"><i style="width:${Math.round((bld.progress / Math.max(1, bld.work)) * 100)}%"></i></div></dd>`;
    const state = bld.type === 'feuerstelle' && bld.done ? (bld.burning ? ' · brennt' : ' · aus') : bld.done ? '' : ' · Baustelle';
    let extra = '';
    if (bld.done && def.crop && bld.crop) {
      const st = { brach: 'Brach: wartet auf Aussaat', saat: `Wächst: ${bld.crop.g} %`, reif: 'Reif: wartet auf die Ernte' }[bld.crop.st];
      extra += `<div class="grow">${st} · Ertrag ca. ${def.crop.yield} ${resIcon(def.crop.res)} · Aussaat bis Tag ${def.crop.sowUntil} im Jahr</div>`;
      if (bld.crop.st === 'saat') extra += `<div class="bar"><i style="width:${bld.crop.g}%"></i></div>`;
    }
    if (def.prod) {
      extra += def.prod.map((r) => `<div class="recipe">${Object.entries(r.in).map(([x, v]) => `${v} ${resIcon(x)}`).join(' + ') || 'aus dem Boden'} → ${Object.entries(r.out).map(([x, v]) => `${v} ${resIcon(x)}`).join(' + ')} <span class="hint">(${r.h} h)</span></div>`).join('');
      const outs = [...new Set(def.prod.flatMap((r) => Object.keys(r.out)))].filter((k) => (app.data?.resources?.[k]?.base ?? 999) < 999 && app.data.resources[k].base > 0);
      if (outs.length) extra += `<div class="hint">Lager: jedes weitere Gebäude dieser Art bringt Platz für ${outs.map((k) => `+${app.data.resources[k].base} ${resIcon(k)}`).join(', ')}.</div>`;
      const wk = app.info.people.filter((p) => p.act && p.act.includes(def.name));
      extra += `<div class="grow">${bld.a ? '🔥 arbeitet gerade' : 'steht still'}${wk.length ? ' · ' + wk.map((p) => esc(p.name)).join(', ') : ''} · Arbeit: ${esc(app.data.jobs[def.job ?? 'handwerk']?.name ?? '')}</div>`;
    } else if (def.job) extra += `<div class="grow">Arbeit: ${esc(app.data.jobs[def.job]?.name ?? def.job)}${def.workers ? ` · ${def.workers} Plätze` : ''}</div>`;
    if (bld.done && app.info.fx?.[bld.type]) extra += `<div class="fx">⚡ ${esc(app.info.fx[bld.type])}</div>`;
    if (bld.done && def.prod && def.prod.length > 1) {
      const label = (r) => r.name ?? Object.keys(r.out).map((x) => app.data.resources[x]?.name ?? x).join(', ');
      extra += `<div class="modes"><span class="hint">Herstellung:</span><button data-mode="auto" class="${bld.m == null ? 'on' : ''}">⚙ Selbstständig</button>${def.prod.map((r, k) => `<button data-mode="${k}" class="${bld.m === k ? 'on' : ''}">${Object.keys(r.out).map(resIcon).join('')} ${esc(label(r))}</button>`).join('')}</div>`;
    }
    if (bld.done && (def.job || def.prod)) {
      const job = def.job ?? 'handwerk';
      const ppl = app.info.people.filter((p) => p.status === 'member' && (p.post === bld.id || p.tid === bld.id));
      const fixed = ppl.filter((p) => p.post === bld.id).length;
      extra += `<div class="modes"><span class="hint">Besetzung:</span><button data-staff="auto" class="${bld.sf ? '' : 'on'}">Selbstständig</button><button data-staff="fest" class="${bld.sf ? 'on' : ''}">Nur fest Eingeteilte</button><button data-assign="1">＋ Person einteilen</button>${fixed ? '<button data-assign="-1">− abziehen</button>' : ''}</div>
        <div class="grow">${ppl.length ? ppl.map((p) => `${p.post === bld.id ? '📌 ' : ''}${esc(p.name)}`).join(', ') : 'Gerade arbeitet hier niemand'}${fixed ? ` · ${fixed} fest eingeteilt` : ''} · ${esc(app.data.jobs[job]?.name ?? job)}</div>`;
    }
    if (bld.done && bld.type === 'kaserne' && app.buildings.some((b) => b.type === 'waffenschmiede' && b.done && b.nat == null)) {
      extra += `<div class="modes"><span class="hint">Ausrüstung:</span><button data-arms="" class="${app.info.armsPref ? '' : 'on'}">⚙ Selbstständig</button><button data-arms="waffen" class="${app.info.armsPref === 'waffen' ? 'on' : ''}">🏹 mehr Waffen</button><button data-arms="schilde" class="${app.info.armsPref === 'schilde' ? 'on' : ''}">🛡️ mehr Schilde</button></div>`;
    }
    if (def.beds) extra += `<div class="grow">${def.beds} Schlafplätze</div>`;
    if (def.storage) extra += `<div class="grow">Lager: ${Object.entries(def.storage).map(([x, v]) => `+${v} ${resIcon(x)}`).join(' ')}</div>`;
    let fest = '';
    if (bld.type === 'versammlungsplatz' && bld.done) {
      fest = `<button data-fest="1"${app.info.festReady && !app.info.fest ? '' : ' disabled'}>${app.info.fest ? '🎉 Fest läuft' : '🎉 Fest feiern'} <span class="hint">(${(app.data.village?.festCostFoodPerPerson ?? 2) * app.info.members} Nahrung${app.info.stock.bier ? ', Bier' : ''})</span></button>`;
      const days = (h) => { const d = Math.ceil(h / 24); return d === 1 ? '1 Tag' : `${d} Tagen`; };
      if (app.info.fest) fest += `<p class="warnline" style="margin:4px 0">🎉 Das Fest läuft noch ${Math.ceil(app.info.festLeft / 24) === 1 ? '1 Tag' : Math.ceil(app.info.festLeft / 24) + ' Tage'}.</p>`;
      else if (!app.info.festReady) fest += `<p class="warnline" style="margin:4px 0">⏳ Nach einem Fest braucht es ${app.data.village?.festCooldownDays ?? 12} Tage Pause. Nächstes Fest in ${days(app.info.festWait)}.</p>`;
    }
    if (bld.type === 'hafen' && bld.done) {
      fest = app.info.exp ? `<span class="hint">⛵ Schiff unterwegs Richtung ${esc(app.info.exp.dir)}, zurück in ca. ${Math.ceil(app.info.exp.h / 24)} Tagen</span>`
        : `<button data-exp="1">⛵ Erkundungsfahrt <span class="hint">(25 Nahrung, 2 Werkzeug)</span></button>`;
    }
    let up = '';
    if (bld.done && def.upgrade && app.data.buildings[def.upgrade]) {
      const to = app.data.buildings[def.upgrade];
      const lock = lockReason(gameLike(), def.upgrade);
      const cost = Object.entries(to.cost).map(([r, v]) => `${v} ${resIcon(r)}`).join(' ');
      const n = def.line ? app.buildings.filter((x) => x.type === bld.type && x.done && x.nat == null).length : 0;
      up = lock ? `<div class="grow">⬆ Ausbau zu ${esc(to.name)}: 🔒 ${esc(lock)}</div>`
        : `<div class="actions"><button data-up="${bld.id}">⬆ Zu ${esc(to.name)} ausbauen <span class="hint">(${cost}${def.line ? ' pro Feld' : ''})</span></button>${n > 1 ? `<button data-upall="${bld.id}">Alle ${n} Felder ausbauen</button>` : ''}</div>`;
    }
    bhtml = `<h3>${esc(def.name)}${state}</h3><p class="sub2">${esc(def.desc)}</p>${extra}<dl>${prog}</dl>
      ${fest ? `<div class="actions">${fest}</div>` : ''}${up}
      ${bld.type !== 'lagerplatz' && bld.type !== 'aussenposten' ? `<div class="actions"><button data-cancel="${bld.id}" class="danger">${bld.done ? 'Abreißen (halbes Material zurück)' : 'Baustelle aufgeben'} <span class="hint">[Entf]</span></button></div>` : ''}<hr style="border:none;border-top:1px solid var(--line);margin:8px 0">`;
  }
  el.innerHTML = `${bhtml}
    <h3><span class="swatch" style="background:${b.color}"></span>${b.name}${river}</h3>
    <dl>
      <dt>Feld</dt><dd>${t.x} / ${t.y} · ${lvl === 0 ? 'Meeresspiegel' : `ca. ${heightToMeters(lvl)} m`}</dd>
      ${feat ? `<dt>Bewuchs</dt><dd>${feat}</dd>` : ''}
      <dt>Bewegung</dt><dd>${b.moveCost >= 99 ? 'nur per Boot' : `${b.moveCost}× Aufwand`}</dd>
    </dl>
    <div class="actions" id="tile-actions"></div>`;
  el.querySelector('[data-ovn]')?.addEventListener('click', () => openOverview('nachbarn'));
  el.querySelector('[data-atk]')?.addEventListener('click', (e) => { sendCmd({ type: 'nation', nat: +e.currentTarget.dataset.atk, act: 'attack' }); setTimeout(() => showTile(t), 400); });
  const again = () => setTimeout(() => showTile(t), 350);
  el.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { sendCmd({ type: 'setMode', id: bld.id, mode: b.dataset.mode }); again(); }));
  el.querySelectorAll('[data-staff]').forEach((b) => b.addEventListener('click', () => { sendCmd({ type: 'staff', id: bld.id, mode: b.dataset.staff }); again(); }));
  el.querySelectorAll('[data-assign]').forEach((b) => b.addEventListener('click', () => { sendCmd({ type: 'assign', id: bld.id, n: +b.dataset.assign }); again(); }));
  el.querySelectorAll('[data-arms]').forEach((b) => b.addEventListener('click', () => { sendCmd({ type: 'armsPref', pref: b.dataset.arms }); again(); }));
  el.querySelector('[data-cancel]')?.addEventListener('click', (e) => sendCmd({ type: 'cancelBuild', id: +e.currentTarget.dataset.cancel }));
  el.querySelector('[data-fest]')?.addEventListener('click', () => { sendCmd({ type: 'fest' }); setTimeout(() => showTile(t), 300); });
  el.querySelector('[data-exp]')?.addEventListener('click', () => { sendCmd({ type: 'expedition' }); setTimeout(() => showTile(t), 400); });
  el.querySelector('[data-up]')?.addEventListener('click', (e) => { sendCmd({ type: 'upgrade', id: +e.currentTarget.dataset.up, pid: selPerson()?.id }); setTimeout(() => showTile(t), 400); });
  el.querySelector('[data-upall]')?.addEventListener('click', (e) => { sendCmd({ type: 'upgrade', id: +e.currentTarget.dataset.upall, all: true, pid: selPerson()?.id }); setTimeout(() => showTile(t), 400); });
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

/** Entf-Taste: ausgewähltes eigenes Gebäude (auch Dornenhecke, Mauerstück, Baustelle) abreißen */
function deleteSelected() {
  const t = app.selTile;
  if (!t || !app.world) return;
  const bld = app.buildings.find((x) => x.x === t.x && x.y === t.y && x.nat == null);
  if (!bld) { toast('Hier steht nichts Eigenes zum Entfernen.', true); return; }
  if (bld.type === 'lagerplatz' || bld.type === 'aussenposten') { toast(`${app.data.buildings[bld.type]?.name ?? 'Das'} kann nicht entfernt werden.`, true); return; }
  sendCmd({ type: 'cancelBuild', id: bld.id });
  setTimeout(() => showTile(t), 400);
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
    sendCmd({ type: 'build', btype: app.placing, x: t.x, y: t.y, pid: selPerson()?.id });
    stopPlacing();
    return;
  }
  app.selAnimal = null;
  app.selTile = t;
  showTile(t);
}

function onEntityClick(ent) {
  if (ent.kind === 'p') {
    const fe = app.renderer.ents.get(ent.id)?.d;
    if (fe?.st === 'foreign') {
      const nn = app.info?.nat?.[fe.nat];
      toast(fe.w ? `Krieger ${nn ? 'eines fremden Volkes (' + nn.name + ')' : 'eines fremden Volkes'}!` : nn ? `Ein Mensch vom Volk „${nn.name}“ (${nn.relName}).` : 'Ein Mensch eines fremden Volkes. Ihr kennt sie noch nicht.');
      return true;
    }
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
  if (app.speed === 0 && ['order', 'goto', 'build', 'setJob', 'upgrade', 'expedition'].includes(cmd.type) && $('stagebox').hidden) {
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
Object.assign(RES_SVG, {
  getreide: '<svg class="ico" viewBox="0 0 16 16"><path d="M8 15V4" stroke="#b08a3a" stroke-width="1.2"/><g fill="#e0b84a"><ellipse cx="8" cy="3" rx="1.3" ry="2.2"/><ellipse cx="6.2" cy="6" rx="1.2" ry="2" transform="rotate(-25 6.2 6)"/><ellipse cx="9.8" cy="6" rx="1.2" ry="2" transform="rotate(25 9.8 6)"/><ellipse cx="6.2" cy="9.4" rx="1.2" ry="2" transform="rotate(-25 6.2 9.4)"/><ellipse cx="9.8" cy="9.4" rx="1.2" ry="2" transform="rotate(25 9.8 9.4)"/></g></svg>',
  mehl: '<svg class="ico" viewBox="0 0 16 16"><path d="M4 5h8l1 9H3Z" fill="#e8dcc0"/><path d="M4 5h8l-1 -2H5Z" fill="#c8b890"/><path d="M6 9h4" stroke="#b0a080"/></svg>',
  lehm: '<svg class="ico" viewBox="0 0 16 16"><path d="M2 12 4 7l5-2 5 3 0 4Z" fill="#a8703e"/><path d="M4 7l5-2 2 2-6 2Z" fill="#c88a54"/></svg>',
  bretter: '<svg class="ico" viewBox="0 0 16 16"><rect x="1" y="9" width="14" height="3" fill="#c8a060"/><rect x="2" y="6" width="13" height="3" fill="#e0bc80"/><rect x="1" y="3" width="13" height="3" fill="#d0aa6a"/></svg>',
  werkzeug: '<svg class="ico" viewBox="0 0 16 16"><path d="M3 14 11 6" stroke="#8a5a2e" stroke-width="1.8"/><path d="M9 2l5 1-2 4-4-1Z" fill="#8c8c94"/></svg>',
  taler: '<svg class="ico" viewBox="0 0 16 16"><circle cx="8" cy="8.6" r="6.2" fill="#9c7418"/><circle cx="8" cy="7.6" r="6.2" fill="#e8b93a"/><circle cx="8" cy="7.6" r="4.4" fill="none" stroke="#b88a1e" stroke-width="1"/><path d="M6.4 5.4h3.2M8 5.4v4.6" stroke="#8a6410" stroke-width="1.3" stroke-linecap="round"/><ellipse cx="6" cy="4.6" rx="1.6" ry=".8" fill="#fbe08a" opacity=".8"/></svg>',
  leder: '<svg class="ico" viewBox="0 0 16 16"><path d="M3 3h10l1 4-2 7H4L2 7Z" fill="#8a5a34"/><path d="M5 5h6" stroke="#b07a4a"/></svg>',
});
const COIN = RES_SVG.taler;
function resIcon(k) { return RES_SVG[k] ?? app.data.resources[k]?.icon ?? ''; }

function applyInfo(info) {
  app.info = info;
  for (const p of info.people) app.renderer.setEntityName(p.id, p.player ? `${p.name} (du)` : p.name);
  renderStock();
  renderPeople(false);
  renderAttractChip();
  if (!$('attract-pop').hidden) renderAttract();
  const village = VSTAGES.includes(app.meta?.stage);
  $('btn-sat').hidden = !village;
  $('btn-overview').hidden = false;
  $('btn-money').hidden = !info.econ;
  if (village) {
    const t = info.sat?.total ?? 0;
    $('ui-sat').textContent = t;
    $('ui-sat-bar').style.width = t + '%';
    $('ui-sat-bar').style.background = t >= 60 ? 'var(--good)' : t >= 40 ? 'var(--accent)' : 'var(--bad)';
    if (!$('sat-pop').hidden) renderSat();
  }
  if (info.econ) { $('ui-money').innerHTML = `${COIN} ${info.econ.treasury}`; $('ui-money').title = `Steuer ${info.econ.tax} %`; }
  if (!$('overview').hidden && Date.now() - (app.ovAt ?? 0) > 1000) renderOverview();
  if (!$('buildmenu').hidden) renderBuildMenu();
  const wIcon = { klar: info.night ? '🌙' : '☀️', wolken: '☁️', regen: '🌧️', sturm: '⛈️', schnee: '🌨️' }[info.weather] ?? '';
  const wName = { klar: 'klar', wolken: 'bewölkt', regen: 'Regen', sturm: 'Unwetter', schnee: 'Schnee' }[info.weather] ?? '';
  $('ui-weather').textContent = `${wIcon} ${info.temp} °C`;
  $('ui-weather').title = wName;
  if (info.diff && $('ui-diff').value !== info.diff && document.activeElement !== $('ui-diff')) $('ui-diff').value = info.diff;
}

const BASIC = ['nahrung', 'wasser', 'holz', 'stein', 'fasern', 'felle'];
function renderStock() {
  const i = app.info;
  const R = app.data.resources;
  const parts = Object.keys(R).filter((k) => BASIC.includes(k) || (i.stock[k] ?? 0) > 0).map((k) => {
    const v = i.stock[k] ?? 0;
    const cap = i.cap[k] < 900 ? `<span class="cap">/${i.cap[k]}</span>` : '';
    const low = (k === 'nahrung' && i.foodDays < 2) || (k === 'holz' && v < 3 && app.buildings.some((b) => b.type === 'feuerstelle' && b.done && b.nat == null));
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
const COUNT_HOW = { nahrung: 'Sammeln, Jagen, Fischen', holz: 'Holz fällen', stein: 'Steine brechen', lehm: 'Lehmgrube am Wasser bauen und besetzen', getreide: 'Getreidefeld anlegen und ernten, braucht Entdeckung Ackerbau', fasern: 'Gras/Fasern sammeln', felle: 'Jagen', krank: 'Kranke pflegen (Heilen)', kraeuter: 'Kräuter sammeln' };
/** Wie kommt man an die fehlende Entdeckung/Forschung? HTML mit Fortschritt. */
function lockHow(type) {
  const def = app.data.buildings[type];
  const k = def?.req;
  if (!k || app.info?.techs?.[k]) return '';
  const t = app.data.techs?.[k];
  if (t) {
    const c = app.info?.counts ?? {};
    const rows = Object.entries(t.by ?? {}).map(([r, n]) => {
      const have = Math.max(0, Math.floor(Math.min(n, c[r] ?? 0)));
      const how = COUNT_HOW[r] ? ` <span class="hint">(${esc(COUNT_HOW[r])})</span>` : '';
      return `<div class="lockrow">${have >= n ? '✓' : '○'} ${esc(app.data.counterNames?.[r] ?? r)}: <b>${have} / ${n}</b>${how}<div class="bar"><i style="width:${Math.round(have / n * 100)}%"></i></div></div>`;
    }).join('');
    const order = ALLSTAGES;
    const st = t.stage && order.indexOf(app.meta?.stage) < order.indexOf(t.stage) ? ` Ab Stufe ${esc({ stamm: 'Stamm', dorf: 'Dorf', stadt: 'Stadt', land: 'Land', sippe: 'Sippe' }[t.stage] ?? t.stage)}.` : '';
    return `<div class="lockhow">Entdeckung durch Tun – kommt von selbst, sobald eure Leute genug davon gemacht haben:${st}${rows}</div>`;
  }
  const r = app.data.research?.[k];
  if (r) return `<div class="lockhow"><b>Forschung ${esc(r.name)}</b>: ab Stufe Dorf eine Schreibstube bauen, Leute auf „Schreiben &amp; Forschen“ stellen und im Überblick → Wissen „Erforschen“ wählen.</div>`;
  return '';
}
function gameLike() { return { stage: app.meta?.stage ?? 'einzelperson', game: { techs: app.info?.techs ?? {} } }; }
function traitLine(p, short) {
  const t = p.tr;
  if (!t || (!t.strong.length && !t.weak.length)) return '';
  const title = [...t.strong.map((x) => `Stärke ${x.name}: ${x.txt}, bringt dabei mehr Ertrag`), ...t.weak.map((x) => `Liegt nicht: ${x.name} – macht es ungern und faulenzt öfter`)].join('\n');
  const st = t.strong.map((x) => x.name).join(', ');
  const wk = t.weak.map((x) => x.name).join(', ');
  return `<div class="trait" title="${esc(title)}">${st ? `💪 ${esc(st)}` : ''}${!short && wk ? `${st ? ' · ' : ''}<span class="weak">👎 ${esc(wk)}</span>` : ''}</div>`;
}
function renderPeople(force) {
  const i = app.info;
  if (!i) return;
  const list = $('people-list');
  const ps = i.people;
  const compact = ps.length > 8;
  const jobsAll = app.data.jobs;
  const gl = gameLike();
  const jobKeys = Object.keys(jobsAll).filter((k) => !jobLocked(gl, k));
  const key = ps.map((p) => `${p.id}:${p.status}:${p.job}:${p.child ? 1 : 0}`).join('|') + '#' + app.selPid + '#' + jobKeys.join(',') + compact;
  if (force || key !== peopleKey) {
    peopleKey = key;
    list.innerHTML = ps.map((p) => {
      const member = p.status === 'member';
      const opts = jobKeys.concat(jobKeys.includes(p.job) ? [] : [p.job]).map((k) => `<option value="${k}"${k === p.job ? ' selected' : ''}>${jobsAll[k]?.name ?? k}</option>`).join('');
      return `<div class="pcard${p.id === app.selPid ? ' sel' : ''}${member ? '' : ' wand'}${compact && p.id !== app.selPid ? ' compact' : ''}" data-id="${p.id}">
        <div class="nm">${esc(p.name)}${p.player ? '<span class="you">DU</span>' : ''}<span data-f="tags"></span>${!member ? `<span class="hint">${p.status === 'wanderer' ? 'Wanderer' : 'zieht weiter'}</span>` : ''}</div>
        <div class="mood" data-f="mood"></div>
        <div class="act" data-f="act"></div>
        ${traitLine(p, compact && p.id !== app.selPid)}
        <div class="needs" data-f="needs"></div>
        ${member && !p.child ? `<select data-job="${p.id}" title="${esc(jobsAll[p.job]?.desc ?? '')}">${opts}</select>` : ''}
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
        sel.title = jobsAll[sel.value].desc;
      };
    });
  }
  // Werte aktualisieren, ohne die Liste neu zu bauen
  for (const p of ps) {
    const c = list.querySelector(`.pcard[data-id="${p.id}"]`);
    if (!c) continue;
    const moodIcon = p.mood >= 70 ? '😊' : p.mood >= 45 ? '🙂' : p.mood >= 28 ? '😕' : '😣';
    c.querySelector('[data-f=mood]').textContent = moodIcon;
    const cls = p.cls && app.data.classes?.[p.cls] ? ` · ${app.data.classes[p.cls].name}` : '';
    c.querySelector('[data-f=mood]').title = `Zufriedenheit ${p.mood} · Gesundheit ${p.health}${p.edu ? ` · Bildung ${p.edu}` : ''}${p.coins != null ? ` · ${p.coins} Taler` : ''}${cls}`;
    const tags = (p.sick ? `<span class="tag sick" title="krank">🤒 ${esc(p.sick)}</span>` : '') + (p.child ? '<span class="tag kid">Kind</span>' : '') + (p.coins != null && !p.child ? `<span class="tag" title="Ersparnisse">${p.coins} T</span>` : '');
    const tf = c.querySelector('[data-f=tags]');
    if (tf.innerHTML !== tags) tf.innerHTML = tags;
    const carry = p.carry ? ` · trägt ${p.carry.amt} ${resIcon(p.carry.res)}` : '';
    c.querySelector('[data-f=act]').innerHTML = esc(p.act ?? '') + carry;
    const n = p.needs;
    if (!c.classList.contains('compact')) c.querySelector('[data-f=needs]').innerHTML = needBar('Hunger', n.hunger) + needBar('Durst', n.thirst) + needBar('Wärme', n.warmth) + needBar('Kraft', n.energy);
  }
  const kids = ps.filter((p) => p.child && p.status === 'member').length;
  $('ui-people-count').textContent = `${i.members} ${i.members === 1 ? 'Person' : 'Personen'}${kids ? ` (${kids} Kinder)` : ''}${i.sick ? ` · ${i.sick} krank` : ''}`;
  const st = app.meta?.stage;
  let prog = '';
  if (i.next?.length) {
    const done = i.next.filter((r) => r.ok).length;
    const rows = i.next.length > 5 ? i.next.filter((r) => !r.ok) : i.next;
    const hidden = i.next.length - rows.length;
    prog = `<div class="goal-head"><span>Ziel: <b>${STAGE_NAME[i.nextKey] ?? 'Nächste Stufe'}</b></span><span>${done} / ${i.next.length}</span></div>
      <div class="bar goal-bar"><i style="width:${Math.round(done / i.next.length * 100)}%"></i></div>
      <ul class="goal">${rows.map((r) => `<li class="${r.ok ? 'ok' : ''}"${r.how ? ` title="${esc(r.how)}"` : ''}><span class="gi">${r.ok ? '✓' : '○'}</span><span>${esc(r.label)}${r.have ? ` <em>${esc(r.have)}</em>` : ''}</span></li>`).join('')}${hidden ? `<li class="ok"><span class="gi">✓</span><span>${hidden} weitere erfüllt</span></li>` : ''}</ul>
      <a href="#" id="lnk-next">Details &amp; Tipps (U)</a>${st === 'land' ? ` · <a href="#" id="lnk-land">Provinzen</a>` : ''}${i.war?.length ? `<div class="warn">⚔ Krieg mit ${esc(i.war.join(', '))}</div>` : ''}`;
  } else if (st === 'planetar' || st === 'superintelligenz') prog = `${st === 'planetar' ? 'Planetare Zivilisation' : 'Superintelligenz erreicht!'} · <a href="#" id="lnk-fut">Zukunft: Raumfahrt & KI</a>`;
  else if (st === 'land') prog = `Land erreicht!${i.war?.length ? ` ⚔ Krieg mit ${i.war.join(', ')}` : ''} · <a href="#" id="lnk-land">Provinzen & Gesetze</a>`;
  if ($('stage-progress').innerHTML !== prog) {
    $('stage-progress').innerHTML = prog;
    $('lnk-next')?.addEventListener('click', (e) => { e.preventDefault(); openOverview('ziel'); });
    $('lnk-land')?.addEventListener('click', (e) => { e.preventDefault(); openOverview('land'); });
    $('lnk-fut')?.addEventListener('click', (e) => { e.preventDefault(); openOverview('zukunft'); });
  }
}

const ATTR_LABEL = { nahrung: 'Nahrung', wasser: 'Wasser', unterkunft: 'Unterkunft', sicherheit: 'Sicherheit', feuer: 'Feuer', gemeinschaft: 'Gemeinschaft', gesundheit: 'Gesundheit', handwerk: 'Werkstätten', bildung: 'Bildung & Markt' };
const SAT_HINT = {
  sicherheit: 'Feuer, Dornenhecke, viele Leute, später Wachen', unterkunft: 'genug Schlafplätze, im Winter Brennholz für die Häuser',
  gesundheit: 'Brunnen, Heiler, wenig Kranke, später Badehaus', gemeinschaft: 'Versammlungsplatz, Feste, Bier, Taverne',
  abwechslung: 'Wildkost, Gemüse und Brot gleichzeitig auf Vorrat', wohlstand: 'Kleidung, Töpferware und Werkzeug auf Vorrat', bildung: 'Schule mit Lehrer, Bibliothek',
};
function renderSat() {
  const s = app.info.sat;
  if (!s) return;
  const rows = Object.entries(s.parts ?? {}).map(([k, v]) => `<div class="arow" title="${SAT_HINT[k] ?? ''}"><span>${SAT_LABEL[k] ?? k}</span><div class="bar"><i class="${v < 35 ? 'low' : v < 60 ? 'mid' : ''}" style="width:${v}%"></i></div><span class="v">${v}</span></div>`).join('');
  const low = Object.entries(s.parts ?? {}).sort((a, b) => a[1] - b[1])[0];
  $('sat-pop').innerHTML = `<h3>Zufriedenheit: ${s.total} von 100</h3>
    <p class="hint" style="margin:0 0 6px">Durchschnitt aller Leute. Grundbedürfnisse (Hunger, Durst, Wärme, Kraft) zählen am meisten, dazu:</p>${rows}
    ${low ? `<p class="hint">Am meisten fehlt: <b>${SAT_LABEL[low[0]]}</b> – ${SAT_HINT[low[0]] ?? ''}.</p>` : ''}
    <p class="hint">Zufriedene Leute arbeiten schneller, bekommen Kinder und bleiben. Unter 28 ziehen sie weg.</p>`;
}
function renderAttractChip() {
  const a = app.info.attract;
  $('ui-attract').textContent = a.total;
  $('ui-attract-bar').style.width = a.total + '%';
  $('ui-attract-bar').style.background = a.total >= app.info.minAttract ? 'var(--good)' : 'var(--accent)';
  $('ui-attract-min').style.left = app.info.minAttract + '%';
}
function renderAttract() {
  const a = app.info.attract;
  const rows = Object.entries(ATTR_LABEL).filter(([k]) => a.parts[k] != null).map(([k, l]) => {
    const v = a.parts[k] ?? 0;
    return `<div class="arow"><span>${l}</span><div class="bar"><i class="${v < 7 ? 'low' : v < 13 ? 'mid' : ''}" style="width:${v * 5}%"></i></div><span class="v">${Math.round(v)}/20</span></div>`;
  }).join('');
  $('attract-pop').innerHTML = `<h3>Attraktivität: ${a.total} von 100</h3>${rows}
    ${VSTAGES.includes(app.meta?.stage) ? `<p class="hint">${{ stamm: 'Jetzt kommen ganze Familien.', dorf: 'Jetzt kommen Handwerker, wenn es Werkstätten gibt.', stadt: 'Jetzt kommen Händler und Gelehrte.', land: 'Jetzt kommen Familien, Händler und Handwerker.', imperium: 'Jetzt kommen Fabrikarbeiter, Ingenieure und Gelehrte.', planetar: 'Jetzt kommen Fachleute aus aller Welt.', superintelligenz: 'Alle wollen hierher.' }[app.meta.stage]}</p>` : ''}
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
    if (k.includes(':')) continue;
    if (!app.thumbs[k]) { try { app.thumbs[k] = await app.renderer.buildingThumb(k); } catch { app.thumbs[k] = ''; } }
  }
  thumbsLoading = false;
  if (!$('buildmenu').hidden) renderBuildMenu();
}

let buildCat = 'alle';
let buildView = 'bald'; // jetzt | bald | alle
function stIdx(k) { return ALLSTAGES.indexOf(k); }
/** Fehlende Forschungen bis k, in Reihenfolge (Vorgänger zuerst) */
function researchChain(k, out = [], seen = new Set()) {
  if (seen.has(k)) return out;
  seen.add(k);
  const r = app.data.research?.[k];
  if (!r || app.info?.techs?.[k]) return out;
  for (const n of r.needs ?? []) researchChain(n, out, seen);
  out.push(k);
  return out;
}
/** Voraussetzungen eines Gebäudes: Zeilen mit ✓/○, Platz-Hinweise, Nähe zur Freischaltung */
function buildReqs(k) {
  const d = app.data.buildings[k];
  const techs = app.info?.techs ?? {};
  const ci = stIdx(app.meta?.stage ?? 'einzelperson');
  const rows = [];
  let need = ci, chain = 0;
  const stageRow = (st, why) => {
    if (!st) return;
    const ok = ci >= stIdx(st);
    if (!rows.some((r) => r.stage === st)) rows.push({ stage: st, ok, label: `Stufe ${STAGE_NAME[st]}${why ? ` <span class="hint">(${why})</span>` : ''}` });
    need = Math.max(need, stIdx(st));
  };
  stageRow(d.stage);
  let discHow = '';
  const t = d.req && app.data.techs?.[d.req];
  if (t) {
    stageRow(t.stage, `für Entdeckungen`);
    const ok = !!techs[d.req];
    rows.push({ ok, label: `Entdeckung <b>${esc(t.name)}</b>` });
    if (!ok) discHow = lockHow(k);
  } else if (d.req && app.data.research?.[d.req]) {
    const ch = researchChain(d.req);
    if (ch.length || !techs[d.req]) {
      stageRow('dorf', 'Forschung');
      const hasDesk = app.buildings.some((b) => b.type === 'schreibstube' && b.done && b.nat == null);
      rows.push({ ok: hasDesk, label: 'Schreibstube mit Forschern' });
    }
    if (!ch.length) rows.push({ ok: true, label: `Forschung <b>${esc(app.data.research[d.req].name)}</b>` });
    for (const r of ch) {
      const R = app.data.research[r];
      chain += R.cost;
      rows.push({ ok: false, label: `Forschung <b>${esc(R.name)}</b> <span class="hint">(${R.cost} Wissen${r === d.req ? '' : ', Vorstufe'})</span>` });
    }
  }
  const from = Object.entries(app.data.buildings).filter(([, o]) => o.upgrade === k).map(([, o]) => o.name);
  const place = [];
  if (d.shore) place.push('direkt am Wasser');
  if (d.nearWater) place.push(`höchstens ${d.nearWater} Felder von Fluss, See oder Sumpf`);
  if (d.nearRock) place.push(`höchstens ${d.nearRock} Felder von Hügeln, Bergen oder Felsen`);
  if (d.minEdu) place.push(`Arbeiter mit Bildung ab ${d.minEdu}`);
  if (d.workers && d.job) place.push(`${d.workers} × ${app.data.jobs?.[d.job]?.name ?? d.job}`);
  const locked = rows.some((r) => !r.ok);
  const researchMissing = rows.filter((r) => !r.ok && r.label.startsWith('Forschung')).length;
  return { rows, locked, discHow, from, place, near: need <= ci + 2 && researchMissing <= 2, rank: need * 10000 + chain };
}
function reqBox(q) {
  const rows = q.rows.length
    ? q.rows.map((r) => `<div class="rq${r.ok ? ' ok' : ''}"><span class="gi">${r.ok ? '✓' : '○'}</span><span>${r.label}</span></div>`).join('')
    : '<div class="rq ok"><span class="gi">✓</span><span>Keine Voraussetzungen, nur Rohstoffe</span></div>';
  const extra = [q.from.length ? `⤴ Auch als Ausbau von ${esc(q.from.join(', '))}` : '', q.place.length ? `📍 ${esc(q.place.join(' · '))}` : ''].filter(Boolean).map((x) => `<div class="rq info">${x}</div>`).join('');
  return `<div class="reqbox${q.locked ? ' lk' : ''}"><div class="rqh">${q.locked ? 'Benötigt' : 'Voraussetzungen'}</div>${rows}${extra}</div>${q.discHow}`;
}
function renderBuildMenu() {
  const B = app.data.buildings, R = app.data.resources;
  const stock = app.info?.stock ?? {};
  let types = Object.keys(B).filter((k) => B[k].buildable !== false && !k.includes(':'));
  const cats = app.data.categories ?? {};
  const q = Object.fromEntries(types.map((k) => [k, buildReqs(k)]));
  const nLocked = types.filter((k) => q[k].locked).length;
  const nNear = types.filter((k) => q[k].locked && q[k].near).length;
  const tabsHtml = [['alle', 'Alle'], ...Object.entries(cats)].map(([k, n]) => `<button data-cat="${k}" class="${k === buildCat ? 'on' : ''}">${n}</button>`).join('')
    + `<span class="bview">${[['jetzt', 'Baubar'], ['bald', `+ Nächste (${nNear})`], ['alle', `Ganzer Bauplan (${nLocked})`]].map(([k, n]) => `<button data-view="${k}" class="${k === buildView ? 'on' : ''}">${n}</button>`).join('')}</span>`;
  if ($('build-tabs').dataset.html !== tabsHtml) {
    $('build-tabs').dataset.html = tabsHtml;
    $('build-tabs').innerHTML = tabsHtml;
    $('build-tabs').querySelectorAll('button[data-cat]').forEach((b) => { b.onclick = () => { buildCat = b.dataset.cat; $('build-tabs').dataset.html = ''; renderBuildMenu(); }; });
    $('build-tabs').querySelectorAll('button[data-view]').forEach((b) => { b.onclick = () => { buildView = b.dataset.view; $('build-tabs').dataset.html = ''; renderBuildMenu(); }; });
  }
  if (buildCat !== 'alle') types = types.filter((k) => (B[k].cat ?? 'versorgung') === buildCat);
  const open = types.filter((k) => !q[k].locked);
  let lockedT = buildView === 'jetzt' ? [] : types.filter((k) => q[k].locked && (buildView === 'alle' || q[k].near));
  lockedT.sort((a, b) => q[a].rank - q[b].rank);
  if (types.some((k) => app.thumbs[k] == null)) ensureThumbs();
  const card = (k) => {
    const d = B[k];
    const lock = q[k].locked;
    let ok = !lock;
    const cost = Object.entries(d.cost).map(([r, v]) => {
      const miss = (stock[r] ?? 0) < v;
      if (miss && !d.line) ok = false;
      return `<span class="${miss && !lock ? 'miss' : ''}" title="${R[r].name}: ${stock[r] ?? 0} vorhanden">${resIcon(r)} ${v}</span>`;
    }).join('');
    const count = app.buildings.filter((b) => b.type === k && b.nat == null).length; // nur eigene, nicht die der Nachbarvölker
    const maxed = d.max && count >= d.max;
    if (maxed) ok = false;
    const prod = d.prod ? d.prod.slice(0, 1).map((r) => `${Object.entries(r.in).map(([x, v]) => `${v} ${resIcon(x)}`).join(' + ') || 'nichts'} → ${Object.entries(r.out).map(([x, v]) => `${v} ${resIcon(x)}`).join(' + ')}`).join('') : '';
    return `<button class="bcard${lock ? ' locked' : ''}" data-b="${k}"${ok ? '' : ' disabled'} title="${esc(d.desc)}">
      <img src="${app.thumbs[k] || 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'}" alt="">
      <span class="bn">${lock ? '🔒 ' : ''}${esc(d.name)}${count ? ` <span class="hint">(${count})</span>` : ''}</span>
      <span class="cost">${cost}</span>
      <span class="hint">${maxed ? `Höchstens ${d.max}× (erreicht)` : prod ? `${prod}` : d.line ? 'pro Feld · über mehrere Felder ziehen' : `Bauzeit ca. ${d.work} h`}${d.max && !maxed ? ` · höchstens ${d.max}×` : ''}</span>
      ${reqBox(q[k])}
      <span class="bd">${esc(d.desc)}</span>
    </button>`;
  };
  let html = open.map(card).join('') || '<p class="hint bsec">In dieser Kategorie ist noch nichts baubar.</p>';
  if (lockedT.length) html += `<h3 class="bsec">${buildView === 'alle' ? 'Noch gesperrt – ganzer Bauplan' : 'Als Nächstes freischaltbar'}</h3>` + lockedT.map(card).join('');
  else if (buildView === 'bald' && nLocked) html += '<p class="hint bsec">Gerade nichts kurz vor der Freischaltung. „Ganzer Bauplan“ zeigt alles, was später kommt.</p>';
  const list = $('build-list');
  if (list.dataset.html === html) return;
  const sc = $('buildmenu').scrollTop;
  list.dataset.html = html;
  list.innerHTML = html;
  $('buildmenu').scrollTop = sc;
  list.querySelectorAll('.bcard').forEach((b) => {
    b.onclick = () => { if (!b.disabled) startPlacing(b.dataset.b); };
  });
}

function startPlacing(type) {
  app.placing = type;
  $('buildmenu').hidden = true;
  app.renderer.setGhost(type);
  $('build-hint').textContent = placeHint(type);
  $('build-hint').hidden = false;
}
function placeHint(type) {
  const who = selPerson();
  const d = app.data.buildings[type];
  const how = d.line ? 'mit gedrückter Maustaste über mehrere Felder ziehen' : 'Platz nahe dem Lager anklicken';
  return `${d.name}: ${how} · baut: ${who?.player ? 'du' : who?.name ?? 'du'} · Rechtsklick/Esc bricht ab`;
}
function stopPlacing() {
  app.placing = null;
  app.renderer.setGhost(null);
  $('build-hint').hidden = true;
}
function ghostError(x, y) {
  if (!app.info) return 'Noch nicht bereit.';
  return placeError({ world: app.world, stage: app.meta?.stage, game: { buildings: app.buildings, camp: app.info.camp } }, x, y, app.placing);
}

// ---------- Überblick ----------
const ALLSTAGES = ['einzelperson', 'sippe', 'stamm', 'dorf', 'stadt', 'land', 'imperium', 'planetar', 'superintelligenz'];
const VSTAGES = ALLSTAGES.slice(2);
const STAGE_NAME = { einzelperson: 'Einzelperson', sippe: 'Sippe', stamm: 'Stamm', dorf: 'Dorf', stadt: 'Stadt', land: 'Land', imperium: 'Imperium', planetar: 'Planetare Zivilisation', superintelligenz: 'Superintelligenz' };
/** Weg durch alle Stufen, aktuelle markiert */
function stagePath(cur) {
  const ci = ALLSTAGES.indexOf(cur);
  return `<div class="spath">${ALLSTAGES.map((k, i) => `<span class="${i < ci ? 'done' : i === ci ? 'cur' : ''}">${STAGE_NAME[k]}</span>`).join('<i>›</i>')}</div>`;
}
const RSTAGES = ALLSTAGES.slice(3);
let ovTab = 'ziel';
function openOverview(tab) {
  if (tab) ovTab = tab;
  document.querySelectorAll('.ov-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.ov === ovTab));
  const hasEcon = !!app.data.economy;
  document.querySelector('.ov-tabs [data-ov=wirtschaft]').hidden = !hasEcon;
  document.querySelector('.ov-tabs [data-ov=gesellschaft]').hidden = !hasEcon;
  const si = ALLSTAGES.indexOf(app.meta?.stage);
  document.querySelector('.ov-tabs [data-ov=nachbarn]').hidden = !app.data.nations || (si < 3 && !app.info?.nat?.some(Boolean));
  document.querySelector('.ov-tabs [data-ov=land]').hidden = !app.data.provinces || si < 4;
  document.querySelector('.ov-tabs [data-ov=imperium]').hidden = !app.data.industry || si < 5;
  document.querySelector('.ov-tabs [data-ov=zukunft]').hidden = !app.data.endgame || (si < 6 && !app.info?.techs?.computer);
  if (document.querySelector(`.ov-tabs [data-ov=${ovTab}]`)?.hidden) { ovTab = 'ziel'; document.querySelectorAll('.ov-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.ov === ovTab)); }
  $('overview').hidden = false;
  $('sat-pop').hidden = true; $('attract-pop').hidden = true;
  renderOverview();
}
async function renderOverview() {
  app.ovAt = Date.now();
  const d = await request({ type: 'overview' });
  if (!d || $('overview').hidden) return;
  const body = $('ov-body');
  let html = '';
  if (ovTab === 'ziel') {
    const nextName = STAGE_NAME[d.nextKey];
    if (d.next) {
      html += `<p>Jetzige Stufe: <b>${STAGE_NAME[d.stage]}</b> · nächste Stufe: <b>${nextName}</b>. Das braucht ${d.stage === 'einzelperson' ? 'du' : 'ihr'}:</p><ul class="reqs">${d.next.map((r) => `<li><span class="${r.ok ? 'ok' : 'no'}">${r.ok ? '✓' : '○'}</span><span>${esc(r.label)}${r.have ? ` <span class="hint">(jetzt ${esc(r.have)})</span>` : ''}${r.how && !r.ok ? `<br><span class="hint">→ ${esc(r.how)}</span>` : ''}</span></li>`).join('')}</ul>`;
      html += stagePath(d.stage);
      html += d.stage === 'einzelperson'
        ? '<p class="hint">Tipp: Feuerstelle bauen, Holz und Nahrung sammeln, eine Laubhütte bauen. Je besser dein Lager versorgt ist, desto höher die Attraktivität. Ab dem Wert oben kommen Wanderer vorbei und bleiben, wenn genug zu essen da ist.</p>'
        : d.stage === 'sippe' ? '<p class="hint">Tipp: Teilt die Arbeit auf (Rechtsklick auf eine Person). Vorräte anlegen (Vorratsgrube, Trockengestell), genug Schlafplätze bauen und nachts das Feuer brennen lassen. Bleiben alle eine Weile gut versorgt, wird aus der Sippe ein Stamm.</p>'
        : d.stage === 'stamm'
        ? '<p class="hint">Tipp: Viel Nahrung sammeln führt zur Entdeckung des Ackerbaus. Dann Felder im Frühling anlegen und Leuten „Feldarbeit“ geben. Ernte ist nach gut einem Monat. Einen Versammlungsplatz bauen.</p>'
        : d.stage === 'dorf' ? '<p class="hint">Tipp: Eine Schreibstube bauen und Leute auf „Schreiben & Forschen“ setzen. Mit Wissen Schrift und Münzgeld erforschen, dann Marktplatz und Schule bauen.</p>'
        : d.stage === 'land' ? '<p class="hint">Tipp: Bronzeguss → Eisenverhüttung erforschen, dann Erzmine und Kohlemine (nahe Hügeln/Bergen) und Hochofen bauen. Danach Dampfmaschine (Fabrik) und Bankwesen (Zentralbank). Weitere Provinzen über Außenposten oder Vasallen (Überblick → Land).</p>'
        : d.stage === 'imperium' ? '<p class="hint">Tipp: Elektrizität → Transistor → Computer → Internet. Strom kommt aus dem Kohlekraftwerk (später Solarpark). Rechenzentren brauchen Chips aus der Chipfabrik, und dort arbeiten nur gut Gebildete: Druckerei und Universität bauen. Mehr Provinzen: Überblick → Land, Kolonien über den Hafen mit Navigation.</p>'
        : '<p class="hint">Tipp: Verwaltung erforschen und ein Rathaus bauen. Einen Verbündeten gewinnt ihr über Diplomatie (Gesandtenhaus, Handelsabkommen, dann Bündnis) oder einen Vasallen durch einen Sieg mit euren Kriegern (Kaserne). Überblick → Nachbarn.</p>';
    } else html += `<p>${d.stage === 'planetar' ? 'Ihr seid eine planetare Zivilisation. Das letzte Ziel ist die Superintelligenz: KI-Labor, Rechenzentren, Orbitalserver, und vor allem genug Sicherheitsforschung. Alles dazu unter <b>Zukunft</b>.' : d.stage === 'superintelligenz' ? 'Ihr habt das Spiel gewonnen: Eure Superintelligenz teilt eure Werte. Ihr könnt weiterspielen und eure Welt ausbauen.' : 'Hier siehst du, was für die nächste Stufe fehlt.'}</p>`;
    html += `<div class="kpis"><div class="kpi"><b>${app.info.members}</b><span>Menschen</span></div><div class="kpi"><b>${app.info.sat?.total ?? '–'}</b><span>Zufriedenheit</span></div><div class="kpi"><b>${app.info.foodDays}</b><span>Tage Nahrung</span></div><div class="kpi"><b>${d.harvests}</b><span>Ernten</span></div><div class="kpi"><b>${d.stats?.joined ?? 0}</b><span>zugezogen</span></div><div class="kpi"><b>${d.stats?.died ?? 0}</b><span>gestorben</span></div></div>`;
  } else if (ovTab === 'wissen') {
    html += '<h3>Entdeckungen <span class="hint">(durch Tun: wer oft etwas macht, entdeckt Neues)</span></h3><div class="ov-grid">';
    html += d.disc.map((t) => `<div class="tech${t.done ? ' done' : ''}${t.open ? '' : ' locked'}"><h4>${esc(t.name)}<span>${t.done ? '✓' : ''}</span></h4>
      <div>${esc(t.desc)}</div><div class="un">Neu: ${esc(t.unlocks)}</div>
      ${t.done ? '' : t.parts.map((p) => `<div class="hint">${esc(p.label)}: ${p.have} / ${p.need}</div><div class="bar"><i style="width:${Math.round(p.have / p.need * 100)}%"></i></div>`).join('')}</div>`).join('');
    html += '</div>';
    if (d.research.length) {
      html += `<h3 style="margin-top:14px">Forschung <span class="hint">(ab dem Dorf: Wissen aus der Schreibstube · ${d.wissen} Wissen übrig · ${d.scholars} forschen gerade · Bildung im Schnitt ${d.edu})</span></h3><div class="ov-grid">`;
      html += d.research.map((t) => `<div class="tech${t.done ? ' done' : ''}${t.cur ? ' cur' : ''}${t.avail ? '' : ' locked'}"><h4>${esc(t.name)}<span>${t.done ? '✓' : `${t.prog}/${t.cost}`}</span></h4>
        <div>${esc(t.desc)}</div><div class="un">Neu: ${esc(t.unlocks)}</div>
        ${t.done ? '' : `<div class="bar"><i style="width:${Math.round(t.prog / t.cost * 100)}%"></i></div>`}
        ${!t.avail ? `<div class="hint">Braucht: ${esc(t.needs.join(', '))}</div>` : ''}
        ${!t.done && t.avail && !t.cur && RSTAGES.includes(d.stage) ? `<button data-research="${t.key}">Erforschen</button>` : t.cur ? '<div class="hint">▶ wird erforscht</div>' : ''}</div>`).join('');
      html += '</div>';
      if (!RSTAGES.includes(d.stage)) html += '<p class="hint">Forschung beginnt mit dem Dorf (Schreibstube).</p>';
    }
  } else if (ovTab === 'wirtschaft') {
    const e = d.econ;
    if (!e) html += '<p>Noch keine Geldwirtschaft. Erforsche <b>Münzgeld</b> und baue einen <b>Marktplatz</b>. Bis dahin wird geteilt: alles kommt ins gemeinsame Lager.</p>';
    else {
      html += `<div class="kpis"><div class="kpi"><b>${COIN} ${e.treasury}</b><span>Staatskasse</span></div><div class="kpi"><b>${e.pool}</b><span>Händlerkasse (Markt)</span></div><div class="kpi"><b>${e.money}</b><span>Ersparnisse der Leute</span></div><div class="kpi"><b>${e.index}</b><span>Preisindex (100 = normal)</span></div><div class="kpi"><b>${e.gini}</b><span>Ungleichheit (Gini 0–1)</span></div></div>`;
      html += `<div class="taxrow"><span>Steuer</span><input type="range" id="in-tax" min="0" max="50" step="1" value="${e.tax}"><b id="tax-v">${e.tax} %</b></div>
        <p class="hint">Steuer wird auf jedes Einkommen fällig, auch auf Löhne, und füllt die Staatskasse. Daraus bekommen Bauleute, Heiler, Lehrer, Schreiber und Wachen ihren Lohn. Leere Kasse: diese arbeiten langsamer und sind unzufrieden. Hohe Steuer ärgert Handwerker und Elite.</p>`;
      if (e.hist?.length > 1) html += sparkline(e.hist);
      html += budgetHtml(d);
      html += `<h3>Güter und Preise</h3><table class="goods"><tr><th>Gut</th><th>Vorrat</th><th>Verbrauch/Tag</th><th>Preis</th><th>Grundpreis</th></tr>${e.goods.filter((x) => x.stock > 0 || x.use > 0).map((x) => {
        const r = x.price / x.base;
        return `<tr><td>${resIcon(x.k)} ${esc(x.name)}</td><td>${x.stock}</td><td>${x.use}</td><td class="${r > 1.15 ? 'up' : r < 0.87 ? 'down' : ''}">${x.price.toFixed(2)}</td><td>${x.base}</td></tr>`;
      }).join('')}</table><p class="hint">Preise steigen, wenn ein Gut knapp ist (wenig Vorrat, viel Verbrauch). Teure Güter locken mehr Leute in diese Arbeit.</p>`;
    }
  } else if (ovTab === 'gesellschaft') {
    const e = d.econ;
    if (!e) html += '<p>Schichten entstehen mit der Geldwirtschaft (Marktplatz).</p>';
    else {
      html += `<div class="cls head"><span></span><span>Schicht</span><span>Leute</span><span>Zufrieden</span><span>Taler ⌀</span><span>Bildung ⌀</span></div>`;
      html += Object.values(e.classes).map((c) => `<div class="cls"><span class="dot" style="background:${c.color}"></span><span>${esc(c.name)}</span><span>${c.n}</span><span>${c.mood ?? '–'}</span><span>${c.coins}</span><span>${c.edu}</span></div>`).join('');
      html += `<p class="hint">Die Schicht ergibt sich aus der Arbeit, die jemand meistens macht. Wer viel mehr Geld hat als die anderen, gehört zur Elite. Bauern leiden unter hoher Ungleichheit (Gini über 0,35), Handwerker unter Steuern über 20 %, Gelehrte wollen eine Bibliothek, die Elite gute Häuser.</p>
        <p class="hint">Die Kleidung der Figuren zeigt ihre Schicht.</p>`;
    }
  }
  else if (ovTab === 'nachbarn') html += nachbarnHtml(d);
  else if (ovTab === 'land') html += landHtml(d);
  else if (ovTab === 'imperium') html += impHtml(d.imp, d);
  else if (ovTab === 'zukunft') html += futHtml(d.fut);
  body.innerHTML = html;
  bindNationUi(body);
  bindFutureUi(body);
  body.querySelectorAll('[data-research]').forEach((b) => { b.onclick = () => { sendCmd({ type: 'research', tech: b.dataset.research }); setTimeout(renderOverview, 200); }; });
  const tax = $('in-tax');
  if (tax) {
    tax.oninput = () => { $('tax-v').textContent = tax.value + ' %'; };
    tax.onchange = () => { sendCmd({ type: 'tax', value: +tax.value }); };
    tax.onpointerdown = () => { app.ovAt = Date.now() + 60000; };
    tax.onpointerup = () => { app.ovAt = Date.now(); };
  }
}
function sparkline(hist) {
  const W = 600, H = 60;
  const xs = (i) => (i / (hist.length - 1)) * W;
  const mk = (key, color, max) => `<polyline fill="none" stroke="${color}" stroke-width="2" points="${hist.map((h, i) => `${xs(i).toFixed(1)},${(H - 4 - (h[key] / max) * (H - 8)).toFixed(1)}`).join(' ')}"/>`;
  const maxT = Math.max(10, ...hist.map((h) => h.t)), maxI = Math.max(150, ...hist.map((h) => h.i));
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${mk('t', '#e0b84a', maxT)}${mk('i', '#7fb0e0', maxI)}</svg><p class="hint" style="margin-top:-6px"><span style="color:#e0b84a">■</span> Staatskasse · <span style="color:#7fb0e0">■</span> Preisindex (letzte ${hist.length} Tage)</p>`;
}

// ---------- Ereignisse ----------
function onGameEvent(ev) {
  switch (ev.k) {
    case 'tip': showTip(ev.text); break;
    case 'toast': toast(ev.text); logEvent(ev.text, 'info'); break;
    case 'joined': toast(ev.text); logEvent(ev.text, 'good'); break;
    case 'rejected': case 'left': case 'collapse': toast(ev.text, true); logEvent(ev.text, 'bad'); if (ev.k === 'collapse') showTip(ev.text); break;
    case 'wanderer': case 'hunt': logEvent(ev.text, ev.k === 'hunt' ? 'good' : 'info'); if (ev.k === 'wanderer') toast(ev.text); break;
    case 'birth': case 'healed': case 'harvest': case 'fest': logEvent(ev.text, 'good'); if (ev.k !== 'harvest' && ev.k !== 'healed') toast(ev.text); break;
    case 'sick': logEvent(ev.text, 'bad'); break;
    case 'expedition': logEvent(ev.text, 'good'); showTip(ev.text); break;
    case 'danger': logEvent(ev.text, 'bad'); showTip(ev.text); break;
    case 'attack': logEvent(ev.text, 'bad'); toast(ev.text, true); break;
    case 'repelled': logEvent(ev.text, 'good'); toast(ev.text); break;
    case 'death': logEvent(ev.text, 'bad'); toast(ev.text, true); break;
    case 'contact': case 'war': case 'victory': case 'defeat': case 'peace': {
      logEvent(ev.text, ev.k === 'war' || ev.k === 'defeat' ? 'bad' : 'good');
      $('stage-title').textContent = { contact: 'Neue Nachbarn', war: 'Krieg!', victory: 'Sieg', defeat: 'Niederlage', peace: 'Vertrag' }[ev.k];
      $('stage-text').textContent = ev.text;
      $('stagebox').hidden = false;
      if (ev.k !== 'peace') setSpeed(0);
      if (app.provOn) refreshProvinces();
      break;
    }
    case 'discovery': {
      logEvent(ev.text, 'good');
      $('stage-title').textContent = ev.tech && app.data.research?.[ev.tech] ? 'Forschung abgeschlossen' : 'Entdeckung';
      $('stage-text').textContent = ev.text;
      $('stagebox').hidden = false;
      setSpeed(0);
      if (!$('buildmenu').hidden) renderBuildMenu();
      break;
    }
    case 'built': logEvent(ev.text, 'good'); toast(ev.text); if (app.selTile) showTile(app.selTile); if (app.provOn) refreshProvinces(); break;
    case 'stage': {
      logEvent(ev.text, 'good');
      $('stage-title').textContent = { stamm: 'Ein Stamm ist entstanden', dorf: 'Ein Dorf ist entstanden', stadt: 'Eine Stadt ist entstanden', sippe: 'Eine Sippe entsteht', land: 'Ein Land ist entstanden', imperium: 'Ein Imperium ist entstanden', planetar: 'Eine planetare Zivilisation', superintelligenz: 'Superintelligenz' }[ev.stage] ?? 'Neue Stufe';
      $('stage-text').textContent = ev.text;
      $('stagebox').hidden = false;
      setSpeed(0);
      saveCurrent('milestone', `${stageName(ev.stage)} erreicht – Jahr ${app.meta.time.year}`, null, true);
      break;
    }
    case 'wave': if (ev.text) logEvent(ev.text, 'good'); break;
    case 'launch': logEvent(ev.text, 'good'); toast(ev.text); break;
    case 'end': {
      logEvent(ev.text, ev.win ? 'good' : 'bad');
      $('stage-title').textContent = ev.win ? 'Gewonnen!' : 'Verloren';
      $('stage-text').textContent = ev.text + (ev.win ? ' Ihr könnt weiterspielen.' : ' Ihr könnt trotzdem weiterspielen oder einen Spielstand laden.');
      $('stagebox').hidden = false;
      setSpeed(0);
      saveCurrent('milestone', `${ev.win ? 'Sieg' : 'Niederlage'} – Jahr ${app.meta.time.year}`, null, true);
      sendCmd({ type: 'continue' });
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
  document.querySelectorAll('#saves .tabs button').forEach((b) => {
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

// Linke Spalte: Personenliste endet immer über dem Feld-Info (keine Überlappung)
function fitLeftColumn() {
  const pe = $('people'), ti = $('tileinfo');
  if (!pe || !ti) return;
  if (window.innerWidth <= 720) { pe.style.maxHeight = ''; ti.style.maxHeight = ''; return; }
  const top = 60, gap = 8, minPeople = 140;
  ti.style.maxHeight = Math.max(160, window.innerHeight - top - minPeople - gap - 12) + 'px';
  const tiH = ti.hidden ? 0 : ti.getBoundingClientRect().height;
  pe.style.maxHeight = Math.max(minPeople, window.innerHeight - top - tiH - 12 - gap) + 'px';
}
if (window.ResizeObserver) new ResizeObserver(fitLeftColumn).observe($('tileinfo'));
window.addEventListener('resize', fitLeftColumn);

// Für Tests in der Browser-Konsole
window.ascendia = app;

// ---------- Nachbarn (Phase 4) ----------
const REL_CLS = { peace: 'neutral', pact: 'good', ally: 'good', war: 'bad', vassal: 'good', annexed: 'good' };
function resList(list) { return list.map((k) => `${resIcon(k)} ${esc(app.data.resources[k]?.name ?? k)}`).join(', '); }
function amt(k, n) { return `${n} ${resIcon(k)}`; }
function nachbarnHtml(d) {
  const N = d.nations;
  let html = '';
  if (!N) return '<p>Nachbarvölker gibt es in dieser Version noch nicht.</p>';
  if (N.raids.length) html += `<p class="warnline">⚔ Krieger ${esc(N.raids.join(', '))} sind auf dem Weg zu euch!</p>`;
  if (!N.list.length) {
    html += `<p>Ihr kennt noch keine anderen Völker. Irgendwo auf der Karte leben ${N.unknown} Völker in eigenen Dörfern.</p><p class="hint">So findet ihr sie: jemanden auf die Arbeit <b>Erkunden</b> stellen, ab der Stadt ein Schiff vom Hafen losschicken. Ab dem Dorf kommen ihre Boten auch von selbst zu euch.</p>`;
  } else {
    if (N.unknown) html += `<p class="hint">${N.unknown} weitere${N.unknown === 1 ? 's Volk ist' : ' Völker sind'} noch unbekannt.</p>`;
    html += N.list.map((n) => nationCard(n, N, d)).join('');
  }
  const A = N.army;
  html += `<h3 style="margin-top:14px">Heer und Verteidigung</h3>
    <div class="kpis"><div class="kpi"><b>${A.n} / ${A.slots}</b><span>Krieger (Kasernenplätze)</span></div><div class="kpi"><b>${A.power}</b><span>Kampfkraft${A.horse ? ' (mit Pferden)' : ''}</span></div><div class="kpi"><b>${A.defense}</b><span>Verteidigung am Lager</span></div><div class="kpi"><b>${A.allies}</b><span>Hilfe von Verbündeten</span></div><div class="kpi"><b>${(A.wage * A.n).toFixed(1)}</b><span>Sold pro Tag (Taler)</span></div></div>
    <div class="actions"><button data-recruit="1"${A.slots && A.n < A.slots ? '' : ' disabled'}>＋ Krieger anwerben</button><button data-recruit="-1"${A.n ? '' : ' disabled'}>− Krieger entlassen</button>${A.campaign ? `<span class="hint">⚔ Feldzug gegen ${esc(A.campaign)} läuft</span>` : ''}</div>
    <p class="hint">Krieger brauchen eine <b>Kaserne</b> (Forschung Bronzeguss, 8 Plätze je Kaserne). Sie üben am Lager, verteidigen es und bekommen Sold aus der Staatskasse. Verteidigung = Feuer + Mauern + Wachen + Krieger + viele Leute. Pferdezucht gibt +40 % Kampfkraft.</p>`;
  return html;
}
function nationCard(n, N, d) {
  const relC = REL_CLS[n.rel] ?? 'neutral';
  const can = N.canDiplo;
  const btn = (act, label, ok, title) => `<button data-nat="${n.i}" data-act="${act}"${ok ? '' : ' disabled'}${title ? ` title="${esc(title)}"` : ''}>${label}</button>`;
  const acts = [];
  if (n.rel === 'war') {
    acts.push(btn('attack', `⚔ Angreifen <span class="hint">(eure ${N.army.power} gegen ca. ${n.def})</span>`, !n.atkWhy, n.atkWhy ?? 'Schickt alle Krieger, die zuhause sind'));
    acts.push(btn('peace', '🕊 Frieden anbieten', true));
  } else if (n.rel !== 'annexed') {
    acts.push(btn('gift', '🎁 Geschenk', n.giftReady, `10 ${n.likes.join(' oder ')}: Beziehung steigt`));
    if (n.rel === 'peace') acts.push(btn('pact', '📜 Handelsabkommen', can && n.att >= 15, can ? 'ab Beziehung 15' : 'braucht Diplomatie und ein Gesandtenhaus'));
    if (n.rel === 'pact') acts.push(btn('ally', '🤝 Bündnis', n.att >= 45, 'ab Beziehung 45'));
    if (n.rel === 'vassal' && d.land?.land) acts.push(btn('annex', '🏛 Eingliedern', d.land.rathaus, 'braucht ein Rathaus'));
    if (n.rel !== 'vassal') acts.push(btn('war', '⚔ Krieg erklären', true));
  }
  acts.push(`<button data-goto="${n.x},${n.y}">📍 Zeigen</button>`);
  const offers = n.offers.length && n.rel !== 'annexed' ? `<div class="offers"><span class="hint">Handel (noch ${n.trades}× heute):</span>${n.offers.map((o, k) => `<button data-nat="${n.i}" data-act="trade" data-i="${k}"${n.trades > 0 ? '' : ' disabled'}>${amt(o.give, o.gn)} → ${amt(o.get, o.qn)}</button>`).join('')}</div>` : '';
  return `<div class="nation" style="border-left-color:${n.color}">
    <h4><span class="dot" style="background:${n.color}"></span>${esc(n.name)} <span class="rel ${relC}">${esc(n.relName)}</span></h4>
    <div class="hint">${esc(n.pers)} · im ${esc(n.dir)}, ${n.dist} Felder${n.reach ? '' : ' (übers Meer)'} · ${n.pop} Menschen · ${n.army} Krieger · Beziehung ${n.att}</div>
    <div class="bar att"><i style="width:${Math.round((n.att + 100) / 2)}%;background:${n.att >= 15 ? 'var(--good)' : n.att >= -20 ? 'var(--accent)' : 'var(--bad)'}"></i></div>
    <div class="hint">Mögen: ${resList(n.likes)} · Haben: ${resList(n.has)}</div>
    <div class="actions">${acts.join('')}</div>${n.atkWhy ? `<p class="warnline" style="margin:4px 0">⚠ ${esc(n.atkWhy)}</p>` : ''}${offers}</div>`;
}

// ---------- Land (Phase 5) ----------
const BUD = { steuern: 'Steuern', provinzen: 'Provinzen', tribut: 'Tribut der Vasallen', handel: 'Handel und Zölle', lohn: 'Löhne (ältere Tage, nicht aufgeteilt)', lohn_bau: 'Löhne Bauleute', lohn_lehre: 'Löhne Lehrer', lohn_forschung: 'Löhne Schreiber und Forscher', lohn_heil: 'Löhne Heiler', lohn_wache: 'Löhne Wachen', sold: 'Sold der Krieger', gesetze: 'Kosten der Gesetze', zinsen: 'Zinsen auf Schulden', 'geld gedruckt': 'Gedrucktes Geld', weltmarkt: 'Weltmarkt' };
/** Staatshaushalt: Einnahmen und Ausgaben je Posten (Überblick → Wirtschaft und → Land) */
function budgetHtml(d) {
  const L = d.land;
  if (!d.econ || !L) return '';
  let html = '';
  const keys = [...new Set([...Object.keys(BUD), ...Object.keys(L.bud.today), ...Object.keys(L.bud.avg)])];
  const rows = keys.map((k) => ({ k, t: L.bud.today[k] ?? 0, a: L.bud.avg[k] ?? 0 })).filter((r) => r.t || r.a);
  const sumA = rows.reduce((a, r) => a + r.a, 0);
  html += `<h3>Staatshaushalt <span class="hint">(Staatskasse ${d.econ.treasury} ${COIN})</span></h3><table class="goods"><tr><th>Posten</th><th>heute bisher</th><th>Ø pro Tag (${L.bud.days} Tage)</th></tr>${rows.map((r) => `<tr><td>${BUD[r.k] ?? esc(r.k)}</td><td class="${r.t < 0 ? 'up' : 'down'}">${r.t.toFixed(1)}</td><td class="${r.a < 0 ? 'up' : 'down'}">${r.a.toFixed(1)}</td></tr>`).join('')}<tr><td><b>Saldo</b></td><td></td><td class="${sumA < 0 ? 'up' : 'down'}"><b>${sumA.toFixed(1)}</b></td></tr></table>`;
  if (!rows.length) html += '<p class="hint">Der Haushalt wird ab jetzt täglich aufgezeichnet.</p>';
  return html;
}
function landHtml(d) {
  const L = d.land;
  if (!L) return '<p>Provinzen gibt es in dieser Version noch nicht.</p>';
  let html = '';
  if (!L.land) html += `<p>Die Stufe <b>Land</b> kommt nach der Stadt (siehe „Nächste Stufe“). Dann könnt ihr Außenposten gründen, Gesetze erlassen und Steuern je Schicht festlegen. Die Provinzen siehst du schon jetzt mit der Taste <b>P</b>.</p>`;
  html += `<div class="actions"><button data-prov="1">${app.provOn ? '🗺 Provinzkarte ausblenden' : '🗺 Provinzkarte zeigen'} <span class="hint">(P)</span></button></div>`;
  // Haushalt
  if (d.econ) {
    html += budgetHtml(d);
    // Steuern je Schicht
    if (L.land) {
      const cls = d.econ.classes;
      html += `<h3>Steuer je Schicht</h3>${Object.entries(cls).map(([k, c]) => { const v = L.taxCls[k] ?? L.tax; return `<div class="taxrow"><span><span class="dot" style="background:${c.color}"></span> ${esc(c.name)} <span class="hint">(${c.n}, Stimmung ${c.mood ?? '–'})</span></span><input type="range" min="0" max="60" step="1" value="${v}" data-taxcls="${k}"><b>${v} %</b></div>`; }).join('')}
        <p class="hint">Bauern werden ab 25 % unruhig, Handwerker ab 20 %, Elite ab 25 %, Gelehrte ab 25 %.</p>`;
    }
  }
  // Gesetze
  const laws = app.data.laws ?? {};
  html += `<h3>Gesetze${L.land ? '' : ' <span class="hint">(ab der Stufe Land)</span>'}</h3><div class="ov-grid">${Object.entries(laws).filter(([k]) => k !== '_info').map(([k, l]) => `<div class="tech${L.laws[k] ? ' done' : ''}"><h4>${esc(l.name)}<span>${L.laws[k] ? '✓' : ''}</span></h4><div>${esc(l.desc)}</div><div class="un">${esc(l.fx)}</div><button data-law="${k}" data-on="${L.laws[k] ? 0 : 1}"${L.land ? '' : ' disabled'}>${L.laws[k] ? 'Abschaffen' : 'Einführen'}</button></div>`).join('')}</div>`;
  // Provinzen
  const cost = Object.entries(L.colonyCost).map(([k, v]) => amt(k, v)).join(' ');
  html += `<h3 style="margin-top:14px">Provinzen</h3><table class="goods"><tr><th>Provinz</th><th>gehört</th><th>Felder</th><th>Siedler</th><th>bringt</th><th></th></tr>${L.provs.map((p) => `<tr><td>${p.known ? esc(p.n) : '<span class="hint">unerforscht</span>'}</td><td>${esc(p.owner)}</td><td>${p.size}</td><td>${p.o === 'P' && p.k ? p.pop : ''}</td><td>${p.known ? resIcon(p.good) : ''}</td><td>${p.o == null && p.known && L.land ? `<button data-colony="${p.k}"${L.rathaus ? '' : ' disabled'}>Außenposten</button>` : ''}<button data-goto="${p.x},${p.y}">📍</button></td></tr>`).join('')}</table>
    <p class="hint">Außenposten kosten ${cost} und ${L.colonists} Siedler aus eurer Stadt. Jede eigene Provinz bringt täglich Taler und Waren und wächst mit der Zeit. Vasallen könnt ihr ab der Stufe Land eingliedern (Überblick → Nachbarn).</p>`;
  return html;
}
function bindNationUi(body) {
  const again = () => setTimeout(renderOverview, 250);
  body.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => { sendCmd({ type: 'nation', nat: +b.dataset.nat, act: b.dataset.act, i: b.dataset.i != null ? +b.dataset.i : undefined }); again(); }; });
  body.querySelectorAll('[data-recruit]').forEach((b) => { b.onclick = () => { sendCmd({ type: 'recruit', n: +b.dataset.recruit }); again(); }; });
  body.querySelectorAll('[data-goto]').forEach((b) => { b.onclick = () => { const [x, y] = b.dataset.goto.split(',').map(Number); $('overview').hidden = true; app.renderer.centerOn(x, y); }; });
  body.querySelectorAll('[data-law]').forEach((b) => { b.onclick = () => { sendCmd({ type: 'law', key: b.dataset.law, on: b.dataset.on === '1' }); again(); }; });
  body.querySelectorAll('[data-colony]').forEach((b) => { b.onclick = () => { sendCmd({ type: 'colony', prov: +b.dataset.colony }); again(); }; });
  body.querySelectorAll('[data-prov]').forEach((b) => { b.onclick = () => { toggleProvinces(); again(); }; });
  body.querySelectorAll('[data-taxcls]').forEach((inp) => {
    inp.oninput = () => { inp.nextElementSibling.textContent = inp.value + ' %'; };
    inp.onchange = () => { sendCmd({ type: 'taxCls', cls: inp.dataset.taxcls, value: +inp.value }); };
    inp.onpointerdown = () => { app.ovAt = Date.now() + 60000; };
    inp.onpointerup = () => { app.ovAt = Date.now(); };
  });
}
// ---------- Imperium & Zukunft ----------
function line(hist, key, color, max, W = 600, H = 60) {
  if (!hist || hist.length < 2) return '';
  const xs = (i) => (i / (hist.length - 1)) * W;
  return `<polyline fill="none" stroke="${color}" stroke-width="2" points="${hist.map((h, i) => `${xs(i).toFixed(1)},${(H - 4 - Math.min(1, (h[key] ?? 0) / max) * (H - 8)).toFixed(1)}`).join(' ')}"/>`;
}
function bar2(v, cls = '') { return `<div class="bar"><i class="${cls}" style="width:${Math.max(0, Math.min(100, v))}%"></i></div>`; }
function impHtml(m, d) {
  if (!m) return '<p>Diese Seite öffnet sich mit dem Imperium.</p>';
  let html = '';
  // Zentralbank
  html += '<h3>🏛 Zentralbank</h3>';
  if (!m.cb) html += `<p>${m.bank ? 'Die Zentralbank arbeitet, sobald es eine Geldwirtschaft (Marktplatz) gibt.' : 'Noch keine Zentralbank. Erforscht <b>Bankwesen</b> und baut sie. Dann steuert ihr Geldmenge und Leitzins.'}</p>`;
  else {
    const c = m.cb;
    html += `<div class="kpis"><div class="kpi"><b class="${c.infl > 10 ? 'neg' : ''}">${c.infl.toFixed(1)} %</b><span>Inflation pro Jahr</span></div><div class="kpi"><b>${c.rate} %</b><span>Leitzins</span></div><div class="kpi"><b>×${c.level.toFixed(2)}</b><span>Preisniveau</span></div><div class="kpi"><b>${COIN} ${m.treasury}</b><span>Staatskasse</span></div><div class="kpi"><b>${c.press}</b><span>gedruckt (wirkt noch)</span></div></div>`;
    if (c.hyper) html += '<p class="warn">⚠ Hyperinflation! Das Geld ist fast nichts mehr wert. Leitzins hoch, nichts mehr drucken, oder eine Währungsreform.</p>';
    html += `<div class="taxrow"><span>Leitzins</span><input type="range" id="in-rate" min="0" max="15" step="0.5" value="${c.rate}"><b id="rate-v">${c.rate} %</b></div>
      <div class="actions"><button data-cb="print" data-amt="50">🖨 50 Taler drucken</button><button data-cb="print" data-amt="200">🖨 200 Taler drucken</button><button data-cb="reform"${c.infl < 15 ? ' disabled title="erst ab 15 % Inflation"' : ''}>Währungsreform</button></div>
      <p class="hint">Gedrucktes Geld füllt sofort die Staatskasse, treibt aber in den nächsten Tagen die Inflation. Ein hoher Leitzins bremst die Inflation, macht Schulden teurer und die Wirtschaft langsamer. Ein sehr niedriger Leitzins über lange Zeit bläht eine Blase auf, die platzen kann. Ziel: etwa 2 % Inflation.</p>`;
    if (c.hist?.length > 1) html += `<svg class="spark" viewBox="0 0 600 60" preserveAspectRatio="none">${line(c.hist, 'i', '#e07a5a', Math.max(20, ...c.hist.map((h) => h.i)))}${line(c.hist, 'r', '#7fb0e0', 15)}</svg><p class="hint" style="margin-top:-6px"><span style="color:#e07a5a">■</span> Inflation · <span style="color:#7fb0e0">■</span> Leitzins (letzte ${c.hist.length} Tage)</p>`;
  }
  // Weltmarkt
  const w = m.wm;
  html += '<h3>🚂 Weltmarkt</h3>';
  if (!w.open) html += '<p>Der Weltmarkt öffnet mit einem <b>Bahnhof</b> (Forschung Eisenbahn) oder mit dem <b>Hafen</b> und der Forschung Navigation.</p>';
  else if (!d.econ) html += '<p>Handel braucht Geld: erst Marktplatz und Münzgeld.</p>';
  else {
    html += `<p>Heute ${w.trades} von ${w.max} Ladungen gehandelt · eine Ladung = ${w.lot} Stück · Spanne ${Math.round(w.margin * 100)} %${w.crisis ? ' · <b class="neg">Ölkrise: Öl und Treibstoff teuer!</b>' : ''}</p>`;
    html += `<table class="goods"><tr><th>Gut</th><th>Vorrat</th><th>Inland</th><th>Weltpreis</th><th></th></tr>${w.goods.map((x) => {
      const buy = (x.world * (1 + w.margin) * w.lot).toFixed(0), sell = (x.world * (1 - w.margin) * w.lot).toFixed(0);
      const cheaper = x.world < x.home * 0.9, dearer = x.world > x.home * 1.1;
      return `<tr><td>${resIcon(x.k)} ${esc(x.name)}</td><td>${x.stock}</td><td>${x.home.toFixed(2)}</td><td class="${dearer ? 'up' : cheaper ? 'down' : ''}">${x.world.toFixed(2)}</td><td class="nowrap"><button data-wm="buy" data-res="${x.k}" title="${w.lot} kaufen für ${buy} Taler"${w.trades >= w.max || m.treasury < +buy ? ' disabled' : ''}>Kaufen ${buy}</button> <button data-wm="sell" data-res="${x.k}" title="${w.lot} verkaufen für ${sell} Taler"${w.trades >= w.max || x.stock < w.lot ? ' disabled' : ''}>Verkaufen ${sell}</button></td></tr>`;
    }).join('')}</table><p class="hint">Bezahlt wird aus der Staatskasse. Grün: im Ausland billiger als bei euch (gut zum Kaufen). Rot: im Ausland teurer (gut zum Verkaufen). Jeder Bahnhof erlaubt 6 Ladungen pro Tag, ein Hafen mit Navigation 3.</p>`;
  }
  // Umwelt
  const e = m.env;
  html += '<h3>🌍 Umwelt und Klima</h3>';
  html += `<div class="kpis"><div class="kpi"><b>${e.co2}</b><span>CO₂ in der Luft</span></div><div class="kpi"><b class="${e.temp > 1.5 ? 'neg' : ''}">+${e.temp.toFixed(2)} °C</b><span>Erwärmung</span></div><div class="kpi"><b class="${e.smog > 0.4 ? 'neg' : ''}">${Math.round(e.smog * 100)} %</b><span>Smog</span></div><div class="kpi"><b>${e.trees}</b><span>Bäume</span></div><div class="kpi"><b>${e.foerster}</b><span>Förster</span></div></div>`;
  if (e.hist?.length > 1) html += `<svg class="spark" viewBox="0 0 600 60" preserveAspectRatio="none">${line(e.hist, 'c', '#9a9a9a', Math.max(200, ...e.hist.map((h) => h.c)))}${line(e.hist, 'e', '#e07a5a', Math.max(10, ...e.hist.map((h) => h.e)))}</svg><p class="hint" style="margin-top:-6px"><span style="color:#9a9a9a">■</span> CO₂ gesamt · <span style="color:#e07a5a">■</span> Ausstoß pro Tag</p>`;
  html += `<p class="hint">Hochofen, Fabrik, Kraftwerk, Köhlerei und Raffinerie stoßen CO₂ aus. Bäume binden es (Försterhaus pflanzt neue). Ab +1 °C kommen öfter Dürren und Stürme, Smog macht krank und senkt die Zufriedenheit. ${e.filter ? '✓ Filter aktiv: −40 % Ausstoß.' : 'Forschung <b>Umweltschutz</b> bringt Filter (−40 %), <b>Erneuerbare Energie</b> den Solarpark.'}</p>`;
  // Energie & Kolonien
  const en = m.energy;
  html += `<h3>⚡ Strom und Kolonien</h3><div class="kpis"><div class="kpi"><b>${en.stock}</b><span>Strom auf Vorrat</span></div><div class="kpi"><b>${en.plants}</b><span>Kohlekraftwerke</span></div><div class="kpi"><b>${en.solar}</b><span>Solarparks</span></div><div class="kpi"><b>${en.fusion}</b><span>Fusionsreaktoren</span></div><div class="kpi"><b>${m.provinces}</b><span>Provinzen</span></div><div class="kpi"><b>${m.colonies}</b><span>Kolonien</span></div></div>`;
  html += `<p class="hint">${m.navigation ? 'Kolonien sind Provinzen auf einer anderen Insel oder einem anderen Kontinent. Gründet sie wie Außenposten (Überblick → Land). Sie liefern Kolonialwaren 🌶️, die den Wohlstand heben.' : 'Mit der Forschung <b>Navigation</b> könnt ihr Kolonien in Übersee gründen. Sie bringen Kolonialwaren 🌶️.'}</p>`;
  return html;
}
function futHtml(f) {
  if (!f) return '<p>Die Zukunft beginnt mit dem Computer.</p>';
  let html = '';
  if (f.end) html += `<div class="endbox ${f.end.win ? 'win' : 'lose'}"><b>${f.end.win ? '🌟 Gewonnen' : '☠ Verloren'}</b><p>${esc(f.end.text)}</p></div>`;
  html += `<h3>🧠 Superintelligenz</h3>
    <div class="arow"><span>KI-Fortschritt</span>${bar2(f.prog)}<span class="v">${Math.floor(f.prog)} %</span></div>
    <div class="arow"><span>Sicherheit (Alignment)</span>${bar2(f.align, f.align >= f.safe ? '' : f.align >= f.risky ? 'mid' : 'low')}<span class="v">${Math.floor(f.align)} %</span></div>
    <div class="taxrow"><span>Anteil Sicherheitsforschung</span><input type="range" id="in-share" min="0" max="100" step="5" value="${f.share}"><b id="share-v">${f.share} %</b></div>
    <p class="hint">${f.labs ? `${f.labs} KI-Labor${f.labs > 1 ? 'e' : ''}. ` : 'Noch kein KI-Labor (Forschung Maschinelles Lernen). '}Die Forscher im KI-Labor teilen ihre Zeit zwischen Fähigkeiten und Sicherheit. Mehr Sicherheit heißt langsamer, aber ab ${f.safe} % ist der Start sicher, unter ${f.risky} % fast immer tödlich. Läuft der Fortschritt der Sicherheit mehr als 25 Punkte davon, gibt es KI-Zwischenfälle.</p>`;
  html += `<h3>🚀 Rechenleistung und Raumfahrt</h3><div class="kpis"><div class="kpi"><b>${f.compute}</b><span>Rechenleistung</span></div><div class="kpi"><b>${f.dc}</b><span>Rechenzentren laufen</span></div><div class="kpi"><b>${f.servers}</b><span>Orbitalserver</span></div><div class="kpi"><b>${f.flying ? `${f.flightLeft} h` : '–'}</b><span>Rakete unterwegs</span></div></div>`;
  const cost = Object.entries(f.rocket).map(([k, v]) => amt(k, v)).join(' ');
  html += `<div class="actions"><button data-fut="launch"${!f.pad || !f.srvTech || f.flying || f.end ? ' disabled' : ''}>🚀 Rakete mit Orbitalserver starten</button> <span class="hint">kostet ${cost}</span></div>
    <p class="hint">${!f.pad ? 'Braucht einen Raumhafen (Forschung Raketen). ' : ''}${!f.srvTech ? 'Braucht die Forschung Weltraumserver. ' : ''}Rechenzentren brauchen 3 Strom pro Stunde. Jeder Orbitalserver bringt viel Rechenleistung, ganz ohne Strom von euch.</p>`;
  html += '<h3>🏁 Wettrennen</h3>';
  if (!f.rivalOn) html += `<p class="hint">${f.planetar ? 'Noch forscht kein anderes Volk an einer Superintelligenz.' : 'Ab der planetaren Zivilisation beginnt ein anderes Volk ebenfalls mit einer KI. Dann wird es ein Wettrennen.'}</p>`;
  else {
    html += `<div class="arow"><span>${esc(f.rivalName ?? 'Rivale')}</span>${bar2(f.rival, 'low')}<span class="v">${Math.floor(f.rival)} %</span></div>
      <p class="hint">Erreicht der Rivale 100 %, startet er seine KI zuerst.${f.contained ? ' Einmal habt ihr sie schon eingedämmt, das geht nicht noch einmal.' : ' Mit Sicherheit ab 60 % und Fortschritt ab 40 % könnt ihr sie einmal eindämmen.'}</p>`;
    if (f.treaties.length) html += `<p>KI-Abkommen mit: ${f.treaties.map(esc).join(', ')}</p>`;
    if (f.treatyCands.length) html += `<div class="actions">${f.treatyCands.map((n) => `<button data-treaty="${n.i}">🤝 KI-Abkommen mit ${esc(n.name)} (60 ${COIN})</button>`).join('')}</div><p class="hint">Jedes Abkommen bremst den Rivalen um 40 %. Möglich mit Völkern, mit denen ihr ein Handelsabkommen oder Bündnis habt.</p>`;
  }
  html += `<h3>✨ Start der Superintelligenz</h3><ul class="reqs">${f.req.map((r) => `<li><span class="${r.ok ? 'ok' : 'no'}">${r.ok ? '✓' : '○'}</span>${esc(r.label)} <span class="hint">(jetzt ${esc(r.have)})</span></li>`).join('')}
    <li><span class="${f.align >= f.safe ? 'ok' : 'no'}">${f.align >= f.safe ? '✓' : '!'}</span>Sicherheit ${f.safe} % empfohlen <span class="hint">(jetzt ${Math.floor(f.align)} %)</span></li></ul>
    <div class="actions"><button data-fut="start" class="primary"${!f.req.every((r) => r.ok) || f.end ? ' disabled' : ''}>Superintelligenz starten</button></div>
    <p class="hint">Der Start entscheidet das Spiel. Mit genug Sicherheit gewinnt ihr. Mit zu wenig übernimmt die KI eure Welt.</p>`;
  return html;
}
function bindFutureUi(body) {
  const again = () => setTimeout(renderOverview, 250);
  const hold = (inp) => { inp.onpointerdown = () => { app.ovAt = Date.now() + 60000; }; inp.onpointerup = () => { app.ovAt = Date.now(); }; };
  body.querySelectorAll('[data-cb]').forEach((b) => { b.onclick = () => { sendCmd(b.dataset.cb === 'print' ? { type: 'cbPrint', amt: +b.dataset.amt } : { type: 'cbReform' }); again(); }; });
  body.querySelectorAll('[data-wm]').forEach((b) => { b.onclick = () => { sendCmd({ type: b.dataset.wm === 'buy' ? 'wmBuy' : 'wmSell', res: b.dataset.res }); again(); }; });
  body.querySelectorAll('[data-treaty]').forEach((b) => { b.onclick = () => { sendCmd({ type: 'aiTreaty', nat: +b.dataset.treaty }); again(); }; });
  body.querySelectorAll('[data-fut]').forEach((b) => { b.onclick = () => { sendCmd({ type: b.dataset.fut === 'launch' ? 'launch' : 'aiStart' }); again(); }; });
  const rate = $('in-rate');
  if (rate) { rate.oninput = () => { $('rate-v').textContent = rate.value + ' %'; }; rate.onchange = () => sendCmd({ type: 'cbRate', rate: +rate.value }); hold(rate); }
  const sh = $('in-share');
  if (sh) { sh.oninput = () => { $('share-v').textContent = sh.value + ' %'; }; sh.onchange = () => sendCmd({ type: 'aiShare', share: +sh.value }); hold(sh); }
}
function toggleProvinces() {
  app.provOn = !app.provOn;
  if (app.provOn) refreshProvinces(); else app.renderer.setProvinces(null);
  toast(app.provOn ? 'Provinzkarte an (P zum Ausblenden)' : 'Provinzkarte aus');
}
async function refreshProvinces() {
  app.provAt = performance.now();
  const d = await request({ type: 'provinces' });
  if (app.provOn && d) app.renderer.setProvinces(d);
}

/** Welle des Fortschritts starten, sobald das Stufen-Fenster zu ist: Kamera aufs Lager, etwas herauszoomen */
function releaseWave() {
  const w = app.renderer.wave;
  if (!w) return;
  app.renderer.centerOn(w.x, w.y);
  updateMiniView();
  w.hold = false;
}
