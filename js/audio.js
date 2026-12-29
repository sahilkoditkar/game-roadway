// Tiny synthesised sound effects. Nothing is loaded from disk.
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16];

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.last = new Map();
  }

  // Browsers only allow sound after a tap or key press.
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.out = this.ctx.createGain();
      this.out.gain.value = 0.32;
      const lowpass = this.ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 3400;
      this.out.connect(lowpass).connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  note(semitone, { at = 0, len = 0.25, gain = 0.3, type = 'sine', slide = 0 } = {}) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + at;
    const f = 261.6 * 2 ** (semitone / 12);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(f * 2 ** (slide / 12), t + len);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    osc.connect(g).connect(this.out);
    osc.start(t);
    osc.stop(t + len + 0.02);
  }

  play(name, arg = 0) {
    const now = performance.now();
    const gap = { score: 70, build: 35, parcel: 160, erase: 45, warn: 900 }[name] || 0;
    if (now - (this.last.get(name) || -1e9) < gap) return;
    this.last.set(name, now);
    if (name === 'build') this.note(7 + SCALE[Math.floor(Math.random() * 5)], { len: 0.09, gain: 0.16, type: 'triangle' });
    else if (name === 'erase') this.note(-3, { len: 0.12, gain: 0.18, type: 'triangle', slide: -7 });
    else if (name === 'undo') [9, 2].forEach((n, i) => this.note(n, { at: i * 0.07, len: 0.14, gain: 0.18, type: 'triangle' }));
    else if (name === 'item') [0, 7, 12].forEach((n, i) => this.note(n, { at: i * 0.06, len: 0.3, gain: 0.2, type: 'triangle' }));
    else if (name === 'score') { const n = SCALE[arg % 6] + 12; this.note(n, { len: 0.35, gain: 0.15 }); this.note(n + 7, { at: 0.05, len: 0.3, gain: 0.08 }); }
    else if (name === 'parcel') this.note(SCALE[arg % 6], { len: 0.12, gain: 0.06 });
    else if (name === 'spawn') { this.note(-5, { len: 0.18, gain: 0.2, slide: 12 }); this.note(12 + SCALE[arg % 6], { at: 0.12, len: 0.3, gain: 0.1 }); }
    else if (name === 'warn') [0, 0.16].forEach((at) => this.note(3, { at, len: 0.13, gain: 0.2, type: 'square' }));
    else if (name === 'week') [0, 4, 7, 12, 16].forEach((n, i) => this.note(n, { at: i * 0.09, len: 0.5, gain: 0.18, type: 'triangle' }));
    else if (name === 'over') [7, 3, 0, -5].forEach((n, i) => this.note(n, { at: i * 0.22, len: 0.7, gain: 0.22, type: 'triangle' }));
    else if (name === 'click') this.note(12, { len: 0.06, gain: 0.12, type: 'triangle' });
    else if (name === 'deny') this.note(-8, { len: 0.16, gain: 0.2, type: 'square', slide: -2 });
  }
}
