// Conversations between robots and people: who starts, whether the person agrees, getting close enough, facing each
// other, and running a scripted dialogue or a free one (lines typed in the page or sent from ROS).
// Simulation side only (no DOM, no audio), so it runs in the page and headless. voice.js plays the speech: a scripted
// line counts as finished when its audio has played, or, without audio, after an estimate of how long it takes to say.
//
// Phases: approach (a robot that asked from far away drives closer) -> asking (the person decides) -> joining (one
// of them walks up to the other) -> talking -> ended. A person who says no goes through declining instead.

const TAU = Math.PI * 2;
const wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const hyp = Math.hypot;

// How a person answers a robot that asks them (the `respond` setting of a human group).
export const RESPONSES = { random: 'Randomly (accept chance)', ros: 'Wait for an answer (ROS or Talk window)', accept: 'Always accept', decline: 'Always decline' };
// Conversation phases (key -> label shown in the inspector and the Talk window).
export const PHASES = { approach: 'Robot approaching', asking: 'Asking', declining: 'Declining', joining: 'Coming together', talking: 'Talking', ended: 'Ended' };
// callDist: a robot asks from this far (gap between bodies, m); talkGap: gap they talk at; timeouts in seconds
// Every setting can be overridden per conversation, per human group (humans[].interaction) or per robot
// (robots[].interaction), in that order of priority:
//   callDist         a robot asks from at most this gap (m); further away it first approaches (phase 'approach')
//   talkGap          gap between the bodies while talking (m)
//   responseTimeout  how long to wait for an answer from ROS / the Talk window before counting it as a no (s)
//   approachTimeout  give up if the robot has not come within callDist after this long (s)
//   joinTimeout      give up if they have not come together after this long (s)
//   timeout          a conversation without a dialogue ends after this long without anyone speaking (s)
//   cooldown         after a conversation, a person cannot be asked again for this long (s)
//   turnGap          pause between two lines of a dialogue (s)
//   accept           chance that a person with respond = 'random' says yes
//   range            gap within which spontaneous conversations can start (see _spontaneous)
export const TALK_DEFAULTS = { callDist: 4, talkGap: 0.8, responseTimeout: 20, approachTimeout: 60, joinTimeout: 45, timeout: 30, cooldown: 30, turnGap: 0.4, accept: 0.75, range: 3 };

// Id as it appears in ROS names (walkers-3 -> walkers_3), lower case, for matching ids given either way.
export const rosId = s => String(s ?? '').replace(/[^A-Za-z0-9_]/g, '_').toLowerCase();

// Seconds it takes to say a line (about 165 words a minute), also how long a line without audio stays up.
export function estimateSpeech(text) {
  const s = String(text || ''), words = s.split(/\s+/).filter(Boolean).length, stops = (s.match(/[,.;:!?]/g) || []).length;
  return clamp(0.6 + 0.36 * words + 0.2 * stops, 1.2, 25);
}

// Speaker prefixes accepted in dialogue text ("R:", "Robot:", "H:", "Person:" ...).
const WHO = { r: 'robot', robot: 'robot', h: 'human', human: 'human', p: 'human', person: 'human' };
// A dialogue: [{ who: 'robot' | 'human', text, pause }] or [{ who, await: s }] (wait up to s for that side to say
// something from ROS or the Talk window). Also accepts lines as text, "R: Hello" / "H: Hi" / "R: [wait 15]", as an
// array or one string with a line per turn. Returns null when there are no usable lines.
export function parseDialogue(d) {
  if (d == null || d === '') return null;
  if (typeof d === 'string') d = d.split(/\r?\n/);
  if (!Array.isArray(d)) return null;
  d = d.flatMap(x => typeof x === 'string' ? x.split(/\r?\n/) : [x]);
  const out = [];
  for (const x of d) {
    if (typeof x === 'string') {
      const m = x.trim().match(/^([A-Za-z]+)\s*:\s*(.*)$/), who = m && WHO[m[1].toLowerCase()];
      if (!who) continue;
      const rest = m[2].trim(), w = rest.match(/^\[\s*wait\s*([\d.]+)?\s*s?\s*\]$/i);
      if (w) out.push({ who, await: w[1] ? +w[1] : 20 });
      else if (rest) out.push({ who, text: rest });
    } else if (x && typeof x === 'object') {
      const who = WHO[String(x.who ?? x.speaker ?? '').toLowerCase()];
      if (!who) continue;
      const line = { who };
      if (x.text != null && String(x.text).trim()) line.text = String(x.text).trim();
      else if (x.await != null || x.wait != null) line.await = +(x.await ?? x.wait) || 20;
      else continue;
      if (x.pause != null) line.pause = +x.pause || 0;
      out.push(line);
    }
  }
  return out.length ? out : null;
}
// The same lines as editable text, one turn per line.
export function dialogueText(d) {
  const lines = parseDialogue(d);
  return lines ? lines.map(l => (l.who === 'robot' ? 'R: ' : 'H: ') + (l.text ?? `[wait ${l.await}]`)).join('\n') : '';
}
// Several alternative dialogues: an array of arrays, or of multi-line strings.
const alternatives = d => Array.isArray(d) && d.length > 1 && d.every(x => Array.isArray(x) || (typeof x === 'string' && x.includes('\n')));
// The element of list (anything with x, z) closest to ref.
// (someone on another floor counts as 4 m further away per metre of height)
const nearest = (list, ref) => { let best = null, bd = Infinity; for (const o of list) { const d = hyp(o.x - ref.x, o.z - ref.z) + 4 * Math.abs((o.y || 0) - (ref.y || 0)); if (d < bd) { bd = d; best = o; } } return best; };

