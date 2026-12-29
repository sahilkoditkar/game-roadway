import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRng } from '../js/rng.js';
import { DIRS, CAR_WID } from '../js/config.js';
import { emptySim, at, draw, placeDest, run, totals, playOut } from './helpers.js';

function smallTown() {
  const sim = emptySim();
  const dest = placeDest(sim, 11, 8);
  const x = dest.stub % sim.w;
  const y = Math.floor(dest.stub / sim.w);
  const house = sim.addHouse(at(sim, x + 7, y), 0);
  const road = Array.from({ length: 8 }, (_, i) => [x + i, y]);
  return { sim, dest, house, road };
}

test('cars fetch parcels from a matching building and come home', () => {
  const { sim, dest, house, road } = smallTown();
  dest.nextParcel = Infinity;
  dest.parcels = 2;
  run(sim, 3);
  assert.equal(sim.cars.length, 0, 'nobody leaves without a road');
  draw(sim, road);
  run(sim, 14);
  assert.equal(sim.score, 2);
  assert.equal(dest.parcels, 0);
  assert.equal(dest.incoming, 0);
  assert.equal(house.idle, 2);
});

test('houses ignore buildings of another colour', () => {
  const { sim, dest, house, road } = smallTown();
  house.color = 1;
  dest.parcels = 3;
  draw(sim, road);
  run(sim, 5);
  assert.equal(sim.cars.length, 0);
});

test('erasing the road under a car waits for it, then sends it home', () => {
  const { sim, dest, house, road } = smallTown();
  dest.nextParcel = Infinity;
  dest.parcels = 1;
  draw(sim, road);
  run(sim, 1.6);
  assert.equal(sim.cars.length, 1);
  for (const p of road) sim.erase(at(sim, ...p));
  assert.equal(sim.inv.road, 60, 'tiles come back at once');
  run(sim, 12);
  assert.equal(sim.cars.length, 0);
  assert.equal(house.idle, 2);
  assert.equal(dest.incoming, 0);
  assert.equal(sim.net.edges.size, 1, 'only the driveway is left');
});

test('a neglected building ends the run', () => {
  const { sim, dest } = smallTown();
  run(sim, 600);
  assert.equal(sim.over.dest, dest);
});

// Two minutes of random traffic across one crossroads.
function crossroads(control, perSecond) {
  const sim = emptySim();
  Object.assign(sim.inv, { roundabout: 1, light: 1, road: 90 });
  const { net } = sim;
  const [cx, cy, reach] = [18, 10, 4];
  const arms = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const ends = arms.map(([dx, dy]) => at(sim, cx + dx * reach, cy + dy * reach));
  for (const [dx, dy] of arms) draw(sim, Array.from({ length: reach + 1 }, (_, i) => [cx + dx * i, cy + dy * i]));
  if (control) assert.equal(sim.toggleControl(at(sim, cx, cy), control).ok, true);
  const rng = makeRng(3);
  const result = { through: 0, closest: Infinity, stuck: 0 };
  let id = 0;
  for (let i = 0; i < 60 * 120; i++) {
    if (i % Math.round(60 / perSecond) === 0) {
      const from = rng.int(4);
      const route = net.route(net.nodes.get(ends[from]), ends[(from + 1 + rng.int(3)) % 4]);
      const [lane] = route;
      if (!lane.cars.length || lane.cars.at(-1).s > 0.9) {
        const car = {
          id: id++, state: 'drive', mission: 'home', lane, route, ri: 0, ver: net.version, s: lane.start, conn: null, t: 0, v: 0,
          reqNode: null, grant: null, want: null, ready: false, stuck: 0, house: { idle: 0 },
        };
        lane.cars.push(car);
        sim.cars.push(car);
        sim.pose(car);
      }
    }
    sim.time += 1 / 60;
    sim.updateSignals(1 / 60);
    // Cars leave the board when they reach the far end.
    for (const c of sim.cars) {
      if (c.ri < c.route.length - 1 || c.s < c.lane.end - 0.1) continue;
      c.lane.cars.splice(c.lane.cars.indexOf(c), 1);
      c.state = 'home';
      result.through++;
    }
    sim.cars = sim.cars.filter((c) => c.state !== 'home');
    sim.updateCars(1 / 60);
    for (const a of sim.cars) {
      result.stuck = Math.max(result.stuck, a.stuck);
      for (const b of sim.cars) if (a.id < b.id) result.closest = Math.min(result.closest, Math.hypot(a.x - b.x, a.y - b.y));
    }
  }
  return result;
}

test('cars never drive through each other, whatever the junction', () => {
  for (const control of [null, 'light', 'roundabout']) {
    for (const load of [2, 5]) {
      const r = crossroads(control, load);
      assert.ok(r.closest > CAR_WID, `${control}: cars came within ${r.closest.toFixed(3)}`);
      assert.ok(r.stuck < 10, `${control}: a car stood still for ${r.stuck.toFixed(1)}s`);
    }
  }
});

test('signals and roundabouts carry more traffic than a plain crossroads', () => {
  const plain = crossroads(null, 5).through;
  assert.ok(crossroads('light', 5).through > plain * 1.15);
  assert.ok(crossroads('roundabout', 5).through > plain * 1.15);
});

test('building and erasing at random under traffic never loses tiles or cars', () => {
  for (const mapId of ['riverbend', 'ridgeline']) {
    const rng = makeRng(99);
    let checks = 0;
    let ticks = 0;
    const sim = playOut({
      mapId,
      seed: 5,
      weeks: 5,
      each: (s) => {
        if (++ticks % 40) return;
        const pick = () => s.cellAt(s.rect.x0 + rng.int(s.rect.x1 - s.rect.x0 + 1), s.rect.y0 + rng.int(s.rect.y1 - s.rect.y0 + 1));
        const before = totals(s);
        const cell = pick();
        const roll = rng.next();
        if (roll < 0.35) s.erase(cell);
        else if (roll < 0.6) { const [dx, dy] = rng.pick(DIRS); s.connect(cell, s.cellAt((cell % s.w) + dx, Math.floor(cell / s.w) + dy)); }
        else if (roll < 0.7) { const span = s.findSpan(cell, rng.int(8)); if (span) s.buildSpan(span); }
        else if (roll < 0.8) s.buildFlyover(cell, pick());
        else if (roll < 0.9) s.toggleControl(cell, rng.next() < 0.5 ? 'light' : 'roundabout');
        else s.eraseFlyoverNear(cell % s.w, Math.floor(cell / s.w));
        assert.deepEqual(totals(s), before, 'an action created or destroyed supplies');
        for (const [k, n] of Object.entries(s.inv)) assert.ok(n >= 0, `${k} went negative`);
        for (const d of s.dests) {
          assert.equal(d.incoming, s.cars.filter((c) => c.dest === d && c.mission === 'fetch' && c.state !== 'fade').length);
        }
        for (const h of s.houses) assert.equal(h.idle + s.cars.filter((c) => c.house === h).length, 2);
        checks++;
      },
    });
    assert.ok(checks > 500);
    assert.ok(sim.score > 0);
  }
});
