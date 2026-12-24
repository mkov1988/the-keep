// Small synthesized sounds. No audio files. The context starts on his first click.
export class Sfx {
    constructor() { this.ctx = null; this.muted = false; this.last = {}; }
    unlock() {
        if (!this.ctx) { try { const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); this.out = this.ctx.createGain(); this.out.gain.value = 0.5; this.out.connect(this.ctx.destination); } catch { this.ctx = null; } }
        if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    }
    tone(f, dur, { type = 'sine', vol = 0.2, at = 0, to = 0, attack = 0.006 } = {}) {
        const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
        o.type = type; o.frequency.setValueAtTime(f, t); if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + 0.03);
    }
    noise(dur, { vol = 0.2, at = 0, f = 1200, q = 0.8, to = 0 } = {}) {
        const c = this.ctx, t = c.currentTime + at, n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        const s = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain(); s.buffer = buf; bp.type = 'bandpass'; bp.frequency.setValueAtTime(f, t); if (to) bp.frequency.exponentialRampToValueAtTime(to, t + dur); bp.Q.value = q;
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        s.connect(bp).connect(g).connect(this.out); s.start(t);
    }
    play(name) {
        if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
        const now = performance.now(), gap = { arrow: 70, hit: 90, wallHit: 140, die: 60, tick: 200 }[name] || 0;
        if (gap && now - (this.last[name] || 0) < gap) return; this.last[name] = now;
        const T = (...a) => this.tone(...a), N = (...a) => this.noise(...a);
        switch (name) {
            case 'click': T(520, 0.06, { type: 'triangle', vol: 0.12 }); break;
            case 'open': T(330, 0.09, { type: 'triangle', vol: 0.1, to: 440 }); break;
            case 'error': T(160, 0.16, { type: 'square', vol: 0.07, to: 120 }); break;
            case 'build': N(0.12, { vol: 0.3, f: 500, q: 1.2 }); T(140, 0.14, { type: 'triangle', vol: 0.25, to: 90 }); break;
            case 'coin': T(1180, 0.08, { type: 'triangle', vol: 0.12 }); T(1570, 0.16, { type: 'triangle', vol: 0.12, at: 0.07 }); break;
            case 'start': T(392, 0.14, { type: 'triangle', vol: 0.16 }); T(523, 0.14, { type: 'triangle', vol: 0.16, at: 0.13 }); T(659, 0.3, { type: 'triangle', vol: 0.18, at: 0.26 }); break;
            case 'split': T(880, 0.07, { type: 'triangle', vol: 0.13 }); T(1320, 0.14, { type: 'triangle', vol: 0.13, at: 0.06 }); break;
            case 'gold': [523, 659, 784, 1047, 1319].forEach((f, i) => T(f, i === 4 ? 0.9 : 0.2, { type: 'triangle', vol: 0.2, at: i * 0.13 })); T(262, 1.2, { vol: 0.14, at: 0.5 }); break;
            case 'silver': [523, 659, 784, 1047].forEach((f, i) => T(f, i === 3 ? 0.7 : 0.2, { type: 'triangle', vol: 0.18, at: i * 0.14 })); break;
            case 'bronze': [440, 554, 659].forEach((f, i) => T(f, i === 2 ? 0.6 : 0.2, { type: 'triangle', vol: 0.17, at: i * 0.15 })); break;
            case 'horn': T(110, 1.1, { type: 'sawtooth', vol: 0.12, to: 98, attack: 0.15 }); T(165, 1.1, { type: 'sawtooth', vol: 0.07, to: 147, attack: 0.15 }); break;
            case 'arrow': N(0.07, { vol: 0.1, f: 3200, q: 2, to: 1400 }); break;
            case 'volley': for (let i = 0; i < 7; i++) N(0.09, { vol: 0.09, f: 3000, q: 2, to: 1200, at: i * 0.045 }); break;
            case 'volleyHit': N(0.25, { vol: 0.3, f: 300, q: 0.7 }); break;
            case 'hit': N(0.05, { vol: 0.12, f: 900, q: 1 }); break;
            case 'wallHit': N(0.06, { vol: 0.13, f: 420, q: 1.5 }); break;
            case 'wallDown': N(0.6, { vol: 0.45, f: 260, q: 0.6, to: 90 }); T(70, 0.5, { vol: 0.3, to: 40 }); break;
            case 'keepHit': T(95, 0.18, { type: 'square', vol: 0.09, to: 70 }); break;
            case 'die': T(420, 0.12, { type: 'sine', vol: 0.07, to: 160 }); break;
            case 'repair': [660, 880, 990].forEach((f, i) => T(f, 0.14, { type: 'triangle', vol: 0.12, at: i * 0.07 })); break;
            case 'rally': T(294, 0.2, { type: 'sawtooth', vol: 0.1 }); T(392, 0.4, { type: 'sawtooth', vol: 0.1, at: 0.18 }); break;
            case 'win': [392, 523, 659, 784].forEach((f, i) => T(f, i === 3 ? 1 : 0.22, { type: 'triangle', vol: 0.18, at: i * 0.16 })); break;
            case 'loss': [330, 294, 247, 196].forEach((f, i) => T(f, i === 3 ? 1 : 0.3, { type: 'triangle', vol: 0.16, at: i * 0.26 })); break;
            case 'tick': T(1000, 0.03, { type: 'square', vol: 0.04 }); break;
            default: break;
        }
    }
}
