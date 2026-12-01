// Isometrische Darstellung mit PixiJS (global PIXI, aus vendor/pixi.min.js).
// Zeichnet nur, was im Weltzustand steht. Keine Spiellogik.

import { hash2 } from './rng.js';
import { F, B, FLAG_RIVER } from './worldgen.js';

export const TW = 64;      // Kachelbreite
export const TH = 32;      // Kachelhöhe
export const HSTEP = 7;    // Pixel pro Höhenstufe
const CHUNK = 16;
const BASE_DEPTH = 3;      // Sockel unter der Karte (Diorama-Optik)

const hex = (s) => parseInt(s.slice(1), 16);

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

export class IsoRenderer {
  constructor(host, biomes) {
    this.host = host;
    this.biomeColor = biomes.map((b) => hex(b.color));
    this.app = new PIXI.Application({
      resizeTo: host,
      backgroundColor: 0x0f1a24,
      antialias: true,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
    });
    host.appendChild(this.app.view);
    this.camera = new PIXI.Container();
    this.terrain = new PIXI.Container();
    this.terrain.sortableChildren = false;
    this.overlay = new PIXI.Graphics();
    this.camera.addChild(this.terrain, this.overlay);
    this.app.stage.addChild(this.camera);
    this.zoom = 1;
    this.world = null;
    this.chunks = [];
    this.hover = null;
    this.selected = null;
    this.onHover = null;
    this.onSelect = null;
    this.onCameraChange = null;
    this._bindInput();
    this.app.ticker.add(() => this._update());
  }

