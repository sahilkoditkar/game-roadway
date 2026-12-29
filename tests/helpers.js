import { Sim } from '../js/sim.js';
import { Autopilot } from '../js/autopilot.js';
import { WEEK_LEN } from '../js/config.js';

export const DT = 1 / 60;

// A city with nothing on it, so tests can place exactly what they need.
export function emptySim(mapId = 'meadow') {
  const sim = new Sim({ mapId, seed: 7 });
  sim.spawner.update = () => {};
  sim.inv.road = 60;
  return sim;
}

export const at = (sim, x, y) => sim.cellAt(x, y);

// A destination at (x, y) whose car park is on its right-hand side.
export function placeDest(sim, x, y, color = 0) {
  const plan = sim.spawner.planDest(x, y, 0, 0);
  if (!plan) throw new Error(`no room for a destination at ${x},${y}`);
  return sim.addDest(plan, color);
}

export function draw(sim, points) {
  for (let i = 1; i < points.length; i++) {
    const r = sim.connect(at(sim, ...points[i - 1]), at(sim, ...points[i]));
    if (!r.ok) throw new Error(`could not join ${points[i - 1]} to ${points[i]}: ${r.why}`);
  }
}

export function run(sim, seconds, each) {
  for (let t = 0; t < seconds && !sim.over; t += DT) {
    sim.step(DT);
    sim.pendingWeek = false; // no player here to pick supplies
    if (each) each();
  }
}

export function playOut({ mapId, seed, weeks = 14, portrait = false, each }) {
  let rewards = null;
  const sim = new Sim({ mapId, seed, portrait, onEvent: (type, data) => { if (type === 'week') rewards = data.rewards; } });
  const pilot = new Autopilot(sim);
  while (!sim.over && sim.time < WEEK_LEN * weeks) {
    pilot.update(DT);
    sim.step(DT);
    if (sim.pendingWeek) sim.applyReward(rewards[sim.week % 2]);
    if (each) each(sim);
  }
  return sim;
}

// Every road tile and item is either in the player's hands or on the map.
export function placed(sim) {
  const open = [...sim.net.edges].filter((e) => !e.closing);
  const nodes = [...sim.net.nodes.values()].filter((n) => !n.closing);
  const count = (kind) => open.filter((e) => e.kind === kind).length;
  const control = (kind) => nodes.filter((n) => n.control === kind).length;
  return {
    road: nodes.filter((n) => n.kind === 'road' && !n.fixed).length,
    bridge: count('bridge'),
    tunnel: count('tunnel'),
    motorway: count('motorway'),
    roundabout: control('roundabout'),
    light: control('light'),
  };
}

export function totals(sim) {
  const used = placed(sim);
  return Object.fromEntries(Object.entries(used).map(([k, n]) => [k, n + sim.inv[k]]));
}
