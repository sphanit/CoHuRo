# Getting started

The simulator can run in two ways. It runs on its own in the browser, or it runs together with ROS 2.

| How | Command | Use it for |
|---|---|---|
| Local, no ROS | Run `python3 serve.py` in the repository's root folder. It opens `http://localhost:8080`. | Everyday use, offline work, saving scenario files, and adding robots, worlds and scenarios to the library |
| With ROS 2 | Run `ros2 launch cohuro_bridge sim.launch.py` (or `nav2.launch.py`). | Driving robots with Nav2 or with your own nodes, and recording bags |

```bash
python3 serve.py                              # no ROS: opens http://localhost:8080
ros2 launch cohuro_bridge sim.launch.py       # with ROS 2: bridge, RViz and the page
ros2 launch cohuro_bridge nav2.launch.py      # with ROS 2 and Nav2 driving the robot
```

> [!TIP]
> Use a desktop browser that supports WebGL 2, such as Chrome, Edge or Firefox. Keep the tab visible while a simulation runs, because browsers slow down the tabs in the background. On a Linux laptop whose NVIDIA GPU is in PRIME on-demand mode, `serve.py` and the launch files open the page in a separate Chrome that renders on the NVIDIA GPU (see [Which GPU the browser uses](rendering.md#which-gpu-the-browser-uses)).

> [!NOTE]
> The first load downloads roughly 90 MB of characters, animation clips, skies and robot meshes. After that, the browser cache makes loading quick.

[Tools reference](tools.md) describes every script, ROS node and launch file together with its options. [ROS 2](ros2.md) explains how to set up ROS 2, which includes building the package and installing Nav2.

## A first run

1. Start `python3 serve.py`. The page opens and runs the **Busy plaza** scenario.
2. Pick another scenario from the list in the play controls at the top, for example **Narrow doorway**. `Help → Scenario library` describes all of them.
3. Click the robot. The inspector at the bottom right shows its state and how close it gets to people. Press <kbd>3</kbd> to follow the robot, <kbd>4</kbd> to look through its camera and <kbd>1</kbd> to go back to the orbit view.
4. Open `Results` to see the metrics of this trial. When the trial ends, its row stays in the table.
5. Change something. For example, give a group more people or a different task in `People`, or try another planner in `Robots`. Every edit restarts the trial with the same random seed, so that you always compare like with like.
6. Use `File → Save scenario file` to keep your version as a JSON file.

After this, [The interface](interface.md) explains everything the page can do, and [Building scenarios](people.md) shows how to make your own scenarios.

## How it fits together

![How the page, the ROS 2 bridge and ROS 2 fit together](../ros2_ws/src/cohuro_bridge/web/docs/img/architecture.svg "The simulation runs in the browser page, and the bridge node turns it into ROS 2 topics")

- **The simulator is a web page.** The people, the robots and their planners, the conversations, the metrics and the 3D view all run in the browser. The page works offline and needs no build step.
- **`serve.py`** serves the page on its own when you don't need ROS.
- **The `cohuro_bridge` node** (the ROS 2 bridge) serves the same page and connects to it over a WebSocket. It publishes the simulation on ROS 2 topics such as `/clock`, `/tf`, `/map`, odometry, lidar and people. It also passes `cmd_vel`, goals and speech back to the page. Therefore, Nav2, RViz, `rosbag` and your own nodes see an ordinary robot.

## Terms used in this guide

| Term | Meaning | In the JSON |
|---|---|---|
| **Scenario** | A scenario is a complete experiment with a world, people, robots and a script. It is loaded from the scenario list and saved as one JSON file. | the whole file ([Scenario files](scenario-files.md)) |
| **Trial** | A trial is one run of a scenario from t = 0. Every edit or restart starts a new trial, and its metrics go to Results when it ends. | |
| **World**, **place** | The world is where the scenario happens. It can be a built-in place, a custom layout, an imported mesh or a world from the library. | `env` ([Worlds](worlds.md)) |
| **Walkable area** | The walkable area is where people and robots can be. It is the union of a set of rectangles, and everything outside it is solid wall. Built-in places compute it, and a custom layout lists it. | `env.walk` ([The walkable area](worlds.md#the-walkable-area-walk)) |
| **Obstacle** | An obstacle is anything placed in the world that blocks the way, such as furniture, a column, a wall section or a door. | `env.obstacles` ([Obstacles](worlds.md#obstacles)) |
| **Floor**, **level** | A floor is one storey of a world that has several. Level 0 is the main floor, and -1 is the one below it. | `level` ([Several floors](worlds.md#several-floors-stairs-and-elevators)) |
| **Group** | A group is a number of people who share a task and its settings. Its members are named `<group>-1`, `<group>-2` and so on. | `humans[]` ([People](people.md)) |
| **Task** | The task is what a group or a robot does, for example wander, go to a goal, queue, sit or patrol. | `task` |
| **Region** | A region is an area on the floor. It is a circle `{x, z, r}` or a rectangle `{x, z, w, d}`, and it is used for spawn points, goals and areas. | `spawn`, `goal`, `area`, `exit`, `at` ([Regions](people.md#regions)) |
| **Body** | The body is a robot's model, footprint and default speed. It is either a built-in body or a URDF robot. | `robots[].type` ([Bodies](robots.md#bodies)) |
| **Planner** | The planner decides how a robot turns its path into motion. The planner `external` leaves the robot to ROS. | `robots[].planner` ([Planners](robots.md#planners)) |
| **Event** | An event is a scripted action that fires once, either at a given time or when a condition is met. | `events[]` ([Events](scenario-files.md#events)) |
| **Conversation** | A conversation happens when a robot and a person stop to talk. | `interaction`, the `interact` event ([Conversations](conversations.md)) |

Positions are given as `x` and `z` in metres on the floor, and `y` points up. The yaw is in degrees, and a yaw of 0 faces +z (see [Coordinates](scenario-files.md#coordinates)).