// All conversations of one Sim (sim.talk). list: the ones going on, history: the last 100 that ended, met: pairs
// that already had their chance of a spontaneous conversation during the current encounter.
export class Interactions {
  // rng decides (accept or not, who starts on their own); fx is for looks only (nods), so it never changes decisions
  constructor(sim, rng, fx) {
    this.sim = sim; this.rng = rng; this.fx = fx;
    this.list = []; this.history = []; this.n = 0; this.scanT = 0; this.met = new Set();
    this.bags = new Map();  // list of alternatives -> what is left of its current rotation, see _rotate
  }

  // ---------- starting, answering, ending ----------
  // spec: { robot, human | group, initiator: 'robot' | 'human', respond, accept, dialogue, decline, talkGap, callDist,
  // timeout, cooldown, ..., source }. robot/human are ids (or the agents); a missing person is the nearest free one
  // in `group`, if given, else in the robot's room (Sim.helpRoom), and a missing robot the nearest free robot. Returns the conversation, or { error }.
  start(spec = {}) {
    const S = this.sim, has = v => v != null && v !== '';
    const rq = spec.robot, hq = spec.human ?? spec.person;
    let R = typeof rq === 'object' && rq ? rq : has(rq) ? S.findRobot(rq) : null;
    if (has(rq) && !R) return { error: `There is no robot "${rq}".` };
    let H = typeof hq === 'object' && hq ? hq : has(hq) && hq !== 'nearest' ? S.findHuman(hq) : null;
    if (has(hq) && hq !== 'nearest' && !H) return { error: `There is no person "${hq}".` };
    if (H && !H.active) return { error: `${H.id} is not in the scene.` };
    // A robot asked from ROS or the page to start a conversation while it is still in one has moved on: the old one
    // ends first, so its person cannot answer the new request.
    if (R?.talk && (spec.source === 'ros' || spec.source === 'gui')) this.finish(R.talk, 'ended', `${R.id} started another conversation`);
    if (!H) {
      const ref = R || S.robots.find(r => !r.talk);
      if (!ref) return { error: 'There is no free robot.' };
      // without a group, only people in the room the robot is in, or at whose door it stands (Sim.helpRoom)
      const lv = ref.lv ?? 0, room = spec.group ? 0 : S.helpRoom(ref);
      H = nearest(S.humans.filter(h => h.active && !h.talk && S.t >= h.start && (!spec.group || h.gid === spec.group)
        && (!room || (h.lv ?? 0) === lv && S.roomAt(h.x, h.z, lv) === room)), ref);
      if (!H) return { error: spec.group ? `Nobody in group "${spec.group}" is free to talk.` : room ? `Nobody in the room ${ref.id} is at is free to talk.` : 'Nobody is free to talk.' };
    }
    if (!R) { R = nearest(S.robots.filter(r => !r.talk), H); if (!R) return { error: 'There is no free robot.' }; }
    if (R.talk) return { error: `${R.id} is already in a conversation.` };
    if (H.talk) return { error: `${H.id} is already in a conversation.` };
    // The room the robot asks in, when the person is in it (Sim.helpRoom): a robot that leaves it ends the conversation.
    const lv0 = R.lv ?? 0, room0 = (H.lv ?? 0) === lv0 ? S.helpRoom(R) : 0, room = room0 && S.roomAt(H.x, H.z, lv0) === room0 ? room0 : 0;
    const gi = H.G?.spec?.interaction || {}, ri = R.spec?.interaction || {};
    const opt = k => { const v = +(spec[k] ?? gi[k] ?? ri[k] ?? TALK_DEFAULTS[k]); return Number.isFinite(v) ? v : TALK_DEFAULTS[k]; };
    const who = spec.initiator ?? spec.by;
    const initiator = who === 'human' || who === 'person' || (has(who) && rosId(who) === rosId(H.id)) ? 'human' : 'robot';
    let respond = spec.respond ?? gi.respond ?? 'random'; if (!RESPONSES[respond]) respond = 'random';
    // the dialogue of whoever starts: a robot's when it asks, the person's group's when they call the robot over
    const script = spec.dialogue ?? (initiator === 'robot' ? ri.dialogue ?? gi.dialogue : gi.dialogue ?? ri.dialogue);
    // scripted and spontaneous conversations replay with the seed; ones started by hand or from ROS can't anyway
    const random = spec.source === 'gui' || spec.source === 'ros' ? Math.random : this.rng;
    // The conversation record. Besides the settings above: phase / tp = current phase and when it began,
    // line = index of the next dialogue line, cur = the utterance being said (wait for it to finish), nextAt = time of
    // the next line, decision = the person's answer once given (null before), answer / by = an answer received from
    // outside and who gave it, mover = who walks to whom ('robot' | 'human' | 'ros'), spot = where the mover is heading,
    // waitFor / heard / waitUntil = a dialogue turn that waits for someone to speak from ROS or the page,
    // room / roomLv = the room the robot asked in (0: none), minGap / near = the closest they have been and where both
    // were then, away = how long the robot has been gone (see _movedOn).
    const I = {
      id: 'c' + (++this.n), robot: R, human: H, source: spec.source || 'script', initiator,
      respond, accept: clamp(opt('accept'), 0, 1),
      dialogue: parseDialogue(alternatives(script) ? this._rotate(script, random) : Array.isArray(script) && script.length === 1 && Array.isArray(script[0]) ? script[0] : script),
      decline: this._line(spec.decline ?? gi.decline, random),
      callDist: opt('callDist'), talkGap: opt('talkGap'), timeout: opt('timeout'), cooldown: opt('cooldown'), turnGap: opt('turnGap'),
      responseTimeout: opt('responseTimeout'), approachTimeout: opt('approachTimeout'), joinTimeout: opt('joinTimeout'),
      phase: null, t0: S.t, tp: S.t, line: 0, cur: null, nextAt: 0, decision: null, answer: null, decideAt: null, by: null,
      mover: null, navT: 0, spot: null, lastSpeech: S.t, spoke: 0, waitFor: null, heard: false, far: 0, opened: false,
      room, roomLv: lv0, minGap: Infinity, near: null, away: 0,
    };
    R.talk = I; H.talk = I;
    // Remember the robot's own navigation, so it can carry on with its task when the conversation ends.
    if (R.planner !== 'external') R.talkNav = { goal: R.goal, path: R.path, pi: R.pi, done: R.done, blk: R.blk };
    this.list.push(I);
    this._emit(I, 'started');
    if (I.initiator === 'robot') { R.m.asked++; this._phase(I, this._gap(I) > I.callDist ? 'approach' : 'asking'); }
    else this._join(I);
    return I;
  }

