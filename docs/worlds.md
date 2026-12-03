# Worlds

Below the scenario settings, the **World** window chooses where the scenario takes place. It sets the `Place`, the lighting, the floor material and the obstacles. In a scenario file, all of this is the `env` object.

A world is made of three parts.

1. **The walkable area** is where people and robots can be. Everything outside it is solid, and indoor places draw walls along its edge. The built-in places compute it from their options, and a custom layout lists it as rectangles in [`walk`](#the-walkable-area-walk).
2. **Obstacles** stand on the walkable area, such as furniture, columns, partitions and doors ([Obstacles](#obstacles)).
3. **The looks** cover the lighting, the floor material, a ceiling or an open sky, and the decoration of the built-in places. Examples of decoration are the buildings around the plaza, the doors along the hallways and the departure board of the station.

## Built-in places

| Place | Key (`preset`) | Options (JSON) | Lighting |
|---|---|---|---|
| City plaza | `plaza` | `size` [w, d] sets the size (30 × 20 m by default). | Day, sunset, overcast, night (street lamps) |
| Hallways | `corridor` | `layout` is `straight`, `L`, `T` or `cross`. `width` is 3 m by default, and `length` (24 m) is set only in JSON. | Bright, warm, dim |
| Rooms with doorway | `doorway` | Two rooms of 9 × 8 m are joined by one door of `doorWidth` (1.2 m). | Bright, warm, dim |
| Train station hall | `station` | 40 × 24 m with a 9 m ceiling | Bright, warm, dim |
| Open-plan office | `office` | 24 × 16 m | Bright, warm, dim |
| Warehouse | `warehouse` | 30 × 20 m with an 8 m ceiling | Bright, warm, dim |
| Custom layout / mesh | `custom` | Your own walkable area, floors and mesh (see below) | Indoor or outdoor sets |

`Floor` (`floor`) overrides the floor material. It can be `paving` (stone), `concrete`, `tiles` (polished), `vinyl`, `carpet` (tiles) or `wood` (oak boards). `Furniture` (`props`, true by default) turns the furniture of the preset on or off, while the obstacles you add are always kept. `Lighting` (`lighting`) is one of the moods of the place, and the first one listed is the default. Worlds from the library appear in the `Place` list marked with ★ (see [Adding a world to the library](#adding-a-world-to-the-library)).

## Obstacles

Pick a type from the palette in the World window and click the floor to place it. `Rotation` applies to new placements, and `Remove by clicking` deletes the nearest obstacle.

The first edit converts the furniture of the preset into an explicit list in the scenario (`env.obstacles`). After that, every item can be moved or deleted.

| Type | Footprint | Type | Footprint |
|---|---|---|---|
| `pillar` | circle r 0.4 | `column` | 0.8 × 0.8 |
| `tree` | circle r 0.55 | `plant` | circle r 0.35 |
| `bench` | 1.8 × 0.6 | `planter` | 2.4 × 1.0 |
| `table` | circle r 0.6 (with chairs) | `desk` | 3.2 × 2.4 desk pod |
| `shelf` | 8.0 × 1.1 racking | `crate` | 1.2 × 1.0 pallet |
| `counter` | 4.0 × 0.8 | `kiosk` | circle r 0.5 |
| `lamp` | circle r 0.15 (it lights up at night) | `bin` | circle r 0.25 |
| `wall` | 3.0 × 0.2 partition | `barrier` | 2.0 × 0.15 queue barrier |
| `glass` | 2.0 × 0.1 full-height glass wall. With `"h": 1.1`, it becomes a glass balustrade. | `board` | 1.8 × 0.6 whiteboard on wheels |
| `stairs` | 1.4 × 4.0 decorative flight that rises along its depth. With `"down": true`, it is a stairwell going down. For stairs that people walk, see [Several floors](#several-floors-stairs-and-elevators). | `elevator` | 2.2 × 2.0 decorative lift doors in a wall block |
| `kitchen` | 3.0 × 0.65 kitchenette with a fridge | `door` | 1.0 × 0.12 door that opens and closes (see below) |
| `workdesk` | 1.4 × 1.3, one desk and its chair | `cabinet` | 0.9 × 0.45 tall cabinet |
| `sofa` | 2.0 × 0.85, with seats along it | `sign` | It blocks nothing. It is a `label` plate on a wall or over a doorway. |

In JSON, an obstacle is written as `{ "type": "desk", "x": 2, "z": -3, "rot": 90 }`.

- `x` and `z` are the centre, and `rot` is the rotation in degrees. Circles take an optional `r`. Boxes take an optional `w` (along x before rotation) and `d` (along z).
- Doors, elevators, kitchens, cabinets, sofas and signs face +z before their rotation. `door`, `sign` and `elevator` take a `label`.
- `level` puts the obstacle on another floor (0 by default). Obstacles listed under a floor in `levels[]` get the level of that floor.
- An unknown `type` becomes a `pillar`.

People with the `sit` task can sit at desk pods (4 chairs), work desks (1), round tables (3), benches (one place per 0.6 m) and sofas (one place per 0.7 m).

**Doors.** A `door` stands in a doorway with one or two hinged leaves. It can be closed, part open or wide open, and people and robots replan whenever this changes.

- **Closed.** The door blocks the whole doorway.
- **Part open.** Each leaf that opens stands at its angle and blocks where it stands. The way through is the gap between the edge of the leaf and the opposite jamb.
- **Wide open.** Only a fixed leaf still blocks.

```json
{ "type": "door", "x": 4.4, "z": -18.15, "w": 0.9, "id": "R3", "label": "R3", "open": false }
{ "type": "door", "x": 15.2, "z": -11.3, "w": 1.4, "rot": 90, "id": "corridor_door", "double": true, "style": "glass",
  "fixed": "left", "leaf": 1.0, "swing": "front", "open": true }
```

| Field | Meaning |
|---|---|
| `id` | Name used to open and close the door. Without it, the label is used. |
| `open` | How far the door is open when the scenario starts. It is `false` (the default), `true`, `"partial"`, a number from 0 (closed) to 1 (wide open), or a percentage (`"60%"`, or a number above 1 such as `60`). |
| `partial` | How far `"partial"` opens the door, from 0 to 1 or as a percentage such as `"35%"`. By default it is 0.5, which puts the leaves at about 43°. |
| `double` | The door has two leaves. |
| `fixed` | With `double`, `left` or `right` keeps that leaf shut, so that only the other one opens. |
| `leaf` | With `fixed`, this is the width of the leaf that opens (half the door by default). The fixed leaf fills the rest. |
| `hinge` | The hinge side of a single leaf, which is `left` (the default) or `right` |
| `swing` | With `back` (the default), the leaves open away from the front of the door. With `front`, they open towards it. |
| `style` | With `glass`, the leaves are smoked glass in an aluminium frame, and the default is wood. Glass leaves have a solid dark band across them at 1.1–1.4 m, so that camera images show at a glance whether the door is shut or open. |
| `label` | Sign beside the door, on its front |

The front is the side that the door faces (+z before its rotation), and left and right are as seen from the front.

A leaf of width *w* opened to the angle *a* leaves a gap of about *w* · sin *a*, minus the thickness of the leaf. For example, a 0.9 m door that is half open (`"partial"`) leaves about 0.5 m. A person fits through that gap, but most robots need the door nearly wide open. A robot plans with its radius plus 8 cm on each side. Hence, the service robot needs about 0.75 m, and a URDF robot 0.76 m wide needs about 0.9 m.

Give the door a doorway, which is a rectangle of the walkable area through the wall where the door stands (see [The walkable area](#the-walkable-area-walk)). A door can be set in the following ways.

- **In the page**, use View → Doors and elevators (Close, Partial, Open, and a % field for the exact opening), or click the door to open or close it.
- **Script events** such as `{ "t": 20, "do": "door", "door": "R3", "open": "partial" }`, or with `"open": "60%"`.
- **ROS**, with `/sim/control "door R3 partial"` or `/sim/control "door R3 60%"`.

Wherever an opening is given, it can be a percentage, either as `"60%"` or as a number above 1 (`60`), which is read as per cent. Numbers from 0 to 1 are fractions of wide open. `/door/state` reports both values (`open` and `percent`).

A person can also open a door and hold it for a robot, as described in [People holding doors](#people-holding-doors) below.

**Robots at closed doors.** A robot whose only way to its goal is through a door that is closed, or too little open for it, drives up to that door and waits in front of it. It goes on as soon as the door opens enough. Waiting there doesn't count as frozen in the [metrics](results.md#metrics), and the `waitingDoor` [trigger](scenario-files.md#events) fires once the robot is there. People don't open doors on their own, so a group whose way goes through a closed door stays on its side.

### People holding doors

The `holdDoor` [script event](scenario-files.md#events) makes a person open a door and hold it for a robot. The person does the following.

1. They walk to the door, on their own side of it.
2. They open it wide (`"full"`, the default), part way (`"partial"`), to a number from 0 to 1, or to a percentage (`"35%"`).
3. They stand by the leaf on the side to which it swings, out of the way, and hold its handle. Where there is room, they stand side-on beside the leaf and face between its edge and the robot. When a wide-open leaf stands close to a wall, they stand just past its edge and face the robot. Then they say "After you.".
4. They let go once the robot is through. The robot says "Thank you!", and the person closes the door as soon as nobody is in its way and goes back to what they were doing.

```json
{ "when": { "robot": "r1", "waitingDoor": "corridor_door" }, "do": "holdDoor", "door": "corridor_door", "robot": "r1", "open": "partial" }
```

| Field | Meaning |
|---|---|
| `door` | The id of the door |
| `open` | It is `"full"` (the default), `"partial"`, a number from 0 to 1, or a percentage (`"35%"`, or a number above 1). With `"release"`, the person lets go now. |
| `robot` | The robot for which the door is held. By default, it is the robot nearest the door on its floor. |
| `human` / `group` | The person who holds the door, given as a person's id, or as the member of a group nearest the door. By default, it is the nearest person walking about within `range` (15 m) on the floor of the door. |
| `release` | With `"close"` (the default), the person closes the door after the robot. With `"leave"`, they leave it as it is. |
| `timeout` | Seconds before the person gives up and lets go (90 by default) |
| `follow` | With `true`, the person first comes to the robot and walks behind it until it is within 3 m of the door, and then opens it. However, someone on the far side of a shut door (in the room into which the robot asks) goes straight to the door. |
| `say`, `thanks` | The line of the holder and the line of the robot (`""` for none) |

**Switching while held.** A second `holdDoor` for a door that someone is holding changes how far they hold it open. Setting the door directly does the same, for example with the % field in View → Doors and elevators or with `/sim/control "door corridor_door 70%"`. Shutting the door makes them let go. Hence, a person can hold the door part open, too narrow for the robot, and then open it wide while the robot waits. The person moves the door to the new opening by hand, as follows.

- They keep hold of the handle and face it. To open the door further, they step backwards and pull the leaf with them. To close it, they walk forwards and push it.
- The leaf turns only as far as they have walked, at a walking pace of at most 0.45 m/s at the person. Hence, a move takes one to three seconds.
- When their place at the new opening is past the free edge of the leaf (a door opened wide near a wall), they go round the edge as they go. The leaf never comes into them.
- For the robot, the door opens when the move is over and closes when it starts. Therefore, the robot never plans through a leaf that is still in its way.

When the person does not have the handle in hand (they are still walking to their place), the door is set at once. If the leaf would then swing through them, they first walk to where they will stand, out of its way, and the door moves once they are clear (after 8 s at the latest). The same happens when someone stands in their way for 3 s while they move the door, but the door then stays where they got it to until they are clear.

**Which hand.** The person holds the handle with the hand on the leaf's side. This is the right hand for a leaf that is hinged on the right as seen from the side to which it swings, and the left hand for a door the other way round. The hand reaches out as they open the door. It grips the handle with a straight wrist and the fingers round it, and it follows the leaf while the leaf swings. They keep hold while they move the door to a new opening. When the door is set without them and they have to stand somewhere else, they let go while they walk there. They take hold again once they have stopped and turned the way they face. The hand comes down when they let go of the door.

**Asking in words.** The robot can also ask the person in its own words. A line of the robot that asks about the door is heard by the person who holds a door for it (or who holds one within 6 m of it). Otherwise, it is heard by the person with whom the robot is talking, once that person has accepted. The person says "Sure." when the line is over, and then does what it asks. The line can come from the Talk window, from ROS speech (`audio_text`) or from a script. The following lines work, and similar wording works too.

- "Could you open the door fully?", "Please open it all the way." and "Could you keep the door wide open?" make the person open the door wide.
- "Open it to 70 percent." and "Can you hold it at 60%?" make them hold it at that opening.
- "Half open is enough." makes them hold it half open, and "A bit wider, please." opens it 30 percent further.
- "You can let go now." and "Close the door, please." make them say "Okay." and let go.

A line with a negation in it, such as "No need to open it", asks nothing. A person in a conversation who is asked to open a door holds it while the conversation goes on. Only the text of a line is read, so audio without text asks nothing.

**When the gap is narrow.** If the gap is too narrow for the person to walk through to the far side, they hold the door from their own side. They cross over once it is opened wider. From ROS, the same commands go on `/door/hold` (see [ROS 2](ros2.md#topics)), and `/door/state` reports every door and who holds it.

## The walkable area: `walk`

Choose `Custom layout / mesh` as the `Place` (`"preset": "custom"`) to draw your own building. Its floor plan is `walk`, which is a list of rectangles whose **union is where people and robots can be**. Everything outside every rectangle is solid. People and robots never go there, planners route around it, lidars see it as a wall, and `/map` marks it as occupied.

Each rectangle is `[x min, z min, x max, z max]` in metres (see [Coordinates](scenario-files.md#coordinates)). Rectangles that overlap or touch join into one space. Hence, rooms, corridors and L, T or U shapes are built from a few rectangles, as in the example below.

```json
"env": {
  "preset": "custom",
  "walk": [[-9, -6, 9, 6], [9, -1.5, 15, 1.5]],
  "walls": true,
  "outdoor": false,
  "ceiling": 3.2,
  "floor": "vinyl",
  "lighting": "bright",
  "obstacles": [ { "type": "desk", "x": -5, "z": -3 } ]
}
```

This is the Robotics lab world of the `lab_urdf` scenario. It is a room of 18 × 12 m (`[-9, -6, 9, 6]`), with a 3 m wide corridor (`[9, -1.5, 15, 1.5]`) that leaves its east wall.

![The walkable area of a custom layout](../ros2_ws/src/cohuro_bridge/web/docs/img/walk.svg "On the left are the two rectangles of walk. On the right, their union is the floor, walls run along its outline (except where the corridor meets the room), and everything outside is solid")

The walkable area is used in the following ways.

- **Walls** are drawn along the outline of the union (with `"walls": true`, which is the default without a mesh). There is no wall where two rectangles meet, so that a corridor opens into a room.
- **Two rooms with a wall between them** are two rectangles with a gap between them as thick as the wall. A third, narrow rectangle through the gap joins them and forms the doorway. Put a [`door`](#obstacles) in it to open and close it.
- **Obstacles** stand on the walkable area and block their footprint. An obstacle placed outside it has no effect on movement.
- **Floors and walls are on a 10 cm grid** for movement and planning. Therefore, make passages a little wider than a body (at least about 0.8 m for people, and more for robots). Further, leave gaps of at least 0.2 m between rectangles that should be separated by a wall.
- **Stairs and elevator cars** add their own rectangles to the floors that they serve, so they don't need to be in `walk` (see [Several floors](#several-floors-stairs-and-elevators)).
- **Without `walk`**, a custom layout is a room of 20 × 16 m (`[-10, -8, 10, 8]`), or the footprint of the mesh when there is a world mesh. With a mesh, `walk` restricts where people and robots may go inside it, for example to one floor of a scanned building.
- **Only custom layouts read `walk`.** The built-in places compute their own walkable area from their options, and switching the `Place` to a built-in one removes `walk`.

In the World window, the **Walkable area** list under `Custom layout / mesh` is this list. It has four numbers per rectangle. `+ Rectangle` adds a rectangle, which starts next to the last one, and `×` removes one. The other fields of a custom layout are listed below.

| Field | Default | Meaning |
|---|---|---|
| `walk` | a 20 × 16 m room | Rectangles `[x min, z min, x max, z max]` in metres. Their union is walkable, and everything else is solid. |
| `walls` | true without a mesh | Walls are drawn around the walkable area. |
| `outdoor` | false | The layout gets sky, sun and city surroundings instead of a ceiling and indoor lights. |
| `ceiling` | 3 (0 outdoors) | Ceiling height of indoor layouts (m) |
| `model` | | A world mesh, as described in [Importing a world mesh](#importing-a-world-mesh) |
| `floor`, `lighting`, `obstacles` | | They work as for the built-in places. |
| `storey`, `levelLabel`, `voids`, `levels`, `stairs`, `lifts` | | They add more floors, as described below. |

## Several floors, stairs and elevators

A custom layout can have more than one floor. The layout's own `walk`, `voids` and `obstacles` form floor 0. `levels` adds floors above or below it, `storey` metres apart, and each one has its own `walk`. Level -1 is the floor below, and level 1 is the floor above.

```json
"env": {
  "preset": "custom", "ceiling": 2.8, "storey": 3.3, "levelLabel": "First floor",
  "walk": [[-6, -12, 15, -10.5], [5, -10.5, 6.4, -8.6]],
  "voids": [[-6, -10.5, 2.75, -7.3]],
  "obstacles": [ { "type": "glass", "x": -1.6, "z": -10.45, "w": 8.7, "h": 1.1 } ],
  "levels": [
    { "level": -1, "label": "Ground floor", "walk": [[-6, -12, 15, -7.3]], "obstacles": [ { "type": "sofa", "x": 0, "z": -7.8, "rot": 180 } ] }
  ],
  "stairs": [ { "x0": 6.4, "z0": -10.4, "x1": 12, "z1": -8.8, "down": "+x", "top": 0, "bottom": -1 } ],
  "lifts": [ { "id": "lift", "label": "Elevator", "cab": [20.75, -11, 23.05, -9.2], "face": "-x", "door": 1.4, "levels": [-1, 0], "at": 0 } ]
}
```

| Field | Meaning |
|---|---|
| `storey` | Height from floor to floor (3.3 m by default). The walls and ceiling of a lower floor stop 0.25 m under the floor above, which is the slab. |
| `levelLabel` | Name of floor 0 in the View menu (`Level 0` by default) |
| `voids` | Rectangles of a floor that have no floor in them. They are open to the floor below, which shows through. They are cut out of the walkable area of that floor, so that nobody walks into one, except on a flight of stairs that goes down through it. Edge them with glass balustrades (`"type": "glass", "h": 1.1`). |
| `levels[]` | `{ level, label, walk, voids, obstacles }` for each other floor. `level` is a whole number other than 0, and `label` is `Level <n>` by default. |
| `stairs[]` | Each entry is a flight of stairs. It has its rectangle `x0, z0, x1, z1`, the direction in which it goes `down` (`+x`, `-x`, `+z` or `-z`, with `+x` by default), the floors that it joins (`top`, 0 by default, and `bottom`, `top - 1` by default), and an optional `id`. The rectangle is walkable on both floors. Hence, leave the top end open onto the `walk` of the upper floor and the bottom end onto that of the lower one. Rails keep everyone from stepping on or off at the sides, and they close the end that leads nowhere on each floor. |
| `lifts[]` | Each entry is an elevator. It has an `id` and a `label`, and the rectangle of the car `cab` [x min, z min, x max, z max]. `face` gives the side on which its doors are, which is `+x`, `-x`, `+z` or `-z` (`-x` by default). It also has the door width `door` (1.2 m), the wall thickness `gap` between car and landing (0.2 m), the floors it serves `levels`, the floor at which the car starts `at` (the highest by default), and `speed` (1.2 m/s). Each floor gets a landing door 2.4 m high, and the car is big enough for a robot and a few people. |

### Who goes where

People and robots each have a floor, and someone on another floor is ignored. Forces, planners, metrics, sensors and conversations only consider those at about the same height. On a flight of stairs, the height changes along the flight, and the floor changes half way.

- **People** take the stairs. A goal on another floor is planned across floors, with A* over every floor that changes floor on a flight. People don't use elevators, and they never choose a spot inside an elevator car as a random goal.
- **Robots** with legs (the humanoid, or a robot with `"stairs": true`) also take the stairs. Robots on wheels take an elevator, and their `autoLift` sets who presses its buttons. This can be nobody (then a script, ROS or you do it), the robot itself, or the people it asks for help. See [Robots and elevators](robots.md#robots-and-elevators).

### Elevators

A car moves at 1.2 m/s (`speed`). It first closes its doors (1.2 s), takes whoever is inside with it, and opens its doors on arrival. Calling a car to the floor at which it already stands opens its doors. Landing doors block the doorway unless the car is at that floor with its doors open.

The call panel of each landing is placed on the wall beside the door, flush with the face of the wall, on the side with more wall. If there is no wall beside the door (because the landing is open on both sides), the panel stands 0.4 m beside the door frame.

Elevators and doors are operated from View → Doors and elevators, by clicking a door, or with the `door` and `lift` [script events](scenario-files.md#events). From ROS, they are operated with the following commands on `/sim/control`.

- `door <id> open|close|toggle|partial|<0 to 1>|<n>%` sets a door.
- `lift <id> <level>` calls or sends the car.
- `lift <id> open|close|toggle` opens or closes the doors of the car.

### On the stairs

People, and robots that climb, take one step per tread. They make about 1.7 steps a second going up and 2 going down, and fewer for slow walkers. On the stairs of the INRIA hall (29 cm treads), this gives about 0.5 m/s up and 0.6 m/s down, and less on steeper flights with shallower treads. A flight has as many steps of about 17.5 cm as fit its height, and each step is as deep as the length of the flight allows. [How they move](characters.md#how-they-move) describes how people move on the stairs.

### Placing things on other floors

Add `"level": -1` to a region (`spawn`, `goal`, `area`, `at`), to a robot's `start` or `goal`, or to a waypoint (`[x, z, level]`). Without it, they are on floor 0. In the page, show a floor with View → Floor (or with <kbd>PageUp</kbd> and <kbd>PageDown</kbd>). Clicks then place things on that floor, and each person and robot is drawn at their own height.

On ROS 2, `/map` is the occupancy of floor 0. Poses are 2D, so that a robot on another floor appears at its x, y on the same map.

## The INRIA world

The INRIA world (World → Place → ★ INRIA) is a complete example of a building with two floors. Its first floor (`levelLabel` First floor, level 0) is traced from the SLAM maps of C104 and of the elevator area. It is in their own map frame (`x = map x`, `z = -map y`), so that `/map` matches the real map. The world has the following parts.

- Offices R1–R7 and toilets have doors (with the ids `R1`…`R7`, `R4b` and `Toilet`).
- A double glass `corridor_door` stands between the corridor and the hall by the elevator. Seen from the corridor, its right leaf of 0.4 m is fixed, and its left leaf of 1.0 m opens into the hall.
- The lab is one open room with desks and boxes, above the seminar room, and it shares its wall with the voids. Its double `lab` door is as wide as the corridor from the hall (1.85 m) and opens into the lab.
- A lounge has a curved glass wall.
- Two voids over the entrance hall are edged with glass balustrades.
- One staircase is in the stairwell (`stairs_hall`), and another is by the elevator (`stairs_lobby`).
- An elevator (`lift`) serves both floors.
- The ground floor (level -1) has the reception, a cafeteria, a seminar room and the downstairs hall with the exit.
- Couches stand in the downstairs hall, in the ground-floor lobby and in the corridor beside the elevator, where some people sit.

The scenario **INRIA: C104 floor and ground floor** (`inria_c104`, with 54 people, 38 of them seated) sends two robots between the floors.

- The humanoid `r2` walks up the stairs from the entrance hall to R7.
- The wheeled robot `r1` drives from the lab to the cafeteria below. It cannot press the elevator buttons (`"autoLift": "ask"`), so at the elevator it asks the people passing through the lobby for help. One of them calls the car and sends it down once the robot is inside.

The offices, R7, the cafeteria and the seminar room are busy, and people walk back and forth between the floors on both staircases.

The scenario **INRIA: holding the corridor door** (`inria_door_hold`) is a single interaction at `corridor_door`. It is meant for testing a robot that talks to the person who holds a door, for example from a task planner over ROS. It works as follows.

- The door starts shut. One person, `holder-1`, stands in the hall by the elevator. At t = 0, they open the door to 35% and hold it for `r1` ("Here you go."). Nobody else is in the building.
- Shelfy (`r1`) stands still in the corridor 1.9 m in front of the door and faces it, so that its camera sees the door and the person. Its task is `idle`, and it has no goal.
- The person accepts when the robot talks to them (`"respond": "accept"`), and they talk from where they stand (`"talkGap": 3`). Hence, the robot only turns to face them, and they keep holding the door during the conversation.
- The opening can be set with the % field in View → Doors and elevators, or with `/door/hold "corridor_door 70%"` or `/sim/control "door corridor_door 70%"`. It can also be set by a `/door/hold` that the robot's planner sends after the person agrees (`{"door": "corridor_door", "open": "full", "human": "holder-1", ...}`). In each case, the person holds the door at the new opening.
- The robot can also ask in words, for example "Could you open the door fully?" or "Open it to 70 percent." (see [Asking in words](#people-holding-doors)). The person says "Sure." and holds the door at the new opening.
- Shelfy has a footprint radius of 0.378 m, so it only fits through `corridor_door` when the door is wide open. Every partial opening is too narrow for it.
- The scenario has no time limit, and it doesn't end by itself.

## Importing a world mesh

`File → Import world mesh…`, or `Import mesh…` in the World window (with `Place` set to `Custom layout / mesh`), takes a 3D model of a real place. This can be a building scan, a CAD export or a level from a game engine. `Or a file path` uses a file served next to the page instead.

- **Formats.** GLB, glTF with embedded data, OBJ and STL are supported.
- **Placement.** GLB and glTF are Y-up. STL and most CAD and ROS meshes are Z-up, so tick `Z is up` for them (it is set automatically for STL). `Scale` converts units, for example 0.001 for millimetres. `Rotation` and `Position` place the mesh.
- **Floor.** The mesh is lowered so that its floor surface sits at height 0. The floor is found by casting rays down and taking the median hit.
- **Occupancy.** The mesh is sliced between 0.1 m and 1.8 m above the floor and rasterized into an occupancy grid of 10 cm. Walls, furniture, door frames and table tops become obstacles for people and robots, and the same grid is published as `/map` on ROS.
- **Walkable area.** By default, it is the footprint of the mesh. Add rectangles under `Walkable area` (`walk`) to restrict it, for example to one floor of a building. The occupancy of the mesh applies to floor 0 only.

Imported meshes are kept in this browser and referenced as `import:<file name>` in the scenario. For a permanent world, put the file in `web/worlds/` and reference it by its path (`"url": "worlds/my_lab.glb"`).

In JSON, the mesh is `env.model`, with the following fields.

| Field | Default | Meaning |
|---|---|---|
| `url` | (required) | A path relative to the page (`worlds/lab.glb`), or `import:<name>` for a file imported in this browser |
| `scale` | 1 | Factor from the file's units to metres |
| `rotation` | 0 | Degrees about the vertical axis |
| `position` | [0, 0, 0] | Offset [x, y, z] in metres |
| `zUp` | false | The file is Z-up (CAD, STL, ROS meshes). |
| `ground` | true | The mesh is lowered so that its floor surface is at height 0. With `false`, it keeps its own heights. |

## Adding a world to the library

Add the world to `web/worlds/index.json`, as in the example below. It then appears in the `Place` list of the World window, marked with ★.

```json
[
  { "key": "my_lab", "label": "My lab", "env": { "preset": "custom", "model": { "url": "worlds/my_lab.glb", "scale": 1 }, "lighting": "bright" } },
  { "key": "corridor_wide", "label": "Wide corridor", "env": { "preset": "corridor", "layout": "T", "width": 4 } }
]
```

The `env` can be any environment, such as a preset with options, a custom layout or a mesh.
