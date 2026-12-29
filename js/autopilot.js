import { DIRS } from './config.js';
import { CLOSING_COST } from './network.js';

// A simple computer player. It builds the city behind the menu and is used by
// the tests to check that a run is playable from start to finish.
export class Autopilot {
  constructor(sim) {
    this.sim = sim;
    this.wait = 0.5;
  }

  update(dt) {
    this.wait -= dt;
    if (this.wait > 0 || this.sim.over) return;
    this.wait = 0.45;
    if (!this.linkHouse() && !this.linkDest()) this.relieve();
  }

  build(plan) {
    if (!plan || plan.tiles > this.sim.inv.road) return false;
    for (const step of plan.steps) {
      const r = step.span ? this.sim.buildSpan(step.span) : this.sim.connect(step.a, step.b);
      if (!r.ok) break;
    }
    return true;
  }

  linkHouse() {
    const { sim } = this;
    for (const house of sim.houses) {
      const dests = sim.dests.filter((d) => d.color === house.color);
      if (dests.some((d) => sim.net.field(d.entry)[house.cell] < CLOSING_COST)) continue;
      if (this.build(this.plan(house.cell, new Set(dests.map((d) => d.stub))))) return true;
    }
    return false;
  }

  // Joins any destination that some house of its colour cannot reach yet.
  linkDest() {
    const { sim } = this;
    for (const dest of sim.dests) {
      const dist = sim.net.field(dest.entry);
      const cut = sim.houses.filter((h) => h.color === dest.color && dist[h.cell] >= CLOSING_COST);
      const doors = cut.flatMap((h) => sim.net.nodes.get(h.cell).edges.map((e) => (e.a.cell === h.cell ? e.b.cell : e.a.cell)));
      if (doors.length && this.build(this.plan(dest.stub, new Set(doors)))) return true;
    }
    return false;
  }

  // Cheapest way to join a cell to one of the goals, reusing roads.
  plan(from, goals) {
    const { sim } = this;
    const dist = new Map([[from, 0]]);
    const prev = new Map();
    const open = new Set([from]);
    while (open.size) {
      let cell = -1;
      for (const c of open) if (cell < 0 || dist.get(c) < dist.get(cell)) cell = c;
      open.delete(cell);
      if (goals.has(cell)) return this.unwind(cell, prev);
      const x = cell % sim.w;
      const y = Math.floor(cell / sim.w);
      const visit = (to, cost, step) => {
        const d = dist.get(cell) + cost;
        if (d < (dist.get(to) ?? Infinity) - 1e-9) {
          dist.set(to, d);
          prev.set(to, { ...step, from: cell });
          open.add(to);
        }
      };
      DIRS.forEach(([dx, dy], dir) => {
        const to = sim.cellAt(x + dx, y + dy);
        const kind = sim.cellKind(to);
        const len = Math.hypot(dx, dy);
        if (kind === 'road' || kind === 'empty') {
          const joined = sim.net.edgeBetween(cell, to, 'road');
          const [diag] = sim.net.diagKeys(cell, to);
          if (!joined && diag !== undefined && sim.net.diag.has(diag)) return;
          visit(to, joined ? len * 0.35 : kind === 'road' ? len * 0.6 : len, { a: cell, b: to });
        } else if (cell !== from) {
          const span = sim.findSpan(cell, dir);
          if (span && sim.inv[span.kind] > 0) visit(span.b, 3 + span.cells.length * 0.4, { span });
        }
      });
      const node = sim.net.nodes.get(cell);
      if (node) {
        for (const e of node.edges) {
          if (e.kind === 'road' || e.closing) continue;
          visit(e.a === node ? e.b.cell : e.a.cell, e.len * 0.35, { built: true });
        }
      }
    }
    return null;
  }

  unwind(cell, prev) {
    const steps = [];
    let tiles = 0;
    for (let c = cell; prev.has(c); c = prev.get(c).from) {
      if (this.sim.cellKind(c) === 'empty') tiles++;
      if (!prev.get(c).built) steps.unshift(prev.get(c));
    }
    return { steps, tiles };
  }

  // Spends upgrades on the worst queues.
  relieve() {
    const { sim } = this;
    const busy = [...sim.net.nodes.values()]
      .filter((n) => n.kind === 'road' && !n.control && n.edges.length > 2 && n.queue.length > 1)
      .sort((a, b) => b.queue.length - a.queue.length);
    for (const node of busy) {
      if (sim.inv.roundabout && sim.toggleControl(node.cell, 'roundabout').ok) return;
      if (sim.inv.light && sim.toggleControl(node.cell, 'light').ok) return;
    }
    if (sim.inv.flyover && sim.inv.road >= 2) this.placeFlyover();
  }

  placeFlyover() {
    const { sim } = this;
    const dest = sim.dests.reduce((a, b) => (b.parcels > a.parcels ? b : a), sim.dests[0]);
    if (!dest || dest.parcels < 4) return;
    const dist = sim.net.field(dest.entry);
    const homes = sim.houses.filter((h) => h.color === dest.color && dist[h.cell] < CLOSING_COST).sort((a, b) => dist[b.cell] - dist[a.cell]);
    for (const h of homes) {
      const [edge] = sim.net.nodes.get(h.cell).edges;
      const near = edge.a.cell === h.cell ? edge.b.cell : edge.a.cell;
      if (dist[h.cell] > 8 && sim.buildFlyover(near, dest.stub).ok) return;
    }
  }
}
