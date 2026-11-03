# Getting started

There are two ways to run the simulator: on its own, or with ROS 2.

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

Every script, ROS node and launch file, with its options, is described in [Tools reference](tools.md). Setting up ROS 2 (building the package, Nav2) is in [ROS 2](ros2.md).

## A first run

1. Start `python3 serve.py`. The page opens with the **Busy plaza** scenario running.
2. Pick another scenario from the list in the play controls at the top, for example **Narrow doorway**. `Help → Scenario library` describes them all.
3. Click the robot. The inspector (bottom right) shows its state and how close it gets to people; <kbd>3</kbd> follows it, <kbd>4</kbd> looks through its camera, <kbd>1</kbd> goes back to the orbit view.
4. Open `Results` to see this trial's metrics. When the trial ends, its row stays in the table.
5. Change something: in `People`, give a group more people or a different task; in `Robots`, try another planner. Every edit restarts the trial with the same random seed, so you compare like with like.
6. `File → Save scenario file` keeps your version as JSON.

Then read [The interface](interface.md) for everything the page can do, and [Building scenarios](people.md) to make your own.

## How it fits together

![How the page, the ROS 2 bridge and ROS 2 fit together](../ros2_ws/src/socnav_bridge/web/docs/img/architecture.svg "The simulation runs in the browser page; the bridge node turns it into ROS 2 topics")

- **The simulator is a web page.** Everything happens in the browser: the people, the robots and their planners, the conversations, the metrics and the 3D view. It runs offline and needs no build step.
- **`serve.py`** serves the page on its own, when you don't need ROS.
- **The `socnav_bridge` node** (the ROS 2 bridge) serves the same page and connects to it over a WebSocket. It publishes the simulation on ROS 2 topics (`/clock`, `/tf`, `/map`, odometry, lidar, people) and passes `cmd_vel`, goals and speech back to the page. Nav2, RViz, `rosbag` and your own nodes see an ordinary robot.

## Terms used in this guide

| Term | Meaning | In the JSON |
|---|---|---|
| **Scenario** | A complete experiment: a world, people, robots and a script. Loaded from the scenario list, saved as one JSON file. | the whole file ([Scenario files](scenario-files.md)) |
| **Trial** | One run of a scenario from t = 0. Every edit or restart starts a new trial; its metrics go to Results when it ends. | |
| **World**, **place** | Where the scenario happens: a built-in place, a custom layout, an imported mesh or a world from the library. | `env` ([Worlds](worlds.md)) |
| **Walkable area** | Where people and robots can be: the union of a set of rectangles. Everything outside it is solid (walls). Built-in places compute it; a custom layout lists it. | `env.walk` ([The walkable area](worlds.md#the-walkable-area-walk)) |
| **Obstacle** | A piece of furniture, a column, a wall section, a door: anything placed in the world that blocks the way. | `env.obstacles` ([Obstacles](worlds.md#obstacles)) |
| **Floor**, **level** | One storey of a world with several. Level 0 is the main floor, -1 the one below. | `level` ([Several floors](worlds.md#several-floors-stairs-and-elevators)) |
| **Group** | A number of people who share a task and settings. Members are named `<group>-1`, `<group>-2`… | `humans[]` ([People](people.md)) |
| **Task** | What a group or robot does: wander, go to a goal, queue, sit, patrol… | `task` |
| **Region** | An area on the floor: a circle `{x, z, r}` or a rectangle `{x, z, w, d}`, used for spawn points, goals and areas. | `spawn`, `goal`, `area`, `exit`, `at` ([Regions](people.md#regions)) |
| **Body** | A robot's model, footprint and default speed: a built-in one or a URDF robot. | `robots[].type` ([Bodies](robots.md#bodies)) |
| **Planner** | How a robot turns its path into motion, or `external` for ROS. | `robots[].planner` ([Planners](robots.md#planners)) |
| **Event** | A scripted action that fires once, at a time or when a condition is met. | `events[]` ([Events](scenario-files.md#events)) |
| **Conversation** | A robot and a person stopping to talk. | `interaction`, the `interact` event ([Conversations](conversations.md)) |

Positions are `x` and `z` in metres on the floor, `y` is up, and yaw is in degrees with 0 facing +z (see [Coordinates](scenario-files.md#coordinates)).