  // The person's answer to a robot that asked (from ROS or the Talk window). Applies once the robot's opening line
  // has been said; an answer that comes during the approach is kept until then.
  respond(target, accept, by = 'ros') {
    const I = this._find(target, I => (I.phase === 'asking' || I.phase === 'approach') && I.decision === null);
    if (!I) return { error: target ? `No conversation with "${target}" is waiting for an answer.` : 'No conversation is waiting for an answer.' };
    I.answer = !!accept; I.by = by;
    return I;
  }

  // Ends conversations: one by id, every one an agent is in, or all of them (no target or "all").
  end(target, reason = 'ended') {
    const all = target == null || target === '' || target === 'all';
    const hit = this.list.filter(I => all || this._matches(I, target));
    if (!hit.length) return { error: all ? 'No conversation is going on.' : `No conversation matches "${target}".` };
    for (const I of hit) this.finish(I, 'ended', reason);
    return hit;
  }

  // Starting, answering and ending conversations from ROS (/interaction/start, response, end) or the page.
  // data: JSON (object or string) or short text: start "r1 walkers-3" (the first one starts; "nearest" works for the
  // second), response "walkers-3 accept" / "decline", end "c2" / "r1" / "all". Errors from ROS are also published.
  command(cmd, data, source) {
    const res = this._command(cmd, data, source);
    if (res?.error && source === 'ros') this.sim.talkEvents.push({ t: +this.sim.t.toFixed(2), event: 'error', command: cmd, error: res.error });
    return res;
  }
  _command(cmd, spec, source) {
    const S = this.sim;
    if (typeof spec === 'string') {
      const s = spec.trim();
      if (s.startsWith('{')) { try { spec = JSON.parse(s); } catch (e) { return { error: `/interaction/${cmd}: not valid JSON (${e.message})` }; } } else spec = s;
    }
    if (cmd === 'start') {
      if (typeof spec === 'string') {
        const [a, b] = spec.split(/\s*(?:->|→|,|\s)\s*/).filter(Boolean);
        const ar = a && S.findRobot(a), ah = a && a !== 'nearest' && S.findHuman(a);
        if (ar) spec = { robot: ar.id, human: b || 'nearest', initiator: 'robot' };
        else if (ah) spec = { human: ah.id, robot: b && b !== 'nearest' ? b : undefined, initiator: 'human' };
        else return { error: a ? `"${a}" is neither a robot nor a person in this scenario.` : 'Say who should talk, e.g. "r1 nearest".' };
      }
      return this.start({ ...(spec || {}), source });
    }
    if (cmd === 'response') {
      let target = null, accept = null;
      const yes = x => /^(accept(ed)?|yes|y|true|ok|1)$/i.test(x), no = x => /^(decline(d)?|no|n|false|reject(ed)?|0)$/i.test(x);
      if (typeof spec === 'string') { const t = spec.split(/\s+/).filter(Boolean), w = t.find(x => yes(x) || no(x)); if (w) accept = yes(w); target = t.find(x => x !== w) ?? null; }
      else if (typeof spec === 'boolean') accept = spec;
      else if (spec && typeof spec === 'object') {
        target = spec.human ?? spec.person ?? spec.id ?? spec.robot ?? null; accept = spec.accept ?? spec.answer ?? null;
        if (typeof accept === 'string') accept = yes(accept) ? true : no(accept) ? false : null;
      }
      return accept == null ? { error: 'The answer must say accept or decline, e.g. "walkers-3 accept".' } : this.respond(target, accept, source);
    }
    if (cmd === 'end') {
      const target = typeof spec === 'string' ? spec : spec?.id ?? spec?.robot ?? spec?.human ?? null;
      return this.end(target || null, source === 'ros' ? 'ended from ROS' : 'ended in the page');
    }
    return { error: `Unknown command /interaction/${cmd}.` };
  }

