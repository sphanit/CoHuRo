# ROS 2

The `cohuro_bridge` package connects the simulator page to ROS 2 (Humble and Jazzy). The bridge node serves the page, talks to it over a WebSocket, and turns the simulation into ordinary ROS 2 topics: Nav2, RViz, `ros2 bag` and your own nodes see robots with odometry, TF and sensors, and people as ground truth. See [How it fits together](getting-started.md#how-it-fits-together) for the picture.

## Building the package

Tested on Ubuntu 22.04 with ROS 2 Humble, and Ubuntu 24.04 with ROS 2 Jazzy.

```bash
cd HRI_Sim/ros2_ws
sudo apt install ros-$ROS_DISTRO-navigation2     # only for nav2.launch.py; the bridge itself needs nothing extra
rosdep install --from-paths src --ignore-src -y  # optional, installs the rest
colcon build --symlink-install
source install/setup.bash
```

With `--symlink-install`, edits to the page (`web/`) show up after a reload; without it, run `colcon build` again after changing files.

## Driving a robot yourself

```bash
ros2 launch cohuro_bridge sim.launch.py
```

This starts the bridge and RViz, and opens `http://localhost:8080/#ros_nav2` in your browser (`open_browser:=false` skips that). The page connects to the bridge by itself, and the play controls show a green **ROS 2** chip.

In the **ROS 2: Nav2 through a plaza** scenario, robot `r1` is on the **External (ROS 2 cmd_vel)** planner and waits for velocity commands:

```bash
ros2 topic pub -r 10 /cmd_vel geometry_msgs/msg/Twist "{linear: {x: 0.5}, angular: {z: 0.2}}"
# or the example controller (heads for the scenario goal, avoids lidar returns):
ros2 run cohuro_bridge reactive_controller --ros-args -p use_sim_time:=true
# or: ros2 launch cohuro_bridge sim.launch.py controller:=reactive
```

Any scenario works: to hand a robot over to ROS, open the **ROS 2** window and click **Let ROS drive this robot**, or set its planner to External in the **Robots** window. The ROS 2 window also lists the topic names of every robot in the current scenario.

> [!IMPORTANT]
> Only robots on the **External (ROS 2 cmd_vel)** planner follow `cmd_vel`. A robot on a built-in planner is still published (odometry, sensors), so you can record it or use it as a moving obstacle, but it ignores commands from ROS.

## With Nav2

```bash
ros2 launch cohuro_bridge nav2.launch.py
```

This starts the bridge, RViz, Nav2's planner server, DWB controller, behavior server and BT navigator, and `goal_sender`. When the scenario starts, `goal_sender` sends the robot's goal to Nav2. You can also click **2D Goal Pose** in RViz: Nav2 and the simulator both receive it. The trial ends when the robot reaches its goal, and its metrics appear in Results and on `/sim/metrics`.

- Other scenarios: `ros2 launch cohuro_bridge nav2.launch.py scenario:=doorway`, then switch the robot to the External planner in the page.
- Your own Nav2 configuration: `params_file:=/path/to/params.yaml`.
- Localisation is perfect: the bridge publishes `map → odom` as identity, so AMCL is not needed. To test your own localisation, start the bridge with `publish_map_odom:=false`.

Every launch argument and node parameter is in [Tools reference](tools.md#running-the-simulator).

## Topics

The first robot in the scenario uses root topics and frames, so Nav2 and RViz defaults work unchanged. Other robots are namespaced by their id: `/r2/cmd_vel`, frames `r2/odom` and `r2/base_link`. Choose a different root robot with `root_robot:=r2`. In the table, `[/id]` is that namespace.

| Topic | Type | Direction | Notes |
|---|---|---|---|
| `/clock` | rosgraph_msgs/Clock | sim → ROS | Simulation time, every simulation step (30 Hz). Run your nodes with `use_sim_time:=true`. |
| `/tf`, `/tf_static` | tf2_msgs/TFMessage | sim → ROS | `map → odom → base_link` for each robot, every simulation step (30 Hz), so every sensor message has a transform at exactly its stamp; static: URDF fixed joints, sensor frames and camera optical frames |
| `/map` | nav_msgs/OccupancyGrid | sim → ROS | Static obstacles, 0.1 m, transient local |
| `[/id]/odom` | nav_msgs/Odometry | sim → ROS | |
| `/robot_pose` | geometry_msgs/PoseStamped | sim → ROS | The pose of one robot in the `map` frame, with every odometry message. You choose the robot, and only one has the topic at a time (see [The pose of one robot](#the-pose-of-one-robot)) |
| `[/id]/scan` | sensor_msgs/LaserScan | sim → ROS | The robot's 2D lidar. With several, all of them merged into one full circle (see [Robots with several 2D lidars](#robots-with-several-2d-lidars)). Default: 360°, 0.5° steps, 12 m, 20 Hz, frame `base_scan`. Rendered against the 3D scene, so it sees the real shapes of walls, furniture, people's legs and robots |
| `[/id]/scan_front`, `[/id]/scan_back` | sensor_msgs/LaserScan | sim → ROS | A robot with several 2D lidars: the one furthest forward and the one furthest back, each in its own frame. Any others are on `[/id]/<sensor>/scan` |
| `[/id]/<sensor>/points` | sensor_msgs/PointCloud2 | sim → ROS | 3D lidars: x, y, z in the sensor frame |
| `[/id]/<sensor>/image_raw`, `camera_info` | sensor_msgs/Image, CameraInfo | sim → ROS | RGB cameras (`rgb8`) |
| `[/id]/<sensor>/image_raw/compressed`, `[/id]/<sensor>/color/image_raw/compressed` | sensor_msgs/CompressedImage | sim → ROS | The colour image as JPEG, for networks and recording (see [Sensors on ROS 2](sensors.md#sensors-on-ros-2)) |
| `[/id]/<sensor>/color/...`, `depth/...` | sensor_msgs/Image, CameraInfo | sim → ROS | RGB-D cameras: `image_raw` (`rgb8`, and `32FC1` depth in metres) and `camera_info`, in the camera's optical frame |
| `[/id]/sim_goal` | geometry_msgs/PoseStamped | sim → ROS | The robot's goal, transient local. Only for robots with the `external` planner. Its heading is the one given on `goal_pose`; for a goal without one (the scenario's, a click), it faces the way the robot arrives, from where it was when the goal was set |
| `[/id]/joint_states` | sensor_msgs/JointState | sim → ROS | Wheel joints of URDF robots, so `robot_state_publisher` can build the TF tree |
| `/humans/markers` | visualization_msgs/MarkerArray | sim → ROS | Bodies, ids, velocity arrows |
| `/humans/poses` | geometry_msgs/PoseArray | sim → ROS | |
| `/humans/state` | std_msgs/String (JSON) | sim → ROS | id, x, y, yaw, vx, vy, group per person: ground truth for prediction models |
| `/sim/metrics` | std_msgs/String (JSON) | sim → ROS | Min gap, proxemic-zone times, contacts, freezing, time to goal, path length (1 Hz) |
| `/sim/status`, `/sim/notes` | std_msgs/String (JSON) | sim → ROS | Scenario name, seed and naming; scripted notes |
| `/door/state` | std_msgs/String (JSON) | sim → ROS | Every door: `id`, `label`, `level`, `x`, `y` (the doorway's centre, map frame), `open` (0 closed to 1 wide open), `state` (`closed`, `partial`, `open`), while someone holds it `holder`, `robot`, `phase`, and `waiting`: the robots stopped in front of it. Latched; published on every change |
| `[/id]/cmd_vel` | geometry_msgs/Twist | ROS → sim | Only used by robots on the External planner. Commands older than 0.5 s (sim time) stop the robot. `cmd_vel_stamped:=true` for TwistStamped. |
| `[/id]/goal_pose` | geometry_msgs/PoseStamped | ROS → sim | Sets the robot's goal (RViz 2D Goal Pose). Position and heading go to Nav2 on `sim_goal`; an orientation left all zeros counts as no heading. Height (`z`) is ignored: the robot stays on its floor |
| `[/id]/plan` | nav_msgs/Path | ROS → sim | Drawn in the 3D view for external robots |
| `/sim/control` | std_msgs/String | ROS → sim | `play`, `pause`, `reset`, `load <scenario key>`, `speed <x>`, `seed <n>`, `pose_robot <id>\|auto\|none`, `door <id> open\|close\|toggle\|partial\|<0 to 1>`, `lift <id> <level>\|open\|close\|toggle` |
| `/door/hold` | std_msgs/String | ROS → sim | A person opens a door and holds it for a robot: `<door> [full\|partial\|<0 to 1>\|release] [robot <id>] [human <id>] [group <id>] [follow]`, or JSON with the fields of the [`holdDoor` event](worlds.md#people-holding-doors). Sent again for a door being held, it changes how far it is held open; `release` lets go |
| `/humans/task` | std_msgs/String | ROS → sim | One person does something for a robot, as if they had agreed to help: `<person> follow [<robot>] [<dist>]` (walks behind it, 1.4 m back), `<person> lift [<robot>] [<level>] [follow]` (calls the elevator nearest the robot to its floor and, once the robot is in, sends it to `<level>`, by default the floor of the robot's goal; with `follow`, walks behind the robot to the elevator first), `<person> stop` (stops, and lets go of a door they hold). JSON: `{human, task, robot, dist, lift, to, follow, timeout, say}`. The robot defaults to the one nearest the person. See [People helping a robot](people.md#people-helping-a-robot) |
| `/sim/scenario` | std_msgs/String | ROS → sim | A full scenario JSON (copy one from the Script window) |
| `/robot_description` | std_msgs/String | ROS → sim | URDF (transient local). Becomes a robot body in the page; `package://` meshes are served by the bridge from `/pkg/<package>/` |
| `[/id]/audio`, `/humans/<person>/audio` | std_msgs/UInt8MultiArray | both | What the robot / person says, as audio: a whole WAV, MP3, OGG or FLAC file per message, or raw 16-bit PCM (`audio_rate`, `audio_channels`). Published to it: played on the speakers. Published by the bridge: text to speech of scripted lines (WAV) |
| `[/id]/audio_text`, `/humans/<person>/audio_text` | std_msgs/String | both | What the robot / person says, as text. Published to it: shown above them. Published by the bridge: scripted lines and lines typed in the page. Person ids use `_` for other characters: `walkers-3` → `/humans/walkers_3/...` |
| `/interaction/start` | std_msgs/String | ROS → sim | Start a conversation: `r1 guest-1` (the robot asks), `guest-1 r1` (the person calls the robot), `r1` (nearest free person in the robot's room, see [Who answers a robot](people.md#who-answers-a-robot)), or JSON `{robot, human, group, initiator, respond, accept, dialogue, decline, timeout}`. A robot already in a conversation leaves it for the new one |
| `/interaction/response` | std_msgs/String | ROS → sim | A person's answer to a robot that asked: `guest-1 accept` / `guest-1 decline`, or `{human, accept}` |
| `/interaction/end` | std_msgs/String | ROS → sim | End a conversation: its id (`c2`), a robot or person id, or `all`. A robot that gives up on a request ends it here; one that drives away before they talk ends it by itself (see [How a conversation goes](conversations.md#how-a-conversation-goes)) |
| `/interaction/state` | std_msgs/String (JSON) | sim → ROS | Every conversation event (`started`, `approach`, `asking`, `accepted`, `declined`, `joining`, `talking`, `ended`, `error`), latched |
| `/sim/speech` | std_msgs/String (JSON) | sim → ROS | Every line anyone says: speaker, text, source (`script`, `gui`, `ros`), conversation |

Sensors and their topics are described in [Sensors on ROS 2](sensors.md#sensors-on-ros-2), speech and conversations in [Speech and conversation topics](conversations.md#speech-and-conversation-topics).

## The pose of one robot

`/robot_pose` is a single topic, never namespaced, with the true pose of one robot in the `map` frame (`geometry_msgs/PoseStamped`), published with each odometry message and stamped like it. It is for nodes that want a pose without reading TF: a logger, a planner of your own, a people-aware controller.

Any robot can have it, on a built-in planner or driven by ROS, and only one does at a time: choosing a robot takes the topic from the one that had it. By default it is the robot on the root topics. Choose another in any of these ways, also while the simulation runs:

| Where | How |
|---|---|
| The page | **Publish /robot_pose for this robot** in the robot's card, in the **Robots** window (row **ROS pose topic**) or the **ROS 2** window. The robot that has the topic shows **Stop publishing /robot_pose**, and its card in the ROS 2 window lists the topic. Without a connection to the bridge the button is greyed out and says why |
| `/sim/control` | `ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'pose_robot r2'}"` |
| Parameter | `ros2 param set /cohuro_bridge pose_robot r2`, or at start: `ros2 launch cohuro_bridge sim.launch.py pose_robot:=r2` |

The value is a robot id, `auto` (the robot on the root topics) or `none` (no robot: nothing is published). All three ways set the same choice, so `ros2 param get /cohuro_bridge pose_robot` always shows it, and `/sim/status` has the robot now on the topic as `pose_robot`.

The choice is kept when you restart or load another scenario. If that scenario has no robot with the chosen id, nothing is published on `/robot_pose` (the bridge logs a warning) until a scenario has that robot again.

## Frames and coordinates

- **TF**: `map → odom → base frame` for every robot. For URDF robots the base frame is the URDF's root link (`base_footprint` for TurtleBot3); run `robot_state_publisher` with the same URDF to get the full tree and the robot model in RViz. The bridge also publishes the URDF's fixed joints and every sensor frame on `/tf_static`.
- **Coordinates** follow REP-103 (x forward, y left, z up). The page's x / z map to ROS as `X = x`, `Y = -z`, `yaw_ROS = yaw_sim - 90°`; everything published is already converted (see [Coordinates](scenario-files.md#coordinates)).
- **Time**: `/clock` is simulation time. Run your nodes with `use_sim_time:=true`.
- **Floors**: `/map` is the occupancy of floor 0, and poses are 2D, so a robot on another floor appears at its x, y on the same map.

## Scripting experiments from ROS

```bash
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'load crowd'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'seed 42'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'pose_robot r2'}"     # r2's pose on /robot_pose
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'door R7 open'}"      # worlds with doors
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'door R7 partial'}"   # part open (or a number, 0 to 1)
ros2 topic pub --once /door/hold std_msgs/msg/String "{data: 'corridor_door partial robot r1'}"   # someone holds it part open
ros2 topic pub --once /door/hold std_msgs/msg/String "{data: 'corridor_door full'}"   # ... now wide open
ros2 topic echo /door/state
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'lift lift -1'}"      # call or send an elevator to level -1
ros2 topic pub --once /sim/scenario std_msgs/msg/String "{data: '$(cat my_scenario.json | tr -d '\n')'}"
ros2 bag record /tf /odom /scan /humans/state /sim/metrics /cmd_vel /clock
```

`/sim/control` takes `play`, `pause`, `reset`, `load <key>`, `speed <x>` (0.1 to 8), `seed <n>`, `pose_robot <id>|auto|none` (see [The pose of one robot](#the-pose-of-one-robot)), `door <id> open|close|toggle|partial|<0 to 1>` and `lift <id> <level>|open|close|toggle`, with door and elevator ids as in the scenario (`R3`, `lift`). `/door/hold` has a person open a door and hold it for a robot (see [People holding doors](worlds.md#people-holding-doors)), and switches between part and wide open while they hold it. Conversations are started and answered on their own topics; `tools/ros/talk_test.py` runs a whole one (see [Conversation events](conversations.md#conversation-events)).

## Switching worlds or scenarios while connected

You can change the world, load another scenario or restart at any time; ROS follows along:

- The bridge republishes `/map` (latched) and `map → odom`, and Nav2's global costmap picks up the new map, including a new size.
- Each restart begins a new **trial**. The simulator clock restarts at 0, but ROS time (`/clock`, all stamps) carries on from where it was, so TF buffers, Nav2 and `ros2 bag` never see time go backwards. `/sim/status` reports the current `time_offset` (ROS time = simulator time + offset).
- The scenario goal is published again on `sim_goal`, even if it is the same point. `goal_sender` cancels Nav2's goal from the previous trial, clears both costmaps (so obstacles from the previous world don't linger), waits 1 s of sim time for the costmaps to catch up with the robot's new start pose (`settle_time`) and sends the new goal. A goal given during a trial preempts the running one.
- `sim_goal` is only published for robots ROS drives (`external` planner). In a scenario where the built-in planner drives the robot, Nav2 stays idle instead of chasing a robot that ignores its `/cmd_vel`.
- Laser scans are published one state update (one simulation step, 33 ms) after the TF for their stamp. Nav2's costmaps then transform each scan at once. Without this, a costmap could get stuck on an old robot pose after a while, showing as `Failed to make progress`, `Controller patience exceeded` or `extrapolation into the past` errors.
- Robots keep their settings when only the world changes. A robot standing inside a wall in the new world is moved to the nearest free spot. Robots that ROS should drive must use the `external` planner in the new scenario too.
- A page that connects while a trial is running (a reconnect, or **Connect** in the ROS 2 window) continues ROS time 1 s later, so `/clock` does not jump ahead by the simulator's time.

## Changing a robot while connected

You can change a robot's **Body** or sensors at any time, also while Nav2 or your own node is driving it. Like any edit, this starts a new trial (see above), and:

- **Topics stay up.** `cmd_vel`, `odom`, `/robot_pose`, `goal_pose` and every sensor topic the new body also has keep their publishers and subscriptions, so nodes stay connected and no command is lost. Only sensor topics that come or go are created or removed.
- **The base frame follows the body.** A TurtleBot3 or Shelfy has `base_footprint` as its root link, so `odom → base_footprint → base_link`. Nav2's `robot_base_frame: base_link` keeps working.
- **`/scan` keeps running.** With a robot that has several 2D lidars, like Shelfy, `/scan` is all of them merged, so the RViz config and Nav2 parameters work unchanged and see all around.
- **Nav2's footprint does not follow the body.** `robot_radius` in `nav2_params.yaml` is fixed, so give it your robot's size with `params_file:=...`.

## Robots with several 2D lidars

With two or more 2D lidars, a robot publishes:

| Topic | What | Frame |
|---|---|---|
| `scan_front` | The lidar furthest forward (largest `x` of its mount) | Its own |
| `scan_back` | The lidar furthest back | Its own |
| `<sensor>/scan` | Any other lidar | Its own |
| `scan` | All of them merged | The URDF's merged-scan frame, else `scan_merged` |

The merged `scan` is a full circle, as fine as the finest lidar, at the rate of the fastest. Shelfy's two 270° TiMs give 1080 rays at 20 Hz, covering all directions.

- **Frame:** a link with `virtual` or `merged` and `laser`, `lidar` or `scan` in its name, like `virtual_base_laser_link`, if the URDF has one. Otherwise the bridge adds `scan_merged`, above the base frame at the lidars' mean height.
- **Mounts and movement:** every ray is placed in the world with the pose its lidar had when it measured, so tilted or upside-down lidars and the robot's movement between sweeps are taken into account.
- **Directions:** per direction the nearest return wins. `inf` means rays went that way and hit nothing. `NaN` means no lidar can see that way, so a costmap does not take a blind spot for free space.
- **Range:** ranges are measured from the merged frame, so `range_max` is the largest lidar range plus the distance of that lidar from the frame.
- **Your own `scan`:** a sensor with `topicOverride: "scan"` keeps that topic, and no merged scan is published.

## When there is more sensor data than the link can carry

`/clock`, `/tf`, odometry, 2D scans, people and goals always go first. Point clouds and images only use what is left over: they go out at once while less than 4 MB is waiting in the connection, and beyond that one frame per sensor stream waits to be sent, and a newer frame replaces it. So on a slow link ROS gets fewer point clouds and images, but they stay recent and time keeps running. While more than 4 MB is waiting, cameras are not captured at all, which also gives the page its frame rate back.

On the ROS side, images and point clouds are published by a node of their own, `cohuro_bridge_sensors`, which has its own DDS participant, so subscribing to them does not disturb `/tf`.

The ROS 2 window shows **sensor frames dropped** when this happens. Lower `rate`, `width` and `height` in the Sensors card if you need every frame.

## Running on past the end, and in the background

- While ROS is connected, a trial that reaches its end (duration, goal reached or a scripted `end`) adds its metrics to Results and then **keeps running** instead of pausing. Without ROS it pauses.
- The simulation and the ROS stream keep going when the browser tab is in the background or the window is minimised, sensors included: lidars and cameras still render on the GPU at their rates, so scans, point clouds and images look the same as with the window open. Only the view on screen stops until you come back. If your browser still slows it down, start it with `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows` (Chrome/Chromium).
