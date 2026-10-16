# Social Navigation Simulator + ROS 2 bridge

A photoreal, browser-based simulator for human–robot interaction during navigation, with a ROS 2 bridge so Nav2 or your own controller can drive the robots. Robots and people can also stop and talk, standing or seated: conversations are started from scripts, at random or from ROS, and what they say is shown above them and played on the speakers (text to speech for scripted lines, or your own audio and text from ROS).

![SocNav Sim: the Busy plaza scenario](ros2_ws/src/socnav_bridge/web/docs/img/hero.jpg)

<p align="center">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/office.jpg" alt="Open-plan office" width="24%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/station.jpg" alt="Station concourse" width="24%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/talk.jpg" alt="A robot talking with a visitor" width="24%">
<img src="ros2_ws/src/socnav_bridge/web/docs/img/pov.jpg" alt="The robot's point of view" width="24%">
</p>

| | |
|---|---|
| 🚶 **People** | Social force crowds that walk, queue, chat in groups, sit at desks, carry boxes, use walking frames and climb stairs tread by tread |
| 🤖 **Robots** | Built-in bodies or any URDF; planners `dwa_social`, `social_force`, `stop_wait`, `naive`, or ROS 2 / Nav2 |
| 📡 **Sensors** | 2D and 3D lidars rendered against the 3D scene (like Gazebo's GPU lidar), RGB and RGB-D cameras, found in URDFs; ray overlay; POV through the robot's camera |
| 🏢 **Worlds** | Built-in environments, imported meshes and custom layouts with several floors, stairs, elevators and doors, such as the INRIA C104 building traced from its SLAM maps |
| 💬 **Conversations** | Robots and people ask, accept or decline and talk, with speech bubbles and text to speech |
| 📊 **Metrics** | Minimum gap, time in Hall's proxemic zones, contacts, freezing, group intrusions, batch comparisons |
| 🔌 **ROS 2** | `/clock`, `/tf`, `/map`, odometry, lidar, people ground truth, `cmd_vel`, goals, speech topics |

> [!TIP]
> **Full user guide: [DOCUMENTATION.md](DOCUMENTATION.md)**, also in the app under Help → Documentation. Every script, ROS node and launch file, with its options, is in its "Tools reference" section.

![How the page, the bridge and ROS 2 fit together](ros2_ws/src/socnav_bridge/web/docs/img/architecture.svg)

```
HRI_Sim/
├── DOCUMENTATION.md                 features, scenario/world/robot formats, extending the code
├── THIRD_PARTY_NOTICES.md           licences of the bundled third-party code and assets
├── serve.py                         run the simulator without ROS
├── tools/                           docs build and screenshots, Piper setup, character and animation builders, animation check, ROS conversation test
└── ros2_ws/src/socnav_bridge/       ROS 2 package (ament_python)
    ├── socnav_bridge/bridge_node.py     WebSocket <-> ROS 2 bridge; also serves the page
    ├── socnav_bridge/tts.py             text to speech for scripted dialogue (piper, espeak-ng, espeak, pico2wave, festival)
    ├── socnav_bridge/piper_worker.py    Piper helper process (runs in Piper's own virtual environment)
    ├── socnav_bridge/goal_sender.py     sends each scenario goal to Nav2 (NavigateToPose)
    ├── socnav_bridge/reactive_controller.py   small example controller to copy from
    ├── launch/sim.launch.py             bridge + RViz (+ optional example controller)
    ├── launch/nav2.launch.py            bridge + RViz + minimal Nav2 stack + goal sender
    ├── config/nav2_params.yaml
    ├── rviz/socnav.rviz
    └── web/                             the simulator (works offline, three.js bundled)
        ├── robots/   index.json + URDF robots (TurtleBot3 Burger, a primitive diffbot)
        ├── worlds/   index.json + world meshes (example apartment.glb)
        ├── scenarios/ index.json + extra scenario files
        └── docs/img/ screenshots and diagrams used by the documentation
```

## 1. Run the simulator on its own (no ROS)

```bash
cd HRI_Sim
python3 serve.py            # opens http://localhost:8080
```

Use a desktop browser with WebGL (Chrome, Edge or Firefox). The page needs no internet connection.

Scripted dialogue is spoken with a text-to-speech engine when one is installed, else with the browser's voices. For natural voices run `python3 tools/tts/setup_piper.py` once: it installs Piper in its own virtual environment (kept apart from the Python ROS uses) and downloads 10 voices into `~/.local/share/socnav_sim/piper`. `sudo apt install espeak-ng` is a lighter, robotic alternative. Browsers only play sound after you click on the page once.

## 2. Build the ROS 2 package

Tested target: Ubuntu 22.04 + ROS 2 Humble, or Ubuntu 24.04 + ROS 2 Jazzy.

```bash
cd HRI_Sim/ros2_ws
sudo apt install ros-$ROS_DISTRO-navigation2     # only needed for nav2.launch.py; the bridge itself needs nothing extra
rosdep install --from-paths src --ignore-src -y                     # optional, installs the rest
colcon build --symlink-install
source install/setup.bash
```

## 3. Run with ROS 2

### Bridge + RViz, drive the robot yourself

```bash
ros2 launch socnav_bridge sim.launch.py
```

The launch file opens `http://localhost:8080/#ros_nav2` in your browser (pass `open_browser:=false` to skip that). The page connects to the bridge automatically and the play controls show a green **ROS 2** chip.

In the **ROS 2: Nav2 through a plaza** scenario, robot `r1` uses the planner **External (ROS 2 cmd_vel)** and waits for velocity commands:

```bash
ros2 topic pub -r 10 /cmd_vel geometry_msgs/msg/Twist "{linear: {x: 0.5}, angular: {z: 0.2}}"
# or the included example controller (heads for the scenario goal, avoids lidar returns):
ros2 run socnav_bridge reactive_controller --ros-args -p use_sim_time:=true
# or: ros2 launch socnav_bridge sim.launch.py controller:=reactive
```

Any scenario works. To hand a robot over to ROS, open the **ROS 2** window and click **Let ROS drive this robot**, or set its planner to "External (ROS 2 cmd_vel)" in the **Robots** window. Robots with built-in planners are still published (odometry, lidar), so you can record them or use them as moving obstacles.

### With Nav2

```bash
ros2 launch socnav_bridge nav2.launch.py
```

This starts the bridge, RViz, Nav2's planner server, DWB controller, behavior server and BT navigator, and `goal_sender`. When the scenario starts, `goal_sender` sends the robot's goal to Nav2. You can also click **2D Goal Pose** in RViz: Nav2 and the simulator both receive it. The trial ends when the robot reaches its goal, and its metrics appear in the simulator's **Results** tab and on `/sim/metrics`.

Other scenarios: `ros2 launch socnav_bridge nav2.launch.py scenario:=doorway`. Then switch the robot to the External planner in the page. Use your own Nav2 configuration with `params_file:=/path/to/params.yaml`.

Localization is perfect: the bridge publishes `map → odom` as identity, so AMCL is not needed. To test your own localization, launch the bridge with `publish_map_odom:=false`.

## Topics

The first robot in the scenario uses root topics and frames, so Nav2 and RViz defaults work unchanged. Other robots are namespaced by their id: `/r2/cmd_vel`, frames `r2/odom` and `r2/base_link`. Choose a different root robot with `root_robot:=r2`.

| Topic | Type | Direction | Notes |
|---|---|---|---|
| `/clock` | rosgraph_msgs/Clock | sim → ROS | Simulation time. Run your nodes with `use_sim_time:=true`. |
| `/tf`, `/tf_static` | tf2_msgs/TFMessage | sim → ROS | `map → odom → base_link` for each robot; static: URDF fixed joints, sensor frames and camera optical frames |
| `/map` | nav_msgs/OccupancyGrid | sim → ROS | Static obstacles, 0.1 m, transient local |
| `[/id]/odom` | nav_msgs/Odometry | sim → ROS | |
| `[/id]/scan` | sensor_msgs/LaserScan | sim → ROS | The robot's 2D lidar (one 2D lidar; with several, `[/id]/<sensor>/scan` each). Default: 360°, 0.5° steps, 12 m, 10 Hz, frame `base_scan`. Rendered against the 3D scene, so it sees the real shapes of walls, furniture, people's legs and robots |
| `[/id]/<sensor>/points` | sensor_msgs/PointCloud2 | sim → ROS | 3D lidars: x, y, z in the sensor frame |
| `[/id]/<sensor>/image_raw`, `camera_info` | sensor_msgs/Image, CameraInfo | sim → ROS | RGB cameras (`rgb8`) |
| `[/id]/<sensor>/color/...`, `depth/...` | sensor_msgs/Image, CameraInfo | sim → ROS | RGB-D cameras: `image_raw` (`rgb8`, and `32FC1` depth in metres) and `camera_info`, in the camera's optical frame |
| `[/id]/sim_goal` | geometry_msgs/PoseStamped | sim → ROS | Scenario goal, transient local. Only for robots with the `external` planner |
| `[/id]/joint_states` | sensor_msgs/JointState | sim → ROS | Wheel joints of URDF robots, so `robot_state_publisher` can build the TF tree |
| `/humans/markers` | visualization_msgs/MarkerArray | sim → ROS | Bodies, ids, velocity arrows |
| `/humans/poses` | geometry_msgs/PoseArray | sim → ROS | |
| `/humans/state` | std_msgs/String (JSON) | sim → ROS | id, x, y, yaw, vx, vy, group per person: ground truth for prediction models |
| `/sim/metrics` | std_msgs/String (JSON) | sim → ROS | Min gap, proxemic-zone times, contacts, freezing, time to goal, path length (1 Hz) |
| `/sim/status`, `/sim/notes` | std_msgs/String (JSON) | sim → ROS | Scenario name, seed and naming; scripted notes |
| `[/id]/cmd_vel` | geometry_msgs/Twist | ROS → sim | Only used by robots on the External planner. Commands older than 0.5 s (sim time) stop the robot. `cmd_vel_stamped:=true` for TwistStamped. |
| `[/id]/goal_pose` | geometry_msgs/PoseStamped | ROS → sim | Sets the robot's goal (RViz 2D Goal Pose) |
| `[/id]/plan` | nav_msgs/Path | ROS → sim | Drawn in the 3D view for external robots |
| `/sim/control` | std_msgs/String | ROS → sim | `play`, `pause`, `reset`, `load <scenario key>`, `speed <x>`, `seed <n>`, `door <id> open\|close\|toggle`, `lift <id> <level>\|open\|close` |
| `/sim/scenario` | std_msgs/String | ROS → sim | A full scenario JSON (copy one from the Script window) |
| `/robot_description` | std_msgs/String | ROS → sim | URDF (transient local). Becomes a robot body in the page; `package://` meshes are served by the bridge from `/pkg/<package>/` |
| `[/id]/audio`, `/humans/<person>/audio` | std_msgs/UInt8MultiArray | both | What the robot / person says, as audio: a whole WAV, MP3, OGG or FLAC file per message, or raw 16-bit PCM (`audio_rate`, `audio_channels`). Published to it: played on the speakers. Published by the bridge: text to speech of scripted lines (WAV) |
| `[/id]/audio_text`, `/humans/<person>/audio_text` | std_msgs/String | both | What the robot / person says, as text. Published to it: shown above them. Published by the bridge: scripted lines and lines typed in the page. Person ids use `_` for other characters: `walkers-3` → `/humans/walkers_3/...` |
| `/interaction/start` | std_msgs/String | ROS → sim | Start a conversation: `r1 guest-1` (the robot asks), `guest-1 r1` (the person calls the robot), `r1` (nearest free person), or JSON `{robot, human, group, initiator, respond, accept, dialogue, decline, timeout}` |
| `/interaction/response` | std_msgs/String | ROS → sim | A person's answer to a robot that asked: `guest-1 accept` / `guest-1 decline`, or `{human, accept}` |
| `/interaction/end` | std_msgs/String | ROS → sim | End a conversation: its id (`c2`), a robot or person id, or `all` |
| `/interaction/state` | std_msgs/String (JSON) | sim → ROS | Every conversation event (`started`, `approach`, `asking`, `accepted`, `declined`, `joining`, `talking`, `ended`, `error`), latched |
| `/sim/speech` | std_msgs/String (JSON) | sim → ROS | Every line anyone says: speaker, text, source (`script`, `gui`, `ros`), conversation |

For URDF robots the base frame is the URDF's root link (`base_footprint` for TurtleBot3), so TF is `map → odom → base_footprint`. Run `robot_state_publisher` with the same URDF to get the full tree and the robot model in RViz.

Scripting experiments from ROS:

```bash
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'load crowd'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'seed 42'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'door R7 open'}"      # worlds with doors
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'lift lift -1'}"      # call an elevator to level -1
ros2 topic pub --once /sim/scenario std_msgs/msg/String "{data: '$(cat my_scenario.json | tr -d '\n')'}"
ros2 bag record /tf /odom /scan /humans/state /sim/metrics /cmd_vel /clock
```

Conversations from ROS (in the `talk_ros` scenario; the Talk window in the page shows the transcript). `python3 tools/ros/talk_test.py` runs a whole conversation between `visitors-6` and `r1` and checks each step; by hand:

```bash
ros2 launch socnav_bridge sim.launch.py scenario:=talk_ros
ros2 topic pub --once /interaction/start std_msgs/msg/String "{data: 'r1 guest-1'}"
ros2 topic pub --once /interaction/response std_msgs/msg/String "{data: 'guest-1 accept'}"
ros2 topic pub --once /audio_text std_msgs/msg/String "{data: 'Hello! How can I help you?'}"
ros2 topic pub --once /humans/guest_1/audio_text std_msgs/msg/String "{data: 'Where is the exit?'}"
ros2 topic echo /interaction/state
```

Robots carry sensors (2D and 3D lidars, RGB and RGB-D cameras): found in a URDF robot's description when it is imported, or set per robot in the Robots window. See "Sensors" in DOCUMENTATION.md; the `sensors` scenario has all four kinds.

Scenario keys: `plaza, frontal, overtake, crossing, corner, doorway, groups, queue, crowd, follow, guide, warehouse, office, station, sensors, ros_nav2, talk_plaza, talk_office, talk_ros, sandbox, apartment_tb3, lab_urdf, inria_c104` (plus any you add to `web/scenarios/index.json`).

## Coordinates

ROS frames follow REP-103: x forward, y left, z up. The page's x/z editor coordinates map to ROS as `X = x`, `Y = -z`, `yaw_ROS = yaw_sim - 90°`. Everything published to ROS is already converted.

## Bridge parameters

| Parameter | Default | |
|---|---|---|
| `ws_port` | 9095 | WebSocket port the page connects to |
| `http_port` | 8080 | Port serving the page (0 = don't serve) |
| `host` | (all interfaces) | Use 127.0.0.1 to keep it local only |
| `root_robot` | auto | Robot on root topics (`auto` = first robot) |
| `cmd_vel_stamped` | false | Subscribe to TwistStamped instead of Twist |
| `publish_map_odom` | true | Publish identity `map → odom` |
| `web_root` | installed `web/` | Serve a different copy of the page |
| `tts_engine` | auto | Text to speech for scripted lines: `auto` (Piper if `tools/tts/setup_piper.py` has run, else espeak-ng...), `piper`, `espeak-ng`, `espeak`, `pico2wave`, `festival` or `none` |
| `piper_model` | | Only for a separately installed `piper` program: its voice model (`.onnx`). Not needed after `setup_piper.py` |
| `audio_rate`, `audio_channels` | 16000, 1 | Format of raw PCM (no file header) on `audio` topics |
| `human_topics` | true | `audio` / `audio_text` topics for every person; `false` for very large crowds |

To run the page on another machine, open `http://<bridge-host>:8080`. It connects back to the same host. Otherwise use the URL field in the **ROS 2** window, or `?ros=ws://host:9095`.

## Notes and limits

- You can switch scenarios or worlds and restart while connected. `/map` is republished, ROS time keeps increasing across restarts (`/sim/status` shows the offset), and `goal_sender` re-sends the goal and clears Nav2's costmaps.

- Simulation time runs in the browser. Keep the tab visible: browsers throttle background tabs, and `/clock` pauses with them, so ROS stays consistent but slows down.
- The speed selector (0.25× to 8×) speeds up `/clock` too. Nav2 is fine up to about 2× on a typical machine.
- The robot moves kinematically (unicycle with acceleration limits); there is no physics. In the page, lidars and cameras are rendered against the 3D scene. In the headless runner, and while the tab is hidden, lidars use a simpler model in which people are upright cylinders.
- Only one browser tab drives ROS at a time: the last one to connect.
- Speech plays in the browser, through the speakers of the machine the page is open on. Scripted lines wait for their audio to finish, so conversations keep pace with the voices; without sound they last their estimated length.
- Credits: three.js (MIT); urdf-loader (Apache-2.0); TurtleBot3 description by ROBOTIS (Apache-2.0). Characters made from MakeHuman assets (CC0), animated with the Universal Animation Library by Quaternius (CC0). HDR skies and wood floor from Poly Haven (CC0). See `THIRD_PARTY_NOTICES.md`.

## Troubleshooting

- **"Cannot reach ws://localhost:9095"**: the bridge log should say `Waiting for the simulator on ws://localhost:9095 (listening on ...)`. Each connection attempt is logged: `Simulator page connected`, or `Rejected a connection ... ` with the reason. Opening `http://localhost:9095` in a browser should show a short text message from the bridge; if it doesn't load, something else is using the port or blocking it. Run `ss -ltnp | grep 9095` to see which process owns it.
- **Page stays on "Not connected"**: check that the bridge is running and the URL in the ROS 2 window matches `ws_port`.
- **Robot ignores Nav2**: its planner must be "External (ROS 2 cmd_vel)". Run `ros2 topic echo /cmd_vel` to confirm Nav2 publishes.
- **Map not shown in RViz**: the Map display's durability must be *Transient Local* (preset in `socnav.rviz`).
- **`Address already in use`**: another process holds the port. Pass `http_port:=8081 ws_port:=9096`.
- **Nav2 fails to start on Jazzy or newer**: check the planner plugin name in your params (`nav2_navfn_planner::NavfnPlanner`). `nav2.launch.py` rewrites it automatically for the bundled file.
