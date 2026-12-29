import test from 'node:test';
import assert from 'node:assert/strict';
import { MAPS } from '../js/maps.js';
import { playOut } from './helpers.js';

for (const map of MAPS) {
  test(`${map.name} can be played for several weeks and is eventually lost`, () => {
    for (const portrait of [false, true]) {
      const sim = playOut({ mapId: map.id, seed: 11, portrait });
      assert.ok(sim.week >= 4, `lost in week ${sim.week}`);
      assert.ok(sim.score > 100, `only ${sim.score} parcels`);
      assert.ok(sim.over, 'traffic should win in the end');
    }
  });
}

test('the same seed grows the same city', () => {
  const a = playOut({ mapId: 'delta', seed: 21, weeks: 2 });
  const b = playOut({ mapId: 'delta', seed: 21, weeks: 2 });
  assert.deepEqual(a.houses.map((h) => h.cell), b.houses.map((h) => h.cell));
  assert.equal(a.score, b.score);
});