  // Called by sim.say for every line anyone says.
  onUtterance(u) {
    for (const I of this.list) {
      if (u.speaker !== I.robot && u.speaker !== I.human) continue;
      I.lastSpeech = this.sim.t;
      // the robot asking in its own words (from ROS or the page): the person hears it out, then thinks and answers
      if (I.phase === 'asking' && u.speaker === I.robot && u !== I.cur) { I.cur = u; I.askT = null; I.decideAt = null; }
      if (I.phase === 'talking') I.spoke++;
      if (I.waitFor && u.speaker === (I.waitFor === 'robot' ? I.robot : I.human)) { I.heard = true; I.cur = u; }
    }
  }

  // ---------- per step ----------
  step(dt) {
    for (const I of [...this.list]) this._stepOne(I, dt);
    this._spontaneous(dt);
  }

  // Advance one conversation by a step: check phase transitions, timeouts and the dialogue.
  //   approach  -> asking when the robot is within callDist (or failed after approachTimeout)
  //   asking    -> the robot's opening line, then the answer: from outside, or decided after a short "thinking" pause
  //   declining -> the person shakes their head and says the decline line, then the conversation ends
  //   joining   -> talking once within talkGap (+0.3 m); a person who started waves while the robot comes over
  //   talking   -> the dialogue runs; the conversation is aborted if they end up more than 2.5 m too far apart
  _stepOne(I, dt) {
    const S = this.sim, t = S.t, R = I.robot, H = I.human;
    if (!H.active || !S.humans.includes(H) || !S.robots.includes(R)) { this.finish(I, 'aborted', 'a participant left'); return; }
    const gap = this._gap(I);
    if (this._movedOn(I, gap, dt)) return;
    if (S.speaking(R) || S.speaking(H)) I.lastSpeech = t;
    H.wave = false;
    switch (I.phase) {
      case 'approach':
        if (gap <= I.callDist) this._phase(I, 'asking');
        else if (t - I.tp > I.approachTimeout) this.finish(I, 'failed', `${R.id} did not get within ${I.callDist} m of ${H.id}`);
        break;
      case 'asking':
        if (!I.opened) { I.opened = true; this._opener(I); }
        if (I.cur) { if (!S.uttDone(I.cur)) break; I.cur = null; }
        I.askT ??= t;
        if (I.answer != null) { this._decide(I, I.answer, I.by); break; }
        if (I.respond === 'ros') { if (t - I.askT > I.responseTimeout) this._decide(I, false, 'timeout'); break; }
        if (I.decideAt == null) { I.decideAt = I.askT + 0.6 + this.rng(); I.verdict = I.respond === 'random' ? this.rng() < I.accept : I.respond === 'accept'; }
        if (t >= I.decideAt) this._decide(I, I.verdict, I.respond);
        break;
      case 'declining':
        H.gesture = t - I.tp < 1.6 ? 'shake' : null;
        if ((!I.cur || S.uttDone(I.cur)) && t - I.tp > 1.8) this.finish(I, 'declined', I.by === 'timeout' ? 'no answer' : '');
        break;
      case 'joining':
        if (I.initiator === 'human' && !I.opened && (I.mover !== 'human' || gap <= I.callDist)) { I.opened = true; this._opener(I); }
        if (I.initiator === 'human' && I.mover !== 'human' && gap > I.talkGap + 0.6) H.wave = true;  // calling the robot over
        if (gap <= I.talkGap + 0.3) this._phase(I, 'talking');
        else if (t - I.tp > I.joinTimeout) this.finish(I, 'failed', 'could not get close enough to talk');
        break;
      case 'talking':
        if (gap > I.talkGap + 2.5) { I.far += dt; if (I.far > 2) { this.finish(I, 'aborted', 'moved apart'); break; } } else I.far = 0;
        this._dialogue(I);
        if (I.phase === 'talking') this._listen(I);
        break;
    }
  }

