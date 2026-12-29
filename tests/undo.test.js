import test from 'node:test';
import assert from 'node:assert/strict';
import { MAPS } from '../js/maps.js';
import { Sim } from '../js/sim.js';
import { Autopilot } from '../js/autopilot.js';
import { makeRng } from '../js/rng.js';
import { DIRS, WEEK_LEN } from '../js/config.js';
import { emptySim, at, draw, placeDest, run, totals, DT } from './helpers.js';

// One player action, wrapped the way the input code wraps a stroke.
function act(sim, change) {
  sim.beginEdit();
  change();
  sim.endEdit();
}

// The layout in a form that can be compared, with what the player holds.
function state(sim) {
  const { roads, tiles, controls } = sim.layout();
  return { roads: [...roads.keys()].sort(), tiles: [...tiles].sort(), controls: [...controls].sort(), inv: { ...sim.inv } };
}

test('undo takes back a whole stroke, once', () => {
  const sim = emptySim();
  act(sim, () => draw(sim, [[12, 8], [13, 8]]));
  const before = state(sim);
  act(sim, () => draw(sim, [[13, 8], [14, 9], [15, 10], [16, 10]]));
  assert.equal(sim.undo().ok, true);
  assert.deepEqual(state(sim), before);
  assert.equal(sim.net.nodes.size, 2, 'an empty road goes at once, even while paused');
  assert.equal(sim.undo().ok, false, 'only the last change can be undone');
  assert.deepEqual(state(sim), before);
});

test('undo brings back erased roads with their roundabout, bridge and flyover', () => {
  const sim = emptySim('riverbend');
  Object.assign(sim.inv, { flyover: 1, roundabout: 1 });
  let span = null;
  for (let c = 0; c < sim.build.length && !span; c++) span = sim.inRect(c) ? sim.findSpan(c, 0) : null;
  assert.equal(sim.buildSpan(span).ok, true);
  assert.equal(sim.buildFlyover(span.a, span.b).ok, true);
  assert.equal(sim.toggleControl(span.a, 'roundabout').ok, true);
  const before = state(sim);
  for (const wait of [0, 1]) {
    act(sim, () => { sim.erase(span.a); sim.erase(span.b); });
    assert.equal(sim.net.nodes.get(span.a).closing, true);
    run(sim, wait);
    assert.deepEqual(sim.undo(), { ok: true, missing: 0 });
    assert.deepEqual(state(sim), before, `after ${wait} seconds`);
    assert.equal(sim.spans.get(span.cells[0]).closing, false);
  }
});

test('undo turns a house back to the driveway it had', () => {
  const sim = emptySim();
  sim.addHouse(at(sim, 15, 10), 0);
  draw(sim, [[15, 10], [16, 10]]);
  const before = state(sim);
  act(sim, () => draw(sim, [[15, 12], [15, 11], [15, 10]]));
  run(sim, 0.1);
  sim.undo();
  assert.deepEqual(state(sim), before);
});

test('an action that changes nothing keeps the earlier one undoable', () => {
  const sim = emptySim();
  const before = state(sim);
  act(sim, () => draw(sim, [[12, 8], [13, 8]]));
  act(sim, () => {});
  assert.equal(sim.undo().ok, true);
  assert.deepEqual(state(sim), before);
});

test('undo leaves alone what the town has built since', () => {
  const sim = emptySim();
  draw(sim, [[12, 8], [13, 8], [14, 8], [15, 8]]);
  const before = totals(sim);
  act(sim, () => sim.erase(at(sim, 13, 8)));
  run(sim, 0.1);
  const house = sim.addHouse(at(sim, 13, 8), 0);
  assert.deepEqual(sim.undo(), { ok: true, missing: 3 });
  assert.equal(sim.build[house.cell], house);
  assert.equal(sim.net.nodes.get(house.cell).edges.length, 0);
  assert.deepEqual(totals(sim), before);
});

