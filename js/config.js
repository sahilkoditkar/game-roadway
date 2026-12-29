// Shared constants. Distances are in grid cells, times in seconds.

export const DIRS = [
  [1, 0], [1, 1], [0, 1], [-1, 1],
  [-1, 0], [-1, -1], [0, -1], [1, -1],
];

export const LAND = 0;
export const WATER = 1;
export const ROCK = 2;

// Full board along its long and short sides. Portrait screens swap them.
export const BOARD_LONG = 36;
export const BOARD_SHORT = 22;
export const START_LONG = 17;
export const START_SHORT = 10;
export const GROW_WEEKS = 7;

export const ROAD_W = 0.5;
export const LANE_OFF = 0.125;
export const CAR_LEN = 0.3;
export const CAR_WID = 0.17;
export const CAR_GAP = 0.08;
export const RING_R = 0.36;

export const SPEED = 2.3;
export const MOTORWAY_SPEED = 5.2;
export const ACCEL = 5;
export const BRAKE = 7;

export const DAY_LEN = 13;
export const WEEK_LEN = DAY_LEN * 7;
export const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

export const CARS_PER_HOUSE = 2;
export const LOT_SLOTS = 4;
export const PIN_CAP = 6; // more waiting than this starts the closure timer
export const OVERFLOW_TIME = 48;
export const DRAIN_TIME = 24;

export const COLORS = [
  { name: 'red', main: '#e5484d', dark: '#a92b34', light: '#ff8a86' },
  { name: 'blue', main: '#2f7de1', dark: '#1c55a3', light: '#7fb4ff' },
  { name: 'yellow', main: '#f4b41f', dark: '#b87d08', light: '#ffdb7a' },
  { name: 'green', main: '#1fa873', dark: '#0f7350', light: '#74dbb2' },
  { name: 'violet', main: '#8a5bd8', dark: '#5d379f', light: '#bd9cf5' },
  { name: 'pink', main: '#ef6fae', dark: '#b33f7a', light: '#ffb1d5' },
];

export const ITEMS = {
  road: { label: 'Roads', one: 'road tile', many: 'road tiles' },
  bridge: { label: 'Bridges', one: 'bridge', many: 'bridges' },
  tunnel: { label: 'Tunnels', one: 'tunnel', many: 'tunnels' },
  motorway: { label: 'Motorway', one: 'motorway', many: 'motorways' },
  roundabout: { label: 'Roundabout', one: 'roundabout', many: 'roundabouts' },
  light: { label: 'Signals', one: 'traffic signal', many: 'traffic signals' },
};
