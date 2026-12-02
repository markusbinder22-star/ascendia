// Isometrische Darstellung mit PixiJS (global PIXI, aus vendor/pixi.min.js).
// Zeichnet nur, was im Weltzustand steht. Keine Spiellogik.
//
// Gelände: Jede Kachel hat 4 Eckpunkte mit eigener Höhe (Mittelwert der angrenzenden Kacheln)
// plus einen Mittelpunkt. So entstehen weiche Hänge statt Stufen. Farben werden pro Eckpunkt
// gemischt (weiche Biom-Übergänge) und nach Hangneigung beleuchtet. Gezeichnet wird als
// PixiJS-Mesh mit Vertex-Farben: ein Draw-Call pro 16×16-Kachel-Block.

import { hash2 } from './rng.js';
import { F, B, FLAG_RIVER } from './worldgen.js';
import * as ART from './art.js';
import { FLAT, CHIMNEY, FIRE_AT, HOME_SMOKE, DARK_SMOKE, boatTextures, bannerTextures } from './art2.js';
import { rocketShape } from './art3.js';
import { computeProvMap } from './nations.js';

export const TW = 64;        // Kachelbreite
export const TH = 32;        // Kachelhöhe
export const HSCALE = 0.5;   // Pixel pro feiner Höhenstufe (0..255 -> max ~128 px)
const CHUNK = 16;
const LOD_SMALL = 0.45;     // darunter werden Büsche, Steine, Schilf ausgeblendet
const LOD_CACHE = 0.42;     // darunter werden Bäume pro Block als ein Bild zwischengespeichert

const hex = (s) => parseInt(s.slice(1), 16);
const CLASS_CLOTH = { bauern: 0xa07850, handwerker: 0x5a7ea8, gelehrte: 0x8a3a4a, elite: 0x7a4fa0 };

// Geländeart für die Bodenstruktur im Shader
const KIND = { GRASS: 0, SAND: 1, ROCK: 2, SNOW: 3, WATER: 4, FOREST: 5, SWAMP: 6 };
function kindOfBiome(b) {
  switch (b) {
    case B.DEEP: case B.OCEAN: case B.LAKE: case B.RIVER: return KIND.WATER;
    case B.BEACH: case B.DESERT: return KIND.SAND;
    case B.MOUNTAIN: case B.TUNDRA: return KIND.ROCK;
    case B.SNOW: return KIND.SNOW;
    case B.FOREST: case B.TAIGA: case B.JUNGLE: return KIND.FOREST;
    case B.SWAMP: return KIND.SWAMP;
    default: return KIND.GRASS;
  }
}

function shade(c, f) {
  let r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
  if (f >= 1) {
    const t = f - 1;
    r += (255 - r) * t; g += (255 - g) * t; b += (255 - b) * t;
  } else {
    r *= f; g *= f; b *= f;
  }
  return ((Math.max(0, Math.min(255, r)) << 16) | (Math.max(0, Math.min(255, g)) << 8) | Math.max(0, Math.min(255, b))) >>> 0;
}

function mix(a, b, t) {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return ((ar + (br - ar) * t) << 16) | ((ag + (bg - ag) * t) << 8) | (ab + (bb - ab) * t);
}

const VERT = `
precision highp float;
attribute vec2 aVertexPosition;
attribute vec2 aWorld;
attribute float aLight;
attribute float aFog;
varying float vFog;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vW;
varying float vLight;
void main() {
  vW = aWorld;
  vLight = aLight;
  vFog = aFog;
  gl_Position = vec4((projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0)).xy, 0.0, 1.0);
}`;

// Bodenstruktur pro Pixel: Jede Stelle gehört zu einer Kachel, deren Grenze per Rauschen
// verschoben wird (natürliche, scharfe Übergänge). Dazu feine Muster je Geländeart
// und bewegtes Wasser mit Küstenschaum.
const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vW;
varying float vLight;
varying float vFog;
uniform sampler2D uTiles;
uniform vec2 uSize;
uniform float uTime;
uniform vec3 uOcean;
uniform float uSnow;   // 0..1 Schneedecke im Winter
uniform float uAutumn; // 0..1 Herbstfärbung

uniform sampler2D uNoise; // vorberechnetes, kachelbares Rauschen (64 Einheiten pro Wiederholung)
// Rauschen per Textur statt per Rechnung: 1 Zugriff statt 4 Hash-Berechnungen pro Aufruf
float noise(vec2 p) { return texture2D(uNoise, p * (1.0 / 64.0)).r; }
float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.03 + 5.2) * 0.3 + noise(p * 4.01 + 9.7) * 0.2; }

vec4 tileAt(vec2 t) {
  if (t.x < 0.0 || t.y < 0.0 || t.x >= uSize.x || t.y >= uSize.y) return vec4(uOcean, 128.0 / 255.0);
  return texture2D(uTiles, (t + 0.5) / uSize);
}
float kindOf(vec4 c) { return floor(c.a * 255.0 / 32.0 + 0.5); }

