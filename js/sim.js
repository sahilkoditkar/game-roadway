import {
  DIRS, LAND, WATER, BOARD_LONG, BOARD_SHORT, START_LONG, START_SHORT, GROW_WEEKS,
  CAR_LEN, CAR_GAP, RING_R, SPEED, ACCEL, BRAKE, WEEK_LEN, DAY_LEN, CARS_PER_HOUSE,
  LOT_SLOTS, PARCEL_CAP, OVERFLOW_TIME, DRAIN_TIME, ITEMS,
} from './config.js';
import { makeRng } from './rng.js';
import { mapById, buildTerrain } from './maps.js';
import { RoadNetwork, CLOSING_COST, mod, lerpAngle } from './network.js';
import { Spawner } from './spawner.js';

const REQUEST_DIST = 0.5; // how far before a junction a car asks to cross
const PATIENCE = 7; // seconds before a waiting car squeezes into a full exit
const RING_SPACE = 0.46; // room between cars merging on a roundabout
const STOP_SHORT = 0.05; // how far back from a junction cars wait
const LAST_RESORT = 10; // seconds before it also edges past a stuck car
const PARK_TIME = 0.45;
const STAY_TIME = 0.6;
const FADE_TIME = 1.4;

// The whole game state and its rules. Knows nothing about the screen: it
// reports what happened through `onEvent`.
export class Sim {
  constructor({ mapId = 'meadow', seed = 1, portrait = false, onEvent = () => {} } = {}) {
    this.map = mapById(mapId);
    this.seed = seed;
    this.rng = makeRng(seed);
    this.emit = onEvent;
    this.terrain = buildTerrain(this.map, portrait);
    this.portrait = portrait;
    this.w = this.terrain.w;
    this.h = this.terrain.h;
    this.net = new RoadNetwork(this.w, this.h);
    this.build = new Array(this.w * this.h).fill(null);
    this.spans = new Map(); // water or rock cell -> bridge or tunnel over it
    this.houses = [];
    this.dests = [];
    this.cars = [];
    this.inv = { road: 0, bridge: 0, tunnel: 0, flyover: 0, roundabout: 0, light: 0, ...this.map.start };
    this.time = 0;
    this.score = 0;
    this.week = 1;
    this.over = null;
    this.pendingWeek = false;
    this.editBase = null; // the roads as they were when the current edit began
    this.lastEdit = null; // what the last edit changed, for undo
    this.nextCar = 1;
    this.dispatchIn = 0;
    this.rect = null;
    this.grow();
    this.trees = this.plantTrees();
    this.treeVersion = 0;
    this.spawner = new Spawner(this);
  }

  // ---- grid ----------------------------------------------------------------

  cellAt(x, y) {
    return x < 0 || y < 0 || x >= this.w || y >= this.h ? -1 : x + y * this.w;
  }

  terrainAt(cell) {
    return this.terrain.at(cell % this.w, Math.floor(cell / this.w));
  }

  inRect(cell) {
    const x = cell % this.w;
    const y = Math.floor(cell / this.w);
    const r = this.rect;
    return cell >= 0 && x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
  }

  grow() {
    const g = Math.min(1, this.time / (WEEK_LEN * GROW_WEEKS));
    const long = Math.floor((START_LONG + (BOARD_LONG - START_LONG) * g) / 2) * 2;
    const short = Math.floor((START_SHORT + (BOARD_SHORT - START_SHORT) * g) / 2) * 2;
    const [w, h] = this.portrait ? [short, long] : [long, short];
    const x0 = (this.w - w) / 2;
    const y0 = (this.h - h) / 2;
    this.rect = { x0, y0, x1: x0 + w - 1, y1: y0 + h - 1 };
  }

  plantTrees() {
    const trees = new Set();
    const pad = 12;
    for (let y = -pad; y < this.h + pad; y++) {
      for (let x = -pad; x < this.w + pad; x++) {
        const clump = Math.sin(x * 0.55 + this.seed) + Math.sin(y * 0.7 - this.seed * 0.7) + Math.sin((x + y) * 0.35);
        if (this.terrain.at(x, y) === LAND && this.rng.next() < 0.045 + Math.max(0, clump - 0.9) * 0.28) trees.add(`${x},${y}`);
      }
    }
    return trees;
  }

  clearTree(cell) {
    if (this.trees.delete(`${cell % this.w},${Math.floor(cell / this.w)}`)) this.treeVersion++;
  }

  // ---- building --------------------------------------------------------------

