# Scenario files

A scenario is one JSON object. It holds everything that the editors set, plus a few fields that exist only in the JSON. This page lists every field and links to the pages that explain what the fields do.

- The `Scenario JSON` in the **Script** window shows the current scenario. You can edit it, paste a scenario or use `Load file…`, and then click `Apply`. Under it, `Field reference` gives a short list of the fields.
- `File → Save scenario file` (<kbd>Ctrl</kbd> + <kbd>S</kbd>) downloads the scenario, `Script → Copy scenario JSON` copies it, and `File → Open scenario file…` loads one.
- The fields that you leave out take their defaults. Further, unknown tasks, planners and bodies fall back on the defaults given in the tables.

## Adding a scenario to the library

1. Save the file into `web/scenarios/`, for example as `web/scenarios/elevator_lobby.json`.
2. Add it to `web/scenarios/index.json`, for example as `["apartment_tb3.json", "lab_urdf.json", "elevator_lobby.json"]`.
3. Reload the page. The scenario is then in the library and in the scenario list, and `#elevator_lobby` in the URL opens it directly. `ros2 launch cohuro_bridge sim.launch.py scenario:=elevator_lobby` opens it too, and so does publishing `load elevator_lobby` on `/sim/control`.

The key is the file name, unless the JSON has a `"key"`. The files in `web/scenarios/` are complete examples. `lab_urdf.json` has a custom layout with URDF robots, `apartment_tb3.json` has an imported mesh, and `inria_c104.json` has two floors with stairs, an elevator and doors.

## A complete example

```json
{
  "name": "Elevator lobby",
  "description": "Shown in the library.",
  "seed": 4,
  "duration": 90,
  "endWhenDone": true,
  "env": { "preset": "custom", "walk": [[-6, -4, 6, 4]] },
  "humans": [ { "id": "waiting", "task": "chat", "count": 3, "at": { "x": 2, "z": 0 } } ],
  "robots": [ { "id": "r1", "type": "service", "planner": "dwa_social", "task": "goto",
                "start": { "x": -5, "z": 0, "yaw": 90 }, "goal": { "x": 5, "z": 0 } } ],
  "events": [ { "t": 10, "do": "setGoal", "group": "waiting", "goal": { "x": -5, "z": 3, "r": 1 } } ]
}
```

## Top-level fields

