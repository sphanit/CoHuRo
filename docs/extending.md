# Extending the code

The simulator is made of plain JavaScript modules with no build step. Hence, you edit a file and reload the page. In the table below, `js/` is in `ros2_ws/src/cohuro_bridge/web/` (the page), and `cohuro_bridge/` is in `ros2_ws/src/cohuro_bridge/` (the ROS package). Further, `tools/` and `docs/` are in the repository's root folder.

## Where things are

| File | Role |
|---|---|
| `js/sim.js` | It is the simulation core. It holds the walkable grid of each floor and A*, people (social force, tasks), robots (planners, tasks, elevators), doors, events, metrics, the simple lidar fallback and speech lines. It also runs without a browser (in Node). |
| `js/sensors.js` | It defines the sensors with their types, known models, detection in URDFs and mounts. It also has the hub that runs them at their rates, and the ray caster on which lidars fall back where nothing is rendered. It runs without a browser too. In the page, lidars and cameras are rendered by `render.js` (`lidarScan`, `captureCamera`). |
| `js/interact.js` | It runs the conversations. It handles their phases and answers, who walks to whom, dialogues, conversations that start by themselves, and the `/interaction/start`, `response` and `end` commands (`Interactions.command`). It runs without a browser too. |
| `js/speech.js` | It decides where speech goes. Lines go to ROS and to text to speech (in the bridge, in the page's server or in the browser), and speech from ROS goes onto its robot or person. |
| `js/voice.js` | It plays speech through the speakers (Web Audio) and falls back on the browser's voices. |
| `js/env.js` | It has the environment presets, obstacle types, custom layouts (`walk`), floors, stairs, elevators and the seats on furniture (`buildEnv`, `OBSTACLE_TYPES`, `seatSpots`). |
| `js/scenarios.js` | It holds the built-in scenario library. |
| `js/render.js` | It is the three.js renderer. It handles lighting, the animation of people (including stairs and seating), robots, overlays, cameras, floors, the merge of the static world, and the rendered sensors (GPU lidars, camera and depth images). |
| `js/motion.js` | It adds procedural motion, namely the gestures (nods, head shakes) and the fallback idle, walk and run when the clip files are missing. |
| `js/assets.js` | It does the loading shared by the renderer, URDF robots and world meshes (binary fetch, GLB parsing, normals). |
| `js/props.js` | It builds the procedural furniture and the built-in robot models. |
| `js/materials.js` | It makes the procedural PBR materials of floors and walls. |
| `js/urdf.js` | It loads URDF files, expands the xacro subset, detects wheels and stores imported robots. |
| `js/world.js` | It imports world meshes and slices them into an occupancy grid. |
| `js/ros.js` | It is the browser side of the ROS 2 bridge protocol. The WebSocket runs in a worker defined there, so that a busy page can't hold back `/clock` and `/tf`. |
| `js/main.js` | It is the user interface. It covers menus, windows, editors, files, speech bubbles, the Talk window, the Doors and elevators window, and what the page does on `/sim/control`. |
| `cohuro_bridge/bridge_node.py` | It is the ROS 2 bridge with the HTTP and WebSocket servers, every topic, TF and `/map`. |
| `cohuro_bridge/goal_sender.py`, `reactive_controller.py` | They are the Nav2 goal sender and the example controller. |
| `cohuro_bridge/tts.py` | It provides text to speech for scripted lines (engine detection, voices, WAV helpers). The bridge and `serve.py` use it. |
| `cohuro_bridge/browser.py` | It opens the page in a browser on the NVIDIA GPU where there is one. `sim.launch.py` and `serve.py` use it. |
| `tools/chrome_gpu.mjs` | It chooses the GPU of the tools' headless Chrome (`GPU=auto`, `nvidia`, `default`, `swiftshader`). |
| `cohuro_bridge/piper_worker.py` | It is the Piper helper process, which runs with Piper's own Python and keeps the voices loaded. |
| `tools/tts/setup_piper.py` | It installs Piper in its own virtual environment and downloads the voices. |
| `docs/` | It holds this documentation, with one Markdown page per topic. `tools/build_docs.py` builds the in-app pages from it (see [Tools reference](tools.md#toolsbuild_docspy)). |

## Adding a planner

1. Register the planner's name in `PLANNERS` in `js/sim.js`, as follows.

   ```js
   export const PLANNERS = { ..., my_planner: 'My planner' };
   ```

2. Handle the planner at the top of `Sim._plan(r, t, vcap, dt)`. This function receives the robot `r`, a look-ahead point `t = [x, z]` on the global path and the speed cap `vcap`. It returns `[v, w]` in m/s and rad/s, with counter-clockwise turns positive. An example is given below.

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

   Some helpers are useful here. `this.gridOf(r).clear(x, z)` gives the distance to the nearest static obstacle on the robot's floor, and `this.gridOf(r).path(...)` plans a path. Further, `this.scan(r)` is a simple simulated lidar, and `this.chats` and `this.queues` hold the conversation circles and the queues.

3. The planner now appears in the Robots window and in batch comparisons.

To use a policy written in Python (for example a learned one), don't add a planner. Instead, set the robot to `external` and drive it over ROS 2. `reactive_controller.py` in the bridge package serves as a template.

## Adding a human task

Add the task to `HUMAN_TASKS` in `sim.js` and handle it in `Sim._humanTask(h, dt)`. Set `h.desired` (the desired speed), and call `this._setGoal(h, x, z)` when the goal changes. The social force model then does the walking. If the task needs settings, add them to `panePeople()` in `main.js`.

## Adding an obstacle type

Add a footprint to `OBSTACLE_TYPES` in `env.js`, either `shape: 'circle'` with `r` or `'box'` with `w` and `d`. Then add a `case` that builds its 3D model in `makeObstacle()` in `props.js`. The new type appears in the palette of the World window automatically.

## Adding an environment preset

Add an entry to `ENV_PRESETS` and a branch in `buildEnv()` in `env.js`. This branch sets `walk` (the walkable rectangles, as in [a custom layout](worlds.md#the-walkable-area-walk)), `obstacles` and `dressing` (the decoration drawn by `render.js`). For one-off places, a custom layout in `worlds/index.json` is simpler and needs no code.

## Adding a built-in robot model

For a model drawn in code, add a footprint and a speed to `ROBOT_TYPES` in `sim.js` and a branch in `makeRobot()` in `props.js`. For a model that exists as a URDF, use the robot library instead (see [URDF robots](urdf-robots.md)).

## Running the simulation headless

`sim.js` has no browser dependencies, so experiments can run in Node as in the following example.

```js
import { runHeadless } from './js/sim.js';
import { SCENARIOS } from './js/scenarios.js';
const sc = SCENARIOS.find(s => s.key === 'crossing');
for (let seed = 1; seed <= 20; seed++) console.log(runHeadless(sc, seed));
```

Conversations also run headless, and scripted lines then last their estimated length. `sim.talk.start({ robot: 'r1', human: 'nearest' })` starts a conversation from code, and `sim.talkEvents` and `sim.transcript` record what happened.

## Checking scenarios

`tools/check_sim.mjs` runs scenarios headless over several seeds and reports what looks wrong in the simulation itself. It looks for people who jump, vanish or respawn close to a robot, anyone inside a wall, robots stuck for 20 s, and robots that never reach their goal. Run it after changing `sim.js`, a planner or a scenario.

```bash
node tools/check_sim.mjs                      # every scenario, 5 seeds each (a few minutes)
node tools/check_sim.mjs doorway inria_c104   # these scenarios
SEEDS=20 node tools/check_sim.mjs doorway     # more seeds
MAXT=60 node tools/check_sim.mjs              # at most 60 simulated seconds a trial (default 240)
```

It needs only Node (18 or newer), and it exits with status 1 when it reports anything.

## Checking conversations

`tools/check_talk.mjs` checks conversations that are started and answered in the way a task planner does over ROS (`/interaction/start`, `/response`, `/end`, `/door/hold`). It runs headless in the INRIA building. In the checks, the robot asks at one room and drives to another, and each check fails when a conversation outlives the robot's request.

| Check | What must hold |
|---|---|
| `moved_on` | Nobody answers at the first room, and the robot drives on. The conversation must end on the way. At the next room, someone from that room answers, and an answer goes to the new conversation. A late answer from the first person is refused. |
| `moved_on_random` | The same happens while the person decides by themselves. Whatever they decided, they stay where they were. |
| `walker_left_behind` | A person who said yes and walks over while the robot drives off stops going after it. |
| `reask` | Asking again from the same place replaces the earlier conversation. |
| `stays` | A robot that stays at the door keeps its conversation, even when it turns round. |
| `walker_joins` | A person who walks over to a waiting robot gets there, and they talk. |
| `named_moved_away` | The person is named by id, and the robot drives 12 m away. The conversation must end. |
| `builtin_end` | A robot on a built-in planner keeps a goal sent while it asks, and sets off when the conversation is ended. Nobody from the first room answers at the next room. |
| `task_goes_to_new_person` | After a yes at the second room, the person asked there holds the door, and the first person does nothing. |

```bash
node tools/check_talk.mjs                     # every check, 5 seeds each (about a minute)
node tools/check_talk.mjs moved_on reask      # these checks
SEEDS=20 node tools/check_talk.mjs            # more seeds
```

Run it after changing `interact.js`, rooms, or helping in `sim.js`. Like `check_sim.mjs`, it needs only Node, and it exits with status 1 when a check fails.

## Checking animations

`tools/check_animation.mjs` loads every built-in scenario in headless Chrome, runs it, pauses it and checks the head and neck of each person. Nothing may keep moving while the scenario is paused or after a trial ends, heads must stay within 80° of the body, and no bone rotation may be invalid. It then restarts each scenario while paused, as the play button does after a trial ends, and checks that the time of every animation clip is a number. Run it after changing `render.js`, the characters or the animations.

```bash
node tools/check_animation.mjs                   # all scenarios
node tools/check_animation.mjs doorway           # one scenario
GPU=swiftshader node tools/check_animation.mjs   # software WebGL, about 6 minutes for all scenarios
```

It renders on the NVIDIA GPU when there is one, and otherwise with software WebGL, so that it also runs on computers without a GPU. The variable `GPU` chooses (see [The GPU of the tools' Chrome](tools.md#the-gpu-of-the-tools-chrome)).

It needs Node 22 or newer and Google Chrome or Chromium. Set `CHROME=/path/to/chrome` if Chrome isn't found. It exits with status 1 when a check fails.
