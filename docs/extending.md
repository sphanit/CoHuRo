# Extending the code

The simulator is plain JavaScript modules with no build step. Edit a file, reload the page. In the table, `js/` is in `ros2_ws/src/cohuro_bridge/web/` (the page), `cohuro_bridge/` in `ros2_ws/src/cohuro_bridge/` (the ROS package), and `tools/` and `docs/` in the repository's root folder.

## Where things are

| File | Role |
|---|---|
| `js/sim.js` | Simulation core: the walkable grid of each floor and A*, people (social force, tasks), robots (planners, tasks, elevators), doors, events, metrics, the simple lidar fallback, speech lines. Runs without a browser too (Node). |
| `js/sensors.js` | Sensors: types, known models, detection in URDFs, mounts, the hub that runs them at their rates, and the ray caster lidars fall back on where nothing is rendered. Runs without a browser too. In the page, lidars and cameras are rendered by `render.js` (`lidarScan`, `captureCamera`). |
| `js/interact.js` | Conversations: phases, answers, who walks to whom, dialogues, conversations that start by themselves, and the `/interaction/start`, `response` and `end` commands (`Interactions.command`). Runs without a browser too. |
| `js/speech.js` | Where speech goes: lines to ROS and to text to speech (bridge, the page's server, or the browser), speech from ROS onto its robot or person |
| `js/voice.js` | Speech playback through the speakers (Web Audio) and the browser-voice fallback |
| `js/env.js` | Environment presets, obstacle types, custom layouts (`walk`), floors, stairs, elevators, seats on furniture (`buildEnv`, `OBSTACLE_TYPES`, `seatSpots`) |
| `js/scenarios.js` | Built-in scenario library |
| `js/render.js` | three.js renderer: lighting, people animation (including stairs and seating), robots, overlays, cameras, floors and the static-world merge, and the rendered sensors (GPU lidars, camera and depth images) |
| `js/motion.js` | Procedural motion: the gestures (nods, head shakes) and the fallback idle, walk and run when the clip files are missing |
| `js/assets.js` | Loading shared by the renderer, URDF robots and world meshes (binary fetch, GLB parsing, normals) |
| `js/props.js` | Procedural furniture and built-in robot models |
| `js/materials.js` | Procedural PBR floor and wall materials |
| `js/urdf.js` | URDF loading, xacro subset, wheel detection, imported robot storage |
| `js/world.js` | World mesh import and occupancy slicing |
| `js/ros.js` | ROS 2 bridge protocol (browser side). The WebSocket runs in a worker defined there, so a busy page can't hold back `/clock` and `/tf` |
| `js/main.js` | User interface: menus, windows, editors, files, speech bubbles, the Talk window, the Doors and elevators window, and what the page does on `/sim/control` |
| `cohuro_bridge/bridge_node.py` | The ROS 2 bridge: HTTP and WebSocket servers, every topic, TF, `/map` |
| `cohuro_bridge/goal_sender.py`, `reactive_controller.py` | The Nav2 goal sender and the example controller |
| `cohuro_bridge/tts.py` | Text to speech for scripted lines (engine detection, voices, WAV helpers); used by the bridge and `serve.py` |
| `cohuro_bridge/piper_worker.py` | The Piper helper process, run with Piper's own Python; keeps voices loaded |
| `tools/tts/setup_piper.py` | Installs Piper in its own virtual environment and downloads voices |
| `docs/` | This documentation, one Markdown page per topic; `tools/build_docs.py` builds the in-app pages from it (see [Tools reference](tools.md#toolsbuild_docspy)) |

## Adding a planner

1. Register its name in `PLANNERS` in `js/sim.js`:

   ```js
   export const PLANNERS = { ..., my_planner: 'My planner' };
   ```

2. Handle it at the top of `Sim._plan(r, t, vcap, dt)`. It receives the robot `r`, a look-ahead point `t = [x, z]` on the global path and the speed cap `vcap`, and returns `[v, w]` (m/s, rad/s, counter-clockwise positive):

   ```js
   if (r.planner === 'my_planner') {
     const heading = Math.atan2(t[0] - r.x, t[1] - r.z);
     const err = wrap(heading - r.yaw);
     let v = vcap * Math.max(0, Math.cos(err));
     for (const h of this.humans) {                       // people: h.x, h.z, h.vx, h.vz, h.r
       const d = Math.hypot(h.x - r.x, h.z - r.z) - h.r - r.r;
       if (d < 0.8) v = Math.min(v, 0.2 * d);
     }
     return [v, clamp(2 * err, -r.wmax, r.wmax)];
   }
   ```

   Useful helpers: `this.gridOf(r).clear(x, z)` (distance to the nearest static obstacle on the robot's floor), `this.gridOf(r).path(...)`, `this.scan(r)` (a simple simulated lidar), `this.chats` and `this.queues`.

3. It now appears in the Robots window and in batch comparisons.

To use a policy written in Python (for example a learned one), don't add a planner. Set the robot to `external` and drive it over ROS 2; `reactive_controller.py` in the bridge package is a template.

## Adding a human task

Add it to `HUMAN_TASKS` in `sim.js` and handle it in `Sim._humanTask(h, dt)`. Set `h.desired` (desired speed) and call `this._setGoal(h, x, z)` when the goal changes; the social force model does the walking. Add its settings to `panePeople()` in `main.js` if it needs any.

## Adding an obstacle type

Add a footprint to `OBSTACLE_TYPES` in `env.js` (`shape: 'circle'` with `r`, or `'box'` with `w` and `d`). Then add a `case` that builds its 3D model in `makeObstacle()` in `props.js`. It appears in the World window's palette automatically.

## Adding an environment preset

Add an entry to `ENV_PRESETS` and a branch in `buildEnv()` in `env.js` that sets `walk` (the walkable rectangles, as in [a custom layout](worlds.md#the-walkable-area-walk)), `obstacles` and `dressing` (decoration drawn by `render.js`). For one-off places, a custom layout in `worlds/index.json` is simpler and needs no code.

## Adding a built-in robot model

For a model drawn in code, add a footprint and speed to `ROBOT_TYPES` in `sim.js` and a branch in `makeRobot()` in `props.js`. For a model that exists as URDF, use the robot library instead (see [URDF robots](urdf-robots.md)).

## Running the simulation headless

`sim.js` has no browser dependencies, so experiments can run in Node:

```js
import { runHeadless } from './js/sim.js';
import { SCENARIOS } from './js/scenarios.js';
const sc = SCENARIOS.find(s => s.key === 'crossing');
for (let seed = 1; seed <= 20; seed++) console.log(runHeadless(sc, seed));
```

Conversations run headless too: scripted lines then last their estimated length. `sim.talk.start({ robot: 'r1', human: 'nearest' })` starts one from code, `sim.talkEvents` and `sim.transcript` record what happened.

## Checking scenarios

`tools/check_sim.mjs` runs scenarios headless over several seeds and reports what looks wrong in the simulation itself: people who jump, vanish or respawn close to a robot, anyone inside a wall, robots stuck for 20 s, and robots that never reach their goal. Run it after changing `sim.js`, a planner or a scenario:

```bash
node tools/check_sim.mjs                      # every scenario, 5 seeds each (a few minutes)
node tools/check_sim.mjs doorway inria_c104   # these scenarios
SEEDS=20 node tools/check_sim.mjs doorway     # more seeds
```

It needs only Node (18 or newer) and exits with status 1 when it reports anything.

## Checking conversations

`tools/check_talk.mjs` checks conversations started and answered the way a task planner does over ROS (`/interaction/start`, `/response`, `/end`, `/door/hold`), headless in the INRIA building. The robot asks at one room and drives to another, and each check fails when a conversation outlives the robot's request:

| Check | What must hold |
|---|---|
| `moved_on` | No answer at the first room, the robot drives on: the conversation ends on the way; at the next room someone there answers, an answer goes to the new conversation, a late answer from the first person is refused |
| `moved_on_random` | The same with the person deciding by themselves: whatever they decided, they stay where they were |
| `walker_left_behind` | A person who said yes and walks over while the robot drives off stops going after it |
| `reask` | Asking again from the same place replaces the earlier conversation |
| `stays` | A robot that stays at the door, even turning round, keeps its conversation |
| `walker_joins` | A person walking over to a waiting robot gets there and they talk |
| `named_moved_away` | A person named by id: the robot drives 12 m away, the conversation ends |
| `builtin_end` | A robot on a built-in planner keeps a goal sent while asking, sets off when the conversation is ended, and nobody from the first room answers at the next |
| `task_goes_to_new_person` | After a yes at the second room, the person asked there holds the door and the first one does nothing |

```bash
node tools/check_talk.mjs                     # every check, 5 seeds each (about a minute)
node tools/check_talk.mjs moved_on reask      # these checks
SEEDS=20 node tools/check_talk.mjs            # more seeds
```

Run it after changing `interact.js`, rooms or helping in `sim.js`. Like `check_sim.mjs`, it needs only Node and exits with status 1 when a check fails.

## Checking animations

`tools/check_animation.mjs` loads every built-in scenario in headless Chrome, runs it, pauses it, and checks each person's head and neck: nothing may keep moving while paused or after a trial ends, heads stay within 80° of the body, and no bone rotation may be invalid. It then restarts each scenario while paused, as the play button does after a trial ends, and checks that every animation clip's time is a number. Run it after changing `render.js`, characters or animations:

```bash
node tools/check_animation.mjs               # all scenarios, about 6 minutes
node tools/check_animation.mjs doorway       # one scenario
GPU=default node tools/check_animation.mjs   # on the GPU: all scenarios in about 3 minutes
```

It renders with software WebGL unless `GPU` is set, so it runs on computers without a GPU. `GPU=default` uses the browser's GPU and `GPU=nvidia` the NVIDIA GPU of a Linux laptop with two.

It needs Node 22 or newer and Google Chrome or Chromium (set `CHROME=/path/to/chrome` if it isn't found), and exits with status 1 when a check fails.
