// Isometrische Darstellung mit PixiJS (global PIXI, aus vendor/pixi.min.js).
// Zeichnet nur, was im Weltzustand steht. Keine Spiellogik.
//
// Gelände: Jede Kachel hat 4 Eckpunkte mit eigener Höhe (Mittelwert der angrenzenden Kacheln)
// plus einen Mittelpunkt. So entstehen weiche Hänge statt Stufen. Farben werden pro Eckpunkt
// gemischt (weiche Biom-Übergänge) und nach Hangneigung beleuchtet. Gezeichnet wird als
// PixiJS-Mesh mit Vertex-Farben: ein Draw-Call pro 16×16-Kachel-Block.

import { hash2 } from './rng.js';
import { F, B, FLAG_RIVER } from './worldgen.js';

export const TW = 64;        // Kachelbreite
export const TH = 32;        // Kachelhöhe
export const HSCALE = 0.5;   // Pixel pro feiner Höhenstufe (0..255 -> max ~128 px)
const CHUNK = 16;
const LOD_SMALL = 0.45;     // darunter werden Büsche, Steine, Schilf ausgeblendet
const LOD_CACHE = 0.42;     // darunter werden Bäume pro Block als ein Bild zwischengespeichert

const hex = (s) => parseInt(s.slice(1), 16);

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
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vW;
varying float vLight;
void main() {
  vW = aWorld;
  vLight = aLight;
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
uniform sampler2D uTiles;
uniform vec2 uSize;
uniform float uTime;
uniform vec3 uOcean;

uniform sampler2D uNoise; // vorberechnetes, kachelbares Rauschen (64 Einheiten pro Wiederholung)
// Rauschen per Textur statt per Rechnung: 1 Zugriff statt 4 Hash-Berechnungen pro Aufruf
float noise(vec2 p) { return texture2D(uNoise, p * (1.0 / 64.0)).r; }
float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.03 + 5.2) * 0.3 + noise(p * 4.01 + 9.7) * 0.2; }

vec4 tileAt(vec2 t) {
  if (t.x < 0.0 || t.y < 0.0 || t.x >= uSize.x || t.y >= uSize.y) return vec4(uOcean, 128.0 / 255.0);
  return texture2D(uTiles, (t + 0.5) / uSize);
}
float kindOf(vec4 c) { return floor(c.a * 255.0 / 32.0 + 0.5); }

