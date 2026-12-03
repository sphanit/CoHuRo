<img src="ros2_ws/src/cohuro_bridge/web/assets/logo.svg" alt="CoHuRo logo" width="80" align="right">

# CoHuRo

**A simulator for humans and robots sharing space.**

CoHuRo is a photoreal, browser-based simulator for human–robot interaction during navigation. It has a ROS 2 bridge, so that Nav2 or your own controller can drive the robots. Robots and people can also stop and talk to each other, either standing or seated. These conversations are started from scripts, at random or from ROS. What they say is shown above them and played on the speakers, using text to speech for scripted lines or your own audio and text from ROS.

![CoHuRo in the Busy plaza scenario](ros2_ws/src/cohuro_bridge/web/docs/img/hero.jpg)

<p align="center">
<img src="ros2_ws/src/cohuro_bridge/web/docs/img/office.jpg" alt="Open-plan office" width="24%">
<img src="ros2_ws/src/cohuro_bridge/web/docs/img/station.jpg" alt="Station concourse" width="24%">
<img src="ros2_ws/src/cohuro_bridge/web/docs/img/talk.jpg" alt="A robot talking with a visitor" width="24%">
<img src="ros2_ws/src/cohuro_bridge/web/docs/img/pov.jpg" alt="The robot's point of view" width="24%">
</p>

