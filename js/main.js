import { ITEMS, COLORS, DAYS, DAY_LEN, WEEK_LEN } from './config.js';
import { MAPS } from './maps.js';
import { Sim } from './sim.js';
import { Autopilot } from './autopilot.js';
import { Renderer, drawMapPreview } from './render.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { ICONS } from './icons.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, html = '') => Object.assign(document.createElement(tag), props, html ? { innerHTML: html } : {});

const STORE = 'roadway.v1';
const save = { best: {}, sound: true, night: false, symbols: false, learned: false, ...readStore() };

function readStore() {
  try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; }
}
function writeStore() {
  try { localStorage.setItem(STORE, JSON.stringify(save)); } catch { /* private mode: play on without saving */ }
}

const renderer = new Renderer($('view'));
const sound = new Sound();
let sim = null;
let pilot = null; // plays the city behind the menu
let speed = 1;
const FAST = 2.5;
let screen = 'menu';
let lesson = null;
let toastTimer = 0;

const input = new Input({
  canvas: $('view'),
  renderer,
  getSim: () => sim,
  canPlay: () => screen === 'play',
  onTool: () => refreshTools(),
  notify: (text, item) => {
    toast(text);
    sound.play('deny');
    const button = item && document.querySelector(`[data-item="${item}"]`);
    if (button) restartClass(button, 'shake');
  },
});

// ---- running a city -----------------------------------------------------------

function newSim(mapId, demo) {
  sim = new Sim({
    mapId,
    seed: Math.floor(Math.random() * 1e9),
    portrait: window.innerHeight > window.innerWidth,
    onEvent: demo ? onDemoEvent : onEvent,
  });
  renderer.attach(sim);
}

function start(mapId) {
  newSim(mapId, false);
  pilot = null;
  lesson = save.learned ? null : { step: 0, since: 0 };
  input.cancel();
  setInsets();
  renderer.cam = renderer.target();
  setSpeed(1);
  show('play');
  buildTools();
  shown.clear();
  refreshHud();
}

function showMenu() {
  input.cancel();
  renderer.focus = null;
  newSim(MAPS[Math.floor(Math.random() * MAPS.length)].id, true);
  pilot = new Autopilot(sim);
  // Skip ahead so there is already a town to look at.
  while (sim.time < 150 && !sim.over) advance(1 / 30);
  renderer.fx = [];
  setInsets();
  renderer.cam = renderer.target();
  buildMapList();
  show('menu');
}

function advance(dt) {
  if (pilot) pilot.update(dt);
  sim.step(dt);
}

function onDemoEvent(type, data) {
  if (type === 'week') sim.applyReward(data.rewards[0]);
  if (type === 'score') renderer.addFx('parcel', data.dest.cx, data.dest.cy);
}

function onEvent(type, data) {
  const at = (cell) => [cell % sim.w, Math.floor(cell / sim.w)];
  if (type === 'spawn') {
    renderer.addFx('ring', data.x, data.y, { size: data.size, color: COLORS[data.color].main });
    sound.play('spawn', data.color);
  } else if (type === 'score') {
    renderer.addFx('parcel', data.dest.cx, data.dest.cy);
    sound.play('score', data.dest.color);
  } else if (type === 'erase') {
    renderer.addFx('puff', ...at(data.cell), { color: 'rgba(90,98,116,.8)' });
    sound.play('erase');
  } else if (type === 'undo') sound.play('undo');
  else if (type === 'item') {
    renderer.addFx('ring', ...at(data.cell), { size: 0.8, color: '#fff' });
    sound.play('item');
  } else if (type === 'warn') {
    sound.play('warn');
    if (!save.learned || sim.week < 3) toast('Parcels are piling up. Get more cars to that depot before the ring fills.');
  } else if (type === 'parcel') sound.play('parcel', data.dest.color);
  else if (type === 'build') sound.play('build');
  else if (type === 'week') offerWeek(data);
  else if (type === 'over') endRun(data.dest);
}

// The leaderboard is optional: window.Scores is missing when the game runs anywhere else.
async function sendScore() {
  const run = sim;
  $('btnBoard').hidden = !window.Scores?.ready;
  $('btnBoard').textContent = 'Leaderboard';
  if (!window.Scores?.ready || !run.score) return;
  const result = await window.Scores.submit('roadway', run.score, run.map.id);
  if (result.ok && sim === run) $('btnBoard').textContent = `Leaderboard: #${result.rank}`;
}