  // What a player can do with a cell: 'empty', 'road', 'house' or 'blocked'.
  cellKind(cell) {
    if (cell < 0 || !this.inRect(cell) || this.terrainAt(cell) !== LAND) return 'blocked';
    const b = this.build[cell];
    if (b) return b.type === 'house' ? 'house' : 'blocked';
    const node = this.net.nodes.get(cell);
    return node && !node.closing ? 'road' : 'empty';
  }

  tileCost(...cells) {
    return cells.filter((c) => this.cellKind(c) === 'empty').length;
  }

  ensureRoad(cell) {
    if (this.cellKind(cell) !== 'empty') return;
    this.inv.road--;
    const node = this.net.nodes.get(cell);
    if (node) this.net.reopenNode(node);
    else this.net.addNode(cell, 'road');
    this.clearTree(cell);
  }

  // Joins two neighbouring cells. Paves them if needed.
  connect(a, b) {
    const ka = this.cellKind(a);
    const kb = this.cellKind(b);
    if (ka === 'blocked' || kb === 'blocked' || (ka === 'house' && kb === 'house')) return fail('blocked');
    const old = this.net.edgeBetween(a, b, 'road');
    if (old && !old.closing) return { ok: true, changed: false };
    const [diag] = this.net.diagKeys(a, b);
    const held = diag === undefined ? null : this.net.diag.get(diag);
    if (held && held !== old) return fail('cross');
    if (this.tileCost(a, b) > this.inv.road) return fail('road');
    for (const c of [a, b]) {
      if (this.build[c]) for (const e of this.net.nodes.get(c).edges) this.net.closeEdge(e);
    }
    this.ensureRoad(a);
    this.ensureRoad(b);
    if (old) this.net.reopenEdge(old);
    else this.net.addEdge(a, b, 'road');
    this.emit('build', { cell: b });
    return { ok: true, changed: true };
  }

  // The straight crossing of water or rock that leaves `a` in direction `dir`.
  findSpan(a, dir) {
    const ka = this.cellKind(a);
    if (ka !== 'road' && ka !== 'empty') return null;
    const [dx, dy] = DIRS[dir];
    const ax = a % this.w;
    const ay = Math.floor(a / this.w);
    const cells = [];
    let type = null;
    for (let k = 1; k < 9; k++) {
      const cell = this.cellAt(ax + dx * k, ay + dy * k);
      if (!this.inRect(cell)) return null;
      const t = this.terrainAt(cell);
      if (t === LAND) {
        const kb = this.cellKind(cell);
        if (!type || (kb !== 'road' && kb !== 'empty')) return null;
        const keys = this.net.diagKeys(a, cell);
        if (keys.some((key) => this.net.diag.has(key))) return null;
        return { a, b: cell, dir, cells, kind: type === WATER ? 'bridge' : 'tunnel' };
      }
      if ((type && t !== type) || this.spans.has(cell)) return null;
      type = t;
      cells.push(cell);
    }
    return null;
  }

  buildSpan(span) {
    if (this.inv[span.kind] < 1) return fail(span.kind);
    if (this.tileCost(span.a, span.b) > this.inv.road) return fail('road');
    this.inv[span.kind]--;
    this.ensureRoad(span.a);
    this.ensureRoad(span.b);
    const edge = this.net.addEdge(span.a, span.b, span.kind, span.cells);
    for (const c of span.cells) this.spans.set(c, edge);
    this.emit('item', { kind: span.kind, cell: span.b });
    return { ok: true };
  }

  canFlyover(a, b) {
    for (const c of [a, b]) {
      const k = this.cellKind(c);
      if (k !== 'road' && k !== 'empty') return false;
    }
    const d = Math.hypot((a % this.w) - (b % this.w), Math.floor(a / this.w) - Math.floor(b / this.w));
    return d >= 2.5 && d <= 18 && !this.net.edgeBetween(a, b, 'flyover');
  }

  buildFlyover(a, b) {
    if (this.inv.flyover < 1) return fail('flyover');
    if (!this.canFlyover(a, b)) return fail('blocked');
    if (this.tileCost(a, b) > this.inv.road) return fail('road');
    this.inv.flyover--;
    this.ensureRoad(a);
    this.ensureRoad(b);
    this.net.addEdge(a, b, 'flyover');
    this.emit('item', { kind: 'flyover', cell: b });
    return { ok: true };
  }

  canControl(cell, kind) {
    if (this.cellKind(cell) !== 'road') return false;
    if (kind === 'light') return true;
    if (this.net.nodes.get(cell).fixed) return false;
    const x = cell % this.w;
    const y = Math.floor(cell / this.w);
    return DIRS.every(([dx, dy]) => {
      const n = this.net.nodes.get(this.cellAt(x + dx, y + dy));
      return !n || n.control !== 'roundabout';
    });
  }

