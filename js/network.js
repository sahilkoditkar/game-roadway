import { DIRS, LANE_OFF, RING_R, SPEED, MOTORWAY_SPEED } from './config.js';

// A closing road can still be used by a car that has no other way out, but the
// penalty keeps every new trip off it.
export const CLOSING_COST = 1000;

const RING_JOIN = 0.35; // radians between an arm and where it meets the ring
const SAMPLES = 12;

// One direction of travel along an edge. Positions run from 0 at the centre of
// the `from` node to edge.len at the centre of the `to` node.
class Lane {
  constructor(edge, from, to, side) {
    this.edge = edge;
    this.from = from;
    this.to = to;
    this.key = edge.id * 2 + side;
    this.ux = (to.x - from.x) / edge.len;
    this.uy = (to.y - from.y) / edge.len;
    this.off = edge.kind === 'motorway' ? LANE_OFF * 1.15 : LANE_OFF;
    this.speed = edge.kind === 'motorway' ? MOTORWAY_SPEED : SPEED;
    this.cars = []; // front car first
    this.inbound = 0; // cars crossing the previous node towards this lane
  }

  get start() { return this.from.trim; }

  get end() { return this.edge.len - this.to.trim; }

  // Traffic keeps right; y points down, so right of (ux, uy) is (-uy, ux).
  pointAt(s) {
    return [
      this.from.x + this.ux * s - this.uy * this.off,
      this.from.y + this.uy * s + this.ux * this.off,
    ];
  }
}

class Node {
  constructor(cell, x, y, kind) {
    this.cell = cell;
    this.x = x;
    this.y = y;
    this.kind = kind; // road | house | lot
    this.edges = [];
    this.control = null; // null | roundabout | light
    this.fixed = false;
    this.closing = false;
    this.occ = []; // cars cleared to cross
    this.queue = []; // cars waiting for clearance
    this.conns = new Map();
    this.signal = null;
  }

  get trim() {
    if (this.kind === 'house') return 0;
    if (this.kind === 'lot') return 0.5;
    return this.control === 'roundabout' ? 0.55 : 0.32;
  }

  get isJunction() {
    return this.control !== null || this.edges.length > 2;
  }
}

