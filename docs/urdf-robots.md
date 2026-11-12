# URDF robots

Any robot described in URDF can be imported and driven like the built-in bodies. Its meshes are drawn, its drive wheels turn with the robot's motion, and its footprint radius is computed from the model.

## Importing in the browser

`File → Import URDF robot (folder)…`, or the same item in the `Robots` menu:

1. Pick the robot's description package folder, for example `turtlebot3_description`, or any folder that contains the `.urdf` and its meshes.
2. The simulator reads the URDF and resolves every `package://pkg/path/to/mesh.stl` and relative path by matching the end of the path against the files you picked.
3. The robot appears under **Robot bodies** with its type key, for example `urdf:turtlebot3_waffle`, plus its footprint radius, height, number of drive wheels and root link.
4. Click `Add to scenario`, then click the floor where it should start.

If a folder has several descriptions, the one with the most links is used and a note says which. To import a different one, use `Import files…` and pick that single `.urdf` with its meshes.

Imported robots are kept in this browser's storage (IndexedDB) and are still there after a reload. `Forget` removes one.

## What is supported

- **URDF**: links, joints (fixed, continuous, revolute, prismatic), visual geometry (box, cylinder, sphere, mesh with scale), materials with colours and textures.
- **Meshes**: STL, COLLADA (`.dae`, including textures), OBJ, glTF/GLB. Meshes that come without normals, or with zero-length ones, get normals computed when they load (without this, such a mesh shows a large black square around the robot). The same applies to imported world meshes.
- **xacro**, simple subset only: `<xacro:arg default>`, `<xacro:property value>`, `$(arg name)`, `${name}` and arithmetic with `pi`. Macros, includes and conditionals are not expanded. Expand those first:

  ```bash
  xacro my_robot.urdf.xacro > my_robot.urdf
  ```

- **Drive wheels** are detected automatically: `continuous` joints, or `revolute` joints with "wheel" in the name, whose axis is the robot's left–right axis. Their radius comes from the wheel link's size, and they spin according to the robot's linear and angular speed.
- **Sensors**: lidars and cameras are found from Gazebo sensor blocks, or from link and mesh names, with their mounts. See [Sensors found in a URDF](sensors.md#sensors-found-in-a-urdf).
- **Ground placement**: the model is lifted so its lowest point touches the floor. Its root link (usually `base_footprint` or `base_link`) becomes the robot's base frame, including on ROS (`odom → base_footprint`).

> [!NOTE]
> The simulation itself is kinematic: the URDF's joints, inertia and collision geometry don't affect motion. The footprint used for collisions and metrics is a circle around the root link that encloses the model in the ground plane. To override it, set `"radius"` on the robot in the scenario JSON.

## Adding a robot to the library permanently

For robots that should always be available, including to colleagues using your copy:

1. Copy the description into `web/robots/<name>/`, for example `web/robots/my_bot/my_bot.urdf` and `web/robots/my_bot/meshes/...`.
2. Add an entry to `web/robots/index.json`:

```json
[
  {
    "name": "my_bot",
    "label": "My Bot",
    "urdf": "robots/my_bot/my_bot.urdf",
    "packages": { "my_bot_description": "robots/my_bot" },
    "max_speed": 0.6,
    "radius": 0.3
  }
]
```

| Field | Meaning |
|---|---|
| `name` | The type key becomes `urdf:<name>` |
| `label` | Name shown in menus |
| `urdf` | Path to the URDF, relative to the page |
| `packages` | Maps each `package://` name used in the URDF to a folder relative to the page |
| `max_speed` | Default max speed for new robots of this body (m/s) |
| `radius` | Optional footprint override. If set, the model isn't loaded until a scenario uses it, which makes start-up faster. |

3. With the ROS 2 bridge, build the package again (`colcon build --symlink-install` in `ros2_ws`), then reload the page. The bridge serves the page from the installed package, and a build links only the files that exist at that moment, so new files are not served until the next build. (`serve.py` serves `web/` directly and needs no build.)

The robot then appears under **Robots → Robot bodies** as *Bundled*, and in the **Body** list of every robot. If its 3D model can't be built, its card says why and it is not offered as a body. A robot imported in this browser with the same name replaces the bundled one, and its card says so: **Forget** it to use the bundled one.

The bundled examples are `turtlebot3_burger` (STL meshes, Apache-2.0, from ROBOTIS) and `cohuro_diffbot`, a robot made only of URDF primitives that is a good template to copy.

> [!TIP]
> When you run through the ROS 2 bridge, `web/` is installed into the package's share folder. Rebuild with `colcon build` after adding files, or build with `--symlink-install` so edits show up immediately.

## From ROS: `/robot_description`

When the page is connected to the ROS 2 bridge, any URDF published on `/robot_description` is sent to the page and registered as a body named `ros_<robot name>`. This is the topic `robot_state_publisher` publishes on.

The bridge serves `package://` meshes from your ROS installation at `/pkg/<package>/...`, and `file://` meshes at `/file/...` (mesh and texture files only). So a robot from any installed description package works without copying files:

```bash
ros2 launch cohuro_bridge sim.launch.py
ros2 run robot_state_publisher robot_state_publisher --ros-args -p robot_description:="$(xacro $(ros2 pkg prefix turtlebot3_description)/share/turtlebot3_description/urdf/turtlebot3_waffle.urdf)"
```

Then use `Robots → Add to scenario` on the new body. The bridge publishes `joint_states` for the wheel joints, so `robot_state_publisher` produces the robot's full TF tree and RViz shows the model.
