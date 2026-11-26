// Conversation checks with commands as ROS sends them (/interaction/start, response, end, /humans/task, /door/hold),
// headless in the INRIA building (inria_c104). Each check drives r1 between the places a task planner sends it to
// (AURA's room_1 and room_3 nodes) and fails if a conversation outlives the robot's request: a person from an earlier
// room answering, a late answer being taken, a robot left waiting, a person walking after a robot that has gone.
//
//   node tools/check_talk.mjs                # every check, seeds 1 to 5
//   SEEDS=10 node tools/check_talk.mjs        # more seeds
//   node tools/check_talk.mjs moved_on reask  # these checks
//
// Exits with status 1 when a check fails. Needs Node 18 or newer; no browser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ros2_ws', 'src', 'cohuro_bridge', 'web');
const { Sim, DT } = await import(path.join(WEB, 'js', 'sim.js'));
const SC = JSON.parse(fs.readFileSync(path.join(WEB, 'scenarios', 'inria_c104.json'), 'utf8'));
const SEEDS = +(process.env.SEEDS || 5), only = process.argv.slice(2);
const hyp = Math.hypot, deg = Math.PI / 180;

// AURA's nodes (map frame x, y, heading in degrees) as simulator poses: x, z = -y, yaw = heading + 90°.
// room_1 is at R2's door (R2-1 and R2-2 are seated inside); room_3 faces the corridor (round table, staff walking).
const NODES = { room_1: [-0.689675, 17.1334, 91], room_3: [3.6172, 15.8018, 232] };
const pose = n => { const [x, y, a] = NODES[n]; return { x, z: -y, yaw: a * deg + Math.PI / 2 }; };

// A simulation with r1 on the given planner, standing at `at`, after 3 s.
function make(seed, planner = 'external', at = 'room_1') {
  const sc = structuredClone(SC);
  sc.robots[0] = { ...sc.robots[0], planner, task: 'idle', goal: undefined, start: { x: 0, z: 0, yaw: 0 } };
  const sim = new Sim(sc, { seed, record: false }), r = sim.robots[0];
  Object.assign(r, pose(at), { v: 0, w: 0 });
  run(sim, 3);
  return { sim, r };
}
const run = (sim, s, each) => { for (let i = 0, n = Math.round(s / DT); i < n; i++) { sim.step(DT); if (each?.()) return true; } return false; };
// External robot driven by hand: along a planned path at 0.8 m/s (as Nav2 would), then turned to yaw.
function drive(sim, r, to, each) {
  const p = sim.pathFor(r, to.x, to.z, r.lv ?? 0, r.r + 0.08);
  for (const [x, z] of p) {
    for (;;) {
      const dx = x - r.x, dz = z - r.z, d = hyp(dx, dz);
      if (d < 0.05) break;
      const s = Math.min(d, 0.8 * DT); r.yaw = Math.atan2(dx, dz); r.x += dx / d * s; r.z += dz / d * s;
      sim.step(DT); each?.();
    }
  }
  if (to.yaw != null) r.yaw = to.yaw;
}
const say = (sim, r, text) => sim.say(r, text, { source: 'ros' });
const cmd = (sim, c, data) => sim.talk.command(c, typeof data === 'string' ? data : JSON.stringify(data), 'ros');
const roomOf = (sim, a) => sim.roomAt(a.x, a.z, a.lv ?? 0);