function endRun(dest) {
  sound.play('over');
  input.cancel();
  const id = sim.map.id;
  const old = save.best[id] || 0;
  const record = sim.score > old;
  save.best[id] = Math.max(old, sim.score);
  save.learned = true;
  writeStore();
  renderer.view = { zoom: 1, dx: 0, dy: 0 };
  renderer.focus = { x: dest.cx, y: dest.cy };
  $('tip').hidden = true;
  $('overWhy').textContent = `The ${COLORS[dest.color].name} depot had ${dest.parcels} parcels waiting for too long.`;
  $('overScore').textContent = sim.score;
  $('overWeek').textContent = sim.week;
  $('overBest').textContent = save.best[id];
  $('overBestLabel').textContent = record ? 'new best here' : 'best here';
  sendScore();
  setTimeout(() => { if (sim.over && screen === 'play') { show('over'); $('btnAgain').focus(); } }, 1300);
}

// ---- screens -------------------------------------------------------------------------

function show(name) {
  screen = name;
  document.body.dataset.screen = name;
}

// Speed 0 is paused. The pace it had before is kept for when play resumes.
let pace = 1;
function setSpeed(value) {
  speed = value;
  if (value) pace = value;
  const play = $('btnPlay');
  play.innerHTML = value ? ICONS.pause : ICONS.play;
  play.setAttribute('aria-label', value ? 'Pause' : 'Play');
  play.classList.toggle('waiting', !value);
  $('btnFast').setAttribute('aria-pressed', String(pace === FAST));
}

const togglePause = () => setSpeed(speed ? 0 : pace);

function openPause() {
  if (screen !== 'play' || sim.over) return;
  input.cancel();
  show('pause');
  $('btnResume').focus();
}

function buildMapList() {
  $('maps').replaceChildren(...MAPS.map((map) => {
    const card = el('button', { className: 'exit', type: 'button' });
    const canvas = el('canvas', { width: 480, height: 270 });
    drawMapPreview(canvas, new Sim({ mapId: map.id }), save.night);
    const best = save.best[map.id];
    card.append(canvas, el('strong', { textContent: map.name }), el('p', { textContent: map.blurb }), el('em', { textContent: best ? `Best: ${best}` : 'Not played yet' }));
    card.addEventListener('click', () => { sound.unlock(); sound.play('click'); start(map.id); });
    return card;
  }));
}

const REWARD_NOTES = {
  bridge: 'Drag a road straight across water to use one.',
  tunnel: 'Drag a road straight across rock to use one.',
  flyover: 'A fast raised road that passes over everything between its two ends.',
  roundabout: 'Drop one on a busy junction so cars merge instead of stopping.',
  light: 'Lets a crossroads release cars in batches.',
};

function offerWeek({ week, rewards }) {
  input.cancel();
  sound.play('week');
  $('weekTitle').textContent = `Week ${week}`;
  $('offers').replaceChildren(...rewards.map((reward) => {
    const kind = Object.keys(reward).find((k) => k !== 'road');
    const lines = Object.entries(reward).reverse().map(([k, n]) => `<li>${ICONS[k]}${n} ${n === 1 ? ITEMS[k].one : ITEMS[k].many}</li>`).join('');
    const card = el('button', { className: 'sign blue offer', type: 'button' }, `<ul>${lines}</ul><p>${REWARD_NOTES[kind] || 'Plain tarmac, and plenty of it.'}</p>`);
    card.addEventListener('click', () => {
      sim.applyReward(reward);
      sound.play('item');
      show('play');
      refreshHud();
    });
    return card;
  }));
  show('week');
}

const SWITCHES = [['sound', 'Sound'], ['night', 'Night'], ['symbols', 'Shape labels']];

function buildSwitches() {
  for (const box of document.querySelectorAll('[data-switches]')) {
    box.replaceChildren(...SWITCHES.map(([key, label]) => {
      const b = el('button', { className: 'switch', type: 'button', textContent: label });
      b.setAttribute('role', 'switch');
      b.dataset.key = key;
      b.addEventListener('click', () => {
        save[key] = !save[key];
        writeStore();
        applySettings();
        sound.unlock();
        sound.play('click');
        if (key === 'night' && screen === 'menu') buildMapList();
      });
      return b;
    }));
  }
}

function applySettings() {
  sound.muted = !save.sound;
  renderer.night = save.night;
  renderer.symbols = save.symbols;
  for (const b of document.querySelectorAll('.switch[data-key]')) b.setAttribute('aria-checked', String(Boolean(save[b.dataset.key])));
}

// ---- toolbar and readouts ----------------------------------------------------------------

const TOOL_KEYS = { e: 'erase', f: 'flyover', r: 'roundabout', t: 'light' };

