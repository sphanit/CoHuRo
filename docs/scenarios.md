# Running scenarios

A **scenario** is a complete experiment. It has a world, groups of people with tasks, robots with planners and tasks, and an optional event script. You can load a scenario from the scenario list in the play controls, or open the page with its key after `#` (for example `http://localhost:8080/#doorway`). `Help → Scenario library` lists all scenarios with a description, the number of people and robots, and the duration, without loading any of them.

## Built-in scenarios

The last four scenarios in the table (marked 📄) are JSON files in `web/scenarios/`, and they are good examples to copy for your own (see [Adding a scenario to the library](scenario-files.md#adding-a-scenario-to-the-library)). The others are defined in `web/js/scenarios.js`.

| Key | Name | Tests |
|---|---|---|
| `plaza` | Busy plaza | Free interaction between people and two robots with different planners |
| `frontal` | Frontal approach | Passing side and clearance in a 3 m corridor |
| `overtake` | Overtaking | Yielding to a faster person from behind |
| `crossing` | Perpendicular crossing | Arriving at an intersection together |
| `corner` | Blind corner | Speed near occlusions |
| `doorway` | Narrow doorway | Who waits at a 1 m door |
| `groups` | Conversation group | Not cutting through F-formations |
| `queue` | Ticket queue | Respecting a queue and crossing streams of people |
| `crowd` | Crowd crossing | Dense bidirectional flows |
| `follow` | Person following | Keeping 1.3 m behind a person |
| `guide` | Guiding a visitor | Waiting for a slower follower |
| `warehouse` | Multi-robot warehouse | Robots negotiating with each other |
| `ros_nav2` | ROS 2: Nav2 through a plaza | A robot driven from ROS |
| `office` | Busy office | People work at desks and meet at a table, colleagues carry boxes, and a robot does its rounds in the aisles. |
| `station` | Station concourse | Travellers carry boxes, older people walk (some with walking frames), families walk with children, and people wait on benches. |
| `sensors` | Sensors: lidars and cameras | A robot with a 2D lidar, a 3D lidar and an RGB-D camera crosses a station hall. It shows what each sensor measures and publishes. |
| `talk_plaza` | Conversations: info robot in a plaza | A robot offers help, and people accept or decline. Some people start conversations themselves, and people on benches wave the robot over. The dialogues are scripted and spoken with text to speech. |
| `talk_office` | Conversations: office, seated | Conversations with people who stay seated at their desks |
| `talk_ros` | ROS 2: conversations | Nothing is scripted. Conversations are started, answered and voiced from ROS or from the Talk window. |
| `sandbox` | Empty sandbox | A starting point for your own scenarios |
| `apartment_tb3` 📄 | Apartment: TurtleBot3 | A URDF robot in an imported mesh world |
| `lab_urdf` 📄 | Lab: URDF robots | Two URDF robots in a custom layout made of a `walk` list of rectangles |
| `inria_c104` 📄 | INRIA: C104 floor and ground floor | Two floors have stairs, an elevator, doors and 54 people (38 of them seated). A wheeled robot that cannot press the elevator buttons asks people passing by to call the car and send it down. Meanwhile, a humanoid climbs the stairs. See [the INRIA world](worlds.md#the-inria-world). |
| `inria_door_hold` 📄 | INRIA: holding the corridor door | One person holds the corridor door 35% open, and Shelfy stands still in front of it. The person answers the robot and keeps holding the door. The opening is set in per cent from the page or from ROS, and nobody else is in the building. See [the INRIA world](worlds.md#the-inria-world). |

<p align="center">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/office.jpg" alt="The office scenario with people at their desks and a robot doing its rounds" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/station.jpg" alt="The station scenario with travellers, families and people waiting on benches" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/warehouse.jpg" alt="The warehouse scenario with robots sharing aisles with workers" width="32%">
</p>

## Scenario settings

The **World** window holds the whole scenario setup. Its top section has the scenario's name, description, random seed, duration and end condition, and the world follows below them ([Worlds](worlds.md)). People, robots and the script have their own windows.

- **Seed.** The preferred speeds, spawn points and choices of people come from a seeded random generator, so that the same seed replays exactly. Click `New` for a different run.
- **Duration.** The trial ends after this many seconds. Leave it empty for no limit.
- **End when done.** If the task of every robot is `goto` with `then: stop`, the trial ends when all robots have arrived and nobody is in a conversation.

> [!IMPORTANT]
> Any edit restarts the scenario from t = 0 with the same seed, so that a scenario and its seed always replay exactly. When a trial ends, its metrics are added to the Results window ([Results and metrics](results.md)).

To make your own scenario, start from **Empty sandbox** (`File → New empty scenario`) or from a built-in one. Then edit it in the windows and save it with `File → Save scenario file`. [Scenario files](scenario-files.md) describes the file and how to add it to the scenario list.
