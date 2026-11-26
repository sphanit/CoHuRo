# People

The **People** window lists groups. A group is a number of people who share a task and settings. Add one with `+ Add group` and click where they should appear.

## Tasks

| Task | What people do | Key settings |
|---|---|---|
| `wander` | Walk between random goals, pausing in between | `area` (limit to a region), `pause` [min, max] s |
| `goto` | Walk from `spawn` to `goal` | `then`: `stand` (default), `return` (back and forth), `loop` (respawn), `despawn`; `interval` staggers start times; `face` |
| `flow` | Stream from `spawn` to `goal` and respawn: commuter flows | `interval` between people |
| `patrol` | Walk a waypoint loop, each person starting at a random waypoint | `waypoints` (draw them with the tool) |
| `chat` | Stand in conversation circles (F-formations) and gesture | `groupSize` people per circle (at least 2), `at` centre |
| `queue` | Wait in line; the head is served for about `serviceTime` s (6, varied ±30%), then walks to `exit` and rejoins at the back | `at` (queue head), `dir` (degrees the line extends in), `spacing` (0.8 m), `exit` (default: 6 m to the side of the head) |
| `stand` | Stand still, optionally facing a direction | `face` (degrees) |
| `sit` | Sit on the seats of furniture in the area: desk pods, work desks, round tables, benches and sofas (typing at a desk, talking at a table, resting on a bench or sofa). With no free seat in the area, on a chair of their own. Seated people stay put; a new goal (an event) makes them stand up and walk | `area` (where to look for seats; `at` or `spawn` work too), `face` (degrees, for their own chairs) |
| `followRobot` | Follow a robot (being guided) | `robot`, `followDist` |

> [!WARNING]
> People who reach the end of a `flow`, or of a `goto` with `then: "loop"` or `"despawn"`, vanish there, and `flow` and `loop` bring them back at once at their spawn. Put such goals and spawns where people would really come and go (the edges of a plaza or hall, an entrance), not in the middle of a room. For people who should walk back and forth in view, use `goto` with `then: "return"`.

## Settings for every group

- **People**: how many, from 0 to 120.
- **Speed** [min, max] in m/s: each person's preferred walking speed.
- **Walk together**: with a value above 1, people walk in subgroups (couples, families) that stay together and share goals.
- **Robot awareness** (0 to 1): how early and how far people step aside for robots. At 0 they treat a robot almost like a stranger; at 1 they keep a wide berth and sidestep early.
- **On their phone** (0 to 1): the fraction of people who are distracted. They hold a phone, look down, don't look at robots, and react to robots only at close range.
- **Carrying boxes** (0 to 1): the fraction who carry a cardboard box in both hands (appearance only).
- **Walking frames** (0 to 1): the fraction who walk with a rollator. They walk at 0.45 to 0.7 m/s and take more room (the frame in front of them), and in a mixed group they are older people.
- **Appearance**: mixed (adults, about one in eight of them older), men, women, children, older people, families (in each walking group or circle the first is an adult and the rest are children) or mannequins (see [Adding your own characters](characters.md#adding-your-own-characters) to add more). Children are their own height (1.1 to 1.25 m) and take a little less room. How the characters look and move is in [Characters and animation](characters.md).
- **Starts at**: a delay before the group starts moving.
- **Conversations**: how the group answers robots and whether it starts conversations (see [Conversation settings in the editors](conversations.md#conversation-settings-in-the-editors)).

Each group card shows only the settings its task uses. `Duplicate` copies a group, `Delete group` removes it.

## Regions

Spawn points, goals, wander and seat areas, queue exits and circle centres are **regions**: circles `{x, z, r}` or rectangles `{x, z, w, d}` (centre, width along x, depth along z), in metres. Add `"level": -1` for a region on another floor. In the People and Robots windows, `Pick` lets you click the centre in the view. Fields update live, and the region is drawn while its group or robot is open (View → Spawn and goal regions).

A group without a `spawn` starts anywhere free on level 0, and a `goto` or `flow` group without a `goal` walks to a random point there.

## Human behaviour model

People follow the social force model (Helbing and Molnár):

![The forces on a walking person](../ros2_ws/src/cohuro_bridge/web/docs/img/social-force.svg "The social force model: one pull towards the path, pushes from people, robots and walls, and cohesion with the walking group")

- They are drawn toward the next point of an A* path at their preferred speed.
- They are pushed away from other people, from robots (scaled by awareness) and from walls.
- They step aside laterally when something approaches head-on, keeping right.
- Group members stay together.

Bodies never overlap. Heads turn toward robots within about 4.5 m, and people in conversations nod and shake their heads. How the bodies are animated is in [Characters and animation](characters.md).

## People helping a robot

Besides holding doors ([People holding doors](worlds.md#people-holding-doors), `/door/hold`), a person can be asked from ROS, on `/humans/task`, to do something for a robot, as if they had agreed to help:

| Task | What the person does | Ends |
|---|---|---|
| `follow` | Walks behind the robot, `dist` (1.4 m) back, across floors too | `stop`, `timeout` (600 s; 0: never), the robot leaving the scene, or another task for them, including holding a door |
| `lift` | Walks to the buttons of the elevator nearest the robot, calls the car to their floor, and once the robot is in the car, sends it to `to` (default: the floor of the robot's goal; with none, they leave once the car is there with its doors open). With `follow`, they first walk behind the robot until it is within 3 m of that elevator | Done, or after `timeout` (90 s, counted from when they go to the buttons) |
| `stop` | Stops following or helping with the elevator, and lets go of a door they hold | |

```bash
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 follow r1'}"
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 lift r1 -1'}"
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 lift r1 follow'}"   # walks with r1 to the elevator first
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 stop'}"
```

### Who answers a robot

A robot asking for help speaks to the people in the room it is in. When it stands at a door (within 1 m of it, or within 2.5 m and facing it), it speaks to the room behind that door instead: of the two spaces the door joins, the smaller one, so a robot in the corridor facing an office door asks the people in the office, and a robot inside the office facing out asks the people inside. Rooms are the walkable areas of a floor cut at every door, whether the door is open or shut. This applies to `nearest` in [conversations](conversations.md#starting-a-conversation) and to the people who help a robot at an elevator. People behind a wall never answer, however close they are.

A request belongs to the room it was made in. A robot that leaves that room before the person has come to talk ends the conversation, and asking again elsewhere starts a new one with someone in the new room (see [How a conversation goes](conversations.md#how-a-conversation-goes)). Nobody from the earlier room answers, and a late answer for the earlier request is refused.

Someone seated gets up. Someone queuing, in a conversation, in an elevator or already helping is busy and refuses; end a conversation (`/interaction/end`) before asking its person. When they are done they go back to what they were doing, walking around walls and furniture and over the stairs; someone who was seated goes back to their seat and stands beside it. The same holds for a person named in `/door/hold`.

## Other floors, stairs and elevators

In a world with [several floors](worlds.md#several-floors-stairs-and-elevators), a region with a `level` puts people on that floor, and a goal on another floor sends them over the stairs (they don't take elevators). A person on one floor ignores everyone on the others.

People who walk past a robot that cannot press elevator buttons (`"autoLift": "ask"`) may stop to help it if they are in the robot's room (see [Who answers a robot](#who-answers-a-robot)): answer, walk to the buttons, call the car and send it, then carry on. Only people walking about on their own help, not those seated, in a conversation, queuing, on their phone, children, or in a walking group. See [Robots and elevators](robots.md#robots-and-elevators).
