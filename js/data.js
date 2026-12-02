// Lädt die Spieldaten aller Phasen und mischt sie zu einem Objekt zusammen.
// Spätere Phasen ergänzen Ressourcen, Jobs, Gebäude und Werte, ohne frühere Dateien zu ändern.

export const DATA_FILES = ['data/phase1.json', 'data/phase2.json', 'data/phase3.json', 'data/phase4.json', 'data/phase5.json', 'data/phase6.json', 'data/phase7.json'];

export function mergeData(parts) {
  const out = {};
  for (const part of parts) {
    for (const [k, v] of Object.entries(part)) {
      if (k === '_info') continue;
      if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) out[k] = { ...out[k], ...v };
      else out[k] = v;
    }
  }
  // Kategorie für ältere Gebäude nachtragen
  for (const [b, cat] of Object.entries(out.buildingCategory ?? {})) if (out.buildings[b] && !out.buildings[b].cat) out.buildings[b].cat = cat;
  return out;
}

export async function loadData(base = '') {
  const parts = [];
  for (const f of DATA_FILES) {
    const r = await fetch(base + f);
    if (!r.ok) throw new Error(`Spieldaten (${f}) fehlen.`);
    parts.push(await r.json());
  }
  return mergeData(parts);
}
