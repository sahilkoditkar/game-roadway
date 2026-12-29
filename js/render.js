import {
  DIRS, LAND, WATER, ROCK, COLORS, CAR_LEN, CAR_WID, ROAD_W, RING_R, PARCEL_CAP, LOT_SLOTS,
} from './config.js';

const TAU = Math.PI * 2;
const ASPHALT = { day: '#4b5160', night: '#5b6274' };

// Draws a Sim onto a canvas. World units are grid cells, with cell centres on
// whole numbers; the camera maps them to pixels.
export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { x: 0, y: 0, scale: 40 };
    this.view = { zoom: 1, dx: 0, dy: 0 }; // the player's own zoom and pan
    this.insets = { top: 70, bottom: 92, left: 18, right: 18 };
    this.night = false;
    this.symbols = false;
    this.fx = [];
    this.focus = null; // cell-space point to zoom in on, used when a run ends
    this.time = 0;
    this.resize();
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cw = window.innerWidth;
    this.ch = window.innerHeight;
    this.canvas.width = Math.round(this.cw * this.dpr);
    this.canvas.height = Math.round(this.ch * this.dpr);
  }

  attach(sim) {
    this.sim = sim;
    this.fx = [];
    this.focus = null;
    this.view = { zoom: 1, dx: 0, dy: 0 };
    this.terrainPaths = makeTerrainPaths(sim);
    this.roadVersion = -1;
    this.treeVersion = -1;
    this.cam = this.target();
  }

  get palette() {
    return this.night ? this.sim.map.night : this.sim.map.day;
  }

  // Camera that frames the whole playable board, before the player's zoom.
  target() {
    const { rect } = this.sim;
    const { insets: m } = this;
    const w = Math.max(80, this.cw - m.left - m.right);
    const h = Math.max(80, this.ch - m.top - m.bottom);
    const fit = Math.min(w / (rect.x1 - rect.x0 + 1.6), h / (rect.y1 - rect.y0 + 1.6), 76);
    if (this.focus) {
      // Leave room for the result card: below the building, or beside it on short screens.
      const scale = clamp(fit * 1.6, 40, this.ch * 0.1);
      const beside = this.ch < 560;
      return { x: this.focus.x + (beside ? (this.cw * 0.27) / scale : 0), y: this.focus.y + (beside ? 0 : (this.ch * 0.29) / scale), scale };
    }
    const scale = fit * this.view.zoom;
    return {
      x: (rect.x0 + rect.x1) / 2 + this.view.dx - (m.left - m.right) / 2 / scale,
      y: (rect.y0 + rect.y1) / 2 + this.view.dy - (m.top - m.bottom) / 2 / scale,
      scale,
    };
  }

  zoomAt(px, py, factor) {
    const before = this.toWorld(px, py);
    const z = Math.min(4, Math.max(1, this.view.zoom * factor));
    if (z === this.view.zoom) return;
    this.view.zoom = z;
    if (z === 1) { this.view.dx = 0; this.view.dy = 0; }
    this.cam = this.target();
    if (z > 1) {
      const after = this.toWorld(px, py);
      this.pan(before.x - after.x, before.y - after.y);
    }
  }

  pan(dx, dy) {
    const { rect } = this.sim;
    const lim = 1 - 1 / this.view.zoom;
    const mx = ((rect.x1 - rect.x0) / 2) * lim + 1;
    const my = ((rect.y1 - rect.y0) / 2) * lim + 1;
    this.view.dx = clamp(this.view.dx + dx, -mx, mx);
    this.view.dy = clamp(this.view.dy + dy, -my, my);
    this.cam = this.target();
  }

  toWorld(px, py) {
    return {
      x: (px - this.cw / 2) / this.cam.scale + this.cam.x,
      y: (py - this.ch / 2) / this.cam.scale + this.cam.y,
    };
  }

  toScreen(x, y) {
    return {
      x: (x - this.cam.x) * this.cam.scale + this.cw / 2,
      y: (y - this.cam.y) * this.cam.scale + this.ch / 2,
    };
  }

  addFx(kind, x, y, extra = {}) {
    if (this.fx.length < 120) this.fx.push({ kind, x, y, t: 0, ...extra });
  }

  draw(dt, ui = {}) {
    const { ctx, sim } = this;
    this.time += dt;
    const goal = this.target();
    const k = 1 - Math.exp(-dt * (this.focus ? 2.4 : 3.2));
    for (const key of ['x', 'y', 'scale']) this.cam[key] += (goal[key] - this.cam[key]) * k;

    const p = this.palette;
    const s = this.cam.scale * this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = p.ground;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(s, 0, 0, s, this.canvas.width / 2 - this.cam.x * s, this.canvas.height / 2 - this.cam.y * s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    this.drawTerrain(p);
    this.refreshRoads();
    this.drawEdgeOfTown(p, ui.building);
    for (const d of sim.dests) this.drawPlot(d);
    this.drawRoads(p);
    this.drawTrees(p);
    this.drawCars(false);
    this.drawRock(p);
    this.drawSignals();
    for (const h of sim.houses) this.drawHouse(h);
    for (const d of sim.dests) this.drawTower(d);
    this.drawFlyovers();
    this.drawCars(true);
    // Warnings go over flyovers, so trouble underneath is never hidden.
    for (const h of sim.houses) this.drawLonely(h);
    for (const d of sim.dests) if (d.overflow > 0) this.drawOverflow(d);
    if (ui.ghost) this.drawGhost(ui.ghost);
    if (ui.hover) this.drawHover(ui.hover);
    if (ui.hint) this.drawHint(ui.hint);
    for (const d of sim.dests) this.drawParcels(d);
    this.drawFx(dt);
  }

  // ---- ground ------------------------------------------------------------------

  drawTerrain(p) {
    const { ctx } = this;
    const { water } = this.terrainPaths;
    ctx.fillStyle = p.shore;
    ctx.strokeStyle = p.shore;
    ctx.lineWidth = 0.3;
    ctx.stroke(water);
    ctx.fillStyle = p.water;
    ctx.fill(water);
  }

  drawRock(p) {
    const { ctx } = this;
    const { rock, peaks, peakShade } = this.terrainPaths;
    ctx.save();
    ctx.translate(0.1, 0.16);
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#000';
    ctx.fill(rock);
    ctx.restore();
    ctx.fillStyle = p.rock;
    ctx.fill(rock);
    ctx.fillStyle = p.rockHi;
    ctx.fill(peaks);
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = '#1b1f3a';
    ctx.fill(peakShade);
    ctx.globalAlpha = 1;
    // Tunnels show as a faint dashed line over the rock they pass under.
    ctx.strokeStyle = this.night ? 'rgba(255,255,255,.28)' : 'rgba(30,34,60,.38)';
    ctx.lineWidth = 0.07;
    ctx.setLineDash([0.16, 0.2]);
    for (const e of this.sim.net.edges) {
      if (e.kind !== 'tunnel') continue;
      const { ux, uy } = e.lanes[0];
      ctx.globalAlpha = e.closing ? 0.35 : 1;
      line(ctx, e.a.x + ux * 0.8, e.a.y + uy * 0.8, e.b.x - ux * 0.8, e.b.y - uy * 0.8);
    }
    ctx.setLineDash([]);
    for (const e of this.sim.net.edges) {
      if (e.kind !== 'tunnel') continue;
      ctx.globalAlpha = e.closing ? 0.35 : 1;
      for (const [n, dir] of [[e.a, 1], [e.b, -1]]) {
        const a = Math.atan2(e.lanes[0].uy * dir, e.lanes[0].ux * dir);
        ctx.save();
        ctx.translate(n.x + Math.cos(a) * 0.62, n.y + Math.sin(a) * 0.62);
        ctx.rotate(a);
        ctx.fillStyle = p.rockHi;
        fillRound(ctx, -0.13, -0.38, 0.28, 0.76, 0.1);
        ctx.fillStyle = '#20232e';
        fillRound(ctx, -0.15, -0.26, 0.14, 0.52, 0.05);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }

  drawTrees(p) {
    const { ctx, sim } = this;
    if (this.treeVersion !== sim.treeVersion) {
      this.treeVersion = sim.treeVersion;
      this.trees = { shade: new Path2D(), body: new Path2D(), top: new Path2D() };
      for (const key of sim.trees) {
        const [x, y] = key.split(',').map(Number);
        const h = hash(x, y);
        const n = 1 + (h % 3);
        for (let i = 0; i < n; i++) {
          const g = hash(x * 7 + i, y * 5 - i);
          const tx = x + ((g % 100) / 100 - 0.5) * 0.6;
          const ty = y + (((g >>> 7) % 100) / 100 - 0.5) * 0.6;
          const r = 0.15 + ((g >>> 14) % 100) / 100 * 0.13;
          dot(this.trees.shade, tx + 0.06, ty + 0.1, r);
          dot(this.trees.body, tx, ty, r);
          dot(this.trees.top, tx - r * 0.22, ty - r * 0.25, r * 0.6);
        }
      }
    }
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = '#000';
    ctx.fill(this.trees.shade);
    ctx.globalAlpha = 1;
    ctx.fillStyle = p.tree;
    ctx.fill(this.trees.body);
    ctx.fillStyle = p.treeHi;
    ctx.fill(this.trees.top);
  }

  // Tints the land outside the board and marks the grid inside it.
  drawEdgeOfTown(p, building) {
    const { ctx } = this;
    const { x0, y0, x1, y1 } = this.sim.rect;
    this.shown = this.shown && this.shown.sim === this.sim ? this.shown : { sim: this.sim, x0, y0, x1, y1 };
    for (const [key, to] of [['x0', x0], ['y0', y0], ['x1', x1], ['y1', y1]]) this.shown[key] += (to - this.shown[key]) * 0.06;
    const r = this.shown;
    ctx.fillStyle = this.night ? 'rgba(6,9,16,.34)' : 'rgba(60,66,80,.13)';
    ctx.beginPath();
    ctx.rect(-60, -60, this.sim.w + 120, this.sim.h + 120);
    ctx.roundRect(r.x0 - 0.6, r.y0 - 0.6, r.x1 - r.x0 + 1.2, r.y1 - r.y0 + 1.2, 0.7);
    ctx.fill('evenodd');
    this.gridGlow = (this.gridGlow || 0) + ((building ? 1 : 0.4) - (this.gridGlow || 0)) * 0.15;
    const key = `${x0},${y0},${x1},${y1}`;
    if (this.gridKey !== key || this.gridSim !== this.sim) {
      this.gridKey = key;
      this.gridSim = this.sim;
      this.grid = new Path2D();
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (this.sim.terrain.at(x, y) === LAND) dot(this.grid, x, y, 0.045);
    }
    ctx.globalAlpha = this.gridGlow;
    ctx.fillStyle = p.dot;
    ctx.fill(this.grid);
    ctx.globalAlpha = 1;
  }

  // ---- roads -----------------------------------------------------------------------

  refreshRoads() {
    const { net } = this.sim;
    if (this.roadVersion === net.version) return;
    this.roadVersion = net.version;
    const open = { body: new Path2D(), dash: new Path2D() };
    const shut = { body: new Path2D(), dash: new Path2D() };
    for (const e of net.edges) {
      if (e.kind === 'flyover') continue;
      const to = e.closing ? shut : open;
      const [l] = e.lanes;
      const s0 = e.a.kind === 'lot' ? 0.2 : e.a.trim;
      const s1 = e.len - (e.b.kind === 'lot' ? 0.2 : e.b.trim);
      segment(to.body, e.a.x + l.ux * s0, e.a.y + l.uy * s0, e.a.x + l.ux * s1, e.a.y + l.uy * s1);
      if (e.a.kind === 'road' && e.b.kind === 'road') {
        segment(to.dash, e.a.x + l.ux * s0, e.a.y + l.uy * s0, e.a.x + l.ux * s1, e.a.y + l.uy * s1);
      }
    }
    for (const n of net.nodes.values()) {
      if (n.kind !== 'road') continue;
      const arms = n.edges.filter((e) => e.kind !== 'flyover').map((e) => {
        const o = e.a === n ? e.b : e.a;
        return { x: n.x + ((o.x - n.x) / e.len) * n.trim, y: n.y + ((o.y - n.y) / e.len) * n.trim, shut: e.closing };
      });
      if (n.control === 'roundabout') {
        for (const a of arms) segment((a.shut ? shut : open).body, a.x, a.y, n.x + (a.x - n.x) * 0.5, n.y + (a.y - n.y) * 0.5);
        continue;
      }
      const to = n.closing ? shut : open;
      if (n.edges.length === 2 && arms.length === 2 && arms[0].shut === arms[1].shut) {
        for (const path of [to.body, to.dash]) {
          path.moveTo(arms[0].x, arms[0].y);
          path.quadraticCurveTo(n.x, n.y, arms[1].x, arms[1].y);
        }
      } else {
        for (const a of arms) segment((a.shut ? shut : open).body, a.x, a.y, n.x, n.y);
        if (!arms.length) segment(to.body, n.x, n.y, n.x + 0.001, n.y);
      }
    }
    this.roads = { open, shut };
    this.rings = [...net.nodes.values()].filter((n) => n.control === 'roundabout');
    this.lights = [...net.nodes.values()].filter((n) => n.control === 'light');
    this.spans = [...net.edges].filter((e) => e.kind === 'bridge');
    this.flyovers = [...net.edges].filter((e) => e.kind === 'flyover');
  }

  drawRoads(p) {
    const { ctx } = this;
    const asphalt = this.night ? ASPHALT.night : ASPHALT.day;
    const { open, shut } = this.roads;

    ctx.lineCap = 'butt';
    for (const e of this.spans) {
      const { ux, uy } = e.lanes[0];
      const [x0, y0, x1, y1] = [e.a.x + ux * 0.42, e.a.y + uy * 0.42, e.b.x - ux * 0.42, e.b.y - uy * 0.42];
      ctx.globalAlpha = e.closing ? 0.35 : 1;
      ctx.strokeStyle = 'rgba(10,30,50,.22)';
      ctx.lineWidth = 0.74;
      line(ctx, x0 + 0.08, y0 + 0.16, x1 + 0.08, y1 + 0.16);
      ctx.strokeStyle = this.night ? '#98a0ae' : '#f6f3ec';
      ctx.lineWidth = 0.76;
      line(ctx, x0, y0, x1, y1);
      ctx.strokeStyle = this.night ? '#767e8d' : '#cfcabd';
      ctx.lineWidth = 0.6;
      line(ctx, x0, y0, x1, y1);
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';

    for (const [set, alpha] of [[shut, 0.3], [open, 1]]) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = p.casing;
      ctx.lineWidth = ROAD_W + 0.1;
      ctx.stroke(set.body);
      if (set === open) {
        ctx.fillStyle = p.casing;
        for (const n of this.rings) disc(ctx, n.x, n.y, RING_R + ROAD_W * 0.42 + 0.05);
        for (const d of this.sim.dests) this.drawBays(d);
      }
      ctx.strokeStyle = asphalt;
      ctx.lineWidth = ROAD_W;
      ctx.stroke(set.body);
    }
    if (this.cam.scale > 17) {
      ctx.lineCap = 'butt';
      ctx.strokeStyle = 'rgba(255,255,255,.34)';
      ctx.lineWidth = 0.028;
      ctx.setLineDash([0.13, 0.12]);
      ctx.stroke(open.dash);
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
    }
    for (const n of this.rings) {
      ctx.fillStyle = asphalt;
      disc(ctx, n.x, n.y, RING_R + ROAD_W * 0.42);
      ctx.fillStyle = this.night ? '#8a92a3' : '#e9e6dd';
      disc(ctx, n.x, n.y, 0.2);
      ctx.fillStyle = p.tree;
      disc(ctx, n.x, n.y, 0.155);
      ctx.fillStyle = p.treeHi;
      disc(ctx, n.x - 0.03, n.y - 0.035, 0.09);
    }
  }

  drawSignals() {
    const { ctx, sim } = this;
    for (const n of this.lights) {
      if (n.control !== 'light') continue;
      for (const e of n.edges) {
        const o = e.a === n ? e.b : e.a;
        const ux = (o.x - n.x) / e.len;
        const uy = (o.y - n.y) / e.len;
        const go = sim.isGreen(n, e);
        const x = n.x + ux * 0.4 + uy * 0.34;
        const y = n.y + uy * 0.4 - ux * 0.34;
        ctx.fillStyle = '#20242e';
        disc(ctx, x, y, 0.105);
        ctx.fillStyle = go ? '#35d07f' : '#ff5a52';
        disc(ctx, x, y, 0.068);
      }
    }
  }

  drawFlyovers() {
    const { ctx } = this;
    for (const e of this.flyovers) this.strokeFlyover(e.a.x, e.a.y, e.b.x, e.b.y, e.closing ? 0.35 : 1);
    ctx.globalAlpha = 1;
  }

  // Solid where it meets the ground, then see-through, so that whatever stands
  // or drives underneath stays in view. The tint is faint because a stronger one
  // makes one house colour look like another. The rails keep its outline clear.
  strokeFlyover(ax, ay, bx, by, alpha) {
    const { ctx } = this;
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    const ramp = Math.min(0.4, 0.95 / len);
    const fade = (rgb, solid, middle) => {
      const g = ctx.createLinearGradient(ax, ay, bx, by);
      for (const [at, a] of [[0, solid], [ramp * 0.45, solid], [ramp, middle], [1 - ramp, middle], [1 - ramp * 0.45, solid], [1, solid]]) g.addColorStop(at, `rgba(${rgb},${a})`);
      return g;
    };
    const cut = Math.min(0.9, len / 3);
    ctx.globalAlpha = alpha * 0.1;
    ctx.strokeStyle = '#0a0d18';
    ctx.lineWidth = 0.62;
    line(ctx, ax + ux * cut + 0.14, ay + uy * cut + 0.26, bx - ux * cut + 0.14, by - uy * cut + 0.26);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = fade('58,111,176', 1, this.night ? 0.16 : 0.12);
    ctx.lineWidth = 0.62;
    line(ctx, ax, ay, bx, by);
    // Rails: one outline down both sides and round the ends.
    const turn = Math.atan2(uy, ux);
    for (const [color, width] of [['rgba(29,52,92,.75)', 0.11], [this.night ? '#d5dae5' : '#ffffff', 0.06]]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(ax, ay, 0.32, turn + Math.PI / 2, turn - Math.PI / 2);
      ctx.arc(bx, by, 0.32, turn - Math.PI / 2, turn + Math.PI / 2);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    ctx.strokeStyle = '#ffd35c';
    ctx.lineWidth = 0.04;
    ctx.setLineDash([0.3, 0.18]);
    line(ctx, ax, ay, bx, by);
    ctx.setLineDash([]);
    ctx.lineCap = 'round';
    ctx.globalAlpha = 1;
  }

  // ---- cars ---------------------------------------------------------------------------

  // Cars on a flyover, or on the junction at either end, are drawn over it.
  isRaised(car) {
    if (car.state !== 'drive') return false;
    return car.lane.edge.kind === 'flyover' || Boolean(car.conn && car.conn.node.edges.some((e) => e.kind === 'flyover'));
  }

  drawCars(raised) {
    const { ctx, sim } = this;
    for (const car of sim.cars) {
      if (this.isRaised(car) !== raised) continue;
      ctx.save();
      ctx.translate(car.x, car.y);
      ctx.rotate(car.a);
      if (car.state === 'fade') ctx.globalAlpha = Math.max(0, 1 - car.timer / 1.2);
      const c = COLORS[car.color];
      const l = CAR_LEN;
      const w = CAR_WID;
      if (this.night) {
        const beam = ctx.createLinearGradient(l / 2, 0, l / 2 + 0.75, 0);
        beam.addColorStop(0, 'rgba(255,238,180,.5)');
        beam.addColorStop(1, 'rgba(255,238,180,0)');
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(l / 2, -w * 0.4);
        ctx.lineTo(l / 2 + 0.75, -w * 1.5);
        ctx.lineTo(l / 2 + 0.75, w * 1.5);
        ctx.lineTo(l / 2, w * 0.4);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(0,0,0,.28)';
      fillRound(ctx, -l / 2 - 0.005, -w / 2 + 0.015, l + 0.02, w + 0.02, 0.055);
      ctx.fillStyle = c.main;
      fillRound(ctx, -l / 2, -w / 2, l, w, 0.05);
      ctx.fillStyle = 'rgba(20,24,36,.55)';
      fillRound(ctx, l * 0.08, -w * 0.38, l * 0.2, w * 0.76, 0.02);
      ctx.fillStyle = c.light;
      fillRound(ctx, -l * 0.3, -w * 0.36, l * 0.36, w * 0.72, 0.03);
      if (car.mission === 'home' && car.state !== 'fade') {
        box(ctx, -l * 0.14, 0, 0.115);
      }
      ctx.restore();
    }
  }

  // ---- buildings -------------------------------------------------------------------------

  pop(born) {
    const t = Math.min(1, (this.sim.time - born) / 0.45);
    return t >= 1 ? 1 : 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2; // overshoots, then settles
  }

  drawHouse(h) {
    const { ctx } = this;
    const c = COLORS[h.color];
    const node = this.sim.net.nodes.get(h.cell);
    const edge = node.edges.find((e) => !e.closing);
    const k = this.pop(h.born);
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.scale(k, k);
    const a = edge ? Math.atan2((edge.a === node ? 1 : -1) * edge.lanes[0].uy, (edge.a === node ? 1 : -1) * edge.lanes[0].ux) : 0;
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    ctx.save();
    ctx.translate(0.07, 0.12);
    ctx.rotate(a);
    fillRound(ctx, -0.31, -0.3, 0.62, 0.6, 0.1);
    ctx.restore();
    ctx.rotate(a);
    ctx.fillStyle = c.main;
    fillRound(ctx, -0.31, -0.3, 0.62, 0.6, 0.1);
    // Roof: the half away from the sun is darker.
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(-0.31, -0.3, 0.62, 0.6, 0.1);
    ctx.clip();
    ctx.fillStyle = c.dark;
    ctx.globalAlpha *= 0.55;
    const flip = Math.cos(a) >= 0 ? 1 : -1;
    ctx.fillRect(-0.31, flip > 0 ? 0 : -0.3, 0.62, 0.3);
    ctx.restore();
    ctx.strokeStyle = c.light;
    ctx.lineWidth = 0.035;
    line(ctx, -0.29, 0, 0.29, 0);
    // One lit window for each car at home.
    for (let i = 0; i < 2; i++) {
      ctx.fillStyle = i < h.idle ? (this.night ? '#ffe9a8' : '#fff') : 'rgba(0,0,0,.28)';
      fillRound(ctx, 0.08, i ? 0.09 : -0.19, 0.12, 0.1, 0.03);
    }
    ctx.restore();
    if (this.symbols) this.drawSymbol(h.color, h.x, h.y, 0.17 * k);
  }

  // Marks a house nobody has connected yet.
  drawLonely(h) {
    if (this.sim.time - h.born < 6 || this.sim.net.nodes.get(h.cell).edges.some((e) => !e.closing)) return;
    const { ctx } = this;
    const { x } = h;
    const y = h.y - 0.52;
    const bob = Math.sin(this.time * 4) * 0.04;
    ctx.fillStyle = '#fff';
    disc(ctx, x, y + bob, 0.17);
    ctx.fillStyle = '#d8462f';
    fillRound(ctx, x - 0.028, y + bob - 0.1, 0.056, 0.12, 0.02);
    disc(ctx, x, y + bob + 0.07, 0.03);
  }

  scaled(d, draw) {
    const { ctx } = this;
    const k = this.pop(d.born);
    ctx.save();
    ctx.translate(d.cx, d.cy);
    ctx.scale(k, k);
    ctx.translate(-d.cx, -d.cy);
    draw(ctx);
    ctx.restore();
  }

  // The paving a destination stands on.
  drawPlot(d) {
    this.scaled(d, (ctx) => {
      ctx.fillStyle = 'rgba(0,0,0,.12)';
      fillRound(ctx, d.x - 0.4, d.y - 0.34, d.w - 0.12, d.h - 0.12, 0.2);
      ctx.fillStyle = this.night ? '#737b8e' : '#f4f1e9';
      fillRound(ctx, d.x - 0.46, d.y - 0.46, d.w - 0.08, d.h - 0.08, 0.2);
    });
  }

  // Parking bays, drawn over road outlines so the driveway runs straight in.
  drawBays(d) {
    this.scaled(d, (ctx) => {
      ctx.fillStyle = this.night ? ASPHALT.night : ASPHALT.day;
      const flat = Math.abs(d.px) > 0;
      const lw = flat ? 0.84 : 1.84;
      const lh = flat ? 1.84 : 0.84;
      fillRound(ctx, d.lotX - lw / 2, d.lotY - lh / 2, lw, lh, 0.14);
      ctx.strokeStyle = 'rgba(255,255,255,.4)';
      ctx.lineWidth = 0.025;
      for (let i = 1; i < LOT_SLOTS; i++) {
        const s = -0.96 + (i * 1.92) / LOT_SLOTS;
        const x = d.lotX - d.px * 0.38;
        const y = d.lotY - d.py * 0.38;
        if (flat) line(ctx, x, y + s, x + d.px * 0.42, y + s);
        else line(ctx, x + s, y, x + s, y + d.py * 0.42);
      }
    });
  }

  // The building: a dark side, then the roof lifted off it.
  drawTower(d) {
    const c = COLORS[d.color];
    this.scaled(d, (ctx) => {
      const roof = d.cy - 0.11;
      ctx.fillStyle = 'rgba(0,0,0,.2)';
      this.footprint(d.color, d.cx + 0.1, d.cy + 0.18, 0.8);
      ctx.fillStyle = c.dark;
      this.footprint(d.color, d.cx, d.cy + 0.06, 0.8);
      ctx.fillStyle = c.main;
      this.footprint(d.color, d.cx, roof, 0.8);
      ctx.fillStyle = c.light;
      ctx.globalAlpha = 0.5;
      this.footprint(d.color, d.cx, roof, 0.62);
      ctx.globalAlpha = 1;
      ctx.fillStyle = c.main;
      this.footprint(d.color, d.cx, roof, 0.55);
    });
  }

  // Every colour has its own building shape, so colour is never the only cue.
  footprint(color, x, y, r) {
    const { ctx } = this;
    ctx.beginPath();
    if (color === 0) ctx.roundRect(x - r, y - r, r * 2, r * 2, r * 0.25);
    else if (color === 1) ctx.arc(x, y, r, 0, TAU);
    else {
      const sides = [0, 0, 8, 6, 5, 3][color];
      const turn = [0, 0, Math.PI / 8, 0, -Math.PI / 2, -Math.PI / 2][color];
      const grow = color === 5 ? 1.24 : 1.05;
      const round = color === 5 ? 0.24 : 0.19;
      const pts = Array.from({ length: sides }, (_, i) => [
        x + Math.cos(turn + (i / sides) * TAU) * r * grow,
        y + Math.sin(turn + (i / sides) * TAU) * r * grow + (color === 5 ? r * 0.24 : 0),
      ]);
      const mid = [(pts[0][0] + pts[sides - 1][0]) / 2, (pts[0][1] + pts[sides - 1][1]) / 2];
      ctx.moveTo(...mid);
      for (let i = 0; i < sides; i++) ctx.arcTo(...pts[i], ...pts[(i + 1) % sides], r * round);
      ctx.closePath();
    }
    ctx.fill();
  }

  drawSymbol(color, x, y, r) {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(16,20,32,.72)';
    disc(ctx, x, y, r * 1.35);
    ctx.fillStyle = '#fff';
    this.footprint(color, x, y, r * 0.8);
  }

  drawParcels(d) {
    if (!d.parcels) return;
    const { ctx } = this;
    const n = Math.min(d.parcels, 12);
    const per = n > 8 ? 4 : n > 4 ? Math.ceil(n / 2) : n;
    const rows = Math.ceil(n / per);
    const gap = 0.36;
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / per);
      const inRow = Math.min(per, n - row * per);
      const x = d.cx + (i - row * per - (inRow - 1) / 2) * gap;
      const y = d.cy - 0.11 + (row - (rows - 1) / 2) * gap;
      const hot = i >= PARCEL_CAP;
      ctx.fillStyle = 'rgba(10,14,28,.28)';
      fillRound(ctx, x - 0.12, y - 0.09, 0.28, 0.28, 0.05);
      box(ctx, x, y, 0.28, hot);
    }
    if (this.symbols) this.drawSymbol(d.color, d.cx + 0.78, d.cy - 0.78, 0.2);
  }

  drawOverflow(d) {
    const { ctx } = this;
    const pulse = 1 + Math.sin(this.time * (4 + d.overflow * 8)) * 0.02 * (1 + d.overflow);
    const r = 1.2 * pulse;
    ctx.lineWidth = 0.17;
    ctx.strokeStyle = this.night ? 'rgba(255,255,255,.22)' : 'rgba(255,255,255,.75)';
    ctx.beginPath();
    ctx.arc(d.cx, d.cy, r, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = '#e23b2e';
    ctx.beginPath();
    ctx.arc(d.cx, d.cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * Math.min(1, d.overflow));
    ctx.stroke();
  }

  // ---- overlays ------------------------------------------------------------------------------

  drawHover({ cell, erase }) {
    const { ctx, sim } = this;
    const x = cell % sim.w;
    const y = Math.floor(cell / sim.w);
    ctx.strokeStyle = erase ? '#e23b2e' : this.night ? 'rgba(255,255,255,.55)' : 'rgba(40,46,60,.5)';
    ctx.lineWidth = 0.05;
    ctx.beginPath();
    ctx.roundRect(x - 0.42, y - 0.42, 0.84, 0.84, 0.18);
    ctx.stroke();
  }

  drawGhost(g) {
    const { ctx, sim } = this;
    const xy = (cell) => [cell % sim.w, Math.floor(cell / sim.w)];
    const tint = g.ok ? 1 : 0.45;
    if (g.kind === 'flyover') {
      const [ax, ay] = xy(g.a);
      const [bx, by] = g.b === null ? [g.x, g.y] : xy(g.b);
      this.strokeFlyover(ax, ay, bx, by, tint * 0.75);
      if (!g.ok) { ctx.strokeStyle = 'rgba(226,59,46,.7)'; ctx.lineWidth = 0.12; line(ctx, ax, ay, bx, by); }
    } else if (g.kind === 'span') {
      const [ax, ay] = xy(g.span.a);
      const [bx, by] = xy(g.span.b);
      ctx.globalAlpha = 0.85;
      ctx.lineCap = 'butt';
      ctx.strokeStyle = g.ok ? '#fff' : '#e23b2e';
      ctx.lineWidth = 0.62;
      ctx.setLineDash([0.3, 0.16]);
      line(ctx, ax, ay, bx, by);
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
      ctx.globalAlpha = 1;
    } else {
      const [x, y] = xy(g.cell);
      ctx.strokeStyle = g.ok ? '#fff' : '#e23b2e';
      ctx.lineWidth = 0.08;
      ctx.beginPath();
      ctx.arc(x, y, g.kind === 'roundabout' ? 0.58 : 0.44, 0, TAU);
      ctx.stroke();
      if (g.ok) { ctx.fillStyle = 'rgba(255,255,255,.35)'; disc(ctx, x, y, g.kind === 'roundabout' ? 0.58 : 0.44); }
    }
  }

  // The dotted line and moving fingertip that teach the first road.
  drawHint({ path }) {
    if (path.length < 2) return;
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(255,255,255,.85)';
    ctx.lineWidth = 0.1;
    ctx.setLineDash([0.02, 0.26]);
    ctx.beginPath();
    path.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    ctx.setLineDash([]);
    const t = ((this.time * 0.36) % 1.25) * (path.length - 1);
    const i = Math.min(path.length - 2, Math.floor(t));
    const f = Math.min(1, t - i);
    const x = path[i][0] + (path[i + 1][0] - path[i][0]) * f;
    const y = path[i][1] + (path[i + 1][1] - path[i][1]) * f;
    ctx.fillStyle = 'rgba(29,34,48,.25)';
    disc(ctx, x + 0.04, y + 0.08, 0.26);
    ctx.fillStyle = '#fff';
    disc(ctx, x, y, 0.24);
    ctx.fillStyle = '#0b6b4a';
    disc(ctx, x, y, 0.12);
  }

  drawFx(dt) {
    const { ctx } = this;
    for (const f of this.fx) {
      f.t += dt;
      const life = f.kind === 'ring' ? 0.7 : 0.8;
      const t = f.t / life;
      f.done = t >= 1;
      if (f.done) continue;
      const out = 1 - (1 - t) ** 3;
      ctx.globalAlpha = 1 - t;
      if (f.kind === 'ring') {
        ctx.strokeStyle = f.color;
        ctx.lineWidth = 0.14 * (1 - t) + 0.02;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.size * (0.6 + out * 0.9), 0, TAU);
        ctx.stroke();
      } else if (f.kind === 'parcel') {
        box(ctx, f.x, f.y - out * 0.9, 0.3);
      } else if (f.kind === 'puff') {
        ctx.fillStyle = f.color;
        for (let i = 0; i < 5; i++) {
          const a = i * 1.26 + f.x;
          disc(ctx, f.x + Math.cos(a) * out * 0.5, f.y + Math.sin(a) * out * 0.5, 0.11 * (1 - t));
        }
      }
      ctx.globalAlpha = 1;
    }
    this.fx = this.fx.filter((f) => !f.done);
  }
}

// Paints a small still of a map for the menu.
export function drawMapPreview(canvas, sim, night) {
  const ctx = canvas.getContext('2d');
  const p = night ? sim.map.night : sim.map.day;
  const s = Math.max(canvas.width / (sim.w - 6), canvas.height / (sim.h - 2));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = p.ground;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(s, 0, 0, s, canvas.width / 2 - ((sim.w - 1) / 2) * s, canvas.height / 2 - ((sim.h - 1) / 2) * s);
  const { water, rock, peaks } = makeTerrainPaths(sim);
  ctx.strokeStyle = p.shore;
  ctx.lineWidth = 0.45;
  ctx.stroke(water);
  ctx.fillStyle = p.water;
  ctx.fill(water);
  ctx.fillStyle = p.rock;
  ctx.fill(rock);
  ctx.fillStyle = p.rockHi;
  ctx.fill(peaks);
}

function makeTerrainPaths(sim) {
  const { terrain } = sim;
  const peaks = new Path2D();
  const peakShade = new Path2D();
  for (let y = -terrain.pad; y < terrain.h + terrain.pad; y++) {
    for (let x = -terrain.pad; x < terrain.w + terrain.pad; x++) {
      if (terrain.at(x, y) !== ROCK) continue;
      const g = hash(x, y);
      if (g % 5 === 0) continue;
      const cx = x + ((g % 37) / 37 - 0.5) * 0.35;
      const cy = y + (((g >>> 6) % 37) / 37 - 0.5) * 0.3;
      const r = 0.24 + ((g >>> 12) % 20) / 110;
      peaks.moveTo(cx - r, cy + r * 0.7);
      peaks.lineTo(cx, cy - r * 0.8);
      peaks.lineTo(cx + r, cy + r * 0.7);
      peaks.closePath();
      peakShade.moveTo(cx, cy - r * 0.8);
      peakShade.lineTo(cx + r, cy + r * 0.7);
      peakShade.lineTo(cx + r * 0.15, cy + r * 0.7);
      peakShade.closePath();
    }
  }
  return { water: blobPath(terrain, WATER, 0.42), rock: blobPath(terrain, ROCK, 0.4), peaks, peakShade };
}

// Outline of all cells of one type, with rounded corners in and out.
function blobPath(terrain, type, r) {
  const path = new Path2D();
  const is = (x, y) => terrain.at(x, y) === type;
  const e = 0.02;
  for (let y = -terrain.pad; y < terrain.h + terrain.pad; y++) {
    for (let x = -terrain.pad; x < terrain.w + terrain.pad; x++) {
      const n = is(x, y - 1);
      const s = is(x, y + 1);
      const w = is(x - 1, y);
      const o = is(x + 1, y);
      if (is(x, y)) {
        const l = x - 0.5 - (w ? e : 0);
        const t = y - 0.5 - (n ? e : 0);
        const rr = x + 0.5 + (o ? e : 0);
        const b = y + 0.5 + (s ? e : 0);
        path.roundRect(l, t, rr - l, b - t, [n || w ? 0 : r, n || o ? 0 : r, s || o ? 0 : r, s || w ? 0 : r]);
      } else {
        for (const [v, h, dx, dy] of [[n, w, -1, -1], [n, o, 1, -1], [s, o, 1, 1], [s, w, -1, 1]]) {
          if (!v || !h) continue;
          const cx = x + dx * (0.5 + e);
          const cy = y + dy * (0.5 + e);
          // Keep the winding of the cell rectangles, or overlaps would cut holes.
          const ends = [[cx - dx * r, cy], [cx, cy - dy * r]];
          if (dx * dy < 0) ends.reverse();
          path.moveTo(cx, cy);
          path.lineTo(...ends[0]);
          path.quadraticCurveTo(x + dx * 0.5, y + dy * 0.5, ...ends[1]);
          path.closePath();
        }
      }
    }
  }
  return path;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function hash(x, y) {
  let h = Math.imul(x + 101, 374761393) + Math.imul(y + 57, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function line(ctx, x0, y0, x1, y1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function segment(path, x0, y0, x1, y1) {
  path.moveTo(x0, y0);
  path.lineTo(x1, y1);
}

function disc(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

// A parcel: a box with a short strip of tape. The tape stops halfway and never
// takes the roof's colour, so one box cannot be misread as two.
function box(ctx, x, y, size, hot = false) {
  ctx.fillStyle = hot ? '#1d2230' : '#fff';
  fillRound(ctx, x - size / 2, y - size / 2, size, size, size * 0.2);
  ctx.fillStyle = hot ? '#ff6257' : '#b9783a';
  ctx.fillRect(x - size * 0.13, y - size / 2, size * 0.26, size * 0.5);
}

function dot(path, x, y, r) {
  path.moveTo(x + r, y);
  path.arc(x, y, r, 0, TAU);
}

function fillRound(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}
