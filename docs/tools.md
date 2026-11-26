# Tools reference

Every program that comes with the simulator: what it is for, how to run it and its options. Paths are relative to the repository's root folder, except the ROS nodes, which run with `ros2 run cohuro_bridge <name>` after `colcon build` and `source install/setup.bash`.

| Tool | What it does |
|---|---|
| [`serve.py`](#servepy) | Serves the simulator page without ROS |
| [`sim.launch.py`](#simlaunchpy) | Starts the bridge, RViz and the page with ROS 2 |
| [`nav2.launch.py`](#nav2launchpy) | `sim.launch.py` plus a minimal Nav2 stack and `goal_sender` |
| [`bridge`](#bridge-node) | ROS node: connects the page to ROS 2 |
| [`goal_sender`](#goal_sender-node) | ROS node: sends each scenario goal to Nav2 |
| [`reactive_controller`](#reactive_controller-node) | ROS node: an example controller to copy from |
| [`tools/ros/talk_test.py`](#toolsrostalk_testpy) | Tests the conversation topics: a visitor and a robot talk with text and spoken audio, driven from ROS |
| [`tools/tts/setup_piper.py`](#toolsttssetup_piperpy) | Installs Piper text to speech and its voices |
| [`cohuro_bridge/tts.py`](#cohuro_bridgettspy) | Text to speech from the command line, and an engine check |
| [`cohuro_bridge/piper_worker.py`](#cohuro_bridgepiper_workerpy) | Piper helper process (started for you) |
| [`tools/people/build_people.sh`](#toolspeoplebuild_peoplesh) | Rebuilds the characters and their clips |
| [`tools/people/blender_people.py`](#toolspeopleblender_peoplepy) | Generates the characters in Blender (run by `build_people.sh`) |
| [`tools/people/fit_skeleton.py`](#toolspeoplefit_skeletonpy) | Moves a character onto the animation skeleton |
| [`tools/people/trim_ual.py`](#toolspeopletrim_ualpy) | Cuts the skeleton and clips out of the animation library |
| [`tools/people/make_clips.py`](#toolspeoplemake_clipspy) | Builds the project's own standing, talking, jogging and running clips |
| [`tools/check_sim.mjs`](extending.md#checking-scenarios) | Checks every scenario headless for jumps, people in walls, stuck robots and unreached goals |
| [`tools/check_talk.mjs`](extending.md#checking-conversations) | Checks that conversations started over ROS end when the robot moves on, and that only the room it asks in answers |
| [`tools/check_animation.mjs`](extending.md#checking-animations) | Checks people's heads, bones and animation clips in every scenario, also after a restart |
| [`tools/bench_render.mjs`](#toolsbench_rendermjs) | Measures frame times, draw calls and the GPU used |
| [`tools/bench_sensors.mjs`](#toolsbench_sensorsmjs) | Measures whether the computer keeps up with a robot's sensors over ROS 2 |
| [`tools/ros/count_topics.py`](#toolsroscount_topicspy) | Counts the sensor messages arriving on ROS 2 topics |
| [`tools/build_docs.py`](#toolsbuild_docspy) | Builds the in-app documentation from the pages in `docs/` |
| [`tools/docs_screenshots.mjs`](#toolsdocs_screenshotsmjs) | Retakes the screenshots used in this guide and the README |

## Running the simulator

### `serve.py`

Serves the simulator page on this computer, with no ROS needed, and opens it in the browser. Scripted dialogue is spoken with a text-to-speech engine on this machine if it has one (Piper or espeak-ng), else with the browser's voices.

```bash
python3 serve.py          # http://localhost:8080
python3 serve.py 8081     # another port
```

It needs Python 3.7 or newer and nothing else. It listens only on this computer (127.0.0.1 and ::1). Besides the page, it answers `GET /tts` (which engine there is) and `POST /tts` (`{"text", "voice"}` → WAV) for the page.

### `sim.launch.py`

```bash
ros2 launch cohuro_bridge sim.launch.py [argument:=value ...]
```

Starts the bridge, RViz and, after 2 s, the simulator page in the default browser. Optionally it also starts the example controller.

| Argument | Default | Meaning |
|---|---|---|
| `ws_port` | `9095` | WebSocket port the page connects to |
| `http_port` | `8080` | Port serving the simulator page |
| `scenario` | `ros_nav2` | Scenario the page opens with |
| `root_robot` | `auto` | Robot on root topics and frames (`auto` = the first robot) |
| `pose_robot` | `auto` | Robot whose pose is on `/robot_pose`: an id, `auto` (the root robot) or `none` |
| `cmd_vel_stamped` | `false` | Expect `geometry_msgs/TwistStamped` on `cmd_vel` |
| `web_root` | (installed page) | Serve the page from another folder, e.g. the source tree while editing |
| `rviz` | `true` | Start RViz with `rviz/cohuro.rviz` |
| `open_browser` | `true` | Open the page with `xdg-open` |
| `controller` | `none` | `reactive` starts `reactive_controller` for the root robot |
| `tts_engine` | `auto` | Text to speech for scripted lines: `auto`, `piper`, `espeak-ng`, `espeak`, `pico2wave`, `festival` or `none` |
| `piper_model` | (none) | Voice model (`.onnx`) for a separately installed `piper` program. Not needed after `setup_piper.py` |
| `audio_rate` | `16000` | Sample rate of raw PCM sent on `audio` topics |
| `human_topics` | `true` | `audio` and `audio_text` topics for every person |

### `nav2.launch.py`

```bash
ros2 launch cohuro_bridge nav2.launch.py [argument:=value ...]
```

Everything `sim.launch.py` starts, plus Nav2's controller, planner, behavior server, BT navigator and lifecycle manager (all with sim time), and `goal_sender`.

| Argument | Default | Meaning |
|---|---|---|
| `params_file` | `config/nav2_params.yaml` | Nav2 parameters. The planner's plugin name is adapted to the ROS distribution for you. |
| `scenario`, `rviz`, `open_browser`, `http_port`, `ws_port` | as in `sim.launch.py` | Passed on to `sim.launch.py` |

## ROS 2 nodes

### `bridge` node

```bash
ros2 run cohuro_bridge bridge --ros-args -p ws_port:=9095 -p http_port:=8080
```

Connects the page to ROS 2. It serves the page over HTTP, talks to it over a WebSocket, and publishes and subscribes to everything listed in [ROS 2](ros2.md) and [Speech and conversation topics](conversations.md#speech-and-conversation-topics). `ros2 node list` also shows `cohuro_bridge_sensors`, the same process publishing images and point clouds. `sim.launch.py` starts it for you; run it by hand to start it without RViz or to set the parameters the launch file doesn't pass on.

| Parameter | Default | Meaning |
|---|---|---|
| `host` | `''` | Address to listen on. Empty means every interface, IPv4 and IPv6. |
| `ws_port` | `9095` | WebSocket port |
| `http_port` | `8080` | HTTP port for the page, `/ros.json` (tells the page the WebSocket port) and `/tts` |
| `web_root` | (installed page) | Folder with the simulator page |
| `root_robot` | `auto` | Robot on root topics and frames |
| `pose_robot` | `auto` | Robot whose pose is on [`/robot_pose`](ros2.md#the-pose-of-one-robot): an id, `auto` (the root robot) or `none`. Can be set while running |
| `cmd_vel_stamped` | `false` | Expect `TwistStamped` on `cmd_vel` |
| `publish_map_odom` | `true` | Publish the `map → odom` transform. Turn it off when a localization node publishes it. |
| `map_frame` | `map` | Frame of `/map`, `map → odom` and goals |
| `tts_engine` | `auto` | As in `sim.launch.py` |
| `piper_model` | (none) | As in `sim.launch.py` |
| `audio_rate` | `16000` | Sample rate of raw 16-bit PCM received on `audio` topics |
| `audio_channels` | `1` | Channels of raw PCM received on `audio` topics |
| `human_topics` | `true` | Speech topics for every person |

### `goal_sender` node

```bash
ros2 run cohuro_bridge goal_sender --ros-args -p use_sim_time:=true
```

Forwards the scenario goal to Nav2. It reads `sim_goal`, which the bridge publishes at every trial start and goal change, and sends it to Nav2 as a `NavigateToPose` action. Before each goal it clears both costmaps. When a new trial starts it cancels the previous trial's goal, and it retries goals Nav2 rejects while it is still starting up. `nav2.launch.py` starts it for you. See [Switching worlds or scenarios while connected](ros2.md#switching-worlds-or-scenarios-while-connected).

| Parameter | Default | Meaning |
|---|---|---|
| `goal_topic` | `sim_goal` | Topic the goal comes in on |
| `action_name` | `navigate_to_pose` | Nav2 action to send it to |
| `settle_time` | `1.0` | Seconds of sim time to wait after a new trial before sending the goal |

### `reactive_controller` node

```bash
ros2 run cohuro_bridge reactive_controller --ros-args -p use_sim_time:=true
ros2 run cohuro_bridge reactive_controller --ros-args -r __ns:=/r2 -p use_sim_time:=true   # for robot r2
```

A deliberately simple controller that drives a robot without Nav2, meant as a template for your own policy (replace `command()`). It reads `odom`, `scan`, `sim_goal` and `goal_pose`, and publishes `cmd_vel`. It steers toward the goal, is pushed away from lidar returns closer than `clearance`, and slows down when something is in front. The robot must use the `external` planner. `sim.launch.py controller:=reactive` starts it for the root robot.

| Parameter | Default | Meaning |
|---|---|---|
| `max_speed` | `0.7` | Top speed (m/s) |
| `clearance` | `1.2` | Distance (m) below which lidar returns push the robot away |

### `tools/ros/talk_test.py`

```bash
ros2 launch cohuro_bridge sim.launch.py scenario:=talk_ros     # first, in another terminal
python3 tools/ros/talk_test.py                                  # visitors-6 calls r1 over
python3 tools/ros/talk_test.py --robot-asks                     # r1 asks, and visitors-6 accepts over ROS
python3 tools/ros/talk_test.py --no-audio                       # text only
```

Tests the ROS 2 conversation topics end to end, in the `talk_ros` scenario:

1. **Starts a conversation** on `/interaction/start`, prints every [conversation event](conversations.md#conversation-events) from `/interaction/state`, and waits until the two are talking. Only people accept or decline in the simulator; a robot always takes part, so with the default the visitor walks over and the robot talks with them.
2. **Sends a short dialogue** (the visitor asks where the information desk is and when it closes), line by line: the text on `/humans/visitors_6/audio_text` or `/audio_text`, then the line spoken by text to speech as a WAV on `/humans/visitors_6/audio` or `/audio`. The page joins each line's audio to its text and plays it.
3. **Checks each line** comes back on `/sim/speech`, and waits the length of its audio before the next one.
4. **Ends the conversation** on `/interaction/end`.

It exits with 0 when every line was confirmed and the conversation ended, and with 1 and the reason otherwise: no bridge, an `error` event, or a timeout.

The speech comes from the simulator's own text to speech ([`tts.py`](#cohuro_bridgettspy): Piper after `setup_piper.py`, else espeak-ng and the others), with a robot voice for the robot and a woman's or man's voice for the visitor. Without any engine it says so and sends text only.

> [!IMPORTANT]
> Run it with ROS sourced (`source /opt/ros/$ROS_DISTRO/setup.bash`) and the same `ROS_DOMAIN_ID` as the bridge. To hear the audio, click once on the page first: browsers only play sound after a click.

| Option | Default | Meaning |
|---|---|---|
| `--human` | `visitors-6` | Person id |
| `--robot` | `r1` | Robot id |
| `--not-root` | off | The robot is not on root topics, so its lines go to `/<robot>/audio_text` |
| `--robot-asks` | off | The robot starts, and the script answers `accept` for the person on `/interaction/response` |
| `--timeout` | `90` | Seconds to wait for the robot to ask, and for the two to come together |
| `--no-audio` | off | Send the lines as text only |
| `--engine` | `auto` | Text-to-speech engine: `auto`, `piper`, `espeak-ng`, `espeak`, `pico2wave` or `festival` |
| `--human-gender` | `f` | The visitor's voice: `f` or `m` |

## Text to speech

### `tools/tts/setup_piper.py`

Installs Piper neural text to speech and downloads its voices. The bridge and `serve.py` use Piper automatically once this has run; restart them afterwards. See [Speech: text, audio and text to speech](conversations.md#speech-text-audio-and-text-to-speech).

```bash
python3 tools/tts/setup_piper.py                                  # standard set: 4 female, 4 male, 2 robot voices
python3 tools/tts/setup_piper.py --set small                      # 1 voice of each kind
python3 tools/tts/setup_piper.py --add en_GB-alba-medium:female   # one more voice (repeatable)
python3 tools/tts/setup_piper.py --home /data/piper               # install somewhere else
```

| Option | Meaning |
|---|---|
| `--set standard\|small` | Which voice set to download (default `standard`) |
| `--add VOICE:ROLE` | An extra voice from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices); ROLE is `female`, `male` or `robot`. Can be given more than once. |
| `--home DIR` | Where to install. Default `$COHURO_PIPER_HOME`, else `~/.local/share/cohuro/piper`. Set `COHURO_PIPER_HOME` for the bridge and `serve.py` too if you change it. |

Piper gets its own virtual environment (`venv/`), so its packages never mix with the Python ROS uses. Voices go to `voices/`, and `voices.json` records which are female, male and robot. Each download is checked for size and checksum, and the script ends by running `tts.py --check`. Running it again only fetches what is missing.

### `cohuro_bridge/tts.py`

The text-to-speech module the bridge and `serve.py` share. It also runs on its own, to test an engine:

```bash
python3 ros2_ws/src/cohuro_bridge/cohuro_bridge/tts.py --check                 # one line per kind of voice
python3 ros2_ws/src/cohuro_bridge/cohuro_bridge/tts.py --engine piper --check  # check one engine
python3 ros2_ws/src/cohuro_bridge/cohuro_bridge/tts.py "Hello there" > hello.wav
```

| Option | Meaning |
|---|---|
| `text` | Line to speak, in a robot voice. The WAV goes to standard output. |
| `--engine NAME` | `auto` (default), `piper`, `espeak-ng`, `espeak`, `pico2wave` or `festival` |
| `--check` | Speak a test line as a robot, a woman, a man, a child and an older man, and print the engine, voice and length of each. The exit status is 1 if any fails. |

### `cohuro_bridge/piper_worker.py`

Runs inside Piper's own virtual environment and keeps up to 16 voices loaded, so lines after the first are quick. `tts.py` starts it on first use (the bridge and `serve.py` start it at launch) and talks to it in JSON lines. You never run it yourself.

## Characters and animations

These rebuild what is already in `web/assets/`. You only need them to change or add characters or clips. See [Characters and animation](characters.md) for what they produce.

### `tools/people/build_people.sh`

```bash
BLENDER=/path/to/blender tools/people/build_people.sh                  # every character
BLENDER=/path/to/blender tools/people/build_people.sh man_suit woman_hero   # only these
UAL=/path/to/UAL1_Standard.glb BLENDER=/path/to/blender tools/people/build_people.sh   # also re-cut the library's clips
```

Runs the whole pipeline:

1. With `UAL` set, `trim_ual.py` cuts the skeleton (`tools/people/ual_skeleton.glb`) and the walk and sit clips (`web/assets/anim/ual.glb`) out of the library.
2. `make_clips.py` builds `web/assets/anim/stand_run.glb`.
3. Blender runs `blender_people.py` on `tools/people/people.json`.
4. `fit_skeleton.py` fits each character onto the skeleton and writes `web/assets/people/<key>.glb`.
5. It writes `web/assets/people/index.json`.

| Variable | Meaning |
|---|---|
| `BLENDER` | Blender 4.2 or newer with the MPFB extension and the MakeHuman system assets installed. Default: `blender` on the path. |
| `UAL` | Optional. The Universal Animation Library's `Unreal-Godot/UAL1_Standard.glb` ([download](https://quaternius.itch.io/universal-animation-library)). |

It also needs Python 3 with numpy. Arguments are character keys from `people.json`; with none, every character is rebuilt.

### `tools/people/blender_people.py`

```bash
blender --background --python tools/people/blender_people.py -- <people.json> <out_dir> [key ...]
```

Generates the characters with MPFB, which is MakeHuman for Blender. It runs the body sliders, then adds skin, eyes, hair, clothes and shoes from MakeHuman's CC0 assets. It rigs each character with MPFB's game-engine skeleton, replaces the materials with PBR ones, bakes detail textures with Cycles, and exports `<out_dir>/<key>.glb`. `build_people.sh` runs it; on its own its output is not yet on the animation skeleton. An entry with `from` takes its sliders and assets from a saved MPFB or MakeHuman character (`saved_character` in this file). The repaint options of `edit` are described at `edit_pixels`.

### `tools/people/fit_skeleton.py`

```bash
python3 tools/people/fit_skeleton.py <character.glb> tools/people/ual_skeleton.glb <out.glb>
```

Moves a character exported by `blender_people.py` onto the animation library's skeleton, so the library's clips play on it. It poses the limbs into the library's T-pose, stands the character on the floor, and rebuilds the skeleton with the library's rest rotations and the character's own bone lengths. Meshes, materials and textures are kept.

### `tools/people/trim_ual.py`

```bash
python3 tools/people/trim_ual.py UAL1_Standard.glb out.glb Clip[=name][:speed],...
python3 tools/people/trim_ual.py UAL1_Standard.glb ual.glb Walk_Loop=walk:0.975,Sitting_Idle_Loop=sit
```

Copies the skeleton and the named clips out of the Universal Animation Library into a small GLB without the mesh. Each entry is the library's clip name, optionally renamed (`=name`) and given its ground speed in m/s (`:speed`, stored in the clip's extras so the page plays it at the right pace). Constant channels are reduced to one key.

### `tools/people/make_clips.py`

```bash
python3 tools/people/make_clips.py tools/people/ual_skeleton.glb ros2_ws/src/cohuro_bridge/web/assets/anim/stand_run.glb
```

Builds the project's own standing, talking, jogging and running clips on the library's skeleton. These are keyed like an animator would, not captured: the feet follow paths on the floor and are reached by inverse kinematics, the hips, spine, head and arms are keyed as angles, and every clip loops exactly. The numbers (stride, lean, arm swing and so on) are at the bottom of the file.

## Measuring

### `tools/bench_render.mjs`

```bash
node tools/bench_render.mjs                        # INRIA, office and station
node tools/bench_render.mjs inria_c104 plaza       # these scenarios
GPU=nvidia node tools/bench_render.mjs             # on the NVIDIA GPU of a laptop with two GPUs (Linux)
QUALITY=high W=1920 H=1080 node tools/bench_render.mjs
```

Loads each scenario in headless Chrome on the GPU, lets it run for a few seconds, then times 120 frames (`FRAMES`): posing everyone (`update`), and drawing with the GPU's work finished (`draw`). It prints the medians, the frame rate they allow, the page's own frame rate (60 at most where the display syncs), and the draw calls and triangles of one frame. The first line names the GPU the browser used. `GPU=swiftshader` measures software WebGL instead. Use it before and after changes to the renderer or to large worlds. It needs Node 22 or newer and Google Chrome or Chromium (`CHROME=/path/to/chrome`).

### `tools/bench_sensors.mjs`

```bash
node tools/bench_sensors.mjs                     # INRIA with Shelfy, lidars subscribed
IMAGES=raw node tools/bench_sensors.mjs          # and the raw colour and depth images (or jpeg, all)
RATE=60 node tools/bench_sensors.mjs             # every sensor at 60 Hz, to overload it
GPU=nvidia SECS=30 node tools/bench_sensors.mjs ros_nav2
THROTTLE=3 node tools/bench_sensors.mjs          # as on a computer with a CPU three times slower
PROFILE=1 node tools/bench_sensors.mjs           # and where the page's main thread spends its time
```

Measures the simulator as ROS 2 uses it. It starts the bridge on free ports, a node that subscribes to the sensor topics as RViz would ([`count_topics.py`](#toolsroscount_topicspy)) and the page in headless Chrome on the GPU, runs the scenario for 15 seconds (`SECS`) and prints:

- the real-time factor and the view's frame rate;
- the rate each topic arrived at, per second of wall-clock time and of simulation time;
- the point clouds and images the link left out, and with images subscribed, how many the page sent;
- how busy the GPU was (NVIDIA only, the whole GPU).

`PROFILE=1` adds the functions the page's main thread spent most time in, in ms per second. `WEB=/path/to/web` measures another copy of the page, for instance one from an earlier commit. The subscriber is reliable, as RViz's image displays are, so every message published is counted. `BEST_EFFORT=1` subscribes best effort instead, as `ros2 topic hz` does: megabyte images are then lost between the bridge and the subscriber (about a quarter of them on one computer), whatever the simulator does. `THROTTLE=3` slows the page's CPU three times (Chrome's CPU throttling), a rough stand-in for a slower computer. `GPU_RAYS=0` resolves lidar rays on the page instead of on the GPU, and `LAZY_BONES=0` recomputes people's bones at every question, both for comparison. `W`, `H`, `QUALITY` and `GPU` are as for `bench_render.mjs`.

Build the workspace and source ROS 2 first (it runs `ros2 run cohuro_bridge bridge`). It uses `ROS_DOMAIN_ID` 77 on this computer only, unless you set one, so it does not disturb a running ROS system. It needs Node 22 or newer and Google Chrome or Chromium.

### `tools/ros/count_topics.py`

```bash
python3 tools/ros/count_topics.py                # LaserScan and PointCloud2 topics
python3 tools/ros/count_topics.py --images raw   # and raw images (jpeg: compressed, all: both)
python3 tools/ros/count_topics.py --images raw --reliable
```

Subscribes, best effort, to every lidar topic and to the camera topics asked for, and prints the number of messages received so far per topic as one line of JSON a second. Subscribing to a camera's images is also what makes the simulator render them. Best effort loses large raw images on the way (20 a second published arrive as about 15), so add `--reliable` to count what is published.

## Documentation

### `tools/build_docs.py`

```bash
python3 tools/build_docs.py
```

Builds the documentation site, the pages under Help → Documentation, from the Markdown pages in `docs/`: `web/docs/index.html` from `docs/README.md`, one `web/docs/<page>.html` per page, and `web/docs/search.js` for the search box. Run it after editing a page. It needs python-markdown (`sudo apt install python3-markdown` or `pip install markdown`); with Pygments installed, code blocks are coloured too. With the ROS launch, run `colcon build` afterwards so the installed copy is updated.

- **Pages and their order** come from `docs/README.md`: its `##` headings are the parts of the guide, and the links to `.md` pages listed under them are its pages, in order. To add a page, write `docs/<page>.md` (starting with a `#` title) and list it there.
- **Every page** gets the sidebar (the parts and pages, and the current page's `##` sections), and links to the previous and next page. The look is in `tools/docs_template.html`.
- **Links** between pages are written as on GitHub, `[text](worlds.md#the-walkable-area-walk)`. The build checks that every one lands on a page and a heading that exist; it lists those that don't and exits with status 1.

The pages are written to read well on GitHub too. The script turns its conventions into the site's styles:

| In the Markdown | On the page |
|---|---|
| `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]` | Coloured callout boxes |
| `![alt](path "caption")` on its own line | A picture with its caption; on the home page the first one is the banner |
| `<p align="center">` with several `<img>` | A gallery, captioned with the alt texts |
| `<kbd>Space</kbd>` | A key cap |
| Image paths `../ros2_ws/src/cohuro_bridge/web/docs/img/...` | Made relative to the page |
| `page.md`, `page.md#section`, `README.md` | `page.html`, `page.html#section`, `index.html` |

### `tools/docs_screenshots.mjs`

```bash
node tools/docs_screenshots.mjs              # every shot
node tools/docs_screenshots.mjs hero talk    # only these
```

Opens the simulator in headless Chrome, stages each shot (scenario, simulated time, camera, open windows) and saves it as a JPEG in `web/docs/img/`. The shots are listed at the top of the file, with their cameras. Run it after visible changes to the simulator, then `python3 tools/build_docs.py`. It needs Node 22 or newer and Google Chrome or Chromium (`CHROME=/path/to/chrome`); rendering is software-only, so each shot takes about half a minute. The diagrams in the same folder (`*.svg`) are drawn by hand and edited directly.