  // Puts a roundabout or signal on a road tile, or takes it back.
  toggleControl(cell, kind) {
    const node = this.net.nodes.get(cell);
    if (node && node.control === kind && !node.closing) {
      this.inv[kind]++;
      this.net.setControl(node, null);
      this.emit('erase', { cell });
      return { ok: true, removed: true };
    }
    if (this.inv[kind] < 1) return fail(kind);
    if (!this.canControl(cell, kind)) return fail('blocked');
    if (node.control) this.inv[node.control]++;
    this.inv[kind]--;
    this.net.setControl(node, kind);
    this.emit('item', { kind, cell });
    return { ok: true };
  }

  // Closes a road and gives back whatever it was made of.
  closeRoad(edge) {
    if (!this.net.closeEdge(edge)) return;
    if (edge.kind !== 'road') this.inv[edge.kind]++;
  }

  erase(cell) {
    if (cell < 0) return false;
    const span = this.spans.get(cell);
    if (span) {
      if (span.closing) return false;
      this.closeRoad(span);
      this.emit('erase', { cell });
      return true;
    }
    const node = this.net.nodes.get(cell);
    if (!node || node.closing || node.kind === 'lot') return false;
    const open = node.edges.filter((e) => !e.closing && e.a.kind !== 'lot' && e.b.kind !== 'lot');
    if (node.kind === 'road' && node.control) {
      this.inv[node.control]++;
      this.net.setControl(node, null);
    } else if (!open.length && (node.fixed || node.kind === 'house')) return false;
    for (const e of open) this.closeRoad(e);
    if (node.kind === 'road' && !node.fixed) {
      this.net.closeNode(node);
      this.inv.road++;
    }
    this.emit('erase', { cell });
    return true;
  }

  // The flyover passing within `reach` of a point, if there is one.
  flyoverNear(x, y, reach) {
    for (const e of this.net.edges) {
      if (e.kind !== 'flyover' || e.closing) continue;
      const t = ((x - e.a.x) * (e.b.x - e.a.x) + (y - e.a.y) * (e.b.y - e.a.y)) / (e.len * e.len);
      if (t < 0 || t > 1) continue;
      if (Math.hypot(e.a.x + (e.b.x - e.a.x) * t - x, e.a.y + (e.b.y - e.a.y) * t - y) < reach) return e;
    }
    return null;
  }

  eraseFlyoverNear(x, y) {
    const e = this.flyoverNear(x, y, 0.35);
    if (!e) return false;
    this.closeRoad(e);
    this.emit('erase', { cell: e.a.cell });
    return true;
  }

  // ---- undo --------------------------------------------------------------------

  // Everything on the map that the player built. Driveways of depots are not.
  layout() {
    const roads = new Map();
    const tiles = new Set();
    const controls = new Map();
    for (const e of this.net.edges) {
      if (e.closing || e.a.kind === 'lot' || e.b.kind === 'lot') continue;
      const key = `${e.kind}:${Math.min(e.a.cell, e.b.cell)}:${Math.max(e.a.cell, e.b.cell)}`;
      roads.set(key, { kind: e.kind, a: e.a.cell, b: e.b.cell, ends: [e.a.kind, e.b.kind], cells: e.cells });
    }
    for (const n of this.net.nodes.values()) {
      if (n.closing || n.kind !== 'road') continue;
      if (!n.fixed) tiles.add(n.cell);
      if (n.control) controls.set(n.cell, n.control);
    }
    return { roads, tiles, controls };
  }

  // Everything built or erased between these two calls is undone as one change.
  beginEdit() {
    this.endEdit();
    this.editBase = this.layout();
  }

  endEdit() {
    const was = this.editBase;
    if (!was) return;
    this.editBase = null;
    const now = this.layout();
    const without = (from, other) => [...from.keys()].filter((k) => !other.has(k));
    const edit = {
      built: without(now.roads, was.roads).map((k) => now.roads.get(k)),
      paved: without(now.tiles, was.tiles),
      erased: without(was.roads, now.roads).map((k) => was.roads.get(k)),
      unpaved: without(was.tiles, now.tiles),
      controls: [...new Set([...was.controls.keys(), ...now.controls.keys()])]
        .map((cell) => ({ cell, was: was.controls.get(cell) || null, now: now.controls.get(cell) || null }))
        .filter((c) => c.was !== c.now),
    };
    if (Object.values(edit).some((list) => list.length)) this.lastEdit = edit;
  }

