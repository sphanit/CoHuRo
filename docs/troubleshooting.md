# Troubleshooting

This page lists common problems by topic. If your problem isn't here, the browser's console (F12) and the bridge's log usually say what went wrong.

## Display and speed

| Problem | Fix |
|---|---|
| Black or empty view | Use a browser with WebGL 2 and hardware acceleration, and try `View → Render quality → Low`. |
| Slow on a laptop | Check the GPU that the page uses in View → Render quality (see [Rendering speed](rendering.md)). Then try Low quality and fewer people, and keep the tab visible. |
| View → Render quality names the integrated GPU (Intel, AMD) on a laptop with an NVIDIA GPU | The laptop is in PRIME on-demand mode, and the page was opened in the desktop's browser. Start the page with `python3 serve.py` or `ros2 launch cohuro_bridge sim.launch.py`, which open it in a separate Chrome on the NVIDIA GPU. Then close any other tab with the page. See [Which GPU the browser uses](rendering.md#which-gpu-the-browser-uses). |
| The page slows down with Sensor rays on or with ROS connected | Every lidar sweep renders the scene once per 90° of its field of view, and every camera image renders it once (twice for RGB-D). Lower `rate` or `samples` in the Sensors card, switch off the sensors you don't need, or use Render quality Low. |
| The follow camera flashes, or shows the inside of a wall | The camera keeps out of walls, door frames, glass walls and furniture taller than 1.2 m, and it rides inside elevator cars. However, geometry it does not know about (a world mesh, a very thin obstacle) can still get between it and the robot. In such places, use the orbit or POV camera. |
| Camera images arrive slowly | Each image is an extra render of the scene. Lower the image size or the rate in the Sensors card, switch off the cameras you don't need, or use Render quality Low. |

## People and robots