function buildTools() {
  const kinds = ['road', 'bridge', 'tunnel', 'flyover', 'roundabout', 'light']
    .filter((k) => k === 'road' || sim.map.items.includes(k) || sim.inv[k] > 0);
  $('tools').replaceChildren(...[...kinds, 'erase'].map((kind) => {
    const b = el('button', { className: 'tool', type: 'button' }, `${ICONS[kind]}<span>${kind === 'erase' ? 'Erase' : ITEMS[kind].label}</span>${kind === 'erase' ? '' : '<b></b>'}`);
    b.dataset.item = kind;
    b.addEventListener('click', () => { sound.unlock(); pickTool(kind); });
    return b;
  }));
  const undo = el('button', { id: 'btnUndo', className: 'tool', type: 'button', title: 'Undo the last change (Z)' }, `${ICONS.undo}<span>Undo</span>`);
  undo.setAttribute('aria-label', 'Undo the last change');
  undo.addEventListener('click', () => input.undo());
  $('tools').append(undo);
  refreshTools();
}

const toolButtons = () => $('tools').querySelectorAll('[data-item]');

function pickTool(kind) {
  if (kind === 'bridge' || kind === 'tunnel') {
    input.setTool('road');
    toast(kind === 'bridge' ? 'Drag a road straight across water to build a bridge' : 'Drag a road straight across rock to dig a tunnel');
    return;
  }
  if (input.tool === kind) { input.setTool('road'); return; }
  const placed = kind in sim.inv && [...sim.net.nodes.values()].some((n) => n.control === kind);
  if (kind in sim.inv && kind !== 'road' && !sim.inv[kind] && !placed) {
    input.notify(`No ${ITEMS[kind].many} left`, kind);
    return;
  }
  input.setTool(kind);
  if (kind === 'flyover') toast('Drag from one end of the flyover to the other');
  else if (kind === 'roundabout') toast('Tap a junction. Tap it again later to take it back.');
  else if (kind === 'light') toast('Tap a junction. Tap it again later to take them back.');
  else if (kind === 'erase') toast('Drag over roads to take them back');
}

function refreshTools() {
  for (const b of toolButtons()) b.setAttribute('aria-pressed', String(b.dataset.item === input.tool));
}

const shown = new Map(); // last value written to each readout, to avoid needless DOM work
function put(id, value, write) {
  if (shown.get(id) === value) return;
  const before = shown.get(id);
  shown.set(id, value);
  write(value, before);
}

function refreshHud() {
  put('score', sim.score, (v) => { $('score').textContent = v; });
  put('day', Math.floor(sim.time / DAY_LEN) % 7, (v) => { $('day').textContent = DAYS[v]; });
  put('week', speed ? `Week ${sim.week}` : 'Paused', (v) => { $('week').textContent = v; });
  put('dial', Math.round(((sim.time % WEEK_LEN) / WEEK_LEN) * 200) / 2, (v) => { $('dial').style.strokeDasharray = `${v} 100`; });
  put('fit', renderer.view.zoom > 1.01, (v) => { $('btnFit').hidden = !v; });
  put('undo', Boolean(sim.lastEdit), (v) => { $('btnUndo').disabled = !v; });
  for (const b of toolButtons()) {
    const kind = b.dataset.item;
    if (kind === 'erase') continue;
    put(`inv-${kind}`, sim.inv[kind], (v, before) => {
      b.querySelector('b').textContent = v;
      b.classList.toggle('none', v === 0);
      b.classList.toggle('low', kind === 'road' && v > 0 && v < 6);
      if (before !== undefined && v > before + 1) restartClass(b, 'gain');
    });
  }
}

function restartClass(node, name) {
  node.classList.remove(name);
  void node.offsetWidth;
  node.classList.add(name);
}

function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 2800);
}

// ---- first-run lesson -----------------------------------------------------------------------

function teach(dt) {
  const tip = $('tip');
  if (!lesson || screen !== 'play') { tip.hidden = true; return null; }
  lesson.since += dt;
  const linked = sim.houses.find((h) => sim.dests.some((d) => d.color === h.color && Number.isFinite(sim.net.field(d.entry)[h.cell])));
  const steps = [
    { text: () => `Drag from a ${COLORS[sim.houses[0].color].name} house to the ${COLORS[sim.houses[0].color].name} depot's driveway`, done: () => linked },
    { text: () => 'Cars set off on their own when a parcel is waiting', done: () => sim.score > 0 },
    { text: () => 'Connect every new house to a depot of its colour. Roads can be shared.', done: () => sim.dests.length > 1 && lesson.since > 7 },
    { text: () => (matchMedia('(pointer: coarse)').matches ? 'Use the eraser to take roads back and reuse the tiles' : 'Right-drag to take roads back and reuse the tiles'), done: () => lesson.since > 9 },
  ];
  if (!sim.houses.length) return null;
  while (lesson.step < steps.length && steps[lesson.step].done()) { lesson.step++; lesson.since = 0; }
  if (lesson.step >= steps.length) {
    lesson = null;
    save.learned = true;
    writeStore();
    tip.hidden = true;
    setInsets();
    return null;
  }
  const text = steps[lesson.step].text();
  if (tip.textContent !== text) tip.textContent = text;
  tip.hidden = false;
  if (lesson.step > 0 || input.stroke) return null;
  if (!lesson.path) {
    const house = sim.houses[0];
    const dest = sim.dests.find((d) => d.color === house.color);
    const plan = new Autopilot(sim).plan(house.cell, new Set([dest.stub]));
    if (!plan) return null;
    const cells = [house.cell, ...plan.steps.map((s) => (s.span ? s.span.b : s.b))];
    lesson.path = cells.map((c) => [c % sim.w, Math.floor(c / sim.w)]);
  }
  return { path: lesson.path };
}