// Unerforschtes Land: dunkler, leicht wabernder Nebel (vFog 1 = erforscht, 0 = unbekannt)
vec3 fogMix(vec3 c) {
  float f = 1.0 - vFog;
  if (f <= 0.001) return c;
  float n = noise(vW * 0.45 + vec2(uTime * 0.015, uTime * 0.01)) * 0.6 + noise(vW * 1.7) * 0.4;
  vec3 fc = vec3(0.13, 0.16, 0.21) * (0.8 + 0.45 * n);
  return mix(c, fc, smoothstep(0.0, 1.0, f) * 0.93);
}
void main() {
  vec2 w = vW;
  // ausgefranste Grenzen
  vec2 warp = vec2(fbm(w * 1.3 + vec2(3.1, 7.7)), fbm(w * 1.3 + vec2(11.3, 1.9))) - 0.5;
  warp = warp * 0.75 + (vec2(noise(w * 5.0), noise(w * 5.0 + 17.0)) - 0.5) * 0.22;
#ifdef LOW
  vec2 warpL = (vec2(noise(w * 1.3 + 3.1), noise(w * 1.3 + 11.3)) - 0.5) * 0.8;
  vec4 tileL = tileAt(floor(w + warpL + 0.5));
  float dl = kindOf(tileL) == 4.0 ? 0.97 + 0.04 * sin(w.x * 5.0 + uTime * 1.2) : 0.9 + 0.14 * noise(w * 6.0);
  vec3 cl = tileL.rgb;
  float kl = kindOf(tileL);
  if (kl != 4.0 && kl != 1.0) {
    cl = mix(cl, cl * vec3(1.25, 1.0, 0.55) + vec3(0.06, 0.03, 0.0), uAutumn * 0.55);
    cl = mix(cl, vec3(0.9, 0.93, 0.97), uSnow * smoothstep(0.25, 0.6, noise(w * 0.8) * 0.5 + uSnow * 0.6));
  }
  gl_FragColor = vec4(fogMix(cl * dl * vLight), 1.0);
  return;
#endif
  vec4 tile = tileAt(floor(w + warp + 0.5));
  float kind = kindOf(tile);
  vec3 col = tile.rgb;
  float d = 1.0;
  // großflächige Farbschwankung, damit keine Fläche gleichförmig wirkt
  float big = fbm(w * 0.35);
  col *= 0.93 + 0.14 * big;

  if (kind > 3.5 && kind < 4.5) {
    // Wasser: Farbe weich aus den Nachbarn (Tiefe), Land-Anteil -> Schaum
    vec2 b = w - 0.5;
    vec2 f = fract(b);
    vec2 i = floor(b);
    vec4 t00 = tileAt(i), t10 = tileAt(i + vec2(1.0, 0.0)), t01 = tileAt(i + vec2(0.0, 1.0)), t11 = tileAt(i + vec2(1.0, 1.0));
    float w00 = (1.0 - f.x) * (1.0 - f.y), w10 = f.x * (1.0 - f.y), w01 = (1.0 - f.x) * f.y, w11 = f.x * f.y;
    float l00 = kindOf(t00) == 4.0 ? 0.0 : 1.0, l10 = kindOf(t10) == 4.0 ? 0.0 : 1.0;
    float l01 = kindOf(t01) == 4.0 ? 0.0 : 1.0, l11 = kindOf(t11) == 4.0 ? 0.0 : 1.0;
    vec3 wc = t00.rgb * w00 * (1.0 - l00) + t10.rgb * w10 * (1.0 - l10) + t01.rgb * w01 * (1.0 - l01) + t11.rgb * w11 * (1.0 - l11);
    float ws = w00 * (1.0 - l00) + w10 * (1.0 - l10) + w01 * (1.0 - l01) + w11 * (1.0 - l11);
    float land = w00 * l00 + w10 * l10 + w01 * l01 + w11 * l11;
    if (ws > 0.001) col = wc / ws;
    col = mix(col, col * 1.25 + vec3(0.02, 0.06, 0.06), land * 0.8); // flacher am Ufer
    float wave = sin(w.x * 5.0 + uTime * 1.2 + fbm(w * 1.7) * 6.0) * sin(w.y * 4.3 - uTime * 0.9 + fbm(w * 2.1) * 5.0);
    d = 0.96 + 0.05 * wave + 0.06 * (fbm(w * 3.0 + vec2(uTime * 0.08, uTime * 0.05)) - 0.5);
    float foam = smoothstep(0.3, 0.75, land + 0.25 * sin(uTime * 1.6 + fbm(w * 3.0) * 8.0)) * smoothstep(0.35, 0.7, noise(w * 9.0 + uTime * 0.3));
    col = mix(col, vec3(0.86, 0.93, 0.95), foam * 0.6);
    float spark = step(0.975, noise(w * 16.0 + vec2(uTime * 0.7, uTime * 0.45)));
    col += spark * 0.14;
    gl_FragColor = vec4(fogMix(col * d * mix(1.0, vLight, 0.4)), 1.0);
    return;
  }

  if (kind < 0.5) {
    // Wiese: Flecken + feine Halme
    d = 0.88 + 0.2 * fbm(w * 7.0);
    d *= 0.93 + 0.1 * noise(w * 38.0);
    col = mix(col, col * vec3(1.08, 1.12, 0.85), smoothstep(0.62, 0.8, fbm(w * 2.4 + 40.0)) * 0.6);
  } else if (kind < 1.5) {
    // Sand: Rippel + Körnung
    d = 0.96 + 0.05 * sin((w.x * 0.8 + w.y) * 16.0 + fbm(w * 2.5) * 7.0);
    d *= 0.94 + 0.1 * noise(w * 45.0);
  } else if (kind < 2.5) {
    // Fels: grobe Platten und Risse
    float r = fbm(w * 5.0);
    d = 0.78 + 0.38 * r;
    float crack = abs(fbm(w * 3.2 + 7.0) - 0.5);
    d *= 1.0 - 0.3 * smoothstep(0.035, 0.0, crack);
    d *= 0.94 + 0.1 * noise(w * 30.0);
  } else if (kind < 3.5) {
    // Schnee: leichte Verwehungen, bläuliche Schatten
    // Schnee: Verwehungen, bläuliche Schatten, an Hängen schaut Fels durch
    d = 0.9 + 0.14 * fbm(w * 4.0);
    d *= 0.97 + 0.05 * noise(w * 30.0);
    col = mix(col, col * vec3(0.82, 0.9, 1.05), clamp((1.05 - vLight) * 1.6, 0.0, 0.7));
    float rocky = smoothstep(0.55, 0.75, fbm(w * 3.5 + 21.0) + (1.0 - vLight) * 0.6);
    col = mix(col, vec3(0.5, 0.48, 0.45) * (0.8 + 0.4 * fbm(w * 6.0)), rocky * 0.85);
  } else if (kind < 5.5) {
    // Waldboden: dunkel, fleckig (Laub, Moos)
    d = 0.78 + 0.3 * fbm(w * 6.0);
    d *= 0.9 + 0.15 * noise(w * 28.0);
  } else {
    // Sumpf: Wasserlachen im Boden
    d = 0.85 + 0.2 * fbm(w * 5.0);
    float pool = smoothstep(0.62, 0.68, fbm(w * 2.2 + 3.0));
    col = mix(col, vec3(0.22, 0.36, 0.38), pool * 0.7);
  }
  // Jahreszeiten: Herbst färbt Gras und Laub gelblich, Winter legt Schnee (nicht auf Sand)
  if (kind < 0.5 || (kind > 4.5 && kind < 5.5)) {
    float au = uAutumn * (0.65 + 0.35 * fbm(w * 1.1 + 13.0));
    col = mix(col, col * vec3(1.3, 1.02, 0.5) + vec3(0.07, 0.03, 0.0), au * 0.6);
  }
  if (kind < 0.5 || kind > 1.5) {
    float sn = uSnow * smoothstep(0.3, 0.55, fbm(w * 0.9 + 5.0) * 0.6 + uSnow * 0.55 + (vLight - 1.0) * 0.4);
    vec3 snowC = vec3(0.9, 0.93, 0.98) * (0.92 + 0.1 * noise(w * 20.0));
    snowC = mix(snowC, snowC * vec3(0.8, 0.87, 1.0), clamp((1.05 - vLight) * 1.5, 0.0, 0.5));
    col = mix(col, snowC / max(d, 0.6), sn * 0.92);
  }
  gl_FragColor = vec4(fogMix(col * d * vLight), 1.0);
}`;

// Licht von links oben (Welt: -x, etwas -y, schräg von oben)
const L = (() => { const v = [-0.75, -0.35, 0.8]; const n = Math.hypot(...v); return v.map((c) => c / n); })();

export class IsoRenderer {
  constructor(host, biomes, opts = {}) {
    this.host = host;
    this.quality = opts.quality === 'einfach' ? 'einfach' : 'hoch';
    this.biomeColor = biomes.map((b) => hex(b.color));
    this.app = new PIXI.Application({
      resizeTo: host,
      backgroundColor: 0x1d4e7a,
      antialias: false, // Kantenglättung kostet viel Füllrate; Sprites sind ohnehin geglättet
      autoDensity: true,
      resolution: this._resolution(),
    });
    host.appendChild(this.app.view);
    this.tileTex = null;
    this.shader = this._makeShader();
    this.camera = new PIXI.Container();
    this.terrain = new PIXI.Container();
    this.overlay = new PIXI.Graphics();
    this.fx = new PIXI.Container();      // Rauch usw. (über dem Gelände)
    this.ghost = new PIXI.Sprite();      // Bau-Vorschau
    this.ghost.visible = false;
    this.provLayer = new PIXI.Container();
    this.camera.addChild(this.terrain, this.provLayer, this.overlay, this.fx, this.ghost);
    // Tageslicht: Multiplikation über der Welt, darüber additive Lichter (Feuerschein), dann Wetter
    this.nightOverlay = new PIXI.Sprite(PIXI.Texture.WHITE);
    this.nightOverlay.blendMode = PIXI.BLEND_MODES.MULTIPLY;
    this.lights = new PIXI.Container();
    this.weatherLayer = new PIXI.Container();
    this.labels = new PIXI.Container();
    this.app.stage.addChild(this.camera, this.nightOverlay, this.lights, this.weatherLayer, this.labels);
    this.ents = new Map();
    this.bmap = new Map();
    this.fires = [];
    this.smokers = [];
    this.selectedEnt = null;
    this.onEntityClick = null;
    this.env = { hour: 12, doy: 10, weather: 'klar' };
    this.zoom = 1;
    this.world = null;
    this.hover = null;
    this.selected = null;
    this.onHover = null;
    this.onSelect = null;
    this.onCameraChange = null;
    this._bindInput();
    this.app.renderer.on('resize', () => { this._viewDirty = true; });
    this.app.ticker.add(() => {
      this.shader.uniforms.uTime = (performance.now() / 1000) % 3600;
      this._update();
      this._updateEntities();
      this._animate();
    });
  }

  _resolution() {
    return this.quality === 'einfach' ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  }

  _makeShader() {
    const old = this.shader?.uniforms;
    return PIXI.Shader.from(VERT, (this.quality === 'einfach' ? '#define LOW\n' : '') + FRAG, {
      uTiles: old?.uTiles ?? PIXI.Texture.WHITE,
      uSize: old?.uSize ?? [1, 1],
      uTime: 0,
      uOcean: old?.uOcean ?? [0.11, 0.3, 0.48],
      uNoise: this._noiseTexture(),
      uSnow: old?.uSnow ?? 0,
      uAutumn: old?.uAutumn ?? 0,
    });
  }

  /** 256×256 kachelbares Value-Noise (Periode 64), einmal erzeugt. */
  _noiseTexture() {
    if (this._noiseTex) return this._noiseTex;
    const P = 64, R = 256, k = R / P;
    const lat = new Float32Array(P * P);
    let seed = 1234567;
    for (let i = 0; i < lat.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; lat[i] = (seed >>> 8) / 16777216; }
    const data = new Uint8Array(R * R * 4);
    const sm = (t) => t * t * (3 - 2 * t);
    for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) {
      const fx = x / k, fy = y / k;
      const ix = Math.floor(fx), iy = Math.floor(fy);
      const tx = sm(fx - ix), ty = sm(fy - iy);
      const a = lat[iy * P + ix], b = lat[iy * P + (ix + 1) % P];
      const c = lat[((iy + 1) % P) * P + ix], d = lat[((iy + 1) % P) * P + (ix + 1) % P];
      const v = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
      const o = (y * R + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = Math.round(v * 255); data[o + 3] = 255;
    }
    this._noiseTex = PIXI.Texture.fromBuffer(data, R, R, {
      scaleMode: PIXI.SCALE_MODES.LINEAR, mipmap: PIXI.MIPMAP_MODES.OFF, wrapMode: PIXI.WRAP_MODES.REPEAT,
    });
    return this._noiseTex;
  }

  /** Grafikqualität live umschalten: 'hoch' (Bodenstruktur, Wellen, Schaum) oder 'einfach'. */
  setQuality(q) {
    this.quality = q === 'einfach' ? 'einfach' : 'hoch';
    this.shader = this._makeShader();
    for (const c of this.terrain.children) if (c instanceof PIXI.Mesh) c.shader = this.shader;
    this.app.renderer.resolution = this._resolution();
    this.app.renderer.resize(this.app.screen.width, this.app.screen.height);
  }

  // ---------- Koordinaten ----------
  /** Kachelmitte (x,y) auf Höhe hPx (Pixel) -> Bildschirm (Welt-Container). */
  tileToScreen(x, y, hPx = 0) {
    return { x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) - hPx };
  }

  /** Eckpunkt (cx,cy) = obere Ecke von Kachel (cx,cy). */
  cornerToScreen(cx, cy) {
    const h = this.cornerH[cy * (this.world.w + 1) + cx];
    return { x: (cx - cy) * (TW / 2), y: (cx + cy - 1) * (TH / 2) - h };
  }

  tileHeightPx(x, y) {
    const w = this.world;
    if (!w || x < 0 || y < 0 || x >= w.w || y >= w.h) return 0;
    return this.centerH[y * w.w + x];
  }

  /** Bildschirmpunkt -> Kachel, berücksichtigt Höhe (vorne liegende hohe Kacheln verdecken). */
  pick(px, py) {
    const w = this.world;
    if (!w) return null;
    const p = this.camera.toLocal(new PIXI.Point(px, py));
    const fx = (p.x / (TW / 2) + p.y / (TH / 2)) / 2;
    const fy = (p.y / (TH / 2) - p.x / (TW / 2)) / 2;
    const maxShift = Math.ceil((255 * HSCALE) / TH) + 1;
    for (let d = maxShift; d >= 0; d--) {
      for (const [ox, oy] of [[1, 1], [1, 0], [0, 1], [0, 0], [-1, 0], [0, -1]]) {
        const tx = Math.round(fx) + d + ox, ty = Math.round(fy) + d + oy;
        if (tx < 0 || ty < 0 || tx >= w.w || ty >= w.h) continue;
        if (this._insideTile(tx, ty, p.x, p.y)) return { x: tx, y: ty };
      }
    }
    return null;
  }

  _insideTile(x, y, px, py) {
    // Viereck aus den 4 (verschobenen) Eckpunkten, Punkt-in-Polygon
    const pts = [this.cornerToScreen(x, y), this.cornerToScreen(x + 1, y), this.cornerToScreen(x + 1, y + 1), this.cornerToScreen(x, y + 1)];
    let inside = false;
    for (let i = 0, j = 3; i < 4; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }

  // ---------- Welt aufbauen ----------
  setWorld(world) {
    this.world = world;
    this.terrain.removeChildren().forEach((c) => c.destroy({ children: true }));
    this._prepare();
    this._ensureFeatureTextures();
    this.terrain.addChild(this._buildOceanRing());
    // Platzhalter pro Block in Malreihenfolge; Inhalt wird erst gebaut, wenn er sichtbar wird
    const cw = Math.ceil(world.w / CHUNK), ch = Math.ceil(world.h / CHUNK);
    const order = [];
    for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) order.push([cx, cy]);
    order.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]) || a[0] - b[0]);
    for (const e of this.ents.values()) { e.view.parent?.removeChild(e.view); e.view.destroy({ children: true }); }
    this.ents.clear();
    this.bmap.clear();
    this.selectedEnt = null;
    for (const f of this.fires) f.glow.destroy();
    this.fires = [];
    this.smokers = [];
    this.boats = [];
    this.fx.removeChildren();
    this.chunkW = cw;
    this.chunkGrid = new Array(cw * ch);
    this.chunks = order.map(([cx, cy]) => {
      const node = new PIXI.Container();
      node.visible = false;
      this.terrain.addChild(node);
      const c = { cx, cy, node, built: false, bounds: this._chunkBounds(cx, cy), small: null, live: 0, fires: [], smokers: [], boats: [] };
      this.chunkGrid[cy * cw + cx] = c;
      return c;
    });
    this._viewDirty = true;
    this.hover = null;
    this.selected = null;
    this._drawOverlay();
  }

  /** Bildschirm-Rechteck eines Blocks im Welt-Container (inkl. Höhe und Bäume). */
  _chunkBounds(cx, cy) {
    const w = this.world, CW = w.w + 1;
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const x1 = Math.min(w.w, x0 + CHUNK), y1 = Math.min(w.h, y0 + CHUNK);
    let maxH = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) maxH = Math.max(maxH, this.cornerH[y * CW + x]);
    return {
      minX: (x0 - y1) * (TW / 2) - TW / 2,
      maxX: (x1 - y0) * (TW / 2) + TW / 2,
      minY: (x0 + y0 - 1) * (TH / 2) - maxH - 40, // 40 px Luft für Baumkronen
      maxY: (x1 + y1) * (TH / 2) + TH,
    };
  }

  _buildChunk(c) {
    c.node.addChild(this._buildChunkMesh(c.cx, c.cy));
    c.built = true;
    this._fillChunk(c);
  }

  /** Bäume, Felsen, Gebäude eines Blocks (neu) aufbauen; Figuren bleiben erhalten. */
  _fillChunk(c) {
    if (c.big) {
      for (const e of this.ents.values()) if (e.chunk === c) c.big.removeChild(e.view);
      for (const f of c.fires) { const i = this.fires.indexOf(f); if (i >= 0) this.fires.splice(i, 1); f.glow.destroy(); for (const sm of f.smoke) sm.destroy(); }
      for (const f of c.smokers) { const i = this.smokers.indexOf(f); if (i >= 0) this.smokers.splice(i, 1); for (const sm of f.smoke) sm.destroy(); }
      for (const bt of c.boats ?? []) { const i = this.boats.indexOf(bt); if (i >= 0) this.boats.splice(i, 1); }
      c.big.cacheAsBitmap = false;
      c.big.destroy({ children: true });
      c.small.destroy({ children: true });
    }
    c.fires = [];
    c.smokers = [];
    c.boats = [];
    const { big, small } = this._buildChunkFeatures(c.cx, c.cy, c);
    c.node.addChild(big, small);
    c.small = small;
    c.big = big;
    big.sortableChildren = true;
    big.cacheAsBitmapResolution = 0.75;
    small.visible = this.zoom >= LOD_SMALL;
    for (const e of this.ents.values()) if (e.chunk === c) big.addChild(e.view);
    this._viewDirty = true;
  }

  _chunkOf(x, y) {
    const w = this.world;
    const tx = Math.max(0, Math.min(w.w - 1, Math.round(x))), ty = Math.max(0, Math.min(w.h - 1, Math.round(y)));
    return this.chunkGrid[Math.floor(ty / CHUNK) * this.chunkW + Math.floor(tx / CHUNK)];
  }

  /**
   * Pro Bild: nur Blöcke im sichtbaren Ausschnitt anzeigen. Noch nicht gebaute sichtbare
   * Blöcke werden sofort gebaut, unsichtbare im Hintergrund mit Zeitbudget vorbereitet.
   */
  _updateVisibility() {
    if (!this.chunks) return;
    const W = this.app.screen.width, H = this.app.screen.height;
    const m = 0.15; // Rand, damit beim Schieben nichts aufploppt
    const a = this.camera.toLocal(new PIXI.Point(-W * m, -H * m));
    const b = this.camera.toLocal(new PIXI.Point(W * (1 + m), H * (1 + m)));
    const showSmall = this.zoom >= LOD_SMALL;
    const cache = this.zoom < LOD_CACHE;
    let switches = 0, pending = false;
    for (const c of this.chunks) {
      const bb = c.bounds;
      const vis = bb.maxX >= a.x && bb.minX <= b.x && bb.maxY >= a.y && bb.minY <= b.y;
      if (vis && !c.built) this._buildChunk(c);
      c.node.visible = vis;
      if (c.small) c.small.visible = showSmall;
      // Zwischenspeichern nur für sichtbare Blöcke; beim Hineinzoomen wieder echte Sprites
      // max. 10 Umschaltungen pro Bild, damit beim Zoomen kein Hänger entsteht
      const want = cache && !c.live && !c.fires.length && !c.boats?.length;
      if (c.big && vis && c.big.cacheAsBitmap !== want) {
        if (switches < 10 || !want) { c.big.cacheAsBitmap = want; switches++; } else pending = true;
      }
    }
    this._viewDirty = pending;
  }

  /** Leerlauf: restliche Blöcke vorbauen, max. ~4 ms pro Bild. */
  _prebuild() {
    if (!this.chunks) return;
    const t0 = performance.now();
    for (const c of this.chunks) {
      if (c.built) continue;
      this._buildChunk(c);
      if (performance.now() - t0 > 4) break;
    }
  }

  /** Eckhöhen, Licht und Kachel-Textur vorberechnen. */
  _prepare() {
    const w = this.world, W = w.w, H = w.h;
    const CW = W + 1;
    const isSea = (b) => b === B.DEEP || b === B.OCEAN;
    // Kachel-Daten als Textur: RGB = Biomfarbe, A = Geländeart
    const data = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const c = this.biomeColor[w.biome[i]];
      data[i * 4] = (c >> 16) & 255; data[i * 4 + 1] = (c >> 8) & 255; data[i * 4 + 2] = c & 255;
      data[i * 4 + 3] = kindOfBiome(w.biome[i]) * 32;
    }
    if (this.tileTex) this.tileTex.destroy(true);
    this.tileTex = PIXI.Texture.fromBuffer(data, W, H, {
      scaleMode: PIXI.SCALE_MODES.NEAREST, mipmap: PIXI.MIPMAP_MODES.OFF, wrapMode: PIXI.WRAP_MODES.CLAMP,
    });
    this.shader.uniforms.uTiles = this.tileTex;
    this.shader.uniforms.uSize = [W, H];
    const oc = this.biomeColor[B.DEEP];
    this.shader.uniforms.uOcean = [((oc >> 16) & 255) / 255, ((oc >> 8) & 255) / 255, (oc & 255) / 255];

    // Eckhöhen: Mittel der angrenzenden Kacheln, am Meer exakt Meeresspiegel
    const cornerH = new Float32Array(CW * (H + 1));
    for (let cy = 0; cy <= H; cy++) for (let cx = 0; cx <= W; cx++) {
      let hs = 0, n = 0, sea = false;
      for (const [tx, ty] of [[cx - 1, cy - 1], [cx, cy - 1], [cx - 1, cy], [cx, cy]]) {
        if (tx < 0 || ty < 0 || tx >= W || ty >= H) { sea = true; continue; }
        const i = ty * W + tx;
        if (isSea(w.biome[i])) sea = true;
        hs += w.height[i]; n++;
      }
      cornerH[cy * CW + cx] = sea ? 0 : (n ? hs / n : 0) * HSCALE;
    }
    this.cornerH = cornerH;
    // Mittelpunkt: zwischen eigener Höhe und Ecken
    const centerH = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (isSea(w.biome[i])) { centerH[i] = 0; continue; }
      const avg = (cornerH[y * CW + x] + cornerH[y * CW + x + 1] + cornerH[(y + 1) * CW + x] + cornerH[(y + 1) * CW + x + 1]) / 4;
      centerH[i] = avg * 0.6 + w.height[i] * HSCALE * 0.4;
    }
    this.centerH = centerH;
    // Licht aus dem Höhengradient
    const lightAt = (gx, gy) => {
      const nx = -gx / 26, ny = -gy / 26, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const d = (nx * L[0] + ny * L[1] + nz * L[2]) / len;
      return Math.max(0.5, Math.min(1.35, d / L[2]));
    };
    const ch = (cx, cy) => cornerH[Math.max(0, Math.min(H, cy)) * CW + Math.max(0, Math.min(W, cx))];
    this.cornerLight = new Float32Array(CW * (H + 1));
    for (let cy = 0; cy <= H; cy++) for (let cx = 0; cx <= W; cx++) {
      this.cornerLight[cy * CW + cx] = lightAt(ch(cx + 1, cy) - ch(cx - 1, cy), ch(cx, cy + 1) - ch(cx, cy - 1));
    }
    this.centerLight = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const gx = (ch(x + 1, y) + ch(x + 1, y + 1)) - (ch(x, y) + ch(x, y + 1));
      const gy = (ch(x, y + 1) + ch(x + 1, y + 1)) - (ch(x, y) + ch(x + 1, y));
      this.centerLight[y * W + x] = lightAt(gx, gy);
    }
  }

  _buildChunkMesh(cx, cy) {
    const w = this.world, CW = w.w + 1;
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const x1 = Math.min(w.w, x0 + CHUNK), y1 = Math.min(w.h, y0 + CHUNK);
    const nTiles = (x1 - x0) * (y1 - y0);
    const pos = new Float32Array(nTiles * 5 * 2);
    const wld = new Float32Array(nTiles * 5 * 2);
    const lig = new Float32Array(nTiles * 5);
    const fog = new Float32Array(nTiles * 5);
    const idx = new Uint16Array(nTiles * 12);
    const ex = w.explored;
    const seen = (x, y) => (!ex || x < 0 || y < 0 || x >= w.w || y >= w.h) ? 1 : ex[y * w.w + x] ? 1 : 0;
    const corner = (x, y) => (seen(x - 1, y - 1) + seen(x, y - 1) + seen(x - 1, y) + seen(x, y)) / 4;
    let v = 0, t = 0;
    const put = (p, wx, wy, l, f) => {
      pos[v * 2] = p.x; pos[v * 2 + 1] = p.y;
      wld[v * 2] = wx; wld[v * 2 + 1] = wy;
      lig[v] = l;
      fog[v] = f;
      return v++;
    };
    for (let s = x0 + y0; s <= x1 - 1 + y1 - 1; s++) {
      for (let x = x0; x < x1; x++) {
        const y = s - x;
        if (y < y0 || y >= y1) continue;
        const i = y * w.w + x;
        const vT = put(this.cornerToScreen(x, y), x - 0.5, y - 0.5, this.cornerLight[y * CW + x], corner(x, y));
        const vR = put(this.cornerToScreen(x + 1, y), x + 0.5, y - 0.5, this.cornerLight[y * CW + x + 1], corner(x + 1, y));
        const vB = put(this.cornerToScreen(x + 1, y + 1), x + 0.5, y + 0.5, this.cornerLight[(y + 1) * CW + x + 1], corner(x + 1, y + 1));
        const vL = put(this.cornerToScreen(x, y + 1), x - 0.5, y + 0.5, this.cornerLight[(y + 1) * CW + x], corner(x, y + 1));
        const vC = put(this.tileToScreen(x, y, this.centerH[i]), x, y, this.centerLight[i], seen(x, y));
        idx.set([vT, vR, vC, vL, vT, vC, vR, vB, vC, vB, vL, vC], t);
        t += 12;
      }
    }
    const geom = new PIXI.Geometry()
      .addAttribute('aVertexPosition', pos, 2)
      .addAttribute('aWorld', wld, 2)
      .addAttribute('aLight', lig, 1)
      .addAttribute('aFog', fog, 1)
      .addIndex(idx);
    const mesh = new PIXI.Mesh(geom, this.shader);
    mesh.isTerrain = true;
    return mesh;
  }

  /** Meer rund um die Karte (nur außerhalb, damit nichts doppelt gezeichnet wird). */
  _buildOceanRing() {
    const w = this.world, P = Math.max(w.w, w.h) * 2;
    const x0 = -0.5, y0 = -0.5, x1 = w.w - 0.5, y1 = w.h - 0.5;
    const quads = [
      [-P, -P, x1 + P, y0], // hinten
      [-P, y1, x1 + P, y1 + P], // vorne
      [-P, y0, x0, y1], // links
      [x1, y0, x1 + P, y1], // rechts
    ];
    const pos = [], wld = [], idx = [];
    quads.forEach(([ax, ay, bx, by], q) => {
      for (const [x, y] of [[ax, ay], [bx, ay], [bx, by], [ax, by]]) {
        const p = this.tileToScreen(x, y, 0);
        pos.push(p.x, p.y); wld.push(x, y);
      }
      const o = q * 4;
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    });
    const geom = new PIXI.Geometry()
      .addAttribute('aVertexPosition', new Float32Array(pos), 2)
      .addAttribute('aWorld', new Float32Array(wld), 2)
      .addAttribute('aLight', new Float32Array(pos.length / 2).fill(1), 1)
      .addAttribute('aFog', new Float32Array(pos.length / 2).fill(1), 1)
      .addIndex(new Uint16Array(idx));
    return new PIXI.Mesh(geom, this.shader);
  }

  /** Bäume, Felsen, Figuren, Tiere, Gebäude einmal als Textur vorzeichnen; danach nur noch Sprites. */
  _ensureFeatureTextures() {
    if (this.featTex) return;
    const R = this.app.renderer;
    const draw = {
      [F.TREE]: ART.drawTree, [F.PINE]: ART.drawPine, [F.JUNGLE]: ART.drawJungle, [F.ROCK]: ART.drawRock,
      [F.REED]: ART.drawReed, [F.BUSH]: ART.drawBush, [F.CACTUS]: ART.drawCactus, [F.ACACIA]: ART.drawAcacia,
    };
    const variants = { [F.TREE]: 4, [F.PINE]: 3, [F.JUNGLE]: 3, [F.ROCK]: 4, [F.REED]: 2, [F.BUSH]: 4, [F.CACTUS]: 2, [F.ACACIA]: 2 };
    this.featTex = {};
    for (const [f, fn] of Object.entries(draw)) {
      this.featTex[f] = [];
      for (let v = 0; v < variants[f]; v++) this.featTex[f].push(ART.bake(R, (g) => fn(g, v)));
    }
    this.figTex = ART.figureTextures(R);
    this.boatTex = boatTextures((fn) => ART.bake(R, fn));
    this.bannerTex = bannerTextures((fn) => ART.bake(R, fn));
    this.carryTex = ART.carryTextures(R);
    this.animalTex = ART.animalTextures(R);
    this.buildTex = ART.buildingTextures(R);
    this.fireTex = ART.fireTextures(R);
    this.glowTex = ART.glowTexture();
    this.smokeTex = ART.smokeTexture();
    const wt = ART.weatherTextures();
    this.rain = new PIXI.TilingSprite(wt.rain, 100, 100);
    this.snow = new PIXI.TilingSprite(wt.snow, 100, 100);
    this.rain.visible = this.snow.visible = false;
    this.weatherLayer.addChild(this.rain, this.snow);
  }

  /** Kleines Vorschaubild eines Gebäudes für das Baumenü (Data-URL). */
  async buildingThumb(type) {
    this._ensureFeatureTextures();
    const t = this.buildTex[type];
    if (!t) return '';
    const sp = new PIXI.Sprite(t.tex);
    const url = await Promise.resolve(this.app.renderer.extract.base64(sp));
    sp.destroy();
    return url;
  }

  /** Objekte eines Blocks als Sprites; Kleinkram (Büsche, Steine, Schilf) separat für Detailstufen. */
  _buildChunkFeatures(cx, cy, chunk) {
    const w = this.world;
    const big = new PIXI.Container(), small = new PIXI.Container();
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const x1 = Math.min(w.w, x0 + CHUNK), y1 = Math.min(w.h, y0 + CHUNK);
    const spots = [[-12, -2], [10, -4], [0, 5], [-2, -9], [13, 4]];
    const occupied = new Set();
    for (const b of this.bmap.values()) occupied.add(b.y * w.w + b.x);
    for (let s = x0 + y0; s <= x1 - 1 + y1 - 1; s++) {
      for (let x = x0; x < x1; x++) {
        const y = s - x;
        if (y < y0 || y >= y1) continue;
        const i = y * w.w + x;
        const f = w.feature[i];
        if (!f || occupied.has(i) || (w.explored && !w.explored[i])) continue;
        const c = this.tileToScreen(x, y, this.centerH[i]);
        const r1 = hash2(x, y, 11), r2 = hash2(x, y, 23), r3 = hash2(x, y, 31);
        const isTree = f === F.TREE || f === F.PINE || f === F.JUNGLE;
        const count = isTree ? 2 + Math.floor(r1 * 3) : 1 + Math.floor(r2 * 2);
        const target = (f === F.ROCK || f === F.REED || f === F.BUSH) ? small : big;
        const vars = this.featTex[f];
        for (let k = 0; k < count; k++) {
          const sp0 = spots[(k + Math.floor(r3 * 5)) % spots.length];
          const px = c.x + sp0[0] + (hash2(x + k, y, 41) - 0.5) * 6, py = c.y + sp0[1] + (hash2(x, y + k, 43) - 0.5) * 4;
          const ft = vars[Math.floor(hash2(x - k, y + 7, 59) * vars.length)];
          const sc = 0.85 + hash2(x + k, y + k, 47) * 0.35;
          const sp = new PIXI.Sprite(ft.tex);
          sp.anchor.set(ft.ax, ft.ay);
          sp.position.set(px, py);
          sp.scale.set(hash2(x, y, k + 3) < 0.5 ? -sc : sc, sc);
          sp.zIndex = py;
          sp.fv = 215 + Math.floor(hash2(x + k, y - k, 53) * 40);
          sp.fk = f;
          this._seasonTint(sp);
          target.addChild(sp);
        }
      }
    }
    // Gebäude dieses Blocks
    for (const b of this.bmap.values()) {
      if (Math.floor(b.x / CHUNK) !== cx || Math.floor(b.y / CHUNK) !== cy) continue;
      if (w.explored && !w.explored[b.y * w.w + b.x]) continue;
      const i = b.y * w.w + b.x;
      const c = this.tileToScreen(b.x, b.y, this.centerH[i]);
      const flat = FLAT.has(b.type);
      const add = (t, alpha = 1, dz = 0) => {
        const sp = new PIXI.Sprite(t.tex);
        sp.anchor.set(t.ax, t.ay);
        sp.position.set(c.x, c.y);
        sp.alpha = alpha;
        sp.zIndex = c.y + (flat ? -15 : 2) + dz;
        big.addChild(sp);
        return sp;
      };
      if (!b.done && b.line) {
        b.ghostSprite = add((b.v && this.buildTex[b.type + ':' + b.v]) || this.buildTex[b.type], b.u ? 0.22 : 0.35 + 0.55 * (b.progress / Math.max(1, b.work)), 0.1);
        continue;
      }
      if (!b.done) {
        add(this.buildTex.baustelle);
        b.ghostSprite = add(this.buildTex[b.type], 0.25 + 0.6 * (b.progress / Math.max(1, b.work)), 0.1);
        continue;
      }
      add((b.v && this.buildTex[b.type + ':' + b.v]) || this.buildTex[b.type]);
      if (b.nc && b.flag) {
        add(this.bannerTex.pole, 1, 0.3);
        const cl = add(this.bannerTex.cloth, 1, 0.31);
        cl.tint = hex(b.nc);
      }
      if ((b.type === 'bootssteg' || b.type === 'hafen') && chunk) this._addBoat(b, chunk, big);
      if (CHIMNEY[b.type] && chunk) {
        const sm = { b, x: c.x + CHIMNEY[b.type][0], y: c.y + CHIMNEY[b.type][1], smoke: [], chunk, home: HOME_SMOKE.has(b.type), dark: DARK_SMOKE.has(b.type) };
        chunk.smokers.push(sm);
        this.smokers.push(sm);
      }
      if ((b.type === 'feuerstelle' || FIRE_AT[b.type]) && chunk) {
        const off = FIRE_AT[b.type] ?? [0, 0];
        const ember = add(this.fireTex.ember, 1, 0.2);
        ember.position.set(c.x + off[0], c.y + off[1] - 1);
        if (FIRE_AT[b.type]) ember.zIndex = c.y + 3;
        const flame = add(this.fireTex.frames[0], 1, 0.3);
        flame.position.set(c.x + off[0], c.y + off[1] - 1);
        if (FIRE_AT[b.type]) flame.zIndex = c.y + 3.1;
        const glow = new PIXI.Sprite(this.glowTex);
        glow.anchor.set(0.5);
        glow.blendMode = PIXI.BLEND_MODES.ADD;
        glow.position.set(c.x + off[0], c.y + off[1] - 6);
        this.lights.addChild(glow);
        const fire = { b, flame, ember, glow, x: c.x, y: c.y, phase: Math.random() * 10, smoke: [], chunk };
        chunk.fires.push(fire);
        this.fires.push(fire);
      }
    }
    return { big, small };
  }

  /** Jahreszeiten-Färbung der Bäume und Büsche */
  _seasonTint(sp) {
    const v = sp.fv / 255;
    const st = this.seasonState ?? 0;
    let c = 0xffffff;
    const deciduous = sp.fk === F.TREE || sp.fk === F.BUSH;
    if (deciduous) c = [0xf4fff0, 0xffffff, sp.fv & 1 ? 0xffb860 : 0xffd878, 0xbfb2a2][st];
    else if (sp.fk === F.PINE) c = [0xffffff, 0xffffff, 0xf0f0e0, 0xdde8f0][st];
    else if (sp.fk === F.ACACIA) c = [0xffffff, 0xfff4d8, 0xffe0a0, 0xe8dcc8][st];
    else if (sp.fk === F.REED) c = [0xffffff, 0xffffff, 0xffe0a0, 0xd8ccb0][st];
    const r = ((c >> 16) & 255) * v, g = ((c >> 8) & 255) * v, b = (c & 255) * v;
    sp.tint = (r << 16) | (g << 8) | b;
  }

  // ---------- Figuren und Tiere ----------
  /** Höhe (Pixel) an einer beliebigen Stelle, bilinear aus den Kachelmitten. */
  heightAt(fx, fy) {
    const w = this.world;
    const x = Math.max(0, Math.min(w.w - 1.001, fx)), y = Math.max(0, Math.min(w.h - 1.001, fy));
    const ix = Math.floor(x), iy = Math.floor(y), tx = x - ix, ty = y - iy;
    const H = this.centerH, W = w.w;
    const a = H[iy * W + ix], b = H[iy * W + Math.min(W - 1, ix + 1)];
    const c = H[Math.min(w.h - 1, iy + 1) * W + ix], d = H[Math.min(w.h - 1, iy + 1) * W + Math.min(W - 1, ix + 1)];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  /** Neuer Schnappschuss aus der Simulation (alle ~100 ms); dazwischen wird weich interpoliert. */
  setEntities(list) {
    if (!this.world || !this.figTex) return;
    const now = performance.now();
    if (this._lastSnap) this._snapGap = Math.min(250, Math.max(60, (this._snapGap ?? 100) * 0.8 + (now - this._lastSnap) * 0.2));
    this._lastSnap = now;
    const seen = new Set();
    let moved = false;
    for (const d of list) {
      seen.add(d.id);
      let e = this.ents.get(d.id);
      if (!e) {
        e = this._makeEntity(d);
        this.ents.set(d.id, e);
        e.px = d.x; e.py = d.y;
        e.t0 = now;
      } else if (d.x !== e.d.x || d.y !== e.d.y) {
        // Neues Ziel: von der aktuellen Bildschirmposition aus weitergleiten
        e.px = e.x; e.py = e.y; e.t0 = now;
        moved = true;
      }
      if (e.d?.fc !== d.fc) e.fcHex = null;
      e.d = d;
    }
    // Die Simulation rechnet in festen Schritten. Bei langsamer Spielzeit ändern sich die Positionen
    // nur alle paar hundert Millisekunden: über genau diesen Abstand gleiten, sonst laufen Figuren ruckweise.
    if (moved) {
      if (this._lastMove) this._moveGap = Math.min(1200, Math.max(60, (this._moveGap ?? 100) * 0.5 + Math.min(1200, now - this._lastMove) * 0.5));
      this._lastMove = now;
    }
    for (const [id, e] of this.ents) {
      if (seen.has(id)) continue;
      if (e.chunk) { e.chunk.live--; e.chunk.big?.removeChild(e.view); }
      e.view.destroy({ children: true });
      if (e.label) e.label.destroy();
      this.ents.delete(id);
      if (this.selectedEnt === id) this.selectedEnt = null;
    }
  }

  _makeEntity(d) {
    const view = new PIXI.Container();
    const e = { id: d.id, k: d.k, view, x: d.x, y: d.y, chunk: null, d };
    if (d.k === 'p') {
      e.ring = new PIXI.Graphics();
      view.addChild(e.ring);
      e.body = new PIXI.Container();
      view.addChild(e.body);
      const lk = d.lk ?? { skin: 0, hair: 0, cloth: 0 };
      e.layers = {};
      for (const L of ['base', 'cloth', 'skin', 'hair']) {
        const sp = new PIXI.Sprite();
        e.layers[L] = sp;
        e.body.addChild(sp);
      }
      e.layers.cloth.tint = d.pl ? 0x9a5a3a : ART.CLOTH[lk.cloth % ART.CLOTH.length];
      e.layers.skin.tint = ART.SKIN[lk.skin % ART.SKIN.length];
      e.layers.hair.tint = ART.HAIR[lk.hair % ART.HAIR.length];
      e.carry = new PIXI.Sprite();
      e.body.addChildAt(e.carry, 0);
      e.pose = null;
      this._drawRing(e);
    } else {
      e.sprite = new PIXI.Sprite();
      view.addChild(e.sprite);
    }
    return e;
  }

  _drawRing(e) {
    const g = e.ring;
    g.clear();
    const sel = this.selectedEnt === e.id;
    if (sel) {
      g.lineStyle(1.6, 0xffd166, 1); g.drawEllipse(0, 0, 9, 4.5);
      g.lineStyle(0.8, 0xffffff, 0.8); g.drawEllipse(0, 0, 11, 5.5);
    } else if (e.d.pl) {
      g.lineStyle(1.2, 0xffd166, 0.75); g.drawEllipse(0, 0, 7.5, 3.6);
    } else if (e.d.w) {
      g.lineStyle(1.2, 0xd04030, 0.8); g.drawEllipse(0, 0, 7, 3.4);
    }
    e.ringSel = sel;
  }

  selectEntity(id) {
    this.selectedEnt = id;
    for (const e of this.ents.values()) if (e.ring) this._drawRing(e);
  }

  _setPose(e, pose) {
    if (e.pose === pose) return;
    e.pose = pose;
    const fr = this.figTex[pose];
    for (const L of ['base', 'cloth', 'skin', 'hair']) {
      const t = fr[L];
      e.layers[L].texture = t.tex;
      e.layers[L].anchor.set(t.ax, t.ay);
    }
  }

  _updateEntities() {
    if (!this.world || !this.ents.size) return;
    const now = performance.now();
    const gap = Math.max(this._snapGap ?? 100, this._moveGap ?? 100);
    for (const e of this.ents.values()) {
      const d = e.d;
      const t = Math.min(1, (now - e.t0) / gap);
      // Sprünge (Laden, Teleport) nicht interpolieren
      const jump = Math.abs(d.x - e.px) + Math.abs(d.y - e.py) > 4;
      e.x = jump ? d.x : e.px + (d.x - e.px) * t;
      e.y = jump ? d.y : e.py + (d.y - e.py) * t;
      const c = this._chunkOf(e.x, e.y);
      if (c !== e.chunk) {
        if (e.chunk) { e.chunk.live--; e.chunk.big?.removeChild(e.view); }
        e.chunk = c;
        c.live++;
        if (c.big) { if (c.big.cacheAsBitmap) c.big.cacheAsBitmap = false; c.big.addChild(e.view); }
      }
      if (!c.node.visible) continue;
      const hp = this.heightAt(e.x, e.y);
      const p = this.tileToScreen(e.x, e.y, hp);
      // Im Fluss watend: etwas einsinken
      e.view.position.set(p.x, p.y);
      e.view.zIndex = p.y + 0.5;
      e.sx = p.x; e.sy = p.y;
      if (d.k === 'p') {
        let pose = 'idle';
        if (d.a === 'walk') pose = 'walk' + (Math.floor(now / 140 + e.id) % 4);
        else if (d.a === 'work') pose = 'work' + (Math.floor(now / 320 + e.id) % 2);
        else if (d.a === 'sleep') pose = 'sleep';
        else if (d.a === 'sit') pose = 'sit';
        this._setPose(e, pose);
        e.body.scale.x = d.d < 0 ? -1 : 1;
        if (d.c !== e.carryRes) {
          e.carryRes = d.c;
          const ct = d.c ? this.carryTex[d.c] : null;
          e.carry.visible = !!ct;
          if (ct) { e.carry.texture = ct.tex; e.carry.anchor.set(ct.ax, ct.ay); }
        }
        e.carry.visible = !!d.c && d.a !== 'sleep' && d.a !== 'sit';
        if (e.ringSel !== (this.selectedEnt === e.id)) this._drawRing(e);
        e.view.alpha = d.st === 'leaving' ? 0.75 : 1;
        const sc = d.ch ? 0.68 : 1;
        if (e.body.scale.y !== sc) e.body.scale.y = sc;
        e.body.scale.x = (d.d < 0 ? -1 : 1) * sc;
        const skinT = d.sk ? ART.mixC(ART.SKIN[(d.lk?.skin ?? 0) % ART.SKIN.length], 0x9ac08a, 0.45) : ART.SKIN[(d.lk?.skin ?? 0) % ART.SKIN.length];
        if (e.layers.skin.tint !== skinT) e.layers.skin.tint = skinT;
        const clothT = d.st === 'foreign' ? (e.fcHex ??= hex(d.fc ?? '#888888')) : d.pl ? 0x9a5a3a : d.cl ? (CLASS_CLOTH[d.cl] ?? ART.CLOTH[(d.lk?.cloth ?? 0) % ART.CLOTH.length]) : ART.CLOTH[(d.lk?.cloth ?? 0) % ART.CLOTH.length];
        if (e.layers.cloth.tint !== clothT) e.layers.cloth.tint = clothT;
        e.view.visible = !d.i; // in der Hütte: nicht sichtbar
      } else {
        const at = this.animalTex[d.k];
        let f = 'idle';
        if (d.a === 'walk') f = Math.floor(now / 200 + e.id) % 2 ? 'walk0' : 'walk1';
        else if (d.a === 'run') f = Math.floor(now / 90 + e.id) % 2 ? 'walk0' : 'walk1';
        else if (d.a === 'graze' || (d.a === 'idle' && Math.floor(now / 1700 + e.id * 3) % 3 === 0)) f = 'graze';
        const ft = at[f];
        if (e.sprite.texture !== ft.tex) { e.sprite.texture = ft.tex; e.sprite.anchor.set(ft.ax, ft.ay); }
        e.sprite.scale.x = d.d < 0 ? -1 : 1;
      }
      const ex = this.world.explored;
      if (ex) { const ti = Math.max(0, Math.min(this.world.h - 1, Math.round(d.y))) * this.world.w + Math.max(0, Math.min(this.world.w - 1, Math.round(d.x))); if (!ex[ti]) e.view.visible = false; else if (d.k !== 'p') e.view.visible = true; }
    }
    // Namensschild der ausgewählten Person
    const sel = this.selectedEnt != null ? this.ents.get(this.selectedEnt) : null;
    if (sel && sel.chunk?.node.visible && sel.name) {
      if (!this._label) {
        this._label = new PIXI.Text('', { fontFamily: 'system-ui, sans-serif', fontSize: 13, fill: 0xffffff, stroke: 0x101820, strokeThickness: 3, fontWeight: '600' });
        this._label.anchor.set(0.5, 1);
        this.labels.addChild(this._label);
      }
      if (this._label.text !== sel.name) this._label.text = sel.name;
      const g = this.camera.toGlobal(new PIXI.Point(sel.sx, sel.sy - 27));
      this._label.position.set(g.x, g.y);
      this._label.visible = true;
    } else if (this._label) this._label.visible = false;
  }

  setEntityName(id, name) { const e = this.ents.get(id); if (e) e.name = name; }

  /** Figur unter dem Mauszeiger (Personen vor Tieren). */
  pickEntity(px, py) {
    let best = null, bd = Infinity;
    const z = Math.max(this.zoom, 0.5);
    for (const e of this.ents.values()) {
      if (e.sx == null || !e.chunk?.node.visible) continue;
      const g = this.camera.toGlobal(new PIXI.Point(e.sx, e.sy - (e.k === 'p' ? 11 : 6)));
      const d = Math.hypot(g.x - px, g.y - py) / z - (e.k === 'p' ? 4 : 0);
      if (d < 14 && d < bd) { bd = d; best = e; }
    }
    return best ? { id: best.id, kind: best.k } : null;
  }

  // ---------- Gebäude ----------
  setBuildings(list) {
    if (!this.world) return;
    const dirty = new Set();
    const seen = new Set();
    const chunkOfB = (b) => this.chunkGrid[Math.floor(b.y / CHUNK) * this.chunkW + Math.floor(b.x / CHUNK)];
    const wave = this.wave;
    for (const b of list) {
      seen.add(b.id);
      const old = this.bmap.get(b.id);
      if (wave && old && (wave.pending.has(b.id) || old.type !== b.type || old.nc !== b.nc || old.v !== b.v) && Math.hypot(b.x - wave.x, b.y - wave.y) > wave.r) {
        wave.pending.set(b.id, { ...b }); // wird umgebaut, sobald die Welle hier ankommt
        continue;
      }
      if (!old || old.done !== b.done || old.type !== b.type || old.v !== b.v || old.u !== b.u || old.nc !== b.nc) {
        dirty.add(chunkOfB(b));
        this.bmap.set(b.id, { ...b });
      } else {
        old.progress = b.progress; old.burning = b.burning; old.a = b.a;
        if (old.ghostSprite && !old.ghostSprite.destroyed) old.ghostSprite.alpha = b.line ? (b.u ? 0.22 : 0.35 + 0.55 * (b.progress / Math.max(1, b.work))) : 0.25 + 0.6 * (b.progress / Math.max(1, b.work));
      }
    }
    for (const [id, b] of this.bmap) if (!seen.has(id)) { dirty.add(chunkOfB(b)); this.bmap.delete(id); }
    for (const c of dirty) if (c?.built) this._fillChunk(c);
  }

  /** Geänderte Karten-Objekte (gefällte Bäume, nachgewachsene) */
  /** Neu erkundete Felder: betroffene Blöcke neu aufbauen (Boden + Bewuchs) */
  applyFog(list) {
    const w = this.world;
    if (!w?.explored || !list?.length) return;
    const dirty = new Set();
    for (const i of list) {
      w.explored[i] = 1;
      const x = i % w.w, y = (i / w.w) | 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [-1, -1]]) {
        const cx = Math.floor((x + dx) / CHUNK), cy = Math.floor((y + dy) / CHUNK);
        if (cx >= 0 && cy >= 0 && cx < this.chunkW) dirty.add(this.chunkGrid[cy * this.chunkW + cx]);
      }
    }
    for (const c of dirty) {
      if (!c?.built) continue;
      const old = c.node.children.find((m) => m.isTerrain);
      const mesh = this._buildChunkMesh(c.cx, c.cy);
      if (old) { const at = c.node.getChildIndex(old); c.node.removeChild(old); old.geometry.destroy(); old.destroy(); c.node.addChildAt(mesh, at); } else c.node.addChildAt(mesh, 0);
      this._fillChunk(c);
    }
    this.onFog?.();
  }

  applyTileChanges(changes) {
    const w = this.world;
    const dirty = new Set();
    for (const [i, f] of changes) {
      w.feature[i] = f;
      const x = i % w.w, y = (i / w.w) | 0;
      dirty.add(this.chunkGrid[Math.floor(y / CHUNK) * this.chunkW + Math.floor(x / CHUNK)]);
    }
    for (const c of dirty) if (c?.built) this._fillChunk(c);
  }

  // ---------- Boote ----------
  _isWater(x, y) { const w = this.world; if (x < 0 || y < 0 || x >= w.w || y >= w.h) return false; return w.biome[y * w.w + x] <= B.RIVER; }
  _addBoat(b, chunk, big) {
    let home = null;
    for (let r = 1; r <= 2 && !home; r++) for (let dy = -r; dy <= r && !home; dy++) for (let dx = -r; dx <= r && !home; dx++) if (this._isWater(b.x + dx, b.y + dy)) home = { x: b.x + dx, y: b.y + dy };
    if (!home) return;
    const ship = b.type === 'hafen';
    const t = ship ? this.boatTex.schiff : this.boatTex.boot;
    const sp = new PIXI.Sprite(t.tex);
    sp.anchor.set(t.ax, t.ay);
    big.addChild(sp);
    const bt = { b, sp, ship, home, x: home.x, y: home.y, tx: home.x, ty: home.y, ph: Math.random() * 6, wait: 0 };
    chunk.boats.push(bt);
    this.boats.push(bt);
    this._placeBoat(bt);
  }
  _placeBoat(bt) {
    const p = this.tileToScreen(bt.x, bt.y, 0);
    bt.sp.position.set(p.x, p.y + Math.sin(performance.now() / 600 + bt.ph) * 0.8);
    bt.sp.zIndex = p.y + 3;
  }
  _animateBoats(dt) {
    for (const bt of this.boats) {
      if (!bt.sp.parent || !bt.sp.parent.visible) continue;
      const out = !!bt.b.a;
      if (bt.ship) { // Segelschiff: auf Fahrt nicht im Hafen
        bt.sp.visible = !out;
        this._placeBoat(bt);
        continue;
      }
      if (out) {
        if (Math.hypot(bt.tx - bt.x, bt.ty - bt.y) < 0.1) {
          bt.wait -= dt;
          if (bt.wait <= 0) {
            for (let k = 0; k < 8; k++) {
              const nx = bt.home.x + Math.round((Math.random() - 0.5) * 12), ny = bt.home.y + Math.round((Math.random() - 0.5) * 12);
              if (this._isWater(nx, ny)) { bt.tx = nx; bt.ty = ny; break; }
            }
            bt.wait = 2 + Math.random() * 5;
          }
        }
      } else { bt.tx = bt.home.x; bt.ty = bt.home.y; }
      const dx = bt.tx - bt.x, dy = bt.ty - bt.y, d = Math.hypot(dx, dy);
      if (d > 0.01) {
        const st = Math.min(d, dt * 0.9);
        const nx = bt.x + (dx / d) * st, ny = bt.y + (dy / d) * st;
        if (this._isWater(Math.round(nx), Math.round(ny))) { bt.x = nx; bt.y = ny; } else { bt.tx = bt.x; bt.ty = bt.y; bt.wait = 0; }
        const sx = dx - dy;
        if (Math.abs(sx) > 0.02) bt.sp.scale.x = sx > 0 ? 1 : -1;
      }
      this._placeBoat(bt);
    }
  }

  // ---------- Bau-Vorschau ----------
  setGhost(type) {
    this._ensureFeatureTextures();
    this.ghostType = type;
    if (!type) { this.ghost.visible = false; return; }
    const t = this.buildTex[type];
    this.ghost.texture = t.tex;
    this.ghost.anchor.set(t.ax, t.ay);
    this._placeGhost();
  }
  /** Felder von a nach b, Schritt für Schritt entlang der Kachelachsen (lückenlos) */
  static lineBetween(a, b, max = 80) {
    const out = [{ x: a.x, y: a.y }];
    let x = a.x, y = a.y;
    const dx = b.x - a.x, dy = b.y - a.y, n = Math.abs(dx) + Math.abs(dy);
    for (let i = 1; i <= n && out.length < max; i++) {
      // Fortschritt entlang der Geraden: die Achse nehmen, die weiter zurückliegt
      const fx = dx ? (x - a.x) / dx : 1, fy = dy ? (y - a.y) / dy : 1;
      if (fx <= fy && x !== b.x) x += Math.sign(dx); else if (y !== b.y) y += Math.sign(dy); else x += Math.sign(dx);
      out.push({ x, y });
    }
    return out;
  }
  _drawLine(end) {
    const tiles = IsoRenderer.lineBetween(this.lineStart, end);
    this.lineTiles = tiles;
    this.lineGhosts ??= [];
    const key = new Set(tiles.map((t) => t.x + ',' + t.y));
    const has = (x, y) => key.has(x + ',' + y);
    tiles.forEach((t, k) => {
      let sp = this.lineGhosts[k];
      if (!sp) { sp = new PIXI.Sprite(); this.lineGhosts.push(sp); this.camera.addChild(sp); }
      const m = (has(t.x + 1, t.y) ? 1 : 0) | (has(t.x, t.y + 1) ? 2 : 0) | (has(t.x - 1, t.y) ? 4 : 0) | (has(t.x, t.y - 1) ? 8 : 0);
      const tex = this.buildTex[this.ghostType + ':m' + m] ?? this.buildTex[this.ghostType];
      sp.texture = tex.tex; sp.anchor.set(tex.ax, tex.ay);
      const i = t.y * this.world.w + t.x;
      const p = this.tileToScreen(t.x, t.y, this.centerH[i]);
      sp.position.set(p.x, p.y);
      const ok = this.ghostValid ? this.ghostValid(t.x, t.y) : true;
      sp.tint = ok ? 0xc8ffc8 : 0xff8080; sp.alpha = ok ? 0.9 : 0.5;
      sp.visible = true;
    });
    for (let k = tiles.length; k < this.lineGhosts.length; k++) this.lineGhosts[k].visible = false;
    this.ghost.visible = false;
    this.onLineChange?.(tiles);
  }
  _clearLine() {
    for (const sp of this.lineGhosts ?? []) sp.visible = false;
    this.lineTiles = null;
    this.onLineChange?.(null);
  }
  _placeGhost() {
    if (this.lineStart) return;
    if (!this.ghostType || !this.hover) { this.ghost.visible = false; return; }
    const i = this.hover.y * this.world.w + this.hover.x;
    const p = this.tileToScreen(this.hover.x, this.hover.y, this.centerH[i]);
    this.ghost.position.set(p.x, p.y);
    const ok = this.ghostValid ? this.ghostValid(this.hover.x, this.hover.y) : true;
    this.ghost.tint = ok ? 0xc8ffc8 : 0xff8080;
    this.ghost.alpha = ok ? 0.85 : 0.6;
    this.ghost.visible = true;
  }

  // ---------- Tageszeit, Wetter, Jahreszeit ----------
  /** hour 0..24, doy = Tag im Jahr (0..119), weather = klar|wolken|regen|sturm|schnee */
  setEnvironment(hour, doy, weather, smog = 0) {
    this.env = { hour, doy, weather, smog };
    const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const snow = doy >= 88 ? sm(88, 95, doy) * (1 - sm(115, 119.5, doy)) : 0;
    const autumn = sm(60, 70, doy) * (1 - sm(86, 94, doy));
    this.shader.uniforms.uSnow = snow;
    this.shader.uniforms.uAutumn = autumn;
    const st = doy < 30 ? 0 : doy < 64 ? 1 : doy < 90 ? 2 : 3;
    if (st !== this.seasonState) {
      this.seasonState = st;
      for (const c of this.chunks ?? []) {
        if (!c.built) continue;
        for (const cont of [c.big, c.small]) for (const sp of cont.children) if (sp.fk) this._seasonTint(sp);
        if (c.big.cacheAsBitmap) { c.big.cacheAsBitmap = false; this._viewDirty = true; }
      }
    }
  }

  _dayColor(h) {
    const K = [[0, 0x55649a], [4.6, 0x55649a], [6, 0xd6aea4], [7.4, 0xffffff], [16.8, 0xffffff], [18.6, 0xffd2a0], [20, 0x9080ac], [21.4, 0x55649a], [24, 0x55649a]];
    for (let i = 0; i < K.length - 1; i++) {
      if (h >= K[i][0] && h <= K[i + 1][0]) return ART.mixC(K[i][1], K[i + 1][1], (h - K[i][0]) / (K[i + 1][0] - K[i][0]));
    }
    return 0xffffff;
  }

  _animate() {
    const now = performance.now();
    const W = this.app.screen.width, H = this.app.screen.height;
    const dt = Math.min(0.05, this.app.ticker.deltaMS / 1000);
    if (this.wave || this.waveFx?.length) this._animateWave(dt);
    // Tageslicht
    let col = this._dayColor(this.env.hour);
    const wk = this.env.weather;
    const dim = { klar: 1, wolken: 0.9, regen: 0.78, sturm: 0.62, schnee: 0.92 }[wk] ?? 1;
    if (dim < 1) col = ART.mixC(ART.shadeC(col, dim), ART.mixC(col, 0x8a96a8, 0.5), 0.3);
    // Smog der Industrie: bräunlicher Dunst
    if (this.env.smog > 0.02) col = ART.mixC(col, 0xc8b090, Math.min(0.4, this.env.smog * 0.4));
    if (this.rockets?.length) this._animateRockets(dt);
    this.nightOverlay.tint = col;
    this.nightOverlay.width = W; this.nightOverlay.height = H;
    this.nightOverlay.visible = col !== 0xffffff;
    const lum = (((col >> 16) & 255) * 0.3 + ((col >> 8) & 255) * 0.55 + (col & 255) * 0.15) / 255;
    const night = Math.max(0, Math.min(1, (0.97 - lum) / 0.55));
    // Lichter folgen der Kamera
    this.lights.position.copyFrom(this.camera.position);
    this.lights.scale.copyFrom(this.camera.scale);
    const hi = this.quality === 'hoch';
    for (const f of this.fires) {
      const burning = !!f.b.burning;
      const vis = f.chunk.node.visible;
      const fl = 0.85 + 0.15 * Math.sin(now / 90 + f.phase) * Math.sin(now / 37 + f.phase * 2);
      f.flame.visible = burning;
      f.ember.visible = !burning;
      if (burning && vis) {
        f.flame.texture = this.fireTex.frames[Math.floor(now / 85 + f.phase) % this.fireTex.frames.length].tex;
        f.flame.scale.set(0.9 + 0.12 * fl, 0.85 + 0.25 * fl);
      }
      f.glow.visible = burning && vis && night > 0.02;
      f.glow.alpha = night * 0.95 * fl;
      f.glow.scale.set((2.2 + 0.25 * fl) * (0.7 + night * 0.5), (1.2 + 0.12 * fl) * (0.7 + night * 0.5));
      // Rauch
      if (hi && burning && vis) {
        if (f.smoke.length < 10 && Math.random() < dt * 4) {
          const s = new PIXI.Sprite(this.smokeTex);
          s.anchor.set(0.5);
          s.position.set(f.x + (Math.random() - 0.5) * 3, f.y - 12);
          s.life = 0; s.vx = 3 + Math.random() * 4;
          this.fx.addChild(s);
          f.smoke.push(s);
        }
      }
      for (let i = f.smoke.length - 1; i >= 0; i--) {
        const s = f.smoke[i];
        s.life += dt;
        s.y -= dt * 14; s.x += dt * s.vx;
        s.scale.set(0.3 + s.life * 0.45);
        s.alpha = Math.max(0, 0.5 * (1 - s.life / 3.2)) * (vis ? 1 : 0);
        if (s.life > 3.2 || !burning && s.alpha <= 0.01) { s.destroy(); f.smoke.splice(i, 1); }
      }
    }
    if (this.boats?.length) this._animateBoats(dt);
    // Schornsteinrauch: Werkstätten bei der Arbeit, Wohnhäuser in der kalten Jahreszeit und abends
    const coldSeason = this.env.doy >= 64 || this.env.doy < 6;
    const homeTime = coldSeason || this.env.hour < 8 || this.env.hour > 18;
    for (const f of this.smokers) {
      const vis = f.chunk.node.visible;
      const on = f.b.a || (f.home && homeTime);
      const dk = f.dark, maxN = dk ? 14 : 8, life = dk ? 5 : 3;
      if (hi && on && vis && f.smoke.length < maxN && Math.random() < dt * (dk ? 5 : 3)) {
        const sp = new PIXI.Sprite(this.smokeTex);
        sp.anchor.set(0.5);
        sp.position.set(f.x + (Math.random() - 0.5) * 1.5, f.y);
        sp.life = 0; sp.vx = 2 + Math.random() * 4;
        if (dk) sp.tint = Math.random() < 0.5 ? 0x4a4642 : 0x5e5a54;
        this.fx.addChild(sp);
        f.smoke.push(sp);
      }
      for (let i = f.smoke.length - 1; i >= 0; i--) {
        const sp = f.smoke[i];
        sp.life += dt;
        sp.y -= dt * (dk ? 13 : 11); sp.x += dt * sp.vx * (dk ? 1.4 : 1);
        sp.scale.set(dk ? 0.35 + sp.life * 0.55 : 0.22 + sp.life * 0.38);
        sp.alpha = Math.max(0, (dk ? 0.6 : 0.42) * (1 - sp.life / life)) * (vis ? 1 : 0);
        if (sp.life > life) { sp.destroy(); f.smoke.splice(i, 1); }
      }
    }
    // Wetter
    if (this.rain) {
      const rainy = wk === 'regen' || wk === 'sturm';
      this.rain.visible = rainy;
      this.snow.visible = wk === 'schnee';
      if (rainy) {
        this.rain.width = W; this.rain.height = H;
        const sp = wk === 'sturm' ? 1.6 : 1;
        this.rain.tilePosition.x -= dt * 120 * sp; this.rain.tilePosition.y += dt * 620 * sp;
        this.rain.alpha = wk === 'sturm' ? 0.75 : 0.45;
        this.rain.tileScale.set(hi ? 1 : 1.4);
      }
      if (wk === 'schnee') {
        this.snow.width = W; this.snow.height = H;
        this.snow.tilePosition.x += Math.sin(now / 1500) * dt * 20; this.snow.tilePosition.y += dt * 45;
        this.snow.alpha = 0.8;
      }
    }
  }

  // ---------- Raketenstart (Endspiel) ----------
  launchRocket(x, y) {
    if (!this.world) return;
    if (!this.rocketTex) this.rocketTex = ART.bake(this.app.renderer, (g) => rocketShape(g, 0, 0, 1));
    const c = this.tileToScreen(x, y, this.tileHeightPx(x, y));
    const sp = new PIXI.Sprite(this.rocketTex.tex);
    sp.anchor.set(this.rocketTex.ax, this.rocketTex.ay);
    sp.position.set(c.x + 4, c.y - 2);
    const flame = new PIXI.Sprite(this.fireTex.frames[0].tex);
    flame.anchor.set(this.fireTex.frames[0].ax, this.fireTex.frames[0].ay);
    flame.scale.set(0.9, -1.6);
    const glow = new PIXI.Sprite(this.glowTex ?? PIXI.Texture.WHITE);
    glow.anchor.set(0.5); glow.blendMode = PIXI.BLEND_MODES.ADD; glow.alpha = 0;
    this.fx.addChild(glow, flame, sp);
    (this.rockets ??= []).push({ sp, flame, glow, x0: c.x + 4, y0: c.y - 2, t: 0, v: 0, smoke: [] });
  }
  _animateRockets(dt) {
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.t += dt;
      const lift = r.t > 1.2; // erst Zündung, dann Abheben
      if (lift) { r.v += dt * (18 + r.t * 26); }
      const y = r.y0 - (lift ? r.v * (r.t - 1.2) : 0);
      r.sp.position.set(r.x0 + (lift ? Math.sin(r.t * 3) * 0.3 : 0), y);
      r.flame.texture = this.fireTex.frames[Math.floor(r.t * 14) % this.fireTex.frames.length].tex;
      r.flame.position.set(r.x0, y + 1);
      r.flame.scale.set(0.9 + Math.random() * 0.2, -(1.4 + Math.min(1.8, r.t * 0.6) + Math.random() * 0.3));
      r.glow.position.set(r.x0, y + 4);
      r.glow.alpha = Math.min(0.9, r.t * 0.8);
      r.glow.scale.set(0.9 + Math.random() * 0.15, 0.5);
      r.glow.tint = 0xffb060;
      // Rauchsäule und Bodenwolke
      if (Math.random() < dt * 30) {
        const s = new PIXI.Sprite(this.smokeTex);
        s.anchor.set(0.5); s.position.set(r.x0 + (Math.random() - 0.5) * 3, y + 4);
        s.life = 0; s.vx = (Math.random() - 0.5) * (lift && r.t < 2.5 ? 40 : 8); s.tint = 0xeeeeee;
        this.fx.addChildAt(s, 0); r.smoke.push(s);
      }
      for (let k = r.smoke.length - 1; k >= 0; k--) {
        const s = r.smoke[k];
        s.life += dt; s.x += s.vx * dt; s.y += dt * 2;
        s.scale.set(0.5 + s.life * 1.1); s.alpha = Math.max(0, 0.7 * (1 - s.life / 4));
        if (s.life > 4) { s.destroy(); r.smoke.splice(k, 1); }
      }
      if (r.t > 9) {
        r.sp.visible = r.flame.visible = r.glow.visible = false;
        if (!r.smoke.length) { r.sp.destroy(); r.flame.destroy(); r.glow.destroy(); this.rockets.splice(i, 1); }
      }
    }
  }

  // ---------- Overlay: Hover & Auswahl ----------
  // ---------- Welle des Fortschritts (Stufenaufstieg) ----------
  startWave(x, y) {
    if (!this.world) return;
    const w = this.world;
    const max = Math.max(Math.hypot(x, y), Math.hypot(w.w - x, y), Math.hypot(x, w.h - y), Math.hypot(w.w - x, w.h - y)) + 4;
    this.wave = { x, y, r: 0, max, hold: true, pending: new Map() };
    if (!this.waveG) {
      this.waveG = new PIXI.Graphics();
      this.waveG.blendMode = PIXI.BLEND_MODES.ADD;
      this.waveLayer = new PIXI.Container();
      this.camera.addChild(this.waveG, this.waveLayer);
    }
    this.waveFx ??= [];
  }
  _animateWave(dt) {
    const wv = this.wave;
    if (wv && !wv.hold) {
      wv.r += dt * (9 + wv.r * 0.35); // langsam los, dann immer schneller über die Karte
      const dirty = new Set();
      for (const [id, b] of wv.pending) {
        if (Math.hypot(b.x - wv.x, b.y - wv.y) > wv.r) continue;
        wv.pending.delete(id);
        if (!this.bmap.has(id)) continue;
        this.bmap.set(id, b);
        const c = this.chunkGrid[Math.floor(b.y / CHUNK) * this.chunkW + Math.floor(b.x / CHUNK)];
        if (c) dirty.add(c);
        if (c?.node.visible) this._waveBurst(b.x, b.y);
      }
      for (const c of dirty) if (c.built) this._fillChunk(c);
      if (wv.r > wv.max && !wv.pending.size) { this.wave = null; this.waveG.clear(); }
    }
    const g = this.waveG;
    if (this.wave && !this.wave.hold) {
      const r = this.wave.r, k = Math.max(0, 1 - r / this.wave.max);
      const c = this.tileToScreen(this.wave.x, this.wave.y, this.tileHeightPx(Math.round(this.wave.x), Math.round(this.wave.y)));
      const rx = (TW / 2) * Math.SQRT2, ry = (TH / 2) * Math.SQRT2;
      g.clear();
      // Lichtband mit weichem Rand, innen ein schwacher Nachglanz
      for (const [dr, wdt, a, col] of [[-5, 40, 0.05, 0xffb050], [-2.2, 26, 0.1, 0xffc870], [-0.8, 14, 0.2, 0xffdc90], [0, 5, 0.55, 0xfff4d0]]) {
        const rr = Math.max(0.1, r + dr);
        g.lineStyle(wdt / Math.max(0.35, this.zoom), col, a * (0.35 + 0.65 * k));
        g.drawEllipse(c.x, c.y, rr * rx, rr * ry);
      }
      g.lineStyle(0);
    } else if (g && !this.wave) g.clear();
    // Funken und Staub an umgebauten Gebäuden
    for (let i = this.waveFx.length - 1; i >= 0; i--) {
      const f = this.waveFx[i];
      f.t += dt;
      const p = f.t / f.life;
      if (p >= 1) { f.sp.destroy(); this.waveFx.splice(i, 1); continue; }
      f.sp.x += f.vx * dt; f.sp.y += f.vy * dt; f.vy += f.g * dt;
      f.sp.alpha = f.a * (p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85);
      if (f.grow) f.sp.scale.set(f.s0 + f.grow * p);
    }
  }
  _waveBurst(x, y) {
    if (this.waveFx.length > 260) return;
    const i = y * this.world.w + x;
    const c = this.tileToScreen(x, y, this.centerH[i]);
    const glow = new PIXI.Sprite(this.glowTex);
    glow.anchor.set(0.5); glow.blendMode = PIXI.BLEND_MODES.ADD; glow.tint = 0xffe0a0;
    glow.position.set(c.x, c.y - 14); glow.scale.set(0.35);
    this.waveLayer.addChild(glow);
    this.waveFx.push({ sp: glow, t: 0, life: 0.9, vx: 0, vy: -6, g: 0, a: 1, s0: 0.35, grow: 0.5 });
    for (let k = 0; k < 6; k++) {
      const d = new PIXI.Sprite(this.smokeTex);
      d.anchor.set(0.5); d.tint = 0xd8c8a8;
      d.position.set(c.x + (Math.random() - 0.5) * 24, c.y - 2 + (Math.random() - 0.5) * 8);
      d.scale.set(0.5 + Math.random() * 0.4);
      this.waveLayer.addChild(d);
      this.waveFx.push({ sp: d, t: 0, life: 1.1 + Math.random() * 0.6, vx: (Math.random() - 0.5) * 20, vy: -10 - Math.random() * 12, g: 4, a: 0.55, s0: 0.5, grow: 0.9 });
    }
    for (let k = 0; k < 10; k++) {
      const sp = new PIXI.Sprite(this.glowTex);
      sp.anchor.set(0.5); sp.blendMode = PIXI.BLEND_MODES.ADD; sp.tint = 0xfff0b0;
      sp.position.set(c.x + (Math.random() - 0.5) * 16, c.y - 10 - Math.random() * 14);
      sp.scale.set(0.05 + Math.random() * 0.04);
      this.waveLayer.addChild(sp);
      this.waveFx.push({ sp, t: 0, life: 0.8 + Math.random() * 0.7, vx: (Math.random() - 0.5) * 50, vy: -30 - Math.random() * 40, g: 60, a: 1 });
    }
  }

  /** Provinzkarte: Grenzen, Einfärbung nach Besitzer und Namen. null blendet sie aus. */
  setProvinces(data) {
    const L = this.provLayer;
    for (const c of L.removeChildren()) c.destroy({ children: true });
    this.provLabels = [];
    if (!data || !this.world) return;
    const w = this.world, ex = w.explored;
    const pm = computeProvMap(w, data.seeds);
    const fill = new PIXI.Graphics(), border = new PIXI.Graphics();
    const col = data.seeds.map((q) => (q.c ? hex(q.c) : null));
    for (let y = 0; y < w.h; y++) for (let x = 0; x < w.w; x++) {
      const i = y * w.w + x, k = pm[i];
      if (k < 0 || (ex && !ex[i])) continue;
      if (col[k] != null) {
        const p = [this.cornerToScreen(x, y), this.cornerToScreen(x + 1, y), this.cornerToScreen(x + 1, y + 1), this.cornerToScreen(x, y + 1)];
        fill.beginFill(col[k], 0.34); fill.drawPolygon(p[0].x, p[0].y, p[1].x, p[1].y, p[2].x, p[2].y, p[3].x, p[3].y); fill.endFill();
      }
      // Grenze rechts (x+1) und unten (y+1)
      if (x + 1 < w.w && pm[i + 1] !== k && pm[i + 1] >= 0) {
        const a = this.cornerToScreen(x + 1, y), b = this.cornerToScreen(x + 1, y + 1);
        border.lineStyle(3.2, 0xfff4d0, 0.9); border.moveTo(a.x, a.y); border.lineTo(b.x, b.y);
      }
      if (y + 1 < w.h && pm[i + w.w] !== k && pm[i + w.w] >= 0) {
        const a = this.cornerToScreen(x, y + 1), b = this.cornerToScreen(x + 1, y + 1);
        border.lineStyle(3.2, 0xfff4d0, 0.9); border.moveTo(a.x, a.y); border.lineTo(b.x, b.y);
      }
    }
    L.addChild(fill, border);
    this.provLabels = [];
    data.seeds.forEach((q) => {
      if (ex && !ex[q.y * w.w + q.x]) return;
      const t = new PIXI.Text(q.n, { fontFamily: 'Georgia, serif', fontSize: 30, fill: q.c ? hex(q.c) : 0xf4ecd8, stroke: 0x1a1410, strokeThickness: 5, fontWeight: '700', letterSpacing: 2 });
      t.resolution = 2;
      t.anchor.set(0.5, 1);
      const p = this.tileToScreen(q.x, q.y, this.tileHeightPx(q.x, q.y));
      t.position.set(p.x, p.y - 30);
      L.addChild(t);
      this.provLabels.push(t);
      this._provZoom = null;
    });
  }

  _drawOverlay() {
    const o = this.overlay;
    o.clear();
    const mark = (t, color, alpha, width) => {
      if (!t) return;
      const p = [this.cornerToScreen(t.x, t.y), this.cornerToScreen(t.x + 1, t.y), this.cornerToScreen(t.x + 1, t.y + 1), this.cornerToScreen(t.x, t.y + 1)];
      o.lineStyle(width / this.zoom, color, alpha);
      o.beginFill(color, 0.12);
      o.drawPolygon(p.flatMap((q) => [q.x, q.y]));
      o.endFill();
    };
    mark(this.hover, 0xffffff, 0.8, 1.5);
    mark(this.selected, 0xffd166, 1, 2.5);
  }

  // ---------- Kamera ----------
  centerOn(x, y) {
    const p = this.tileToScreen(x, y, 0);
    const W = this.app.screen.width, H = this.app.screen.height;
    this.camera.position.set(W / 2 - p.x * this.zoom, H / 2 - p.y * this.zoom);
    this._cameraChanged();
  }

  /** Welt-Kachel im Bildschirmzentrum (für Speichern & Minimap). */
  getCenterTile() {
    const W = this.app.screen.width, H = this.app.screen.height;
    const p = this.camera.toLocal(new PIXI.Point(W / 2, H / 2));
    return {
      x: (p.x / (TW / 2) + p.y / (TH / 2)) / 2,
      y: (p.y / (TH / 2) - p.x / (TW / 2)) / 2,
    };
  }

  getCameraState() {
    const c = this.getCenterTile();
    return { x: +c.x.toFixed(2), y: +c.y.toFixed(2), zoom: +this.zoom.toFixed(3) };
  }

  setCameraState(cam) {
    if (!cam) return;
    this.setZoom(cam.zoom ?? 1, null, true);
    this.centerOn(cam.x, cam.y);
  }

  setZoom(z, anchor, silent) {
    const nz = Math.max(0.25, Math.min(3, z));
    const W = this.app.screen.width, H = this.app.screen.height;
    const a = anchor || { x: W / 2, y: H / 2 };
    const before = this.camera.toLocal(new PIXI.Point(a.x, a.y));
    this.zoom = nz;
    this.camera.scale.set(nz);
    this._viewDirty = true;
    const after = this.camera.toGlobal(before);
    this.camera.position.x += a.x - after.x;
    this.camera.position.y += a.y - after.y;
    this._drawOverlay();
    if (!silent) this._cameraChanged();
  }

  panBy(dx, dy) {
    this.camera.position.x += dx;
    this.camera.position.y += dy;
    this._cameraChanged();
  }

  _cameraChanged() {
    this._clampCamera();
    this._viewDirty = true;
    this.onCameraChange?.();
  }

  _clampCamera() {
    const w = this.world;
    if (!w) return;
    const c = this.getCenterTile();
    const cx = Math.max(-4, Math.min(w.w + 4, c.x)), cy = Math.max(-4, Math.min(w.h + 4, c.y));
    if (cx !== c.x || cy !== c.y) {
      const p = this.tileToScreen(cx, cy, 0);
      const W = this.app.screen.width, H = this.app.screen.height;
      this.camera.position.set(W / 2 - p.x * this.zoom, H / 2 - p.y * this.zoom);
    }
  }

  // ---------- Eingabe ----------
  _bindInput() {
    const view = this.app.view;
    view.style.touchAction = 'none';
    const pointers = new Map();
    let dragging = false, downPos = null, pinchDist = 0;
    this.keys = new Set();

    view.addEventListener('pointerdown', (e) => {
      view.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      downPos = { x: e.offsetX, y: e.offsetY };
      dragging = false;
      // Linien-Bau (Hecke, Zaun, Mauer): Ziehen setzt mehrere Felder statt die Karte zu verschieben
      this.lineStart = e.button === 0 && pointers.size === 1 && this.ghostType && this.isLine?.(this.ghostType) ? this.pick(e.offsetX, e.offsetY) : null;
      if (this.lineStart) this._drawLine(this.lineStart);
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });
    view.addEventListener('pointermove', (e) => {
      const prev = pointers.get(e.pointerId);
      if (prev) {
        if (pointers.size === 2) {
          pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
          const [a, b] = [...pointers.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinchDist > 0) this.setZoom(this.zoom * (d / pinchDist), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
          pinchDist = d;
          dragging = true;
          return;
        }
        const dx = e.offsetX - prev.x, dy = e.offsetY - prev.y;
        if (this.lineStart) {
          pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
          const t = this.pick(e.offsetX, e.offsetY);
          if (t && (t.x !== this.hover?.x || t.y !== this.hover?.y)) { this.hover = t; this._drawOverlay(); this._drawLine(t); }
          return;
        }
        if (!dragging && Math.hypot(e.offsetX - downPos.x, e.offsetY - downPos.y) > (this.ghostType ? 16 : 9)) dragging = true;
        if (dragging) this.panBy(dx, dy);
        pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      }
      const t = this.pick(e.offsetX, e.offsetY);
      if (t?.x !== this.hover?.x || t?.y !== this.hover?.y) {
        this.hover = t;
        this._drawOverlay();
        this._placeGhost();
        this.onHover?.(t);
      }
    });
    const up = (e) => {
      const wasPointer = pointers.has(e.pointerId);
      pointers.delete(e.pointerId);
      if (this.lineStart) {
        const tiles = e.type === 'pointerup' && e.button === 0 ? this.lineTiles : null;
        this.lineStart = null; this._clearLine();
        if (pointers.size === 0) dragging = false;
        if (tiles?.length) this.onLinePlace?.(tiles);
        return;
      }
      if (wasPointer && !dragging && e.type === 'pointerup' && e.button === 2) {
        this.onRightClick?.(this.pick(e.offsetX, e.offsetY), this.pickEntity(e.offsetX, e.offsetY));
      }
      if (wasPointer && !dragging && e.type === 'pointerup' && e.button === 0) {
        const t = this.pick(e.offsetX, e.offsetY);
        const ent = this.ghostType ? null : this.pickEntity(e.offsetX, e.offsetY);
        if (ent && this.onEntityClick?.(ent, t)) return;
        this.selected = t;
        this._drawOverlay();
        this.onSelect?.(t);
      }
      if (pointers.size === 0) dragging = false;
    };
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
    view.addEventListener('pointerleave', () => {
      if (this.hover) { this.hover = null; this._drawOverlay(); this.onHover?.(null); }
    });
    view.addEventListener('wheel', (e) => {
      e.preventDefault();
      const f = Math.exp(-e.deltaY * 0.0015);
      this.setZoom(this.zoom * f, { x: e.offsetX, y: e.offsetY });
    }, { passive: false });
    view.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('keydown', (e) => {
      if (e.target.closest('input, select, textarea')) return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  _update() {
    if (this.provLabels?.length && this._provZoom !== this.zoom) { this._provZoom = this.zoom; const sc = Math.min(1.4, 0.62 / Math.max(0.2, this.zoom)); for (const t of this.provLabels) t.scale.set(sc); }
    if (this._viewDirty) this._updateVisibility();
    else this._prebuild();
    if (!this.keys.size) return;
    const sp = 12 * this.app.ticker.deltaTime;
    let dx = 0, dy = 0;
    const k = this.keys;
    if (k.has('a') || k.has('arrowleft')) dx += sp;
    if (k.has('d') || k.has('arrowright')) dx -= sp;
    if (k.has('w') || k.has('arrowup')) dy += sp;
    if (k.has('s') || k.has('arrowdown')) dy -= sp;
    if (k.has('+') || k.has('=')) this.setZoom(this.zoom * 1.02);
    if (k.has('-')) this.setZoom(this.zoom / 1.02);
    if (dx || dy) this.panBy(dx, dy);
  }
}

// ---------- Minimap (Canvas 2D, auch für Vorschaubilder) ----------
export function drawMinimap(canvas, world, biomes) {
  const colors = biomes.map((b) => hex(b.color));
  const W = world.w, H = world.h;
  canvas.width = W + H;
  canvas.height = Math.ceil((W + H) / 2) + 2;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const d = img.data;
  const put = (px, py, c) => {
    if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return;
    const o = (py * canvas.width + px) * 4;
    d[o] = (c >> 16) & 255; d[o + 1] = (c >> 8) & 255; d[o + 2] = c & 255; d[o + 3] = 255;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let c = colors[world.biome[i]];
      const lvl = world.height[i];
      if (lvl > 0) c = shade(c, 0.9 + (lvl / 255) * 0.3);
      if (world.feature[i] && world.biome[i] > B.RIVER) c = mix(c, 0x1f3d1f, 0.18);
      if (world.explored && !world.explored[i]) c = mix(0x1a2029, c, 0.12);
      const px = x - y + H - 1, py = (x + y) >> 1;
      put(px, py, c); put(px + 1, py, c);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { tileToMini: (x, y) => ({ x: x - y + H, y: (x + y) / 2 }), miniToTile: (mx, my) => ({ x: (mx - H + 2 * my) / 2, y: (2 * my - mx + H) / 2 }) };
}

export { FLAG_RIVER };
