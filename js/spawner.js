import { DIRS, LAND, COLORS, CARS_PER_HOUSE, WEEK_LEN } from './config.js';

// Decides when and where houses and destinations (the depots) appear.

const UNDER_FLYOVER = 40; // score lost by spots under a flyover: a last resort
const TRIP_TIME = 13; // rough round trip used to judge how many houses a colour needs

export class Spawner {
  constructor(sim) {
    this.sim = sim;
    this.nextDest = 0;
    this.nextHouse = 0.8;
    this.destCount = 0;
    this.regions = labelRegions(sim.terrain);
  }

  update() {
    const { sim } = this;
    if (sim.time >= this.nextDest) {
      const spawned = this.spawnDest();
      this.destCount += spawned ? 1 : 0;
      const week = sim.time / WEEK_LEN;
      const gap = this.destCount === 1 ? 26 : this.destCount === 2 ? 44 : 46 - Math.min(16, week * 2.2);
      this.nextDest = sim.time + (spawned ? gap * sim.rng.range(0.85, 1.15) : 6);
    }
    if (sim.time >= this.nextHouse) {
      const color = this.neediestColor();
      if (color !== null) this.spawnHouse(color);
      const early = sim.time < 6;
      this.nextHouse = sim.time + (early ? 1.2 : sim.rng.range(3.5, 7));
    }
  }

  neediestColor() {
    const { sim } = this;
    let best = null;
    let most = 0;
    for (let c = 0; c < COLORS.length; c++) {
      const dests = sim.dests.filter((d) => d.color === c);
      if (!dests.length) continue;
      const rate = dests.reduce((sum, d) => sum + sim.parcelRate(d), 0);
      const want = Math.ceil((rate * TRIP_TIME * 1.55) / CARS_PER_HOUSE) + 1;
      const gap = want - sim.houses.filter((h) => h.color === c).length;
      if (gap > most) { most = gap; best = c; }
    }
    return best;
  }

  pickColor() {
    const { sim } = this;
    const count = COLORS.map((_, c) => sim.dests.filter((d) => d.color === c).length);
    const used = count.filter(Boolean).length;
    const limit = Math.min(COLORS.length, 2 + Math.floor(sim.time / (WEEK_LEN * 0.8)));
    if (used < limit && (used < 2 || sim.rng.next() < 0.6)) return count.findIndex((n) => !n);
    const low = Math.min(...count.filter(Boolean));
    return sim.rng.pick(count.map((n, c) => c).filter((c) => count[c] && count[c] <= low + 1));
  }

  // Early on, a colour keeps to one bank so it can be served without a bridge.
  regionPenalty(region, others) {
    if (!others.length || others.includes(region)) return 0;
    return this.sim.time < WEEK_LEN * 1.5 ? 1000 : 5;
  }

