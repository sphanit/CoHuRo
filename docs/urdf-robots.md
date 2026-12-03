# URDF robots

Any robot described in URDF can be imported and driven like the built-in bodies. Its meshes are drawn, its drive wheels turn with the robot's motion, and its footprint radius is computed from the model.

## Importing in the browser

Use `File → Import URDF robot (folder)…` or the same item in the `Robots` menu, and then follow these steps.

1. Pick the robot's description package folder, for example `turtlebot3_description`, or any folder that contains the `.urdf` file and its meshes.
2. The simulator reads the URDF. It resolves every `package://pkg/path/to/mesh.stl` and every relative path by matching the end of the path against the files you picked.
3. The robot appears under **Robot bodies** with its type key, for example `urdf:turtlebot3_waffle`. Its footprint radius, height, number of drive wheels and root link are shown with it.
4. Click `Add to scenario`, and then click the floor where the robot should start.

If a folder has several descriptions, the one with the most links is used, and a note says which one. To import a different one, use `Import files…` and pick that single `.urdf` file together with its meshes.

Imported robots are kept in the storage of this browser (IndexedDB), so they are still there after a reload. `Forget` removes a robot.

## What is supported

- **URDF.** Links, joints (fixed, continuous, revolute, prismatic), visual geometry (box, cylinder, sphere, and mesh with scale) and materials with colours and textures are supported.
- **Meshes.** STL, COLLADA (`.dae`, including textures), OBJ and glTF/GLB are supported. If a mesh comes without normals, or with normals of zero length, its normals are computed when it loads. Without this step, such a mesh shows a large black square around the robot. The same applies to imported world meshes.
- **xacro.** Only a simple subset is supported, namely `<xacro:arg default>`, `<xacro:property value>`, `$(arg name)`, `${name}` and arithmetic with `pi`. Macros, includes and conditionals are not expanded, so expand them first as follows.

  ```bash
  xacro my_robot.urdf.xacro > my_robot.urdf
  ```

- **Drive wheels** are detected automatically. They are `continuous` joints, or `revolute` joints with "wheel" in the name, whose axis is the left–right axis of the robot. Their radius comes from the size of the wheel link, and they spin according to the robot's linear and angular speed.
- **Sensors.** Lidars and cameras are found, together with their mounts, from Gazebo sensor blocks or from the names of links and meshes. [Sensors found in a URDF](sensors.md#sensors-found-in-a-urdf) explains how.
- **Ground placement.** The model is lifted so that its lowest point touches the floor. Its root link (usually `base_footprint` or `base_link`) becomes the robot's base frame, also on ROS (`odom → base_footprint`).

> [!NOTE]
> The simulation itself is kinematic, so the joints, inertia and collision geometry of the URDF don't affect the motion. The footprint used for collisions and metrics is a circle around the root link that encloses the model in the ground plane. To override it, set `"radius"` on the robot in the scenario JSON.

## Adding a robot to the library permanently

Some robots should always be available, also to colleagues who use your copy. Such robots are added to the library in the following steps.

1. Copy the description into `web/robots/<name>/`, for example `web/robots/my_bot/my_bot.urdf` and `web/robots/my_bot/meshes/...`.
2. Add an entry to `web/robots/index.json`, as in the example below.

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
| `name` | The type key becomes `urdf:<name>`. |
| `label` | Name shown in the menus |
| `urdf` | Path to the URDF, relative to the page |
| `packages` | It maps each `package://` name used in the URDF to a folder relative to the page. |
| `max_speed` | Default maximum speed (m/s) for new robots with this body |
| `radius` | Optional footprint override. If it is set, the model isn't loaded until a scenario uses it, which makes the start-up faster. |

3. With the ROS 2 bridge, build the package again (`colcon build --symlink-install` in `ros2_ws`) and reload the page. The bridge serves the page from the installed package, and a build links only the files that exist at that moment. Therefore, new files are not served until the next build. (`serve.py` serves `web/` directly and needs no build.)

The robot then appears under **Robots → Robot bodies** as *Bundled*, and also in the **Body** list of every robot. If its 3D model can't be built, its card says why, and it is not offered as a body. A robot imported in this browser with the same name replaces the bundled one, and its card says so. In this case, use **Forget** on it to get the bundled one back.

The bundled examples are `turtlebot3_burger` (STL meshes, Apache-2.0, from ROBOTIS) and `cohuro_diffbot`. The latter is made only of URDF primitives, and it is a good template to copy.

> [!TIP]
> When you run through the ROS 2 bridge, `web/` is installed into the share folder of the package. Rebuild with `colcon build` after adding files, or build with `--symlink-install` so that edits show up immediately.

## From ROS: `/robot_description`

When the page is connected to the ROS 2 bridge, any URDF published on `/robot_description` is sent to the page and registered as a body named `ros_<robot name>`. This is the topic on which `robot_state_publisher` publishes.

The bridge serves `package://` meshes from your ROS installation at `/pkg/<package>/...`, and `file://` meshes at `/file/...` (only mesh and texture files). Hence, a robot from any installed description package works without copying files, as in the following example.

```bash
ros2 launch cohuro_bridge sim.launch.py
ros2 run robot_state_publisher robot_state_publisher --ros-args -p robot_description:="$(xacro $(ros2 pkg prefix turtlebot3_description)/share/turtlebot3_description/urdf/turtlebot3_waffle.urdf)"
```

Then use `Robots → Add to scenario` on the new body. The bridge publishes `joint_states` for the wheel joints, so that `robot_state_publisher` produces the full TF tree of the robot and RViz shows the model.