| Field | Type | Default | |
|---|---|---|---|
| `name`, `description` | string | | Shown in the library |
| `key` | string | file name | Id used in URLs and in `/sim/control load` |
| `seed` | integer | 1 | Random seed |
| `duration` | seconds | none | Length of a trial |
| `endWhenDone` | bool | true | The trial ends when all robots with `goto` and `stop` have arrived. |
| `env` | object | plaza | The world, described [below](#fields-of-env) |
| `humans`, `robots`, `events` | arrays | [] | Described below |

## Fields of `env`

The `env` object describes the world, and [Worlds](worlds.md) explains what each part does.

| Field | Type | Default | For | |
|---|---|---|---|---|
| `preset` | string | `plaza` | all | `plaza`, `corridor`, `doorway`, `station`, `office`, `warehouse` or `custom` |
| `lighting` | string | the first of the place | all | `day`, `sunset`, `overcast` or `night` outdoors, and `bright`, `warm` or `dim` indoors |
| `floor` | string | the place's own | all | `paving`, `concrete`, `tiles`, `vinyl`, `carpet` or `wood` |
| `props` | bool | true | built-in places | The furniture of the place itself |
| `obstacles` | list | [] | all | `{type, x, z, rot, r, w, d, level, label, …}`, as described in [Obstacles](worlds.md#obstacles). They are added to the furniture of the place. |
| `size` | [w, d] m | [30, 20] | `plaza` | |
| `layout` | string | `straight` | `corridor` | `straight`, `L`, `T` or `cross` |
| `width`, `length` | m | 3, 24 | `corridor` | |
| `doorWidth` | m | 1.2 | `doorway` | |
| `walk` | [[x min, z min, x max, z max], …] | a 20 × 16 m room, or the footprint of the mesh | `custom` | **The walkable area.** The union of these rectangles is where people and robots can be, and everything else is solid. See [The walkable area](worlds.md#the-walkable-area-walk). |
| `walls` | bool | true without a mesh | `custom` | Walls along the edge of `walk` |
| `outdoor` | bool | false | `custom` | Sky and sun instead of a ceiling |
| `ceiling` | m | 3 (0 outdoors) | `custom` | Ceiling height |
| `model` | object | | `custom` | A world mesh `{url, scale, rotation, position, zUp, ground}`, as described in [Importing a world mesh](worlds.md#importing-a-world-mesh) |
| `storey` | m | 3.3 | `custom` | Height from floor to floor |
| `levelLabel` | string | `Level 0` | `custom` | Name of floor 0 |
| `voids` | rectangles | [] | `custom` | Holes in floor 0 that are open to the floor below |
| `levels` | list | [] | `custom` | Other floors, as `{level, label, walk, voids, obstacles}` |
| `stairs` | list | [] | `custom` | Flights between floors, as `{id, x0, z0, x1, z1, down, top, bottom}` |
| `lifts` | list | [] | `custom` | Elevators, as `{id, label, cab, face, door, gap, levels, at, speed}` |

The last six fields are explained in [Several floors, stairs, elevators and doors](worlds.md#several-floors-stairs-and-elevators). Fields that don't apply to the `preset` are ignored.

## Fields of `humans[]`

| Field | Type | Default | |
|---|---|---|---|
| `id` | string | p1, p2… | The members are named `<id>-1`, `<id>-2` and so on. |
| `task` | string | `wander` | `wander`, `goto`, `flow`, `patrol`, `chat`, `queue`, `stand`, `sit` or `followRobot` |
| `count` | int | 1 | 0 to 120 |
| `speed` | [min, max] m/s | [1.0, 1.4] | The preferred walking speed of each person is drawn from this range. |
| `groupSize` | int | 1 (3 for chat) | Size of a walking subgroup or a circle (`wander`, `goto`, `flow`, `patrol`, `chat`) |
| `awareness` | 0–1 | 0.7 | Reaction to robots |
| `distracted` | 0–1 | 0 | Fraction of people on their phone |
| `carry` | 0–1 | 0 | Fraction of people carrying a box |
| `walker` | 0–1 | 0 | Fraction of people with a walking frame |
| `model` | string | `mixed` | Appearance, which is `mixed`, `man`, `woman`, `child`, `elder`, `family` or `xbot` (mannequins) |
| `startTime` | s | 0 | Delay before the group starts moving |
| `interval` | s | 0 | Stagger between people (`goto`, `flow`) |
| `spawn`, `goal`, `area`, `exit` | [region](people.md#regions) | | Each region is `{x, z, r}` or `{x, z, w, d}`, with `level` for another floor. `spawn` is where people start, and `goal` is used by `goto` and `flow`. `area` is where `wander` goes and where `sit` looks for seats. `exit` is where the served head of a `queue` walks to. |
| `at` | region | | Centre of a chat circle (circles are placed in it), or the head of a queue |
| `then` | string | `stand` | Only for `goto`, with `stand`, `return`, `loop` or `despawn` |
| `pause` | [min, max] s | [0, 4] | Only for `wander` |
| `waypoints` | [[x, z], …] or [[x, z, level], …] | | `patrol` |
| `dir`, `spacing`, `serviceTime` | deg, m, s | 0, 0.8, 6 | `queue` |
| `face` | degrees | | Heading for `stand`, at the start of `goto` and `flow`, and for `sit` on a chair of their own |
| `robot`, `followDist` | id, m | first robot, 1.4 | `followRobot` |
| `interaction` | object | | Conversations with robots, described [below](#fields-of-interaction) |
| `voice` | object | from the character | Text-to-speech voice `{model, engine, variant, pitch, rate, lang}` (see [Speech](conversations.md#speech-text-audio-and-text-to-speech)) |

## Fields of `robots[]`

| Field | Type | Default | |
|---|---|---|---|
| `id` | string | r1, r2… | The first robot uses the root ROS topics. |
| `type` | string | `delivery` | `delivery`, `service`, `base`, `humanoid` or `urdf:<name>` |
| `planner` | string | `dwa_social` | `dwa_social`, `social_force`, `stop_wait`, `naive` or `external` |
| `task` | string | `goto` | `goto`, `patrol`, `random`, `follow`, `guide` or `idle` |
| `start` | `{x, z, yaw, level}` | origin | The yaw is in degrees, where 0 faces +z and 90 faces +x. `level` is the robot's floor (0 by default). |
| `goal` | `{x, z, level}` | | `goto`, `guide` |
| `stairs` | bool | true for the humanoid, false for the others | Whether the robot can take stairs. Robots that cannot take stairs use elevators to reach other floors. |
| `autoLift` | `false`, `true` or `"ask"` | false | Who presses the elevator buttons for a robot on wheels. It is someone else (a script, ROS or you), the robot itself, or the people it asks for help. See [Robots and elevators](robots.md#robots-and-elevators). |
| `liftHelp` | object | | With `"ask"`, this is `{range, every, ask, send, reply, thanks}`, with 6 m, 15 s and the lines that are said. |
| `then` | string | `stop` | For `goto`, it is `stop`, `return` or `random`. |
| `waypoints` | [[x, z], …] or [[x, z, level], …] | | `patrol` |
| `area` | region | whole map | `random` |
| `target` | person id | | `follow`, `guide` |
| `followDist` | m | 1.3 | `follow` |
| `maxSpeed` | m/s | body default | |
| `maxAccel`, `maxTurn` | m/s², rad/s | 0.8, 1.6 | |
| `radius` | m | body default | It overrides the footprint. |
| `comfort` | m | 1.0 | Personal-space radius for the social planners |
| `socialWeight` | number | 1.5 | Weight of people's comfort against progress |
| `interaction` | object | | `initiate`, `range`, `dialogue` and the timing fields described [below](#fields-of-interaction) |
| `voice` | object | | Text-to-speech voice `{model, engine, variant, pitch, rate, lang}` |
| `sensors` | list | the body's | Lidars and cameras, as described in [Sensors in a scenario file](sensors.md#sensors-in-a-scenario-file) |

## Fields of `interaction`

The `interaction` object can be set on a group in `humans[]`, on a robot in `robots[]`, or on an `interact` event, which overrides both. For one conversation, a setting comes from the event first, then from the person's group, then from the robot, and otherwise from the default. [Conversations and speech](conversations.md) explains the conversations.

| Field | Type | Default | |
|---|---|---|---|
| `respond` | string | `random` | For people, it sets how they answer a robot that asks, with `random`, `ros`, `accept` or `decline`. |
| `accept` | 0–1 | 0.75 | For people, it is the chance of agreeing with `random`. |
| `initiate` | 0–1 | 0 | Chance of starting a conversation per encounter with a robot (for people) or with a person (for robots) |
| `range` | m | 3 | The gap between bodies that counts as an encounter |
| `dialogue` | lines, or a list of them | | For example `["R: Hello!", "H: Hi.", "R: [wait 15]"]`. Several lists give alternatives. |
| `decline` | string or list | | For people, it is what they say when they decline. |
| `talkGap` | m | 0.8 | Gap between bodies while talking |
| `callDist` | m | 4 | A robot asks from this distance, and from further away it drives closer first. |
| `timeout` | s | 30 | A conversation without a dialogue ends after this long without anyone speaking. With 0, it never ends this way. |
| `cooldown` | s | 30 | Afterwards, conversations that start by themselves leave the person alone this long. |
| `responseTimeout` | s | 20 | With `respond: ros`, no answer in this time counts as declining. |
| `approachTimeout`, `joinTimeout` | s | 60, 45 | They give up when they cannot get close enough in this time. |
| `turnGap` | s | 0.4 | Pause between the end of one dialogue line and the start of the next |

## Events

`events[]` is the script of the scenario. Each event fires once, either at a given time (`"t": 12`) or when a condition becomes true (`"when": {...}`). It then does one action (`"do"`). The Script window has a form for adding events without writing JSON, and it lists the existing events with delete buttons.

**Triggers.** `robot` names the robot to which a condition refers, and by default this is the first robot.

| Trigger | Example |
|---|---|
| Time | `{ "t": 12, ... }` or `{ "when": { "time": 12 }, ... }` |
| Robot near a point | `{ "when": { "robot": "r1", "near": { "x": 0, "z": 0, "r": 2 } }, ... }` |
| Person close to a robot | `{ "when": { "robot": "r1", "humanWithin": 1.5 }, ... }` |
| Robot reached goals | `{ "when": { "robot": "r1", "reached": 1 }, ... }` |
| Robot waiting for an elevator | `{ "when": { "robot": "r1", "waitingLift": "landing" }, ... }`, where `"landing"` means outside, `"car"` means inside and waiting to be sent, and `true` means either |
| Robot waiting at a closed door | `{ "when": { "robot": "r1", "waitingDoor": "corridor_door" }, ... }`, with the id of a door or with `true` for any door. It fires once the robot is at the door, within 2 m of it. |
| Robot near a door | `{ "when": { "robot": "r1", "nearDoor": "corridor_door", "r": 3 }, ... }`, on the floor of the door, where `r` is 2.5 m by default |

Add `"delay": 3` to run the action 3 s after the trigger, for example for a person who answers a moment after the robot asks. `near.r` is 2 m by default, and `"reached": true` means 1.

**Actions.** `robot`, `group` and `human` name the ones for whom the action is meant.

| Action (`do`) | Fields | Effect |
|---|---|---|
| `note` | `text` | It shows a note and publishes it on `/sim/notes`. |
| `pause`, `end` | | It pauses the simulation or ends the trial. |
| `setGoal` | `robot` or `group`, and `goal` (a region, with `level` for another floor) | It sends a robot or a whole group somewhere. An `idle` robot switches to `goto`, and seated or standing people get up and go. |
| `setSpeed` | `robot` with a number as its top speed, or `group` with a number or [min, max] as the speed of each person | It changes the speed, for example to slow a group down or to make a robot creep. |
| `setTask` | `robot` or `group`, and `task` with the fields of the task | It switches the behaviour. For example, a waiting group starts to `flow`. |
| `spawn` | `humans` (a group) or `robotSpec` (a robot) | It brings new people or a robot into the run. |
| `remove` | `group` or `robot` | It takes them out. |
| `interact` | `robot`, `human` (an id or `nearest`) or `group`, `initiator`, `dialogue`, `respond`, `accept`, `decline` and so on | It starts a conversation (see [Conversations and speech](conversations.md)). |
| `say` | `robot`, `human` or `group` (the member nearest the robot), and `text` | It says a line, spoken with text to speech. |
| `door` | `door` (its id) and `open`. `open` is `true`, `false`, `"partial"`, a number from 0 (closed) to 1 (wide open), a percentage (`"60%"`, or a number above 1 such as `60`), or `"toggle"` (the default). | It opens, part-opens or closes a door. |
| `holdDoor` | `door`, `open` (`"full"`, `"partial"`, 0 to 1, a percentage such as `"35%"`, or `"release"`), `robot`, `human` or `group`, `release`, `timeout`, `say` and `thanks` | A person opens the door and holds it until the robot is through (see [People holding doors](worlds.md#people-holding-doors)). |
| `lift` | `lift` is the id of the elevator (the first elevator by default). `to` is a level, `"robot"` for the robot's floor, or `"goal"` for the floor of the robot's goal. `open` is `true`, `false` or `"toggle"`. `robot` picks the robot for `"robot"` and `"goal"`. | It calls or sends an elevator, or opens or closes its doors. Calling a car to the floor at which it stands opens its doors. |

### Examples

In the first example, everyone in `talkers` turns into walkers when the robot gets within 1.5 m of anyone, and a note explains why.

```json
"events": [
  { "when": { "robot": "r1", "humanWithin": 1.5 }, "do": "setTask", "group": "talkers", "task": "wander" },
  { "when": { "robot": "r1", "humanWithin": 1.5 }, "do": "note", "text": "The group breaks up as the robot approaches." }
]
```

In the second example, the robot asks for help at the elevator, and a moment later someone nearby calls the elevator. Once the robot is in the car, it presses the floor of its goal itself.

```json
"events": [
  { "when": { "robot": "r1", "waitingLift": "landing" }, "do": "say", "robot": "r1", "text": "Excuse me, could you call the elevator for me?" },
  { "when": { "robot": "r1", "waitingLift": "landing" }, "delay": 3, "do": "say", "group": "lab", "text": "Sure, here you go." },
  { "when": { "robot": "r1", "waitingLift": "landing" }, "delay": 4, "do": "lift", "robot": "r1", "to": "robot" },
  { "when": { "robot": "r1", "waitingLift": "car" }, "delay": 1, "do": "lift", "robot": "r1", "to": "goal" }
]
```

Here, the person's answer and the car arrive by script, whoever is nearby. For someone who really walks over to the buttons, give the robot `"autoLift": "ask"` instead (see [Robots and elevators](robots.md#robots-and-elevators)).

In the third example, three things happen at the INRIA corridor door.

1. The robot drives up to the closed door and waits there.
2. Someone from the `staff` group comes and holds the door part open, which is too narrow for the robot.
3. 25 s after the robot started waiting, the person opens the door wide, and the robot goes through.

```json
"events": [
  { "when": { "robot": "r1", "waitingDoor": "corridor_door" }, "do": "holdDoor", "door": "corridor_door", "group": "staff", "open": "partial" },
  { "when": { "robot": "r1", "waitingDoor": "corridor_door" }, "delay": 25, "do": "holdDoor", "door": "corridor_door", "open": "full" }
]
```

Start with the door closed (`"open": false` on the door). The second event finds the person already holding the door, and it changes how far they hold it open.

## Coordinates

The editor uses metres on the ground plane. In the default view, `x` points to the right and `z` towards the viewer. The yaw is in degrees, where 0 faces +z and 90 faces +x.

On ROS 2, everything is converted to REP-103 with `X = x`, `Y = -z` and `yaw_ROS = yaw - 90°`.

![Simulator and ROS 2 coordinates](../ros2_ws/src/cohuro_bridge/web/docs/img/frames.svg "On the left is the simulator's frame seen from above, and on the right is the same frame in ROS 2. The bridge converts every message")
