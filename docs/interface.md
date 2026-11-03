# The interface

The screen is one large 3D view with the tools floating over it: a menu bar, the play controls, windows for each editor, an inspector for what you select, and a camera switcher.

![The interface: menu bar, play controls, the People window, the inspector and the camera switcher](../ros2_ws/src/cohuro_bridge/web/docs/img/ui.jpg "Menu bar and play controls at the top, the People window open, the robot r1 in the inspector (bottom right) with its proxemics gauge, and the camera switcher (bottom left)")

- **Menu bar** (top): `File`, then one menu per editor (`World`, `People`, `Robots`, `Script`, `Talk`, `Results`, `ROS 2`), then `View` and `Help`. Every menu is a dropdown. Once one is open, hovering another opens it, and <kbd>←</kbd> <kbd>→</kbd> move between them.
- **Play controls** (top centre): scenario picker, restart, play/pause, single step, speed (0.25× to 8×), the speech sound button, simulation clock and status chips (`Running`, `Paused`, `Ended`, `ROS 2`).
- **Camera switcher** (bottom left; top left on phones): Orbit, Top, Follow (chase cam), POV (robot or person's eye view).
- **Inspector** (bottom right): the selected robot or person. Click its header to expand or collapse the details.

## Windows

Every editor opens as a floating window from the first item of its menu (for example `World → World editor`). The rest of each menu has shortcuts into that editor, such as play and restart, places and lighting, adding a group or robot, copying results or connecting to ROS. A line under the menu name shows that its window is open.

- Choosing the editor item again, clicking the empty view, or pressing <kbd>Esc</kbd> closes the window.
- <kbd>Space</kbd> always plays or pauses, even right after you click a menu or a button.
- The **pin** button keeps a window open while you work in others. Dragging a window by its title bar moves it and pins it there.
- <kbd>E</kbd> hides every open window, and pressing it again brings them back.
- Several pinned windows can be open together, for example People and Script while you tune an interaction.

## Selecting and inspecting

Click a robot or a person in the view to select it. A yellow ring marks the selection.

- **For a robot**, the inspector shows its state (Moving, Waiting, Too close, Arrived, Talking) and a proxemics gauge with Hall's zones (intimate under 0.45 m, personal under 1.2 m). Expand it to see speed, minimum gap so far, time inside each zone, body contacts, time frozen, goals reached, conversations and path length, with buttons to talk to the nearest person, end a conversation, or type lines as the robot.
- **For a person**, it shows their speed, preferred speed, robot awareness, whether they are on their phone, whether they are looking at a robot and how they answer robots. "See through their eyes" switches to their POV. More buttons call a robot over, answer a robot that asks (Accept / Decline), end a conversation, or type lines as this person.
- A line in violet under the name shows a conversation in progress: its phase, who with, and which line of the dialogue it is on.

## Cameras

| Camera | Key | What it does |
|---|---|---|
| Orbit | <kbd>1</kbd> | Drag to rotate, right-drag or two fingers to pan, wheel to zoom |
| Top | <kbd>2</kbd> | Top-down view of the whole world |
| Follow | <kbd>3</kbd> | Chase camera behind the selected robot. Indoors it comes closer and lower when a wall, a door frame, a glass wall or tall furniture is behind the robot, so it never passes through them. In an elevator car it moves to the car's top corner farthest from the robot and rides with it. |
| POV | <kbd>4</kbd> | Through the selected robot's camera, with its mount and field of view (see [Sensors](sensors.md#looking-through-a-camera)); a robot without a camera at a fixed eye height; a selected person's eyes |

`View → Frame the whole world` resets the orbit camera.

In the orbit and top views, indoor walls are cut down to about 1.15 m so you can see into the rooms, but only while the camera is above the ceiling. Bring the camera down into a room (scroll in, or use the person or robot views) and the walls and glass reach the ceiling again.

![The POV camera: what the robot sees in the Frontal approach scenario](../ros2_ws/src/cohuro_bridge/web/docs/img/pov.jpg "POV camera: the robot's view in the Frontal approach scenario, a person walking towards it down a 3 m corridor")

## View menu

The View menu holds the camera modes, overlays and render settings, from top to bottom:

- **Camera**: the four cameras above, and **Frame the whole world**.
- **Floor** (worlds with [several floors](worlds.md#several-floors-stairs-and-elevators)): show all floors, or one floor and the floors below it, so you can look into a lower floor from above. <kbd>PageUp</kbd> / <kbd>PageDown</kbd> step through them. Clicks on the floor (placing people, robots, goals, obstacles) go to the floor shown.
- **Doors and elevators…** (worlds that have them): opens a window listing every door with its state and buttons to close it, part-open it, open it wide, or have the nearest free person hold it open for the nearest robot (**Hold**; **Let go** ends it), and every elevator, with its state and buttons to call it to a floor and to open or close its doors. A click on a door in the view opens or closes it.
- **Overlays**: personal space (a teal ellipse that turns orange or red when a robot intrudes), robot plans and goals, groups and queues, conversation links (a dashed line on the floor between a robot and the person it is talking with), spawn and goal regions of the group or robot being edited, robot trails, name labels, and sensor rays (what each robot's lidars and cameras see; off by default, see [Sensors](sensors.md#seeing-what-they-measure)).
- **Camera images (colour and depth)**: a window with what a robot's cameras publish (see [Camera images](sensors.md#camera-images)).
- **Render quality**: Low turns off ambient occlusion and bloom (use it on laptops and phones). Medium is the default. High adds 4K shadows and more ambient occlusion samples. Under the choices, the menu shows the frame rate and the GPU the browser draws with (see [Rendering speed](rendering.md)).
- **Inspector panel** shows or hides the inspector. **Hide or restore windows** does the same as <kbd>E</kbd>.

![The overlays in the Top camera](../ros2_ws/src/cohuro_bridge/web/docs/img/overlays.jpg "Top camera with overlays: each person's personal space (teal), a conversation circle (orange ring), the selected robot (yellow ring) and its planned path (dashed cyan) to its goal")

## Keyboard shortcuts

| Key | Action |
|---|---|
| <kbd>Space</kbd> | Play or pause |
| <kbd>R</kbd> | Restart the scenario (same seed) |
| <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> | Orbit, top, follow, POV camera |
| <kbd>T</kbd> | Talk window |
| <kbd>M</kbd> | Speech sound on or off |
| <kbd>E</kbd> | Hide or restore windows |
| <kbd>PageUp</kbd> / <kbd>PageDown</kbd> | Show the floor above / below (worlds with several floors) |
| <kbd>Esc</kbd> | Cancel the active tool, or close unpinned windows |
| <kbd>Enter</kbd> / double-click | Finish drawing waypoints |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>S</kbd> | Save the scenario file |
| <kbd>F1</kbd> | Documentation |
| <kbd>←</kbd> <kbd>→</kbd> | With a menu open: the menu to the left or right |

`Help → Keyboard shortcuts` shows the same list in the page.
