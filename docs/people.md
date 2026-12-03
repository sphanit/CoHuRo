# People

The **People** window lists the groups of people. A group is a number of people who share a task and its settings. To add a group, use `+ Add group` and click where the people should appear.

## Tasks

| Task | What people do | Key settings |
|---|---|---|
| `wander` | They walk between random goals and pause in between. | `area` limits them to a region, and `pause` [min, max] gives the pause in seconds. |
| `goto` | They walk from `spawn` to `goal`. | `then` is `stand` (the default), `return` (back and forth), `loop` (respawn) or `despawn`. `interval` staggers the start times, and `face` sets the final direction. |
| `flow` | They stream from `spawn` to `goal` and respawn, like commuter flows. | `interval` sets the time between people. |
| `patrol` | They walk a loop of waypoints, and each person starts at a random waypoint. | `waypoints` (draw them with the tool) |
| `chat` | They stand in conversation circles (F-formations) and gesture. | `groupSize` gives the people per circle (at least 2), and `at` gives the centre. |
| `queue` | They wait in line. The person at the head is served for about `serviceTime` s (6 s, varied by ±30%), then walks to `exit` and rejoins at the back. | `at` is the head of the queue, `dir` the direction in degrees in which the line extends, and `spacing` the gap (0.8 m). `exit` is 6 m to the side of the head by default. |
| `stand` | They stand still, optionally facing a direction. | `face` (degrees) |
| `sit` | They sit on the seats of the furniture in the area, such as desk pods, work desks, round tables, benches and sofas. They type at a desk, talk at a table, or rest on a bench or sofa. If there is no free seat in the area, they sit on a chair of their own. Seated people stay put, and a new goal (from an event) makes them stand up and walk. | `area` is where they look for seats (`at` or `spawn` also work), and `face` gives the direction of their own chairs in degrees. |
| `followRobot` | They follow a robot, as people being guided do. | `robot`, `followDist` |

> [!WARNING]
> People who reach the end of a `flow`, or of a `goto` with `then: "loop"` or `"despawn"`, vanish there. Further, `flow` and `loop` bring them back at once at their spawn. Therefore, put such goals and spawns where people would really come and go, such as the edges of a plaza or a hall or an entrance, and not in the middle of a room. For people who should walk back and forth in view, use `goto` with `then: "return"`.

## Settings for every group