// The curve a car follows across a node, from one lane into the next.
class Connector {
  constructor(node, inLane, outLane) {
    this.node = node;
    this.in = inLane;
    this.out = outLane;
    this.ring = null;
    this.hits = new Map();
    const p0 = inLane.pointAt(inLane.end);
    const p1 = outLane.pointAt(outLane.start);
    const pts = node.control === 'roundabout'
      ? this.ringPoints(node, inLane, outLane, p0, p1)
      : this.curvePoints(node, inLane, outLane, p0, p1);
    this.pts = pts;
    this.cum = [0];
    for (let i = 1; i < pts.length; i++) {
      this.cum.push(this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    this.len = Math.max(0.02, this.cum[pts.length - 1]);
    this.turn = inLane.ux * outLane.ux + inLane.uy * outLane.uy;
  }

  curvePoints(node, a, b, p0, p1) {
    const k = node.trim * 0.8;
    const c0 = [p0[0] + a.ux * k, p0[1] + a.uy * k];
    const c1 = [p1[0] - b.ux * k, p1[1] - b.uy * k];
    const pts = [];
    for (let i = 0; i <= SAMPLES; i++) {
      const t = i / SAMPLES;
      const m = 1 - t;
      const w0 = m * m * m;
      const w1 = 3 * m * m * t;
      const w2 = 3 * m * t * t;
      const w3 = t * t * t;
      pts.push([
        w0 * p0[0] + w1 * c0[0] + w2 * c1[0] + w3 * p1[0],
        w0 * p0[1] + w1 * c0[1] + w2 * c1[1] + w3 * p1[1],
      ]);
    }
    return pts;
  }

  // Counter-clockwise on screen, which is a falling angle with y down.
  ringPoints(node, a, b, p0, p1) {
    const enter = Math.atan2(-a.uy, -a.ux) - RING_JOIN;
    const leave = Math.atan2(b.uy, b.ux) + RING_JOIN;
    let sweep = mod(enter - leave);
    if (sweep > Math.PI * 1.93) sweep = 0.05;
    this.ring = { enter, sweep };
    const pts = [p0];
    const n = Math.max(2, Math.ceil(sweep / 0.25));
    for (let i = 0; i <= n; i++) {
      const th = enter - (sweep * i) / n;
      pts.push([node.x + Math.cos(th) * RING_R, node.y + Math.sin(th) * RING_R]);
    }
    pts.push(p1);
    return pts;
  }

  // How far along this curve ring angle `th` lies, or -1 if it never gets there.
  ringReach(th) {
    const arc = mod(this.ring.enter - th);
    return arc <= this.ring.sweep + 0.1 ? this.cum[1] + arc * RING_R : -1;
  }

  // Ring angle after travelling t, or null while joining or once clear of it.
  ringAngle(t) {
    const { enter, sweep } = this.ring;
    if (t < this.cum[1] || t > this.cum[this.cum.length - 2] + 0.2) return null;
    return enter - Math.min(sweep, (t - this.cum[1]) / RING_R);
  }

  // Position and heading after travelling t along the curve.
  poseAt(t) {
    const { pts, cum } = this;
    let i = 1;
    while (i < pts.length - 1 && cum[i] < t) i++;
    const seg = cum[i] - cum[i - 1] || 1e-6;
    const f = Math.min(1, Math.max(0, (t - cum[i - 1]) / seg));
    const p = pts[i - 1];
    const q = pts[i];
    // Blend headings of neighbouring pieces so cars turn smoothly.
    const here = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const prev = i > 1 ? Math.atan2(p[1] - pts[i - 2][1], p[0] - pts[i - 2][0]) : Math.atan2(this.in.uy, this.in.ux);
    const next = i < pts.length - 1 ? Math.atan2(pts[i + 1][1] - q[1], pts[i + 1][0] - q[0]) : Math.atan2(this.out.uy, this.out.ux);
    const a = f < 0.5 ? lerpAngle(prev, here, f + 0.5) : lerpAngle(here, next, f - 0.5);
    return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, a];
  }

  // True when two cars on these curves could touch.
  conflicts(other) {
    if (other.in === this.in) return false;
    let hit = this.hits.get(other);
    if (hit === undefined) {
      hit = false;
      for (let i = 0; i < this.pts.length && !hit; i++) {
        for (let j = 0; j < other.pts.length; j++) {
          const dx = this.pts[i][0] - other.pts[j][0];
          const dy = this.pts[i][1] - other.pts[j][1];
          if (dx * dx + dy * dy < 0.04) { hit = true; break; }
        }
      }
      this.hits.set(other, hit);
    }
    return hit;
  }
}

export const mod = (a) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);

export function lerpAngle(a, b, t) {
  let d = mod(b - a);
  if (d > Math.PI) d -= Math.PI * 2;
  return a + d * t;
}

