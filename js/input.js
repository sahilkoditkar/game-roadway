import { DIRS, LAND, ITEMS } from './config.js';

// Turns pointer and keyboard input into building actions.
export class Input {
  constructor({ canvas, renderer, getSim, canPlay, onTool, notify }) {
    this.renderer = renderer;
    this.getSim = getSim;
    this.canPlay = canPlay;
    this.onTool = onTool;
    this.notify = notify;
    this.tool = 'road'; // road | erase | flyover | roundabout | light
    this.stroke = null;
    this.ghost = null;
    this.hover = null;
    this.pointers = new Map();
    this.pinch = null;

    canvas.addEventListener('pointerdown', (e) => this.down(e));
    canvas.addEventListener('pointermove', (e) => this.move(e));
    canvas.addEventListener('pointerup', (e) => { this.up(e); this.drop(); });
    canvas.addEventListener('pointercancel', (e) => { this.up(e, true); this.drop(); });
    canvas.addEventListener('pointerleave', () => { this.hover = null; });
    // Without this the browser reads a quick stroke as a scroll fling, and then
    // swallows the next tap on the toolbar to stop it.
    canvas.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.canPlay()) this.renderer.zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
    this.canvas = canvas;
  }

  get building() {
    return Boolean(this.stroke) || this.tool !== 'road';
  }

  setTool(tool) {
    this.tool = tool;
    this.drop();
    this.onTool(tool);
  }

  // Lets go of the current stroke. What it did becomes the change undo reverts.
  drop() {
    this.stroke = null;
    this.ghost = null;
    this.getSim()?.endEdit();
  }

  undo() {
    if (!this.canPlay()) return;
    this.drop();
    const { ok, missing } = this.getSim().undo();
    if (!ok) this.notify('Nothing to undo');
    else if (missing) this.notify('Part of that road is gone for good: something new stands there');
  }

  cancel() {
    this.drop();
    this.hover = null;
    if (this.tool !== 'road') this.setTool('road');
  }

  cellUnder(w) {
    return this.getSim().cellAt(Math.round(w.x), Math.round(w.y));
  }

  down(e) {
    if (!this.canPlay()) return;
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      this.drop();
      this.pinch = this.pinchState();
      return;
    }
    if (this.pinch) return;
    const w = this.renderer.toWorld(e.clientX, e.clientY);
    if (e.button === 1) { e.preventDefault(); this.stroke = { mode: 'pan', x: e.clientX, y: e.clientY }; return; }
    this.getSim().beginEdit();
    const mode = e.button === 2 ? 'erase' : this.tool;
    const cell = this.cellUnder(w);
    if (mode === 'erase') {
      this.stroke = { mode, last: w };
      this.eraseTo(w);
    } else if (mode === 'road') {
      this.stroke = { mode, last: this.anchor(cell) };
    } else if (mode === 'flyover') {
      const kind = this.getSim().cellKind(cell);
      if (kind === 'road' || kind === 'empty') this.stroke = { mode, from: cell };
      else this.notify('Start a flyover on open land or a road');
      this.updateGhost(w);
    } else {
      this.stroke = { mode };
      this.updateGhost(w);
    }
  }

  // Strokes that begin on a destination start from its driveway.
  anchor(cell) {
    const sim = this.getSim();
    if (cell < 0) return -1;
    const b = sim.build[cell];
    if (b && b.type === 'dest') return b.stub;
    return sim.cellKind(cell) === 'blocked' ? -1 : cell;
  }

  move(e) {
    if (!this.canPlay()) { this.hover = null; return; }
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch) {
      if (this.pointers.size === 2) this.applyPinch();
      return;
    }
    const w = this.renderer.toWorld(e.clientX, e.clientY);
    const cell = this.cellUnder(w);
    this.hover = e.pointerType === 'mouse' && this.getSim().inRect(cell) ? { cell, erase: this.tool === 'erase' || this.stroke?.mode === 'erase' } : null;
    if (!this.stroke) { this.updateGhost(w); return; }
    const { stroke } = this;
    if (stroke.mode === 'pan') {
      const k = this.renderer.cam.scale;
      this.renderer.pan((stroke.x - e.clientX) / k, (stroke.y - e.clientY) / k);
      stroke.x = e.clientX;
      stroke.y = e.clientY;
    } else if (stroke.mode === 'erase') {
      this.eraseTo(w);
    } else if (stroke.mode === 'road') {
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      for (const c of events.length ? events : [e]) this.drawTo(this.renderer.toWorld(c.clientX, c.clientY));
    } else this.updateGhost(w);
  }

  up(e, cancelled = false) {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (!this.pointers.size) this.pinch = null;
      return;
    }
    const { stroke } = this;
    this.stroke = null;
    if (!stroke || cancelled || !this.canPlay()) { this.ghost = null; return; }
    const sim = this.getSim();
    const w = this.renderer.toWorld(e.clientX, e.clientY);
    const cell = this.cellUnder(w);
    if (stroke.mode === 'road' && this.ghost?.kind === 'span' && this.ghost.progress > 0.55) {
      this.report(sim.buildSpan(this.ghost.span));
    } else if (stroke.mode === 'road') {
      this.arrive(stroke, w, true);
    } else if (stroke.mode === 'flyover') {
      const to = this.anchor(cell);
      if (to !== stroke.from && to >= 0) {
        const r = sim.buildFlyover(stroke.from, to);
        if (r.ok) this.setTool('road');
        else this.report(r, 'Flyovers need 3 to 18 tiles between two open spots');
      }
    } else if (stroke.mode === 'roundabout' || stroke.mode === 'light') {
      const r = sim.toggleControl(cell, stroke.mode);
      if (r.ok) { if (!sim.inv[stroke.mode] || r.removed) this.setTool('road'); } else {
        this.report(r, stroke.mode === 'light' ? 'Place signals on a road tile'
          : 'Roundabouts go on a road tile, away from driveways and other roundabouts');
      }
    }
    this.ghost = null;
  }

  pinchState() {
    const [a, b] = [...this.pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  }

  applyPinch() {
    const now = this.pinchState();
    const k = this.renderer.cam.scale;
    this.renderer.zoomAt(now.x, now.y, now.d / this.pinch.d);
    if (this.renderer.view.zoom > 1) this.renderer.pan((this.pinch.x - now.x) / k, (this.pinch.y - now.y) / k);
    this.pinch = now;
  }

  report(result, blocked) {
    if (result.ok) return;
    if (result.why in ITEMS) this.notify(`No ${ITEMS[result.why].many} left`, result.why);
    else if (blocked) this.notify(blocked);
  }

  eraseTo(w) {
    const sim = this.getSim();
    const from = this.stroke.last;
    const n = Math.max(1, Math.ceil(Math.hypot(w.x - from.x, w.y - from.y) / 0.3));
    for (let i = 1; i <= n; i++) {
      const p = { x: from.x + ((w.x - from.x) * i) / n, y: from.y + ((w.y - from.y) * i) / n };
      // A flyover is only picked where no ground road lies under the pointer.
      if (!sim.erase(this.cellUnder(p))) sim.eraseFlyoverNear(p.x, p.y);
    }
    this.stroke.last = w;
  }

  // Extends the road, one tile at a time, towards the pointer.
  drawTo(w) {
    const { stroke } = this;
    this.ghost = null;
    if (stroke.last < 0) stroke.last = this.anchor(this.cellUnder(w));
    else for (let i = 0; i < 60 && this.stepTowards(stroke, w); i++);
  }

  // Returns true while there is further to go.
  stepTowards(stroke, w) {
    const sim = this.getSim();
    const lx = stroke.last % sim.w;
    const ly = Math.floor(stroke.last / sim.w);
    const dx = w.x - lx;
    const dy = w.y - ly;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) < 0.6) return false;
    const main = DIRS.findIndex(([x, y]) => x === (ax > ay * 0.5 ? Math.sign(dx) : 0) && y === (ay > ax * 0.5 ? Math.sign(dy) : 0));
    const away = ([x, y]) => Math.hypot(dx - x, dy - y);
    const here = Math.hypot(dx, dy);
    // When something is in the way, slip past it if that still gets us closer.
    const sides = here < 1.4 ? [] : [DIRS[(main + 1) % 8], DIRS[(main + 7) % 8]].sort((p, q) => away(p) - away(q)).filter((d) => away(d) < here - 0.2);
    for (const [sx, sy] of [DIRS[main], ...sides]) {
      const next = sim.cellAt(lx + sx, ly + sy);
      if (!sim.inRect(next)) continue;
      if (sim.terrainAt(next) !== LAND) {
        if (sx === DIRS[main][0] && sy === DIRS[main][1]) return this.trySpan(stroke, w);
        continue;
      }
      if (sim.build[next]) {
        if (sim.build[next] !== sim.build[this.cellUnder(w)]) continue;
        this.arrive(stroke, w, false);
        return false;
      }
      const r = sim.connect(stroke.last, next);
      if (r.ok) { stroke.last = next; return true; }
      if (r.why === 'road') {
        if (!stroke.warned) { stroke.warned = true; this.report(r); }
        return false;
      }
      if (r.why === 'cross') {
        // Another diagonal is in the way: go round by the corner it uses.
        const corner = [sim.cellAt(lx + sx, ly), sim.cellAt(lx, ly + sy)].find((c) => sim.cellKind(c) === 'road' && sim.connect(stroke.last, c).ok);
        if (corner === undefined) continue;
        stroke.last = corner;
        return true;
      }
    }
    return false;
  }

  // Joins the road to the house or building under the pointer. A house that
  // already has a driveway only turns round if the stroke ends on it.
  arrive(stroke, w, ended) {
    const sim = this.getSim();
    const cell = this.cellUnder(w);
    const b = cell < 0 ? null : sim.build[cell];
    if (!b || stroke.last < 0 || stroke.last === cell) return;
    if (b.type === 'house' && !ended && sim.net.nodes.get(cell).edges.some((e) => !e.closing)) return;
    const door = b.type === 'house' ? cell : b.stub;
    const gap = Math.max(Math.abs((door % sim.w) - (stroke.last % sim.w)), Math.abs(Math.floor(door / sim.w) - Math.floor(stroke.last / sim.w)));
    if (gap === 1) this.report(sim.connect(stroke.last, door));
  }

  // Previews the bridge or tunnel the pointer is heading along, and builds it
  // once the pointer reaches the far side. Returns true when built.
  trySpan(stroke, w) {
    const sim = this.getSim();
    const ax = stroke.last % sim.w;
    const ay = Math.floor(stroke.last / sim.w);
    const heading = Math.atan2(w.y - ay, w.x - ax);
    let best = null;
    let bestOff = 0.62;
    for (let dir = 0; dir < 8; dir++) {
      const span = sim.findSpan(stroke.last, dir);
      if (!span) continue;
      const [dx, dy] = DIRS[dir];
      const off = Math.abs(Math.atan2(Math.sin(heading - Math.atan2(dy, dx)), Math.cos(heading - Math.atan2(dy, dx))));
      if (off < bestOff) { bestOff = off; best = span; }
    }
    if (!best) return false;
    const [dx, dy] = DIRS[best.dir];
    const unit = Math.hypot(dx, dy);
    const total = (best.cells.length + 1) * unit;
    const progress = ((w.x - ax) * dx + (w.y - ay) * dy) / unit / total;
    const ok = sim.inv[best.kind] > 0;
    this.ghost = { kind: 'span', span: best, progress, ok };
    if (progress < 1 - 0.55 / total) return false;
    this.ghost = null;
    const r = sim.buildSpan(best);
    if (!r.ok) {
      if (!stroke.warned) { stroke.warned = true; this.report(r); }
      return false;
    }
    stroke.last = best.b;
    return true;
  }

  updateGhost(w) {
    const sim = this.getSim();
    const cell = this.cellUnder(w);
    if (this.tool === 'flyover') {
      if (!this.stroke) { this.ghost = null; return; }
      const to = this.anchor(cell);
      this.ghost = { kind: 'flyover', a: this.stroke.from, b: to < 0 ? null : to, x: w.x, y: w.y, ok: to >= 0 && sim.canFlyover(this.stroke.from, to) };
    } else if (this.tool === 'roundabout' || this.tool === 'light') {
      const node = sim.net.nodes.get(cell);
      const same = node && node.control === this.tool;
      this.ghost = sim.inRect(cell) ? { kind: this.tool, cell, ok: Boolean(same) || sim.canControl(cell, this.tool) } : null;
    } else this.ghost = null;
  }
}
