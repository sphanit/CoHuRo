# ROS 2

The `cohuro_bridge` package connects the simulator page to ROS 2 (Humble and Jazzy). The bridge node serves the page, talks to it over a WebSocket, and turns the simulation into ordinary ROS 2 topics. Hence, Nav2, RViz, `ros2 bag` and your own nodes see robots with odometry, TF and sensors, and people as ground truth. [How it fits together](getting-started.md#how-it-fits-together) shows the overall picture.

## Building the package

The package is tested on Ubuntu 22.04 with ROS 2 Humble and on Ubuntu 24.04 with ROS 2 Jazzy.

```bash
cd HRI_Sim/ros2_ws
sudo apt install ros-$ROS_DISTRO-navigation2     # only for nav2.launch.py; the bridge itself needs nothing extra
rosdep install --from-paths src --ignore-src -y  # optional, installs the rest
colcon build --symlink-install
source install/setup.bash
```

With `--symlink-install`, edits to the page (`web/`) show up after a reload. Without it, run `colcon build` again after changing files.

## Driving a robot yourself

```bash
ros2 launch cohuro_bridge sim.launch.py
```

This command starts the bridge and RViz, and it opens `http://localhost:8080/#ros_nav2` in your browser (`open_browser:=false` skips this). On a laptop whose NVIDIA GPU is in PRIME on-demand mode, the page opens in a separate Chrome on the NVIDIA GPU (see [Which GPU the browser uses](rendering.md#which-gpu-the-browser-uses)). The page connects to the bridge by itself, and the play controls then show a green **ROS 2** chip.

In the **ROS 2: Nav2 through a plaza** scenario, the robot `r1` is on the **External (ROS 2 cmd_vel)** planner and waits for velocity commands, as shown below.

```bash
ros2 topic pub -r 10 /cmd_vel geometry_msgs/msg/Twist "{linear: {x: 0.5}, angular: {z: 0.2}}"
# or the example controller (heads for the scenario goal, avoids lidar returns):
ros2 run cohuro_bridge reactive_controller --ros-args -p use_sim_time:=true
# or: ros2 launch cohuro_bridge sim.launch.py controller:=reactive
```

Any scenario works with ROS. To hand a robot over to ROS, open the **ROS 2** window and click **Let ROS drive this robot**, or set its planner to External in the **Robots** window. The ROS 2 window also lists the topic names of every robot in the current scenario.

> [!IMPORTANT]
> Only robots on the **External (ROS 2 cmd_vel)** planner follow `cmd_vel`. The odometry and sensors of a robot on a built-in planner are still published, so that you can record it or use it as a moving obstacle. However, it ignores commands from ROS.

## With Nav2

```bash
ros2 launch cohuro_bridge nav2.launch.py
```

This command starts the bridge, RViz, `goal_sender` and the parts of Nav2 it needs (the planner server, the DWB controller, the behavior server and the BT navigator). When the scenario starts, `goal_sender` sends the robot's goal to Nav2. You can also click **2D Goal Pose** in RViz, and then both Nav2 and the simulator receive the goal. The trial ends when the robot reaches its goal, and its metrics appear in Results and on `/sim/metrics`.

- Other scenarios are started with `ros2 launch cohuro_bridge nav2.launch.py scenario:=doorway`. Then switch the robot to the External planner in the page.
- Your own Nav2 configuration is passed with `params_file:=/path/to/params.yaml`.
- Localisation is perfect, because the bridge publishes `map → odom` as the identity. Hence, AMCL is not needed. To test your own localisation, run the bridge with the parameter `publish_map_odom` set to `false`.

[Tools reference](tools.md#running-the-simulator) lists every launch argument and node parameter.

## Topics

The first robot in the scenario uses the root topics and frames, so that the defaults of Nav2 and RViz work unchanged. The other robots are namespaced by their id, for example `/r2/cmd_vel` with the frames `r2/odom` and `r2/base_link`. A different root robot is chosen with `root_robot:=r2`. In the table, `[/id]` stands for that namespace.

| Topic | Type | Direction | Notes |
|---|---|---|---|
| `/clock` | rosgraph_msgs/Clock | sim → ROS | Simulation time, published at every simulation step (30 Hz). Run your nodes with `use_sim_time:=true`. |
| `/tf`, `/tf_static` | tf2_msgs/TFMessage | sim → ROS | `/tf` carries `map → odom → base_link` for each robot at every simulation step (30 Hz). Hence, every sensor message has a transform at exactly its stamp. `/tf_static` carries the fixed joints of URDFs, the sensor frames and the optical frames of cameras. |
| `/map` | nav_msgs/OccupancyGrid | sim → ROS | Static obstacles at 0.1 m, transient local |
| `[/id]/odom` | nav_msgs/Odometry | sim → ROS | |
| `/robot_pose` | geometry_msgs/PoseStamped | sim → ROS | The pose of one robot in the `map` frame, published with every odometry message. You choose the robot, and only one robot has the topic at a time (see [The pose of one robot](#the-pose-of-one-robot)). |
| `[/id]/scan` | sensor_msgs/LaserScan | sim → ROS | The robot's 2D lidar. With several 2D lidars, all of them are merged into one full circle (see [Robots with several 2D lidars](#robots-with-several-2d-lidars)). By default, it covers 360° in steps of 0.5° up to 12 m at 20 Hz, in the frame `base_scan`. It is rendered against the 3D scene, so that it sees the real shapes of walls, furniture, people's legs and robots. |
| `[/id]/scan_front`, `[/id]/scan_back` | sensor_msgs/LaserScan | sim → ROS | For a robot with several 2D lidars, these are the lidar furthest forward and the lidar furthest back, each in its own frame. Any other lidar is on `[/id]/<sensor>/scan`. |
| `[/id]/<sensor>/points` | sensor_msgs/PointCloud2 | sim → ROS | 3D lidars, with x, y and z in the sensor frame |
| `[/id]/<sensor>/image_raw`, `camera_info` | sensor_msgs/Image, CameraInfo | sim → ROS | RGB cameras (`rgb8`) |
| `[/id]/<sensor>/image_raw/compressed`, `[/id]/<sensor>/color/image_raw/compressed` | sensor_msgs/CompressedImage | sim → ROS | The colour image as JPEG, for networks and recording (see [Sensors on ROS 2](sensors.md#sensors-on-ros-2)) |
| `[/id]/<sensor>/color/...`, `depth/...` | sensor_msgs/Image, CameraInfo | sim → ROS | RGB-D cameras, with `image_raw` (`rgb8`, and `32FC1` depth in metres) and `camera_info` in the optical frame of the camera |
| `[/id]/sim_goal` | geometry_msgs/PoseStamped | sim → ROS | The robot's goal, transient local, only for robots with the `external` planner. Its heading is the one given on `goal_pose`. A goal without a heading (from the scenario, or from a click) faces the way in which the robot arrives, from where it was when the goal was set. |
| `[/id]/joint_states` | sensor_msgs/JointState | sim → ROS | Wheel joints of URDF robots, so that `robot_state_publisher` can build the TF tree |
| `/humans/markers` | visualization_msgs/MarkerArray | sim → ROS | Bodies, ids and velocity arrows |
| `/humans/poses` | geometry_msgs/PoseArray | sim → ROS | |
| `/humans/state` | std_msgs/String (JSON) | sim → ROS | id, x, y, yaw, vx, vy and group for each person, as ground truth for prediction models |
| `/sim/metrics` | std_msgs/String (JSON) | sim → ROS | Minimum gap, times in the proxemic zones, contacts, freezing, time to goal and path length (1 Hz) |
| `/sim/status`, `/sim/notes` | std_msgs/String (JSON) | sim → ROS | The scenario name, seed and naming, and the scripted notes |
| `/door/state` | std_msgs/String (JSON) | sim → ROS | It lists every door with `id`, `label`, `level`, `x` and `y` (the centre of the doorway in the map frame), `open` (0 closed to 1 wide open), `percent` (0 to 100) and `state` (`closed`, `partial`, `open`). While someone holds the door, it also has `holder`, `robot` and `phase`. `waiting` lists the robots stopped in front of the door. It is latched and published on every change. |
| `[/id]/cmd_vel` | geometry_msgs/Twist | ROS → sim | It is used only by robots on the External planner. Commands older than 0.5 s (simulation time) stop the robot. Use `cmd_vel_stamped:=true` for TwistStamped. |
| `[/id]/goal_pose` | geometry_msgs/PoseStamped | ROS → sim | It sets the robot's goal (the 2D Goal Pose of RViz). The position and heading go to Nav2 on `sim_goal`, and an orientation left all zeros counts as no heading. The height (`z`) is ignored, so that the robot stays on its floor. |
| `[/id]/plan` | nav_msgs/Path | ROS → sim | It is drawn in the 3D view for external robots. |
| `/sim/control` | std_msgs/String | ROS → sim | `play`, `pause`, `reset`, `load <scenario key>`, `speed <x>`, `seed <n>`, `pose_robot <id>\|auto\|none`, `door <id> open\|close\|toggle\|partial\|<0 to 1>\|<n>%` and `lift <id> <level>\|open\|close\|toggle` |
| `/door/hold` | std_msgs/String | ROS → sim | A person opens a door and holds it for a robot. The message is `<door> [full\|partial\|<0 to 1>\|<n>%\|release] [robot <id>] [human <id>] [group <id>] [follow]`, or JSON with the fields of the [`holdDoor` event](worlds.md#people-holding-doors). Sent again for a door that is being held, it changes how far the door is held open, and `release` lets go. An opening above 1 (`60`) is read as per cent. |
| `/humans/task` | std_msgs/String | ROS → sim | One person does something for a robot, as if they had agreed to help. `<person> follow [<robot>] [<dist>]` makes them walk behind it, 1.4 m back. `<person> lift [<robot>] [<level>] [follow]` makes them call the elevator nearest the robot to its floor, and send it to `<level>` once the robot is in (by default the floor of the robot's goal). With `follow`, they first walk behind the robot to the elevator. `<person> stop` makes them stop and let go of a door they hold. In JSON, the message is `{human, task, robot, dist, lift, to, follow, timeout, say}`. By default, the robot is the one nearest the person. See [People helping a robot](people.md#people-helping-a-robot). |
| `/sim/scenario` | std_msgs/String | ROS → sim | A full scenario JSON, which you can copy from the Script window |
| `/robot_description` | std_msgs/String | ROS → sim | A URDF (transient local), which becomes a robot body in the page. The bridge serves its `package://` meshes from `/pkg/<package>/`. |
| `[/id]/audio`, `/humans/<person>/audio` | std_msgs/UInt8MultiArray | both | What the robot or person says, as audio. Each message is a whole WAV, MP3, OGG or FLAC file, or raw 16-bit PCM (`audio_rate`, `audio_channels`). Audio published to it is played on the speakers, and the bridge publishes the text to speech of scripted lines (WAV) on it. |
| `[/id]/audio_text`, `/humans/<person>/audio_text` | std_msgs/String | both | What the robot or person says, as text. Text published to it is shown above them, and the bridge publishes the scripted lines and the lines typed in the page on it. Person ids use `_` for other characters, so that `walkers-3` becomes `/humans/walkers_3/...`. |
| `/interaction/start` | std_msgs/String | ROS → sim | It starts a conversation. `r1 guest-1` means that the robot asks, `guest-1 r1` means that the person calls the robot, and `r1` alone picks the nearest free person in the robot's room (see [Who answers a robot](people.md#who-answers-a-robot)). JSON takes `{robot, human, group, initiator, respond, accept, dialogue, decline, timeout}`. A robot that is already in a conversation leaves it for the new one. |
| `/interaction/response` | std_msgs/String | ROS → sim | A person's answer to a robot that asked, as `guest-1 accept`, `guest-1 decline` or `{human, accept}` |
| `/interaction/end` | std_msgs/String | ROS → sim | It ends a conversation, given by its id (`c2`), by a robot or person id, or by `all`. A robot that gives up on a request ends it here. A robot that drives away before they talk ends it by itself (see [How a conversation goes](conversations.md#how-a-conversation-goes)). |
| `/interaction/state` | std_msgs/String (JSON) | sim → ROS | Every conversation event (`started`, `approach`, `asking`, `accepted`, `declined`, `joining`, `talking`, `ended`, `error`), latched |
| `/sim/speech` | std_msgs/String (JSON) | sim → ROS | Every line that anyone says, with the speaker, the text, the source (`script`, `gui`, `ros`) and the conversation |

[Sensors on ROS 2](sensors.md#sensors-on-ros-2) describes the sensors and their topics, and [Speech and conversation topics](conversations.md#speech-and-conversation-topics) describes speech and conversations.

## The pose of one robot

`/robot_pose` is a single topic that is never namespaced. It carries the true pose of one robot in the `map` frame (`geometry_msgs/PoseStamped`), and it is published with each odometry message and stamped like it. It is meant for nodes that want a pose without reading TF, such as a logger, a planner of your own or a people-aware controller.

Any robot can have this topic, whether it is on a built-in planner or driven by ROS. However, only one robot has it at a time, so choosing a robot takes the topic from the one that had it. By default, it is the robot on the root topics. You can choose another robot in any of the following ways, also while the simulation runs.

| Where | How |
|---|---|
| The page | Click **Publish /robot_pose for this robot** in the robot's card, either in the **Robots** window (row **ROS pose topic**) or in the **ROS 2** window. The robot that has the topic shows **Stop publishing /robot_pose**, and its card in the ROS 2 window lists the topic. Without a connection to the bridge, the button is greyed out and says why. |
| `/sim/control` | `ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'pose_robot r2'}"` |
| Parameter | `ros2 param set /cohuro_bridge pose_robot r2`, or `ros2 launch cohuro_bridge sim.launch.py pose_robot:=r2` at start |

The value is a robot id, `auto` (the robot on the root topics) or `none` (no robot, so nothing is published). All three ways set the same choice. Hence, `ros2 param get /cohuro_bridge pose_robot` always shows it, and `/sim/status` gives the robot currently on the topic as `pose_robot`.

The choice is kept when you restart or load another scenario. If that scenario has no robot with the chosen id, nothing is published on `/robot_pose` until a scenario has that robot again, and the bridge logs a warning.

## Frames and coordinates

- **TF.** Every robot has `map → odom → base frame`. For URDF robots, the base frame is the root link of the URDF (`base_footprint` for TurtleBot3). Run `robot_state_publisher` with the same URDF to get the full tree and the robot model in RViz. The bridge also publishes the fixed joints of the URDF and every sensor frame on `/tf_static`.
- **Coordinates** follow REP-103, in which x points forward, y to the left and z up. The page's x and z map to ROS as `X = x`, `Y = -z` and `yaw_ROS = yaw_sim - 90°`. Everything published is already converted (see [Coordinates](scenario-files.md#coordinates)).
- **Time.** `/clock` is the simulation time, so run your nodes with `use_sim_time:=true`.
- **Floors.** `/map` is the occupancy of floor 0, and poses are 2D. Hence, a robot on another floor appears at its x, y on the same map.

## Scripting experiments from ROS

```bash
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'load crowd'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'seed 42'}"
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'pose_robot r2'}"     # r2's pose on /robot_pose
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'door R7 open'}"      # worlds with doors
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'door R7 partial'}"   # part open (or a number, 0 to 1)
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'door R7 60%'}"       # 60% open
ros2 topic pub --once /door/hold std_msgs/msg/String "{data: 'corridor_door partial robot r1'}"   # someone holds it part open
ros2 topic pub --once /door/hold std_msgs/msg/String "{data: 'corridor_door 70%'}"   # ... held 70% open
ros2 topic pub --once /door/hold std_msgs/msg/String "{data: 'corridor_door full'}"   # ... wide open
ros2 topic echo /door/state
ros2 topic pub --once /sim/control std_msgs/msg/String "{data: 'lift lift -1'}"      # call or send an elevator to level -1
ros2 topic pub --once /sim/scenario std_msgs/msg/String "{data: '$(cat my_scenario.json | tr -d '\n')'}"
ros2 bag record /tf /odom /scan /humans/state /sim/metrics /cmd_vel /clock
```

`/sim/control` takes the following commands.

- `play`, `pause`, `reset`, `load <key>`, `speed <x>` (0.1 to 8) and `seed <n>` control the run.
- `pose_robot <id>|auto|none` chooses the robot on `/robot_pose` (see [The pose of one robot](#the-pose-of-one-robot)).
- `door <id> open|close|toggle|partial|<0 to 1>|<n>%` and `lift <id> <level>|open|close|toggle` operate doors and elevators, with the ids used in the scenario (`R3`, `lift`).

`/door/hold` makes a person open a door and hold it for a robot (see [People holding doors](worlds.md#people-holding-doors)). While they hold it, the same topic changes how far they hold it open (`partial`, `full`, 0 to 1, or a percentage). Conversations are started and answered on their own topics, and `tools/ros/talk_test.py` runs a whole conversation (see [Conversation events](conversations.md#conversation-events)).

## Switching worlds or scenarios while connected

You can change the world, load another scenario or restart at any time, and ROS follows along as described below.

- The bridge republishes `/map` (latched) and `map → odom`, and the global costmap of Nav2 picks up the new map, including a new size.
- Each restart begins a new **trial**. The simulator clock restarts at 0, but ROS time (`/clock` and all stamps) carries on from where it was. Therefore, TF buffers, Nav2 and `ros2 bag` never see time go backwards. `/sim/status` reports the current `time_offset`, so that ROS time equals the simulator time plus this offset.
- The scenario goal is published again on `sim_goal`, even if it is the same point. `goal_sender` then cancels the Nav2 goal of the previous trial and clears both costmaps, so that obstacles from the previous world don't linger. It waits 1 s of simulation time for the costmaps to catch up with the robot's new start pose (`settle_time`), and then sends the new goal. A goal given during a trial preempts the running one.
- `sim_goal` is published only for robots that ROS drives (`external` planner). In a scenario where the built-in planner drives the robot, Nav2 therefore stays idle instead of chasing a robot that ignores its `/cmd_vel`.
- Laser scans are published one state update (one simulation step of 33 ms) after the TF for their stamp. Hence, the costmaps of Nav2 can transform each scan at once. Without this delay, a costmap could get stuck on an old robot pose after a while, which shows as `Failed to make progress`, `Controller patience exceeded` or `extrapolation into the past` errors.
- Robots keep their settings when only the world changes. A robot that stands inside a wall in the new world is moved to the nearest free spot. Note that robots that ROS should drive must use the `external` planner in the new scenario too.
- A page that connects while a trial is running (after a reconnect, or with **Connect** in the ROS 2 window) continues ROS time 1 s later. Hence, `/clock` does not jump ahead by the simulator's time.

## Changing a robot while connected

You can change the **Body** or the sensors of a robot at any time, also while Nav2 or your own node is driving it. Like any edit, this starts a new trial (see above), and the following holds.

- **Topics stay up.** `cmd_vel`, `odom`, `/robot_pose`, `goal_pose` and every sensor topic that the new body also has keep their publishers and subscriptions. Therefore, nodes stay connected and no command is lost. Only the sensor topics that come or go are created or removed.
- **The base frame follows the body.** A TurtleBot3 or Shelfy has `base_footprint` as its root link, which gives `odom → base_footprint → base_link`. The setting `robot_base_frame: base_link` of Nav2 keeps working.
- **`/scan` keeps running.** With a robot that has several 2D lidars, like Shelfy, `/scan` is all of them merged. Hence, the RViz config and the Nav2 parameters work unchanged and see all around.
- **The footprint of Nav2 does not follow the body.** `robot_radius` in `nav2_params.yaml` is fixed, so give it the size of your robot with `params_file:=...`.

## Robots with several 2D lidars

A robot with two or more 2D lidars publishes the following topics.

| Topic | What | Frame |
|---|---|---|
| `scan_front` | The lidar furthest forward (the largest `x` of its mount) | Its own |
| `scan_back` | The lidar furthest back | Its own |
| `<sensor>/scan` | Any other lidar | Its own |
| `scan` | All lidars merged | The merged-scan frame of the URDF, or otherwise `scan_merged` |

The merged `scan` is a full circle. It is as fine as the finest lidar and comes at the rate of the fastest one. For example, the two 270° TiMs of Shelfy give 1080 rays at 20 Hz, which cover all directions.

- **Frame.** If the URDF has a link with `virtual` or `merged` and `laser`, `lidar` or `scan` in its name, like `virtual_base_laser_link`, the merged scan uses it. Otherwise, the bridge adds `scan_merged` above the base frame, at the mean height of the lidars.
- **Mounts and movement.** Every ray is placed in the world with the pose that its lidar had when it measured. Hence, tilted or upside-down lidars and the movement of the robot between sweeps are taken into account.
- **Directions.** In each direction, the nearest return wins. `inf` means that rays went that way and hit nothing. `NaN` means that no lidar can see that way, so that a costmap does not take a blind spot for free space.
- **Range.** Ranges are measured from the merged frame. Therefore, `range_max` is the largest range of the lidars plus the distance of that lidar from the frame.
- **Your own `scan`.** A sensor with `topicOverride: "scan"` keeps that topic, and then no merged scan is published.

## When there is more sensor data than the link can carry

`/clock`, `/tf`, odometry, 2D scans, people and goals always go first. Point clouds and images only use what is left over. They go out at once while less than 4 MB is waiting in the connection. Beyond that, one frame per sensor stream waits to be sent, and a newer frame replaces it. Hence, on a slow link, ROS gets fewer point clouds and images, but they stay recent and time keeps running. While more than 4 MB is waiting, cameras are not captured at all, which also gives the page its frame rate back.

On the ROS side, images and point clouds are published by a node of their own, `cohuro_bridge_sensors`. This node has its own DDS participant, so that subscribing to them does not disturb `/tf`.

The ROS 2 window shows **sensor frames dropped** when this happens. If you need every frame, lower `rate`, `width` and `height` in the Sensors card.

## Running on past the end, and in the background

- While ROS is connected, a trial that reaches its end (its duration, its goal or a scripted `end`) adds its metrics to Results and then **keeps running** instead of pausing. Without ROS, it pauses.
- The simulation and the ROS stream keep going when the browser tab is in the background or the window is minimised, and this includes the sensors. Lidars and cameras still render on the GPU at their rates, so that scans, point clouds and images look the same as with the window open. Only the view on screen stops until you come back. If your browser still slows the page down, start it with `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows` (Chrome or Chromium).