| | |
|---|---|
| 🚶 **People** | Crowds driven by social forces walk, queue, chat in groups, sit at desks, carry boxes, use walking frames, climb stairs tread by tread and hold doors open for robots. |
| 🤖 **Robots** | Robots use built-in bodies or any URDF. They are driven by the planners `dwa_social`, `social_force`, `stop_wait` and `naive`, or by ROS 2 and Nav2. |
| 🏢 **Worlds** | Worlds are built-in places, your own floor plans made of rectangles (`walk`), or imported meshes (GLB, OBJ, STL). They can have several floors with stairs, elevators and doors, such as the INRIA C104 building traced from its SLAM maps. |
| 📡 **Sensors** | 2D and 3D lidars are rendered against the 3D scene (like Gazebo's GPU lidar), together with RGB and RGB-D cameras. Sensors are found in URDFs, their rays can be shown, and you can look through the robot's camera. |
| 💬 **Conversations** | Robots and people ask, accept or decline, and talk with speech bubbles and text to speech. |
| 📊 **Metrics** | The simulator measures the minimum gap, the time in Hall's proxemic zones, contacts, freezing and group intrusions, and it compares planners in batches. |
| 🔌 **ROS 2** | The bridge provides `/clock`, `/tf`, `/map`, odometry, lidar, the ground truth of people, `cmd_vel`, goals and speech topics. |

> [!TIP]
> **The full user guide is in [docs/](docs/README.md)**, and it is also in the app under Help → Documentation with a search box. It has one page per topic, grouped in five parts. These parts are Start here, Using the simulator, Building scenarios, Robots and ROS 2, and Going further. [Scenario files](docs/scenario-files.md) lists every field of a scenario file, and [Tools reference](docs/tools.md) lists every script, ROS node and launch file with its options.

![How the page, the bridge and ROS 2 fit together](ros2_ws/src/cohuro_bridge/web/docs/img/architecture.svg)

```
HRI_Sim/
├── docs/                            the user guide, one Markdown page per topic (built into web/docs/ by tools/build_docs.py)
├── THIRD_PARTY_NOTICES.md           licences of the bundled third-party code and assets
├── serve.py                         run the simulator without ROS
├── tools/                           docs build and screenshots, Piper setup, character and animation builders, scenario and animation checks, ROS conversation test
└── ros2_ws/src/cohuro_bridge/       ROS 2 package (ament_python)
    ├── cohuro_bridge/bridge_node.py     WebSocket <-> ROS 2 bridge; also serves the page
    ├── cohuro_bridge/tts.py             text to speech for scripted dialogue (piper, espeak-ng, espeak, pico2wave, festival)
    ├── cohuro_bridge/piper_worker.py    Piper helper process (runs in Piper's own virtual environment)
    ├── cohuro_bridge/goal_sender.py     sends each scenario goal to Nav2 (NavigateToPose)
    ├── cohuro_bridge/reactive_controller.py   small example controller to copy from
    ├── launch/sim.launch.py             bridge + RViz (+ optional example controller)
    ├── launch/nav2.launch.py            bridge + RViz + minimal Nav2 stack + goal sender
    ├── config/nav2_params.yaml
    ├── rviz/cohuro.rviz
    └── web/                             the simulator (works offline, three.js bundled)
        ├── robots/   index.json + URDF robots (TurtleBot3 Burger, a primitive diffbot)
        ├── worlds/   index.json + world meshes (example apartment.glb)
        ├── scenarios/ index.json + extra scenario files
        └── docs/     the documentation site (built), and img/ with its screenshots and diagrams
```

## 1. Run the simulator on its own (no ROS)

```bash
cd HRI_Sim
python3 serve.py            # opens http://localhost:8080 (on the NVIDIA GPU where there is one)
```

Use a desktop browser that supports WebGL, such as Chrome, Edge or Firefox. The page needs no internet connection.

Scripted dialogue is spoken with a text-to-speech engine when one is installed, and otherwise with the browser's voices. For natural voices, run `python3 tools/tts/setup_piper.py` once. It installs Piper in its own virtual environment, which is kept apart from the Python that ROS uses, and downloads 10 voices into `~/.local/share/cohuro/piper`. As a lighter alternative with a robotic voice, you can run `sudo apt install espeak-ng`. Note that browsers only play sound after you have clicked on the page once.

## 2. Build the ROS 2 package

The package is tested on Ubuntu 22.04 with ROS 2 Humble and on Ubuntu 24.04 with ROS 2 Jazzy.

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
ros2 launch cohuro_bridge sim.launch.py
```

The launch file opens `http://localhost:8080/#ros_nav2` in your browser, and `open_browser:=false` skips this. On a laptop whose NVIDIA GPU is in PRIME on-demand mode, it opens the page in a separate Chrome that renders on the NVIDIA GPU. With `browser:=default`, it uses your usual browser instead (see [Which GPU the browser uses](docs/rendering.md#which-gpu-the-browser-uses)). The page connects to the bridge automatically, and the play controls then show a green **ROS 2** chip.

In the **ROS 2: Nav2 through a plaza** scenario, the robot `r1` uses the planner **External (ROS 2 cmd_vel)** and waits for velocity commands.

```bash
ros2 topic pub -r 10 /cmd_vel geometry_msgs/msg/Twist "{linear: {x: 0.5}, angular: {z: 0.2}}"
# or the included example controller (heads for the scenario goal, avoids lidar returns):
ros2 run cohuro_bridge reactive_controller --ros-args -p use_sim_time:=true
# or: ros2 launch cohuro_bridge sim.launch.py controller:=reactive
```

Any scenario works with ROS. To hand a robot over to ROS, open the **ROS 2** window and click **Let ROS drive this robot**, or set its planner to "External (ROS 2 cmd_vel)" in the **Robots** window. The odometry and lidar of robots with built-in planners are still published, so that you can record them or use them as moving obstacles.

### With Nav2

```bash
ros2 launch cohuro_bridge nav2.launch.py
```

This starts the bridge, RViz, `goal_sender` and the parts of Nav2 it needs (the planner server, the DWB controller, the behavior server and the BT navigator). When the scenario starts, `goal_sender` sends the robot's goal to Nav2. You can also click **2D Goal Pose** in RViz, and then both Nav2 and the simulator receive the goal. The trial ends when the robot reaches its goal, and its metrics appear in the simulator's **Results** tab and on `/sim/metrics`.

Other scenarios are started with `ros2 launch cohuro_bridge nav2.launch.py scenario:=doorway`. In this case, switch the robot to the External planner in the page. Your own Nav2 configuration is passed with `params_file:=/path/to/params.yaml`.

Localization is perfect, because the bridge publishes `map → odom` as the identity. Hence, AMCL is not needed. To test your own localization, run the bridge with the parameter `publish_map_odom` set to `false`.

## Topics

The first robot in the scenario uses the root topics and frames, so that the defaults of Nav2 and RViz work unchanged. The other robots are namespaced by their id, for example `/r2/cmd_vel` with the frames `r2/odom` and `r2/base_link`. A different root robot is chosen with `root_robot:=r2`.

The main topics are `/clock`, `/tf`, `/map`, `[/id]/odom`, `[/id]/scan` and the other sensors, `[/id]/goal_pose`, `/sim/metrics` and `/sim/control`. Further, `/robot_pose` carries the map-frame pose of one robot that you choose, and `[/id]/cmd_vel` drives the robots on the External planner. Nav2 receives goals on `[/id]/sim_goal`. People are published as `/humans/markers`, `/humans/poses` and `/humans/state`, and there are also topics for speech and conversations. **[docs/ros2.md](docs/ros2.md#topics) lists every topic with its type and direction.**

For URDF robots, the base frame is the root link of the URDF (`base_footprint` for TurtleBot3), so that TF is `map → odom → base_footprint`. Run `robot_state_publisher` with the same URDF to get the full tree and the robot model in RViz.

Experiments can also be scripted from ROS, as in the following examples.

```bash
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'load crowd'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'seed 42'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'door R7 open'}"      # worlds with doors
ros2 topic pub --once /door/hold std_msgs/msg/String "{data: 'corridor_door partial'}"   # someone holds a door for the robot
ros2 topic pub --once /door/hold std_msgs/msg/String "{data: 'corridor_door 70%'}"   # ... and holds it 70% open
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'lift lift -1'}"      # call an elevator to level -1
ros2 topic pub --once /sim/scenario std_msgs/msg/String "{data: '$(cat my_scenario.json | tr -d '\n')'}"
ros2 bag record /tf /odom /scan /humans/state /sim/metrics /cmd_vel /clock
```

Conversations can also be driven from ROS, for example in the `talk_ros` scenario. The Talk window in the page shows the transcript. `python3 tools/ros/talk_test.py` runs a whole conversation between `visitors-6` and `r1` and checks each step. The same steps can be sent by hand, as shown below.

```bash
ros2 launch cohuro_bridge sim.launch.py scenario:=talk_ros
ros2 topic pub --once /interaction/start std_msgs/msg/String "{data: 'r1 guest-1'}"
ros2 topic pub --once /interaction/response std_msgs/msg/String "{data: 'guest-1 accept'}"
ros2 topic pub --once /audio_text std_msgs/msg/String "{data: 'Hello! How can I help you?'}"
ros2 topic pub --once /humans/guest_1/audio_text std_msgs/msg/String "{data: 'Where is the exit?'}"
ros2 topic echo /interaction/state
```

Robots carry sensors such as 2D and 3D lidars and RGB and RGB-D cameras. These sensors are found in the description of a URDF robot when it is imported, or they are set for each robot in the Robots window. [Sensors](docs/sensors.md) explains them, and the `sensors` scenario has all four kinds.

The scenario keys are `plaza, frontal, overtake, crossing, corner, doorway, groups, queue, crowd, follow, guide, warehouse, office, station, sensors, ros_nav2, talk_plaza, talk_office, talk_ros, sandbox, apartment_tb3, lab_urdf, inria_c104, inria_door_hold` (plus any you add to `web/scenarios/index.json`).

## Coordinates

ROS frames follow REP-103, in which x points forward, y to the left and z up. The editor coordinates x and z of the page map to ROS as `X = x`, `Y = -z` and `yaw_ROS = yaw_sim - 90°`. Everything published to ROS is already converted.

## Bridge parameters

| Parameter | Default | |
|---|---|---|
| `ws_port` | 9095 | WebSocket port that the page connects to |
| `http_port` | 8080 | Port that serves the page. With 0, the page is not served. |
| `host` | (all interfaces) | Use 127.0.0.1 to keep the bridge local only. |
| `root_robot` | auto | Robot on the root topics. With `auto`, it is the first robot. |
| `pose_robot` | auto | Robot whose pose is published on `/robot_pose`. With `auto` it is the root robot, and with `none` no robot is published. It can also be set from the ROS 2 window or with `pose_robot <id>` on `/sim/control`. |
| `cmd_vel_stamped` | false | Subscribes to TwistStamped instead of Twist. |
| `publish_map_odom` | true | Publishes `map → odom` as the identity. |
| `web_root` | installed `web/` | Serves a different copy of the page. |
| `tts_engine` | auto | Text-to-speech engine for scripted lines. It is `auto`, `piper`, `espeak-ng`, `espeak`, `pico2wave`, `festival` or `none`. With `auto`, the bridge uses Piper if `tools/tts/setup_piper.py` has run, and otherwise espeak-ng or the next engine found. |
| `piper_model` | | Voice model (`.onnx`) of a separately installed `piper` program. It is not needed after `setup_piper.py`. |
| `audio_rate`, `audio_channels` | 16000, 1 | Format of raw PCM without a file header on the `audio` topics |
| `human_topics` | true | Creates the `audio` and `audio_text` topics for every person. Set it to `false` for very large crowds. |

To run the page on another machine, open `http://<bridge-host>:8080`, and the page connects back to the same host. Otherwise, use the URL field in the **ROS 2** window or add `?ros=ws://host:9095` to the address.

## Notes and limits

- You can switch scenarios or worlds and restart while ROS is connected. In this case, `/map` is republished and ROS time keeps increasing across restarts (`/sim/status` shows the offset). Further, `goal_sender` re-sends the goal and clears the costmaps of Nav2.
- Simulation time runs in the browser. Keep the tab visible, because browsers throttle tabs in the background and `/clock` pauses with them. ROS then stays consistent but slows down.
- The speed selector (0.25× to 8×) speeds up `/clock` as well. On a typical machine, Nav2 works well up to about 2×.
- The robot moves kinematically as a unicycle with acceleration limits, and there is no physics. In the page, lidars and cameras are rendered against the 3D scene. However, in the headless runner and while the tab is hidden, lidars use a simpler model in which people are upright cylinders.
- Only one browser tab drives ROS at a time, which is the last one to connect.
- Speech plays in the browser, through the speakers of the machine on which the page is open. Scripted lines wait for their audio to finish, so that conversations keep pace with the voices. Without sound, each line lasts its estimated length.
- The simulator uses three.js (MIT), urdf-loader (Apache-2.0) and the TurtleBot3 description by ROBOTIS (Apache-2.0). The characters are made from MakeHuman assets (CC0) and animated with the Universal Animation Library by Quaternius (CC0). The HDR skies and the wood floor come from Poly Haven (CC0). `THIRD_PARTY_NOTICES.md` has the details.

## Troubleshooting

- **"Cannot reach ws://localhost:9095".** The bridge log should say `Waiting for the simulator on ws://localhost:9095 (listening on ...)`. Each connection attempt is logged as `Simulator page connected`, or as `Rejected a connection ... ` with the reason. Opening `http://localhost:9095` in a browser should show a short text message from the bridge. If it doesn't load, something else is using the port or blocking it, and `ss -ltnp | grep 9095` shows which process owns it.
- **The page stays on "Not connected".** Check that the bridge is running and that the URL in the ROS 2 window matches `ws_port`.
- **The robot ignores Nav2.** Its planner must be "External (ROS 2 cmd_vel)". Run `ros2 topic echo /cmd_vel` to confirm that Nav2 publishes.
- **The map is not shown in RViz.** The durability of the Map display must be *Transient Local*, which `cohuro.rviz` already sets.
- **`Address already in use`.** Another process holds the port, so pass `http_port:=8081 ws_port:=9096`.
- **Nav2 fails to start on Jazzy or newer.** Check the name of the planner plugin in your parameters (`nav2_navfn_planner::NavfnPlanner`). `nav2.launch.py` rewrites it automatically for the bundled file.