- **People** sets how many people the group has, from 0 to 120.
- **Speed** [min, max] in m/s gives each person's preferred walking speed.
- **Walk together** makes people walk in subgroups (couples, families) when its value is above 1. The members of a subgroup stay together and share goals.
- **Robot awareness** (0 to 1) sets how early and how far people step aside for robots. At 0 they treat a robot almost like a stranger, and at 1 they keep a wide berth and sidestep early.
- **On their phone** (0 to 1) is the fraction of people who are distracted. They hold a phone, look down, don't look at robots, and react to robots only at close range.
- **Carrying boxes** (0 to 1) is the fraction of people who carry a cardboard box in both hands. It changes only their appearance.
- **Walking frames** (0 to 1) is the fraction of people who walk with a rollator. They walk at 0.45 to 0.7 m/s and take more room because of the frame in front of them. In a mixed group, they are older people.
- **Appearance** chooses who the people are. The choices are mixed (adults, about one in eight of them older), men, women, children, older people, families and mannequins. In families, the first person of each walking group or circle is an adult and the rest are children. [Adding your own characters](characters.md#adding-your-own-characters) shows how to add more. Children have their own height (1.1 to 1.25 m) and take a little less room. [Characters and animation](characters.md) explains how the characters look and move.
- **Starts at** gives a delay before the group starts moving.
- **Conversations** sets how the group answers robots and whether it starts conversations itself (see [Conversation settings in the editors](conversations.md#conversation-settings-in-the-editors)).

Each group card shows only the settings that its task uses. `Duplicate` copies a group, and `Delete group` removes it.

## Regions

Spawn points, goals, wander and seat areas, queue exits and circle centres are **regions**. A region is a circle `{x, z, r}` or a rectangle `{x, z, w, d}` in metres, where `w` is the width along x and `d` the depth along z around the centre. Add `"level": -1` for a region on another floor. In the People and Robots windows, `Pick` lets you click the centre in the view. The fields update live, and the region is drawn while its group or robot is open (View → Spawn and goal regions).

A group without a `spawn` starts anywhere free on level 0. Similarly, a `goto` or `flow` group without a `goal` walks to a random point on that level.

## Human behaviour model

People follow the social force model of Helbing and Molnár, as shown below.

![The forces on a walking person](../ros2_ws/src/cohuro_bridge/web/docs/img/social-force.svg "In the social force model, one force pulls the person towards the path, and other forces push them away from people, robots and walls and keep the walking group together")

- They are drawn towards the next point of an A* path at their preferred speed.
- They are pushed away from other people, from robots (scaled by their awareness) and from walls.
- They step aside when something approaches head-on, and they keep right.
- The members of a group stay together.

Bodies never overlap. Heads turn towards robots within about 4.5 m, and people in conversations nod and shake their heads. [Characters and animation](characters.md) explains how the bodies are animated.

## People helping a robot

People can hold doors for a robot ([People holding doors](worlds.md#people-holding-doors), `/door/hold`). Further, a person can be asked from ROS on `/humans/task` to do something for a robot, as if they had agreed to help.

| Task | What the person does | Ends |
|---|---|---|
| `follow` | The person walks behind the robot at `dist` (1.4 m), also across floors. | It ends with `stop`, after `timeout` (600 s, or never with 0), when the robot leaves the scene, or when the person gets another task, including holding a door. |
| `lift` | The person walks to the buttons of the elevator nearest the robot and calls the car to their floor. Once the robot is in the car, they send it to `to`, which is the floor of the robot's goal by default. If the robot has no goal, they leave once the car is there with its doors open. With `follow`, they first walk behind the robot until it is within 3 m of that elevator. | It ends when the person is done, or after `timeout` (90 s, counted from when they go to the buttons). |
| `stop` | The person stops following or helping with the elevator, and lets go of a door they hold. | |

```bash
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 follow r1'}"
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 lift r1 -1'}"
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 lift r1 follow'}"   # walks with r1 to the elevator first
ros2 topic pub --once /humans/task std_msgs/msg/String "{data: 'lab-2 stop'}"
```

### Who answers a robot

A robot that asks for help speaks to the people in the room it is in. However, when it stands at a door (within 1 m of it, or within 2.5 m and facing it), it speaks to the room behind that door instead. Of the two spaces that the door joins, this is the smaller one. Hence, a robot in the corridor that faces an office door asks the people in the office, and a robot inside the office that faces out asks the people inside. Rooms are the walkable areas of a floor cut at every door, whether the door is open or shut. This rule applies to `nearest` in [conversations](conversations.md#starting-a-conversation) and to the people who help a robot at an elevator. People behind a wall never answer, however close they are.

A request belongs to the room in which it was made. If a robot leaves that room before the person has come to talk, the conversation ends. Asking again elsewhere starts a new conversation with someone in the new room (see [How a conversation goes](conversations.md#how-a-conversation-goes)). Nobody from the earlier room answers, and a late answer to the earlier request is refused.

Someone who is seated gets up to help. However, someone who is queuing, in a conversation, in an elevator or already helping is busy and refuses. Therefore, end a conversation (`/interaction/end`) before asking its person. When people are done, they go back to what they were doing, and they walk around walls and furniture and over the stairs to get there. Someone who was seated goes back to their seat and stands beside it. The same holds for a person named in `/door/hold`.

## Other floors, stairs and elevators

In a world with [several floors](worlds.md#several-floors-stairs-and-elevators), a region with a `level` puts people on that floor. A goal on another floor sends them over the stairs, because people don't take elevators. A person on one floor ignores everyone on the other floors.

People who walk past a robot that cannot press elevator buttons (`"autoLift": "ask"`) may stop to help it, if they are in the robot's room (see [Who answers a robot](#who-answers-a-robot)). They answer, walk to the buttons, call the car and send it, and then carry on. Only people who walk about on their own help. People who are seated, in a conversation, queuing or on their phone don't help, and neither do children or people in a walking group. [Robots and elevators](robots.md#robots-and-elevators) explains the robot's side.