export class RoadNetwork {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.nodes = new Map();
    this.edges = new Set();
    this.diag = new Map(); // which edge holds the diagonal of each 2x2 block
    this.closingEdges = new Set();
    this.closingNodes = new Set();
    this.version = 0;
    this.nextId = 1;
    this.cache = new Map();
  }

  bump() {
    this.version++;
    this.cache.clear();
  }

  addNode(cell, kind) {
    const node = new Node(cell, cell % this.w, Math.floor(cell / this.w), kind);
    this.nodes.set(cell, node);
    this.bump();
    return node;
  }

  edgeBetween(a, b, kind) {
    const node = this.nodes.get(a);
    if (!node) return null;
    return node.edges.find((e) => e.kind === kind && (e.a.cell === b || e.b.cell === b)) || null;
  }

  diagKeys(a, b) {
    const ax = a % this.w;
    const ay = Math.floor(a / this.w);
    const dx = (b % this.w) - ax;
    const dy = Math.floor(b / this.w) - ay;
    if (!dx || !dy || Math.abs(dx) !== Math.abs(dy)) return [];
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    return Array.from({ length: Math.abs(dx) }, (_, i) => (
      Math.min(ax + sx * i, ax + sx * (i + 1)) + Math.min(ay + sy * i, ay + sy * (i + 1)) * this.w
    ));
  }

  // kind: road | bridge | tunnel | motorway
  addEdge(a, b, kind, cells = []) {
    const na = this.nodes.get(a);
    const nb = this.nodes.get(b);
    const edge = { id: this.nextId++, kind, a: na, b: nb, cells, closing: false, len: Math.hypot(nb.x - na.x, nb.y - na.y) };
    edge.lanes = [new Lane(edge, na, nb, 0), new Lane(edge, nb, na, 1)];
    na.edges.push(edge);
    nb.edges.push(edge);
    this.edges.add(edge);
    if (kind !== 'motorway') for (const k of this.diagKeys(a, b)) this.diag.set(k, edge);
    this.bump();
    return edge;
  }

  closeEdge(edge) {
    if (edge.closing) return false;
    edge.closing = true;
    this.closingEdges.add(edge);
    this.bump();
    return true;
  }

  reopenEdge(edge) {
    edge.closing = false;
    this.closingEdges.delete(edge);
    this.bump();
  }

  closeNode(node) {
    node.closing = true;
    this.closingNodes.add(node);
    for (const e of node.edges) this.closeEdge(e);
    this.bump();
  }

  reopenNode(node) {
    node.closing = false;
    this.closingNodes.delete(node);
    this.bump();
  }

  setControl(node, control) {
    node.control = control;
    node.conns.clear();
    node.signal = control === 'light' ? { phase: 0, t: 0 } : null;
    this.bump();
  }

  // Drops closing roads that no car is standing on. Returns the dropped edges.
  sweep() {
    const dropped = [];
    for (const e of this.closingEdges) {
      if (e.lanes.some((l) => l.cars.length || l.inbound)) continue;
      dropped.push(e);
      this.edges.delete(e);
      this.closingEdges.delete(e);
      for (const n of [e.a, e.b]) {
        n.edges.splice(n.edges.indexOf(e), 1);
        for (const [key, c] of n.conns) if (c.in.edge === e || c.out.edge === e) n.conns.delete(key);
      }
      for (const [key, held] of this.diag) if (held === e) this.diag.delete(key);
    }
    let changed = dropped.length > 0;
    for (const n of this.closingNodes) {
      if (n.edges.length || n.occ.length) continue;
      this.nodes.delete(n.cell);
      this.closingNodes.delete(n);
      changed = true;
    }
    if (changed) this.bump();
    return dropped;
  }

  connector(node, inLane, outLane) {
    const key = `${inLane.key}>${outLane.key}`;
    let c = node.conns.get(key);
    if (!c) {
      c = new Connector(node, inLane, outLane);
      node.conns.set(key, c);
    }
    return c;
  }

  static cost(edge) {
    const t = edge.kind === 'motorway' ? (edge.len * SPEED) / MOTORWAY_SPEED + 0.4 : edge.len;
    return edge.closing ? t + CLOSING_COST : t;
  }

  // Travel cost from every cell to `target`. Houses and car parks are never
  // passed through. Cached until the roads change.
  field(target) {
    let dist = this.cache.get(target);
    if (dist) return dist;
    dist = new Float64Array(this.w * this.h).fill(Infinity);
    this.cache.set(target, dist);
    const root = this.nodes.get(target);
    if (!root) return dist;
    dist[target] = 0;
    const heap = [[0, root]];
    while (heap.length) {
      const [d, node] = heapPop(heap);
      if (d > dist[node.cell] || (node.kind !== 'road' && node !== root)) continue;
      for (const e of node.edges) {
        const nb = e.a === node ? e.b : e.a;
        const nd = d + RoadNetwork.cost(e);
        if (nd < dist[nb.cell] - 1e-9) {
          dist[nb.cell] = nd;
          heapPush(heap, [nd, nb]);
        }
      }
    }
    return dist;
  }

  // Lanes from one node to a target cell, or null when it cannot be reached.
  route(from, target) {
    const dist = this.field(target);
    if (!Number.isFinite(dist[from.cell])) return null;
    const lanes = [];
    let node = from;
    while (node.cell !== target) {
      let best = null;
      let bestCost = Infinity;
      for (const e of node.edges) {
        const nb = e.a === node ? e.b : e.a;
        if (nb.kind !== 'road' && nb.cell !== target) continue;
        const c = dist[nb.cell] + RoadNetwork.cost(e);
        if (c < bestCost - 1e-9) { bestCost = c; best = e; }
      }
      if (!best || lanes.length > this.nodes.size + 1) return null;
      const lane = best.a === node ? best.lanes[0] : best.lanes[1];
      lanes.push(lane);
      node = lane.to;
    }
    return lanes;
  }
}

function heapPush(heap, item) {
  let i = heap.push(item) - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heap[p][0] <= heap[i][0]) break;
    [heap[p], heap[i]] = [heap[i], heap[p]];
    i = p;
  }
}

function heapPop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
      if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
      if (m === i) break;
      [heap[m], heap[i]] = [heap[i], heap[m]];
      i = m;
    }
  }
  return top;
}