  // Before they talk, a robot that moves on ends the conversation (aborted), so its person cannot answer a later
  // request: for 2 s it has been out of the room it asked in (Sim.atRoom: in it, or within 2.5 m of one of its doors),
  // or they are more than 3 m further apart than the closest they have been (callDist at least). Not while the
  // simulator itself drives the robot to the person; once they talk, the 'moved apart' rule of talking applies.
  _movedOn(I, gap, dt) {
    const S = this.sim, R = I.robot, H = I.human;
    if (I.phase === 'talking' || I.phase === 'declining') return false;
    if (gap < I.minGap) { I.minGap = gap; I.near = [R.x, R.z, H.x, H.z]; }
    if (R.planner !== 'external' && (I.phase === 'approach' || I.phase === 'joining' && I.mover === 'robot')) { I.away = 0; return false; }
    const left = !!I.room && ((R.lv ?? 0) !== I.roomLv || !S.atRoom(R, I.room)), apart = gap > Math.max(I.callDist, I.minGap) + 3;
    if (!left && !apart) { I.away = 0; return false; }
    if ((I.away += dt) < 2) return false;
    const [rx, rz, hx, hz] = I.near, robotMoved = hyp(R.x - rx, R.z - rz) >= hyp(H.x - hx, H.z - hz);
    this.finish(I, 'aborted', left ? `${R.id} left the room` : `${robotMoved ? R.id : H.id} moved away`);
    return true;
  }

  // The scripted dialogue, a line at a time; without one, the conversation ends after `timeout` s of silence.
  _dialogue(I) {
    const S = this.sim, t = S.t;
    if (I.cur) { if (!S.uttDone(I.cur)) return; I.cur = null; I.nextAt = t + (I.pauseNext ?? I.turnGap); I.pauseNext = null; }
    if (I.waitFor) {
      if (!I.heard && t < I.waitUntil) return;
      I.waitFor = null; I.nextAt = Math.max(I.nextAt, t + I.turnGap);
    }
    if (!I.dialogue) {
      if (I.timeout > 0 && t - I.lastSpeech > I.timeout) this.finish(I, I.spoke ? 'completed' : 'timeout', `nobody spoke for ${I.timeout} s`);
      return;
    }
    if (t < I.nextAt) return;
    if (I.line >= I.dialogue.length) { if (t - I.nextAt > 0.6) this.finish(I, 'completed'); return; }
    const L = I.dialogue[I.line++];
    if (L.text) { I.cur = this._speak(I, L); I.pauseNext = L.pause; }
    else { I.waitFor = L.who; I.heard = false; I.waitUntil = t + L.await; }
  }

  // A listening person nods now and then.
  _listen(I) {
    const S = this.sim, H = I.human, t = S.t;
    if (S.speaking(I.robot) && !S.speaking(H)) {
      if (t >= (I.nodT ?? 0)) { H.gesture = this.fx() < 0.55 ? 'agree' : null; I.nodT = t + 1.4 + this.fx() * 2.2; }
    } else if (H.gesture === 'agree') H.gesture = null;
  }