| Problem | Fix |
|---|---|
| People vanish, or appear out of nowhere | They reached the end of a `flow`, or of a `goto` with `then: "loop"` or `"despawn"`. Put those goals and spawns at the edges of the world or at exits, or use `then: "return"` (see [People](people.md#tasks)). |
| A robot waits at an elevator for ever | Robots on wheels don't press elevator buttons unless they are told to. Operate the elevator from View → Doors and elevators, or give the robot `"autoLift": true` or `"ask"` (see [Robots and elevators](robots.md#robots-and-elevators)). With `"ask"`, someone walking about has to come within `liftHelp.range` (6 m). |
| A robot keeps turning on the spot, or stops in a narrow place | Check that the passage is wider than the robot's footprint plus about 0.2 m. Also check that no conversation circle, queue or standing group blocks it, because the global planner treats those as obstacles. `node tools/check_sim.mjs <scenario>` finds robots that get stuck (see [Checking scenarios](extending.md#checking-scenarios)). |
| A patrol robot never reaches a waypoint | The waypoint may be inside furniture. In this case, it is moved to the nearest free spot, which can be a narrow gap. Move the waypoint to open floor. |
| A conversation stays in `Coming together` | The robot cannot reach the person (for example a seated person with no free floor beside them), or an external robot is not being driven there. The robot gives up after `joinTimeout`, and `/interaction/state` then reports `failed`. |

## URDF robots and sensors

| Problem | Fix |
|---|---|
| A URDF robot shows as a small black base | Its model could not be loaded. Import it again (imports live in one browser), or add it to `robots/index.json`. |
| The URDF is imported but meshes are missing | The note lists the missing files. Pick the whole description package folder, so that the `package://` paths can be matched. |
| The robot floats or sinks | The lowest part of the model is placed on the floor. Check that the URDF has no stray geometry below the wheels. |
| xacro warning | Expand the file with `xacro file.urdf.xacro > file.urdf` and import the result. |
| A sensor of a URDF robot was not found, or has the wrong type | Look at **Robot bodies** in the Robots window, which lists what was found. Name the link after the sensor (`front_laser_link`, `velodyne`, `camera_link` and so on), add a Gazebo `<sensor>` block, or add and edit the sensor in the robot's Sensors card. |

## Worlds

| Problem | Fix |
|---|---|
| The world mesh is huge, tiny or on its side | Adjust `Scale` (0.001 for millimetres) and `Z is up` in the World window. |
| People walk through parts of a mesh | Only the geometry between 0.1 m and 1.8 m above the floor is an obstacle. Very thin or open geometry (glass, or railings drawn as lines) may need an added `wall` obstacle. |
| Two rooms of a custom layout are joined where they should not be | Rectangles that touch are joined. Leave a gap of at least 0.2 m between them for the wall (see [The walkable area](worlds.md#the-walkable-area-walk)). |

## Speech

| Problem | Fix |
|---|---|
| There is no speech sound, and the sound button is amber | The browser waits for a click or a key press on the page before it plays sound. Click anywhere in the page. |
| Scripted lines are shown but not spoken | No text-to-speech engine is installed. Run `python3 tools/tts/setup_piper.py` (or `sudo apt install espeak-ng`), and then restart `serve.py` or the bridge. The bridge log and the Talk window say which engine is used. |
| Audio sent on an `audio` topic is not played | Check that the sound button is on and that the page has had a click. Send a whole WAV, MP3 or OGG file per message, or raw 16-bit PCM at the bridge's `audio_rate`. For other formats, the browser console shows `Audio could not be decoded`. |

## ROS 2

| Problem | Fix |
|---|---|
| "Cannot reach ws://localhost:9095" | The bridge log should say `Waiting for the simulator on ws://localhost:9095 (listening on ...)`. It also logs every connection attempt as `Simulator page connected`, or as `Rejected a connection ...` with the reason. Opening `http://localhost:9095` in a browser should show a short message from the bridge. If it doesn't, something else uses the port or blocks it, and `ss -ltnp \| grep 9095` shows which process. |
| The page stays on "Not connected" | Check that the bridge is running and that the URL in the ROS 2 window matches its `ws_port`. |
| `Address already in use` | Another process holds the port. Pass `http_port:=8081 ws_port:=9096`. |
| RViz or Nav2 falls behind the page, or looks stuck, with a robot that has cameras | When ROS can't keep up with the images, the ROS 2 window shows **sensor frames dropped**. Lower `rate`, `width` or `height` in the Sensors card, or switch off the cameras that nobody subscribes to. See [When there is more sensor data than the link can carry](ros2.md#when-there-is-more-sensor-data-than-the-link-can-carry). |
| Nav2 never starts and is stuck on `Configuring planner_server` (`failed to send response to /planner_server/change_state`) | This happens in the start-up of Nav2 itself, before the simulator is involved. It was seen about once in 15 launches on Humble. Stop the launch and start it again. |
| `ros2 topic hz` shows 3 to 12 Hz on a camera's `image_raw` | `ros2 topic hz` subscribes best effort, so it loses raw images and can't keep up with them. Measure `image_raw/compressed` instead, which comes at the same rate, or use a reliable subscriber. See [Sensors on ROS 2](sensors.md#sensors-on-ros-2). |
| Sensors come at less than their rate in wall-clock time, `/clock` runs slower than real time, and the clock shows for example `· 0.8×` | The computer can't render all the sensors in real time, and on most computers the CPU is the limit rather than the GPU. Sensors then keep their rate in simulation time, and the simulation slows down instead, while the view keeps about 10 frames a second. Check that the browser uses the fast GPU, which is the discrete one on a laptop with two (see [Which GPU the browser uses](rendering.md#which-gpu-the-browser-uses)). Otherwise, lower `rate`, `samples` or the image sizes in the Sensors card. See [With ROS 2 and many sensors](rendering.md#with-ros-2-and-many-sensors). |
| `colcon build` fails with `[Errno 17] File exists: '.../build/cohuro_bridge/...' -> '.../install/cohuro_bridge/...'` | The package was once built without `--symlink-install`, which copies the files, and a symlink build can't replace those copies. Remove the build and install folders of the package and build again with `rm -rf build/cohuro_bridge install/cohuro_bridge && colcon build --symlink-install`. Until then, the bridge serves the old copies of the page. |
| `rviz2: symbol lookup error ... /snap/core20/...libpthread` | The terminal inside VS Code installed as a snap passes on its environment. Launch from a normal terminal. |
| The robot ignores Nav2 | Its planner must be **External (ROS 2 cmd_vel)**. `ros2 topic echo /cmd_vel` shows whether Nav2 publishes. |
| The map is not shown in RViz | The durability of the Map display must be *Transient Local*, which is set in `rviz/cohuro.rviz`. |
| Nav2 fails to start on Jazzy or newer | Check the name of the planner plugin in your parameters (`nav2_navfn_planner::NavfnPlanner`). `nav2.launch.py` rewrites it for the bundled file. |
| `/humans/<id>/...` topics are missing | Ids are converted to ROS names, so that `walkers-3` becomes `walkers_3`. The bridge has these topics only while that person is in the scenario, and not with `human_topics:=false`. |

## Credits

The simulator uses three.js (MIT), urdf-loader by Garrett Johnson (Apache-2.0) and the TurtleBot3 description by ROBOTIS (Apache-2.0). The characters are made from MakeHuman assets (CC0), and the animations come from the Universal Animation Library by Quaternius (CC0). The HDR skies and the wood floor come from Poly Haven (CC0). `THIRD_PARTY_NOTICES.md` in the repository's root folder has the details and links.