  spawnHouse(color) {
    const { sim } = this;
    const { x0, y0, x1, y1 } = sim.rect;
    const mates = sim.houses.filter((h) => h.color === color);
    const dests = sim.dests.filter((d) => d.color === color);
    const homeRegions = dests.map((d) => this.regions[d.stub]);
    let best = null;
    let bestScore = -Infinity;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const cell = x + y * sim.w;
        if (!this.isFree(cell) || !this.houseFits(x, y)) continue;
        const near = Math.min(99, ...mates.map((h) => Math.hypot(h.x - x, h.y - y)));
        const goal = Math.min(...dests.map((d) => Math.hypot(d.cx - x, d.cy - y)));
        let score = sim.rng.next() * 7;
        if (mates.length) score -= Math.max(0, near - 1.5) * 0.7;
        if (goal < 5) score -= (5 - goal) * 4;
        score -= Math.max(0, goal - 11) * 0.5;
        score -= this.regionPenalty(this.regions[cell], homeRegions);
        if (sim.flyoverNear(x, y, 0.7)) score -= UNDER_FLYOVER;
        if (score > bestScore) { bestScore = score; best = cell; }
      }
    }
    if (best === null || bestScore < -500) return false;
    sim.addHouse(best, color);
    return true;
  }

  isFree(cell) {
    const { sim } = this;
    return sim.terrainAt(cell) === LAND && !sim.build[cell] && !sim.net.nodes.has(cell);
  }

  openSides(x, y, blocked) {
    let n = 0;
    for (const [dx, dy] of DIRS) {
      const cell = this.sim.cellAt(x + dx, y + dy);
      if (cell >= 0 && cell !== blocked && this.sim.terrainAt(cell) === LAND && !this.sim.build[cell]) n++;
    }
    return n;
  }

  houseFits(x, y) {
    const { sim } = this;
    if (this.openSides(x, y, -1) < 4) return false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const cell = sim.cellAt(x + dx, y + dy);
        if (cell < 0) continue;
        const other = sim.build[cell];
        if (other && other.type === 'dest') return false;
        const node = sim.net.nodes.get(cell);
        if (node && node.fixed) return false;
        if (other && other.type === 'house' && this.openSides(other.x, other.y, x + y * sim.w) < 3) return false;
      }
    }
    return true;
  }

  spawnDest() {
    const { sim } = this;
    const color = this.pickColor();
    const mates = sim.houses.filter((h) => h.color === color);
    const homeRegions = [...mates.map((h) => this.regions[h.cell]), ...sim.dests.filter((d) => d.color === color).map((d) => this.regions[d.stub])];
    const size = this.regionSizes();
    let best = null;
    let bestScore = -Infinity;
    for (const margin of [1, 0]) {
      for (let y = sim.rect.y0; y <= sim.rect.y1; y++) {
        for (let x = sim.rect.x0; x <= sim.rect.x1; x++) {
          for (let turn = 0; turn < 4; turn++) {
            const plan = this.planDest(x, y, turn, margin);
            if (!plan) continue;
            const region = this.regions[plan.stub];
            if ((size.get(region) || 0) < 34) continue;
            let score = sim.rng.next() * 8;
            for (const h of mates) score -= Math.max(0, 6 - Math.hypot(h.x - plan.cx, h.y - plan.cy)) * 1.6;
            for (const d of sim.dests) score -= Math.max(0, 6 - Math.hypot(d.cx - plan.cx, d.cy - plan.cy)) * 1.4;
            score -= this.regionPenalty(region, homeRegions);
            if (plan.cells.some((c) => sim.flyoverNear(c % sim.w, Math.floor(c / sim.w), 0.7))) score -= UNDER_FLYOVER;
            if (!sim.dests.length) score += (size.get(region) || 0) * 0.06;
            if (score > bestScore) { bestScore = score; best = plan; }
          }
        }
      }
      if (best) break;
    }
    if (!best || bestScore < -500) return false;
    sim.addDest(best, color);
    return true;
  }

  regionSizes() {
    const { sim } = this;
    const size = new Map();
    for (let y = sim.rect.y0; y <= sim.rect.y1; y++) {
      for (let x = sim.rect.x0; x <= sim.rect.x1; x++) {
        const r = this.regions[x + y * sim.w];
        if (r) size.set(r, (size.get(r) || 0) + 1);
      }
    }
    return size;
  }

  // A destination is a 2x2 building with a 1x2 car park on one side. `turn`
  // is the direction from the building to the car park. (x, y) is the corner.
  planDest(x, y, turn, margin) {
    const { sim } = this;
    const [px, py] = DIRS[turn * 2];
    const across = px !== 0;
    const w = across ? 3 : 2;
    const h = across ? 2 : 3;
    const { x0, y0, x1, y1 } = sim.rect;
    if (x + w - 1 > x1 || y + h - 1 > y1) return null;
    for (let j = -margin; j < h + margin; j++) {
      for (let i = -margin; i < w + margin; i++) {
        const cell = sim.cellAt(x + i, y + j);
        const inside = i >= 0 && j >= 0 && i < w && j < h;
        if (cell < 0) { if (inside) return null; continue; }
        if (inside ? !this.isFree(cell) : sim.build[cell]) return null;
        if (!inside) { const n = sim.net.nodes.get(cell); if (n && n.fixed) return null; }
      }
    }
    // The lot strip is the end of the footprint that `turn` points at.
    const lx = px > 0 ? x + w - 1 : x;
    const ly = py > 0 ? y + h - 1 : y;
    const lots = across ? [[lx, ly], [lx, ly + 1]] : [[lx, ly], [lx + 1, ly]];
    const [ex, ey] = lots[(x * 7 + y * 3 + turn) & 1];
    const sx = ex + px;
    const sy = ey + py;
    if (sx < x0 || sy < y0 || sx > x1 || sy > y1) return null;
    const stub = sx + sy * sim.w;
    if (!this.isFree(stub)) return null;
    let open = 0;
    for (const [dx, dy] of DIRS) {
      const c = sim.cellAt(sx + dx, sy + dy);
      if (c >= 0 && this.isInRect(sx + dx, sy + dy) && sim.terrainAt(c) === LAND && !sim.build[c]) open++;
    }
    if (open < 5) return null;
    const cells = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) cells.push(x + i + (y + j) * sim.w);
    return {
      x, y, w, h, turn, cells, stub,
      entry: ex + ey * sim.w,
      cx: x + (w - 1) / 2 - px * 0.5, // middle of the 2x2 building
      cy: y + (h - 1) / 2 - py * 0.5,
      lotX: (lots[0][0] + lots[1][0]) / 2,
      lotY: (lots[0][1] + lots[1][1]) / 2,
    };
  }

  isInRect(x, y) {
    const { x0, y0, x1, y1 } = this.sim.rect;
    return x >= x0 && y >= y0 && x <= x1 && y <= y1;
  }
}

function labelRegions(terrain) {
  const { w, h } = terrain;
  const out = new Int16Array(w * h);
  let id = 0;
  for (let i = 0; i < w * h; i++) {
    if (out[i] || terrain.at(i % w, Math.floor(i / w)) !== LAND) continue;
    id++;
    const stack = [i];
    out[i] = id;
    while (stack.length) {
      const c = stack.pop();
      const x = c % w;
      const y = Math.floor(c / w);
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        const n = nx + ny * w;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || out[n] || terrain.at(nx, ny) !== LAND) continue;
        out[n] = id;
        stack.push(n);
      }
    }
  }
  return out;
}
