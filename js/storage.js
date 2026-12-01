// Speicherplätze im Browser (IndexedDB) + Datei-Export/Import.

import { SAVE_FORMAT } from './state.js';

const DB_NAME = 'ascendia';
const DB_VERSION = 1;
const STORE = 'saves';
export const AUTOSAVE_KEEP = 10;

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const st = db.createObjectStore(STORE, { keyPath: 'id' });
        st.createIndex('kind', 'kind');
        st.createIndex('savedAt', 'savedAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Speicher blockiert: Ascendia ist in einem anderen Tab offen.'));
  });
  return dbPromise;
}

function tx(mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store, (r) => { result = r; })).catch(reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Speichern abgebrochen (Speicher voll?)'));
  }));
}

function reqP(req) {
  return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
}

function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Liste aller Speicherstände (ohne die großen Kartendaten), neueste zuerst. */
export async function listSaves() {
  const all = await tx('readonly', async (st, done) => done(await reqP(st.getAll())));
  return (all || [])
    .map(({ data, ...rest }) => rest)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export async function loadSave(id) {
  const rec = await tx('readonly', async (st, done) => done(await reqP(st.get(id))));
  if (!rec) throw new Error('Speicherstand nicht gefunden.');
  return rec.data;
}

export async function deleteSave(id) {
  await tx('readwrite', (st) => { st.delete(id); });
}

/**
 * Speichert einen Stand.
 * kind: 'manual' | 'auto' | 'milestone'
 * Mit existingId wird ein manueller Platz überschrieben.
 */
export async function writeSave({ kind, name, data, thumb, existingId }) {
  const s = data.state;
  const rec = {
    id: existingId || newId(kind),
    kind,
    name,
    savedAt: data.savedAt,
    year: s.time.year,
    day: s.time.day,
    stage: s.stage,
    seedText: s.seedText,
    sizeKey: s.sizeKey,
    thumb,
    data,
  };
  await tx('readwrite', (st) => { st.put(rec); });
  if (kind === 'auto') await pruneAutosaves();
  return rec.id;
}

async function pruneAutosaves() {
  const list = (await listSaves()).filter((s) => s.kind === 'auto');
  const extra = list.slice(AUTOSAVE_KEEP);
  if (!extra.length) return;
  await tx('readwrite', (st) => { for (const s of extra) st.delete(s.id); });
}

/** Freier/benutzter Browser-Speicher, falls der Browser es verrät. */
export async function storageEstimate() {
  if (!navigator.storage?.estimate) return null;
  try { return await navigator.storage.estimate(); } catch { return null; }
}

/** Bittet den Browser, die Daten nicht automatisch zu löschen. */
export async function requestPersist() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

// ---------- Datei-Export / -Import ----------

export function canGzip() {
  return typeof CompressionStream !== 'undefined';
}

function safeFileName(s) {
  return String(s).replace(/[^\w\-äöüÄÖÜß ]+/g, '').trim().replace(/\s+/g, '_').slice(0, 40) || 'spielstand';
}

export async function exportToFile(data, name, gzip) {
  const json = JSON.stringify(data);
  let blob = new Blob([json], { type: 'application/json' });
  let ext = '.json';
  if (gzip && canGzip()) {
    blob = await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
    ext = '.json.gz';
  }
  const y = data.state.time.year;
  const fname = `ascendia_${safeFileName(name)}_jahr${y}${ext}`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fname;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  try { localStorage.setItem('ascendia.lastExport', new Date().toISOString()); } catch { /* egal */ }
  return { fname, bytes: blob.size };
}

/** Liest .json oder .json.gz (erkennt gzip an den ersten Bytes, nicht am Dateinamen). */
export async function importFromFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let text;
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') throw new Error('Dein Browser kann .gz nicht entpacken. Bitte als .json exportieren.');
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(stream).text();
  } else {
    text = new TextDecoder().decode(buf);
  }
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Die Datei ist kein gültiges JSON.'); }
  if (data?.format !== SAVE_FORMAT) throw new Error('Das ist kein Ascendia-Spielstand.');
  return data;
}

export function lastExport() {
  try { return localStorage.getItem('ascendia.lastExport'); } catch { return null; }
}