  // ---------- Koordinaten ----------
  tileToScreen(x, y, lvl = 0) {
    return { x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) - lvl * HSTEP };
  }

  levelAt(x, y) {
    const w = this.world;
    if (!w || x < 0 || y < 0 || x >= w.w || y >= w.h) return -BASE_DEPTH;
    return w.height[y * w.w + x];
  }

  /** Bildschirmpunkt -> Kachel, berücksichtigt Höhe (vorne liegende hohe Kacheln verdecken). */
  pick(px, py) {
    const w = this.world;
    if (!w) return null;
    const p = this.camera.toLocal(new PIXI.Point(px, py));
    // Kandidaten entlang der Blickrichtung, vorne (größeres x+y) zuerst
    const fx = (p.x / (TW / 2) + p.y / (TH / 2)) / 2;
    const fy = (p.y / (TH / 2) - p.x / (TW / 2)) / 2;
    const maxShift = Math.ceil((15 * HSTEP) / TH) + 1;
    for (let d = maxShift; d >= 0; d--) {
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1]]) {
        const tx = Math.floor(fx) + d + ox, ty = Math.floor(fy) + d + oy;
        if (tx < 0 || ty < 0 || tx >= w.w || ty >= w.h) continue;
        const lvl = w.height[ty * w.w + tx];
        const c = this.tileToScreen(tx, ty, lvl);
        const dx = Math.abs(p.x - c.x) / (TW / 2), dy = Math.abs(p.y - c.y) / (TH / 2);
        if (dx + dy <= 1) return { x: tx, y: ty };
      }
    }
    return null;
  }

  // ---------- Welt aufbauen ----------
  setWorld(world) {
    this.world = world;
    this.terrain.removeChildren().forEach((c) => c.destroy());
    this.chunks = [];
    const cw = Math.ceil(world.w / CHUNK), ch = Math.ceil(world.h / CHUNK);
    // Malreihenfolge: hintere Chunks zuerst (kleines cx+cy)
    const order = [];
    for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) order.push([cx, cy]);
    order.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]) || a[0] - b[0]);
    for (const [cx, cy] of order) {
      const g = new PIXI.Graphics();
      this._drawChunk(g, cx, cy);
      g.cullable = true;
      this.terrain.addChild(g);
      this.chunks.push(g);
    }
    this.hover = null;
    this.selected = null;
    this._drawOverlay();
  }

  _drawChunk(g, cx, cy) {
    const w = this.world;
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const x1 = Math.min(w.w, x0 + CHUNK), y1 = Math.min(w.h, y0 + CHUNK);
    // innerhalb des Chunks: Diagonalen von hinten nach vorne
    for (let s = x0 + y0; s <= x1 - 1 + y1 - 1; s++) {
      for (let x = x0; x < x1; x++) {
        const y = s - x;
        if (y < y0 || y >= y1) continue;
        this._drawTile(g, x, y);
      }
    }
  }

  _drawTile(g, x, y) {
    const w = this.world;
    const i = y * w.w + x;
    const lvl = w.height[i];
    const bio = w.biome[i];
    const isWater = bio <= B.RIVER;
    const c = this.tileToScreen(x, y, lvl);
    const hw = TW / 2, hh = TH / 2;

    // Grundfarbe mit leichter Variation je Kachel
    let col = this.biomeColor[bio];
    const v = hash2(x, y, 7);
    col = shade(col, 0.94 + v * 0.12);
    if (bio === B.DEEP || bio === B.OCEAN) {
      // Wassertiefe: Abstand zur Küste über Nachbarn grob schätzen
      col = shade(col, 0.96 + v * 0.06);
    }
    // Licht von links oben: Hang zur Kamera-Rückseite heller/dunkler
    if (!isWater) {
      const back = this.levelAt(x - 1, y) + this.levelAt(x, y - 1);
      const front = this.levelAt(x + 1, y) + this.levelAt(x, y + 1);
      const slope = (front - back) * 0.035;
      col = shade(col, Math.max(0.75, Math.min(1.18, 1 - slope + (lvl > 0 ? 0.01 * lvl : 0))));
    }

    // Seitenflächen (nur wenn der vordere Nachbar tiefer liegt)
    const lvLeft = this.levelAt(x, y + 1);   // vorne links
    const lvRight = this.levelAt(x + 1, y);  // vorne rechts
    const sideBase = isWater ? 0x24506e : this._earthColor(bio);
    if (lvLeft < lvl) {
      const d = (lvl - lvLeft) * HSTEP;
      g.beginFill(shade(sideBase, 0.62));
      g.drawPolygon([c.x - hw, c.y, c.x, c.y + hh, c.x, c.y + hh + d, c.x - hw, c.y + d]);
      g.endFill();
      if (!isWater && bio !== B.BEACH && lvl > 0) { // Grasnarbe
        g.beginFill(shade(col, 0.72));
        g.drawPolygon([c.x - hw, c.y, c.x, c.y + hh, c.x, c.y + hh + 3, c.x - hw, c.y + 3]);
        g.endFill();
      }
    }
    if (lvRight < lvl) {
      const d = (lvl - lvRight) * HSTEP;
      g.beginFill(shade(sideBase, 0.8));
      g.drawPolygon([c.x, c.y + hh, c.x + hw, c.y, c.x + hw, c.y + d, c.x, c.y + hh + d]);
      g.endFill();
      if (!isWater && bio !== B.BEACH && lvl > 0) {
        g.beginFill(shade(col, 0.86));
        g.drawPolygon([c.x, c.y + hh, c.x + hw, c.y, c.x + hw, c.y + 3, c.x, c.y + hh + 3]);
        g.endFill();
      }
    }

    // Oberseite
    g.beginFill(col);
    g.drawPolygon([c.x, c.y - hh, c.x + hw, c.y, c.x, c.y + hh, c.x - hw, c.y]);
    g.endFill();

    // Küstenschaum: Wasser neben Land
    if (bio === B.OCEAN) {
      const landN = this._isLand(x, y - 1), landW = this._isLand(x - 1, y);
      const landS = this._isLand(x, y + 1), landE = this._isLand(x + 1, y);
      g.lineStyle(2, 0xcfe6f0, 0.55);
      if (landN) { g.moveTo(c.x, c.y - hh + 2); g.lineTo(c.x + hw - 3, c.y); }
      if (landW) { g.moveTo(c.x - hw + 3, c.y); g.lineTo(c.x, c.y - hh + 2); }
      if (landS) { g.moveTo(c.x - hw + 3, c.y); g.lineTo(c.x, c.y + hh - 2); }
      if (landE) { g.moveTo(c.x, c.y + hh - 2); g.lineTo(c.x + hw - 3, c.y); }
      g.lineStyle(0);
    }
    // Fluss: hellere Mitte, damit er als Band lesbar ist
    if (bio === B.RIVER) {
      g.beginFill(shade(col, 1.12), 0.8);
      g.drawEllipse(c.x, c.y, hw * 0.45, hh * 0.45);
      g.endFill();
    }

    this._drawFeature(g, x, y, c, w.feature[i]);
  }

  _isLand(x, y) {
    const w = this.world;
    if (x < 0 || y < 0 || x >= w.w || y >= w.h) return false;
    return w.biome[y * w.w + x] > B.RIVER;
  }

  _earthColor(bio) {
    switch (bio) {
      case B.BEACH: case B.DESERT: return 0xc2a165;
      case B.MOUNTAIN: case B.SNOW: case B.TUNDRA: return 0x7a7168;
      case B.SWAMP: return 0x5a4a35;
      default: return 0x7b5a3a;
    }
  }

  _drawFeature(g, x, y, c, f) {
    if (!f) return;
    const r1 = hash2(x, y, 11), r2 = hash2(x, y, 23), r3 = hash2(x, y, 31);
    const spots = [[-12, -2], [10, -4], [0, 5], [-2, -9], [13, 4]];
    const count = (f === F.TREE || f === F.PINE || f === F.JUNGLE) ? 2 + Math.floor(r1 * 3) : 1 + Math.floor(r2 * 2);
    for (let k = 0; k < count; k++) {
      const sp = spots[(k + Math.floor(r3 * 5)) % spots.length];
      const px = c.x + sp[0] + (hash2(x + k, y, 41) - 0.5) * 6;
      const py = c.y + sp[1] + (hash2(x, y + k, 43) - 0.5) * 4;
      const s = 0.85 + hash2(x + k, y + k, 47) * 0.35;
      switch (f) {
        case F.TREE: this._tree(g, px, py, s); break;
        case F.PINE: this._pine(g, px, py, s); break;
        case F.JUNGLE: this._jungle(g, px, py, s); break;
        case F.ROCK: this._rock(g, px, py, s); break;
        case F.REED: this._reed(g, px, py, s); break;
        case F.BUSH: this._bush(g, px, py, s); break;
        case F.CACTUS: this._cactus(g, px, py, s); break;
        case F.ACACIA: this._acacia(g, px, py, s); break;
      }
    }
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
      const lvl = this.levelAt(t.x, t.y);
      const c = this.tileToScreen(t.x, t.y, lvl);
      o.lineStyle(width / this.zoom, color, alpha);
      o.beginFill(color, 0.12);
      o.drawPolygon([c.x, c.y - TH / 2, c.x + TW / 2, c.y, c.x, c.y + TH / 2, c.x - TW / 2, c.y]);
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
      if (lvl > 0) c = shade(c, 0.9 + lvl * 0.02);
      if (world.feature[i] && world.biome[i] > B.RIVER) c = mix(c, 0x1f3d1f, 0.18);
      const px = x - y + H - 1, py = (x + y) >> 1;
      put(px, py, c); put(px + 1, py, c);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { tileToMini: (x, y) => ({ x: x - y + H, y: (x + y) / 2 }), miniToTile: (mx, my) => ({ x: (mx - H + 2 * my) / 2, y: (2 * my - mx + H) / 2 }) };
}

export { FLAG_RIVER };
