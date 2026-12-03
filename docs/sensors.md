# Sensors

Every robot carries sensors, which can be 2D lidars, 3D lidars, RGB cameras and RGB-D cameras. They are what a robot driven from ROS 2 perceives, and each sensor publishes on its own topic. View → Sensor rays shows what they measure. Note that the built-in planners don't use the sensors, because they plan on the ground truth of the simulation.

![A robot's sensors at work in the Sensors scenario](../ros2_ws/src/cohuro_bridge/web/docs/img/sensors.jpg "View → Sensor rays in the Sensors scenario shows the rays of the 2D lidar (amber), the returns of the 3D lidar on people, walls, columns and the floor (coloured by height), and the field of view of the RGB-D camera (green)")

<p align="center">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/sensors_pov.jpg" alt="The POV camera looking through the robot's RGB-D camera, with the lidar returns on people and a column" width="49%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/sensors_camera.jpg" alt="The colour image and the depth image that the RGB-D camera publishes, with near in red, far in blue and no reading in black" width="49%">
</p>

> [!TIP]
> Load the **Sensors: lidars and cameras** scenario (`sensors`) to see all four kinds on one robot.

## Sensor types

| Type | Measures | ROS 2 topics (in the robot's namespace) | Messages |
|---|---|---|---|
| `lidar2d` | A planar sweep of distances | It is `scan` when the robot has one 2D lidar. With several 2D lidars, they publish on `scan_front`, `scan_back` and `<id>/scan` for any others, and `scan` holds all of them [merged](ros2.md#robots-with-several-2d-lidars). | `sensor_msgs/LaserScan` |
| `lidar3d` | Distances on several rows (channels), as points | `<id>/points` | `sensor_msgs/PointCloud2` (x, y, z as float32 in the sensor frame) |
| `camera` | A colour image | `<id>/image_raw`, `<id>/image_raw/compressed`, `<id>/camera_info` | `sensor_msgs/Image` (`rgb8`), `CompressedImage` (JPEG), `CameraInfo` |
| `rgbd` | A colour image and a depth image | `<id>/color/image_raw`, `<id>/color/image_raw/compressed`, `<id>/color/camera_info`, `<id>/depth/image_raw`, `<id>/depth/camera_info` | `Image` (`rgb8`, and `32FC1` depth in metres), `CompressedImage` (JPEG), `CameraInfo` |

## Where a robot's sensors come from

1. **The scenario** gives the sensors when the robot has a `sensors` list (see [the fields](#sensors-in-a-scenario-file)).
2. **The body** gives them otherwise. For a URDF robot, these are the sensors found in its URDF when it was imported (see below).
3. **Otherwise**, the robot gets one 2D lidar named `lidar`. It covers 360° with 720 rays (0.5°) up to 12 m at 20 Hz, sits 0.3 m above the floor in the frame `base_scan`, and publishes on the topic `scan`. All built-in bodies have this lidar.

## Sensors found in a URDF

When a URDF robot is imported (in the page, from the library or from `/robot_description`), its sensors are found and listed under **Robot bodies** in the Robots window. Every robot with that body gets them. The sensors are found in the following ways.

- **Gazebo sensor blocks** come first. These are `<gazebo reference="link"><sensor type="...">` blocks with the type `camera`, `depth`, `rgbd_camera`, `ray`, `gpu_ray`, `lidar` or `gpu_lidar`. The field of view, image size, clip distances, update rate, scan angles, samples (horizontal and vertical) and range are read from them.
- **Otherwise, links are recognised by name** and by the names of their mesh files.
  - `laser`, `lidar`, `scan`, `hokuyo`, `sick` and `rplidar` give a 2D lidar.
  - `velodyne`, `ouster`, `hesai`, `livox` and `mid360` give a 3D lidar.
  - `depth`, `rgbd`, `realsense`, `orbbec`, `gemini`, `kinect` and `zed` give an RGB-D camera.
  - `camera`, `cam` and `rgb` give a camera. However, a camera link with `color` or `depth` frames under it is an RGB-D camera.
- **Frames that are not sensors are skipped.** These are optical frames, mounts, holders and brackets, and `virtual` frames such as a merged-scan frame. If a sensor link has a frame without geometry below it, the frame is taken, since the data usually comes from there (for example `livox_frame` of Livox, 47 mm above the mount).
- **Known models** set realistic parameters. The model can be named in the link, in its parents or in its meshes. For a robot with one sensor of that kind, it can also be named in a comment in the URDF (for example `<!-- ... Orbbec Gemini 335L camera -->`). The known models are listed below.

| Model | Type | Field of view | Resolution | Range / depth |
|---|---|---|---|---|
| Livox Mid-360 | 3D lidar | 360° × −7…52° | 40 rows × 500, non-repetitive | 0.1–40 m |
| Livox Mid-70 / Avia | 3D lidar | 70° × ±35° | 100 × 100, non-repetitive | 0.1–90 m |
| Velodyne VLP-16 | 3D lidar | 360° × ±15° | 16 rows × 1800 (0.2°) | 0.9–100 m |
| Ouster OS1-32 | 3D lidar | 360° × ±22.5° | 32 rows × 1024 | 0.3–120 m |
| Hesai XT32 | 3D lidar | 360° × −16…15° | 32 rows × 1000 | 0.05–120 m |
| SICK TiM5xx (TiM571) | 2D lidar | 270° | 811 rays (0.33°) | 0.05–10 m (25 m) |
| Hokuyo UTM-30LX | 2D lidar | 270° | 1081 rays (0.25°) | 0.1–30 m |
| Hokuyo URG-04LX | 2D lidar | 240° | 683 rays (0.35°) | 0.02–5.6 m |
| LDS-01 (TurtleBot3) | 2D lidar | 360° | 360 rays (1°) | 0.12–3.5 m |
| RPLIDAR | 2D lidar | 360° | 720 rays (0.5°) | 0.15–12 m |
| Orbbec Gemini 335L | RGB-D | 90° × 64° | 640 × 400 | 0.17–10 m |
| Intel RealSense D435 | RGB-D | 87° × 56° | 848 × 480 | 0.2–10 m |
| Kinect-class (Kinect, Xtion, Astra) | RGB-D | 60° × 47° | 640 × 480 | 0.6–8 m |
| Stereolabs ZED | RGB-D | 110° × 70° | 672 × 376 | 0.3–20 m |

Any other sensor gets the generic parameters of its type. A 2D lidar covers 360° with 720 rays up to 12 m, and a 3D lidar has 16 rows × 1024 over ±15° up to 30 m. A camera has 60° and 640 × 480, and an RGB-D camera has 87°, 640 × 480 and a depth range of 0.2–10 m. Every sensor measures at 20 Hz, and you can change this with `rate` in the Sensors card.

- **Mounts** come from the joints of the URDF (all at zero), relative to its root link. Hence, sensors sit exactly where the model has them, including tilted and upside-down sensors. For example, the bundled TurtleBot3 gets its LDS-01 at `base_scan`, 0.18 m up.

> [!NOTE]
> URDF has no standard place for the field of view of a camera, and only Gazebo blocks carry one. Without them, the field of view comes from the model table or from the generic values. Therefore, check the **Sensors** card of the robot and correct the value there if needed.

## Editing sensors

Each robot card in the **Robots** window has a **Sensors** card. Until you change anything, it lists the sensors of the body. **Customise** copies them into the scenario, where you can change them as follows.

- You can switch each sensor on or off, rename it, change its **Type** or remove it. For example, you can turn an RGB camera into an RGB-D one, or a 2D lidar into a 3D one. The name, mount, frame and rate then stay the same, and the rest takes the defaults of the new type.
- You can set its mount in the robot's base frame, like a URDF joint. The mount is given as x forward, y left and z up in metres, and as roll, pitch and yaw in degrees. You can also set the field of view, rate, range and number of rays, the channels and vertical field of view (for 3D lidars), the image size and depth range (for cameras), and the ROS frame.
- You can add a sensor by picking its type under **New sensor** and clicking **+ Add sensor**.

There is no separate save step. Every edit applies at once (the scenario restarts) and becomes part of the scenario, so that **File → Save scenario file** keeps it. **Use the body's sensors** throws the customisation away.

For a URDF robot, **Save to the … body** makes the sensors part of the robot body instead. Every robot with that body then gets them, in every scenario and also after a reload. They are kept in this browser, and **Robot bodies** marks them as saved. **Use the URDF's sensors** in the Sensors card goes back to the sensors found in the URDF.

## Seeing what they measure

**View → Sensor rays** is off by default. When it is on, it draws the following for every robot.

| Sensor | Drawn as |
|---|---|
| 2D lidar | A red dot at each return and amber rays to them. When there are many rays, only every second or third ray is drawn. |
| 3D lidar | A dot at each return, coloured by height from blue at the floor, through green and yellow, to red at 3 m and above |
| Camera | Its field of view, 2 m deep (cyan) |
| RGB-D camera | Its field of view, as deep as its depth range up to 3 m (green) |

Every return of every sweep is drawn, so that what you see is what is published. For example, you see the rings that a 3D lidar draws on the floor, the outline of a person's legs in a 2D scan, and the shadow that a person casts on the wall behind them.

## Camera images

**View → Camera images** (or **Images** on a camera in the Sensors card) opens a window with what a camera publishes. It shows the colour image and, for an RGB-D camera, the depth image. In the depth image, near is red, far is blue, and black marks no reading, and the depth range is shown under it. Pick the camera at the top. The images are live while the window is open, at up to 30 a second. They are drawn on the GPU without reading pixels back, and each costs about 5 ms on a laptop GPU. When the camera has just published an image for ROS, the window reuses it. On ROS 2, you can view the same images with `rqt_image_view` or RViz.

## Looking through a camera

The **POV** camera (<kbd>4</kbd>) of a robot with a camera looks through that camera. It looks from the camera's mount, turned like it, with its vertical field of view, which follows from its horizontal field of view and the aspect ratio of its image. With several cameras, the **View** button on a camera in the Sensors card picks which one is used. Robots without a camera keep the fixed eye height.

## How sensors are simulated

**Lidars are rendered**, in the same way as the GPU lidar of Gazebo works. The field of view of the lidar is drawn from the sensor into a depth image, in sectors of at most 90° and at about 1.5 pixels per ray. Each ray then reads its distance where it passes through that image. Hence, a lidar sees exactly what is on screen, in its real shape. This includes the following.

- It sees the legs, arms and heads of people in their current pose. For example, a 2D lidar at 0.2 m sees two legs and not a disc.
- It sees furniture, columns, trees, kiosks, other robots and imported world meshes.
- It sees the floor and the ceiling. The downward rows of a 3D lidar draw rings on the floor, and its upward rows hit the ceiling.

Distances are exact on flat surfaces, right up to their edges. In an empty room, every floor return of a VLP-16 is within 1 cm of the floor, and no point floats between a person and the wall behind them. The robot's own body is not seen. Similarly, details that a lidar couldn't resolve, such as eyelashes, eyebrows and the soft edges of hair, are not seen either. Each range gets a little noise (`noise`, about 1 cm).

**The resolutions are those of the real sensors.** A VLP-16 gives 28,800 points per sweep, and a TiM571 gives 811 rays. A Mid-360 gives 20,000 points, which shift a little every sweep like its non-repetitive pattern.

**Where nothing is rendered**, lidars cast rays against a simpler model instead. This happens in the headless runner, and in a page that has lost its WebGL context. The simpler model has the following parts.

- Walls are as high as the ceiling indoors. Outdoors, the edge of the walkable area counts as 1 m high.
- Furniture has the height of its type.
- The floor and the ceiling are included.
- People are upright cylinders, 1.72 m tall, 1.3 m when seated and 1.25 m for children.
- Other robots are as tall as their body.
- Imported world meshes are 1.8 m high.

**Cameras** render the same 3D scene from the sensor, with the lighting, tone mapping and colours of the screen, but without its ambient occlusion and bloom. The robot's own body and the overlays are hidden. The depth is the distance along the viewing axis of the camera in metres, and it is NaN outside the depth range.

**Rates** are in simulation time. Hence, a sensor at 20 Hz gives 20 measurements per simulated second at any speed setting. Sensors are timed by the simulation steps (30 a second), and not by the frames that the page draws. Therefore, they keep their rate however few frames the view gets, also while the window is minimised. A sensor can give at most 30 Hz, and at 20 Hz the measurements are one or two steps apart. Each sensor starts at its own point of its period, so that they don't all measure in the same step, as real sensors aren't synchronised either.

**When the computer can't keep up**, the sensors keep their rates and the rest gives way. First, the view draws fewer frames, down to about 10 a second. Then, the simulation runs slower than real time, and the clock shows by how much, for example `42.0 s · 0.8×`. ROS time follows the simulation, so the data stays consistent. On most computers, the limit is the CPU, which hands every draw call to the browser, rather than the GPU. If this happens, lower `rate`, `samples` or the image size in the Sensors card (see [With ROS 2 and many sensors](rendering.md#with-ros-2-and-many-sensors)).

**Cost.** Lidars run only while ROS is connected or Sensor rays is on. Cameras render for ROS only while something subscribes to one of their images, and for the Camera images window only while it is open. Images and lidar sweeps are read back from the GPU without waiting for it. Hence, they reach ROS a frame later, stamped with the time at which they were measured. The rays of a lidar are resolved on the GPU, so that a sweep comes back as one range per ray, and everything measured in one frame comes back together in one copy. The table below gives the CPU time of the page for each sensor measured on its own. It was measured on a laptop with an RTX 2000 Ada and a Core Ultra 7 165H, at 1600 × 900, in the INRIA building with 54 people.

| Measurement | Time |
|---|---|
| One TiM sweep (270°, 811 rays) | About 2.5 ms, with 1.5 ms to render and under 1 ms to read back |
| One Mid-360 sweep (20,000 points) | About 4 ms, with 3 ms to render and resolve the rays and 1 ms to read back and build the points |
| One RGB-D image of 640 × 400 (raw colour and depth) | About 7.5 ms, with 4.5 ms to render and 3 ms to read back. A JPEG adds a few ms to encode. |
| Shelfy's two TiMs, Mid-360 and RGB-D image in the same step | About 16 ms, with 8.5 ms to render and 7.5 ms to read back |
| Posing the scene for a step that measures something | About 1.5 ms |
| One view frame | About 10.5 ms |

Consider Shelfy in the INRIA building, with two TiMs, a Mid-360 and an RGB-D camera, all at 20 Hz. On that laptop, every sensor is published at 20 Hz in real time, with the view at 60 frames a second. On a desktop with a GTX 1070 and an i7-7700K, this also holds, with the view at 15 to 25 frames a second (see [With ROS 2 and many sensors](rendering.md#with-ros-2-and-many-sensors)). If ROS can't take everything, the point clouds and images are left out first (see [When there is more sensor data than the link can carry](ros2.md#when-there-is-more-sensor-data-than-the-link-can-carry)).

## Sensors on ROS 2

- **Topics** are listed in [Sensor types](#sensor-types). They are in the robot's namespace, which is empty for the first robot and `/<id>/` for the others. The ROS 2 window lists the sensor topics of every robot.
- **Frames.** A sensor publishes in its `frame`, which for URDF robots is the link on which it was found. Cameras publish in their optical frame (z forward, x right, y down). This is the URDF's own optical frame (such as `camera_color_optical_frame`) or `<frame>_optical_frame`. For robots other than the first, every frame is prefixed with `<id>/`, like `odom` and `base_link`.
- **Static TF.** The bridge publishes on `/tf_static` the fixed joints of a URDF robot, as `robot_state_publisher` would do. It also publishes each sensor frame that the URDF doesn't have, from the sensor's mount, and the optical frame of each camera. `robot_state_publisher` with the same URDF publishes the same transforms, so running it as well does no harm.
- **`camera_info`** describes a centred pinhole camera without distortion, with `fx = fy = (width / 2) / tan(hfov / 2)`.
- **Only what is subscribed to is made.** The page renders a camera only while something subscribes to one of its images. It then reads back, converts and sends only those images, which are the raw colour image, the JPEG and the depth, each on its own. An image costs the page about 8 ms and the link about 1 MB (raw) or 20 to 60 kB (JPEG). Hence, a camera that nobody watches costs nothing. Subscribing to `camera_info` alone starts nothing, because it is published with the images.
- **Compressed images** (`image_raw/compressed`) are JPEG. They are encoded in the page (about 4 ms for 640 × 400) at the sensor's `jpegQuality`, which is 80 by default and set in the Sensors card. Their `format` is `rgb8; jpeg compressed bgr8`, as the compressed plugin of `image_transport` writes it. Therefore, `image_transport` republishers, `rqt_image_view` and RViz (with the transport hint `compressed`) read them. Depth has no compressed form. Over a network, subscribe to the compressed image, which is about 1/30 of the size of the raw one.
- **Rates.** Images come at the camera's `rate`, which is 20 Hz by default (see Rates under [How sensors are simulated](#how-sensors-are-simulated)).
- **Measuring rates.** `ros2 topic hz` cannot keep up with raw images. It subscribes *best effort*, so that an image that loses one of its many UDP fragments is lost whole, and it is a Python node. On a raw 640 × 400 image published at 19.9 Hz, a best-effort subscriber received 15.5 Hz, and `ros2 topic hz` reported 4.8 Hz. On the compressed topic of the same camera, it reported 19.9 Hz. Therefore, measure raw images with `ros2 topic hz <topic>/compressed`, which has the same rate, or with a *reliable* subscriber. The Image display of RViz has a Reliability setting, and with *Reliable* it gets every image.

> [!IMPORTANT]
> The default 2D lidar publishes `scan` in its own frame `base_scan`, 0.3 m above `base_link`, and not in `base_link` itself. The bridge publishes the transform between them, so that Nav2 and RViz pick it up without changes.

## Sensors in a scenario file

`robots[].sensors` is a list of sensors. Leave it out to use the sensors of the body. An example is given below.

```json
"sensors": [
  { "id": "lidar", "type": "lidar2d", "frame": "base_scan", "xyz": [0, 0, 0.3], "hfov": 360, "samples": 360, "rangeMax": 12 },
  { "id": "camera", "type": "rgbd", "frame": "camera_link", "xyz": [0.12, 0, 1.22], "rpy": [0, 10, 0], "hfov": 87, "width": 640, "height": 480, "depthMax": 6 }
]
```

| Field | Types | Default | |
|---|---|---|---|
| `id` | all | type name | Name of the sensor, which also starts its topics |
| `type` | | `lidar2d` | `lidar2d`, `lidar3d`, `camera` or `rgbd` |
| `enabled` | all | `true` | When it is off, the sensor is neither simulated nor published. |
| `xyz`, `rpy` | all | 0 | Mount in the robot's base frame, as forward, left and up in metres, and roll, pitch and yaw in degrees. A positive pitch tilts the sensor down. |
| `frame` | all | `<id>_link` | ROS frame of its data |
| `optical` | cameras | `<frame>_optical_frame` | ROS frame of its images |
| `rate` | all | 20 | Measurements per second of simulation time, at most 30 (one per simulation step) |
| `hfov` | all | 360 / 60 / 87 | Horizontal field of view (°) |
| `samples` | lidars | 720 (3D: 1024) | Rays per sweep, or per row in 3D |
| `rangeMin`, `rangeMax` | lidars | 0.05–12 (3D: 0.1–30) | Valid range (m) |
| `noise` | lidars | 0.01 | Range noise (m) |
| `channels`, `vfov` | `lidar3d` | 16, [−15, 15] | Rows, and their range of elevation (°) |
| `pattern` | lidars | `grid` | With `nonrepetitive`, the rays shift by a random fraction of a step every sweep and cover the field of view over time, as with Livox. |
| `width`, `height` | cameras | 640, 480 | Image size (px). The vertical field of view follows from the aspect ratio. |
| `jpegQuality` | cameras | 80 | JPEG quality (1 to 100) of `image_raw/compressed` |
| `near`, `far` | cameras | 0.05, 60 | Clip distances (m) |
| `depthMin`, `depthMax` | `rgbd` | 0.2, 10 | Valid depth (m) |
| `topicOverride` | all | | This topic is used instead of the default one. |
