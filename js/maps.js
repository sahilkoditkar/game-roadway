import { LAND, WATER, ROCK, BOARD_LONG, BOARD_SHORT } from './config.js';

// Each map describes its terrain as a function of (a, b): the offset from the
// middle of the board along the long and the short side. It is defined
// everywhere, so the scenery carries on past the edge of the board.

const blob = (a, b, ca, cb, ra, rb) => {
  const da = (a - ca) / ra;
  const db = (b - cb) / rb;
  const wobble = 1 + 0.16 * Math.sin(3 * Math.atan2(db, da) + ca);
  return da * da + db * db < wobble;
};

export const MAPS = [
  {
    id: 'meadow',
    name: 'Meadow',
    blurb: 'Open ground and two small lakes. A good first city.',
    start: { road: 28, bridge: 1 },
    items: ['motorway', 'roundabout', 'light', 'bridge'],
    terrain(a, b) {
      return blob(a, b, -11, 4.5, 3.6, 2.4) || blob(a, b, 11.5, -5.5, 4, 2.3)
        || blob(a, b, -23, -9, 6, 4) || blob(a, b, 24, 10, 6, 4) ? WATER : LAND;
    },
    day: { ground: '#c7dcae', edge: '#b2ca97', dot: '#9db884', water: '#7cc4dc', shore: '#e7efcf', tree: '#7fae6b', treeHi: '#97c283', rock: '#a7a89b', rockHi: '#c3c4b7', casing: '#8fa979' },
    night: { ground: '#27392f', edge: '#1f2e27', dot: '#3a5243', water: '#17455c', shore: '#35503f', tree: '#33573f', treeHi: '#3e694c', rock: '#4b5152', rockHi: '#5d6465', casing: '#18231d' },
  },
  {
    id: 'riverbend',
    name: 'Riverbend',
    blurb: 'One wide river splits the city in two. Spend bridges well.',
    start: { road: 28, bridge: 3 },
    items: ['bridge', 'bridge', 'motorway', 'roundabout', 'light'],
    terrain(a, b) {
      return Math.abs(a - 0.4 - 2.6 * Math.sin(b * 0.3)) < 1.25 ? WATER : LAND;
    },
    day: { ground: '#ecd3bd', edge: '#dcbfa5', dot: '#c7a78b', water: '#6fb3cc', shore: '#f8e9d8', tree: '#8fae78', treeHi: '#a8c390', rock: '#a99c92', rockHi: '#c5b9b0', casing: '#b8967b' },
    night: { ground: '#3a2e34', edge: '#2f252b', dot: '#54444b', water: '#1b4a66', shore: '#4f4047', tree: '#3f5546', treeHi: '#4c6653', rock: '#564d51', rockHi: '#6a6064', casing: '#221a1f' },
  },
  {
    id: 'ridgeline',
    name: 'Ridgeline',
    blurb: 'Rocky ridges with narrow gaps. Tunnel through or go around.',
    start: { road: 30, tunnel: 2 },
    items: ['tunnel', 'tunnel', 'motorway', 'roundabout', 'light'],
    terrain(a, b) {
      const ridge = (x, y, len, tilt) => {
        const along = (a - x) * Math.cos(tilt) + (b - y) * Math.sin(tilt);
        const across = -(a - x) * Math.sin(tilt) + (b - y) * Math.cos(tilt);
        return Math.abs(along) < len && Math.abs(across + 0.5 * Math.sin(along * 0.9)) < 1.15 * Math.sqrt(1 - (along / len) ** 2) + 0.25;
      };
      return ridge(-2.5, 0.5, 4.2, 1.25) || ridge(9.5, -4.5, 4.4, 0.55) || ridge(-12, 5, 4.4, -0.35)
        || ridge(7.5, 7, 4, -0.25) || ridge(-11.5, -6.5, 3.6, 0.5) || ridge(21, 4, 7, 1.2) || ridge(-22, -1, 7, 1.7) ? ROCK : LAND;
    },
    day: { ground: '#d5d9ea', edge: '#c1c6dc', dot: '#a8aeca', water: '#7fb9d6', shore: '#eceffa', tree: '#7fa39a', treeHi: '#99b9b0', rock: '#8f93b4', rockHi: '#b3b7d2', casing: '#979dbd' },
    night: { ground: '#2a2d42', edge: '#222538', dot: '#40445f', water: '#1d4763', shore: '#3f4460', tree: '#35524f', treeHi: '#41635f', rock: '#565b7d', rockHi: '#6d7296', casing: '#191b2a' },
  },
  {
    id: 'delta',
    name: 'Delta',
    blurb: 'The river forks. Three banks, never quite enough bridges.',
    start: { road: 28, bridge: 4 },
    items: ['bridge', 'bridge', 'motorway', 'roundabout', 'light'],
    terrain(a, b) {
      const trunk = a < 1 && Math.abs(b - 1.1 * Math.sin(a * 0.35)) < 1.15;
      const arm = (s) => a >= -0.5 && Math.abs(b - 0.2 - s * (a * 0.52 + 0.5 * Math.sin(a * 0.5))) < 1.3;
      return trunk || arm(1) || arm(-1) ? WATER : LAND;
    },
    day: { ground: '#c5e0d6', edge: '#aecfc3', dot: '#94bbad', water: '#5aa5c4', shore: '#e6f4ec', tree: '#6ea78a', treeHi: '#88bda1', rock: '#9aa7a3', rockHi: '#b8c4c0', casing: '#85aa9d' },
    night: { ground: '#203a3b', edge: '#1a3031', dot: '#335354', water: '#14405c', shore: '#305051', tree: '#2c5549', treeHi: '#376757', rock: '#48575a', rockHi: '#5a6b6e', casing: '#132425' },
  },
];

export const mapById = (id) => MAPS.find((m) => m.id === id) || MAPS[0];

const PAD = 20;

// Rasterises a map onto the grid, with scenery cells around it.
export function buildTerrain(map, portrait = false) {
  const w = portrait ? BOARD_SHORT : BOARD_LONG;
  const h = portrait ? BOARD_LONG : BOARD_SHORT;
  const sw = w + PAD * 2;
  const sh = h + PAD * 2;
  const data = new Uint8Array(sw * sh);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const gx = x - PAD - cx;
      const gy = y - PAD - cy;
      data[y * sw + x] = portrait ? map.terrain(gy, gx) : map.terrain(gx, gy);
    }
  }
  // Water touching only at a corner would let a road slip through diagonally.
  for (let pass = 0; pass < 3; pass++) for (let y = 0; y < sh - 1; y++) {
    for (let x = 0; x < sw - 1; x++) {
      const i = y * sw + x;
      const [p, q, r, s] = [data[i], data[i + 1], data[i + sw], data[i + sw + 1]];
      if (p !== LAND && s !== LAND && q === LAND && r === LAND) data[i + 1] = p;
      if (q !== LAND && r !== LAND && p === LAND && s === LAND) data[i] = q;
    }
  }
  const at = (x, y) => {
    const ix = Math.min(sw - 1, Math.max(0, x + PAD));
    const iy = Math.min(sh - 1, Math.max(0, y + PAD));
    return data[iy * sw + ix];
  };
  return { w, h, pad: PAD, at };
}