// ---------- checks: each gets a seed and returns a list of problems (empty: passed) ----------
const CHECKS = {
  // The reported case: r1 asks at room_1, gets no answer and drives to room_3, where it asks again. The first
  // conversation must have ended on the way, nobody from room_1 may answer at room_3, and an answer goes to the new one.
  moved_on(seed) {
    const bad = [], { sim, r } = make(seed);
    const c1 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'ros' });
    if (c1.error) return [`start at room_1: ${c1.error}`];
    const p1 = c1.human, room1 = roomOf(sim, p1);
    say(sim, r, 'Can you help me with the opening of the R2 door?');
    run(sim, 12);
    if (c1.phase !== 'asking') bad.push(`c1 should still be asking after 12 s without an answer, is ${c1.phase}`);
    let endedAt = null;
    drive(sim, r, pose('room_3'), () => { if (endedAt == null && c1.phase === 'ended') endedAt = hyp(r.x - pose('room_1').x, r.z - pose('room_1').z); });
    if (c1.phase !== 'ended') bad.push(`c1 (${p1.id}) still ${c1.phase} after r1 drove to room_3`);
    else if (c1.outcome !== 'aborted' || !/left the room|moved away/.test(c1.reason)) bad.push(`c1 ended as ${c1.outcome} (${c1.reason})`);
    if (p1.talk) bad.push(`${p1.id} still in ${p1.talk.id}`);
    const c2 = cmd(sim, 'start', 'r1 nearest');
    if (c2.error) return [...bad, `start at room_3: ${c2.error}`];
    say(sim, r, 'Can you help me with the opening of the corridor door?');
    if (c2.human === p1) bad.push(`${p1.id} from room_1 answers at room_3`);
    if (roomOf(sim, c2.human) === room1) bad.push(`${c2.human.id} is in room_1's room`);
    if (roomOf(sim, c2.human) !== sim.helpRoom(r)) bad.push(`${c2.human.id} is not in the room r1 asks in`);
    const late = cmd(sim, 'response', `${p1.id} accept`);
    if (!late.error) bad.push(`a late answer from ${p1.id} was taken`);
    const ans = cmd(sim, 'response', 'accept');
    if (ans !== c2) bad.push(`"accept" went to ${ans.id ?? ans.error}, not c2`);
    if (endedAt != null && endedAt > 6) bad.push(`c1 ended only ${endedAt.toFixed(1)} m from room_1`);
    return bad;
  },

  // Same trip with the person deciding by themselves (the scenario's default, as with AURA's plain "r1 nearest"):
  // whatever they decided, the conversation is over once r1 has left, and they stay where they were.
  moved_on_random(seed) {
    const bad = [], { sim, r } = make(seed);
    const c1 = cmd(sim, 'start', 'r1 nearest');
    if (c1.error) return [`start: ${c1.error}`];
    const p1 = c1.human, seat = [p1.x, p1.z];
    say(sim, r, 'Can you help me with the opening of the R2 door?');
    run(sim, 8);
    drive(sim, r, pose('room_3'));
    run(sim, 3);
    if (c1.phase !== 'ended' || c1.outcome === 'completed') bad.push(`c1 is ${c1.phase} ${c1.outcome ?? ''} (decision ${c1.decision}) after r1 left`);
    if (p1.talk) bad.push(`${p1.id} still in ${p1.talk.id}`);
    if (hyp(p1.x - seat[0], p1.z - seat[1]) > 1) bad.push(`${p1.id} moved ${hyp(p1.x - seat[0], p1.z - seat[1]).toFixed(1)} m`);
    const c2 = cmd(sim, 'start', 'r1 nearest');
    if (c2.error) bad.push(`start at room_3: ${c2.error}`); else if (c2.human === p1) bad.push(`${p1.id} answers at room_3`);
    return bad;
  },

  // A person who said yes and walks over to r1 while it drives away stops going after it and carries on with their own
  // task (a walker who reaches it first talks with it until they are too far apart, the rule of the talking phase).
  walker_left_behind(seed) {
    const bad = [], { sim, r } = make(seed, 'external', 'room_3');
    const c1 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'accept' });
    if (c1.error) return [`start: ${c1.error}`];
    const p1 = c1.human;
    say(sim, r, 'Excuse me, could you help me?');
    run(sim, 10, () => c1.phase === 'joining');
    if (c1.phase !== 'joining') return [`c1 did not reach joining (${c1.phase})`];
    const far = { x: r.x - 14, z: r.z, yaw: -Math.PI / 2 };
    drive(sim, r, far);
    run(sim, 3);
    if (c1.phase !== 'ended') bad.push(`c1 still ${c1.phase} (mover ${c1.mover}) with r1 ${hyp(r.x - p1.x, r.z - p1.z).toFixed(1)} m away`);
    else if (c1.outcome !== 'aborted') bad.push(`c1 ended as ${c1.outcome} (${c1.reason})`);
    // back to their own task: not in a conversation, and not heading for the robot
    run(sim, 2);
    if (p1.talk) bad.push(`${p1.id} still in ${p1.talk.id}`);
    if (p1.goal && hyp(p1.goal[0] - r.x, p1.goal[1] - r.z) < 2) bad.push(`${p1.id} still heads for r1`);
    return bad;
  },

  // r1 asks again from where it is: the earlier conversation ends and the new one starts (no "already in a
  // conversation" error, no two conversations for one robot).
  reask(seed) {
    const bad = [], { sim, r } = make(seed);
    const c1 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'ros' });
    if (c1.error) return [`start: ${c1.error}`];
    say(sim, r, 'Can you help me?');
    run(sim, 5);
    const c2 = cmd(sim, 'start', 'r1 nearest');
    if (c2.error) return [`second start: ${c2.error}`];
    if (c1.phase !== 'ended' || c1.outcome !== 'ended') bad.push(`c1 is ${c1.phase} ${c1.outcome ?? ''}`);
    if (sim.talk.list.filter(I => I.robot === r).length !== 1) bad.push(`r1 is in ${sim.talk.list.filter(I => I.robot === r).length} conversations`);
    if (r.talk !== c2) bad.push('r1.talk is not the new conversation');
    if (roomOf(sim, c2.human) !== sim.helpRoom(r)) bad.push(`${c2.human.id} is not in R2`);
    return bad;
  },

  // r1 that stays at the door is not cut off: it turns around while the person thinks (still within 2.5 m of the
  // door), the answer comes after 15 s, and the conversation goes on.
  stays(seed) {
    const bad = [], { sim, r } = make(seed);
    const c1 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'ros' });
    if (c1.error) return [`start: ${c1.error}`];
    say(sim, r, 'Can you help me with the opening of the R2 door?');
    run(sim, 5);
    for (let i = 0; i < 60; i++) { r.yaw += Math.PI / 60; sim.step(DT); }
    run(sim, 8);
    const ans = cmd(sim, 'response', 'accept');
    if (ans !== c1) bad.push(`the answer was refused: ${ans.error ?? ans.id}`);
    run(sim, 3);
    if (c1.phase === 'ended') bad.push(`c1 ended (${c1.outcome}: ${c1.reason})`);
    return bad;
  },

  // A person who walks over to a robot that waits for them gets there and they talk.
  walker_joins(seed) {
    const bad = [], { sim, r } = make(seed, 'external', 'room_3');
    const c1 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'accept' });
    if (c1.error) return [`start: ${c1.error}`];
    say(sim, r, 'Excuse me, could you help me?');
    run(sim, 45, () => c1.phase === 'talking' || c1.phase === 'ended');
    if (c1.mover === 'human' && c1.phase !== 'talking') bad.push(`c1 is ${c1.phase} ${c1.outcome ?? ''} (${c1.reason ?? ''}) instead of talking`);
    if (c1.phase === 'ended' && /left|moved away/.test(c1.reason)) bad.push(`c1 aborted although r1 stayed: ${c1.reason}`);
    return bad;
  },

  // A person named explicitly (not by room) in the same corridor: r1 drives 12 m away along it, the conversation ends.
  named_moved_away(seed) {
    const bad = [], { sim, r } = make(seed, 'external', 'room_3');
    const h = sim.humans.filter(x => x.active && !x.seat && !x.talk && roomOf(sim, x) === roomOf(sim, r) && hyp(x.x - r.x, x.z - r.z) < 6)
      .sort((a, b) => hyp(a.x - r.x, a.z - r.z) - hyp(b.x - r.x, b.z - r.z))[0] || sim.humans.find(x => x.id === 'round_table-1');
    const c1 = cmd(sim, 'start', { robot: 'r1', human: h.id, respond: 'ros' });
    if (c1.error) return [`start: ${c1.error}`];
    say(sim, r, 'Hello, could you help me?');
    run(sim, 1);
    drive(sim, r, { x: r.x + 12, z: r.z + 0.3 });
    run(sim, 3);
    if (c1.phase !== 'ended') bad.push(`c1 with ${h.id} still ${c1.phase}, ${hyp(r.x - h.x, r.z - h.z).toFixed(1)} m apart`);
    else if (c1.outcome !== 'aborted') bad.push(`c1 ended as ${c1.outcome} (${c1.reason})`);
    return bad;
  },

  // A robot on a built-in planner keeps a goal sent while it asks for after the conversation; AURA ending the
  // conversation without help (/interaction/end r1) releases it and it sets off; at room_3 nobody from room_1 answers.
  builtin_end(seed) {
    const bad = [], { sim, r } = make(seed, 'social_force');
    const c1 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'ros' });
    if (c1.error) return [`start: ${c1.error}`];
    const p1 = c1.human, g = pose('room_3');
    say(sim, r, 'Can you help me with the opening of the R2 door?');
    run(sim, 5);
    sim.setRobotGoal('r1', g.x, g.z);
    run(sim, 3);
    if (r.talk !== c1 || !r.talkNav?.goal || hyp(r.talkNav.goal[0] - g.x, r.talkNav.goal[1] - g.z) > 0.5) bad.push('the goal was not kept for after the conversation');
    const e = cmd(sim, 'end', 'r1');
    if (e.error) bad.push(`end: ${e.error}`);
    const at = [r.x, r.z];
    run(sim, 20, () => hyp(r.x - at[0], r.z - at[1]) > 2);
    if (r.talk || hyp(r.goal[0] - g.x, r.goal[1] - g.z) > 0.5 || hyp(r.x - at[0], r.z - at[1]) <= 2) bad.push('r1 did not set off for room_3 after the conversation ended');
    // (getting through the people at the round table is the planner's business, not this check's)
    if (run(sim, 40, () => r.done) !== true) Object.assign(r, g, { v: 0, w: 0 });
    run(sim, 1);
    const c2 = cmd(sim, 'start', 'r1 nearest');
    if (c2.error) bad.push(`start at room_3: ${c2.error}`); else if (c2.human === p1) bad.push(`${p1.id} answers at room_3`);
    return bad;
  },

  // After a yes at room_3 and /interaction/end, the helper task goes to room_3's person; the person r1 asked at
  // room_1 does nothing.
  task_goes_to_new_person(seed) {
    const bad = [], { sim, r } = make(seed);
    const c1 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'ros' });
    if (c1.error) return [`start: ${c1.error}`];
    const p1 = c1.human;
    say(sim, r, 'Can you help me with the opening of the R2 door?');
    run(sim, 10);
    drive(sim, r, pose('room_3'));
    const c2 = cmd(sim, 'start', { robot: 'r1', human: 'nearest', respond: 'ros' });
    if (c2.error) return [`start at room_3: ${c2.error}`];
    say(sim, r, 'Can you help me with the opening of the corridor door?');
    run(sim, 4);
    if (cmd(sim, 'response', 'accept') !== c2) bad.push('accept did not go to c2');
    run(sim, 2);
    cmd(sim, 'end', 'r1');
    run(sim, 1);
    const p2 = c2.human, res = sim.holdDoor({ door: 'corridor_door', open: 'full', human: p2.id, robot: 'r1', release: 'leave', follow: true });
    if (res.error) bad.push(`holdDoor for ${p2.id}: ${res.error}`);
    run(sim, 2);
    if (p1.holdDoor || p1.follow || p1.talk) bad.push(`${p1.id} from room_1 is busy (${p1.holdDoor ? 'holding a door' : p1.follow ? 'following' : 'talking'})`);
    if (!p2.holdDoor) bad.push(`${p2.id} is not holding the door`);
    return bad;
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(CHECKS)) {
  if (only.length && !only.includes(name)) continue;
  const found = [];
  for (let seed = 1; seed <= SEEDS; seed++) for (const p of fn(seed)) found.push(`seed ${seed}: ${p}`);
  failed += found.length > 0;
  console.log(`${found.length ? '✗' : '✓'} ${name.padEnd(24)} ${SEEDS} seeds${found.length ? `, ${found.length} problems:` : ''}`);
  for (const f of found.slice(0, 10)) console.log('    ' + f);
}
process.exit(failed ? 1 : 0);
