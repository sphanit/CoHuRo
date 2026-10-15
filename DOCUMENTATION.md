# SocNav Sim documentation

SocNav Sim is a browser-based simulator for human–robot interaction during navigation. It combines animated pedestrians driven by a social force model, mobile robots with selectable planners (or your own controller through ROS 2), conversations between robots and people (standing or seated, scripted with text to speech or driven from ROS), scripted interaction scenarios, editable or imported worlds, URDF robot import, and social-navigation metrics.

This guide covers every feature and explains how to add your own scenarios, worlds and robots.

![The Busy plaza scenario: pedestrians, a conversation circle and two robots](ros2_ws/src/socnav_bridge/web/docs/img/hero.jpg "The Busy plaza scenario: pedestrians, a conversation circle and two robots with different planners")

<p align="center">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/office.jpg" alt="Open-plan office: people working seated at their desks" width="32%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/station.jpg" alt="Station concourse: travellers, benches and a delivery robot" width="32%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/talk.jpg" alt="A robot and a visitor in conversation, with a speech bubble" width="32%">
</p>

| | Section | What you find there |
|---|---|---|
| 🚀 | [Getting started](#getting-started) | The three ways to run it |
| 🧭 | [How it fits together](#how-it-fits-together) | The page, the ROS 2 bridge and ROS |
| 🖥️ | [The interface](#the-interface) · [Rendering speed](#rendering-speed) | Menus, windows, cameras, keys; frame rate and GPU |
| 🎬 | [Running scenarios](#running-scenarios) | The built-in experiments |
| 🚶 | [People](#people) · [Robots](#robots) | Tasks, planners and the models behind them |
| 📡 | [Sensors](#sensors) | 2D and 3D lidars, RGB and RGB-D cameras, found in URDFs, published on ROS |
| 💬 | [Conversations and speech](#conversations-and-speech) | Robots and people talking, text to speech, ROS topics |
| 🤖 | [URDF robots](#urdf-robots) · [Worlds](#worlds) | Your own robots and places |
| 📄 | [Scenario files](#scenario-files) | The JSON format, field by field |
| 📊 | [Results and metrics](#results-and-metrics) | What is measured and how to export it |
| 🔌 | [ROS 2](#ros-2) | Nav2, topics, switching trials |
| 🛠️ | [Extending the code](#extending-the-code) · [Tools reference](#tools-reference) | Adding planners and tasks; every script and node |
| 🩺 | [Troubleshooting](#troubleshooting) | Common problems and fixes |

## Getting started

There are two ways to run the simulator.

| How | Command | Use it for |
|---|---|---|
| Local, no ROS | `python3 serve.py` in the repository's root folder, then open `http://localhost:8080` | Everyday use, offline, saving scenario files, adding robots, worlds and scenarios to the library |
| With ROS 2 | `ros2 launch socnav_bridge sim.launch.py` (or `nav2.launch.py`) | Driving robots with Nav2 or your own nodes, recording bags |

```bash
python3 serve.py                              # no ROS: opens http://localhost:8080
ros2 launch socnav_bridge sim.launch.py       # with ROS 2: bridge, RViz and the page
ros2 launch socnav_bridge nav2.launch.py      # with ROS 2 and Nav2 driving the robot
```

> [!TIP]
> Use a desktop browser with WebGL 2: Chrome, Edge or Firefox. Keep the tab visible while a simulation runs, because browsers slow down background tabs.

> [!NOTE]
> The first load downloads roughly 90 MB of characters, clips, skies and robot meshes. After that the browser cache makes it quick.

Every script, ROS node and launch file, with its options, is described in [Tools reference](#tools-reference).

## How it fits together

![How the page, the ROS 2 bridge and ROS 2 fit together](ros2_ws/src/socnav_bridge/web/docs/img/architecture.svg "The simulation runs in the browser page; the bridge node turns it into ROS 2 topics")

- **The simulator is a web page.** Everything happens in the browser: the people, the robots and their planners, the conversations, the metrics and the 3D view. It runs offline and needs no build step.
- **`serve.py`** serves the page on its own, when you don't need ROS.
- **The `socnav_bridge` node** serves the same page and connects to it over a WebSocket. It publishes the simulation on ROS 2 topics (`/clock`, `/tf`, `/map`, odometry, lidar, people) and passes `cmd_vel`, goals and speech back to the page. Nav2, RViz, `rosbag` and your own nodes see an ordinary robot.

## The interface

The screen is one large 3D viewport with tools floating over it, in the style of Isaac Sim.

![The interface: menu bar, play controls, the People window, the inspector and the camera switcher](ros2_ws/src/socnav_bridge/web/docs/img/ui.jpg "Menu bar and play controls at the top, the People window open, the robot r1 in the inspector (bottom right) with its proxemics gauge, and the camera switcher (bottom left)")

- **Menu bar** (top): `File`, then one menu per editor (`World`, `People`, `Robots`, `Script`, `Talk`, `Results`, `ROS 2`), then `View` and `Help`. Every menu is a dropdown. Once one is open, hovering another opens it, and `←` `→` move between them, as in VS Code.
- **Play controls** (top centre): scenario picker, restart, play/pause, single step, speed (0.25× to 8×), the speech sound button, simulation clock and status chips (`Running`, `Paused`, `Ended`, `ROS 2`).
- **Camera switcher** (bottom left; top left on phones): Orbit, Top, Follow (chase cam), POV (robot or person's eye view).
- **Inspector** (bottom right): the selected robot or person. Click its header to expand or collapse the details.

### Windows

Every editor opens as a floating window from the first item of its menu (for example `World → World editor`). The rest of each menu has shortcuts into that editor, such as play and restart, places and lighting, adding a group or robot, copying results or connecting to ROS. A line under the menu name shows that its window is open.

- Choosing the editor item again, clicking the empty viewport, or pressing `Esc` closes the window.
- `Space` always plays or pauses, even right after you click a menu or a button.
- The **pin** button keeps a window open while you work in others. Dragging a window by its title bar moves it and pins it there.
- `E` hides every open window, and pressing it again brings them back.
- Several pinned windows can be open together, for example People and Script while you tune an interaction.

### Selecting and inspecting

Click a robot or a person in the viewport to select it. A yellow ring marks the selection.

- **For a robot**, the inspector shows its state (Moving, Waiting, Too close, Arrived, Talking) and a proxemics gauge with Hall's zones (intimate under 0.45 m, personal under 1.2 m). Expand it to see speed, minimum gap so far, time inside each zone, body contacts, time frozen, goals reached, conversations and path length, with buttons to talk to the nearest person, end a conversation, or type lines as the robot.
- **For a person**, it shows their speed, preferred speed, robot awareness, whether they are on their phone, whether they are looking at a robot and how they answer robots. "See through their eyes" switches to their POV. More buttons call a robot over, answer a robot that asks (Accept / Decline), end a conversation, or type lines as this person.
- A line in violet under the name shows a conversation in progress: its phase, who with, and which line of the dialogue it is on.

### Cameras

| Camera | Key | What it does |
|---|---|---|
| Orbit | <kbd>1</kbd> | Drag to rotate, right-drag or two fingers to pan, wheel to zoom. Indoor walls drop to half height in this view so you can see in. |
| Top | <kbd>2</kbd> | Top-down view of the whole world |
| Follow | <kbd>3</kbd> | Chase camera behind the selected robot |
| POV | <kbd>4</kbd> | Through the selected robot's camera, with its mount and field of view (see [Sensors](#looking-through-a-camera)); a robot without a camera at a fixed eye height; a selected person's eyes |

`View → Frame the whole world` resets the orbit camera.

![The POV camera: what the robot sees in the Frontal approach scenario](ros2_ws/src/socnav_bridge/web/docs/img/pov.jpg "POV camera: the robot's view in the Frontal approach scenario, a person walking towards it down a 3 m corridor")

### View menu

The View menu holds the camera modes, overlays and render settings.

- **Overlays**: personal space (a teal ellipse that turns orange or red when a robot intrudes), robot plans and goals, groups and queues, conversation links (a dashed line on the floor between a robot and the person it is talking with), spawn and goal regions of the group or robot being edited, robot trails, name labels, and sensor rays (what each robot's lidars and cameras see; off by default, see [Sensors](#seeing-what-they-measure)).
- **Floor** (worlds with [several floors](#several-floors-stairs-elevators-and-doors)): show all floors, or one floor and the floors below it, so you can look into a lower floor from above. <kbd>PageUp</kbd> / <kbd>PageDown</kbd> step through them. Clicks on the floor (placing people, robots, goals, obstacles) go to the floor shown.
- **Doors and elevators…** (worlds that have them): opens a window listing every door, with a button to open or close it, and every elevator, with buttons to call it to a floor and to open or close its doors. A click on a door in the view does the same.
- **Render quality**: Low turns off ambient occlusion and bloom (use it on laptops and phones). Medium is the default. High adds 4K shadows and more ambient occlusion samples. Under the choices, the menu shows the frame rate and the GPU the browser draws with (see [Rendering speed](#rendering-speed)).

In the orbit and top views, indoor walls are cut down to about 1.15 m so you can see in, but only while the camera is above the ceiling. Bring the camera down into a room (scroll in, or the person or robot views) and the walls and glass reach the ceiling again.
- **Inspector panel** shows or hides the inspector. **Hide or restore windows** does the same as <kbd>E</kbd>.

![The overlays in the Top camera](ros2_ws/src/socnav_bridge/web/docs/img/overlays.jpg "Top camera with overlays: each person's personal space (teal), a conversation circle (orange ring), the selected robot (yellow ring) and its planned path (dashed cyan) to its goal")

### Rendering speed

The page draws with the GPU (WebGL 2). What usually limits the frame rate is not the GPU's speed but the number of separate objects it is asked to draw. Each one costs the browser time on the CPU, and each is drawn up to three times a frame: for the view, the sun's shadow map and ambient occlusion. So the renderer:

- **merges the static world** into one mesh per floor and material once it is built: walls, floors, ceilings, furniture and stairs. The two-floor INRIA building, about 2,200 pieces, is drawn with about 250. Doors and elevator cars (they move) and glass (see-through) stay separate. Walls cut down in the orbit view are merged by cut height, so the cutaway still works.
- **skips people outside the view**, and outside the shadow map's and each sensor camera's view;
- **gives each person one skeleton** for their body, clothes, hair and eyes, instead of one copy each, so their bone matrices are computed and uploaded once a frame instead of eight times;
- **computes ambient occlusion from the depth of the view just drawn**, instead of drawing the scene a second time for it.

Frame times on a laptop RTX 2000 Ada, 1600 × 900, medium quality, measured with [`tools/bench_render.mjs`](#toolsbench_rendermjs) (CPU and GPU work, the GPU waited for):

| Scenario | Before | Now |
|---|---|---|
| INRIA, two floors, 54 people | 36–42 ms (23–28 fps), 9,017 draw calls | 13–15 ms (60 fps, up to 65–75), about 1,500 draw calls |
| Plaza, 22 people | 10 ms, 1,597 draw calls | 6.5 ms, 606 draw calls |
| Office, 21 people | 10 ms, 1,542 draw calls | 6–7 ms, 402 draw calls |
| Station, 26 people | 11 ms, 1,235 draw calls | 7–8 ms, 594 draw calls |

Lidars and cameras render the same scene, so they got faster too: a 2D lidar sweep in the INRIA building went from 15.6 ms to 3.6 ms (see [Cost](#seeing-what-they-measure) for the others). Nothing looks different and sensors measure the same; only the work is organised differently.

**Which GPU the browser uses.** View → Render quality shows the frame rate and the GPU. If it says *no GPU (software)*, the browser has hardware acceleration off or blocked: turn on *Use graphics acceleration when available* in its settings, then check `chrome://gpu`. Laptops with two GPUs (Intel or AMD, plus NVIDIA):

- **Linux, NVIDIA in on-demand mode**: the browser draws on the integrated GPU. Start it on the NVIDIA GPU with `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia google-chrome http://localhost:8080` (or `prime-run google-chrome …` where that exists). Close every other Chrome window first, or add `--user-data-dir=/tmp/socnav-chrome`, because a new window otherwise joins the running browser on the old GPU.
- **Linux, NVIDIA in performance mode** (`prime-select query` says `nvidia`): everything already draws on the NVIDIA GPU.
- **Windows**: Settings → System → Display → Graphics, set the browser to *High performance*.

Still slow: View → Render quality → Low (no ambient occlusion or bloom), fewer people, a smaller window, and keep the tab visible.

### Keyboard shortcuts

| Key | Action |
|---|---|
| <kbd>Space</kbd> | Play or pause |
| <kbd>R</kbd> | Restart the scenario (same seed) |
| <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> | Orbit, top, follow, POV camera |
| <kbd>T</kbd> | Talk window |
| <kbd>M</kbd> | Speech sound on or off |
| <kbd>E</kbd> | Hide or restore windows |
| <kbd>PageUp</kbd> / <kbd>PageDown</kbd> | Show the floor above / below (worlds with several floors) |
| <kbd>Esc</kbd> | Cancel the active tool, or close unpinned windows |
| <kbd>Enter</kbd> / double-click | Finish drawing waypoints |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>S</kbd> | Save the scenario file |
| <kbd>F1</kbd> | Documentation |

## Running scenarios

A **scenario** is a complete experiment: a world, groups of people with tasks, robots with planners and tasks, and an optional event script. Load one from the scenario list in the play controls. `Help → Scenario library` lists them all with a description, the number of people and robots and the duration, without loading anything.

Built-in scenarios:

| Key | Name | Tests |
|---|---|---|
| `plaza` | Busy plaza | Free interaction, two robots with different planners |
| `frontal` | Frontal approach | Passing side and clearance in a 3 m corridor |
| `overtake` | Overtaking | Yielding to a faster person from behind |
| `crossing` | Perpendicular crossing | Arriving at an intersection together |
| `corner` | Blind corner | Speed near occlusions |
| `doorway` | Narrow doorway | Who waits at a 1 m door |
| `groups` | Conversation group | Not cutting through F-formations |
| `queue` | Ticket queue | Respecting a queue, crossing streams |
| `crowd` | Crowd crossing | Dense bidirectional flows |
| `follow` | Person following | Keeping 1.3 m behind a person |
| `guide` | Guiding a visitor | Waiting for a slower follower |
| `warehouse` | Multi-robot warehouse | Robots negotiating with each other |
| `ros_nav2` | ROS 2: Nav2 through a plaza | Robot driven from ROS |
| `apartment_tb3` | Apartment: TurtleBot3 | URDF robot in an imported mesh world |
| `lab_urdf` | Lab: URDF robots | Two URDF robots in a JSON-defined world |
| `office` | Busy office | People working at desks and meeting at a table, colleagues carrying boxes, a robot doing rounds in the aisles |
| `station` | Station concourse | Travellers with boxes, older people (some with walking frames), families with children, people waiting on benches |
| `sensors` | Sensors: lidars and cameras | A robot with a 2D lidar, a 3D lidar and an RGB-D camera crossing a station hall: what each sensor measures and publishes |
| `talk_plaza` | Conversations: info robot in a plaza | A robot offering help, people accepting or declining, people starting conversations themselves, people on benches waving it over; scripted dialogues with text to speech |
| `talk_office` | Conversations: office, seated | Conversations with people who stay seated at their desks |
| `talk_ros` | ROS 2: conversations | Nothing scripted: conversations started, answered and voiced from ROS (or the Talk window) |
| `sandbox` | Empty sandbox | Starting point for your own |

<p align="center">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/office.jpg" alt="office: people at their desks and a robot doing its rounds" width="32%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/station.jpg" alt="station: travellers, families and people waiting on benches" width="32%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/warehouse.jpg" alt="warehouse: robots sharing aisles with workers" width="32%">
</p>

The **World** window holds the whole scenario setup. Its top section has the scenario's name, description, random seed, duration and end condition.

- **Seed**: people's preferred speeds, spawn points and choices come from a seeded random generator, so the same seed replays exactly. Click `New` for a different run.
- **Duration**: the trial ends after this many seconds. Leave it empty for no limit.
- **End when done**: if every robot's task is `goto` with `then: stop`, the trial ends when they all arrive.

> [!IMPORTANT]
> Any edit restarts the scenario from t = 0 with the same seed, so a scenario and its seed always replay exactly. When a trial ends, its metrics are added to the Results window.

## People

The **People** window lists groups. A group is a number of people who share a task and settings. Add one with `+ Add group` and click where they should appear.

### Tasks

| Task | What people do | Key settings |
|---|---|---|
| `wander` | Walk between random goals, pausing in between | `area` (limit to a region), `pause` [min, max] s |
| `goto` | Walk from `spawn` to `goal` | `then`: `stand`, `return` (back and forth), `loop` (respawn), `despawn`; `interval` staggers start times |
| `flow` | Stream from `spawn` to `goal` and respawn: commuter flows | `interval` between people |
| `patrol` | Walk a waypoint loop | `waypoints` (draw them with the tool) |
| `chat` | Stand in conversation circles (F-formations) and gesture | `groupSize` people per circle, `at` centre |
| `queue` | Wait in line; the head is served every `serviceTime` s, then leaves to `exit` and rejoins | `at` (queue head), `dir` (degrees), `spacing` |
| `stand` | Stand still, optionally facing a direction | `face` (degrees) |
| `sit` | Sit on the chairs of desk pods and tables and on benches (typing at a desk, talking at a table, resting on a bench); with no free seat in the area, on a chair of their own. Seated people stay put; a new goal (an event) makes them stand up and walk | `area` (where to look for seats), `face` (degrees, for their own chairs) |
| `followRobot` | Follow a robot (being guided) | `robot`, `followDist` |

### Settings for every group

- **People**: how many, from 0 to 120.
- **Speed** [min, max] in m/s: each person's preferred walking speed.
- **Walk together**: with a value above 1, people walk in subgroups (couples, families) that stay together and share goals.
- **Robot awareness** (0 to 1): how early and how far people step aside for robots. At 0 they treat a robot almost like a stranger; at 1 they keep a wide berth and sidestep early.
- **On their phone** (0 to 1): the fraction of people who are distracted. They hold a phone, look down, don't look at robots, and react to robots only at close range.
- **Carrying boxes** (0 to 1): the fraction who carry a cardboard box in both hands (appearance only).
- **Walking frames** (0 to 1): the fraction who walk with a rollator. They walk at 0.45 to 0.7 m/s and take more room (the frame in front of them), and in a mixed group they are older people.
- **Appearance**: mixed (adults, about one in eight of them older), men, women, children, older people, families (in each walking group or circle the first is an adult and the rest are children) or mannequins (see [Adding your own characters](#adding-your-own-characters) to add more). Children are their own height (1.1 to 1.25 m) and take a little less room.
- **Starts at**: a delay before the group starts moving.

### The characters

The pedestrians (seven men, seven women, four children and four older people, plus two of the men and women who are older too; two of them higher-detail "hero" characters) and the mannequin are MakeHuman characters, generated in Blender with the MPFB extension from MakeHuman's CC0 assets (body shapes, skins, hair, clothes with normal maps, shoes). They are rigged on the skeleton of the Universal Animation Library (Quaternius, CC0) and walk with its clips (a formal walk for the suited characters). Sitting (idle, and talking at a table) is also the library's. Standing, talking (people chatting in groups), jogging and running are this project's own clips (`tools/people/make_clips.py`), keyed on the same skeleton: planted feet that roll from heel to toe and are reached by inverse kinematics, so they don't slide; weight shifting from leg to leg while standing, with hand gestures, nods and glances in conversation; a forward lean, flight phase and counter-rotating chest when running. People blend from walking to jogging above about 1.75 m/s and to a full run above about 3 m/s; every clip plays at the speed its feet were made for, scaled to the person's size and pace. Nods and head shakes, looking at robots, holding a phone, carrying a box, pushing a walking frame and typing are this project's own procedural motion (`web/js/motion.js` and `web/js/render.js`, the hands placed by two-bone inverse kinematics), laid over the clips; older people walk with a slight stoop. On stairs, people step from tread to tread: each foot is put on its own tread by inverse kinematics, flat while it carries weight and rolling onto its ball as it pushes off; a swinging foot lifts before it moves forward going up (clearing the step's edge) and moves forward before it drops going down. The walk clip is kept in step with the feet so the arms swing with them, the body is lowered when a leg would otherwise have to stretch too far, and people lean into the climb, look down at the steps and hold the rail when it is within reach.

Men are about 1.76 m tall and women about 1.64 m (older people 5 cm less, children their own height), each varied a little. Seated people are fitted to their seat from their own body: when someone sits, the renderer poses them in the seated clip, finds the underside of their hips on the mesh and puts it on the seat, with the hips over its middle. This works for any body size, including characters you add. While seated, their hands are kept on top of their thighs rather than inside them, and above the desk or table in front of them; forearms rest on the surface at the depth of the sleeve. People at a desk type with the keyboard within easy reach of their arms, and stop typing while they speak. Seats at round tables are as far from the table's edge as desk chairs are from the desk (21 cm). Calling a robot over, the right hand waves beside the head with the palm forward; the arm is posed from its rest pose with a fixed elbow direction, so the hand never flips over.

Every character also gets texture work baked in Blender with Cycles on the finished figure: ambient occlusion (eye sockets and eyelids, under collars and hems, between the fingers), the hair's colour on the scalp under it, skin pores, fine creases and roughness, and detailed eyes with natural iris colours. The two hero characters (`man_hero`, `woman_hero`) add 2K textures and a subdivided body and clothes. In the browser all skin is shaded with a soft, reddish fall-off of light past the shadow line (an approximation of light scattering under the skin), and hair is drawn as a cut-out that writes depth (so its cards hide each other correctly) plus a blended pass for its soft edges.

Every person also gets their own clothing colours, picked from a palette of everyday colours by their random tint (so a scenario looks the same each run): the main top, a second top (a shirt under a jacket) and the trousers or skirt each change colour, keeping the fabric's shading, weave and folds, while prints, piping, buttons and a white shirt under a jacket keep theirs. About a third keep the outfit's own colours, and a matching top and bottom (a suit) stay matched. The palettes are `CLOTH` in `web/js/render.js`.

The characters are listed in `tools/people/people.json` and built by `tools/people/build_people.sh` (see [Adding your own characters](#adding-your-own-characters)).

The clips come from the library's `UAL1_Standard.glb`: `UAL=/path/to/UAL1_Standard.glb tools/people/build_people.sh` cuts `web/assets/anim/ual.glb` again; `python3 tools/people/make_clips.py tools/people/ual_skeleton.glb ros2_ws/src/socnav_bridge/web/assets/anim/stand_run.glb` rebuilds the project's own clips (its numbers, such as stride, lean and arm swing, are at the bottom of that file) (download the library from https://quaternius.itch.io/universal-animation-library).

### Adding your own characters

New characters are made the same way as the built-in ones: with MPFB (MakeHuman for Blender), described by an entry in `tools/people/people.json` and built by `tools/people/build_people.sh`. The build puts them on the animation library's skeleton, so they walk, jog, run, stand, talk and sit like everyone else, and get the same baked textures, seat fitting and clothing colours.

**1. Install the tools** (once): Blender 4.2 or newer with the [MPFB extension](https://extensions.blender.org/add-ons/mpfb/), and the [MakeHuman system asset pack](http://files.makehumancommunity.org/asset_packs/makehuman_system_assets/) (CC0) copied into MPFB's user data folder; MPFB's preferences in Blender show where that folder is. The build also needs Python 3 with numpy.

**2. Design the character in MPFB and save it.**

- In Blender, create a human with MPFB and shape it: the macro sliders (gender, age, muscle, weight, height, proportions, ethnicity), any detail sliders (face, nose, torso…), a skin, an eye colour (an eye material), eyebrows, eyelashes, hair and clothes.
- In MPFB's sidebar tab, open **Manage save files → Human save files**, type a name without spaces and click **Save new presets**. MPFB writes `human.<name>.json` to its config folder (on Linux `~/.config/blender/<version>/extensions/.user/user_default/mpfb/config/`).
- Copy that file next to `people.json`, for example into `tools/people/saved/`.

A `.mhm` file saved by the MakeHuman 1.x desktop program works the same way.

**3. Add an entry to `tools/people/people.json`** that points at the file:

```json
{ "key": "woman_nurse", "category": "woman", "from": "saved/human.nurse.json" }
```

The build reads the sliders and assets from the file. Fields you give in the entry win over the file's, so you can still add `hero`, `edit` or `formal`, or change one thing (`"eyes": "blue"`); `macro` is merged slider by slider.

You can also skip the saved file and write every field yourself:

```json
{
  "key": "woman_nurse",
  "category": "woman",
  "macro": { "gender": 0, "age": 0.55, "weight": 0.5, "muscle": 0.5, "height": 0.45,
             "race": { "caucasian": 0.5, "african": 0.5, "asian": 0 } },
  "skin": "young_caucasian_female",
  "eyes": "brown",
  "hair": "ponytail01",
  "clothes": ["female_casualsuit01", "shoes05"]
}
```

An asset's name is its folder in MPFB's user data folder, for example `hair/ponytail01` → `"ponytail01"`.

**4. Build it**, with the entry's key (or no key to rebuild every character):

```bash
BLENDER=/path/to/blender tools/people/build_people.sh woman_nurse
```

This writes `web/assets/people/woman_nurse.glb` and rewrites `web/assets/people/index.json` from the whole of `people.json`.

**5. Reload the page.** People whose `Appearance` matches the character's `category` can now be drawn with it.

> [!TIP]
> With the ROS 2 launch, run `colcon build` before reloading, so the new file is installed.

What a saved file brings with it:

| Carried over | Not carried over |
|---|---|
| Macro and detail sliders | Colour adjustments and makeup made in MPFB (use `edit` instead) |
| Skin | Procedural eye colours |
| Eye colour, when it is an eye material | Expressions |
| Eyebrows, eyelashes, hair and clothes | A body proxy, teeth and tongue |

Assets are matched to MPFB's data folder by their UUID, then by name, so MakeHuman's names (`HighPolyEyes`, `Eyelashes01`) are found too. The skeleton is always the one the simulator needs.

> [!NOTE]
> When something can't be used (an asset, skin or detail slider that isn't installed, a body proxy, procedural eyes), the build prints a `NOTE` line naming it and leaves it out. A file without a skin needs `"skin"` in the entry: MakeHuman's default skin is not one of the asset pack's.

Fields of a `people.json` entry:

| Field | Default | Meaning |
|---|---|---|
| `key` | (required) | File name of the character (`<key>.glb`), and the name to build it by |
| `from` | | A character saved by MPFB (`human.<name>.json`) or MakeHuman (`.mhm`), relative to `people.json`. Fills in every field below that the entry doesn't give. |
| `category` | (required) | `man`, `woman`, `child`, `elder` or `mannequin`, or a list (`["man", "elder"]`): which `Appearance` settings pick it. `Mixed` draws from men, women, older people and mannequins; `Families` from men, women and children. |
| `macro` | all 0.5 | MPFB's macro sliders, 0 to 1: `gender` (0 female, 1 male), `age` (0.5 is a young adult, 1 the oldest), `weight`, `muscle`, `height`, `proportions`, `cupsize`, `firmness`, and `race` with weights for `african`, `asian` and `caucasian` (default a third each) |
| `skin` | (required, or from `from`) | Skin asset, from `skins/`: its folder name, or its path inside `skins/` when the file is named differently |
| `targets` | none | MakeHuman's detail sliders: `[{"target": "nose-scale-horiz-incr", "value": 0.5}, ...]`, named as the files in MPFB's `data/targets/` folder without `.target.gz` (`nose/nose-scale-horiz-incr.target.gz` → `nose-scale-horiz-incr`) |
| `skin_mix` | | Other skins blended in: `[["middleage_african_female", 0.3], ...]`, for a tone between the stock ones |
| `eyes` | `brown` | Eye colour: an eye material from `eyes/materials/` (`blue`, `brownlight`…); `brown` and `green` are toned-down versions made by the build |
| `eyebrows`, `eyelashes` | `eyebrow001`, `eyelashes01` | Assets from `eyebrows/` and `eyelashes/` |
| `hair` | none | Asset from `hair/` |
| `clothes` | none | Assets from `clothes/`, shoes included, in the order they are put on |
| `formal` | false | Walks with the library's formal walk (the suited characters) |
| `hero` | false | 2K textures and a subdivided body and clothes, about 9 MB instead of 3 MB |
| `edit` | | Repaint textures, per asset name: cover a printed logo (`patch`), recolour pieces of clothing (`recolor`), tint hair or irises (`tint`, `tint_colour`), grey hair (`grey`). `edit_pixels` in `tools/people/blender_people.py` describes each option. |
| `plain`, `proxy` | | Used by the mannequin: one flat colour instead of a skin, and a low-poly proxy mesh from `proxymeshes/` instead of the detailed body |

Within a category, each person's body is picked by their random tint, which comes from a random stream separate from the simulation. Adding a character can change who wears which body, but never trajectories or metrics.

Assets from the MakeHuman system pack are CC0. If you use assets from elsewhere, check their licences before you share the characters.

Regions (`spawn`, `goal`, `area`, `exit`) are circles `{x, z, r}` or rectangles `{x, z, w, d}`. `Pick` lets you click the centre in the viewport. Fields update live and the region is drawn while the group is open.

### Human behaviour model

People follow the social force model (Helbing and Molnár):

![The forces on a walking person](ros2_ws/src/socnav_bridge/web/docs/img/social-force.svg "The social force model: one pull towards the path, pushes from people, robots and walls, and cohesion with the walking group")

- They are drawn toward the next point of an A* path at their preferred speed.
- They are pushed away from other people, from robots (scaled by awareness) and from walls.
- They step aside laterally when something approaches head-on, keeping right.
- Group members stay together.

Bodies never overlap. Animation blends idle, walk and run clips at the measured stride speed, so feet don't slide. Heads turn toward robots within about 4.5 m, and people in conversations nod and shake their heads.

## Robots

The **Robots** window lists the robots in the scenario. Add one with `+ Add robot` and click the floor, or use `Add to scenario` on a body in **Robot bodies**.

### Bodies

Built-in bodies:

| Body | Footprint radius | Default max speed |
|---|---|---|
| Delivery rover | 0.38 m | 1.0 m/s |
| Service robot | 0.32 m | 1.0 m/s |
| Mobile base | 0.22 m | 0.8 m/s |
| Humanoid | 0.28 m | 1.1 m/s |

Any URDF robot can be added as a body too (see [URDF robots](#urdf-robots)). Bodies affect looks, footprint and default speed. Motion is always a differential-drive unicycle with acceleration limits.

### Planners

Every simulation step, each robot goes through the same five steps. Only step 4, the local planner, changes with the planner you choose:

![How a robot moves, every simulation step](ros2_ws/src/socnav_bridge/web/docs/img/robot-pipeline.svg "From task to motion: goal, global A* path, lookahead point, local planner, drive")

| Planner | Behaviour |
|---|---|
| `dwa_social` | Dynamic window approach that scores trajectories against predicted people, using an asymmetric personal-space cost (larger in front of fast walkers, larger on their right, so it keeps right). It avoids conversation circles and keeps clear of walls. |
| `social_force` | The robot is a social-force agent with repulsion from predicted human positions |
| `stop_wait` | Follows the path and stops whenever someone is within the comfort distance in front |
| `naive` | Pure path following, ignoring people. A baseline. |
| `external` | Driven by `/cmd_vel` from ROS 2 (Nav2 or your node). Stops if commands are older than 0.5 s of sim time. |

Every planner except `naive` follows an A* global path that treats standing people, conversation circles, queues and parked robots as temporary obstacles, re-planning every 2.5 s and whenever stuck.

![Proxemic zones and the social DWA planner](ros2_ws/src/socnav_bridge/web/docs/img/social-dwa.svg "Left: the proxemic zones the metrics use. Right: social DWA rolls out candidate motions and drives the cheapest one that keeps out of people's way")

> [!TIP]
> All planners share the same drive step and acceleration limits, so a batch comparison in [Results](#results-and-metrics) compares only how they decide. The planner code is in `Sim._plan()` in `web/js/sim.js`.

### Tasks

| Task | Behaviour | Settings |
|---|---|---|
| `goto` | Drive to `goal` | `then`: `stop` (ends the trial), `return` (shuttle), `random` (new random goal) |
| `patrol` | Loop over `waypoints` | Draw them with the tool |
| `random` | Roam random goals | `area` (optional) |
| `follow` | Follow a person at `followDist` | `target` (person id, e.g. `lead-1`) |
| `guide` | Lead a person to `goal`, slowing or waiting when they fall behind | `target` |
| `idle` | Stay put | |

### Tuning

- **Max speed**, **comfort distance** (the personal-space radius used by the social planners) and **social weight** (how strongly people's space counts against reaching the goal quickly).
- **Start** pose (x, z, yaw in degrees) and **goal** can be picked in the viewport.

## Sensors

Every robot carries sensors: 2D lidars, 3D lidars, RGB cameras and RGB-D cameras. They are what a robot driven from ROS 2 perceives (each publishes on its own topic), and View → Sensor rays shows what they measure. The built-in planners don't use them: they plan on the simulation's ground truth.

![A robot's sensors at work in the Sensors scenario](ros2_ws/src/socnav_bridge/web/docs/img/sensors.jpg "View → Sensor rays in the Sensors scenario: the 2D lidar's rays (amber), the 3D lidar's returns on people, walls, columns and the floor (coloured by height), and the RGB-D camera's field of view (green)")

<p align="center">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/sensors_pov.jpg" alt="The POV camera looking through the robot's RGB-D camera, with the lidar returns on people and a column" width="49%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/sensors_camera.jpg" alt="What the RGB-D camera publishes: the colour image and the depth image (near red, far blue, no reading black)" width="49%">
</p>

> [!TIP]
> Load the **Sensors: lidars and cameras** scenario (`sensors`) to see all four kinds on one robot.

### Sensor types

| Type | Measures | ROS 2 topics (in the robot's namespace) | Messages |
|---|---|---|---|
| `lidar2d` | A planar sweep of distances | `scan` when the robot has one 2D lidar, else `<id>/scan` for each | `sensor_msgs/LaserScan` |
| `lidar3d` | Distances on several rows (channels), as points | `<id>/points` | `sensor_msgs/PointCloud2` (x, y, z float32 in the sensor frame) |
| `camera` | A colour image | `<id>/image_raw`, `<id>/camera_info` | `sensor_msgs/Image` (`rgb8`), `CameraInfo` |
| `rgbd` | A colour image and a depth image | `<id>/color/image_raw`, `<id>/color/camera_info`, `<id>/depth/image_raw`, `<id>/depth/camera_info` | `Image` (`rgb8`, and `32FC1` depth in metres), `CameraInfo` |

### Where a robot's sensors come from

1. **The scenario**: the robot's `sensors` list, if it has one (see [the fields](#sensors-in-a-scenario-file)).
2. **Its body**: for a URDF robot, the sensors found in its URDF when it was imported (below).
3. **Otherwise** one 2D lidar: `lidar`, 360°, 720 rays (0.5°), 12 m, 10 Hz, 0.3 m above the floor, frame `base_scan`, topic `scan`. All built-in bodies have this one.

### Sensors found in a URDF

When a URDF robot is imported (in the page, from the library or from `/robot_description`), its sensors are found and listed under **Robot bodies** in the Robots window. Every robot of that body gets them.

- **Gazebo sensor blocks** come first: `<gazebo reference="link"><sensor type="...">` with type `camera`, `depth`, `rgbd_camera`, `ray`, `gpu_ray`, `lidar` or `gpu_lidar`. The field of view, image size, clip distances, update rate, scan angles, samples (horizontal and vertical) and range are read from them.
- **Otherwise links are recognised by name** and by the names of their mesh files: `laser`, `lidar`, `scan`, `hokuyo`, `sick`, `rplidar` (2D lidar); `velodyne`, `ouster`, `hesai`, `livox`, `mid360` (3D lidar); `depth`, `rgbd`, `realsense`, `orbbec`, `gemini`, `kinect`, `zed` (RGB-D); `camera`, `cam`, `rgb` (camera). A camera link with `color` or `depth` frames under it is an RGB-D camera.
- **Frames that are not sensors are skipped**: optical frames, mounts, holders and brackets, and `virtual` frames such as a merged-scan frame. Of a sensor link and a frame without geometry below it, the frame is taken, since it is usually where the data comes from (Livox's `livox_frame`, 47 mm above the mount).
- **Known models** set realistic parameters. The model can be named in the link, its parents or its meshes, or, for a robot with one sensor of that kind, in a comment in the URDF (for example `<!-- ... Orbbec Gemini 335L camera -->`):

| Model | Type | Field of view | Resolution | Range / depth |
|---|---|---|---|---|
| Livox Mid-360 | 3D lidar | 360° × −7…52° | 40 rows × 500, non-repetitive | 0.1–40 m |
| Livox Mid-70 / Avia | 3D lidar | 70° × ±35° | 100 × 100, non-repetitive | 0.1–90 m |
| Velodyne VLP-16 | 3D lidar | 360° × ±15° | 16 rows × 1800 (0.2°) | 0.9–100 m |
| Ouster OS1-32 | 3D lidar | 360° × ±22.5° | 32 rows × 1024 | 0.3–120 m |
| Hesai XT32 | 3D lidar | 360° × −16…15° | 32 rows × 1000 | 0.05–120 m |
| SICK TiM5xx (TiM571) | 2D lidar | 270° | 811 rays (0.33°), 15 Hz | 0.05–10 m (25 m) |
| Hokuyo UTM-30LX | 2D lidar | 270° | 1081 rays (0.25°), 40 Hz | 0.1–30 m |
| Hokuyo URG-04LX | 2D lidar | 240° | 683 rays (0.35°) | 0.02–5.6 m |
| LDS-01 (TurtleBot3) | 2D lidar | 360° | 360 rays (1°), 5 Hz | 0.12–3.5 m |
| RPLIDAR | 2D lidar | 360° | 720 rays (0.5°) | 0.15–12 m |
| Orbbec Gemini 335L | RGB-D | 90° × 64° | 640 × 400 | 0.17–10 m |
| Intel RealSense D435 | RGB-D | 87° × 56° | 848 × 480 | 0.2–10 m |
| Kinect-class (Kinect, Xtion, Astra) | RGB-D | 60° × 47° | 640 × 480 | 0.6–8 m |
| Stereolabs ZED | RGB-D | 110° × 70° | 672 × 376 | 0.3–20 m |

Anything else gets the generic parameters of its type: 2D lidar 360°, 720 rays, 12 m; 3D lidar 16 rows × 1024, ±15°, 30 m; camera 60°, 640 × 480; RGB-D 87°, 640 × 480, depth 0.2–10 m. Rates are 10 Hz unless the table says otherwise.

- **Mounts** come from the URDF's joints (all at zero), relative to its root link, so sensors sit exactly where the model has them, tilted and upside down included. The bundled TurtleBot3, for example, gets its LDS-01 at `base_scan`, 0.18 m up.

> [!NOTE]
> URDF has no standard place for a camera's field of view; only Gazebo blocks carry one. Without them, the field of view comes from the model table or the generic values. Check the **Sensors** card of the robot and correct it there if needed.

### Editing sensors

Each robot card in the **Robots** window has a **Sensors** card. Until you change anything, it lists the body's sensors. **Customise** copies them into the scenario, where you can:

- switch each one on or off, rename it, change its **Type** (an RGB camera into an RGB-D one, a 2D lidar into a 3D one: the name, mount, frame and rate stay, the rest takes the new type's defaults), or remove it;
- set its mount (x forward, y left, z up in metres, and roll, pitch, yaw in degrees, in the robot's base frame, like a URDF joint), field of view, rate, range and number of rays, channels and vertical field of view (3D), image size and depth range (cameras), and its ROS frame;
- add a sensor: pick its type under **New sensor** and click **+ Add sensor**.

There is no separate save step. Every edit applies at once (the scenario restarts) and becomes part of the scenario, so **File → Save scenario file** keeps it. **Use the body's sensors** throws the customisation away.

For a URDF robot, **Save to the … body** makes the sensors part of the robot body instead: every robot of that body gets them, in every scenario, also after a reload. They are kept in this browser, and **Robot bodies** marks them as saved. **Use the URDF's sensors** in the Sensors card goes back to the ones found in the URDF.

### Seeing what they measure

**View → Sensor rays** (off by default) draws, for every robot:

| Sensor | Drawn as |
|---|---|
| 2D lidar | A dot at each return (red) and rays to them (amber; every second or third ray when there are many) |
| 3D lidar | A dot at each return, coloured by height: blue at the floor, through green and yellow, to red at 3 m and above |
| Camera | Its field of view, 2 m deep (cyan) |
| RGB-D camera | Its field of view, as deep as its depth range up to 3 m (green) |

Every return of every sweep is drawn, so what you see is what is published: the rings a 3D lidar draws on the floor, the outline of a person's legs in a 2D scan, and the shadow a person casts on the wall behind them.

### Camera images

**View → Camera images** (or **Images** on a camera in the Sensors card) opens a window with what a camera publishes: the colour image and, for an RGB-D camera, the depth image (near red, far blue, black where there is no reading, with the depth range under it). Pick the camera at the top. The images are live, up to 30 a second, while the window is open: they are drawn on the GPU without reading pixels back, cost about 5 ms each on a laptop GPU, and reuse the image made for ROS when the camera has just published one. On ROS 2, view the same images with `rqt_image_view` or RViz.

### Looking through a camera

The **POV** camera (<kbd>4</kbd>) of a robot with a camera looks through that camera: from its mount, turned like it, with its vertical field of view (from its horizontal field of view and its image's aspect ratio). With several cameras, the **View** button on a camera in the Sensors card picks which. Robots without a camera keep the fixed eye height.

### How sensors are simulated

**Lidars are rendered**, the way Gazebo's GPU lidar works. The lidar's field of view is drawn from the sensor into a depth image (in sectors of at most 90°, at about 1.5 pixels per ray), and each ray reads its distance where it passes through that image. So a lidar sees exactly what is on screen, in its real shape:

- people's legs, arms and heads in their current pose (a 2D lidar at 0.2 m sees two legs, not a disc);
- furniture, columns, trees, kiosks, other robots and imported world meshes;
- the floor and the ceiling: a 3D lidar's downward rows draw rings on the floor, its upward rows hit the ceiling.

Distances are exact on flat surfaces, right up to their edges. In an empty room every floor return of a VLP-16 is within 1 cm of the floor, and no point floats between a person and the wall behind them. The robot's own body is not seen, and neither are details a lidar couldn't resolve (eyelashes, eyebrows, the soft edges of hair). Each range gets a little noise (`noise`, about 1 cm).

**Resolutions are the real sensors'**: a VLP-16 gives 28,800 points per sweep, a Mid-360 20,000 (shifted a little every sweep, like its non-repetitive pattern), a TiM571 811 rays.

**Where nothing is rendered** (the headless runner, or while the page's tab is hidden), lidars cast rays against a simpler model instead:

- walls, as high as the ceiling indoors (outdoors the edge of the walkable area counts as 1 m);
- furniture, each type with its height;
- the floor and the ceiling;
- people as upright cylinders: 1.72 m tall, 1.3 m seated, 1.25 m for children;
- other robots, as tall as their body;
- imported world meshes, as 1.8 m.

**Cameras** render the same 3D scene from the sensor, with the screen's lighting, tone mapping and colours but without its ambient occlusion and bloom. The robot's own body and the overlays are hidden. Depth is the distance along the camera's viewing axis in metres, NaN outside the depth range.

**Rates** are in simulation time, so a sensor at 10 Hz gives 10 measurements per simulated second at any speed setting. Each sensor starts at its own point of its period, so they don't all measure in the same frame (real sensors aren't synchronised either).

**Cost**: lidars run only while ROS is connected or Sensor rays is on. Cameras render for ROS only while it is connected, and for the Camera images window only while it is open. Times measured on a laptop RTX 2000 in the Sensors scenario (and, for the large building, the INRIA world):

| Measurement | Time |
|---|---|
| One 2D lidar sweep | about 2.5 ms (3.6 ms in the INRIA building) |
| One 16-channel 3D lidar sweep | about 8 ms |
| One RGB-D image for ROS (colour and depth, read back from the GPU) | about 8 ms |
| One RGB-D image in the Camera images window (stays on the GPU) | about 5 ms |

With Shelfy (two TiMs, a Mid-360 and an RGB-D camera) and a second robot, every topic is published at its full rate in real time, and with Sensor rays on the page still runs at about 60 fps. On a slower GPU, if it gets slow, lower `rate` or `samples` in the Sensors card.

### Sensors on ROS 2

- **Topics** are listed in the table above, in the robot's namespace (none for the first robot, `/<id>/` for the others). The ROS 2 window lists every robot's sensor topics.
- **Frames**: a sensor publishes in its `frame` (for URDF robots, the link it was found on); cameras publish in their optical frame (z forward, x right, y down), the URDF's own (such as `camera_color_optical_frame`) or `<frame>_optical_frame`. For robots other than the first, every frame is prefixed with `<id>/`, like `odom` and `base_link`.
- **Static TF**: the bridge publishes, on `/tf_static`, the fixed joints of a URDF robot (as `robot_state_publisher` would), each sensor frame the URDF doesn't have, from the sensor's mount, and each camera's optical frame. `robot_state_publisher` with the same URDF publishes the same transforms, so running it as well does no harm.
- **`camera_info`** describes a pinhole camera without distortion: `fx = fy = (width / 2) / tan(hfov / 2)`, centred.

> [!IMPORTANT]
> The default 2D lidar publishes `scan` in its own frame, `base_scan`, 0.3 m above `base_link`, not in `base_link` itself. The bridge publishes the transform between them, so Nav2 and RViz pick it up without changes.

### Sensors in a scenario file

`robots[].sensors` is a list of sensors. Leave it out to use the body's.

```json
"sensors": [
  { "id": "lidar", "type": "lidar2d", "frame": "base_scan", "xyz": [0, 0, 0.3], "hfov": 360, "samples": 360, "rangeMax": 12 },
  { "id": "camera", "type": "rgbd", "frame": "camera_link", "xyz": [0.12, 0, 1.22], "rpy": [0, 10, 0], "hfov": 87, "width": 640, "height": 480, "depthMax": 6 }
]
```

| Field | Types | Default | |
|---|---|---|---|
| `id` | all | type name | Name, and the start of its topics |
| `type` | | `lidar2d` | `lidar2d`, `lidar3d`, `camera`, `rgbd` |
| `enabled` | all | `true` | Off: not simulated and not published |
| `xyz`, `rpy` | all | 0 | Mount in the robot's base frame: forward, left, up (m); roll, pitch, yaw (°). A positive pitch tilts it down. |
| `frame` | all | `<id>_link` | ROS frame of its data |
| `optical` | cameras | `<frame>_optical_frame` | ROS frame of its images |
| `rate` | all | 10 | Measurements per second of simulation time |
| `hfov` | all | 360 / 60 / 87 | Horizontal field of view (°) |
| `samples` | lidars | 720 (3D: 1024) | Rays per sweep (per row in 3D) |
| `rangeMin`, `rangeMax` | lidars | 0.05–12 (3D: 0.1–30) | Valid range (m) |
| `noise` | lidars | 0.01 | Range noise (m) |
| `channels`, `vfov` | `lidar3d` | 16, [−15, 15] | Rows, and their elevation range (°) |
| `pattern` | lidars | `grid` | `nonrepetitive`: the rays shift by a random fraction of a step every sweep and cover the field of view over time (Livox) |
| `width`, `height` | cameras | 640, 480 | Image size (px); the vertical field of view follows from the aspect ratio |
| `near`, `far` | cameras | 0.05, 60 | Clip distances (m) |
| `depthMin`, `depthMax` | `rgbd` | 0.2, 10 | Valid depth (m) |
| `topicOverride` | all | | Use this topic instead of the default |

## Conversations and speech

Robots and people can stop and talk to each other: standing, or with the person staying seated. Either one can start. A person a robot asks can say yes or no. What anyone says appears in a speech bubble above them and plays through the computer's speakers. Conversations can be fully scripted (dialogues spoken with text to speech), fully driven from ROS (your dialogue system sends the text and audio), typed in the page, or any mix of these.

![A robot and a visitor talking in the plaza](ros2_ws/src/socnav_bridge/web/docs/img/talk.jpg "Conversations: info robot in a plaza. The robot answers a visitor; its line is shown above it and spoken with text to speech")

### How a conversation goes

![Phases of a conversation](ros2_ws/src/socnav_bridge/web/docs/img/conversation.svg "The phases of a conversation, and the events published on /interaction/state")

| Phase (event) | What happens |
|---|---|
| Robot approaching (`approach`) | A robot that asks from further away than `callDist` (4 m between bodies) first drives towards the person. The person carries on and has not noticed it yet. |
| Asking (`asking`) | The robot stops and turns to the person, and says its opening line if its dialogue starts with the robot. The person stops, looks at the robot and decides (see [Answering](#answering)). |
| Declining (after `declined`) | The person shakes their head, says their `decline` line if they have one, and carries on. |
| Coming together (`joining`) | One of them walks up to the other, to `talkGap` (0.8 m between bodies). |
| Talking (`talking`) | They face each other. Whoever is speaking uses the talking animation, standing or seated, and people listening to the robot nod now and then. The dialogue runs one line at a time. |
| Ended (`ended`) | Both go back to what they were doing. For `cooldown` (30 s) the person neither starts a conversation by themselves nor is chosen by one that starts by itself. |

Every phase change is also published on `/interaction/state`, with a few more events (`started`, `accepted`, `declined`, `error`). See [Conversation events](#conversation-events).

Who walks up to whom:

- A person who is **sitting**, standing in a **conversation circle** or **queuing** stays where they are, and the robot comes to them. It picks a spot in front of them if there is room (beside them at a desk).
- Otherwise the one who started walks up: the robot when it asked, the person when they called the robot over. The robot stops and waits for them.
- A robot on the **External (ROS 2 cmd_vel)** planner is driven by your controller, so the simulator never moves it. A person who can walk goes to it. For a seated person, your controller has to bring the robot within talking distance; the conversation waits up to `joinTimeout` (45 s) and then fails.
- A person who calls a robot over without walking to it (sitting, in a circle or in a queue) raises a hand and waves until it arrives.

While they talk, the robot's light turns violet and pulses with its voice, a dashed violet line on the floor joins the two (`View → Conversation links`), and both get name labels.

### Starting a conversation

- **Talk window** (`Talk` menu, or `T`): choose the robot (or the nearest free one), the person (a specific person, the nearest free person, or the nearest in a group), who starts, how the person answers and, optionally, a dialogue. Then click `Start`. The inspector also has `Talk to the nearest person` for a robot and `Call a robot over` for a person.
- **Script events**: the `interact` action, with any trigger. For example, the robot asks whoever comes within 2 m:

  ```json
  { "when": { "robot": "r1", "humanWithin": 2 }, "do": "interact", "robot": "r1", "human": "nearest",
    "dialogue": ["R: Hello! Can I help you?", "H: No thanks, just looking."] }
  ```

  `human` is a person's id or `"nearest"`; `group` picks the nearest free member of a group instead. `"initiator": "human"` makes the person start. The event can also carry `respond`, `accept`, `decline` and the timing fields below.

- **By themselves**: give a person group or a robot an `interaction.initiate` chance. Each time a person and a robot come within `range` (3 m between bodies) of each other counts as one encounter, and the chance is drawn once per encounter. The draws use their own random stream from the scenario seed, so the same seed replays the same conversations, and conversation settings never change anything else in a run.
- **From ROS**: publish on `/interaction/start` (see [Speech and conversation topics](#speech-and-conversation-topics)).

A robot or person can be in one conversation at a time.

### Answering

How a person answers a robot that asks is the `respond` setting of their group, or of the conversation itself:

| `respond` | The person |
|---|---|
| `random` (default) | Agrees with chance `accept` (0.75), after a short pause to think. Drawn from the scenario seed. |
| `ros` | Waits for an answer from `/interaction/response`, or from the `Accept` / `Decline` buttons in the Talk window or the inspector. Without an answer within `responseTimeout` (20 s), they decline. |
| `accept`, `decline` | Always agrees, or always declines. |

An answer can arrive early, while the robot is still approaching; it counts once the robot asks.

### Dialogues

A dialogue is a list of turns, one per line:

```text
R: Hello! Can I help you find something?
H: Yes, where is the museum?
R: Walk straight ahead and turn right after the fountain.
H: [wait 15]
R: Enjoy your visit.
```

- `R:` is the robot and `H:` the person. Scripted lines are spoken with text to speech.
- `[wait 15]` waits up to 15 s for that side to say something from ROS or the Talk window, then carries on. This mixes a script with a live party, for example a scripted visitor talking to a robot whose answers come from your dialogue system.
- Each line starts 0.4 s (`turnGap`) after the previous one has finished playing. In JSON a line can also be an object, `{ "who": "robot", "text": "...", "pause": 1.5 }`, with its own pause after it.
- A line the one who starts has first is their opening line: the robot says it as it asks, and the person as they call the robot over.

Which dialogue a conversation uses:

1. Its own: from the `interact` event, the Talk window or `/interaction/start`.
2. Otherwise the robot's (`robots[].interaction.dialogue`) when the robot starts, and the person's group's (`humans[].interaction.dialogue`) when the person starts. Each falls back to the other.
3. A list of several dialogues (a list of lists) gives alternatives. They are used in a shuffled rotation, so none comes round again until all have been used, and never the same one twice in a row. Lists of `decline` lines rotate the same way. The order comes from the scenario seed for scripted and random-start conversations, so runs replay. For conversations started in the page or from ROS it is random, so repeated tests hear different dialogues.

   Give every group that may talk its own dialogues. A group without any falls back to the robot's dialogue, which is written for the robot's side of a conversation.

Without any dialogue the conversation is **free**: lines come from the Talk window or ROS. It ends after `timeout` seconds (30) in which nobody says anything (`0` = never), or when you end it.

### Speech: text, audio and text to speech

| Where a line comes from | Shown above the speaker | Audio | Sent to ROS |
|---|---|---|---|
| Scripted dialogue, `say` events | yes | text to speech | the speaker's `audio` (WAV) and `audio_text`, `/sim/speech` |
| Typed in the Talk window | yes | none: typed lines are never spoken | the speaker's `audio_text`, `/sim/speech` |
| A robot's or person's `audio_text` / `audio` topic | yes | the audio you send, if any | `/sim/speech` |

**Text to speech** for scripted lines comes from, in order:

1. The ROS bridge, when the page is connected to it. It uses Piper if it is set up, else `espeak-ng`, `espeak`, `pico2wave` or `festival` (parameter `tts_engine`, default `auto`), and also publishes the audio on the speaker's `audio` topic, so your robot software hears scripted people as audio as well as text.
2. `serve.py`, without ROS, with the same engines.
3. The browser's own voices.
4. Nothing: the line is shown as text only.

> [!TIP]
> **Piper** gives natural neural voices and is the recommended engine. Set it up once with the commands below; without it, `sudo apt install espeak-ng` gives a robotic but working voice.

Set Piper up once:

```bash
python3 tools/tts/setup_piper.py                # 4 female, 4 male, 2 robot voices, about 850 MB with Piper itself
python3 tools/tts/setup_piper.py --set small    # 1 voice of each kind, about 430 MB
python3 tools/tts/setup_piper.py --add en_GB-alba-medium:female   # one more voice from huggingface.co/rhasspy/piper-voices
```

It installs Piper into its own virtual environment and downloads the voices into `~/.local/share/socnav_sim/piper` (or `$SOCNAV_PIPER_HOME`). Piper's Python packages (numpy 2, onnxruntime) never mix with the Python ROS uses. Then restart `serve.py` or the bridge: they say `Text to speech for scripted lines: piper (10 voices)`. Piper runs as a small helper process that keeps voices loaded, so a line takes a fraction of a second after the first one in each voice. Without the setup, `sudo apt install espeak-ng` gives a robotic but working voice.

Every person sounds different. The voice follows their character: a woman's voice for women and girls, a man's for men and boys. Children speak higher and older people slower, and each person gets their own voice from the pool, with their own speed. Robots speak with the robot voices.

To choose a voice, give a robot or a person group a `voice`:

```json
"voice": { "model": "en_GB-jenny_dioco-medium", "rate": 150, "pitch": 55 }
```

- `model` picks a downloaded Piper voice.
- `engine` makes this agent use another engine when it is available, for example `"engine": "espeak"` for a robot that should sound like a machine.
- `variant` (espeak's `m1`–`m7`, `f1`–`f5`, `klatt`, `whisper`...) and `lang` apply to espeak.
- `pitch` runs 0–99, with 50 being the voice's own pitch; `rate` is in words per minute.

**Sound** plays through the computer's default speakers. The sound button or <kbd>M</kbd> switches speech on and off, and the Talk window has a volume slider. Switching sound off stops playback only: text to speech is still published on ROS.

> [!IMPORTANT]
> Browsers only allow a page to play sound after you click or press a key on it. Until then the sound button in the play controls is amber and lines are shown as text only.

**Timing**: a scripted line lasts until its audio has played, so the conversation keeps pace with the voices. Without audio (sound off, no engine, or the browser not allowed to play sound yet), a line lasts its estimated length, about 165 words a minute of simulation time. Batch runs and headless runs always use the estimate.

**Bubbles** sit above the speaker's name label and show who is speaking and where the line came from (`typed`, `ROS`; scripted lines have no tag). A line that arrives as audio first shows 🔊 until its text arrives.

**Audio and text from ROS** for the same robot or person are joined into one line when they arrive within 2.5 s of each other, in either order. Audio that arrives while that agent's earlier audio is still playing is queued behind it and plays without a gap, so you can stream a reply in chunks. Different speakers can talk at the same time.

### Speech and conversation topics

Each robot and each person has two speech topics. Messages you publish there are played and shown in the simulator, and the bridge publishes there what the simulator makes them say. The bridge ignores its own messages when they come back to it.

| Topic | Type | |
|---|---|---|
| `[/<robot>]/audio` | std_msgs/UInt8MultiArray | Audio of what the robot says. The first robot uses `/audio`, like `/cmd_vel`. |
| `[/<robot>]/audio_text` | std_msgs/String | Text of what the robot says |
| `/humans/<person>/audio` | std_msgs/UInt8MultiArray | Audio of what the person says |
| `/humans/<person>/audio_text` | std_msgs/String | Text of what the person says |
| `/interaction/start` | std_msgs/String | Start a conversation (in) |
| `/interaction/response` | std_msgs/String | A person's answer (in) |
| `/interaction/end` | std_msgs/String | End conversations (in) |
| `/interaction/state` | std_msgs/String (JSON) | Every change of every conversation (out, latched) |
| `/sim/speech` | std_msgs/String (JSON) | Every line anyone says (out) |

- **Audio** messages hold a whole audio file in `data`: WAV, MP3, OGG or FLAC, anything the browser can decode. Raw 16-bit little-endian PCM also works, at the bridge's `audio_rate` (16000 Hz) and `audio_channels` (1). The bridge's own audio is WAV, with `layout.dim[0].label` set to `audio/wav`.
- **Person names** in topics have every character other than letters, digits and `_` replaced by `_`: `walkers-3` uses `/humans/walkers_3/audio_text`. Commands accept ids written either way. With very large crowds, `human_topics:=false` turns the per-person topics off.
- **`/interaction/start`**: two ids, the first of which starts. `r1 guest-1` means the robot asks, and `guest-1 r1` means the person calls the robot over. `r1` alone (or `r1 nearest`) makes the robot ask the nearest free person, and `guest-1` alone makes the person call the nearest free robot. JSON gives every option: `{"robot": "r1", "human": "nearest", "group": "visitors", "initiator": "robot", "respond": "ros", "accept": 0.5, "dialogue": ["R: Hello!", "H: [wait 20]"], "decline": "No thanks", "timeout": 0}`.
- **`/interaction/response`**: `guest-1 accept` or `guest-1 decline`. `accept` alone answers the first conversation that is waiting. In JSON: `{"human": "guest-1", "accept": true}`.
- **`/interaction/end`**: a conversation id (`c2`), a robot or person id (ends theirs), or `all` / empty.
- **`/interaction/state`**: one JSON message for every change in every conversation. See [Conversation events](#conversation-events) below.
- **`/sim/speech`**: `{t, id, agent, kind, text, source, interaction, tts, topic}` with `source` one of `script`, `gui` or `ros`. Audio from ROS that arrived before its text is published again with `"update": true` once the text is in.

### Conversation events

`/interaction/state` gets one message each time a conversation changes. It is latched, so a node that starts late still receives the most recent event. Each message names its `event`:

| Event | When it is sent | What happens |
|---|---|---|
| `started` | A conversation was created: in the page, by a script event, by a random start or on `/interaction/start` | Always the first event of a conversation. It carries the conversation's `id` (`c1`, `c2`...), `robot`, `human` and `initiator`. |
| `approach` | The robot started it but is further than `callDist` (4 m) from the person | The robot drives closer. The person carries on and has not noticed it yet. Only sent when a robot starts from far away. |
| `asking` | The robot is close enough to ask | Both stop. The robot says its opening line if its dialogue starts with one, and the person decides. With `respond: ros` this is the moment to publish an answer on `/interaction/response`. |
| `accepted` | The person said yes | `by` tells who decided: `random`, `accept`, `ros` (from `/interaction/response`) or `gui` (the Accept button). `joining` follows. |
| `declined` | The person said no | `by` is `timeout` when no answer came within `responseTimeout`. The person shakes their head and says their `decline` line if they have one; then `ended` follows, with outcome `declined`. |
| `joining` | They come together | One walks up to the other until they are `talkGap` (0.8 m) apart (see who walks, above). When a person starts the conversation, this comes straight after `started`, with no asking. |
| `talking` | They are close enough and face each other | The dialogue runs, or lines come from ROS and the Talk window. |
| `ended` | It is over | Both go back to what they were doing. `outcome` says how it ended and `reason` gives details (below). |
| `error` | A command on `/interaction/start`, `/response` or `/end` could not be carried out | For example an unknown id, someone already in a conversation, or no conversation waiting for an answer. Carries `command` and `error` instead of the conversation fields. |

Typical sequences:

| Situation | Events |
|---|---|
| The robot asks someone far away, who agrees | `started` → `approach` → `asking` → `accepted` → `joining` → `talking` → `ended` |
| The robot asks someone nearby, who declines | `started` → `asking` → `declined` → `ended` (outcome `declined`) |
| A person calls the robot over | `started` → `joining` → `talking` → `ended` |

Fields of every conversation event:

| Field | |
|---|---|
| `t` | ROS time of the event (simulation time plus the trial offset, like every stamp) |
| `event` | One of the events above |
| `id` | Conversation id: `c1`, `c2`... in the order they started this trial |
| `robot`, `human` | Who is talking |
| `initiator` | `robot` or `human` |
| `phase` | The phase it is in now: `approach`, `asking`, `declining`, `joining`, `talking` or `ended` |
| `respond` | How the person answers: `random`, `ros`, `accept` or `decline` |
| `decision` | `true` (agreed), `false` (declined) or `null` (not decided, or the person started it) |
| `by` | Who decided: `random`, `accept`, `decline`, `ros`, `gui` or `timeout` |
| `outcome`, `reason` | Set in `ended`: see below |
| `source` | What started it: `script`, `random`, `gui` or `ros` |
| `gap` | Distance between their bodies, in metres |
| `line`, `lines` | Dialogue progress: lines said so far, and lines in the dialogue (0 for a free conversation) |
| `t0` | Simulation time it started |

Outcomes in `ended`:

| Outcome | |
|---|---|
| `completed` | The dialogue ran to its end, or a free conversation fell silent for `timeout` seconds after someone had spoken |
| `declined` | The person said no, or did not answer in time (`reason`: `no answer`) |
| `timeout` | A free conversation in which nobody said anything for `timeout` seconds |
| `failed` | They could not get close enough: the robot never got within `callDist`, or they could not come together within `joinTimeout` |
| `aborted` | Someone moved away during the conversation (more than 2.5 m beyond `talkGap` for 2 s), or left the scene |
| `ended` | Ended by `/interaction/end`, the End button or a script; `reason` says which |

An example:

```json
{"t": 1042.3, "event": "accepted", "id": "c3", "robot": "r1", "human": "guest-1", "initiator": "robot",
 "phase": "asking", "respond": "ros", "decision": true, "by": "ros", "outcome": null, "reason": null,
 "source": "ros", "gap": 3.42, "line": 1, "lines": 0, "t0": 35.1}
```

`tools/ros/talk_test.py` runs a whole conversation from ROS and checks every step (see [Tools reference](#toolsrostalk_testpy)). By hand, in the `talk_ros` scenario:

```bash
ros2 topic pub --once /interaction/start std_msgs/msg/String "{data: 'r1 guest-1'}"
ros2 topic pub --once /interaction/response std_msgs/msg/String "{data: 'guest-1 accept'}"
ros2 topic pub --once /audio_text std_msgs/msg/String "{data: 'Hello! How can I help you?'}"
ros2 topic pub --once /humans/guest_1/audio_text std_msgs/msg/String "{data: 'Where is the exit?'}"
ros2 topic echo /interaction/state
```

Sending a WAV file as the robot's voice:

```python
import array, sys, time, rclpy
from std_msgs.msg import UInt8MultiArray
rclpy.init()
node = rclpy.create_node('say_wav')
pub = node.create_publisher(UInt8MultiArray, '/audio', 10)
time.sleep(1.0)  # let the bridge discover the publisher
pub.publish(UInt8MultiArray(data=array.array('B', open(sys.argv[1], 'rb').read())))
time.sleep(0.5)
```

### Conversation settings in the editors

Each group card in **People** and each robot card in **Robots** has a `Conversations` section: how the people answer robots and their chance to accept, the chance to start a conversation and within what range, the dialogue (one turn per line), and what people say when they decline. The **Script** window adds the `Start a conversation` and `Say a line (spoken)` actions.

## URDF robots

Any robot described in URDF can be imported and driven like the built-in bodies. Its meshes are drawn, its drive wheels turn with the robot's motion, and its footprint radius is computed from the model.

### Importing in the browser

`File → Import URDF robot (folder)…`, or `Robots → Import URDF folder…`:

1. Pick the robot's description package folder, for example `turtlebot3_description`, or any folder that contains the `.urdf` and its meshes.
2. The simulator reads the URDF and resolves every `package://pkg/path/to/mesh.stl` and relative path by matching the end of the path against the files you picked.
3. The robot appears under **Robot bodies** with its type key, for example `urdf:turtlebot3_waffle`, plus its footprint radius, height, number of drive wheels and root link.
4. Click `Add to scenario`, then click the floor where it should start.

If a folder has several descriptions, the one with the most links is used and a note says which. To import a different one, use `Import files…` and pick that single `.urdf` with its meshes.

Imported robots are kept in this browser's storage (IndexedDB) and are still there after a reload. `Forget` removes one.

### What is supported

- **URDF**: links, joints (fixed, continuous, revolute, prismatic), visual geometry (box, cylinder, sphere, mesh with scale), materials with colours and textures.
- **Meshes**: STL, COLLADA (`.dae`, including textures), OBJ, glTF/GLB. Meshes that come without normals, or with zero-length ones, get normals computed when they load (without this, such a mesh shows a large black square around the robot). The same applies to imported world meshes.
- **xacro**, simple subset only: `<xacro:arg default>`, `<xacro:property value>`, `$(arg name)`, `${name}` and arithmetic with `pi`. Macros, includes and conditionals are not expanded. Expand those first:

  ```bash
  xacro my_robot.urdf.xacro > my_robot.urdf
  ```

- **Drive wheels** are detected automatically: `continuous` joints, or `revolute` joints with "wheel" in the name, whose axis is the robot's left–right axis. Their radius comes from the wheel link's size, and they spin according to the robot's linear and angular speed.
- **Sensors**: lidars and cameras are found from Gazebo sensor blocks, or from link and mesh names, with their mounts. See [Sensors found in a URDF](#sensors-found-in-a-urdf).
- **Ground placement**: the model is lifted so its lowest point touches the floor. Its root link (usually `base_footprint` or `base_link`) becomes the robot's base frame, including on ROS (`odom → base_footprint`).

> [!NOTE]
> The simulation itself is kinematic: the URDF's joints, inertia and collision geometry don't affect motion. The footprint used for collisions and metrics is a circle around the root link that encloses the model in the ground plane. To override it, set `"radius"` on the robot in the scenario JSON.

### Adding a robot to the library permanently

For robots that should always be available, including to colleagues using your copy:

1. Copy the description into `web/robots/<name>/`, for example `web/robots/my_bot/my_bot.urdf` and `web/robots/my_bot/meshes/...`.
2. Add an entry to `web/robots/index.json`:

```json
[
  {
    "name": "my_bot",
    "label": "My Bot",
    "urdf": "robots/my_bot/my_bot.urdf",
    "packages": { "my_bot_description": "robots/my_bot" },
    "max_speed": 0.6,
    "radius": 0.3
  }
]
```

| Field | Meaning |
|---|---|
| `name` | The type key becomes `urdf:<name>` |
| `label` | Name shown in menus |
| `urdf` | Path to the URDF, relative to the page |
| `packages` | Maps each `package://` name used in the URDF to a folder relative to the page |
| `max_speed` | Default max speed for new robots of this body (m/s) |
| `radius` | Optional footprint override. If set, the model isn't loaded until a scenario uses it, which makes start-up faster. |

The bundled examples are `turtlebot3_burger` (STL meshes, Apache-2.0, from ROBOTIS) and `socnav_diffbot`, a robot made only of URDF primitives that is a good template to copy.

> [!TIP]
> When you run through the ROS 2 bridge, `web/` is installed into the package's share folder. Rebuild with `colcon build` after adding files, or build with `--symlink-install` so edits show up immediately.

### From ROS: `/robot_description`

When the page is connected to the ROS 2 bridge, any URDF published on `/robot_description` is sent to the page and registered as a body named `ros_<robot name>`. This is the topic `robot_state_publisher` publishes on.

The bridge serves `package://` meshes from your ROS installation at `/pkg/<package>/...`, and `file://` meshes at `/file/...` (mesh and texture files only). So a robot from any installed description package works without copying files:

```bash
ros2 launch socnav_bridge sim.launch.py
ros2 run robot_state_publisher robot_state_publisher --ros-args -p robot_description:="$(xacro $(ros2 pkg prefix turtlebot3_description)/share/turtlebot3_description/urdf/turtlebot3_waffle.urdf)"
```

Then use `Robots → Add to scenario` on the new body. The bridge publishes `joint_states` for the wheel joints, so `robot_state_publisher` produces the robot's full TF tree and RViz shows the model.

## Worlds

Below the scenario settings, the **World** window chooses where the scenario takes place.

### Built-in places

| Place | Options | Lighting |
|---|---|---|
| City plaza | Size (w × d) | Day, sunset, overcast, night (street lamps) |
| Hallways | Layout (straight, L, T, crossroads), width | Bright, warm, dim |
| Rooms with doorway | Door width | Bright, warm, dim |
| Train station hall | | Bright, warm, dim |
| Open-plan office | | Bright, warm, dim |
| Warehouse | | Bright, warm, dim |
| Custom layout / mesh | See below | Indoor or outdoor sets |

`Floor` overrides the floor material: stone paving, concrete, polished tiles, vinyl, carpet tiles or oak boards. `Furniture` turns the preset's furniture on or off.

### Obstacles

Pick a type from the palette in the World window and click the floor to place it. `Rotation` applies to new placements, and `Remove by clicking` deletes the nearest obstacle.

The first edit converts the preset's furniture into an explicit list in the scenario (`env.obstacles`), so every item can then be moved or deleted.

| Type | Footprint | Type | Footprint |
|---|---|---|---|
| `pillar` | circle r 0.4 | `column` | 0.8 × 0.8 |
| `tree` | circle r 0.55 | `plant` | circle r 0.35 |
| `bench` | 1.8 × 0.6 | `planter` | 2.4 × 1.0 |
| `table` | circle r 0.6 (with chairs) | `desk` | 3.2 × 2.4 desk pod |
| `shelf` | 8.0 × 1.1 racking | `crate` | 1.2 × 1.0 pallet |
| `counter` | 4.0 × 0.8 | `kiosk` | circle r 0.5 |
| `lamp` | circle r 0.15 (lights up at night) | `bin` | circle r 0.25 |
| `wall` | 3.0 × 0.2 partition | `barrier` | 2.0 × 0.15 queue barrier |
| `glass` | 2.0 × 0.1 full-height glass wall; `"h": 1.1` makes a glass balustrade | `board` | 1.8 × 0.6 whiteboard on wheels |
| `stairs` | 1.4 × 4.0 decorative flight rising along its depth; `"down": true` for a stairwell going down (for stairs people walk, see [Several floors](#several-floors-stairs-elevators-and-doors)) | `elevator` | 2.2 × 2.0 decorative lift doors in a wall block |
| `kitchen` | 3.0 × 0.65 kitchenette with a fridge | `door` | 1.0 × 0.12 door that opens and closes (below) |
| `workdesk` | 1.4 × 1.3 one desk and its chair | `cabinet` | 0.9 × 0.45 tall cabinet |
| `sofa` | 2.0 × 0.85, seats along it | `sign` | blocks nothing: a `label` plate on a wall or over a doorway |

In JSON: `{ "type": "desk", "x": 2, "z": -3, "rot": 90 }`. Circles take an optional `r`; boxes take optional `w` and `d`. Doors, elevators, kitchens, cabinets, sofas and signs face +z before their rotation; `door`, `sign` and `elevator` take a `label`.

**Doors.** A `door` stands in a doorway and swings open away from its front. It blocks the doorway while closed; people and robots replan when it opens or closes.

```json
{ "type": "door", "x": 4.4, "z": -18.15, "w": 0.9, "id": "R3", "label": "R3", "open": false }
{ "type": "door", "x": 15.2, "z": -11.3, "w": 1.4, "rot": 90, "id": "corridor_door", "double": true, "style": "glass", "open": true }
```

| Field | Meaning |
|---|---|
| `id` | Name used to open and close it (the label when not given) |
| `open` | Open when the scenario starts (default closed) |
| `double` | Two leaves |
| `style` | `glass` for glass leaves in an aluminium frame (default wood) |
| `label` | Sign beside the door |

Give the door a doorway: a walk rectangle through the wall where the door stands (see the example below). Open or close it from View → Doors and elevators, by clicking it, with a script event (`{ "t": 20, "do": "door", "door": "R3", "open": true }`), or from ROS (`/sim/control "door R3 open"`).

### Custom layouts

Choose `Custom layout / mesh` and describe the walkable area as a union of rectangles. Overlapping or touching rectangles join into one space, so L, T and U shapes, rooms with corridors and so on are easy to build.

```json
"env": {
  "preset": "custom",
  "walk": [[-9, -6, 9, 6], [9, -1.5, 15, 1.5]],
  "walls": true,
  "outdoor": false,
  "ceiling": 3.2,
  "floor": "vinyl",
  "lighting": "bright",
  "obstacles": [ { "type": "desk", "x": -5, "z": -3 } ]
}
```

| Field | Meaning |
|---|---|
| `walk` | Rectangles `[x min, z min, x max, z max]` in metres. Their union is walkable; everything else is solid. |
| `walls` | Draw walls around the walkable area (default true without a mesh) |
| `outdoor` | Sky, sun and city surroundings instead of a ceiling and indoor lights |
| `ceiling` | Ceiling height for indoor layouts |
| `floor`, `lighting`, `obstacles` | As for the built-in places |

### Several floors, stairs, elevators and doors

A custom layout can have more than one floor. The layout's own `walk`, `voids` and `obstacles` are floor 0. `levels` adds floors above or below it, `storey` metres apart. Level -1 is the floor below.

```json
"env": {
  "preset": "custom", "ceiling": 2.8, "storey": 3.3, "levelLabel": "First floor",
  "walk": [[-6, -12, 15, -10.5], [5, -10.5, 6.4, -8.6]],
  "voids": [[-6, -10.5, 2.75, -7.3]],
  "obstacles": [ { "type": "glass", "x": -1.6, "z": -10.45, "w": 8.7, "h": 1.1 } ],
  "levels": [
    { "level": -1, "label": "Ground floor", "walk": [[-6, -12, 15, -7.3]], "obstacles": [ { "type": "sofa", "x": 0, "z": -7.8, "rot": 180 } ] }
  ],
  "stairs": [ { "x0": 6.4, "z0": -10.4, "x1": 12, "z1": -8.8, "down": "+x", "top": 0, "bottom": -1 } ],
  "lifts": [ { "id": "lift", "label": "Elevator", "cab": [20.75, -11, 23.05, -9.2], "face": "-x", "door": 1.4, "levels": [-1, 0], "at": 0 } ]
}
```

| Field | Meaning |
|---|---|
| `storey` | Floor-to-floor height (default 3.3 m). A lower floor's walls and ceiling stop 0.25 m under the floor above (the slab). |
| `levelLabel` | Name of floor 0 in the View menu |
| `voids` | Rectangles of a floor with no floor in them: open to the floor below, which shows through. Nobody walks into one; edge it with glass balustrades (`"type": "glass", "h": 1.1`). |
| `levels[]` | `{ level, label, walk, voids, obstacles }` for each other floor |
| `stairs[]` | A flight: its rectangle, the way it goes `down` (`+x`, `-x`, `+z`, `-z`), and the floors it joins (`top`, default 0; `bottom`, default `top - 1`). The rectangle is walkable on both floors, so leave the top end open onto the upper floor and the bottom end onto the lower one. Rails keep everyone from stepping on or off at the sides. |
| `lifts[]` | An elevator: the car's rectangle `cab`, the side its doors are on (`face`), the door width, the floors it serves, and the floor the car starts at. Each floor gets landing doors 2.4 m high; the car is big enough for a robot and a few people. |

**Who goes where.** People and robots have a floor. A person or robot on another floor is ignored by everyone: forces, planners, metrics, sensors and conversations only consider those at about the same height. On a flight of stairs the height changes along the flight, and the floor changes half way.

- **People** take stairs. A goal on another floor is planned across floors (A* over every floor, changing floor on the stairs).
- **Robots on wheels cannot take stairs.** Only the humanoid body, or a robot with `"stairs": true` in the scenario, climbs. The others plan on a map where the flights are blocked. When their goal is on another floor, they take an elevator that serves both floors:
  1. drive to the landing in front of its doors and wait there;
  2. drive in once the car stands at their floor with its doors open;
  3. wait in the car until it is sent to the goal's floor, and ride;
  4. get out and go on.

  The robot does not press the buttons itself. Someone has to call the car and send it: a script event (for example the robot asking a person for help, or calling the car when it finds the doors closed, using the `waitingLift` trigger below), `/sim/control` from ROS, or the Doors and elevators pane. Calling a car to the floor it already stands at opens its doors. With `"autoLift": true` in its scenario entry, the robot calls the car and sends it on its own. Without an elevator that serves both floors, the robot waits.
- **Elevators** move at 1.2 m/s. They close their doors first (1.2 s) and take whoever is inside the car with them. The doors open on arrival. Landing doors block the doorway unless the car is at that floor with its doors open.

**On the stairs.** People, and robots that climb, take one step per tread: about 1.7 steps a second going up and 2 going down, fewer for slow walkers. On the INRIA hall stairs (29 cm treads) that is about 0.5 m/s up and 0.6 m/s down, and less on steeper flights with shallower treads. A flight has as many steps of about 17.5 cm as fit its height, each as deep as its length allows. How people move on them is described in [The characters](#the-characters).

**Regions and goals on other floors.** Add `"level": -1` to a region (`spawn`, `goal`, `area`, `at`), a robot's `start` or `goal`, or a waypoint (`[x, z, level]`). Without it, they are on floor 0.

**In the view.** View → Floor shows one floor and those below it. Each person and robot is drawn at their height, and the elevator car moves between floors.

**On ROS 2.** `/map` is the occupancy of floor 0. Poses are published in 2D as before, so a robot on another floor appears at its x, y on the same map. Doors and elevators are controlled with `/sim/control`: `door <id> open|close|toggle`, `lift <id> <level>` (call), `lift <id> open|close|toggle`.

> [!NOTE]
> The INRIA world (World → Place → ★ INRIA) is built this way. Its first floor is traced from the C104 and elevator-area SLAM maps, in their own map frame (`x = map x`, `z = -map y`), so `/map` matches the real map. It has:
> - offices R1–R7 and toilets with doors;
> - a lounge with a curved glass wall;
> - two voids over the entrance hall, edged with glass balustrades;
> - a staircase in the stairwell and another by the elevator;
> - an elevator that serves both floors;
> - a ground floor with reception, a cafeteria, a seminar room and the downstairs hall with the exit;
> - couches in the downstairs hall, the ground-floor lobby and the corridor beside the elevator, where some people sit.
>
> The scenario **INRIA: C104 floor and ground floor** sends a wheeled robot down by elevator and a humanoid up the stairs.

### Importing a world mesh

`File → Import world mesh…`, or `World → Import mesh…`, takes a 3D model of a real place: a building scan, a CAD export or a game-engine level.

- **Formats**: GLB, glTF with embedded data, OBJ, STL.
- **Placement**: GLB and glTF are Y-up. STL and most CAD and ROS meshes are Z-up, so tick `Z is up` (it's set automatically for STL). `Scale` converts units, for example 0.001 for millimetres. `Rotation` and `Position` place it.
- **Floor**: the mesh is lowered so its floor surface sits at height 0. The floor is found by casting rays down and taking the median hit.
- **Occupancy**: the mesh is sliced between 0.1 m and 1.8 m above the floor and rasterized into a 10 cm occupancy grid. Walls, furniture, door frames and table tops become obstacles for people and robots, and the same grid is published as `/map` on ROS.
- **Walkable area**: defaults to the mesh's footprint. Add rectangles under `Walkable area` to restrict it, for example to one floor of a building.

Imported meshes are kept in this browser and referenced as `import:<file name>` in the scenario. For a permanent world, put the file in `web/worlds/` and reference it by path (`"url": "worlds/my_lab.glb"`).

### Adding a world to the library

Add the world to `web/worlds/index.json`. It then appears in the World window's `Place` list, marked ★:

```json
[
  { "key": "my_lab", "label": "My lab", "env": { "preset": "custom", "model": { "url": "worlds/my_lab.glb", "scale": 1 }, "lighting": "bright" } },
  { "key": "corridor_wide", "label": "Wide corridor", "env": { "preset": "corridor", "layout": "T", "width": 4 } }
]
```

The `env` can be any environment: a preset with options, a custom layout or a mesh.

## Scenario files

A scenario is one JSON object. `Script → Scenario JSON` shows the current one: edit it, paste it or load a file, then `Apply`.

`File → Save scenario file` downloads it, and `Script → Copy scenario JSON` copies it. `File → Open scenario file…` loads one.

### Adding a scenario to the library

1. Save the file into `web/scenarios/`, for example `web/scenarios/elevator_lobby.json`.
2. Add it to `web/scenarios/index.json`: `["apartment_tb3.json", "lab_urdf.json", "elevator_lobby.json"]`.
3. Reload. The scenario is in the library and the scenario list, and `#elevator_lobby` in the URL opens it directly. So does `ros2 launch socnav_bridge sim.launch.py scenario:=elevator_lobby`, or publishing `load elevator_lobby` on `/sim/control`.

The key is the file name unless the JSON has a `"key"`.

### Reference

```json
{
  "name": "Elevator lobby",
  "description": "Shown in the library.",
  "seed": 4,
  "duration": 90,
  "endWhenDone": true,
  "env": { "preset": "custom", "walk": [[-6, -4, 6, 4]] },
  "humans": [ { "id": "waiting", "task": "chat", "count": 3, "at": { "x": 2, "z": 0 } } ],
  "robots": [ { "id": "r1", "type": "service", "planner": "dwa_social", "task": "goto",
                "start": { "x": -5, "z": 0, "yaw": 90 }, "goal": { "x": 5, "z": 0 } } ],
  "events": [ { "t": 10, "do": "setGoal", "group": "waiting", "goal": { "x": -5, "z": 3, "r": 1 } } ]
}
```

**Top level**

| Field | Type | Default | |
|---|---|---|---|
| `name`, `description` | string | | Shown in the library |
| `key` | string | file name | Id for URLs and `/sim/control load` |
| `seed` | integer | 1 | Random seed |
| `duration` | seconds | none | Trial length |
| `endWhenDone` | bool | true | End when all `goto`/`stop` robots arrive |
| `env` | object | plaza | See [Worlds](#worlds) |
| `humans`, `robots`, `events` | arrays | [] | Below |

**`humans[]`**

| Field | Type | Default | |
|---|---|---|---|
| `id` | string | p1, p2… | Members are named `<id>-1`, `<id>-2`… |
| `task` | string | `wander` | `wander`, `goto`, `flow`, `patrol`, `chat`, `queue`, `stand`, `sit`, `followRobot` |
| `count` | int | 1 | |
| `speed` | [min, max] m/s | [1.0, 1.4] | |
| `groupSize` | int | 1 (3 for chat) | Walking subgroup or circle size |
| `awareness` | 0–1 | 0.7 | Reaction to robots |
| `distracted` | 0–1 | 0 | Fraction on their phone |
| `carry` | 0–1 | 0 | Fraction carrying a box |
| `walker` | 0–1 | 0 | Fraction with a walking frame |
| `model` | string | `mixed` | `mixed`, `man`, `woman`, `child`, `elder`, `family`, `xbot` (mannequins) |
| `startTime` | s | 0 | |
| `interval` | s | 0 | Stagger between people (`goto`, `flow`) |
| `spawn`, `goal`, `area`, `exit` | region | | `{x, z, r}` or `{x, z, w, d}`, with `level` for another floor |
| `at` | `{x, z}` | | Chat circle centre or queue head |
| `then` | string | `stand` | `goto` only: `stand`, `return`, `loop`, `despawn` |
| `pause` | [min, max] s | [0, 4] | `wander` only |
| `waypoints` | [[x, z], …] | | `patrol` |
| `dir`, `spacing`, `serviceTime` | deg, m, s | 0, 0.8, 6 | `queue` |
| `face` | degrees | | `stand`, `goto`: initial heading |
| `robot`, `followDist` | id, m | first robot, 1.4 | `followRobot` |
| `interaction` | object | | Conversations with robots, see below |
| `voice` | object | from the character | Text-to-speech voice: `{model, engine, variant, pitch, rate, lang}` (see [Speech](#speech-text-audio-and-text-to-speech)) |

**`robots[]`**

| Field | Type | Default | |
|---|---|---|---|
| `id` | string | r1, r2… | The first robot uses root ROS topics |
| `type` | string | `delivery` | `delivery`, `service`, `base`, `humanoid`, or `urdf:<name>` |
| `planner` | string | `dwa_social` | `dwa_social`, `social_force`, `stop_wait`, `naive`, `external` |
| `task` | string | `goto` | `goto`, `patrol`, `random`, `follow`, `guide`, `idle` |
| `start` | `{x, z, yaw, level}` | origin | yaw in degrees; 0 faces +z, 90 faces +x; `level`: its floor (default 0) |
| `goal` | `{x, z, level}` | | `goto`, `guide` |
| `stairs` | bool | humanoid: true, others: false | Whether it can take stairs. Robots that cannot use elevators to reach other floors |
| `then` | string | `stop` | `goto`: `stop`, `return`, `random` |
| `waypoints` | [[x, z], …] or [[x, z, level], …] | | `patrol` |
| `area` | region | whole map | `random` |
| `target` | person id | | `follow`, `guide` |
| `followDist` | m | 1.3 | `follow` |
| `maxSpeed` | m/s | body default | |
| `maxAccel`, `maxTurn` | m/s², rad/s | 0.8, 1.6 | |
| `radius` | m | body default | Footprint override |
| `comfort` | m | 1.0 | Personal-space radius for the social planners |
| `socialWeight` | number | 1.5 | Weight of people's comfort against progress |
| `interaction` | object | | `initiate`, `range`, `dialogue` and the timing fields below |
| `voice` | object | | Text-to-speech voice: `{model, engine, variant, pitch, rate, lang}` |
| `sensors` | list | the body's | Lidars and cameras, see [Sensors in a scenario file](#sensors-in-a-scenario-file) |

**`interaction`** (on `humans[]`, `robots[]`, or an `interact` event, which overrides both): see [Conversations and speech](#conversations-and-speech).

| Field | Type | Default | |
|---|---|---|---|
| `respond` | string | `random` | People: how they answer a robot that asks: `random`, `ros`, `accept`, `decline` |
| `accept` | 0–1 | 0.75 | People: chance of agreeing, with `random` |
| `initiate` | 0–1 | 0 | Chance of starting a conversation per encounter with a robot (people) or a person (robots) |
| `range` | m | 3 | What counts as an encounter: the gap between bodies |
| `dialogue` | lines, or a list of them | | `["R: Hello!", "H: Hi.", "R: [wait 15]"]`; several lists = alternatives |
| `decline` | string or list | | People: what they say when they decline |
| `talkGap` | m | 0.8 | Gap between bodies while talking |
| `callDist` | m | 4 | A robot asks from this far; further away, it drives closer first |
| `timeout` | s | 30 | A conversation without a dialogue ends after this long without anyone speaking (0 = never) |
| `cooldown` | s | 30 | Afterwards the person is left alone this long by conversations that start by themselves |
| `responseTimeout` | s | 20 | `respond: ros`: no answer in this time counts as declining |
| `approachTimeout`, `joinTimeout` | s | 60, 45 | Give up when they cannot get close enough |

**`events[]`**: scripted interactions. Each event fires once, either at a time (`"t": 12`) or when a condition becomes true (`"when": {...}`):

| Trigger | Example |
|---|---|
| Time | `{ "t": 12, ... }` or `{ "when": { "time": 12 }, ... }` |
| Robot near a point | `{ "when": { "robot": "r1", "near": { "x": 0, "z": 0, "r": 2 } }, ... }` |
| Person close to a robot | `{ "when": { "robot": "r1", "humanWithin": 1.5 }, ... }` |
| Robot reached goals | `{ "when": { "robot": "r1", "reached": 1 }, ... }` |
| Robot waiting for an elevator | `{ "when": { "robot": "r1", "waitingLift": "landing" }, ... }` (`"landing"`: outside; `"car"`: inside, waiting to be sent; `true`: either) |

Add `"delay": 3` to run the action 3 s after the trigger (a person answering a moment after the robot asks).

| Action (`do`) | Fields | Effect |
|---|---|---|
| `note` | `text` | Shows a note (and publishes it on `/sim/notes`) |
| `pause`, `end` | | Pause the simulation, or end the trial |
| `setGoal` | `robot` or `group`, `goal` | Send a robot or a whole group somewhere |
| `setSpeed` | `robot` or `group`, `speed` (number or [min, max]) | Change speed: a group slowing down, a robot told to creep |
| `setTask` | `robot` or `group`, `task` + task fields | Switch behaviour, e.g. a waiting group starts to `flow` |
| `spawn` | `humans` (a group) or `robotSpec` (a robot) | Bring in new people or a robot mid-run |
| `remove` | `group` or `robot` | Take them out |
| `interact` | `robot`, `human` (id or `nearest`) or `group`, `initiator`, `dialogue`, `respond`, `accept`, `decline`, ... | Start a conversation (see [Conversations and speech](#conversations-and-speech)) |
| `say` | `robot`, `human` or `group` (its member nearest the robot), `text` | Say a line, spoken with text to speech |
| `door` | `door` (its id), `open`: `true`, `false` or `"toggle"` | Open or close a door |
| `lift` | `lift` (its id), `to` (a level, `"robot"`: the robot's floor, `"goal"`: its goal's floor) and/or `open` | Call an elevator to a floor; open or close its doors |

Example: when the robot gets within 1.5 m of anyone, everyone in `talkers` turns into walkers and a note explains why:

```json
"events": [
  { "when": { "robot": "r1", "humanWithin": 1.5 }, "do": "setTask", "group": "talkers", "task": "wander" },
  { "when": { "robot": "r1", "humanWithin": 1.5 }, "do": "note", "text": "The group breaks up as the robot approaches." }
]
```

Example: the robot asks for help at the elevator, and a moment later someone nearby calls it. Once the robot is in the car, it presses its goal's floor itself:

```json
"events": [
  { "when": { "robot": "r1", "waitingLift": "landing" }, "do": "say", "robot": "r1", "text": "Excuse me, could you call the elevator for me?" },
  { "when": { "robot": "r1", "waitingLift": "landing" }, "delay": 3, "do": "say", "group": "lab", "text": "Sure, here you go." },
  { "when": { "robot": "r1", "waitingLift": "landing" }, "delay": 4, "do": "lift", "robot": "r1", "to": "robot" },
  { "when": { "robot": "r1", "waitingLift": "car" }, "delay": 1, "do": "lift", "robot": "r1", "to": "goal" }
]
```

The Script window has a form for adding events without writing JSON, and lists existing events with delete buttons.

### Coordinates

The editor uses metres on the ground plane: `x` to the right and `z` toward the viewer in the default view. Yaw is in degrees, with 0 facing +z and 90 facing +x.

On ROS 2, everything is converted to REP-103: `X = x`, `Y = -z`, `yaw_ROS = yaw - 90°`.

![Simulator and ROS 2 coordinates](ros2_ws/src/socnav_bridge/web/docs/img/frames.svg "Left: the simulator's frame, seen from above. Right: the same in ROS 2. The bridge converts every message")

## Results and metrics

`Results` shows live metrics for the current run, a table of every finished trial, and batch comparisons.

| Metric | Definition |
|---|---|
| Goal | 1 if the robot reached its (first) goal |
| Time (s) | Time to the first goal |
| Min gap (m) | Smallest body-to-body distance to any person during the run |
| < 1.2 m (s) | Time with someone inside the personal zone |
| < 0.45 m (s) | Time with someone inside the intimate zone |
| Contacts | Number of distinct body contacts with people |
| Frozen (s) | Time standing still while it still had somewhere to go (the freezing robot problem) |
| In group (s) | Time inside a conversation circle |
| Path (m) | Distance travelled |
| Avg speed | Mean speed over the run |
| Talks | Conversations that got as far as talking. The JSON and CSV also have `talk_s` (time spent in conversations, from asking to the end), `asked` (conversations the robot started) and `declined` |

While a robot is in a conversation, the person it talks with does not count for min gap or the proxemic zones, and standing still to talk does not count as frozen. A trial does not end while a conversation is going on.

**Batch comparison** runs the current scenario without rendering, once per seed and planner, and reports mean ± standard deviation. Scenarios without a duration run for 60 s.

**Exports**: `Copy trajectories (CSV)` gives `t, kind, id, x, z, yaw, speed, level` at 10 Hz for every robot and person, in editor coordinates (`level`: the floor). `Copy metrics (JSON)` and `Copy trials (CSV)` give the tables.

## ROS 2

The `socnav_bridge` package connects the page to ROS 2 (Humble and Jazzy); see [How it fits together](#how-it-fits-together) for the picture. The README has the complete topic table. Briefly:

- **Out**: `/clock`, `/tf` (`map → odom → base frame`), `/tf_static` (URDF joints and sensor frames), a latched `/map` from the world's occupancy, `odom`, every robot's [sensors](#sensors-on-ros-2) (`scan`, `points`, camera images and `camera_info`), `joint_states` for URDF robots, `sim_goal` (for Nav2), people as markers, poses and JSON ground truth, and metrics.
- **In**: `cmd_vel` (robots on the `external` planner), `goal_pose` (RViz 2D Goal Pose), `plan` (drawn in the view), `/sim/control` (`play`, `pause`, `reset`, `load <key>`, `speed <x>`, `seed <n>`, `door <id> open|close|toggle`, `lift <id> <level>|open|close`), `/sim/scenario` (scenario JSON) and `/robot_description`.
- **Speech and conversations**: `audio` and `audio_text` for every robot and every person (`/humans/<id>/...`), in both directions; `/interaction/start`, `/interaction/response` and `/interaction/end` in; `/interaction/state` and `/sim/speech` out. See [Speech and conversation topics](#speech-and-conversation-topics).
- **Naming**: the first robot uses root topics and frames, so Nav2 and RViz defaults work. Others are prefixed with their id (`/r2/cmd_vel`, `r2/odom`).
- **Nav2**: `ros2 launch socnav_bridge nav2.launch.py` starts a minimal Nav2 stack plus a goal sender that hands each scenario goal to Nav2.

The ROS window in the page shows the topic names for the current scenario and lets you hand any robot over to ROS.

> [!IMPORTANT]
> Only robots on the **External (ROS 2 cmd_vel)** planner follow `cmd_vel`. A robot on a built-in planner is still published (odometry, lidar), but ignores commands from ROS.

### Switching worlds or scenarios while connected

You can change the world, load another scenario or restart at any time; ROS follows along:

- The bridge republishes `/map` (latched) and `map → odom`, and Nav2's global costmap picks up the new map, including a new size.
- Each restart begins a new **trial**. The simulator clock restarts at 0, but ROS time (`/clock`, all stamps) carries on from where it was, so TF buffers, Nav2 and `ros2 bag` never see time go backwards. `/sim/status` reports the current `time_offset` (ROS time = simulator time + offset).
- The scenario goal is published again on `sim_goal`, even if it is the same point. `goal_sender` cancels Nav2's goal from the previous trial, clears both costmaps (so obstacles from the previous world don't linger), waits 1 s of sim time for the costmaps to catch up with the robot's new start pose (`settle_time`) and sends the new goal. A goal given during a trial preempts the running one.
- `sim_goal` is only published for robots ROS drives (`external` planner). In a scenario where the built-in planner drives the robot, Nav2 stays idle instead of chasing a robot that ignores its `/cmd_vel`.
- Laser scans are published one state update (50 ms) after the TF for their stamp. Nav2's costmaps then transform each scan at once. Without this, a costmap could get stuck on an old robot pose after a while, showing as `Failed to make progress`, `Controller patience exceeded` or `extrapolation into the past` errors.
- Robots keep their settings when only the world changes. A robot standing inside a wall in the new world is moved to the nearest free spot. Robots that ROS should drive must use the `external` planner in the new scenario too.

### Running on past the end, and in the background

- While ROS is connected, a trial that reaches its end (duration, goal reached or a scripted `end`) adds its metrics to Results and then **keeps running** instead of pausing. Without ROS it pauses.
- The simulation and the ROS stream keep going when the browser tab is in the background or the window is minimised. Rendering stops until you come back. If your browser still slows it down, start it with `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows` (Chrome/Chromium).

## Extending the code

The simulator is plain JavaScript modules with no build step. Edit a file, reload the page.

| File | Role |
|---|---|
| `js/sim.js` | Simulation core: grid and A*, people (social force, tasks), robots (planners, tasks), events, metrics, lidar, speech lines. Runs without a browser too (Node). |
| `js/sensors.js` | Sensors: types, known models, detection in URDFs, mounts, the hub that runs them at their rates, and the ray caster lidars fall back on where nothing is rendered. Runs without a browser too. In the page, lidars and cameras are rendered by `render.js` (`lidarScan`, `captureCamera`). |
| `js/interact.js` | Conversations: phases, answers, who walks to whom, dialogues, conversations that start by themselves, and the `/interaction/start`, `response` and `end` commands (`Interactions.command`). Runs without a browser too. |
| `js/speech.js` | Where speech goes: lines to ROS and to text to speech (bridge, the page's server, or the browser), speech from ROS onto its robot or person |
| `js/voice.js` | Speech playback through the speakers (Web Audio) and the browser-voice fallback |
| `js/env.js` | Environment presets, obstacle types, custom layouts |
| `js/scenarios.js` | Built-in scenario library |
| `js/render.js` | three.js renderer: lighting, materials, people animation, robots, overlays, cameras, and the rendered sensors (GPU lidars, camera and depth images) |
| `js/props.js` | Procedural furniture and built-in robot models |
| `js/materials.js` | Procedural PBR floor and wall materials |
| `js/urdf.js` | URDF loading, xacro subset, wheel detection, imported robot storage |
| `js/world.js` | World mesh import and occupancy slicing |
| `js/ros.js` | ROS 2 bridge protocol (browser side) |
| `js/main.js` | User interface: menus, windows, editors, files, speech bubbles, the Talk window |
| `socnav_bridge/tts.py` | Text to speech for scripted lines (engine detection, voices, WAV helpers); used by the bridge and `serve.py` |
| `socnav_bridge/piper_worker.py` | The Piper helper process, run with Piper's own Python; keeps voices loaded |
| `tools/tts/setup_piper.py` | Installs Piper in its own virtual environment and downloads voices |

### Adding a planner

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

   Useful helpers: `this.grid.clear(x, z)` (distance to the nearest static obstacle), `this.grid.path(...)`, `this.scan(r)` (simulated lidar), `this.chats` and `this.queues`.

3. It now appears in the Robots window and in batch comparisons.

To use a policy written in Python (for example a learned one), don't add a planner. Set the robot to `external` and drive it over ROS 2; `reactive_controller.py` in the bridge package is a template.

### Adding a human task

Add it to `HUMAN_TASKS` in `sim.js` and handle it in `Sim._humanTask(h, dt)`. Set `h.desired` (desired speed) and call `this._setGoal(h, x, z)` when the goal changes; the social force model does the walking. Add its settings to `panePeople()` in `main.js` if it needs any.

### Adding an obstacle type

Add a footprint to `OBSTACLE_TYPES` in `env.js` (`shape: 'circle'` with `r`, or `'box'` with `w` and `d`). Then add a `case` that builds its 3D model in `makeObstacle()` in `props.js`. It appears in the World window's palette automatically.

### Adding an environment preset

Add an entry to `ENV_PRESETS` and a branch in `buildEnv()` in `env.js` that sets `walk` (rectangles), `obstacles` and `dressing`. For one-off places, a custom layout in `worlds/index.json` is simpler and needs no code.

### Adding a built-in robot model

For a model drawn in code, add a footprint and speed to `ROBOT_TYPES` in `sim.js` and a branch in `makeRobot()` in `props.js`. For a model that exists as URDF, use the robot library instead (see [URDF robots](#urdf-robots)).

### Running the simulation headless

`sim.js` has no browser dependencies, so experiments can run in Node:

```js
import { runHeadless } from './js/sim.js';
import { SCENARIOS } from './js/scenarios.js';
const sc = SCENARIOS.find(s => s.key === 'crossing');
for (let seed = 1; seed <= 20; seed++) console.log(runHeadless(sc, seed));
```

Conversations run headless too: scripted lines then last their estimated length. `sim.talk.start({ robot: 'r1', human: 'nearest' })` starts one from code, `sim.talkEvents` and `sim.transcript` record what happened.

### Checking animations

`tools/check_animation.mjs` loads every built-in scenario in headless Chrome, runs it, pauses it, and checks each person's head and neck: nothing may keep moving while paused or after a trial ends, heads stay within 80° of the body, and no bone rotation may be invalid. Run it after changing `render.js`, characters or animations:

```bash
node tools/check_animation.mjs            # all scenarios, about 5 minutes
node tools/check_animation.mjs doorway    # one scenario
```

It needs Node 22 or newer and Google Chrome or Chromium (set `CHROME=/path/to/chrome` if it isn't found), and exits with status 1 when a check fails.

## Tools reference

Every program that comes with the simulator: what it is for, how to run it and its options. Paths are relative to the repository's root folder, except the ROS nodes, which run with `ros2 run socnav_bridge <name>` after `colcon build` and `source install/setup.bash`.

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
| [`socnav_bridge/tts.py`](#socnav_bridgettspy) | Text to speech from the command line, and an engine check |
| [`socnav_bridge/piper_worker.py`](#socnav_bridgepiper_workerpy) | Piper helper process (started for you) |
| [`tools/people/build_people.sh`](#toolspeoplebuild_peoplesh) | Rebuilds the characters and their clips |
| [`tools/people/blender_people.py`](#toolspeopleblender_peoplepy) | Generates the characters in Blender (run by `build_people.sh`) |
| [`tools/people/fit_skeleton.py`](#toolspeoplefit_skeletonpy) | Moves a character onto the animation skeleton |
| [`tools/people/trim_ual.py`](#toolspeopletrim_ualpy) | Cuts the skeleton and clips out of the animation library |
| [`tools/people/make_clips.py`](#toolspeoplemake_clipspy) | Builds the project's own standing, talking, jogging and running clips |
| [`tools/check_animation.mjs`](#checking-animations) | Checks people's heads and bones in every scenario |
| [`tools/bench_render.mjs`](#toolsbench_rendermjs) | Measures frame times, draw calls and the GPU used |
| [`tools/build_docs.py`](#toolsbuild_docspy) | Rebuilds the in-app documentation page from this file |
| [`tools/docs_screenshots.mjs`](#toolsdocs_screenshotsmjs) | Retakes the screenshots used in this guide and the README |

### Running the simulator

#### `serve.py`

Serves the simulator page on this computer, with no ROS needed, and opens it in the browser. Scripted dialogue is spoken with a text-to-speech engine on this machine if it has one (Piper or espeak-ng), else with the browser's voices.

```bash
python3 serve.py          # http://localhost:8080
python3 serve.py 8081     # another port
```

It needs Python 3.7 or newer and nothing else. It listens only on this computer (127.0.0.1 and ::1). Besides the page, it answers `GET /tts` (which engine there is) and `POST /tts` (`{"text", "voice"}` → WAV) for the page.

#### `sim.launch.py`

```bash
ros2 launch socnav_bridge sim.launch.py [argument:=value ...]
```

Starts the bridge, RViz and, after 2 s, the simulator page in the default browser. Optionally it also starts the example controller.

| Argument | Default | Meaning |
|---|---|---|
| `ws_port` | `9095` | WebSocket port the page connects to |
| `http_port` | `8080` | Port serving the simulator page |
| `scenario` | `ros_nav2` | Scenario the page opens with |
| `root_robot` | `auto` | Robot on root topics and frames (`auto` = the first robot) |
| `cmd_vel_stamped` | `false` | Expect `geometry_msgs/TwistStamped` on `cmd_vel` |
| `web_root` | (installed page) | Serve the page from another folder, e.g. the source tree while editing |
| `rviz` | `true` | Start RViz with `rviz/socnav.rviz` |
| `open_browser` | `true` | Open the page with `xdg-open` |
| `controller` | `none` | `reactive` starts `reactive_controller` for the root robot |
| `tts_engine` | `auto` | Text to speech for scripted lines: `auto`, `piper`, `espeak-ng`, `espeak`, `pico2wave`, `festival` or `none` |
| `piper_model` | (none) | Voice model (`.onnx`) for a separately installed `piper` program. Not needed after `setup_piper.py` |
| `audio_rate` | `16000` | Sample rate of raw PCM sent on `audio` topics |
| `human_topics` | `true` | `audio` and `audio_text` topics for every person |

#### `nav2.launch.py`

```bash
ros2 launch socnav_bridge nav2.launch.py [argument:=value ...]
```

Everything `sim.launch.py` starts, plus Nav2's controller, planner, behavior server, BT navigator and lifecycle manager (all with sim time), and `goal_sender`.

| Argument | Default | Meaning |
|---|---|---|
| `params_file` | `config/nav2_params.yaml` | Nav2 parameters. The planner's plugin name is adapted to the ROS distribution for you. |
| `scenario`, `rviz`, `open_browser`, `http_port`, `ws_port` | as in `sim.launch.py` | Passed on to `sim.launch.py` |

### ROS 2 nodes

#### `bridge` node

```bash
ros2 run socnav_bridge bridge --ros-args -p ws_port:=9095 -p http_port:=8080
```

Connects the page to ROS 2. It serves the page over HTTP, talks to it over a WebSocket, and publishes and subscribes to everything listed in [ROS 2](#ros-2) and [Speech and conversation topics](#speech-and-conversation-topics). `sim.launch.py` starts it for you; run it by hand to start it without RViz or to set the parameters the launch file doesn't pass on.

| Parameter | Default | Meaning |
|---|---|---|
| `host` | `''` | Address to listen on. Empty means every interface, IPv4 and IPv6. |
| `ws_port` | `9095` | WebSocket port |
| `http_port` | `8080` | HTTP port for the page, `/ros.json` (tells the page the WebSocket port) and `/tts` |
| `web_root` | (installed page) | Folder with the simulator page |
| `root_robot` | `auto` | Robot on root topics and frames |
| `cmd_vel_stamped` | `false` | Expect `TwistStamped` on `cmd_vel` |
| `publish_map_odom` | `true` | Publish the `map → odom` transform. Turn it off when a localization node publishes it. |
| `map_frame` | `map` | Frame of `/map`, `map → odom` and goals |
| `tts_engine` | `auto` | As in `sim.launch.py` |
| `piper_model` | (none) | As in `sim.launch.py` |
| `audio_rate` | `16000` | Sample rate of raw 16-bit PCM received on `audio` topics |
| `audio_channels` | `1` | Channels of raw PCM received on `audio` topics |
| `human_topics` | `true` | Speech topics for every person |

#### `goal_sender` node

```bash
ros2 run socnav_bridge goal_sender --ros-args -p use_sim_time:=true
```

Forwards the scenario goal to Nav2. It reads `sim_goal`, which the bridge publishes at every trial start and goal change, and sends it to Nav2 as a `NavigateToPose` action. Before each goal it clears both costmaps. When a new trial starts it cancels the previous trial's goal, and it retries goals Nav2 rejects while it is still starting up. `nav2.launch.py` starts it for you. See [Switching worlds or scenarios while connected](#switching-worlds-or-scenarios-while-connected).

| Parameter | Default | Meaning |
|---|---|---|
| `goal_topic` | `sim_goal` | Topic the goal comes in on |
| `action_name` | `navigate_to_pose` | Nav2 action to send it to |
| `settle_time` | `1.0` | Seconds of sim time to wait after a new trial before sending the goal |

#### `reactive_controller` node

```bash
ros2 run socnav_bridge reactive_controller --ros-args -p use_sim_time:=true
ros2 run socnav_bridge reactive_controller --ros-args -r __ns:=/r2 -p use_sim_time:=true   # for robot r2
```

A deliberately simple controller that drives a robot without Nav2, meant as a template for your own policy (replace `command()`). It reads `odom`, `scan`, `sim_goal` and `goal_pose`, and publishes `cmd_vel`. It steers toward the goal, is pushed away from lidar returns closer than `clearance`, and slows down when something is in front. The robot must use the `external` planner. `sim.launch.py controller:=reactive` starts it for the root robot.

| Parameter | Default | Meaning |
|---|---|---|
| `max_speed` | `0.7` | Top speed (m/s) |
| `clearance` | `1.2` | Distance (m) below which lidar returns push the robot away |

#### `tools/ros/talk_test.py`

```bash
ros2 launch socnav_bridge sim.launch.py scenario:=talk_ros     # first, in another terminal
python3 tools/ros/talk_test.py                                  # visitors-6 calls r1 over
python3 tools/ros/talk_test.py --robot-asks                     # r1 asks, and visitors-6 accepts over ROS
python3 tools/ros/talk_test.py --no-audio                       # text only
```

Tests the ROS 2 conversation topics end to end, in the `talk_ros` scenario:

1. **Starts a conversation** on `/interaction/start`, prints every [conversation event](#conversation-events) from `/interaction/state`, and waits until the two are talking. Only people accept or decline in the simulator; a robot always takes part, so with the default the visitor walks over and the robot talks with them.
2. **Sends a short dialogue** (the visitor asks where the information desk is and when it closes), line by line: the text on `/humans/visitors_6/audio_text` or `/audio_text`, then the line spoken by text to speech as a WAV on `/humans/visitors_6/audio` or `/audio`. The page joins each line's audio to its text and plays it.
3. **Checks each line** comes back on `/sim/speech`, and waits the length of its audio before the next one.
4. **Ends the conversation** on `/interaction/end`.

It exits with 0 when every line was confirmed and the conversation ended, and with 1 and the reason otherwise: no bridge, an `error` event, or a timeout.

The speech comes from the simulator's own text to speech ([`tts.py`](#socnav_bridgettspy): Piper after `setup_piper.py`, else espeak-ng and the others), with a robot voice for the robot and a woman's or man's voice for the visitor. Without any engine it says so and sends text only.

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

### Text to speech

#### `tools/tts/setup_piper.py`

Installs Piper neural text to speech and downloads its voices. The bridge and `serve.py` use Piper automatically once this has run; restart them afterwards. See [Speech: text, audio and text to speech](#speech-text-audio-and-text-to-speech).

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
| `--home DIR` | Where to install. Default `$SOCNAV_PIPER_HOME`, else `~/.local/share/socnav_sim/piper`. Set `SOCNAV_PIPER_HOME` for the bridge and `serve.py` too if you change it. |

Piper gets its own virtual environment (`venv/`), so its packages never mix with the Python ROS uses. Voices go to `voices/`, and `voices.json` records which are female, male and robot. Each download is checked for size and checksum, and the script ends by running `tts.py --check`. Running it again only fetches what is missing.

#### `socnav_bridge/tts.py`

The text-to-speech module the bridge and `serve.py` share. It also runs on its own, to test an engine:

```bash
python3 ros2_ws/src/socnav_bridge/socnav_bridge/tts.py --check                 # one line per kind of voice
python3 ros2_ws/src/socnav_bridge/socnav_bridge/tts.py --engine piper --check  # check one engine
python3 ros2_ws/src/socnav_bridge/socnav_bridge/tts.py "Hello there" > hello.wav
```

| Option | Meaning |
|---|---|
| `text` | Line to speak, in a robot voice. The WAV goes to standard output. |
| `--engine NAME` | `auto` (default), `piper`, `espeak-ng`, `espeak`, `pico2wave` or `festival` |
| `--check` | Speak a test line as a robot, a woman, a man, a child and an older man, and print the engine, voice and length of each. The exit status is 1 if any fails. |

#### `socnav_bridge/piper_worker.py`

Runs inside Piper's own virtual environment and keeps up to 16 voices loaded, so lines after the first are quick. `tts.py` starts it on first use (the bridge and `serve.py` start it at launch) and talks to it in JSON lines. You never run it yourself.

### Characters and animations

These rebuild what is already in `web/assets/`. You only need them to change or add characters or clips. See [The characters](#the-characters) for what they produce.

#### `tools/people/build_people.sh`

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

#### `tools/people/blender_people.py`

```bash
blender --background --python tools/people/blender_people.py -- <people.json> <out_dir> [key ...]
```

Generates the characters with MPFB, which is MakeHuman for Blender. It runs the body sliders, then adds skin, eyes, hair, clothes and shoes from MakeHuman's CC0 assets. It rigs each character with MPFB's game-engine skeleton, replaces the materials with PBR ones, bakes detail textures with Cycles, and exports `<out_dir>/<key>.glb`. `build_people.sh` runs it; on its own its output is not yet on the animation skeleton. An entry with `from` takes its sliders and assets from a saved MPFB or MakeHuman character (`saved_character` in this file). The repaint options of `edit` are described at `edit_pixels`.

#### `tools/people/fit_skeleton.py`

```bash
python3 tools/people/fit_skeleton.py <character.glb> tools/people/ual_skeleton.glb <out.glb>
```

Moves a character exported by `blender_people.py` onto the animation library's skeleton, so the library's clips play on it. It poses the limbs into the library's T-pose, stands the character on the floor, and rebuilds the skeleton with the library's rest rotations and the character's own bone lengths. Meshes, materials and textures are kept.

#### `tools/people/trim_ual.py`

```bash
python3 tools/people/trim_ual.py UAL1_Standard.glb out.glb Clip[=name][:speed],...
python3 tools/people/trim_ual.py UAL1_Standard.glb ual.glb Walk_Loop=walk:0.975,Sitting_Idle_Loop=sit
```

Copies the skeleton and the named clips out of the Universal Animation Library into a small GLB without the mesh. Each entry is the library's clip name, optionally renamed (`=name`) and given its ground speed in m/s (`:speed`, stored in the clip's extras so the page plays it at the right pace). Constant channels are reduced to one key.

#### `tools/people/make_clips.py`

```bash
python3 tools/people/make_clips.py tools/people/ual_skeleton.glb ros2_ws/src/socnav_bridge/web/assets/anim/stand_run.glb
```

Builds the project's own standing, talking, jogging and running clips on the library's skeleton. These are keyed like an animator would, not captured: the feet follow paths on the floor and are reached by inverse kinematics, the hips, spine, head and arms are keyed as angles, and every clip loops exactly. The numbers (stride, lean, arm swing and so on) are at the bottom of the file.

### Measuring

#### `tools/bench_render.mjs`

```bash
node tools/bench_render.mjs                        # INRIA, office and station
node tools/bench_render.mjs inria_c104 plaza       # these scenarios
GPU=nvidia node tools/bench_render.mjs             # on the NVIDIA GPU of a laptop with two GPUs (Linux)
QUALITY=high W=1920 H=1080 node tools/bench_render.mjs
```

Loads each scenario in headless Chrome on the GPU, lets it run for a few seconds, then times 120 frames (`FRAMES`): posing everyone (`update`), and drawing with the GPU's work finished (`draw`). It prints the medians, the frame rate they allow, the page's own frame rate (60 at most where the display syncs), and the draw calls and triangles of one frame. The first line names the GPU the browser used. `GPU=swiftshader` measures software WebGL instead. Use it before and after changes to the renderer or to large worlds. It needs Node 22 or newer and Google Chrome or Chromium (`CHROME=/path/to/chrome`).

### Documentation

#### `tools/build_docs.py`

```bash
python3 tools/build_docs.py
```

Rebuilds `web/docs.html`, the page under Help → Documentation, from this file (`DOCUMENTATION.md`). Run it after editing this file. Only the page's `<main>` content and its section list are replaced; its head and styles are kept. It needs python-markdown (`sudo apt install python3-markdown` or `pip install markdown`); with Pygments installed, code blocks are coloured too. With the ROS launch, run `colcon build` afterwards so the installed copy is updated.

This file is written to read well on GitHub too. The script turns its GitHub conventions into the page's styles:

| In `DOCUMENTATION.md` | On the page |
|---|---|
| `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]` | Coloured callout boxes |
| `![alt](path "caption")` on its own line | A picture with its caption; the first one is the banner |
| `<p align="center">` with several `<img>` | A gallery, captioned with the alt texts |
| `<kbd>Space</kbd>` | A key cap |
| Image paths `ros2_ws/src/socnav_bridge/web/docs/img/...` | Made relative to the page |

#### `tools/docs_screenshots.mjs`

```bash
node tools/docs_screenshots.mjs              # every shot
node tools/docs_screenshots.mjs hero talk    # only these
```

Opens the simulator in headless Chrome, stages each shot (scenario, simulated time, camera, open windows) and saves it as a JPEG in `web/docs/img/`. The shots are listed at the top of the file, with their cameras. Run it after visible changes to the page, then `python3 tools/build_docs.py`. It needs Node 22 or newer and Google Chrome or Chromium (`CHROME=/path/to/chrome`); rendering is software-only, so each shot takes about half a minute. The diagrams in the same folder (`*.svg`) are drawn by hand and edited directly.

## Troubleshooting

| Problem | Fix |
|---|---|
| Black or empty view | Use a browser with WebGL 2 and hardware acceleration. Try `View → Render quality → Low`. |
| Slow on a laptop | Check the GPU the page uses (View → Render quality, see [Rendering speed](#rendering-speed)), then Low quality, fewer people, and keep the tab visible |
| A URDF robot shows as a small black base | Its model could not be loaded. Re-import it (imports live in one browser), or add it to `robots/index.json`. |
| URDF imported but meshes are missing | The note lists the missing files. Pick the whole description package folder, so `package://` paths can be matched. |
| Robot floats or sinks | The lowest part of the model is placed on the floor. Check the URDF has no stray geometry below the wheels. |
| xacro warning | Expand it with `xacro file.urdf.xacro > file.urdf` and import the result |
| World mesh is huge, tiny or on its side | Adjust `Scale` (0.001 for millimetres) and `Z is up` in the World window |
| People walk through parts of a mesh | Only geometry between 0.1 m and 1.8 m above the floor is an obstacle. Very thin or open geometry (glass, railings drawn as lines) may need a `wall` obstacle added. |
| ROS connection fails | See the README's troubleshooting section. |
| No speech sound, the sound button is amber | The browser waits for a click or key press on the page before it plays sound. Click anywhere in the page. |
| Scripted lines are shown but not spoken | No text-to-speech engine: `python3 tools/tts/setup_piper.py` (or `sudo apt install espeak-ng`), then restart `serve.py` or the bridge. The bridge log and the Talk window say which engine is used. |
| Audio sent on an `audio` topic is not played | Check that the sound button is on and the page has had a click. Send a whole WAV/MP3/OGG file per message, or raw 16-bit PCM at the bridge's `audio_rate`. The browser console shows `Audio could not be decoded` for other formats. |
| A conversation stays in `Coming together` | The robot cannot reach the person (a seated person with no free floor beside them), or an external robot is not being driven there. It gives up after `joinTimeout`; `/interaction/state` reports `failed`. |
| A sensor of a URDF robot was not found, or has the wrong type | Look at **Robot bodies** in the Robots window: it lists what was found. Name the link after the sensor (`front_laser_link`, `velodyne`, `camera_link`...), add a Gazebo `<sensor>` block, or add and edit it in the robot's Sensors card. |
| The page slows down with Sensor rays on or ROS connected | Every lidar sweep renders the scene once per 90° of its field of view, and every camera image once (twice for RGB-D). Lower `rate` or `samples` in the Sensors card, switch off sensors you don't need, or use Render quality Low. |
| Camera images arrive slowly | Each image is an extra render of the scene. Lower the image size or rate in the Sensors card, switch off cameras you don't need, or use Render quality Low. |
| `/humans/<id>/...` topics missing | Ids are converted to ROS names (`walkers-3` → `walkers_3`). The bridge has them only while that person is in the scenario, and not with `human_topics:=false`. |

Credits: three.js (MIT); urdf-loader by Garrett Johnson (Apache-2.0); TurtleBot3 description by ROBOTIS (Apache-2.0); characters made from MakeHuman assets (CC0); animations from the Universal Animation Library by Quaternius (CC0); HDR skies and the wood floor from Poly Haven (CC0). Details and links are in `THIRD_PARTY_NOTICES.md`.
