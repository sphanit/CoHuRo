# Troubleshooting

Common problems, by topic. If yours isn't here, the browser's console (F12) and the bridge's log usually say what went wrong.

## Display and speed

| Problem | Fix |
|---|---|
| Black or empty view | Use a browser with WebGL 2 and hardware acceleration. Try `View → Render quality → Low`. |
| Slow on a laptop | Check the GPU the page uses (View → Render quality, see [Rendering speed](rendering.md)), then Low quality, fewer people, and keep the tab visible. |
| The page slows down with Sensor rays on or ROS connected | Every lidar sweep renders the scene once per 90° of its field of view, and every camera image once (twice for RGB-D). Lower `rate` or `samples` in the Sensors card, switch off sensors you don't need, or use Render quality Low. |
| The follow camera flashes, or shows the inside of a wall | It keeps out of walls, door frames, glass walls and furniture taller than 1.2 m, and rides inside elevator cars. Geometry it does not know about (a world mesh, a very thin obstacle) can still get between it and the robot: use the orbit or POV camera there. |
| Camera images arrive slowly | Each image is an extra render of the scene. Lower the image size or rate in the Sensors card, switch off cameras you don't need, or use Render quality Low. |

## People and robots

| Problem | Fix |
|---|---|
| People vanish, or appear out of nowhere | They reached the end of a `flow`, or of a `goto` with `then: "loop"` or `"despawn"`: put those goals and spawns at the edges of the world or at exits, or use `then: "return"` (see [People](people.md#tasks)). |
| A robot waits at an elevator for ever | Robots on wheels don't press elevator buttons unless told to. Operate the elevator from View → Doors and elevators, or give the robot `"autoLift": true` or `"ask"` (see [Robots and elevators](robots.md#robots-and-elevators)). With `"ask"`, someone walking about has to come within `liftHelp.range` (6 m). |
| A robot keeps turning on the spot, or stops in a narrow place | Check the passage is wider than the robot's footprint plus about 0.2 m, and that no conversation circle, queue or standing group blocks it: the global planner treats those as obstacles. `node tools/check_sim.mjs <scenario>` finds robots that get stuck (see [Checking scenarios](extending.md#checking-scenarios)). |
| A patrol robot never reaches a waypoint | The waypoint may be inside furniture: it is moved to the nearest free spot, which can be a narrow gap. Move the waypoint to open floor. |
| A conversation stays in `Coming together` | The robot cannot reach the person (a seated person with no free floor beside them), or an external robot is not being driven there. It gives up after `joinTimeout`; `/interaction/state` reports `failed`. |

## URDF robots and sensors

| Problem | Fix |
|---|---|
| A URDF robot shows as a small black base | Its model could not be loaded. Re-import it (imports live in one browser), or add it to `robots/index.json`. |
| URDF imported but meshes are missing | The note lists the missing files. Pick the whole description package folder, so `package://` paths can be matched. |
| Robot floats or sinks | The lowest part of the model is placed on the floor. Check the URDF has no stray geometry below the wheels. |
| xacro warning | Expand it with `xacro file.urdf.xacro > file.urdf` and import the result. |
| A sensor of a URDF robot was not found, or has the wrong type | Look at **Robot bodies** in the Robots window: it lists what was found. Name the link after the sensor (`front_laser_link`, `velodyne`, `camera_link`...), add a Gazebo `<sensor>` block, or add and edit it in the robot's Sensors card. |

## Worlds

| Problem | Fix |
|---|---|
| World mesh is huge, tiny or on its side | Adjust `Scale` (0.001 for millimetres) and `Z is up` in the World window. |
| People walk through parts of a mesh | Only geometry between 0.1 m and 1.8 m above the floor is an obstacle. Very thin or open geometry (glass, railings drawn as lines) may need a `wall` obstacle added. |
| Two rooms of a custom layout are joined where they should not be | Rectangles that touch join. Leave a gap of at least 0.2 m (the wall) between them (see [The walkable area](worlds.md#the-walkable-area-walk)). |

## Speech

| Problem | Fix |
|---|---|
| No speech sound, the sound button is amber | The browser waits for a click or key press on the page before it plays sound. Click anywhere in the page. |
| Scripted lines are shown but not spoken | No text-to-speech engine: `python3 tools/tts/setup_piper.py` (or `sudo apt install espeak-ng`), then restart `serve.py` or the bridge. The bridge log and the Talk window say which engine is used. |
| Audio sent on an `audio` topic is not played | Check that the sound button is on and the page has had a click. Send a whole WAV/MP3/OGG file per message, or raw 16-bit PCM at the bridge's `audio_rate`. The browser console shows `Audio could not be decoded` for other formats. |

## ROS 2

| Problem | Fix |
|---|---|
| "Cannot reach ws://localhost:9095" | The bridge log should say `Waiting for the simulator on ws://localhost:9095 (listening on ...)`, and logs every connection attempt (`Simulator page connected`, or `Rejected a connection ...` with the reason). Opening `http://localhost:9095` in a browser should show a short message from the bridge; if it doesn't, something else uses the port or blocks it: `ss -ltnp \| grep 9095` shows which process. |
| The page stays on "Not connected" | Check that the bridge is running and that the URL in the ROS 2 window matches its `ws_port`. |
| `Address already in use` | Another process holds the port. Pass `http_port:=8081 ws_port:=9096`. |
| RViz or Nav2 falls behind the page, or looks stuck, with a robot that has cameras | Update and rebuild the package (`colcon build`), then reload the page: images used to hold back `/clock` and `/tf`. If ROS still can't keep up, the ROS 2 window shows **sensor frames dropped**; lower `rate`, `width` or `height` in the Sensors card. See [When there is more sensor data than the link can carry](ros2.md#when-there-is-more-sensor-data-than-the-link-can-carry). |
| The RViz Lidar display or Nav2 shows no scans after changing to a robot with two 2D lidars | Rebuild the package: `/scan` is now all the robot's 2D lidars merged. See [Robots with several 2D lidars](ros2.md#robots-with-several-2d-lidars). |
| `/tf` stops for up to 3 s and comes in a burst (`Message Filter dropping message` in Nav2) while something subscribes to images or point clouds | Update and rebuild the package: images and point clouds now have their own DDS participant. |
| Nav2 never starts, stuck on `Configuring planner_server` (`failed to send response to /planner_server/change_state`) | Nav2's own start-up, before the simulator is involved. Seen about once in 15 launches on Humble. Stop the launch and start it again. |
| `ros2 topic hz` shows 3 to 12 Hz on a camera's `image_raw` | `ros2 topic hz` loses raw images (it subscribes best effort) and can't keep up with them. Measure `image_raw/compressed` instead, which comes at the same rate, or use a reliable subscriber. See [Sensors on ROS 2](sensors.md#sensors-on-ros-2). |
| Sensors come at less than their rate in wall-clock time, `/clock` runs slower than real time, and the clock shows e.g. `· 0.8×` | The computer can't render all the sensors in real time (on most computers the CPU, not the GPU, is the limit): sensors keep their rate in simulation time and the simulation slows down instead, while the view keeps about 10 frames a second. Check that the browser uses the fast GPU (on a laptop with two, the discrete one), or lower `rate`, `samples` or image sizes in the Sensors card. See [With ROS 2 and many sensors](rendering.md#with-ros-2-and-many-sensors). |
| RViz or the image topics stop while the browser window is minimised, and RViz stays stuck after it is restored | Update and rebuild the package, then reload the page: sensors now keep rendering on the GPU while the page is hidden. |
| `colcon build` fails with `[Errno 17] File exists: '.../build/cohuro_bridge/...' -> '.../install/cohuro_bridge/...'` | The package was once built without `--symlink-install`, which copies the files, and a symlink build can't replace those copies. Remove the package's build and install folders, then build again: `rm -rf build/cohuro_bridge install/cohuro_bridge && colcon build --symlink-install`. Until then the bridge serves the old copies of the page. |
| `rviz2: symbol lookup error ... /snap/core20/...libpthread` | The terminal inside VS Code installed as a snap passes on its environment. Launch from a normal terminal. |
| The robot ignores Nav2 | Its planner must be **External (ROS 2 cmd_vel)**. `ros2 topic echo /cmd_vel` shows whether Nav2 publishes. |
| The map is not shown in RViz | The Map display's durability must be *Transient Local* (set in `rviz/cohuro.rviz`). |
| Nav2 fails to start on Jazzy or newer | Check the planner plugin name in your parameters (`nav2_navfn_planner::NavfnPlanner`). `nav2.launch.py` rewrites it for the bundled file. |
| `/humans/<id>/...` topics missing | Ids are converted to ROS names (`walkers-3` → `walkers_3`). The bridge has them only while that person is in the scenario, and not with `human_topics:=false`. |

## Credits

three.js (MIT); urdf-loader by Garrett Johnson (Apache-2.0); TurtleBot3 description by ROBOTIS (Apache-2.0); characters made from MakeHuman assets (CC0); animations from the Universal Animation Library by Quaternius (CC0); HDR skies and the wood floor from Poly Haven (CC0). Details and links are in `THIRD_PARTY_NOTICES.md` in the repository's root folder.