  // The first line, when the one who starts has it, is said as they ask (robot) or call out (person).
  _opener(I) {
    const L = I.dialogue?.[0];
    if (L && L.text && L.who === I.initiator) { I.line = 1; I.cur = this._speak(I, L); }
  }
  _speak(I, L) { return this.sim.say(L.who === 'robot' ? I.robot : I.human, L.text, { source: 'script' }); }

  // Apply the person's answer. Yes: they come together. No: the declining phase, with the decline line if any.
  _decide(I, yes, by) {
    I.decision = !!yes; I.answer = null; I.by = by;
    this._emit(I, yes ? 'accepted' : 'declined');
    if (yes) { this._join(I); return; }
    I.robot.m.declined++;
    I.phase = 'declining'; I.tp = this.sim.t;
    if (I.decline) I.cur = this.sim.say(I.human, I.decline, { source: 'script' });
  }

  // Who walks to whom: a person who sits, stands in a conversation circle or queues stays put; otherwise the one who
  // started walks up, except that the simulator cannot drive a robot on the external planner (ROS must bring it).
  _join(I) {
    const H = I.human, ext = I.robot.planner === 'external', mobile = !H.seat && !H.queue && !H.chat;
    I.mover = !mobile ? (ext ? 'ros' : 'robot') : I.initiator === 'human' || ext ? 'human' : 'robot';
    I.navT = 0; I.spot = null;
    this._phase(I, 'joining');
  }

  // Enter phase p and report it (on /interaction/state and in the Talk window). Reaching 'talking' counts a talk.
  _phase(I, p) {
    I.phase = p; I.tp = this.sim.t;
    if (p === 'talking') { I.lastSpeech = this.sim.t; I.nextAt = this.sim.t + 0.3; I.robot.m.talks++; }
    this._emit(I, p);
  }

  // End a conversation. outcome: 'completed', 'declined', 'timeout', 'failed', 'aborted' or 'ended' (by hand / ROS).
  // Both participants are released back to their tasks; the person gets a cooldown before they can be asked again.
  finish(I, outcome, reason = '') {
    if (I.phase === 'ended') return;
    const S = this.sim, R = I.robot, H = I.human;
    I.last = I.phase; I.phase = 'ended'; I.outcome = outcome; I.reason = reason; I.tEnd = S.t;
    this.list = this.list.filter(x => x !== I);
    if (H.talk === I) {
      H.talk = null; H.wave = false;
      if (H.gesture === 'agree' || H.gesture === 'shake') H.gesture = null;
      this._releaseHuman(H); H.talkCool = S.t + I.cooldown;
    }
    if (R.talk === I) { R.talk = null; this._releaseRobot(R); }
    this.history.push(I); if (this.history.length > 100) this.history.shift();
    this._emit(I, 'ended');
  }

  // Back to what they were doing. Standing places, circles and queues bring people back by themselves.
  _releaseHuman(h) {
    const s = h.talkNav; delete h.talkNav;
    if (!s || h.state === 'hold' || h.queue) return;
    h.lver = -1;  // a follower in a walking group picks up the leader's goal again
    if (s.goal) { h.arrivedFinal = false; this.sim._setGoal(h, s.goal[0], s.goal[1]); } else { h.goal = null; h.path = null; }
  }
  _releaseRobot(r) {
    const s = r.talkNav; delete r.talkNav;
    if (!s) return;
    Object.assign(r, { goal: s.goal, path: s.path, pi: s.pi, done: s.done, blk: s.blk, stuck: 0 });
    if (r.goal && !r.done) this.sim._robotReplan(r);
  }

  // ---------- motion ----------
  // People in a conversation: stop and turn to the robot, or walk up to it. False = carry on with their task.
  controlHuman(h, dt) {
    const I = h.talk;
    if (!I || I.phase === 'approach') return false;  // has not noticed the robot yet
    const R = I.robot, toR = Math.atan2(R.x - h.x, R.z - h.z);
    if (I.phase === 'joining' && I.mover === 'human') {
      h.talkNav ??= { goal: h.goal ? [h.goal[0], h.goal[1]] : null };
      I.navT -= dt;
      if (I.navT <= 0 || !I.spot) {
        I.navT = 0.6;
        const P = this._humanSpot(I);
        if (!I.spot || !h.path || hyp(P[0] - I.spot[0], P[1] - I.spot[1]) > 0.25) { I.spot = P; this.sim._setGoal(h, P[0], P[1], I.robot.lv); }
      }
      const fin = (h.goal[2] ?? h.lv) !== h.lv ? 9 : hyp(h.goal[0] - h.x, h.goal[1] - h.z);
      h.desired = fin < 0.15 ? 0 : Math.min(h.v0, 1.3);
      if (fin < 1) h.faceYaw = toR;
      return true;
    }
    h.desired = 0;
    if (I.phase !== 'asking' && I.phase !== 'declining') h.faceYaw = toR;  // deciding turns only the head (gaze)
    return true;
  }

