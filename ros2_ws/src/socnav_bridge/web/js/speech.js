// Where speech goes. Lines said in the simulation go out on ROS, and scripted ones are spoken (text to speech) through
// the speakers; speech that comes from ROS is put in the mouth of its robot or person and played. The page's UI
// (speech bubbles, the Talk window) only reads the simulation.
import { estimateSpeech } from './interact.js';
import { wavSeconds } from './voice.js';

// FNV-1a hash of a string: a stable per-agent number, so each agent keeps the same voice across runs.
const hashStr = s => { let x = 2166136261; for (const c of String(s)) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return x >>> 0; };
// Speaker channel key used by voice.js.
const voiceKey = a => a.kind + ':' + a.id;

export class Speech {
  // voice: the speakers (voice.js); ros: the bridge link (ros.js); voiceInfo(person): { gender } of their character;
  // warn(msg): tell the user; onEvent(ev): a conversation event; pageTTS: false when the page's server has no /tts.
  constructor({ voice, ros, voiceInfo, warn, onEvent, pageTTS = true }) {
    Object.assign(this, { voice, ros, voiceInfo, warn, onEvent, pageTTS });
    this.engine = null;     // text-to-speech engine of the page's server, once known
    this._probe = null; this._warned = new Set();
  }

  _warnOnce(k, msg) { if (this._warned.has(k)) return; this._warned.add(k); console.warn(msg); this.warn(msg); }

  // The voice an agent says scripted lines in (the speech engine maps it to one of its voices): people by their
  // character's gender and age, each with their own pitch and speed. A robot or person group can set `voice`.
  voiceOf(a) {
    const seed = hashStr(a.id) % 100000;
    if (a.kind === 'robot') return { kind: 'robot', seed, ...(a.spec?.voice || {}) };
    const gender = this.voiceInfo(a).gender || (seed % 2 ? 'm' : 'f');
    return { kind: 'human', gender, age: a.model === 'child' ? 'child' : a.model === 'elder' ? 'elder' : 'adult', seed, ...(a.G?.spec?.voice || {}) };
  }

  // Text to speech of the server that serves this page (serve.py, or the bridge's web server), if it has an engine.
  probe() {
    this._probe ??= !this.pageTTS ? Promise.resolve(null)
      : fetch('tts', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => (this.engine = j?.engine || null), () => null);
    return this._probe;
  }
  async _pageSpeak(text, v) {
    const r = await fetch('tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voice: v }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'HTTP ' + r.status);
    return new Uint8Array(await r.arrayBuffer());
  }

  // Speech for a scripted line. With ROS connected the bridge synthesizes it (and publishes it on the speaker's audio
  // topic); otherwise the server of this page does; otherwise the browser's voices. It plays here unless sound is off.
  async speak(u) {
    const { voice, ros } = this, a = u.speaker, v = this.voiceOf(a), local = voice.on && !voice.blocked;
    if (voice.on && voice.blocked) { voice.wanted = true; voice.emit(); }
    // Give up on synthesis after 9 s: the line is then shown for its estimated length without sound.
    const guard = setTimeout(() => { if (u.audio === 'pending') u.audio = 'failed'; }, 9000);
    let bytes = null, dur = null;
    try {
      if (ros.tts) ({ bytes, dur } = await ros.speak(u, v));
      else if (local && await this.probe()) bytes = await this._pageSpeak(u.text, v);
    } catch (e) { this._warnOnce('tts', 'Text to speech failed (' + e.message + '); lines are shown as text.'); }
    clearTimeout(guard);
    if (u.audio !== 'pending') return;
    // Synthesized: play it here. If it can't play here (sound off), it still went out on ROS; its real length then
    // sets how long the line stays up. Without any engine, fall back to the browser's own voices.
    if (bytes && local) { voice.play(voiceKey(a), bytes, u); return; }
    if (bytes) { const s = dur ?? wavSeconds(bytes); if (s) u.end = Math.max(u.end, u.t + s); u.audio = 'failed'; return; }  // went out on ROS; not played here
    if (local && voice.speakBrowser(u.text, v, u)) { setTimeout(() => { if (u.audio === 'pending') u.audio = 'failed'; }, 6000); return; }
    u.audio = 'failed';
  }

  // New lines and conversation events from the simulation: to ROS and to the speakers. True if there were any.
  flush(sim) {
    let any = false;
    while (sim.said.length) {
      const u = sim.said.shift(); u.rt ??= performance.now();
      this.ros.said(u);
      if (u.tts) this.speak(u);
      any = true;
    }
    while (sim.talkEvents.length) {
      const ev = sim.talkEvents.shift();
      this.ros.talkEvent(ev); this.onEvent(ev);
      any = true;
    }
    return any;
  }

  // Speech that came from ROS for an agent: a line of text (audio_text) or a piece of audio (audio). Text and audio that
  // arrive within 2.5 s of each other, either first, are one line; audio that arrives while that agent's audio is still
  // playing joins the same line (streamed chunks). ROS lines are never synthesized.
  heard(sim, kind, id, { text, bytes }) {
    const a = sim?.findAgent(id, kind); if (!a) return;
    const now = performance.now(), u0 = a.utter;
    const recent = u0 && u0.source === 'ros' && (now - (u0.rt || 0) < 2500 || u0.audio === 'playing' || u0.audio === 'pending');
    if (text != null) {
      text = String(text).replace(/\s+/g, ' ').trim(); if (!text) return;
      if (recent && !u0.text) { u0.text = text; u0.end = Math.max(u0.end, sim.t + estimateSpeech(text)); this.ros.said(u0, true); return; }
      sim.say(a, text, { source: 'ros' }).rt = now;
      return;
    }
    if (!bytes?.length) return;
    let u = recent && (!u0.hasAudio || u0.audio === 'playing' || u0.audio === 'pending') ? u0 : null;
    if (!u) { u = sim.say(a, '', { source: 'ros' }); u.rt = now; }
    u.hasAudio = true; if (u.audio !== 'playing') u.audio = 'pending';
    this.voice.play(voiceKey(a), bytes, u);
  }
}
