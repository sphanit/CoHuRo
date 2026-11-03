// Speech playback through the computer's speakers (Web Audio): audio sent from ROS, and text-to-speech for scripted
// lines. Each speaker has its own channel: what it is sent plays in order, without gaps (so streamed chunks join up),
// while different speakers can talk over each other. The channel's loudness drives the robot's light.
//
// Browsers only allow sound after the user has clicked or pressed a key on the page. Until then speech is shown as
// text only and the sound button in the play controls asks for a click.

import { KEYS } from './storage.js';

// localStorage key for the sound on/off setting and the volume.
const KEY = KEYS.sound;

// ch: one channel per speaker key ('robot:r1', 'human:walkers-3'), each { g: gain node, an: analyser (for the
// loudness), end: when the last queued clip ends (audio-context time), src: clips playing or queued }.
// wanted: something tried to play before the browser allowed sound; the sound button then asks for a click.
export class Voice {
  constructor() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
    this.on = saved.on !== false; this.volume = Number.isFinite(saved.volume) ? saved.volume : 0.9;
    this.ctx = null; this.master = null; this.ch = new Map(); this.wanted = false; this.listeners = new Set();
    this.voices = [];
    const S = window.speechSynthesis;
    if (S) { const load = () => { this.voices = S.getVoices().filter(v => /^en/i.test(v.lang)); }; load(); S.addEventListener?.('voiceschanged', load); }
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, true); window.addEventListener('keydown', unlock, true);
  }
  // sound is on but the browser has not allowed it yet (no click on the page so far)
  get blocked() { return this.on && (!this.ctx || this.ctx.state !== 'running'); }
  onChange(fn) { this.listeners.add(fn); }
  emit() { for (const f of this.listeners) try { f(this); } catch (e) { console.error(e); } }
  _save() { try { localStorage.setItem(KEY, JSON.stringify({ on: this.on, volume: this.volume })); } catch {} }

  setOn(on) { this.on = !!on; if (!this.on) this.stopAll(); else this.unlock(); this._save(); this.emit(); }
  setVolume(v) { this.volume = Math.max(0, Math.min(1, +v || 0)); if (this.master) this.master.gain.value = this.volume; this._save(); this.emit(); }

  // Called on every click and key press: creates or resumes the audio context (allowed only then).
  unlock() {
    if (!this.on) return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        this.ctx = new AC(); this.master = this.ctx.createGain(); this.master.gain.value = this.volume; this.master.connect(this.ctx.destination);
        this.ctx.onstatechange = () => { if (this.ctx.state === 'running') this.wanted = false; this.emit(); };
      }
      if (this.ctx.state !== 'running') this.ctx.resume().then(() => this.emit(), () => {});
    } catch (e) { console.warn('Audio unavailable:', e); }
  }

  // The channel of one speaker, created on first use: source -> gain -> analyser -> master volume -> speakers.
  _chan(key) {
    let c = this.ch.get(key);
    if (!c) {
      const g = this.ctx.createGain(), an = this.ctx.createAnalyser(); an.fftSize = 512;
      g.connect(an); an.connect(this.master);
      this.ch.set(key, c = { g, an, end: 0, src: new Set(), buf: new Float32Array(512) });
    }
    return c;
  }
  // How loud `key` is right now, 0..1, or null when it is not playing anything through Web Audio.
  level(key) {
    const c = this.ch.get(key);
    if (!c || !c.src.size || !this.ctx) return null;
    c.an.getFloatTimeDomainData(c.buf);
    let s = 0; for (let i = 0; i < c.buf.length; i++) s += c.buf[i] * c.buf[i];
    // RMS of the current waveform, scaled so normal speech reaches about 1.
    return Math.min(1, Math.sqrt(s / c.buf.length) * 5);
  }
  speaking(key) { return !!this.ch.get(key)?.src.size; }

  // Plays an encoded audio file (WAV, MP3, OGG, FLAC...) as `key`, after what that speaker is already saying.
  // The utterance u follows it: u.audio = 'playing' then 'done', or 'failed' when it cannot be played here.
  async play(key, bytes, u) {
    if (!this.on) return this._fail(u);
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') { this.wanted = true; this.emit(); return this._fail(u); }
    let buf;
    try {
      const ab = bytes instanceof ArrayBuffer ? bytes.slice(0) : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      buf = await this.ctx.decodeAudioData(ab);
    } catch (e) { console.warn('Audio could not be decoded:', e); return this._fail(u); }
    const c = this._chan(key), s = this.ctx.createBufferSource();
    s.buffer = buf; s.connect(c.g);
    // Queue after whatever this speaker is already saying; u.chunks counts the clips still to play for this line.
    const when = Math.max(this.ctx.currentTime + 0.02, c.end);
    c.end = when + buf.duration; c.src.add(s);
    if (u) { u.chunks = (u.chunks || 0) + 1; u.audio = 'playing'; }
    s.onended = () => { c.src.delete(s); if (u && --u.chunks <= 0 && u.audio === 'playing') u.audio = 'done'; this.emit(); };
    s.start(when);
    this.emit();
  }
  _fail(u) { if (u && u.audio === 'pending') u.audio = 'failed'; }

  // The browser's own voices, for scripted lines when the machine has no speech engine. False when unavailable.
  speakBrowser(text, voice, u) {
    const S = window.speechSynthesis;
    if (!this.on || !S || !window.SpeechSynthesisUtterance || !text) return false;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) { this.wanted = true; this.emit(); return false; }
    const s = new SpeechSynthesisUtterance(text), v = voice || {}, seed = (v.seed >>> 0) || 0;
    if (this.voices.length) s.voice = this.voices[seed % this.voices.length];
    // Browser voices: a lower pitch for robots and men, higher for women and children, slower for older people,
    // with a small per-agent variation from the seed so two people never sound exactly alike.
    const p = v.kind === 'robot' ? 0.75 : v.age === 'child' ? 1.6 : v.gender === 'f' ? 1.25 : 0.85;
    s.pitch = Math.max(0.1, Math.min(2, p * (0.92 + (seed % 17) / 100)));
    s.rate = v.age === 'elder' ? 0.85 : v.age === 'child' ? 1.1 : 1;
    s.volume = this.volume;
    s.onstart = () => { if (u) u.audio = 'playing'; this.emit(); };
    s.onend = s.onerror = () => { if (u) u.audio = u.audio === 'pending' ? 'failed' : 'done'; this.emit(); };
    S.speak(s);
    return true;
  }

  // Silence everything (a new scenario, sound switched off).
  stopAll() {
    for (const c of this.ch.values()) { for (const s of c.src) try { s.onended = null; s.stop(); } catch {} c.src.clear(); c.end = 0; }
    try { window.speechSynthesis?.cancel(); } catch {}
    this.emit();
  }
}

// Length in seconds of a PCM WAV file, or null.
export function wavSeconds(bytes) {
  const b = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
  if (b.length < 44 || String.fromCharCode(...b.subarray(0, 4)) !== 'RIFF') return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 12, rate = 0;
  while (i + 8 <= b.length) {
    const id = String.fromCharCode(...b.subarray(i, i + 4)), size = dv.getUint32(i + 4, true);
    if (id === 'fmt ') rate = dv.getUint32(i + 16, true);  // bytes per second
    if (id === 'data') return rate ? Math.min(size, b.length - i - 8) / rate : null;
    i += 8 + size + (size & 1);
  }
  return null;
}