  // Takes back the last edit. Time, cars and the town itself carry on, so a
  // spot that has been built on since stays as it is and counts as missing.
  undo() {
    const edit = this.lastEdit;
    if (!edit) return { ok: false, missing: 0 };
    this.lastEdit = null;
    const { net } = this;
    const control = (cell, kind) => {
      const node = net.nodes.get(cell);
      if (node.control) this.inv[node.control]++;
      if (kind) this.inv[kind]--;
      net.setControl(node, kind);
    };
    let missing = 0;
    for (const c of edit.controls) if (c.now) control(c.cell, null);
    for (const r of edit.built) this.closeRoad(net.edgeBetween(r.a, r.b, r.kind));
    for (const cell of edit.paved) { net.closeNode(net.nodes.get(cell)); this.inv.road++; }
    for (const cell of edit.unpaved) {
      this.ensureRoad(cell);
      if (this.cellKind(cell) !== 'road') missing++;
    }
    for (const r of edit.erased) if (!this.relay(r)) missing++;
    for (const c of edit.controls) {
      if (!c.was) continue;
      if (this.canControl(c.cell, c.was)) control(c.cell, c.was);
      else missing++;
    }
    this.sweepRoads();
    this.emit('undo', { missing });
    return { ok: true, missing };
  }

  // Puts back an erased road, unless something else now stands at one end.
  relay({ kind, a, b, ends, cells }) {
    const stands = (cell, was) => {
      const node = this.net.nodes.get(cell);
      return node && !node.closing && node.kind === was;
    };
    if (!stands(a, ends[0]) || !stands(b, ends[1])) return false;
    if (kind !== 'road') this.inv[kind]--;
    const old = this.net.edgeBetween(a, b, kind);
    const edge = old || this.net.addEdge(a, b, kind, cells);
    if (old) this.net.reopenEdge(old);
    for (const c of cells) this.spans.set(c, edge);
    return true;
  }

  addHouse(cell, color) {
    const house = { type: 'house', cell, x: cell % this.w, y: Math.floor(cell / this.w), color, idle: CARS_PER_HOUSE, born: this.time, facing: null };
    this.build[cell] = house;
    this.houses.push(house);
    this.net.addNode(cell, 'house');
    this.clearTree(cell);
    this.emit('spawn', { x: house.x, y: house.y, color, size: 0.7 });
    return house;
  }

  addDest(plan, color) {
    const [px, py] = DIRS[plan.turn * 2];
    const dest = {
      ...plan, type: 'dest', color, born: this.time, parcels: 0, incoming: 0, nextParcel: this.time + (this.dests.length ? 7 : 5),
      overflow: 0, slots: new Array(LOT_SLOTS).fill(null), exiting: null, px, py,
    };
    for (const c of plan.cells) { this.build[c] = dest; this.clearTree(c); }
    this.dests.push(dest);
    this.net.addNode(plan.entry, 'lot');
    const stub = this.net.addNode(plan.stub, 'road');
    stub.fixed = true;
    this.clearTree(plan.stub);
    this.net.addEdge(plan.entry, plan.stub, 'road');
    this.emit('spawn', { x: dest.cx, y: dest.cy, color, size: 1.5 });
    return dest;
  }

  // ---- weekly upgrades ---------------------------------------------------------

  rollRewards() {
    const pool = [...this.map.items];
    const first = this.rng.pick(pool);
    const rest = pool.filter((k) => k !== first);
    const second = this.week > 2 && this.rng.next() < 0.18 ? null : this.rng.pick(rest);
    const make = (kind) => {
      if (!kind) return { road: 36 };
      const count = { bridge: 2, tunnel: 2, light: 2, roundabout: 2, flyover: 1 }[kind];
      return { road: kind === 'flyover' ? 14 : 20, [kind]: count };
    };
    return [make(first), make(second)];
  }

  applyReward(reward) {
    for (const [k, n] of Object.entries(reward)) if (k in ITEMS) this.inv[k] += n;
    this.pendingWeek = false;
  }

  // ---- time ----------------------------------------------------------------------

  // Parcels per second. Destinations get busier the longer they stand.
  parcelRate(dest) {
    const age = (this.time - dest.born) / WEEK_LEN;
    return Math.min(0.42, 0.07 * (1 + 0.5 * age) * (1 + 0.05 * (this.week - 1)));
  }

  step(dt) {
    if (this.over || this.pendingWeek) return;
    this.time += dt;
    const week = Math.floor(this.time / WEEK_LEN) + 1;
    if (Math.floor(this.time / DAY_LEN) !== Math.floor((this.time - dt) / DAY_LEN)) this.grow();
    this.spawner.update();
    this.updateDests(dt);
    this.dispatchIn -= dt;
    if (this.dispatchIn <= 0) { this.dispatchIn = 0.2; this.dispatch(); }
    this.updateSignals(dt);
    this.updateCars(dt);
    this.sweepRoads();
    if (week > this.week && !this.over) {
      this.week = week;
      this.pendingWeek = true;
      this.emit('week', { week, rewards: this.rollRewards() });
    }
  }

