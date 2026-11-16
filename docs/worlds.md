# Worlds

Below the scenario settings, the **World** window chooses where the scenario takes place: its `Place`, lighting, floor material and obstacles. In a scenario file all of this is the `env` object.

A world is made of three things:

1. **The walkable area**: where people and robots can be. Everything outside it is solid, and indoor places draw walls along its edge. The built-in places compute it from their options; a custom layout lists it as rectangles in [`walk`](#the-walkable-area-walk).
2. **Obstacles** standing on it: furniture, columns, partitions, doors ([Obstacles](#obstacles)).
3. **Looks**: lighting, the floor material, a ceiling or open sky, and the decoration of the built-in places (buildings around the plaza, doors along the hallways, the station's departure board).

## Built-in places

| Place | Key (`preset`) | Options (JSON) | Lighting |
|---|---|---|---|
| City plaza | `plaza` | Size: `size` [w, d] (default [30, 20] m) | Day, sunset, overcast, night (street lamps) |
| Hallways | `corridor` | `layout`: `straight`, `L`, `T`, `cross`; `width` (3 m); `length` (24 m, JSON only) | Bright, warm, dim |
| Rooms with doorway | `doorway` | `doorWidth` (1.2 m): two 9 × 8 m rooms joined by one door | Bright, warm, dim |
| Train station hall | `station` | 40 × 24 m, 9 m ceiling | Bright, warm, dim |
| Open-plan office | `office` | 24 × 16 m | Bright, warm, dim |
| Warehouse | `warehouse` | 30 × 20 m, 8 m ceiling | Bright, warm, dim |
| Custom layout / mesh | `custom` | Your own walkable area, floors and mesh (below) | Indoor or outdoor sets |

`Floor` (`floor`) overrides the floor material: `paving` (stone), `concrete`, `tiles` (polished), `vinyl`, `carpet` (tiles) or `wood` (oak boards). `Furniture` (`props`, default true) turns the preset's own furniture on or off; obstacles you add are always kept. `Lighting` (`lighting`) is one of the place's moods; the first one listed is the default. Worlds from the library appear in the `Place` list marked ★ (see [Adding a world to the library](#adding-a-world-to-the-library)).

## Obstacles

Pick a type from the palette in the World window and click the floor to place it. `Rotation` applies to new placements, and `Remove by clicking` deletes the nearest obstacle.

The first edit converts the preset's furniture into an explicit list in the scenario (`env.obstacles`), so every item can then be moved or deleted.

| Type | Footprint | Type | Footprint |
|---|---|---|---|
| `pillar` | circle r 0.4 | `column` | 0.8 × 0.8 |
| `tree` | circle r 0.55 | `plant` | circle r 0.35 |
| `bench` | 1.8 × 0.6 | `planter` | 2.4 × 1.0 |
| `table` | circle r 0.6 (with chairs) | `desk` | 3.2 × 2.4 desk pod |
| `shelf` | 8.0 × 1.1 racking | `crate` | 1.2 × 1.0 pallet |
| `counter` | 4.0 × 0.8 | `kiosk` | circle r 0.5 |
| `lamp` | circle r 0.15 (lights up at night) | `bin` | circle r 0.25 |
| `wall` | 3.0 × 0.2 partition | `barrier` | 2.0 × 0.15 queue barrier |
| `glass` | 2.0 × 0.1 full-height glass wall; `"h": 1.1` makes a glass balustrade | `board` | 1.8 × 0.6 whiteboard on wheels |
| `stairs` | 1.4 × 4.0 decorative flight rising along its depth; `"down": true` for a stairwell going down (for stairs people walk, see [Several floors](#several-floors-stairs-and-elevators)) | `elevator` | 2.2 × 2.0 decorative lift doors in a wall block |
| `kitchen` | 3.0 × 0.65 kitchenette with a fridge | `door` | 1.0 × 0.12 door that opens and closes (below) |
| `workdesk` | 1.4 × 1.3 one desk and its chair | `cabinet` | 0.9 × 0.45 tall cabinet |
| `sofa` | 2.0 × 0.85, seats along it | `sign` | blocks nothing: a `label` plate on a wall or over a doorway |

In JSON: `{ "type": "desk", "x": 2, "z": -3, "rot": 90 }`.

- `x`, `z` are the centre and `rot` the rotation in degrees. Circles take an optional `r`; boxes take optional `w` (along x before rotation) and `d` (along z).
- Doors, elevators, kitchens, cabinets, sofas and signs face +z before their rotation; `door`, `sign` and `elevator` take a `label`.
- `level` puts it on another floor (default 0). Obstacles listed under a floor in `levels[]` get that floor's level.
- An unknown `type` becomes a `pillar`.

People with the `sit` task can sit at desk pods (4 chairs), work desks (1), round tables (3), benches (one place per 0.6 m) and sofas (one per 0.7 m).

**Doors.** A `door` stands in a doorway with one or two hinged leaves. It can be closed, part open or wide open, and people and robots replan whenever that changes:

- **Closed**: the door blocks the whole doorway.
- **Part open**: each leaf that opens stands at its angle and blocks where it stands. The way through is the gap between the leaf's edge and the opposite jamb.
- **Wide open**: only a fixed leaf still blocks.

```json
{ "type": "door", "x": 4.4, "z": -18.15, "w": 0.9, "id": "R3", "label": "R3", "open": false }
{ "type": "door", "x": 15.2, "z": -11.3, "w": 1.4, "rot": 90, "id": "corridor_door", "double": true, "style": "glass",
  "fixed": "left", "leaf": 1.0, "swing": "front", "open": true }
```

| Field | Meaning |
|---|---|
| `id` | Name used to open and close it (the label when not given) |
| `open` | How far it is open when the scenario starts: `false` (default), `true`, `"partial"` or a number from 0 (closed) to 1 (wide open) |
| `partial` | How far `"partial"` opens it, from 0 to 1 (default 0.5: the leaves at about 43°) |
| `double` | Two leaves |
| `fixed` | With `double`: `left` or `right` keeps that leaf shut, so only the other one opens |
| `leaf` | With `fixed`: the width of the leaf that opens (default half the door); the fixed leaf fills the rest |
| `hinge` | A single leaf's hinge side: `left` (default) or `right` |
| `swing` | `back` (default): the leaves open away from the door's front; `front`: towards it |
| `style` | `glass` for smoked-glass leaves in an aluminium frame, with a solid dark band across them at 1.1–1.4 m so camera images show at a glance whether the door is shut or open (default wood) |
| `label` | Sign beside the door, on its front |

The front is the side the door faces (+z before its rotation), and left and right are as seen from the front.

A leaf of width *w* opened to angle *a* leaves a gap of about *w* · sin *a*, less the leaf's thickness. For example, a 0.9 m door that is half open (`"partial"`) leaves about 0.5 m. A person fits through that, but most robots need the door nearly wide open. A robot plans with its radius plus 8 cm on each side: the service robot needs about 0.75 m, a 0.76 m wide URDF robot about 0.9 m.

Give the door a doorway: a rectangle of the walkable area through the wall where the door stands (see [The walkable area](#the-walkable-area-walk)). There are several ways to set a door:

- **In the page**: View → Doors and elevators (Close, Partial, Open), or click the door to open or close it.
- **Script events**: `{ "t": 20, "do": "door", "door": "R3", "open": "partial" }`.
- **ROS**: `/sim/control "door R3 partial"`.

A person can also open a door and hold it for a robot; see [People holding doors](#people-holding-doors) below.

**Robots at closed doors.** A robot whose only way to its goal is through a door that is closed, or too little open for it, drives up to that door and waits in front of it. It goes on as soon as the door opens enough. Waiting there doesn't count as frozen in the [metrics](results.md#metrics), and the `waitingDoor` [trigger](scenario-files.md#events) fires once it is there. People don't open doors on their own: a group whose way is through a closed door stays on its side.

### People holding doors

The `holdDoor` [script event](scenario-files.md#events) has a person open a door and hold it for a robot. The person:

1. walks to the door, on their side of it;
2. opens it, either wide (`"full"`, the default), part way (`"partial"`) or to a number from 0 to 1;
3. stands beside the leaf, on the side it swings to and out of the way, facing the robot, and says "After you.";
4. lets go once the robot is through: the robot says "Thank you!", and the person closes the door as soon as nobody is in its way and goes back to what they were doing.

```json
{ "when": { "robot": "r1", "waitingDoor": "corridor_door" }, "do": "holdDoor", "door": "corridor_door", "robot": "r1", "open": "partial" }
```

| Field | Meaning |
|---|---|
| `door` | The door's id |
| `open` | `"full"` (default), `"partial"`, a number from 0 to 1, or `"release"` (let go now) |
| `robot` | Who it is held for (default: the robot nearest the door on its floor) |
| `human` / `group` | Who holds it: a person's id, or the member of a group nearest the door. Default: the nearest person walking about within `range` (15 m) on the door's floor |
| `release` | `"close"` (default): close the door after the robot; `"leave"`: leave it as it is |
| `timeout` | Seconds before they give up and let go (default 90) |
| `follow` | `true`: first come to the robot and walk behind it until it is within 3 m of the door, then open it. Someone on the far side of a shut door (in the room the robot asks into) goes straight to the door |
| `say`, `thanks` | The holder's line and the robot's (`""` for none) |

**Switching while held.** A second `holdDoor` for a door someone is holding changes how far they hold it open. Setting the door directly does the same, for example with View → Doors and elevators or `/sim/control "door corridor_door 1"`. So a person can hold it part open, too narrow for the robot, and then open it wide while the robot waits.

**When the gap is narrow.** If the gap is too narrow for the person to walk through to the far side, they hold the door from their own side. They cross over once it is opened wider. From ROS the same commands go on `/door/hold` (see [ROS 2](ros2.md#topics)), and `/door/state` reports every door and who holds it.

## The walkable area: `walk`

Choose `Custom layout / mesh` as the `Place` (`"preset": "custom"`) to draw your own building. Its floor plan is `walk`: a list of rectangles whose **union is where people and robots can be**. Everything outside every rectangle is solid: people and robots never go there, planners route around it, lidars see it as a wall, and `/map` marks it occupied.

Each rectangle is `[x min, z min, x max, z max]` in metres (see [Coordinates](scenario-files.md#coordinates)). Rectangles that overlap or touch join into one space, so rooms, corridors and L, T or U shapes are built from a few of them:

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

This is the Robotics lab world (`lab_urdf` scenario): an 18 × 12 m room, `[-9, -6, 9, 6]`, with a 3 m wide corridor, `[9, -1.5, 15, 1.5]`, leaving its east wall.

![The walkable area of a custom layout](../ros2_ws/src/cohuro_bridge/web/docs/img/walk.svg "Left: the two rectangles of walk. Right: their union is the floor, walls run along its outline (none where the corridor meets the room), and everything outside is solid")

How it is used:

- **Walls** are drawn along the outline of the union (with `"walls": true`, the default without a mesh). Where two rectangles meet there is no wall, so a corridor opens into a room.
- **Two rooms with a wall between them** are two rectangles with a gap, the wall's thickness, between them, joined by a third, narrow rectangle through the gap: the doorway. Put a [`door`](#obstacles) in it to open and close it.
- **Obstacles** stand on the walkable area and block their footprint. Placing an obstacle outside it has no effect on movement.
- **Floors and walls are on a 10 cm grid** for movement and planning, so make passages a little wider than a body (at least about 0.8 m for people, more for robots), and leave gaps of at least 0.2 m between rectangles that should be separated by a wall.
- **Stairs and elevator cars** add their own rectangles to the floors they serve; they don't need to be in `walk` (see [Several floors](#several-floors-stairs-and-elevators)).
- **Without `walk`**, a custom layout is a 20 × 16 m room (`[-10, -8, 10, 8]`), or, with a world mesh, the mesh's footprint. With a mesh, `walk` restricts where people and robots may go inside it, for example to one floor of a scanned building.
- **Only custom layouts read `walk`.** The built-in places compute their own from their options, and switching the `Place` to a built-in one removes it.

In the World window, the **Walkable area** list under `Custom layout / mesh` is this list: four numbers per rectangle, `+ Rectangle` to add one (it starts next to the last), `×` to remove one. The other fields of a custom layout:

| Field | Default | Meaning |
|---|---|---|
| `walk` | a 20 × 16 m room | Rectangles `[x min, z min, x max, z max]` in metres. Their union is walkable; everything else is solid. |
| `walls` | true without a mesh | Draw walls around the walkable area |
| `outdoor` | false | Sky, sun and city surroundings instead of a ceiling and indoor lights |
| `ceiling` | 3 (0 outdoors) | Ceiling height for indoor layouts (m) |
| `model` | | A world mesh: see [Importing a world mesh](#importing-a-world-mesh) |
| `floor`, `lighting`, `obstacles` | | As for the built-in places |
| `storey`, `levelLabel`, `voids`, `levels`, `stairs`, `lifts` | | More floors: see below |

## Several floors, stairs and elevators

A custom layout can have more than one floor. The layout's own `walk`, `voids` and `obstacles` are floor 0. `levels` adds floors above or below it, `storey` metres apart, each with its own `walk`. Level -1 is the floor below, 1 the floor above.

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
| `storey` | Floor-to-floor height (default 3.3 m). A lower floor's walls and ceiling stop 0.25 m under the floor above (the slab). |
| `levelLabel` | Name of floor 0 in the View menu (default `Level 0`) |
| `voids` | Rectangles of a floor with no floor in them: open to the floor below, which shows through. They are cut out of that floor's walkable area, so nobody walks into one (except on a flight of stairs that goes down through it). Edge them with glass balustrades (`"type": "glass", "h": 1.1`). |
| `levels[]` | `{ level, label, walk, voids, obstacles }` for each other floor. `level` is a whole number other than 0; `label` defaults to `Level <n>`. |
| `stairs[]` | A flight: its rectangle `x0, z0, x1, z1`, the way it goes `down` (`+x`, `-x`, `+z`, `-z`; default `+x`), the floors it joins (`top`, default 0; `bottom`, default `top - 1`) and an optional `id`. The rectangle is walkable on both floors, so leave the top end open onto the upper floor's `walk` and the bottom end onto the lower one's. Rails keep everyone from stepping on or off at the sides, and close the end that leads nowhere on each floor. |
| `lifts[]` | An elevator: `id` and `label`, the car's rectangle `cab` [x min, z min, x max, z max], the side its doors are on (`face`: `+x`, `-x`, `+z`, `-z`; default `-x`), the door width `door` (1.2 m), the wall thickness `gap` between car and landing (0.2 m), the floors it serves `levels`, the floor the car starts at `at` (default the highest), and `speed` (1.2 m/s). Each floor gets a landing door 2.4 m high; the car is big enough for a robot and a few people. |

### Who goes where

People and robots each have a floor. Someone on another floor is ignored: forces, planners, metrics, sensors and conversations only consider those at about the same height. On a flight of stairs the height changes along the flight, and the floor changes half way.

- **People** take the stairs. A goal on another floor is planned across floors (A* over every floor, changing floor on a flight). They don't use elevators, and never choose a spot inside an elevator car as a random goal.
- **Robots** with legs (the humanoid, or `"stairs": true`) take the stairs too. Robots on wheels take an elevator, and who presses its buttons is set by their `autoLift`: nobody (a script, ROS or you do it), the robot itself, or people it asks for help. See [Robots and elevators](robots.md#robots-and-elevators).

### Elevators

A car moves at 1.2 m/s (`speed`). It closes its doors first (1.2 s), takes whoever is inside with it, and opens its doors on arrival. Calling a car to the floor it already stands at opens its doors. Landing doors block the doorway unless the car is at that floor with its doors open.

Each landing's call panel is placed on the wall beside the door, flush with the wall's face, on the side with more wall. If there is no wall beside the door (the landing is open on both sides), it stands 0.4 m beside the door frame.

Elevators and doors are operated from View → Doors and elevators, by clicking a door, with the `door` and `lift` [script events](scenario-files.md#events), or from ROS with `/sim/control`: `door <id> open|close|toggle|partial|<0 to 1>`, `lift <id> <level>` (call or send the car), `lift <id> open|close|toggle`.

### On the stairs

People, and robots that climb, take one step per tread: about 1.7 steps a second going up and 2 going down, fewer for slow walkers. On the INRIA hall stairs (29 cm treads) that is about 0.5 m/s up and 0.6 m/s down, and less on steeper flights with shallower treads. A flight has as many steps of about 17.5 cm as fit its height, each as deep as its length allows. How people move on them is described in [How they move](characters.md#how-they-move).

### Placing things on other floors

Add `"level": -1` to a region (`spawn`, `goal`, `area`, `at`), a robot's `start` or `goal`, or a waypoint (`[x, z, level]`). Without it, they are on floor 0. In the page, show a floor with View → Floor (or <kbd>PageUp</kbd> / <kbd>PageDown</kbd>): clicks then place things on that floor, and each person and robot is drawn at their own height.

On ROS 2, `/map` is the occupancy of floor 0. Poses are 2D, so a robot on another floor appears at its x, y on the same map.

## The INRIA world

The INRIA world (World → Place → ★ INRIA) is a complete example of a building with two floors. Its first floor (`levelLabel`: First floor, level 0) is traced from the C104 and elevator-area SLAM maps, in their own map frame (`x = map x`, `z = -map y`), so `/map` matches the real map. It has:

- offices R1–R7 and toilets with doors (ids `R1`…`R7`, `R4b`, `Toilet`), and a double glass `corridor_door` between the corridor and the hall by the elevator. Its 0.4 m right leaf (seen from the corridor) is fixed, and the 1.0 m left leaf opens into the hall;
- the lab, one open room with desks and boxes, above the seminar room and sharing its wall with the voids. Its double `lab` door is as wide as the corridor from the hall (1.85 m) and opens into the lab;
- a lounge with a curved glass wall;
- two voids over the entrance hall, edged with glass balustrades;
- a staircase in the stairwell (`stairs_hall`) and another by the elevator (`stairs_lobby`);
- an elevator (`lift`) that serves both floors;
- a ground floor (level -1) with reception, a cafeteria, a seminar room and the downstairs hall with the exit;
- couches in the downstairs hall, the ground-floor lobby and the corridor beside the elevator, where some people sit.

The scenario **INRIA: C104 floor and ground floor** (`inria_c104`, 54 people, 38 of them seated) sends two robots between the floors:

- the humanoid `r2` walks up the stairs from the entrance hall to R7;
- the wheeled robot `r1` drives from the lab to the cafeteria below. It cannot press the elevator buttons (`"autoLift": "ask"`), so at the elevator it asks the people passing through the lobby for help; one of them calls the car, and sends it down once the robot is inside.

The offices, R7, the cafeteria and the seminar room are busy, and people walk back and forth between the floors on both staircases.

## Importing a world mesh

`File → Import world mesh…`, or `Import mesh…` in the World window (with `Place` set to `Custom layout / mesh`), takes a 3D model of a real place: a building scan, a CAD export or a game-engine level. `Or a file path` uses a file served next to the page instead.

- **Formats**: GLB, glTF with embedded data, OBJ, STL.
- **Placement**: GLB and glTF are Y-up. STL and most CAD and ROS meshes are Z-up, so tick `Z is up` (it's set automatically for STL). `Scale` converts units, for example 0.001 for millimetres. `Rotation` and `Position` place it.
- **Floor**: the mesh is lowered so its floor surface sits at height 0. The floor is found by casting rays down and taking the median hit.
- **Occupancy**: the mesh is sliced between 0.1 m and 1.8 m above the floor and rasterized into a 10 cm occupancy grid. Walls, furniture, door frames and table tops become obstacles for people and robots, and the same grid is published as `/map` on ROS.
- **Walkable area**: defaults to the mesh's footprint. Add rectangles under `Walkable area` (`walk`) to restrict it, for example to one floor of a building. The mesh's occupancy applies to floor 0 only.

Imported meshes are kept in this browser and referenced as `import:<file name>` in the scenario. For a permanent world, put the file in `web/worlds/` and reference it by path (`"url": "worlds/my_lab.glb"`).

In JSON the mesh is `env.model`:

| Field | Default | Meaning |
|---|---|---|
| `url` | (required) | A path relative to the page (`worlds/lab.glb`), or `import:<name>` for a file imported in this browser |
| `scale` | 1 | Units to metres |
| `rotation` | 0 | Degrees about the vertical axis |
| `position` | [0, 0, 0] | Offset [x, y, z] in metres |
| `zUp` | false | The file is Z-up (CAD, STL, ROS meshes) |
| `ground` | true | Lower the mesh so its floor surface is at height 0; `false` keeps its own heights |

## Adding a world to the library

Add the world to `web/worlds/index.json`. It then appears in the World window's `Place` list, marked ★:

```json
[
  { "key": "my_lab", "label": "My lab", "env": { "preset": "custom", "model": { "url": "worlds/my_lab.glb", "scale": 1 }, "lighting": "bright" } },
  { "key": "corridor_wide", "label": "Wide corridor", "env": { "preset": "corridor", "layout": "T", "width": 4 } }
]
```

The `env` can be any environment: a preset with options, a custom layout or a mesh.
