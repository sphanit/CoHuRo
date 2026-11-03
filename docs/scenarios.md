# Running scenarios

A **scenario** is a complete experiment: a world, groups of people with tasks, robots with planners and tasks, and an optional event script. Load one from the scenario list in the play controls, or open the page with its key after `#` (`http://localhost:8080/#doorway`). `Help → Scenario library` lists them all with a description, the number of people and robots and the duration, without loading anything.

## Built-in scenarios

The last three in the table (marked 📄) are JSON files in `web/scenarios/`, good examples to copy for your own (see [Adding a scenario to the library](scenario-files.md#adding-a-scenario-to-the-library)). The others are in `web/js/scenarios.js`.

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
| `office` | Busy office | People working at desks and meeting at a table, colleagues carrying boxes, a robot doing rounds in the aisles |
| `station` | Station concourse | Travellers with boxes, older people (some with walking frames), families with children, people waiting on benches |
| `sensors` | Sensors: lidars and cameras | A robot with a 2D lidar, a 3D lidar and an RGB-D camera crossing a station hall: what each sensor measures and publishes |
| `talk_plaza` | Conversations: info robot in a plaza | A robot offering help, people accepting or declining, people starting conversations themselves, people on benches waving it over; scripted dialogues with text to speech |
| `talk_office` | Conversations: office, seated | Conversations with people who stay seated at their desks |
| `talk_ros` | ROS 2: conversations | Nothing scripted: conversations started, answered and voiced from ROS (or the Talk window) |
| `sandbox` | Empty sandbox | Starting point for your own |
| `apartment_tb3` 📄 | Apartment: TurtleBot3 | URDF robot in an imported mesh world |
| `lab_urdf` 📄 | Lab: URDF robots | Two URDF robots in a custom layout (a `walk` list of rectangles) |
| `inria_c104` 📄 | INRIA: C104 floor and ground floor | Two floors with stairs, an elevator and doors, 54 people (38 seated). A wheeled robot that cannot press the elevator buttons asks people passing by to call the car and send it down; a humanoid climbs the stairs. See [the INRIA world](worlds.md#the-inria-world). |

<p align="center">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/office.jpg" alt="office: people at their desks and a robot doing its rounds" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/station.jpg" alt="station: travellers, families and people waiting on benches" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/warehouse.jpg" alt="warehouse: robots sharing aisles with workers" width="32%">
</p>

## Scenario settings

The **World** window holds the whole scenario setup. Its top section has the scenario's name, description, random seed, duration and end condition; below them come the world ([Worlds](worlds.md)). People, robots and the script have their own windows.

- **Seed**: people's preferred speeds, spawn points and choices come from a seeded random generator, so the same seed replays exactly. Click `New` for a different run.
- **Duration**: the trial ends after this many seconds. Leave it empty for no limit.
- **End when done**: if every robot's task is `goto` with `then: stop`, the trial ends when they all arrive and nobody is in a conversation.

> [!IMPORTANT]
> Any edit restarts the scenario from t = 0 with the same seed, so a scenario and its seed always replay exactly. When a trial ends, its metrics are added to the Results window ([Results and metrics](results.md)).

To make your own, start from **Empty sandbox** (`File → New empty scenario`) or from a built-in one, edit it in the windows, and save it with `File → Save scenario file`. [Scenario files](scenario-files.md) describes the file and how to add it to the scenario list.