  sweepRoads() {
    if (!this.net.closingEdges.size && !this.net.closingNodes.size) return;
    const dropped = this.net.sweep();
    if (!dropped.length) return;
    for (const e of dropped) for (const c of e.cells) this.spans.delete(c);
    // Anyone still planning to use those roads needs a new route now.
    for (const car of this.cars) {
      if (car.state === 'drive' && !car.conn && car.route.some((l, i) => i > car.ri && dropped.includes(l.edge))) this.reroute(car);
    }
  }

  updateDests(dt) {
    for (const d of this.dests) {
      if (this.time >= d.nextParcel) {
        d.parcels++;
        d.nextParcel = this.time + this.rng.range(0.65, 1.35) / this.parcelRate(d);
        this.emit('parcel', { dest: d });
      }
      const was = d.overflow;
      if (d.parcels > PARCEL_CAP) d.overflow += (dt / OVERFLOW_TIME) * (1 + 0.08 * (d.parcels - PARCEL_CAP - 1));
      else d.overflow = Math.max(0, d.overflow - dt / DRAIN_TIME);
      if (!was && d.overflow) this.emit('warn', { dest: d });
      if (d.overflow >= 1) {
        this.over = { dest: d };
        this.emit('over', { dest: d });
        return;
      }
    }
  }

  dispatch() {
    const waiting = this.dests.filter((d) => d.parcels > d.incoming).sort((a, b) => (b.parcels - b.incoming) - (a.parcels - a.incoming));
    for (const d of waiting) {
      const dist = this.net.field(d.entry);
      const homes = this.houses
        .filter((h) => h.color === d.color && h.idle > 0 && dist[h.cell] < CLOSING_COST)
        .sort((a, b) => dist[a.cell] - dist[b.cell]);
      for (const h of homes) {
        if (d.parcels <= d.incoming) break;
        this.sendCar(h, d);
      }
    }
  }

  sendCar(house, dest) {
    const route = this.net.route(this.net.nodes.get(house.cell), dest.entry);
    if (!route) return false;
    const [lane] = route;
    const last = lane.cars[lane.cars.length - 1];
    if (last && !last.conn && last.s < CAR_LEN + CAR_GAP) return false;
    const car = {
      id: this.nextCar++, color: house.color, house, dest, mission: 'fetch', state: 'drive',
      lane, route, ri: 0, ver: this.net.version, s: 0, conn: null, t: 0, v: 0,
      reqNode: null, reqTime: 0, want: null, ready: false, grant: null, timer: 0, slot: -1,
      x: house.x, y: house.y, a: 0, stuck: 0,
    };
    house.idle--;
    dest.incoming++;
    lane.cars.push(car);
    this.cars.push(car);
    this.pose(car);
    return true;
  }

  // ---- junctions --------------------------------------------------------------------

  updateSignals(dt) {
    for (const node of this.net.nodes.values()) {
      if (!node.signal) continue;
      const sg = node.signal;
      sg.t += dt;
      if (sg.t < 1.6) continue;
      const waiting = [0, 0];
      for (const c of node.queue) waiting[this.signalGroup(node, c.lane.edge)]++;
      if (waiting[1 - sg.phase] && (sg.t > 4.5 || !waiting[sg.phase])) { sg.phase = 1 - sg.phase; sg.t = 0; }
    }
  }

  // Splits a junction's arms into two sets that get green in turn.
  signalGroup(node, edge) {
    const axis = (e) => {
      const nb = e.a === node ? e.b : e.a;
      return mod(Math.atan2(nb.y - node.y, nb.x - node.x) * 2) / 2;
    };
    const d = Math.abs(axis(edge) - axis(node.edges[0]));
    return Math.min(d, Math.PI - d) < Math.PI / 4 - 0.01 ? 0 : 1;
  }

  isGreen(node, edge) {
    return node.signal.phase === this.signalGroup(node, edge) && node.signal.t > 0.25;
  }

  exitClear(car, next, node) {
    const last = next.cars[next.cars.length - 1];
    const lastPos = last ? (last.conn ? next.end + last.t : last.s) : next.end + 0.32;
    const heading = node.occ.reduce((n, o) => n + (o !== car && o.route[o.ri + 1] === next ? 1 : 0), 0);
    if (last && last.v > 0.8 && !heading) return true;
    return lastPos - next.start >= (CAR_LEN + CAR_GAP) * (1 + heading) - 0.01;
  }

