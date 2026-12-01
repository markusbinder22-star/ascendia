// Oberfläche: verbindet Simulation (Worker), Grafik (Renderer) und Speichern.

import { IsoRenderer, drawMinimap } from './renderer.js';
import { serialize, deserialize, seasonOf, stageName, GAME_VERSION, DAYS_PER_YEAR } from './state.js';
import * as store from './storage.js';
import { randomSeedText } from './rng.js';
import { FLAG_RIVER, heightToMeters } from './worldgen.js';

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

  try {
    app.renderer = new IsoRenderer($('game'), app.biomes, { quality: getQuality() });
  } catch (e) {
    throw new Error('WebGL ist in diesem Browser nicht verfügbar. Bitte Chrome, Edge oder Firefox aktuell verwenden (Hardware-Beschleunigung an).');
  }
  app.renderer.onHover = (t) => { if (!app.renderer.selected) showTile(t); };
  app.renderer.onSelect = (t) => showTile(t);
  app.renderer.onCameraChange = updateMiniView;

  app.worker = new Worker(new URL('./sim.worker.js', import.meta.url), { type: 'module' });
  app.worker.onmessage = onWorkerMessage;
  app.worker.onerror = (e) => fatal(new Error('Simulation abgestürzt: ' + (e.message || 'unbekannter Fehler')));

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
      else { app.renderer.setZoom(0.8, null, true); app.renderer.centerOn(m.world.start.x, m.world.start.y); }
      app.pendingUi = null;
      showHud(true);
      closeModals();
      showTile(null);
      setSpeedUi(0);
      updateHud();
      checkPerformance();
      if (app.pendingMilestone) {
        app.pendingMilestone = false;
        saveCurrent('milestone', `Neue Welt „${m.meta.seedText}“ – ${stageName(m.meta.stage)}`);
      }
      $('loading').hidden = true;
      break;
    }
    case 'time':
      app.meta = m.meta;
      updateHud();
      break;
    case 'yearEnd':
      app.meta = m.meta;
      updateHud();
      saveCurrent('auto', `Autosave Jahr ${m.meta.time.year}`, null, true);
      if (m.meta.time.year % 5 === 0) maybeRemindExport();
      break;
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
  app.worker.postMessage({ type: 'newWorld', seedText: seed, sizeKey: $('in-size').value });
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
      if (!$('saves').hidden) closeSaves();
      else if (!$('menu').hidden && app.world) closeModals();
      else if (app.renderer.selected) { app.renderer.selected = null; app.renderer._drawOverlay(); showTile(null); }
      return;
    }
    if (e.key === 'F5') { e.preventDefault(); if (app.world) quickSave(); return; }
    if (e.key === 'F9') { e.preventDefault(); openSaves(); return; }
    if (!inGame) return;
    if (e.key === ' ') { e.preventDefault(); setSpeed(app.speed > 0 ? 0 : app.lastSpeed); }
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
  document.querySelectorAll('.speed button').forEach((b) => b.classList.toggle('on', +b.dataset.speed === s));
}

function updateHud() {
  const m = app.meta;
  if (!m) return;
  $('ui-stage').textContent = stageName(m.stage);
  $('ui-year').textContent = m.time.year;
  $('ui-season').textContent = `${seasonOf(m.time.day)} · Tag ${(m.time.day % 30) + 1}`;
  $('ui-season').title = `Tag ${m.time.day + 1} von ${DAYS_PER_YEAR}`;
}

function showHud(on) {
  for (const id of ['topbar', 'tileinfo', 'minimap-wrap', 'help']) $(id).hidden = !on;
}

function showTile(t) {
  const el = $('tileinfo');
  if (!t || !app.world) {
    el.innerHTML = '<span class="hint">Fahre über die Karte oder klicke ein Feld an.</span>';
    return;
  }
  const w = app.world;
  const i = t.y * w.w + t.x;
  const b = app.biomes[w.biome[i]];
  const lvl = w.height[i];
  const feat = w.feature[i] ? app.features[w.feature[i]] : null;
  const river = (w.flags[i] & FLAG_RIVER) && !b.water ? ' · am Fluss' : '';
  const res = [...b.resources];
  if (feat && !res.includes(feat)) res.push(feat);
  el.innerHTML = `
    <h3><span class="swatch" style="background:${b.color}"></span>${b.name}${river}</h3>
    <dl>
      <dt>Feld</dt><dd>${t.x} / ${t.y}</dd>
      <dt>Höhe</dt><dd>${lvl === 0 ? 'Meeresspiegel' : `ca. ${heightToMeters(lvl)} m`}</dd>
      ${feat ? `<dt>Bewuchs</dt><dd>${feat}</dd>` : ''}
      <dt>Ressourcen</dt><dd>${res.join(', ')}</dd>
      <dt>Bewegung</dt><dd>${b.moveCost >= 99 ? 'nur per Boot' : `${b.moveCost}× Aufwand`}</dd>
      <dt>Fruchtbar</dt><dd><div class="bar"><i style="width:${Math.round(b.fertility * 100)}%"></i></div></dd>
    </dl>`;
}

function updateMiniView() {
  const v = $('minimap-view');
  if (!app.mini || !app.renderer) return;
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
      auto: `Das Spiel speichert automatisch zu jedem neuen Spieljahr. Die letzten ${store.AUTOSAVE_KEEP} bleiben erhalten.`,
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