test('cars caught on an undone road clear off and the road goes', () => {
  const sim = emptySim();
  const dest = placeDest(sim, 12, 8);
  sim.addHouse(at(sim, 20, 9), 0);
  const [sx, sy] = [dest.stub % sim.w, Math.floor(dest.stub / sim.w)];
  const line = [[20, 9]];
  while (line.at(-1)[0] !== sx || line.at(-1)[1] !== sy) {
    const [x, y] = line.at(-1);
    line.push([x + Math.sign(sx - x), y + Math.sign(sy - y)]);
  }
  act(sim, () => draw(sim, line));
  dest.parcels = 2;
  run(sim, 1);
  assert.ok(sim.cars.length > 0);
  sim.undo();
  run(sim, 20);
  assert.equal(sim.cars.length, 0);
  assert.equal(sim.houses[0].idle, 2);
  assert.equal(sim.layout().tiles.size, 0);
  assert.equal(sim.net.closingEdges.size + sim.net.closingNodes.size, 0);
});

// Slips of every kind in a living city. Undo must always restore the map
// exactly, or, where the town has built meanwhile, at least lose no supplies.
for (const map of MAPS) {
  test(`${map.name}: random slips in a busy city can be undone`, () => {
    let rewards = null;
    const sim = new Sim({ mapId: map.id, seed: 5, onEvent: (type, data) => { if (type === 'week') rewards = data.rewards; } });
    const pilot = new Autopilot(sim);
    const rng = makeRng(99);
    const live = (seconds) => {
      for (let t = 0; t < seconds; t += DT) {
        sim.step(DT);
        for (const d of sim.dests) d.overflow = 0;
        if (sim.pendingWeek) sim.applyReward(rewards[0]);
      }
    };
    while (sim.time < WEEK_LEN * 3.5) { pilot.update(DT); live(DT); }
    let exact = 0;
    let partial = 0;
    for (let round = 0; round < 90; round++) {
      for (let i = 0; i < 90; i++) { pilot.update(DT); live(DT); }
      Object.assign(sim.inv, { road: sim.inv.road + 3, flyover: 2, roundabout: 2, light: 2, bridge: 2 });
      const before = state(sim);
      const had = totals(sim);
      act(sim, () => {
        const { x0, y0, x1, y1 } = sim.rect;
        let x = Math.floor(rng.range(x0, x1 + 1));
        let y = Math.floor(rng.range(y0, y1 + 1));
        const mode = round % 5;
        if (mode === 3) { sim.buildFlyover(at(sim, x, y), at(sim, Math.floor(rng.range(x0, x1 + 1)), Math.floor(rng.range(y0, y1 + 1)))); return; }
        if (mode === 4) {
          const roads = [...sim.net.nodes.values()].filter((n) => n.kind === 'road');
          sim.toggleControl(rng.pick(roads).cell, rng.pick(['roundabout', 'light']));
          return;
        }
        for (let i = 0; i < 12; i++) {
          const dir = Math.floor(rng.range(0, 8));
          const [nx, ny] = [x + DIRS[dir][0], y + DIRS[dir][1]];
          if (!sim.inRect(at(sim, nx, ny))) continue;
          if (mode === 0) {
            const span = sim.findSpan(at(sim, x, y), dir);
            if (span) sim.buildSpan(span);
            sim.connect(at(sim, x, y), at(sim, nx, ny));
          } else if (!sim.erase(at(sim, nx, ny))) sim.eraseFlyoverNear(nx, ny);
          [x, y] = [nx, ny];
        }
      });
      live([0, 0.05, 1, 6][round % 4]);
      const mid = totals(sim); // more than before if a new week brought supplies
      if (!sim.lastEdit) continue;
      const { missing } = sim.undo();
      assert.deepEqual(totals(sim), mid, 'no supplies appear or vanish');
      assert.ok(Object.values(sim.inv).every((n) => n >= 0), JSON.stringify(sim.inv));
      for (const h of sim.houses) assert.ok(sim.net.nodes.get(h.cell).edges.filter((e) => !e.closing).length <= 1, 'one driveway per house');
      if (missing) { partial++; continue; }
      const after = state(sim);
      if (JSON.stringify(mid) === JSON.stringify(had)) assert.deepEqual(after.inv, before.inv);
      assert.deepEqual([after.roads, after.tiles, after.controls], [before.roads, before.tiles, before.controls]);
      exact++;
    }
    assert.ok(exact > 30, `${exact} exact, ${partial} partial`);
    live(5);
  });
}