  // Robots on a built-in planner: drive to a spot near the person, or stop and turn to them.
  driveRobot(r, dt) {
    const S = this.sim, I = r.talk, h = I.human;
    let v = 0, w = 0, target = null;
    if (I.phase === 'approach' || (I.phase === 'joining' && I.mover === 'robot')) {
      I.navT -= dt;
      if (I.navT <= 0 || !r.goal) {
        I.navT = 0.7;
        const P = this._robotSpot(I);
        if (!r.goal || !r.path || hyp(P[0] - r.goal[0], P[1] - r.goal[1]) > 0.3) {
          r.goal = [P[0], P[1], h.lv ?? 0]; r.done = false; r.blk = S._blockers(r); r.path = S.pathFor(r, P[0], P[1], h.lv ?? 0, r.r + 0.08, r.blk); r.pi = 0;
        }
      }
      const dg = (r.goal[2] ?? r.lv) !== r.lv ? 9 : hyp(r.goal[0] - r.x, r.goal[1] - r.z);
      if (dg > 0.2 && r.path) { target = S._lookahead(r); [v, w] = S._plan(r, target, Math.min(r.vmax, 0.12 + dg * 0.7), dt); }
    }
    if (!target) { const e = wrap(Math.atan2(h.x - r.x, h.z - r.z) - r.yaw); w = Math.abs(e) > 0.04 ? clamp(1.8 * e, -r.wmax, r.wmax) : 0; }
    S._drive(r, v, w, dt, target);
  }