void main() {
  vec2 w = vW;
  // ausgefranste Grenzen
  vec2 warp = vec2(fbm(w * 1.3 + vec2(3.1, 7.7)), fbm(w * 1.3 + vec2(11.3, 1.9))) - 0.5;
  warp = warp * 0.75 + (vec2(noise(w * 5.0), noise(w * 5.0 + 17.0)) - 0.5) * 0.22;
#ifdef LOW
  vec2 warpL = (vec2(noise(w * 1.3 + 3.1), noise(w * 1.3 + 11.3)) - 0.5) * 0.8;
  vec4 tileL = tileAt(floor(w + warpL + 0.5));
  float dl = kindOf(tileL) == 4.0 ? 0.97 + 0.04 * sin(w.x * 5.0 + uTime * 1.2) : 0.9 + 0.14 * noise(w * 6.0);
  gl_FragColor = vec4(tileL.rgb * dl * vLight, 1.0);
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
    gl_FragColor = vec4(col * d * mix(1.0, vLight, 0.4), 1.0);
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
  gl_FragColor = vec4(col * d * vLight, 1.0);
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
    this.camera.addChild(this.terrain, this.overlay);
    this.app.stage.addChild(this.camera);
    this.zoom = 1;
    this.world = null;
    this.hover = null;
    this.selected = null;
    this.onHover = null;
    this.onSelect = null;
    this.onCameraChange = null;
    this._bindInput();
    this.app.renderer.on('resize', () => { this._viewDirty = true; });
    this.app.ticker.add(() => { this.shader.uniforms.uTime = (performance.now() / 1000) % 3600; this._update(); });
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
    this.chunks = order.map(([cx, cy]) => {
      const node = new PIXI.Container();
      node.visible = false;
      this.terrain.addChild(node);
      return { cx, cy, node, built: false, bounds: this._chunkBounds(cx, cy), small: null };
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
    const { big, small } = this._buildChunkFeatures(c.cx, c.cy);
    c.node.addChild(big, small);
    c.small = small;
    c.big = big;
    big.cacheAsBitmapResolution = 0.75;
    small.visible = this.zoom >= LOD_SMALL;
    c.built = true;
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
      if (c.big && vis && c.big.cacheAsBitmap !== cache) {
        if (switches < 10) { c.big.cacheAsBitmap = cache; switches++; } else pending = true;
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
    const idx = new Uint16Array(nTiles * 12);
    let v = 0, t = 0;
    const put = (p, wx, wy, l) => {
      pos[v * 2] = p.x; pos[v * 2 + 1] = p.y;
      wld[v * 2] = wx; wld[v * 2 + 1] = wy;
      lig[v] = l;
      return v++;
    };
    for (let s = x0 + y0; s <= x1 - 1 + y1 - 1; s++) {
      for (let x = x0; x < x1; x++) {
        const y = s - x;
        if (y < y0 || y >= y1) continue;
        const i = y * w.w + x;
        const vT = put(this.cornerToScreen(x, y), x - 0.5, y - 0.5, this.cornerLight[y * CW + x]);
        const vR = put(this.cornerToScreen(x + 1, y), x + 0.5, y - 0.5, this.cornerLight[y * CW + x + 1]);
        const vB = put(this.cornerToScreen(x + 1, y + 1), x + 0.5, y + 0.5, this.cornerLight[(y + 1) * CW + x + 1]);
        const vL = put(this.cornerToScreen(x, y + 1), x - 0.5, y + 0.5, this.cornerLight[(y + 1) * CW + x]);
        const vC = put(this.tileToScreen(x, y, this.centerH[i]), x, y, this.centerLight[i]);
        idx.set([vT, vR, vC, vL, vT, vC, vR, vB, vC, vB, vL, vC], t);
        t += 12;
      }
    }
    const geom = new PIXI.Geometry()
      .addAttribute('aVertexPosition', pos, 2)
      .addAttribute('aWorld', wld, 2)
      .addAttribute('aLight', lig, 1)
      .addIndex(idx);
    return new PIXI.Mesh(geom, this.shader);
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
      .addIndex(new Uint16Array(idx));
    return new PIXI.Mesh(geom, this.shader);
  }

  /** Bäume, Felsen usw. einmal als Textur vorzeichnen; danach sind es nur noch Sprites. */
  _ensureFeatureTextures() {
    if (this.featTex) return;
    this.featTex = {};
    const draw = {
      [F.TREE]: (g) => this._tree(g, 0, 0, 1), [F.PINE]: (g) => this._pine(g, 0, 0, 1),
      [F.JUNGLE]: (g) => this._jungle(g, 0, 0, 1), [F.ROCK]: (g) => this._rock(g, 0, 0, 1),
      [F.REED]: (g) => this._reed(g, 0, 0, 1), [F.BUSH]: (g) => this._bush(g, 0, 0, 1),
      [F.CACTUS]: (g) => this._cactus(g, 0, 0, 1), [F.ACACIA]: (g) => this._acacia(g, 0, 0, 1),
    };
    for (const [f, fn] of Object.entries(draw)) {
      const g = new PIXI.Graphics();
      fn(g);
      const bnd = g.getLocalBounds();
      const tex = this.app.renderer.generateTexture(g, { resolution: 3, scaleMode: PIXI.SCALE_MODES.LINEAR });
      this.featTex[f] = { tex, ax: -bnd.x / bnd.width, ay: -bnd.y / bnd.height };
      g.destroy();
    }
  }

  /** Objekte eines Blocks als Sprites; Kleinkram (Büsche, Steine, Schilf) separat für Detailstufen. */
  _buildChunkFeatures(cx, cy) {
    const w = this.world;
    const big = new PIXI.Container(), small = new PIXI.Container();
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const x1 = Math.min(w.w, x0 + CHUNK), y1 = Math.min(w.h, y0 + CHUNK);
    const spots = [[-12, -2], [10, -4], [0, 5], [-2, -9], [13, 4]];
    for (let s = x0 + y0; s <= x1 - 1 + y1 - 1; s++) {
      for (let x = x0; x < x1; x++) {
        const y = s - x;
        if (y < y0 || y >= y1) continue;
        const i = y * w.w + x;
        const f = w.feature[i];
        if (!f) continue;
        const c = this.tileToScreen(x, y, this.centerH[i]);
        const r1 = hash2(x, y, 11), r2 = hash2(x, y, 23), r3 = hash2(x, y, 31);
        const isTree = f === F.TREE || f === F.PINE || f === F.JUNGLE;
        const count = isTree ? 2 + Math.floor(r1 * 3) : 1 + Math.floor(r2 * 2);
        const target = (f === F.ROCK || f === F.REED || f === F.BUSH) ? small : big;
        const ft = this.featTex[f];
        // innerhalb der Kachel von hinten nach vorne sortieren
        const items = [];
        for (let k = 0; k < count; k++) {
          const sp = spots[(k + Math.floor(r3 * 5)) % spots.length];
          items.push([c.x + sp[0] + (hash2(x + k, y, 41) - 0.5) * 6, c.y + sp[1] + (hash2(x, y + k, 43) - 0.5) * 4, k]);
        }
        items.sort((p, q) => p[1] - q[1]);
        for (const [px, py, k] of items) {
          const sc = 0.85 + hash2(x + k, y + k, 47) * 0.35;
          const sp = new PIXI.Sprite(ft.tex);
          sp.anchor.set(ft.ax, ft.ay);
          sp.position.set(px, py);
          sp.scale.set(sc);
          const v = 215 + Math.floor(hash2(x + k, y - k, 53) * 40);
          sp.tint = (v << 16) | (v << 8) | v;
          target.addChild(sp);
        }
      }
    }
    return { big, small };
  }

  _shadow(g, x, y, r) {
    g.beginFill(0x000000, 0.18);
    g.drawEllipse(x + 2, y + 1, r, r * 0.45);
    g.endFill();
  }
  _tree(g, x, y, s) {
    this._shadow(g, x, y, 7 * s);
    g.beginFill(0x5b3d24); g.drawRect(x - 1.5 * s, y - 7 * s, 3 * s, 7 * s); g.endFill();
    g.beginFill(0x3f7a2e); g.drawCircle(x, y - 12 * s, 7.5 * s); g.endFill();
    g.beginFill(0x5c9c3f); g.drawCircle(x - 2 * s, y - 14 * s, 4.5 * s); g.endFill();
  }
  _pine(g, x, y, s) {
    this._shadow(g, x, y, 6 * s);
    g.beginFill(0x4a3320); g.drawRect(x - 1.2 * s, y - 5 * s, 2.4 * s, 5 * s); g.endFill();
    g.beginFill(0x2d5a3a); g.drawPolygon([x, y - 24 * s, x + 7 * s, y - 4 * s, x - 7 * s, y - 4 * s]); g.endFill();
    g.beginFill(0x3d7049); g.drawPolygon([x, y - 24 * s, x + 1 * s, y - 4 * s, x - 7 * s, y - 4 * s]); g.endFill();
  }
  _jungle(g, x, y, s) {
    this._shadow(g, x, y, 8 * s);
    g.beginFill(0x4b3522); g.drawRect(x - 1.5 * s, y - 10 * s, 3 * s, 10 * s); g.endFill();
    g.beginFill(0x1f5e2c); g.drawEllipse(x, y - 15 * s, 10 * s, 7 * s); g.endFill();
    g.beginFill(0x2f7f3a); g.drawEllipse(x - 3 * s, y - 17 * s, 6 * s, 4 * s); g.endFill();
  }
  _acacia(g, x, y, s) {
    this._shadow(g, x, y, 9 * s);
    g.beginFill(0x5a4030); g.drawRect(x - 1 * s, y - 11 * s, 2 * s, 11 * s); g.endFill();
    g.beginFill(0x6f8a35); g.drawEllipse(x, y - 13 * s, 11 * s, 3.5 * s); g.endFill();
  }
  _bush(g, x, y, s) {
    g.beginFill(0x4f7d32); g.drawEllipse(x, y - 3 * s, 5 * s, 3.5 * s); g.endFill();
    g.beginFill(0x679a42); g.drawEllipse(x - 1.5 * s, y - 4.5 * s, 2.5 * s, 2 * s); g.endFill();
  }
  _rock(g, x, y, s) {
    g.beginFill(0x6b655d); g.drawPolygon([x - 6 * s, y, x - 4 * s, y - 6 * s, x + 2 * s, y - 8 * s, x + 6 * s, y - 2 * s, x + 4 * s, y + 1 * s]); g.endFill();
    g.beginFill(0x8f887e); g.drawPolygon([x - 4 * s, y - 6 * s, x + 2 * s, y - 8 * s, x + 1 * s, y - 3 * s, x - 3 * s, y - 2 * s]); g.endFill();
  }
  _reed(g, x, y, s) {
    g.lineStyle(1.2, 0x7a8a40, 1);
    for (let k = -2; k <= 2; k++) { g.moveTo(x + k * 2 * s, y); g.lineTo(x + k * 2.6 * s, y - (7 + Math.abs(k)) * s); }
    g.lineStyle(0);
  }
  _cactus(g, x, y, s) {
    g.beginFill(0x4d8a4a);
    g.drawRoundedRect(x - 1.8 * s, y - 12 * s, 3.6 * s, 12 * s, 1.5 * s);
    g.drawRoundedRect(x - 6 * s, y - 9 * s, 2.6 * s, 5 * s, 1.2 * s);
    g.drawRoundedRect(x + 3.4 * s, y - 10 * s, 2.6 * s, 5 * s, 1.2 * s);
    g.endFill();
  }

  // ---------- Overlay: Hover & Auswahl ----------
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
        if (!dragging && Math.hypot(e.offsetX - downPos.x, e.offsetY - downPos.y) > 5) dragging = true;
        if (dragging) this.panBy(dx, dy);
        pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
      }
      const t = this.pick(e.offsetX, e.offsetY);
      if (t?.x !== this.hover?.x || t?.y !== this.hover?.y) {
        this.hover = t;
        this._drawOverlay();
        this.onHover?.(t);
      }
    });
    const up = (e) => {
      const wasPointer = pointers.has(e.pointerId);
      pointers.delete(e.pointerId);
      if (wasPointer && !dragging && e.type === 'pointerup' && e.button === 0) {
        const t = this.pick(e.offsetX, e.offsetY);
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
      const px = x - y + H - 1, py = (x + y) >> 1;
      put(px, py, c); put(px + 1, py, c);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { tileToMini: (x, y) => ({ x: x - y + H, y: (x + y) / 2 }), miniToTile: (mx, my) => ({ x: (mx - H + 2 * my) / 2, y: (2 * my - mx + H) / 2 }) };
}

export { FLAG_RIVER };