  // Whether a car can join a roundabout without meeting anyone already cleared
  // to use it. Compares how far each car is from the point where their paths
  // merge; a car that still has to pull away counts as further off.
  ringClear(node, conn, car) {
    if (node.occ.length >= 4) return false;
    const lag = (v) => 0.34 * Math.max(0, 1 - v / 1.8) ** 2;
    const mine = car.lane.end - car.s + lag(car.v);
    for (const o of node.occ) {
      const other = o.want;
      if (!other.ring) return false;
      if (other.in === conn.in) continue; // it is directly ahead of us
      const theirs = (o.conn ? -o.t : o.lane.end - o.s) + lag(o.v);
      const viaOurs = other.ringReach(conn.ring.enter);
      if (viaOurs >= 0 && Math.abs(theirs + viaOurs - mine - conn.cum[1]) < RING_SPACE) return false;
      const viaTheirs = conn.ringReach(other.ring.enter);
      if (viaTheirs >= 0 && Math.abs(theirs + other.cum[1] - mine - viaTheirs) < RING_SPACE) return false;
    }
    return true;
  }

  // Asks a junction for the right to cross. Sets car.grant when it is given.
  request(car, node, conn, next) {
    if (car.reqNode !== node) {
      this.dropRequest(car);
      car.reqNode = node;
      car.reqTime = this.time;
      node.queue.push(car);
    }
    car.want = conn;
    const wait = this.time - car.reqTime;
    car.ready = this.exitClear(car, next, node) || wait > PATIENCE;
    if (!car.ready) return;
    if (node.control === 'roundabout') {
      if (!this.ringClear(node, conn, car) && wait < LAST_RESORT) return;
    } else {
      const lit = node.control === 'light';
      if (lit && !this.isGreen(node, car.lane.edge)) return;
      for (const o of node.occ) {
        if (conn.conflicts(o.want) && (wait < LAST_RESORT || o.v > 0.05)) return;
      }
      if (!lit && wait < LAST_RESORT) {
        for (const o of node.queue) {
          const first = o.reqTime < car.reqTime || (o.reqTime === car.reqTime && o.id < car.id);
          if (o !== car && o.ready && first && conn.conflicts(o.want)) return;
        }
      }
    }
    node.queue.splice(node.queue.indexOf(car), 1);
    car.reqNode = null;
    car.grant = node;
    node.occ.push(car);
  }

  dropRequest(car) {
    if (car.reqNode) {
      car.reqNode.queue.splice(car.reqNode.queue.indexOf(car), 1);
      car.reqNode = null;
    }
    if (car.grant && !car.conn) this.releaseGrant(car);
  }

  releaseGrant(car) {
    if (!car.grant) return;
    car.grant.occ.splice(car.grant.occ.indexOf(car), 1);
    car.grant = null;
  }

  // ---- cars ---------------------------------------------------------------------------

  updateCars(dt) {
    let gone = false;
    for (const car of this.cars) {
      if (car.state === 'drive') this.drive(car, dt);
      else if (car.state === 'park') this.park(car, dt);
      else if (car.state === 'stay') this.stay(car, dt);
      else if (car.state === 'leave') this.leave(car, dt);
      else if (car.state === 'fade') {
        car.timer += dt;
        if (car.timer >= FADE_TIME) this.goHome(car);
      }
      if (car.state === 'home') gone = true;
    }
    if (gone) this.cars = this.cars.filter((c) => c.state !== 'home');
  }

  goHome(car) {
    car.state = 'home';
    car.house.idle++;
  }

  connSpeed(conn) {
    const { node, turn } = conn;
    let k = turn > 0.9 ? 1 : turn > 0.6 ? 0.92 : turn > -0.1 ? 0.74 : 0.5;
    if (node.control === 'roundabout') k = 0.8;
    else if (node.control === 'light') k = Math.min(k, 0.9);
    else if (node.edges.length > 2) k = Math.min(k, 0.6);
    return SPEED * k;
  }

