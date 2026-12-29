import test from 'node:test';
import assert from 'node:assert/strict';
import { WATER, LAND, ROCK } from '../js/config.js';
import { MAPS, buildTerrain } from '../js/maps.js';
import { emptySim, at, draw, placeDest, totals } from './helpers.js';

test('drawing pays one tile per new cell and erasing pays it back', () => {
  const sim = emptySim();
  draw(sim, [[14, 10], [15, 10], [16, 11]]);
  assert.equal(sim.inv.road, 57);
  draw(sim, [[14, 10], [15, 10]]);
  assert.equal(sim.inv.road, 57, 'redrawing the same road is free');
  sim.erase(at(sim, 15, 10));
  sim.step(1 / 60);
  assert.equal(sim.inv.road, 58);
  assert.equal(sim.net.edges.size, 0);
});

test('roads cannot be built without tiles, outside the board or on water', () => {
  const sim = emptySim();
  sim.inv.road = 1;
  assert.equal(sim.connect(at(sim, 14, 10), at(sim, 15, 10)).why, 'road');
  assert.equal(sim.net.nodes.size, 0, 'a refused road leaves nothing behind');
  assert.equal(sim.connect(at(sim, 0, 0), at(sim, 1, 0)).ok, false);
  const river = emptySim('riverbend');
  const wet = river.build.findIndex((_, c) => river.inRect(c) && river.terrainAt(c) === WATER);
  assert.equal(river.connect(wet, wet + 1).ok, false);
});

test('two diagonals cannot cross in the same block', () => {
  const sim = emptySim();
  draw(sim, [[14, 10], [15, 11]]);
  assert.equal(sim.connect(at(sim, 15, 10), at(sim, 14, 11)).why, 'cross');
});

test('a house keeps a single driveway', () => {
  const sim = emptySim();
  const house = sim.addHouse(at(sim, 15, 10), 0);
  draw(sim, [[15, 10], [16, 10]]);
  draw(sim, [[15, 10], [15, 11]]);
  sim.step(1 / 60);
  const { edges } = sim.net.nodes.get(house.cell);
  assert.equal(edges.length, 1);
  assert.equal([edges[0].a.cell, edges[0].b.cell].includes(at(sim, 15, 11)), true);
});

test('a bridge spans the river, costs one item and is refunded', () => {
  const sim = emptySim('riverbend');
  const before = totals(sim);
  let span = null;
  for (let c = 0; c < sim.build.length && !span; c++) span = sim.inRect(c) ? sim.findSpan(c, 0) : null;
  assert.equal(span.kind, 'bridge');
  assert.equal(sim.buildSpan(span).ok, true);
  assert.equal(sim.inv.bridge, 2);
  assert.ok(Number.isFinite(sim.net.field(span.b)[span.a]));
  assert.equal(sim.findSpan(span.a, 0), null, 'the same water cannot be bridged twice');
  sim.erase(span.cells[0]);
  sim.step(1 / 60);
  assert.equal(sim.spans.size, 0);
  assert.deepEqual(totals(sim), before);
});

test('flyovers, roundabouts and signals are placed and refunded', () => {
  const sim = emptySim();
  Object.assign(sim.inv, { flyover: 1, roundabout: 2, light: 1 });
  const before = totals(sim);
  const [a, b] = [at(sim, 12, 8), at(sim, 20, 12)];
  assert.equal(sim.buildFlyover(a, at(sim, 13, 8)).why, 'blocked', 'too short');
  assert.equal(sim.buildFlyover(a, b).ok, true);
  assert.equal(sim.buildFlyover(b, a).why, 'flyover');
  assert.equal(sim.toggleControl(a, 'roundabout').ok, true);
  draw(sim, [[12, 8], [13, 8]]);
  assert.equal(sim.toggleControl(at(sim, 13, 8), 'roundabout').why, 'blocked', 'roundabouts need space');
  assert.equal(sim.toggleControl(b, 'light').ok, true);
  assert.deepEqual(totals(sim), before);
  assert.equal(sim.eraseFlyoverNear(16, 10), true);
  sim.erase(a);
  sim.erase(b);
  sim.step(1 / 60);
  assert.deepEqual(totals(sim), before);
});

test('a destination driveway cannot be erased', () => {
  const sim = emptySim();
  const dest = placeDest(sim, 12, 8);
  assert.equal(sim.erase(dest.stub), false);
  assert.equal(sim.erase(dest.entry), false);
  sim.step(1 / 60);
  assert.ok(sim.net.nodes.has(dest.stub));
});

test('no map lets a road slip diagonally between two water or rock cells', () => {
  for (const map of MAPS) {
    for (const portrait of [false, true]) {
      const t = buildTerrain(map, portrait);
      const kinds = new Set();
      for (let y = 0; y < t.h; y++) {
        for (let x = 0; x < t.w; x++) {
          const [p, q, r, s] = [t.at(x, y), t.at(x + 1, y), t.at(x, y + 1), t.at(x + 1, y + 1)];
          kinds.add(p);
          assert.ok(!(p === LAND && s === LAND && q !== LAND && r !== LAND), `${map.id} at ${x},${y}`);
          assert.ok(!(p !== LAND && s !== LAND && q === LAND && r === LAND), `${map.id} at ${x},${y}`);
        }
      }
      assert.ok(kinds.has(LAND) && (kinds.has(WATER) || kinds.has(ROCK)));
    }
  }
});

test('new houses and buildings keep out from under flyovers while there is room', () => {
  const sim = emptySim();
  sim.inv.flyover = 2;
  const { x0, y0, x1, y1 } = sim.rect;
  const middle = Math.round((y0 + y1) / 2);
  assert.equal(sim.buildFlyover(at(sim, x0 + 1, middle), at(sim, x1 - 1, middle)).ok, true);
  assert.equal(sim.spawner.spawnDest(), true);
  for (let i = 0; i < 12; i++) assert.equal(sim.spawner.spawnHouse(sim.dests[0].color), true);
  const covered = sim.build.flatMap((b, c) => (b && Math.floor(c / sim.w) === middle ? [c] : []));
  assert.deepEqual(covered, []);
});

test('a spot under a flyover is still used when nothing else is free', () => {
  const sim = emptySim();
  sim.inv.flyover = 1;
  sim.addDest(sim.spawner.planDest(sim.rect.x0 + 1, sim.rect.y0 + 1, 0, 0), 0);
  const y = sim.rect.y1 - 2;
  assert.equal(sim.buildFlyover(at(sim, sim.rect.x0 + 1, y), at(sim, sim.rect.x1 - 1, y)).ok, true);
  const free = sim.spawner.isFree.bind(sim.spawner);
  sim.spawner.isFree = (cell) => Math.floor(cell / sim.w) === y && free(cell);
  assert.equal(sim.spawner.spawnHouse(0), true);
  assert.equal(sim.houses[0].y, y);
});