// ---- wiring -----------------------------------------------------------------------------------

function setInsets() {
  const { innerWidth: w, innerHeight: h } = window;
  const menu = screen === 'menu' && Boolean(pilot);
  renderer.insets = menu ? { top: 0, bottom: 0, left: 0, right: 0 }
    : h < 480 ? { top: 58, bottom: 66, left: 12, right: 12 }
      : { top: 68, bottom: 90, left: w < 500 ? 4 : 18, right: w < 500 ? 4 : 18 };
  // The lesson sits under the top bar on narrow screens; keep the board clear of it.
  if (lesson && !menu && w <= 960) renderer.insets.top += 58;
}

$('btnMenu').innerHTML = ICONS.menu;
$('parcelIcon').innerHTML = ICONS.parcel;
$('btnFit').innerHTML = ICONS.fit;
$('btnFast').innerHTML = ICONS.fast;
$('btnPlay').addEventListener('click', togglePause);
// While paused, fast forward starts the clock again at full pace.
$('btnFast').addEventListener('click', () => setSpeed(speed === FAST ? 1 : FAST));
$('btnMenu').addEventListener('click', openPause);
// Let go of a clicked button, or Space would press it again as well as pausing.
$('hud').addEventListener('click', (e) => { if (e.detail) document.activeElement.blur(); });
$('btnFit').addEventListener('click', () => { renderer.view = { zoom: 1, dx: 0, dy: 0 }; });
$('btnResume').addEventListener('click', () => show('play'));
$('btnRestart').addEventListener('click', () => start(sim.map.id));
$('btnQuit').addEventListener('click', showMenu);
$('btnAgain').addEventListener('click', () => start(sim.map.id));
$('btnBoard').addEventListener('click', () => window.Scores.open('roadway', sim.map.id));
$('btnOverMenu').addEventListener('click', showMenu);

window.addEventListener('pointerdown', () => sound.unlock(), { capture: true });
window.addEventListener('resize', () => { renderer.resize(); setInsets(); renderer.cam = renderer.target(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) openPause(); });
window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (key === 'z' && screen === 'play' && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    if (!e.repeat) input.undo();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (key === 'escape') {
    if (screen === 'pause') show('play');
    else if (screen === 'play' && input.tool !== 'road') input.cancel();
    else openPause();
    return;
  }
  if (screen !== 'play') return;
  if (key === ' ') { e.preventDefault(); if (!e.repeat) togglePause(); } else if (key === '1') setSpeed(1);
  else if (key === '2') setSpeed(FAST);
  else if (key in TOOL_KEYS && document.querySelector(`[data-item="${TOOL_KEYS[key]}"]`)) pickTool(TOOL_KEYS[key]);
});

const MAX_STEP = 1 / 45;
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const rate = screen === 'menu' ? 1 : screen === 'play' ? speed : 0;
  if (rate) {
    const total = dt * rate;
    const n = Math.max(1, Math.ceil(total / MAX_STEP));
    for (let i = 0; i < n; i++) advance(total / n);
    if (screen === 'menu' && sim.over) showMenu();
  }
  const hint = teach(rate ? dt : 0);
  const playing = screen === 'play';
  renderer.draw(dt, {
    building: playing && input.building,
    hover: playing ? input.hover : null,
    ghost: playing ? input.ghost : null,
    hint,
  });
  if (screen !== 'menu') refreshHud();
  requestAnimationFrame(frame);
}

buildSwitches();
if (window.Scores?.ready) {
  const board = el('button', { className: 'switch board', type: 'button', textContent: 'Leaderboard' });
  board.addEventListener('click', () => window.Scores.open('roadway', MAPS[0].id));
  document.querySelector('#menu .switches').prepend(board);
}
applySettings();
showMenu();
requestAnimationFrame(frame);
window.Scores?.addPast?.('roadway', save.best);

// Handle for poking at a running city from the browser console.
window.roadway = { get sim() { return sim; }, renderer, input };
