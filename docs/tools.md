# Tools reference

This page describes every program that comes with the simulator. For each program, it explains what it is for, how to run it and which options it has. Paths are relative to the repository's root folder. The ROS nodes are the exception, and they run with `ros2 run cohuro_bridge <name>` after `colcon build` and `source install/setup.bash`.

| Tool | What it does |
|---|---|
| [`serve.py`](#servepy) | Serves the simulator page without ROS |
| [`sim.launch.py`](#simlaunchpy) | Starts the bridge, RViz and the page with ROS 2 |
| [`nav2.launch.py`](#nav2launchpy) | `sim.launch.py` plus a minimal Nav2 stack and `goal_sender` |
| [`bridge`](#bridge-node) | A ROS node that connects the page to ROS 2 |
| [`goal_sender`](#goal_sender-node) | A ROS node that sends each scenario goal to Nav2 |
| [`reactive_controller`](#reactive_controller-node) | A ROS node with an example controller to copy from |
| [`tools/ros/talk_test.py`](#toolsrostalk_testpy) | Tests the conversation topics, where a visitor and a robot talk with text and spoken audio driven from ROS |
| [`tools/tts/setup_piper.py`](#toolsttssetup_piperpy) | Installs Piper text to speech and its voices |
| [`cohuro_bridge/tts.py`](#cohuro_bridgettspy) | Text to speech from the command line, and an engine check |
| [`cohuro_bridge/piper_worker.py`](#cohuro_bridgepiper_workerpy) | The Piper helper process, which is started for you |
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

`serve.py` serves the simulator page on this computer without ROS, and opens it in a browser on the NVIDIA GPU where there is one. Scripted dialogue is spoken with a text-to-speech engine on this machine if it has one (Piper or espeak-ng), and otherwise with the browser's voices.

```bash
python3 serve.py                     # http://localhost:8080
python3 serve.py 8081                # another port
python3 serve.py --browser default   # in the desktop's default browser
python3 serve.py --browser none      # no browser: open the page yourself
```

`--browser` chooses where the page opens, in the same way as the `browser` argument of the launch files.

| `--browser` | Opens the page |
|---|---|
| `auto` (default) | In a separate Chrome on the NVIDIA GPU when the desktop runs on another GPU (a laptop in PRIME on-demand mode), and otherwise in the default browser |
| `nvidia` | In that Chrome whenever there is an NVIDIA GPU |
| `default` | In the default browser |
| `none` | Nowhere |

That Chrome uses its own profile (`~/.config/cohuro/chrome-nvidia`), and it closes when `serve.py` stops. [Which GPU the browser uses](rendering.md#which-gpu-the-browser-uses) explains why.

It needs only Python 3.7 or newer, and it listens only on this computer (127.0.0.1 and ::1). Besides the page, it answers `GET /tts` with the available engine and `POST /tts` (`{"text", "voice"}`) with a WAV file for the page.

### `sim.launch.py`

```bash
ros2 launch cohuro_bridge sim.launch.py [argument:=value ...]
```

It starts the bridge and RViz, and after 2 s it opens the simulator page in a browser. Optionally, it also starts the example controller.

| Argument | Default | Meaning |
|---|---|---|
| `ws_port` | `9095` | WebSocket port that the page connects to |
| `http_port` | `8080` | Port that serves the simulator page |
| `scenario` | `ros_nav2` | Scenario the page opens with |
| `root_robot` | `auto` | Robot on the root topics and frames. With `auto`, it is the first robot. |
| `pose_robot` | `auto` | Robot whose pose is on `/robot_pose`, given as an id, `auto` (the root robot) or `none` |
| `cmd_vel_stamped` | `false` | The bridge expects `geometry_msgs/TwistStamped` on `cmd_vel`. |
| `web_root` | (installed page) | The page is served from another folder, for example from the source tree while editing. |
| `rviz` | `true` | RViz is started with `rviz/cohuro.rviz`. |
| `open_browser` | `true` | The page is opened in a browser. |
| `browser` | `auto` | Where the page opens, as with `serve.py --browser`. With `auto`, it opens in a separate Chrome on the NVIDIA GPU when the desktop runs on another GPU (PRIME on-demand), and otherwise with `xdg-open`. With `nvidia` it always opens in that Chrome, with `default` it always opens with `xdg-open`, and with `none` it opens nowhere. That Chrome closes when the launch stops. |
| `controller` | `none` | `reactive` starts `reactive_controller` for the root robot. |
| `tts_engine` | `auto` | Text-to-speech engine for scripted lines, which is `auto`, `piper`, `espeak-ng`, `espeak`, `pico2wave`, `festival` or `none` |
| `piper_model` | (none) | Voice model (`.onnx`) of a separately installed `piper` program. It is not needed after `setup_piper.py`. |
| `audio_rate` | `16000` | Sample rate of raw PCM sent on the `audio` topics |
| `human_topics` | `true` | The `audio` and `audio_text` topics are created for every person. |

### `nav2.launch.py`

```bash
ros2 launch cohuro_bridge nav2.launch.py [argument:=value ...]
```

It starts everything that `sim.launch.py` starts. In addition, it starts the controller, planner, behavior server, BT navigator and lifecycle manager of Nav2 (all with simulation time), and `goal_sender`.

| Argument | Default | Meaning |
|---|---|---|
| `params_file` | `config/nav2_params.yaml` | The Nav2 parameters. The name of the planner plugin is adapted to the ROS distribution for you. |
| `scenario`, `rviz`, `open_browser`, `browser`, `http_port`, `ws_port` | as in `sim.launch.py` | They are passed on to `sim.launch.py`. |

## ROS 2 nodes

### `bridge` node

```bash
ros2 run cohuro_bridge bridge --ros-args -p ws_port:=9095 -p http_port:=8080
```

The bridge connects the page to ROS 2. It serves the page over HTTP, talks to it over a WebSocket, and publishes and subscribes to everything listed in [ROS 2](ros2.md) and [Speech and conversation topics](conversations.md#speech-and-conversation-topics). `ros2 node list` also shows `cohuro_bridge_sensors`, which is the same process publishing images and point clouds. `sim.launch.py` starts the bridge for you. Run it by hand to start it without RViz, or to set the parameters that the launch file doesn't pass on.

| Parameter | Default | Meaning |
|---|---|---|
| `host` | `''` | Address on which the bridge listens. Empty means every interface, IPv4 and IPv6. |
| `ws_port` | `9095` | WebSocket port |
| `http_port` | `8080` | HTTP port for the page, for `/ros.json` (which tells the page the WebSocket port) and for `/tts` |
| `web_root` | (installed page) | Folder with the simulator page |
| `root_robot` | `auto` | Robot on the root topics and frames |
| `pose_robot` | `auto` | Robot whose pose is on [`/robot_pose`](ros2.md#the-pose-of-one-robot), given as an id, `auto` (the root robot) or `none`. It can be set while the bridge runs. |
| `cmd_vel_stamped` | `false` | The bridge expects `TwistStamped` on `cmd_vel`. |
| `publish_map_odom` | `true` | The bridge publishes the `map → odom` transform. Turn it off when a localization node publishes it. |
| `map_frame` | `map` | Frame of `/map`, `map → odom` and goals |
| `tts_engine` | `auto` | As in `sim.launch.py` |
| `piper_model` | (none) | As in `sim.launch.py` |
| `audio_rate` | `16000` | Sample rate of raw 16-bit PCM received on the `audio` topics |
| `audio_channels` | `1` | Channels of raw PCM received on the `audio` topics |
| `human_topics` | `true` | Speech topics are created for every person. |

### `goal_sender` node

```bash
ros2 run cohuro_bridge goal_sender --ros-args -p use_sim_time:=true
```

`goal_sender` forwards the scenario goal to Nav2. It reads `sim_goal`, which the bridge publishes at the start of every trial and at every change of goal, and sends it to Nav2 as a `NavigateToPose` action. Before each goal, it clears both costmaps. When a new trial starts, it cancels the goal of the previous trial. Further, it retries the goals that Nav2 rejects while it is still starting up. `nav2.launch.py` starts it for you (see [Switching worlds or scenarios while connected](ros2.md#switching-worlds-or-scenarios-while-connected)).

| Parameter | Default | Meaning |
|---|---|---|
| `goal_topic` | `sim_goal` | Topic on which the goal comes in |
| `action_name` | `navigate_to_pose` | Nav2 action to which the goal is sent |
| `settle_time` | `1.0` | Seconds of simulation time to wait after a new trial before sending the goal |

### `reactive_controller` node

```bash
ros2 run cohuro_bridge reactive_controller --ros-args -p use_sim_time:=true
ros2 run cohuro_bridge reactive_controller --ros-args -r __ns:=/r2 -p use_sim_time:=true   # for robot r2
```

This is a deliberately simple controller that drives a robot without Nav2. It is meant as a template for your own policy, in which you replace `command()`. It reads `odom`, `scan`, `sim_goal` and `goal_pose`, and it publishes `cmd_vel`. It steers towards the goal, is pushed away from lidar returns closer than `clearance`, and slows down when something is in front. The robot must use the `external` planner. `sim.launch.py controller:=reactive` starts the controller for the root robot.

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

The script tests the ROS 2 conversation topics end to end in the `talk_ros` scenario, in the following steps.

1. **It starts a conversation** on `/interaction/start`, prints every [conversation event](conversations.md#conversation-events) from `/interaction/state`, and waits until the two are talking. In the simulator, only people accept or decline, and a robot always takes part. Hence, with the default, the visitor walks over and the robot talks with them.
2. **It sends a short dialogue** line by line, in which the visitor asks where the information desk is and when it closes. Each line is first sent as text on `/humans/visitors_6/audio_text` or `/audio_text`. Then, the line spoken by text to speech is sent as a WAV on `/humans/visitors_6/audio` or `/audio`. The page joins the audio of each line to its text and plays it.
3. **It checks that each line** comes back on `/sim/speech`, and it waits for the length of its audio before the next one.
4. **It ends the conversation** on `/interaction/end`.

It exits with 0 when every line was confirmed and the conversation ended. Otherwise, it exits with 1 and gives the reason, such as a missing bridge, an `error` event or a timeout.

The speech comes from the simulator's own text to speech ([`tts.py`](#cohuro_bridgettspy)), which is Piper after `setup_piper.py`, and otherwise espeak-ng or one of the others. The robot gets a robot voice, and the visitor gets a woman's or a man's voice. Without any engine, the script says so and sends text only.

> [!IMPORTANT]
> Run it with ROS sourced (`source /opt/ros/$ROS_DISTRO/setup.bash`) and with the same `ROS_DOMAIN_ID` as the bridge. To hear the audio, click once on the page first, because browsers only play sound after a click.

| Option | Default | Meaning |
|---|---|---|
| `--human` | `visitors-6` | Person id |
| `--robot` | `r1` | Robot id |
| `--not-root` | off | The robot is not on the root topics, so that its lines go to `/<robot>/audio_text`. |
| `--robot-asks` | off | The robot starts, and the script answers `accept` for the person on `/interaction/response`. |
| `--timeout` | `90` | Seconds to wait for the robot to ask and for the two to come together |
| `--no-audio` | off | The lines are sent as text only. |
| `--engine` | `auto` | Text-to-speech engine, which is `auto`, `piper`, `espeak-ng`, `espeak`, `pico2wave` or `festival` |
| `--human-gender` | `f` | The visitor's voice, `f` or `m` |

## Text to speech

### `tools/tts/setup_piper.py`

The script installs Piper neural text to speech and downloads its voices. The bridge and `serve.py` use Piper automatically once it has run, so restart them afterwards. [Speech: text, audio and text to speech](conversations.md#speech-text-audio-and-text-to-speech) explains how the voices are used.

```bash
python3 tools/tts/setup_piper.py                                  # standard set: 4 female, 4 male, 2 robot voices
python3 tools/tts/setup_piper.py --set small                      # 1 voice of each kind
python3 tools/tts/setup_piper.py --add en_GB-alba-medium:female   # one more voice (repeatable)
python3 tools/tts/setup_piper.py --home /data/piper               # install somewhere else
```

| Option | Meaning |
|---|---|
| `--set standard\|small` | The voice set to download (`standard` by default) |
| `--add VOICE:ROLE` | An extra voice from [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices), where ROLE is `female`, `male` or `robot`. It can be given more than once. |
| `--home DIR` | The folder in which Piper is installed. By default, it is `$COHURO_PIPER_HOME`, and otherwise `~/.local/share/cohuro/piper`. If you change it, also set `COHURO_PIPER_HOME` for the bridge and `serve.py`. |

Piper gets its own virtual environment (`venv/`), so that its packages never mix with the Python that ROS uses. The voices go to `voices/`, and `voices.json` records which ones are female, male and robot. Each download is checked for its size and checksum, and the script ends by running `tts.py --check`. Running the script again only fetches what is missing.

### `cohuro_bridge/tts.py`

This is the text-to-speech module that the bridge and `serve.py` share. It also runs on its own to test an engine, as follows.

```bash
python3 ros2_ws/src/cohuro_bridge/cohuro_bridge/tts.py --check                 # one line per kind of voice
python3 ros2_ws/src/cohuro_bridge/cohuro_bridge/tts.py --engine piper --check  # check one engine
python3 ros2_ws/src/cohuro_bridge/cohuro_bridge/tts.py "Hello there" > hello.wav
```

| Option | Meaning |
|---|---|
| `text` | Line to speak in a robot voice. The WAV goes to the standard output. |
| `--engine NAME` | `auto` (the default), `piper`, `espeak-ng`, `espeak`, `pico2wave` or `festival` |
| `--check` | It speaks a test line as a robot, a woman, a man, a child and an older man, and prints the engine, voice and length of each. The exit status is 1 if any of them fails. |

### `cohuro_bridge/piper_worker.py`

This helper runs inside Piper's own virtual environment and keeps up to 16 voices loaded, so that lines after the first one are quick. `tts.py` starts it on first use (the bridge and `serve.py` start it at launch) and talks to it in JSON lines. You never run it yourself.

## Characters and animations

These tools rebuild what is already in `web/assets/`. Hence, you need them only to change or add characters or clips. [Characters and animation](characters.md) describes what they produce.

### `tools/people/build_people.sh`

```bash
BLENDER=/path/to/blender tools/people/build_people.sh                  # every character
BLENDER=/path/to/blender tools/people/build_people.sh man_suit woman_hero   # only these
UAL=/path/to/UAL1_Standard.glb BLENDER=/path/to/blender tools/people/build_people.sh   # also re-cut the library's clips
```

The script runs the whole pipeline in the following steps.

1. When `UAL` is set, `trim_ual.py` cuts the skeleton (`tools/people/ual_skeleton.glb`) and the walk and sit clips (`web/assets/anim/ual.glb`) out of the library.
2. `make_clips.py` builds `web/assets/anim/stand_run.glb`.
3. Blender runs `blender_people.py` on `tools/people/people.json`.
4. `fit_skeleton.py` fits each character onto the skeleton and writes `web/assets/people/<key>.glb`.
5. The script writes `web/assets/people/index.json`.

| Variable | Meaning |
|---|---|
| `BLENDER` | Blender 4.2 or newer with the MPFB extension and the MakeHuman system assets installed. By default, it is `blender` on the path. |
| `UAL` | The optional `Unreal-Godot/UAL1_Standard.glb` of the Universal Animation Library ([download](https://quaternius.itch.io/universal-animation-library)) |

It also needs Python 3 with numpy. Its arguments are character keys from `people.json`, and without arguments every character is rebuilt.

### `tools/people/blender_people.py`

```bash
blender --background --python tools/people/blender_people.py -- <people.json> <out_dir> [key ...]
```

The script generates the characters with MPFB, which is MakeHuman for Blender. It applies the body sliders, and then adds skin, eyes, hair, clothes and shoes from the CC0 assets of MakeHuman. It rigs each character with the game-engine skeleton of MPFB, replaces the materials with PBR ones, bakes detail textures with Cycles, and exports `<out_dir>/<key>.glb`. `build_people.sh` runs it, because on its own its output is not yet on the animation skeleton. An entry with `from` takes its sliders and assets from a saved MPFB or MakeHuman character (`saved_character` in this file). The repaint options of `edit` are described at `edit_pixels`.

### `tools/people/fit_skeleton.py`

```bash
python3 tools/people/fit_skeleton.py <character.glb> tools/people/ual_skeleton.glb <out.glb>
```

The script moves a character exported by `blender_people.py` onto the skeleton of the animation library, so that the clips of the library play on it. It poses the limbs into the T-pose of the library, stands the character on the floor, and rebuilds the skeleton with the rest rotations of the library and the character's own bone lengths. Meshes, materials and textures are kept.

### `tools/people/trim_ual.py`

```bash
python3 tools/people/trim_ual.py UAL1_Standard.glb out.glb Clip[=name][:speed],...
python3 tools/people/trim_ual.py UAL1_Standard.glb ual.glb Walk_Loop=walk:0.975,Sitting_Idle_Loop=sit
```

The script copies the skeleton and the named clips out of the Universal Animation Library into a small GLB without the mesh. Each entry is the name of a clip in the library. It can optionally be renamed (`=name`) and given its ground speed in m/s (`:speed`). The speed is stored in the extras of the clip, so that the page plays it at the right pace. Constant channels are reduced to one key.

### `tools/people/make_clips.py`

```bash
python3 tools/people/make_clips.py tools/people/ual_skeleton.glb ros2_ws/src/cohuro_bridge/web/assets/anim/stand_run.glb
```

The script builds the project's own standing, talking, jogging and running clips on the skeleton of the library. These clips are keyed as an animator would key them, and they are not captured. The feet follow paths on the floor and are reached by inverse kinematics, while the hips, spine, head and arms are keyed as angles. Every clip loops exactly. The numbers, such as the stride, the lean and the arm swing, are at the bottom of the file.

## Measuring

### `tools/bench_render.mjs`

```bash
node tools/bench_render.mjs                        # INRIA, office and station
node tools/bench_render.mjs inria_c104 plaza       # these scenarios
GPU=default node tools/bench_render.mjs            # on the GPU Chrome picks by itself
QUALITY=high W=1920 H=1080 node tools/bench_render.mjs
```

The benchmark loads each scenario in headless Chrome on the GPU and lets it run for a few seconds. It then times 120 frames (`FRAMES`), separately for posing everyone (`update`) and for drawing with the work of the GPU finished (`draw`). It prints the medians, the frame rate they allow, the page's own frame rate (at most 60 where the display syncs), and the draw calls and triangles of one frame. The first line names the GPU that the browser used. This is the NVIDIA GPU when there is one, and otherwise the choice of Chrome (see [The GPU of the tools' Chrome](#the-gpu-of-the-tools-chrome)). `GPU=swiftshader` measures software WebGL instead. Use the benchmark before and after changes to the renderer or to large worlds. It needs Node 22 or newer and Google Chrome or Chromium (`CHROME=/path/to/chrome`).

### `tools/bench_sensors.mjs`

```bash
node tools/bench_sensors.mjs                     # INRIA with Shelfy, lidars subscribed
IMAGES=raw node tools/bench_sensors.mjs          # and the raw colour and depth images (or jpeg, all)
RATE=60 node tools/bench_sensors.mjs             # every sensor at 60 Hz, to overload it
SECS=30 node tools/bench_sensors.mjs ros_nav2     # another scenario, for longer
THROTTLE=3 node tools/bench_sensors.mjs          # as on a computer with a CPU three times slower
PROFILE=1 node tools/bench_sensors.mjs           # and where the page's main thread spends its time
```

The benchmark measures the simulator as ROS 2 uses it. It starts the bridge on free ports, a node that subscribes to the sensor topics as RViz would ([`count_topics.py`](#toolsroscount_topicspy)), and the page in headless Chrome on the GPU. It then runs the scenario for 15 seconds (`SECS`) and prints the following results.

- It gives the real-time factor and the frame rate of the view.
- It gives the rate at which each topic arrived, per second of wall-clock time and of simulation time.
- It counts the point clouds and images that the link left out. With images subscribed, it also counts how many images the page sent.
- It shows how busy the whole GPU was (only for NVIDIA).

Several variables change what is measured.

- `PROFILE=1` adds the functions in which the main thread of the page spent the most time, in ms per second. `PROFILE_OUT=file.json` also saves them.
- `WEB=/path/to/web` measures another copy of the page, for instance one from an earlier commit.
- The subscriber is reliable, as the image displays of RViz are, so that every published message is counted. `BEST_EFFORT=1` subscribes best effort instead, as `ros2 topic hz` does. Megabyte images are then lost between the bridge and the subscriber (about a quarter of them on one computer), whatever the simulator does.
- `THROTTLE=3` slows the CPU of the page three times with the CPU throttling of Chrome, which roughly stands in for a slower computer.
- `GPU_RAYS=0` resolves lidar rays on the page instead of on the GPU, and `LAZY_BONES=0` recomputes the bones of people at every question. Both serve for comparison.
- `W`, `H`, `QUALITY` and `GPU` work as for `bench_render.mjs`, and [The GPU of the tools' Chrome](#the-gpu-of-the-tools-chrome) describes `GPU`.

Build the workspace and source ROS 2 first, because the benchmark runs `ros2 run cohuro_bridge bridge`. It uses `ROS_DOMAIN_ID` 77 on this computer only, unless you set `ROS_DOMAIN_ID` and `ROS_LOCALHOST_ONLY` yourself. Hence, it does not disturb a running ROS system. It needs Node 22 or newer and Google Chrome or Chromium.

### `tools/ros/count_topics.py`

```bash
python3 tools/ros/count_topics.py                # LaserScan and PointCloud2 topics
python3 tools/ros/count_topics.py --images raw   # and raw images (jpeg: compressed, all: both)
python3 tools/ros/count_topics.py --images raw --reliable
```

The script subscribes best effort to every lidar topic and to the requested camera topics. Every second, it prints the number of messages received so far per topic as one line of JSON. Note that subscribing to the images of a camera is also what makes the simulator render them. Best effort loses large raw images on the way, so that 20 images a second published arrive as about 15. Therefore, add `--reliable` to count what is published.

## Documentation

### `tools/build_docs.py`

```bash
python3 tools/build_docs.py
```

The script builds the documentation site, which holds the pages under Help → Documentation, from the Markdown pages in `docs/`. It writes `web/docs/index.html` from `docs/README.md`, one `web/docs/<page>.html` per page, and `web/docs/search.js` for the search box. Run it after editing a page. It needs python-markdown (`sudo apt install python3-markdown` or `pip install markdown`). With Pygments installed, code blocks are also coloured. With the ROS launch, run `colcon build` afterwards, so that the installed copy is updated.

- **The pages and their order** come from `docs/README.md`. Its `##` headings are the parts of the guide, and the links to `.md` pages listed under them are the pages of each part, in order. To add a page, write `docs/<page>.md` (starting with a `#` title) and list it there.
- **Every page** gets the sidebar, which shows the parts and pages and the `##` sections of the current page. It also gets links to the previous and the next page. The look is defined in `tools/docs_template.html`.
- **Links** between pages are written as on GitHub, for example `[text](worlds.md#the-walkable-area-walk)`. The build checks that every link lands on a page and a heading that exist. It lists the links that don't, and then exits with status 1.

The pages are written to read well on GitHub too, and the script turns the conventions of GitHub into the styles of the site, as follows.

| In the Markdown | On the page |
|---|---|
| `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]` | Coloured callout boxes |
| `![alt](path "caption")` on its own line | A picture with its caption. On the home page, the first picture is the banner. |
| `<p align="center">` with several `<img>` | A gallery captioned with the alt texts |
| `<kbd>Space</kbd>` | A key cap |
| Image paths `../ros2_ws/src/cohuro_bridge/web/docs/img/...` | Paths made relative to the page |
| `page.md`, `page.md#section`, `README.md` | `page.html`, `page.html#section`, `index.html` |

### `tools/docs_screenshots.mjs`

```bash
node tools/docs_screenshots.mjs              # every shot
node tools/docs_screenshots.mjs hero talk    # only these
```

The script opens the simulator in headless Chrome and stages each shot with its scenario, simulated time, camera and open windows. It then saves the shot as a JPEG in `web/docs/img/`. The shots are listed at the top of the file together with their cameras. Run it after visible changes to the simulator, and then run `python3 tools/build_docs.py`. It needs Node 22 or newer and Google Chrome or Chromium (`CHROME=/path/to/chrome`). It renders on the NVIDIA GPU when there is one, which takes a few seconds per shot. Otherwise, it renders with software WebGL, which takes about half a minute per shot (see [The GPU of the tools' Chrome](#the-gpu-of-the-tools-chrome)). The diagrams in the same folder (`*.svg`) are drawn by hand and edited directly.

### The GPU of the tools' Chrome

`bench_render.mjs`, `bench_sensors.mjs`, `check_animation.mjs` and `docs_screenshots.mjs` start headless Chrome on the GPU chosen by the `GPU` variable (`tools/chrome_gpu.mjs`), as listed below.

| `GPU` | Renders on |
|---|---|
| `auto` (default) | The NVIDIA GPU when there is one, which means that `nvidia-smi` lists it and its EGL driver is installed. Otherwise, the two benchmarks use the GPU of Chrome, and the animation check and the screenshots use software WebGL, so that they run on any computer. |
| `nvidia` | The NVIDIA GPU, also on a laptop whose desktop runs on the integrated GPU |
| `default` | The GPU that Chrome picks by itself |
| `swiftshader` | Software WebGL, which needs no GPU but is slow |
