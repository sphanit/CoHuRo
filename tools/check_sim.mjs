// Runs scenarios headless over several seeds and reports what looks wrong in the simulation itself:
//   jump      someone moved more than 0.4 m in one step without a respawn (a flow or loop), the stairs or an elevator
//   respawn   people who vanish and reappear (flow, then: loop / despawn) within 4 m of a robot, where it shows
//   in wall   someone more than 15 cm inside a wall or piece of furniture
//   stuck     a robot standing still for 20 s while it has somewhere to go (not talking, waiting for an elevator or
//             at a closed door, or following someone)
//   no goal   a goto / guide robot that never reaches its goal
//
//   node tools/check_sim.mjs                     # every scenario, 5 seeds each
//   node tools/check_sim.mjs doorway inria_c104  # these scenarios
//   SEEDS=20 node tools/check_sim.mjs doorway    # more seeds
//
// Exits with status 1 when anything is reported. Needs Node 18 or newer; no browser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'ros2_ws', 'src', 'cohuro_bridge', 'web');
const { Sim, DT } = await import(path.join(WEB, 'js', 'sim.js'));
const { SCENARIOS } = await import(path.join(WEB, 'js', 'scenarios.js'));
for (const f of JSON.parse(fs.readFileSync(path.join(WEB, 'scenarios', 'index.json'), 'utf8'))) {
  const sc = JSON.parse(fs.readFileSync(path.join(WEB, 'scenarios', f), 'utf8'));
  SCENARIOS.push({ key: f.replace(/\.json$/, ''), ...sc });
}
const keys = process.argv.slice(2), SEEDS = +(process.env.SEEDS || 5), MAXT = +(process.env.MAXT || 240);
const list = SCENARIOS.filter(s => !keys.length || keys.includes(s.key));
if (keys.length && list.length < keys.length) console.error('Unknown scenario among:', keys.join(' '));
const hyp = Math.hypot;
let problems = 0;

for (const sc of list) {
  const found = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    const sim = new Sim(sc, { seed, record: false }), T = Math.min(sc.duration || 90, MAXT);
    const prev = new Map(), still = new Map(), seen = new Set();
    const once = (k, msg) => { if (!seen.has(k)) { seen.add(k); found.push(`seed ${seed} t=${sim.t.toFixed(0)}s ${msg}`); } };
    const onStairs = a => sim.env.stairs.some(s => a.x >= s.rect[0] - 0.4 && a.x <= s.rect[2] + 0.4 && a.z >= s.rect[1] - 0.4 && a.z <= s.rect[3] + 0.4);
    // people who respawn by design: a flow, or a goto that loops
    const respawns = a => a.G && (a.G.spec.task === 'flow' || a.G.spec.task === 'goto' && a.G.spec.then === 'loop');
    while (!sim.ended && sim.t < T) {
      sim.step(DT);
      for (const a of [...sim.humans, ...sim.robots]) {
        const p = prev.get(a), active = a.active !== false;
        if (p && p.active && active && !a.lift && !p.lift) {
          const d = hyp(a.x - p.x, a.z - p.z);
          if (d > 0.4) {
            if (respawns(a)) {
              const near = sim.robots.some(r => hyp(r.x - p.x, r.z - p.z) < 4 || hyp(r.x - a.x, r.z - a.z) < 4);
              if (near) once('resp' + a.id, `respawn near a robot: ${a.id} (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) -> (${a.x.toFixed(1)}, ${a.z.toFixed(1)})`);
            } else if (!onStairs(a)) once('jump' + a.id, `jump: ${a.id} ${d.toFixed(2)} m at (${a.x.toFixed(1)}, ${a.z.toFixed(1)})`);
          }
        }
        if (p && p.active && !active && sim.robots.some(r => hyp(r.x - a.x, r.z - a.z) < 4)) once('gone' + a.id, `vanished near a robot: ${a.id} at (${a.x.toFixed(1)}, ${a.z.toFixed(1)})`);
        prev.set(a, { x: a.x, z: a.z, active, lift: !!a.lift });
        if (active && !a.seat && !a.lift && sim.gridOf(a).clear(a.x, a.z) < -0.15) once('wall' + a.id, `in wall: ${a.id} at (${a.x.toFixed(1)}, ${a.z.toFixed(1)})`);
      }
      for (const r of sim.robots) {
        const idle = r.planner === 'external' || r.done || r.talk || r.waitLift || r.doorWait || r.task === 'follow' || r.task === 'idle';
        const s = !idle && Math.abs(r.v) < 0.03 ? (still.get(r) || 0) + DT : 0;
        still.set(r, s);
        if (s > 20) once('stuck' + r.id, `stuck: ${r.id} at (${r.x.toFixed(1)}, ${r.z.toFixed(1)})`);
      }
    }
    for (const r of sim.robots) if ((r.task === 'goto' || r.task === 'guide') && r.planner !== 'external' && !r.m.goals && sim.ended)
      found.push(`seed ${seed} no goal: ${r.id} ended at (${r.x.toFixed(1)}, ${r.z.toFixed(1)})`);
  }
  problems += found.length;
  console.log(`${found.length ? '✗' : '✓'} ${sc.key.padEnd(14)} ${SEEDS} seeds${found.length ? `, ${found.length} found:` : ''}`);
  for (const f of found.slice(0, 12)) console.log('    ' + f);
  if (found.length > 12) console.log(`    … and ${found.length - 12} more`);
}
process.exit(problems ? 1 : 0);