  // Where a robot stands to talk: talkGap from the person, preferably in front of them (where a seated person faces,
  // or where a walker is heading), on free floor and not on top of anyone else.
  _robotSpot(I) {
    const S = this.sim, r = I.robot, h = I.human, d = I.talkGap + h.r + r.r;
    const sp = hyp(h.vx, h.vz), base = h.seat ? h.seat.yaw : sp > 0.3 ? Math.atan2(h.vx, h.vz) : h.yaw;
    let best = null, bc = Infinity;
    for (const off of [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8, -1.8, 2.4, -2.4, Math.PI]) {
      const a = base + off, x = h.x + Math.sin(a) * d, z = h.z + Math.cos(a) * d;
      if (S.gridOf(h).clear(x, z) < r.r + 0.08 || this._crowded(x, z, r.r, h, r)) continue;
      const c = Math.abs(off) + 0.12 * hyp(x - r.x, z - r.z);
      if (c < bc) { bc = c; best = [x, z]; }
    }
    if (best) return best;
    const k = d / (hyp(r.x - h.x, r.z - h.z) || 1);
    return S.gridOf(h).nearestFree(h.x + (r.x - h.x) * k, h.z + (r.z - h.z) * k, r.r + 0.05);
  }
  // Where a person stands to talk to a robot: in front of it if there is room, else beside it.
  _humanSpot(I) {
    const S = this.sim, r = I.robot, h = I.human, d = I.talkGap + h.r + r.r;
    let best = null, bc = Infinity;
    for (const off of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8, 2.5, -2.5, Math.PI]) {
      const a = r.yaw + off, x = r.x + Math.sin(a) * d, z = r.z + Math.cos(a) * d;
      if (S.gridOf(r).clear(x, z) < h.r + 0.05 || this._crowded(x, z, h.r, h, r)) continue;
      const c = Math.abs(off) * 0.8 + 0.25 * hyp(x - h.x, z - h.z);
      if (c < bc) { bc = c; best = [x, z]; }
    }
    if (best) return best;
    const k = d / (hyp(h.x - r.x, h.z - r.z) || 1);
    return S.gridOf(r).nearestFree(r.x + (h.x - r.x) * k, r.z + (h.z - r.z) * k, h.r + 0.05);
  }
  // True if a disc at (x, z) would touch any person or robot other than the ones in skip.
  _crowded(x, z, rad, ...skip) {
    for (const o of this.sim.humans) if (o.active && !skip.includes(o) && hyp(o.x - x, o.z - z) < o.r + rad + 0.1) return true;
    for (const o of this.sim.robots) if (!skip.includes(o) && hyp(o.x - x, o.z - z) < o.r + rad + 0.1) return true;
    return false;
  }

  // ---------- conversations that start by themselves (scripted scenarios) ----------
  // Each time a person and a robot come within range of each other counts as one encounter: the person starts a
  // conversation with chance humans[].interaction.initiate, the robot with robots[].interaction.initiate.
  _spontaneous(dt) {
    const S = this.sim;
    if ((this.scanT -= dt) > 0) return;
    this.scanT = 0.5;
    if (!S.robots.some(r => r.spec.interaction?.initiate > 0) && !S.groups.some(G => G.spec.interaction?.initiate > 0)) return;
    for (const h of S.humans) {
      if (!h.active || S.t < h.start) continue;
      const gi = h.G.spec.interaction, hp = +gi?.initiate || 0, hr = +(gi?.range ?? TALK_DEFAULTS.range);
      for (const r of S.robots) {
        const ri = r.spec.interaction, rp = +ri?.initiate || 0, rr = +(ri?.range ?? TALK_DEFAULTS.range);
        if (!hp && !rp) continue;
        const gap = hyp(h.x - r.x, h.z - r.z) - h.r - r.r + 4 * Math.abs((h.y || 0) - (r.y || 0)), key = h.id + '|' + r.id;
        if (gap > Math.max(hp ? hr : 0, rp ? rr : 0) + 1.5) { this.met.delete(key + '|h'); this.met.delete(key + '|r'); continue; }
        if (h.talk || r.talk || (h.talkCool ?? -Infinity) > S.t) continue;
        if (hp && gap <= hr && !this.met.has(key + '|h')) {
          this.met.add(key + '|h');
          if (this.rng() < hp) { this.start({ robot: r, human: h, initiator: 'human', source: 'random' }); continue; }
        }
        if (rp && gap <= rr && !this.met.has(key + '|r')) {
          this.met.add(key + '|r');
          if (this.rng() < rp) this.start({ robot: r, human: h, initiator: 'robot', source: 'random' });
        }
      }
    }
  }

  // One of several alternatives (dialogues, decline lines) in a shuffled rotation: none comes round again until all
  // of them have been used, and a new round never starts with the one just used.
  _rotate(list, random) {
    let r = this.bags.get(list);
    if (!r || !r.left.length) {
      const idx = list.map((_, i) => i);
      for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      if (r && idx.length > 1 && idx.at(-1) === r.last) [idx[0], idx[idx.length - 1]] = [idx[idx.length - 1], idx[0]];  // taken from the end
      r = { left: idx, last: r?.last };
      this.bags.set(list, r);
    }
    r.last = r.left.pop();
    return list[r.last];
  }
  // A single line from a string, or one of several in rotation from an array.
  _line(x, random) { return Array.isArray(x) ? (x.length ? String(this._rotate(x, random)) : null) : x ? String(x) : null; }

  // ---------- helpers ----------
  // Distance between the robot's and the person's bodies (centre distance minus both radii).
  _gap(I) { return hyp(I.robot.x - I.human.x, I.robot.z - I.human.z) - I.robot.r - I.human.r + 4 * Math.abs((I.robot.y || 0) - (I.human.y || 0)); }
  _matches(I, x) { const k = rosId(x); return I.id === String(x) || rosId(I.robot.id) === k || rosId(I.human.id) === k; }
  _find(target, pred) {
    const c = this.list.filter(pred);
    return target == null || target === '' ? c[0] || null : c.find(I => this._matches(I, target)) || null;
  }
  // Who agent a is talking with, or null. During the approach the person has not noticed the robot yet, so the two
  // are not partners yet (the robot still avoids them and the person still walks on).
  partnerOf(a) { const I = a.talk; return !I || I.phase === 'approach' ? null : a === I.human ? I.robot : I.human; }
  // A conversation as plain data (for ROS and the page).
  info(I) {
    return { id: I.id, robot: I.robot.id, human: I.human.id, initiator: I.initiator, phase: I.phase, respond: I.respond,
      decision: I.decision, by: I.by, outcome: I.outcome ?? null, reason: I.reason || null, source: I.source,
      gap: +this._gap(I).toFixed(2), line: I.line, lines: I.dialogue?.length ?? 0, t0: +I.t0.toFixed(2) };
  }
  // Record an event (started, a phase, accepted / declined, ended) with the conversation state; the page and the
  // ROS bridge drain sim.talkEvents.
  _emit(I, event) {
    const ev = this.sim.talkEvents;
    ev.push({ t: +this.sim.t.toFixed(2), event, ...this.info(I) });
    if (ev.length > 500) ev.shift();  // headless runs never drain it
  }
}
