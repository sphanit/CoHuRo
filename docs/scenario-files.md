# Scenario files

A scenario is one JSON object. Everything the editors set is in it, plus a few fields that only the JSON has. This page lists every field, with links to the pages that explain what they do.

- The **Script** window's `Scenario JSON` shows the current scenario: edit it, paste one or `Load file…`, then `Apply`. Under it, `Field reference` is a short list of the fields.
- `File → Save scenario file` (<kbd>Ctrl</kbd> + <kbd>S</kbd>) downloads it, `Script → Copy scenario JSON` copies it, and `File → Open scenario file…` loads one.
- Fields you leave out take their defaults, and unknown tasks, planners and bodies fall back to the defaults in the tables.

## Adding a scenario to the library

1. Save the file into `web/scenarios/`, for example `web/scenarios/elevator_lobby.json`.
2. Add it to `web/scenarios/index.json`: `["apartment_tb3.json", "lab_urdf.json", "elevator_lobby.json"]`.
3. Reload. The scenario is in the library and the scenario list, and `#elevator_lobby` in the URL opens it directly. So does `ros2 launch cohuro_bridge sim.launch.py scenario:=elevator_lobby`, or publishing `load elevator_lobby` on `/sim/control`.

The key is the file name unless the JSON has a `"key"`. The files in `web/scenarios/` are complete examples: `lab_urdf.json` (a custom layout with URDF robots), `apartment_tb3.json` (an imported mesh) and `inria_c104.json` (two floors, stairs, an elevator and doors).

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
| `key` | string | file name | Id for URLs and `/sim/control load` |
| `seed` | integer | 1 | Random seed |
| `duration` | seconds | none | Trial length |
| `endWhenDone` | bool | true | End when all `goto`/`stop` robots arrive |
| `env` | object | plaza | The world, [below](#fields-of-env) |
| `humans`, `robots`, `events` | arrays | [] | Below |

## Fields of `env`

The world: see [Worlds](worlds.md) for what each part does.

| Field | Type | Default | For | |
|---|---|---|---|---|
| `preset` | string | `plaza` | all | `plaza`, `corridor`, `doorway`, `station`, `office`, `warehouse` or `custom` |
| `lighting` | string | the place's first | all | `day`, `sunset`, `overcast`, `night` (outdoors); `bright`, `warm`, `dim` (indoors) |
| `floor` | string | the place's own | all | `paving`, `concrete`, `tiles`, `vinyl`, `carpet`, `wood` |
| `props` | bool | true | built-in places | The place's own furniture |
| `obstacles` | list | [] | all | `{type, x, z, rot, r, w, d, level, label, …}`, see [Obstacles](worlds.md#obstacles). Added to the place's own furniture. |
| `size` | [w, d] m | [30, 20] | `plaza` | |
| `layout` | string | `straight` | `corridor` | `straight`, `L`, `T`, `cross` |
| `width`, `length` | m | 3, 24 | `corridor` | |
| `doorWidth` | m | 1.2 | `doorway` | |
| `walk` | [[x min, z min, x max, z max], …] | a 20 × 16 m room, or the mesh's footprint | `custom` | **The walkable area**: the union of these rectangles is where people and robots can be; everything else is solid. See [The walkable area](worlds.md#the-walkable-area-walk). |
| `walls` | bool | true without a mesh | `custom` | Walls along the edge of `walk` |
| `outdoor` | bool | false | `custom` | Sky and sun instead of a ceiling |
| `ceiling` | m | 3 (0 outdoors) | `custom` | Ceiling height |
| `model` | object | | `custom` | A world mesh `{url, scale, rotation, position, zUp, ground}`, see [Importing a world mesh](worlds.md#importing-a-world-mesh) |
| `storey` | m | 3.3 | `custom` | Floor-to-floor height |
| `levelLabel` | string | `Level 0` | `custom` | Name of floor 0 |
| `voids` | rectangles | [] | `custom` | Holes in floor 0, open to the floor below |
| `levels` | list | [] | `custom` | Other floors: `{level, label, walk, voids, obstacles}` |
| `stairs` | list | [] | `custom` | Flights between floors: `{id, x0, z0, x1, z1, down, top, bottom}` |
| `lifts` | list | [] | `custom` | Elevators: `{id, label, cab, face, door, gap, levels, at, speed}` |

The last six are explained in [Several floors, stairs, elevators and doors](worlds.md#several-floors-stairs-and-elevators). Fields that don't apply to the `preset` are ignored.

## Fields of `humans[]`

| Field | Type | Default | |
|---|---|---|---|
| `id` | string | p1, p2… | Members are named `<id>-1`, `<id>-2`… |
| `task` | string | `wander` | `wander`, `goto`, `flow`, `patrol`, `chat`, `queue`, `stand`, `sit`, `followRobot` |
| `count` | int | 1 | 0 to 120 |
| `speed` | [min, max] m/s | [1.0, 1.4] | Each person's preferred walking speed is drawn from this range |
| `groupSize` | int | 1 (3 for chat) | Walking subgroup or circle size (`wander`, `goto`, `flow`, `patrol`, `chat`) |
| `awareness` | 0–1 | 0.7 | Reaction to robots |
| `distracted` | 0–1 | 0 | Fraction on their phone |
| `carry` | 0–1 | 0 | Fraction carrying a box |
| `walker` | 0–1 | 0 | Fraction with a walking frame |
| `model` | string | `mixed` | Appearance: `mixed`, `man`, `woman`, `child`, `elder`, `family`, `xbot` (mannequins) |
| `startTime` | s | 0 | Delay before the group starts moving |
| `interval` | s | 0 | Stagger between people (`goto`, `flow`) |
| `spawn`, `goal`, `area`, `exit` | [region](people.md#regions) | | `{x, z, r}` or `{x, z, w, d}`, with `level` for another floor. `spawn`: where they start; `goal`: `goto` and `flow`; `area`: where `wander` goes and where `sit` looks for seats; `exit`: where a served `queue` head walks to |
| `at` | region | | Chat circle centre (circles are placed in it) or queue head |
| `then` | string | `stand` | `goto` only: `stand`, `return`, `loop`, `despawn` |
| `pause` | [min, max] s | [0, 4] | `wander` only |
| `waypoints` | [[x, z], …] or [[x, z, level], …] | | `patrol` |
| `dir`, `spacing`, `serviceTime` | deg, m, s | 0, 0.8, 6 | `queue` |
| `face` | degrees | | Heading: `stand`; the start of `goto` and `flow`; `sit` on a chair of their own |
| `robot`, `followDist` | id, m | first robot, 1.4 | `followRobot` |
| `interaction` | object | | Conversations with robots, [below](#fields-of-interaction) |
| `voice` | object | from the character | Text-to-speech voice: `{model, engine, variant, pitch, rate, lang}` (see [Speech](conversations.md#speech-text-audio-and-text-to-speech)) |

## Fields of `robots[]`

| Field | Type | Default | |
|---|---|---|---|
| `id` | string | r1, r2… | The first robot uses root ROS topics |
| `type` | string | `delivery` | `delivery`, `service`, `base`, `humanoid`, or `urdf:<name>` |
| `planner` | string | `dwa_social` | `dwa_social`, `social_force`, `stop_wait`, `naive`, `external` |
| `task` | string | `goto` | `goto`, `patrol`, `random`, `follow`, `guide`, `idle` |
| `start` | `{x, z, yaw, level}` | origin | yaw in degrees; 0 faces +z, 90 faces +x; `level`: its floor (default 0) |
| `goal` | `{x, z, level}` | | `goto`, `guide` |
| `stairs` | bool | humanoid: true, others: false | Whether it can take stairs. Robots that cannot use elevators to reach other floors |
| `autoLift` | `false`, `true` or `"ask"` | false | Who presses the elevator buttons for a robot on wheels: someone else (a script, ROS or you), the robot itself, or people it asks for help. See [Robots and elevators](robots.md#robots-and-elevators) |
| `liftHelp` | object | | With `"ask"`: `{range, every, ask, send, reply, thanks}` (6 m, 15 s, and the lines said) |
| `then` | string | `stop` | `goto`: `stop`, `return`, `random` |
| `waypoints` | [[x, z], …] or [[x, z, level], …] | | `patrol` |
| `area` | region | whole map | `random` |
| `target` | person id | | `follow`, `guide` |
| `followDist` | m | 1.3 | `follow` |
| `maxSpeed` | m/s | body default | |
| `maxAccel`, `maxTurn` | m/s², rad/s | 0.8, 1.6 | |
| `radius` | m | body default | Footprint override |
| `comfort` | m | 1.0 | Personal-space radius for the social planners |
| `socialWeight` | number | 1.5 | Weight of people's comfort against progress |
| `interaction` | object | | `initiate`, `range`, `dialogue` and the timing fields [below](#fields-of-interaction) |
| `voice` | object | | Text-to-speech voice: `{model, engine, variant, pitch, rate, lang}` |
| `sensors` | list | the body's | Lidars and cameras, see [Sensors in a scenario file](sensors.md#sensors-in-a-scenario-file) |

## Fields of `interaction`

On a group in `humans[]`, on a robot in `robots[]`, or on an `interact` event (which overrides both). For one conversation, a setting comes from the event, else the person's group, else the robot, else the default. See [Conversations and speech](conversations.md).

| Field | Type | Default | |
|---|---|---|---|
| `respond` | string | `random` | People: how they answer a robot that asks: `random`, `ros`, `accept`, `decline` |
| `accept` | 0–1 | 0.75 | People: chance of agreeing, with `random` |
| `initiate` | 0–1 | 0 | Chance of starting a conversation per encounter with a robot (people) or a person (robots) |
| `range` | m | 3 | What counts as an encounter: the gap between bodies |
| `dialogue` | lines, or a list of them | | `["R: Hello!", "H: Hi.", "R: [wait 15]"]`; several lists = alternatives |
| `decline` | string or list | | People: what they say when they decline |
| `talkGap` | m | 0.8 | Gap between bodies while talking |
| `callDist` | m | 4 | A robot asks from this far; further away, it drives closer first |
| `timeout` | s | 30 | A conversation without a dialogue ends after this long without anyone speaking (0 = never) |
| `cooldown` | s | 30 | Afterwards the person is left alone this long by conversations that start by themselves |
| `responseTimeout` | s | 20 | `respond: ros`: no answer in this time counts as declining |
| `approachTimeout`, `joinTimeout` | s | 60, 45 | Give up when they cannot get close enough |
| `turnGap` | s | 0.4 | Pause between one dialogue line ending and the next starting |

## Events

`events[]` is the scenario's script. Each event fires once, either at a time (`"t": 12`) or when a condition becomes true (`"when": {...}`), and then does one action (`"do"`). The Script window has a form for adding events without writing JSON, and lists existing events with delete buttons.

**Triggers.** `robot` names the robot a condition is about (default: the first robot).

| Trigger | Example |
|---|---|
| Time | `{ "t": 12, ... }` or `{ "when": { "time": 12 }, ... }` |
| Robot near a point | `{ "when": { "robot": "r1", "near": { "x": 0, "z": 0, "r": 2 } }, ... }` |
| Person close to a robot | `{ "when": { "robot": "r1", "humanWithin": 1.5 }, ... }` |
| Robot reached goals | `{ "when": { "robot": "r1", "reached": 1 }, ... }` |
| Robot waiting for an elevator | `{ "when": { "robot": "r1", "waitingLift": "landing" }, ... }` (`"landing"`: outside; `"car"`: inside, waiting to be sent; `true`: either) |
| Robot waiting at a closed door | `{ "when": { "robot": "r1", "waitingDoor": "corridor_door" }, ... }` (a door's id, or `true`: any door). It fires once the robot is at the door, within 2 m of it |
| Robot near a door | `{ "when": { "robot": "r1", "nearDoor": "corridor_door", "r": 3 }, ... }` (on the door's floor; `r` defaults to 2.5 m) |

Add `"delay": 3` to run the action 3 s after the trigger (a person answering a moment after the robot asks). `near.r` defaults to 2 m, and `"reached": true` means 1.

**Actions.** `robot`, `group` and `human` name who the action is for.

| Action (`do`) | Fields | Effect |
|---|---|---|
| `note` | `text` | Shows a note (and publishes it on `/sim/notes`) |
| `pause`, `end` | | Pause the simulation, or end the trial |
| `setGoal` | `robot` or `group`, `goal` (a region, with `level` for another floor) | Send a robot or a whole group somewhere. An `idle` robot switches to `goto`; seated or standing people get up and go. |
| `setSpeed` | `robot` (a number: its top speed) or `group` (a number or [min, max]: each person's speed) | Change speed: a group slowing down, a robot told to creep |
| `setTask` | `robot` or `group`, `task` + task fields | Switch behaviour, e.g. a waiting group starts to `flow` |
| `spawn` | `humans` (a group) or `robotSpec` (a robot) | Bring in new people or a robot mid-run |
| `remove` | `group` or `robot` | Take them out |
| `interact` | `robot`, `human` (id or `nearest`) or `group`, `initiator`, `dialogue`, `respond`, `accept`, `decline`, ... | Start a conversation (see [Conversations and speech](conversations.md)) |
| `say` | `robot`, `human` or `group` (its member nearest the robot), `text` | Say a line, spoken with text to speech |
| `door` | `door` (its id), `open`: `true`, `false`, `"partial"`, a number from 0 (closed) to 1 (wide open), or `"toggle"` (default) | Open, part-open or close a door |
| `holdDoor` | `door`, `open` (`"full"`, `"partial"`, 0 to 1, `"release"`), `robot`, `human` or `group`, `release`, `timeout`, `say`, `thanks` | A person opens the door and holds it until the robot is through (see [People holding doors](worlds.md#people-holding-doors)) |
| `lift` | `lift` (its id; default the first elevator), `to` (a level; `"robot"`: the robot's floor; `"goal"`: the robot's goal's floor) and/or `open` (`true`, `false`, `"toggle"`); `robot` picks the robot for `"robot"` and `"goal"` | Call or send an elevator; open or close its doors. Calling a car to the floor it stands at opens its doors. |

### Examples

When the robot gets within 1.5 m of anyone, everyone in `talkers` turns into walkers and a note explains why:

```json
"events": [
  { "when": { "robot": "r1", "humanWithin": 1.5 }, "do": "setTask", "group": "talkers", "task": "wander" },
  { "when": { "robot": "r1", "humanWithin": 1.5 }, "do": "note", "text": "The group breaks up as the robot approaches." }
]
```

The robot asks for help at the elevator, and a moment later someone nearby calls it. Once the robot is in the car, it presses its goal's floor itself:

```json
"events": [
  { "when": { "robot": "r1", "waitingLift": "landing" }, "do": "say", "robot": "r1", "text": "Excuse me, could you call the elevator for me?" },
  { "when": { "robot": "r1", "waitingLift": "landing" }, "delay": 3, "do": "say", "group": "lab", "text": "Sure, here you go." },
  { "when": { "robot": "r1", "waitingLift": "landing" }, "delay": 4, "do": "lift", "robot": "r1", "to": "robot" },
  { "when": { "robot": "r1", "waitingLift": "car" }, "delay": 1, "do": "lift", "robot": "r1", "to": "goal" }
]
```

Here the person's answer and the car arrive by script, whoever is nearby. For someone who really walks over to the buttons, give the robot `"autoLift": "ask"` instead (see [Robots and elevators](robots.md#robots-and-elevators)).

Three things happen at the INRIA corridor door:

1. The robot drives up to the closed door and waits there.
2. Someone from the `staff` group comes and holds it part open, too narrow for the robot.
3. 25 s after the robot started waiting, they open it wide, and the robot goes through:

```json
"events": [
  { "when": { "robot": "r1", "waitingDoor": "corridor_door" }, "do": "holdDoor", "door": "corridor_door", "group": "staff", "open": "partial" },
  { "when": { "robot": "r1", "waitingDoor": "corridor_door" }, "delay": 25, "do": "holdDoor", "door": "corridor_door", "open": "full" }
]
```

Start the door closed (`"open": false` on the door). The second event finds the person already holding the door and changes how far they hold it open.

## Coordinates

The editor uses metres on the ground plane: `x` to the right and `z` toward the viewer in the default view. Yaw is in degrees, with 0 facing +z and 90 facing +x.

On ROS 2, everything is converted to REP-103: `X = x`, `Y = -z`, `yaw_ROS = yaw - 90°`.

![Simulator and ROS 2 coordinates](../ros2_ws/src/cohuro_bridge/web/docs/img/frames.svg "Left: the simulator's frame, seen from above. Right: the same in ROS 2. The bridge converts every message")