  drive(car, dt) {
    const { lane } = car;
    const list = lane.cars;
    const i = list.indexOf(car);
    const end = lane.end;
    const next = car.route[car.ri + 1] || null;
    const node = lane.to;
    let conn = car.conn;
    let v = conn ? this.connSpeed(conn) : lane.speed;

    const ahead = i > 0 ? list[i - 1] : null;
    if (ahead) {
      if (conn && ahead.conn && ahead.conn !== conn) {
        const d = Math.hypot(ahead.x - car.x, ahead.y - car.y);
        if (d < CAR_LEN + 0.12) v = Math.min(v, follow(d - CAR_LEN, ahead.v));
      } else {
        const gap = (ahead.conn ? end + ahead.t : ahead.s) - (conn ? end + car.t : car.s) - CAR_LEN - CAR_GAP;
        v = Math.min(v, follow(gap, ahead.v));
      }
    }

    if (!next) {
      if (lane.to.kind === 'lot') v = Math.min(v, stopping(end - car.s));
    } else if (!ahead || ahead.conn) {
      if (!conn) {
        conn = this.net.connector(node, lane, next);
        const d = Math.max(0, end - car.s);
        const cs = this.connSpeed(conn);
        v = Math.min(v, Math.sqrt(cs * cs + 2 * BRAKE * d));
        if (node.isJunction && car.grant !== node) {
          if (d < REQUEST_DIST) this.request(car, node, conn, next);
          if (car.grant !== node) v = Math.min(v, stopping(d - (conn.ring ? 2 : 1) * STOP_SHORT));
        }
      }
      const last = next.cars[next.cars.length - 1];
      if (last) {
        const rest = car.conn ? conn.len - car.t : end - car.s + conn.len;
        const gap = rest + (last.conn ? next.end + last.t : last.s) - next.start - CAR_LEN - CAR_GAP;
        v = Math.min(v, follow(gap, last.v));
      }
      if (car.conn && conn.ring) v = Math.min(v, this.ringFollow(car, node));
    }

    car.v = Math.max(0, car.v + Math.min(ACCEL * dt, Math.max(-BRAKE * 2.2 * dt, v - car.v)));
    if (v < 0.02 && car.v < 0.1) car.v = 0;
    const move = car.v * dt;
    car.stuck = move < 0.0005 ? car.stuck + dt : 0;

    if (car.conn) {
      car.t += move;
      if (car.t >= car.conn.len) this.enterLane(car, next, car.t - car.conn.len);
    } else {
      car.s += move;
      if (car.s >= end - 0.03 && !next) {
        if (lane.to.kind === 'house') { list.splice(i, 1); this.dropRequest(car); this.goHome(car); return; }
        this.tryPark(car);
        if (car.state !== 'drive') return;
        car.s = Math.min(car.s, end);
      } else if (car.s >= end && next) {
        if (node.isJunction && car.grant !== node) { car.s = end; car.v = 0; }
        else {
          car.conn = conn || this.net.connector(node, lane, next);
          car.t = car.s - end;
          car.s = end;
          next.inbound++;
        }
      }
    }
    this.pose(car);
  }

  // Keeps distance from the cars ahead on a roundabout.
  ringFollow(car, node) {
    let v = Infinity;
    const c = car.conn;
    for (const o of node.occ) {
      if (o === car || !o.conn || !o.conn.ring) continue;
      const at = o.conn.ringAngle(o.t);
      if (at !== null) {
        const reach = c.ringReach(at);
        const lead = reach - car.t;
        if (reach >= 0 && lead > 0) v = Math.min(v, follow(lead - CAR_LEN - 0.05, o.v));
        // Still on the way in: give way to a car about to pass our entry.
        const upstream = mod(at - c.ring.enter) * RING_R;
        if (car.t < c.cum[1] && upstream < 0.34 && o.conn.ringReach(c.ring.enter) > o.t) v = Math.min(v, stopping(c.cum[1] - 0.16 - car.t));
      }
      if (o.conn.out === c.out) {
        const lead = c.len - car.t - (o.conn.len - o.t);
        if (lead > 0) v = Math.min(v, follow(lead - CAR_LEN - 0.05, o.v));
      }
    }
    return v;
  }

  enterLane(car, next, extra) {
    car.lane.cars.splice(car.lane.cars.indexOf(car), 1);
    next.cars.push(car);
    next.inbound--;
    car.lane = next;
    car.conn = null;
    car.t = 0;
    car.s = next.start + extra;
    car.ri++;
    this.releaseGrant(car);
    if (car.ver !== this.net.version) this.reroute(car);
  }

  // Finds a new way to the car's goal from the end of its current road.
  reroute(car) {
    this.dropRequest(car);
    car.ver = this.net.version;
    const goal = () => (car.mission === 'fetch' ? car.dest.entry : car.house.cell);
    let rest = car.lane.to.cell === goal() ? [] : this.net.route(car.lane.to, goal());
    if (!rest && car.mission === 'fetch') {
      car.dest.incoming--;
      car.mission = 'home';
      rest = car.lane.to.cell === goal() ? [] : this.net.route(car.lane.to, goal());
    }
    if (!rest) {
      car.lane.cars.splice(car.lane.cars.indexOf(car), 1);
      car.state = 'fade';
      car.timer = 0;
      return;
    }
    car.route = [car.lane, ...rest];
    car.ri = 0;
  }

