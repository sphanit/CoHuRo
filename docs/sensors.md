# Sensors

Every robot carries sensors: 2D lidars, 3D lidars, RGB cameras and RGB-D cameras. They are what a robot driven from ROS 2 perceives (each publishes on its own topic), and View → Sensor rays shows what they measure. The built-in planners don't use them: they plan on the simulation's ground truth.

![A robot's sensors at work in the Sensors scenario](../ros2_ws/src/cohuro_bridge/web/docs/img/sensors.jpg "View → Sensor rays in the Sensors scenario: the 2D lidar's rays (amber), the 3D lidar's returns on people, walls, columns and the floor (coloured by height), and the RGB-D camera's field of view (green)")

<p align="center">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/sensors_pov.jpg" alt="The POV camera looking through the robot's RGB-D camera, with the lidar returns on people and a column" width="49%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/sensors_camera.jpg" alt="What the RGB-D camera publishes: the colour image and the depth image (near red, far blue, no reading black)" width="49%">
</p>

> [!TIP]
> Load the **Sensors: lidars and cameras** scenario (`sensors`) to see all four kinds on one robot.

## Sensor types

| Type | Measures | ROS 2 topics (in the robot's namespace) | Messages |
|---|---|---|---|
| `lidar2d` | A planar sweep of distances | `scan` when the robot has one 2D lidar. With several: `scan_front`, `scan_back`, `<id>/scan` for any others, and `scan` is all of them [merged](ros2.md#robots-with-several-2d-lidars) | `sensor_msgs/LaserScan` |
| `lidar3d` | Distances on several rows (channels), as points | `<id>/points` | `sensor_msgs/PointCloud2` (x, y, z float32 in the sensor frame) |
| `camera` | A colour image | `<id>/image_raw`, `<id>/image_raw/compressed`, `<id>/camera_info` | `sensor_msgs/Image` (`rgb8`), `CompressedImage` (JPEG), `CameraInfo` |
| `rgbd` | A colour image and a depth image | `<id>/color/image_raw`, `<id>/color/image_raw/compressed`, `<id>/color/camera_info`, `<id>/depth/image_raw`, `<id>/depth/camera_info` | `Image` (`rgb8`, and `32FC1` depth in metres), `CompressedImage` (JPEG), `CameraInfo` |

## Where a robot's sensors come from

1. **The scenario**: the robot's `sensors` list, if it has one (see [the fields](#sensors-in-a-scenario-file)).
2. **Its body**: for a URDF robot, the sensors found in its URDF when it was imported (below).
3. **Otherwise** one 2D lidar: `lidar`, 360°, 720 rays (0.5°), 12 m, 20 Hz, 0.3 m above the floor, frame `base_scan`, topic `scan`. All built-in bodies have this one.

## Sensors found in a URDF

When a URDF robot is imported (in the page, from the library or from `/robot_description`), its sensors are found and listed under **Robot bodies** in the Robots window. Every robot of that body gets them.

- **Gazebo sensor blocks** come first: `<gazebo reference="link"><sensor type="...">` with type `camera`, `depth`, `rgbd_camera`, `ray`, `gpu_ray`, `lidar` or `gpu_lidar`. The field of view, image size, clip distances, update rate, scan angles, samples (horizontal and vertical) and range are read from them.
- **Otherwise links are recognised by name** and by the names of their mesh files: `laser`, `lidar`, `scan`, `hokuyo`, `sick`, `rplidar` (2D lidar); `velodyne`, `ouster`, `hesai`, `livox`, `mid360` (3D lidar); `depth`, `rgbd`, `realsense`, `orbbec`, `gemini`, `kinect`, `zed` (RGB-D); `camera`, `cam`, `rgb` (camera). A camera link with `color` or `depth` frames under it is an RGB-D camera.
- **Frames that are not sensors are skipped**: optical frames, mounts, holders and brackets, and `virtual` frames such as a merged-scan frame. Of a sensor link and a frame without geometry below it, the frame is taken, since it is usually where the data comes from (Livox's `livox_frame`, 47 mm above the mount).
- **Known models** set realistic parameters. The model can be named in the link, its parents or its meshes, or, for a robot with one sensor of that kind, in a comment in the URDF (for example `<!-- ... Orbbec Gemini 335L camera -->`):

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

Anything else gets the generic parameters of its type: 2D lidar 360°, 720 rays, 12 m; 3D lidar 16 rows × 1024, ±15°, 30 m; camera 60°, 640 × 480; RGB-D 87°, 640 × 480, depth 0.2–10 m. Every sensor measures at 20 Hz; change `rate` in the Sensors card.

- **Mounts** come from the URDF's joints (all at zero), relative to its root link, so sensors sit exactly where the model has them, tilted and upside down included. The bundled TurtleBot3, for example, gets its LDS-01 at `base_scan`, 0.18 m up.

> [!NOTE]
> URDF has no standard place for a camera's field of view; only Gazebo blocks carry one. Without them, the field of view comes from the model table or the generic values. Check the **Sensors** card of the robot and correct it there if needed.

## Editing sensors

Each robot card in the **Robots** window has a **Sensors** card. Until you change anything, it lists the body's sensors. **Customise** copies them into the scenario, where you can:

- switch each one on or off, rename it, change its **Type** (an RGB camera into an RGB-D one, a 2D lidar into a 3D one: the name, mount, frame and rate stay, the rest takes the new type's defaults), or remove it;
- set its mount (x forward, y left, z up in metres, and roll, pitch, yaw in degrees, in the robot's base frame, like a URDF joint), field of view, rate, range and number of rays, channels and vertical field of view (3D), image size and depth range (cameras), and its ROS frame;
- add a sensor: pick its type under **New sensor** and click **+ Add sensor**.

There is no separate save step. Every edit applies at once (the scenario restarts) and becomes part of the scenario, so **File → Save scenario file** keeps it. **Use the body's sensors** throws the customisation away.

For a URDF robot, **Save to the … body** makes the sensors part of the robot body instead: every robot of that body gets them, in every scenario, also after a reload. They are kept in this browser, and **Robot bodies** marks them as saved. **Use the URDF's sensors** in the Sensors card goes back to the ones found in the URDF.

## Seeing what they measure

**View → Sensor rays** (off by default) draws, for every robot:

| Sensor | Drawn as |
|---|---|
| 2D lidar | A dot at each return (red) and rays to them (amber; every second or third ray when there are many) |
| 3D lidar | A dot at each return, coloured by height: blue at the floor, through green and yellow, to red at 3 m and above |
| Camera | Its field of view, 2 m deep (cyan) |
| RGB-D camera | Its field of view, as deep as its depth range up to 3 m (green) |

Every return of every sweep is drawn, so what you see is what is published: the rings a 3D lidar draws on the floor, the outline of a person's legs in a 2D scan, and the shadow a person casts on the wall behind them.

## Camera images

**View → Camera images** (or **Images** on a camera in the Sensors card) opens a window with what a camera publishes: the colour image and, for an RGB-D camera, the depth image (near red, far blue, black where there is no reading, with the depth range under it). Pick the camera at the top. The images are live, up to 30 a second, while the window is open: they are drawn on the GPU without reading pixels back, cost about 5 ms each on a laptop GPU, and reuse the image made for ROS when the camera has just published one. On ROS 2, view the same images with `rqt_image_view` or RViz.

## Looking through a camera

The **POV** camera (<kbd>4</kbd>) of a robot with a camera looks through that camera: from its mount, turned like it, with its vertical field of view (from its horizontal field of view and its image's aspect ratio). With several cameras, the **View** button on a camera in the Sensors card picks which. Robots without a camera keep the fixed eye height.

## How sensors are simulated

**Lidars are rendered**, the way Gazebo's GPU lidar works. The lidar's field of view is drawn from the sensor into a depth image (in sectors of at most 90°, at about 1.5 pixels per ray), and each ray reads its distance where it passes through that image. So a lidar sees exactly what is on screen, in its real shape:

- people's legs, arms and heads in their current pose (a 2D lidar at 0.2 m sees two legs, not a disc);
- furniture, columns, trees, kiosks, other robots and imported world meshes;
- the floor and the ceiling: a 3D lidar's downward rows draw rings on the floor, its upward rows hit the ceiling.

Distances are exact on flat surfaces, right up to their edges. In an empty room every floor return of a VLP-16 is within 1 cm of the floor, and no point floats between a person and the wall behind them. The robot's own body is not seen, and neither are details a lidar couldn't resolve (eyelashes, eyebrows, the soft edges of hair). Each range gets a little noise (`noise`, about 1 cm).

**Resolutions are the real sensors'**: a VLP-16 gives 28,800 points per sweep, a Mid-360 20,000 (shifted a little every sweep, like its non-repetitive pattern), a TiM571 811 rays.

**Where nothing is rendered** (the headless runner, or a page that has lost its WebGL context), lidars cast rays against a simpler model instead:

- walls, as high as the ceiling indoors (outdoors the edge of the walkable area counts as 1 m);
- furniture, each type with its height;
- the floor and the ceiling;
- people as upright cylinders: 1.72 m tall, 1.3 m seated, 1.25 m for children;
- other robots, as tall as their body;
- imported world meshes, as 1.8 m.

**Cameras** render the same 3D scene from the sensor, with the screen's lighting, tone mapping and colours but without its ambient occlusion and bloom. The robot's own body and the overlays are hidden. Depth is the distance along the camera's viewing axis in metres, NaN outside the depth range.

**Rates** are in simulation time, so a sensor at 20 Hz gives 20 measurements per simulated second at any speed setting. Sensors are timed by simulation steps (30 a second), not by the frames the page draws, so they keep their rate however few frames the view gets, also while the window is minimised. 30 Hz is the most a sensor can give, and at 20 Hz the measurements are one or two steps apart. Each sensor starts at its own point of its period, so they don't all measure in the same step (real sensors aren't synchronised either).

**When the computer can't keep up**, the sensors keep their rates and the rest gives way: first the view draws fewer frames, down to about 10 a second, then the simulation runs slower than real time (ROS time follows it, so the data stays consistent) and the clock shows by how much, e.g. `42.0 s · 0.8×`. On most computers the CPU, which hands every draw call to the browser, is the limit rather than the GPU. Lower `rate`, `samples` or the image size in the Sensors card if that happens (see [With ROS 2 and many sensors](rendering.md#with-ros-2-and-many-sensors)).

**Cost**: lidars run only while ROS is connected or Sensor rays is on. Cameras render for ROS only while something subscribes to one of their images, and for the Camera images window only while it is open. Images and lidar sweeps are read back from the GPU without waiting for it: they reach ROS a frame later, stamped with the time they were measured. A lidar's rays are resolved on the GPU, so a sweep comes back as one range per ray, and everything measured in one frame comes back together in one copy. Times measured on a laptop with an RTX 2000 Ada and a Core Ultra 7 165H, at 1600 × 900, in the INRIA building with 54 people (the page's CPU time, each sensor measured on its own):

| Measurement | Time |
|---|---|
| One TiM sweep (270°, 811 rays) | about 2.5 ms: 1.5 to render, under 1 to read back |
| One Mid-360 sweep (20,000 points) | about 4 ms: 3 to render and resolve the rays, 1 to read back and build the points |
| One RGB-D image, 640 × 400 (raw colour and depth) | about 7.5 ms: 4.5 to render, 3 to read back; a JPEG adds a few ms to encode |
| Shelfy's two TiMs, Mid-360 and RGB-D image in the same step | about 16 ms: 8.5 to render, 7.5 to read back |
| Posing the scene for a step that measures something | about 1.5 ms |
| One view frame | about 10.5 ms |

With Shelfy (two TiMs, a Mid-360 and an RGB-D camera, all at 20 Hz) in the INRIA building, every sensor is published at 20 Hz in real time on that laptop, with the view at 60 frames a second, and on a desktop with a GTX 1070 and an i7-7700K, with the view at 15 to 25 (see [With ROS 2 and many sensors](rendering.md#with-ros-2-and-many-sensors)). If ROS can't take everything, point clouds and images are the ones left out, see [When there is more sensor data than the link can carry](ros2.md#when-there-is-more-sensor-data-than-the-link-can-carry).

## Sensors on ROS 2

- **Topics** are listed in [Sensor types](#sensor-types), in the robot's namespace (none for the first robot, `/<id>/` for the others). The ROS 2 window lists every robot's sensor topics.
- **Frames**: a sensor publishes in its `frame` (for URDF robots, the link it was found on); cameras publish in their optical frame (z forward, x right, y down), the URDF's own (such as `camera_color_optical_frame`) or `<frame>_optical_frame`. For robots other than the first, every frame is prefixed with `<id>/`, like `odom` and `base_link`.
- **Static TF**: the bridge publishes, on `/tf_static`, the fixed joints of a URDF robot (as `robot_state_publisher` would), each sensor frame the URDF doesn't have, from the sensor's mount, and each camera's optical frame. `robot_state_publisher` with the same URDF publishes the same transforms, so running it as well does no harm.
- **`camera_info`** describes a pinhole camera without distortion: `fx = fy = (width / 2) / tan(hfov / 2)`, centred.
- **Only what is subscribed to is made.** The page renders a camera only while something subscribes to one of its images, and reads back, converts and sends only those images: the raw colour image, the JPEG, and depth each on their own. An image costs the page about 8 ms and the link about 1 MB (raw) or 20 to 60 kB (JPEG), so a camera nobody watches costs nothing. Subscribing to `camera_info` alone starts nothing; it is published with the images.
- **Compressed images** (`image_raw/compressed`) are JPEG, encoded in the page (about 4 ms for 640 × 400), at the sensor's `jpegQuality` (80 by default, set in the Sensors card). `format` is `rgb8; jpeg compressed bgr8`, as `image_transport`'s compressed plugin writes it, so `image_transport` republishers, `rqt_image_view` and RViz (with transport hint `compressed`) read them. Depth has no compressed form. Over a network, subscribe to the compressed image: it is about 1/30 of the raw one.
- **Rates:** images come at the camera's `rate`, 20 Hz by default (see Rates under [How sensors are simulated](#how-sensors-are-simulated)).
- **Measuring rates:** `ros2 topic hz` cannot keep up with raw images. It subscribes *best effort*, so an image that loses one of its many UDP fragments is lost whole, and it is a Python node. On a raw 640 × 400 image published at 19.9 Hz, a best-effort subscriber received 15.5 Hz and `ros2 topic hz` reported 4.8 Hz; on the same camera's compressed topic it reported 19.9 Hz. Measure raw images with `ros2 topic hz <topic>/compressed` (the same rate), or with a *reliable* subscriber. RViz's Image display has a Reliability setting: *Reliable* gets every image.

> [!IMPORTANT]
> The default 2D lidar publishes `scan` in its own frame, `base_scan`, 0.3 m above `base_link`, not in `base_link` itself. The bridge publishes the transform between them, so Nav2 and RViz pick it up without changes.

## Sensors in a scenario file

`robots[].sensors` is a list of sensors. Leave it out to use the body's.

```json
"sensors": [
  { "id": "lidar", "type": "lidar2d", "frame": "base_scan", "xyz": [0, 0, 0.3], "hfov": 360, "samples": 360, "rangeMax": 12 },
  { "id": "camera", "type": "rgbd", "frame": "camera_link", "xyz": [0.12, 0, 1.22], "rpy": [0, 10, 0], "hfov": 87, "width": 640, "height": 480, "depthMax": 6 }
]
```

| Field | Types | Default | |
|---|---|---|---|
| `id` | all | type name | Name, and the start of its topics |
| `type` | | `lidar2d` | `lidar2d`, `lidar3d`, `camera`, `rgbd` |
| `enabled` | all | `true` | Off: not simulated and not published |
| `xyz`, `rpy` | all | 0 | Mount in the robot's base frame: forward, left, up (m); roll, pitch, yaw (°). A positive pitch tilts it down. |
| `frame` | all | `<id>_link` | ROS frame of its data |
| `optical` | cameras | `<frame>_optical_frame` | ROS frame of its images |
| `rate` | all | 20 | Measurements per second of simulation time (at most 30, one per simulation step) |
| `hfov` | all | 360 / 60 / 87 | Horizontal field of view (°) |
| `samples` | lidars | 720 (3D: 1024) | Rays per sweep (per row in 3D) |
| `rangeMin`, `rangeMax` | lidars | 0.05–12 (3D: 0.1–30) | Valid range (m) |
| `noise` | lidars | 0.01 | Range noise (m) |
| `channels`, `vfov` | `lidar3d` | 16, [−15, 15] | Rows, and their elevation range (°) |
| `pattern` | lidars | `grid` | `nonrepetitive`: the rays shift by a random fraction of a step every sweep and cover the field of view over time (Livox) |
| `width`, `height` | cameras | 640, 480 | Image size (px); the vertical field of view follows from the aspect ratio |
| `jpegQuality` | cameras | 80 | JPEG quality (1 to 100) of `image_raw/compressed` |
| `near`, `far` | cameras | 0.05, 60 | Clip distances (m) |
| `depthMin`, `depthMax` | `rgbd` | 0.2, 10 | Valid depth (m) |
| `topicOverride` | all | | Use this topic instead of the default |
