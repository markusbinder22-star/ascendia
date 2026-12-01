// Wegfindung (A*) auf dem Kachelraster. Läuft im Worker.
// Kosten kommen aus den Biomen (moveCost); Meer und Seen sind nicht begehbar, Flüsse schon (Furt).

const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];

export class PathFinder {
  constructor(world, biomes) {
    this.W = world.w; this.H = world.h;
    this.world = world;
    const N = this.W * this.H;
    this.cost = new Float32Array(N);
    this.rebuild(biomes);
    this.g = new Float32Array(N);
    this.from = new Int32Array(N);
    this.seen = new Uint32Array(N);
    this.closed = new Uint32Array(N);
    this.gen = 0;
    this.heap = new Int32Array(N + 8);
    this.heapF = new Float32Array(N + 8);
  }

  rebuild(biomes) {
    const w = this.world;
    for (let i = 0; i < this.cost.length; i++) {
      const b = biomes[w.biome[i]];
      this.cost[i] = b.moveCost >= 99 ? Infinity : b.moveCost;
    }
  }

  passable(i) { return this.cost[i] < Infinity; }

  /** Pfad als Liste von Kachel-Indizes (ohne Start), oder null. maxNodes begrenzt die Rechenzeit. */
  find(sx, sy, tx, ty, maxNodes = 30000) {
    const W = this.W, H = this.H;
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return null;
    const start = sy * W + sx, goal = ty * W + tx;
    if (start === goal) return [];
    if (!this.passable(goal)) return null;
    const gen = ++this.gen;
    if (gen > 4e9) { this.seen.fill(0); this.closed.fill(0); this.gen = 1; }
    const g = this.g, from = this.from, seen = this.seen, closed = this.closed;
    const heap = this.heap, hf = this.heapF;
    let n = 0;
    const h = (i) => { const x = i % W, y = (i / W) | 0; const dx = Math.abs(x - tx), dy = Math.abs(y - ty); return (dx + dy + (1.414 - 2) * Math.min(dx, dy)) * 0.95; };
    const push = (i, f) => {
      let k = n++;
      while (k > 0) { const p = (k - 1) >> 1; if (hf[p] <= f) break; heap[k] = heap[p]; hf[k] = hf[p]; k = p; }
      heap[k] = i; hf[k] = f;
    };
    const pop = () => {
      const top = heap[0];
      const li = heap[--n], lf = hf[n];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= lf) break;
        heap[k] = heap[c]; hf[k] = hf[c]; k = c;
      }
      heap[k] = li; hf[k] = lf;
      return top;
    };
    g[start] = 0; seen[start] = gen; from[start] = -1;
    push(start, h(start));
    let expanded = 0;
    while (n > 0) {
      const cur = pop();
      if (closed[cur] === gen) continue;
      if (cur === goal) break;
      closed[cur] = gen;
      if (++expanded > maxNodes) return null;
      const cx = cur % W, cy = (cur / W) | 0;
      const cc = this.cost[cur];
      for (const [dx, dy, dl] of DIRS) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = ny * W + nx;
        const c = this.cost[ni];
        if (c === Infinity || closed[ni] === gen) continue;
        // keine Ecken über Wasser abschneiden
        if (dx && dy && (this.cost[cy * W + nx] === Infinity || this.cost[ny * W + cx] === Infinity)) continue;
        const ng = g[cur] + dl * (c + cc) * 0.5;
        if (seen[ni] !== gen || ng < g[ni]) {
          seen[ni] = gen; g[ni] = ng; from[ni] = cur;
          push(ni, ng + h(ni));
        }
      }
    }
    if (seen[goal] !== gen) return null;
    const path = [];
    for (let c = goal; c !== start; c = from[c]) path.push(c);
    return path.reverse();
  }
}