  tryPark(car) {
    const d = car.dest;
    const slot = d.slots.indexOf(null);
    if (slot < 0) return;
    d.slots[slot] = car;
    car.lane.cars.splice(car.lane.cars.indexOf(car), 1);
    car.slot = slot;
    car.state = 'park';
    car.timer = 0;
    car.from = [car.x, car.y, car.a];
    car.to = this.slotPose(d, slot);
    car.v = 0;
  }

  slotPose(d, slot) {
    const along = -0.72 + (slot * 1.44) / (LOT_SLOTS - 1);
    return [
      d.lotX - d.px * 0.18 + Math.abs(d.py) * along,
      d.lotY - d.py * 0.18 + Math.abs(d.px) * along,
      Math.atan2(-d.py, -d.px),
    ];
  }

  park(car, dt) {
    car.timer += dt;
    glide(car, car.from, car.to, Math.min(1, car.timer / PARK_TIME));
    if (car.timer < PARK_TIME) return;
    car.state = 'stay';
    car.timer = 0;
    car.dest.parcels--;
    car.dest.incoming--;
    car.mission = 'home';
    this.score++;
    this.emit('score', { dest: car.dest, car });
  }

  stay(car, dt) {
    car.timer += dt;
    const d = car.dest;
    if (car.timer < STAY_TIME || d.exiting) return;
    const route = this.net.route(this.net.nodes.get(d.entry), car.house.cell);
    if (!route) {
      if (car.timer > 5) { d.slots[car.slot] = null; car.state = 'fade'; car.timer = 0; }
      return;
    }
    const [lane] = route;
    const last = lane.cars[lane.cars.length - 1];
    if (lane.inbound || (last && !last.conn && last.s < lane.start + CAR_LEN * 0.7)) return;
    d.exiting = car;
    lane.inbound++;
    car.lane = lane;
    car.route = route;
    car.ri = 0;
    car.ver = this.net.version;
    car.state = 'leave';
    car.timer = 0;
    car.from = [car.x, car.y, car.a];
    const [x, y] = lane.pointAt(lane.start);
    car.to = [x, y, Math.atan2(lane.uy, lane.ux)];
  }

  leave(car, dt) {
    car.timer += dt;
    glide(car, car.from, car.to, Math.min(1, car.timer / PARK_TIME), true);
    if (car.timer < PARK_TIME) return;
    const { lane, dest } = car;
    const last = lane.cars[lane.cars.length - 1];
    if (last && !last.conn && last.s < lane.start + CAR_LEN) return;
    dest.slots[car.slot] = null;
    dest.exiting = null;
    lane.inbound--;
    lane.cars.push(car);
    car.state = 'drive';
    car.s = lane.start;
    car.conn = null;
    car.v = 0.6;
    if (car.ver !== this.net.version) this.reroute(car);
  }

  pose(car) {
    if (car.conn) {
      [car.x, car.y, car.a] = car.conn.poseAt(car.t);
    } else {
      [car.x, car.y] = car.lane.pointAt(car.s);
      car.a = Math.atan2(car.lane.uy, car.lane.ux);
    }
  }
}

const fail = (why) => ({ ok: false, why });

const stopping = (d) => Math.sqrt(2 * BRAKE * Math.max(0, d - 0.01));

// Fastest safe speed behind a car `gap` ahead that is doing `lead`.
function follow(gap, lead) {
  if (gap <= 0) return Math.max(0, lead * 0.8 + gap * 6);
  return Math.sqrt(lead * lead + 2 * BRAKE * gap);
}

// Slides a car between the road and its parking space.
function glide(car, from, to, t, backing = false) {
  const e = t * t * (3 - 2 * t);
  const reach = 0.28;
  // The curve leaves and arrives in line with the road and the space.
  const c0 = backing ? [from[0] - Math.cos(from[2]) * reach, from[1] - Math.sin(from[2]) * reach]
    : [from[0] + Math.cos(from[2]) * reach, from[1] + Math.sin(from[2]) * reach];
  const c1 = [to[0] - Math.cos(to[2]) * reach, to[1] - Math.sin(to[2]) * reach];
  const m = 1 - e;
  for (const k of [0, 1]) {
    car[k ? 'y' : 'x'] = m * m * m * from[k] + 3 * m * m * e * c0[k] + 3 * m * e * e * c1[k] + e * e * e * to[k];
  }
  car.a = lerpAngle(from[2], to[2], e);
}
