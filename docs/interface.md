# The interface

The screen is one large 3D view, and the tools float over it. These tools are a menu bar, the play controls, a window for each editor, an inspector for what you select, and a camera switcher.

![The interface with the menu bar, the play controls, the People window, the inspector and the camera switcher](../ros2_ws/src/cohuro_bridge/web/docs/img/ui.jpg "The menu bar and the play controls are at the top, the People window is open, the inspector at the bottom right shows the robot r1 with its proxemics gauge, and the camera switcher is at the bottom left")

- **The menu bar** is at the top. It starts with `File`, followed by one menu per editor (`World`, `People`, `Robots`, `Script`, `Talk`, `Results`, `ROS 2`), and ends with `View` and `Help`. Every menu is a dropdown. Once one menu is open, hovering over another opens it, and <kbd>←</kbd> <kbd>→</kbd> move between them.
- **The play controls** are at the top centre. They have the scenario picker, restart, play and pause, a single step, the speed (0.25× to 8×), the speech sound button, the simulation clock and the status chips (`Running`, `Paused`, `Ended`, `ROS 2`).
- **The camera switcher** is at the bottom left (top left on phones). It switches between Orbit, Top, Follow (a chase camera) and POV (the eye view of a robot or a person).
- **The inspector** at the bottom right shows the selected robot or person. Click its header to expand or collapse the details.

## Windows

Every editor opens as a floating window from the first item of its menu, for example `World → World editor`. The rest of each menu has shortcuts into that editor, such as play and restart, places and lighting, adding a group or a robot, copying results or connecting to ROS. A line under the menu name shows that its window is open.

- Choosing the editor item again, clicking the empty view or pressing <kbd>Esc</kbd> closes the window.
- <kbd>Space</kbd> always plays or pauses, even right after you have clicked a menu or a button.
- The **pin** button keeps a window open while you work in other windows. Dragging a window by its title bar moves it and also pins it there.
- <kbd>E</kbd> hides every open window, and pressing it again brings them back.
- Several pinned windows can be open together, for example People and Script while you tune an interaction.

## Selecting and inspecting

Click a robot or a person in the view to select it. A yellow ring marks the selection.

- **For a robot**, the inspector shows its state (Moving, Waiting, Too close, Arrived, Talking) and a proxemics gauge with Hall's zones. The intimate zone is under 0.45 m, and the personal zone is under 1.2 m. When you expand the inspector, it also shows the speed, the minimum gap so far, the time inside each zone, body contacts, the time frozen, the goals reached, the conversations and the path length. Its buttons let you talk to the nearest person, end a conversation, or type lines as the robot.
- **For a person**, the inspector shows their speed, their preferred speed, their awareness of robots, whether they are on their phone, whether they are looking at a robot, and how they answer robots. "See through their eyes" switches to their POV. Further buttons call a robot over, answer a robot that asks (Accept or Decline), end a conversation, or type lines as this person.
- A violet line under the name shows that a conversation is in progress. It gives the phase of the conversation, the partner, and the line of the dialogue that is being spoken.

## Cameras

| Camera | Key | What it does |
|---|---|---|
| Orbit | <kbd>1</kbd> | Drag to rotate, right-drag or use two fingers to pan, and use the wheel to zoom. |
| Top | <kbd>2</kbd> | It shows a top-down view of the whole world. |
| Follow | <kbd>3</kbd> | It is a chase camera behind the selected robot. Indoors, it comes closer and lower when a wall, a door frame, a glass wall or tall furniture is behind the robot, so that it never passes through them. In an elevator car, it moves to the top corner of the car farthest from the robot and rides with it. |
| POV | <kbd>4</kbd> | It looks through the selected robot's camera, with its mount and field of view (see [Sensors](sensors.md#looking-through-a-camera)). A robot without a camera is seen from a fixed eye height, and a selected person is seen through their own eyes. |

`View → Frame the whole world` resets the orbit camera.

In the orbit and top views, indoor walls are cut down to about 1.15 m so that you can see into the rooms. However, this happens only while the camera is above the ceiling. When you bring the camera down into a room (by scrolling in, or by using the person or robot views), the walls and the glass reach the ceiling again.

![The POV camera showing what the robot sees in the Frontal approach scenario](../ros2_ws/src/cohuro_bridge/web/docs/img/pov.jpg "The POV camera shows the robot's view in the Frontal approach scenario, with a person walking towards it down a 3 m corridor")

## View menu

The View menu holds the camera modes, the overlays and the render settings. From top to bottom, it has the following items.

- **Camera** has the four cameras above, and **Frame the whole world**.
- **Floor** appears in worlds with [several floors](worlds.md#several-floors-stairs-and-elevators). It shows all floors, or one floor with the floors below it, so that you can look into a lower floor from above. <kbd>PageUp</kbd> and <kbd>PageDown</kbd> step through the floors. Clicks on the floor (to place people, robots, goals or obstacles) go to the floor that is shown.
- **Doors and elevators…** appears in worlds that have them. It opens a window that lists every door and every elevator.
  - Each door has its state and buttons to close it, to part-open it or to open it wide. A % field sets its exact opening.
  - The **Hold** button makes the nearest free person open the door and hold it for the nearest robot. The person keeps the door as far open as it already is, or opens it wide if it is shut. **Let go** ends the hold, and changing the opening while the door is held moves the holder with it.
  - Each elevator has its state and buttons to call it to a floor and to open or close its doors.
  - A click on a door in the view also opens or closes it.
- **Overlays** draws extra information over the view. It can show each person's personal space as a teal ellipse, which turns orange or red when a robot intrudes. It can also show the robots' plans and goals, groups and queues, and conversation links (a dashed line on the floor between a robot and the person it talks with). Further overlays are the spawn and goal regions of the group or robot being edited, robot trails, name labels and sensor rays. The sensor rays show what each robot's lidars and cameras see, and they are off by default (see [Sensors](sensors.md#seeing-what-they-measure)).
- **Camera images (colour and depth)** opens a window with what a robot's cameras publish (see [Camera images](sensors.md#camera-images)).
- **Render quality** has three levels. Low turns off ambient occlusion and bloom, and it suits laptops and phones. Medium is the default. High adds 4K shadows and more ambient occlusion samples. Under the choices, the menu shows the frame rate and the GPU that the browser draws with (see [Rendering speed](rendering.md)).
- **Inspector panel** shows or hides the inspector. **Hide or restore windows** does the same as <kbd>E</kbd>.

![The overlays in the Top camera](../ros2_ws/src/cohuro_bridge/web/docs/img/overlays.jpg "The Top camera with overlays shows each person's personal space (teal), a conversation circle (orange ring), the selected robot (yellow ring) and its planned path to its goal (dashed cyan)")

## Keyboard shortcuts

| Key | Action |
|---|---|
| <kbd>Space</kbd> | Play or pause |
| <kbd>R</kbd> | Restart the scenario with the same seed |
| <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> <kbd>4</kbd> | Orbit, top, follow and POV camera |
| <kbd>T</kbd> | Talk window |
| <kbd>M</kbd> | Speech sound on or off |
| <kbd>E</kbd> | Hide or restore the windows |
| <kbd>PageUp</kbd> / <kbd>PageDown</kbd> | Show the floor above or below (in worlds with several floors) |
| <kbd>Esc</kbd> | Cancel the active tool, or close the unpinned windows |
| <kbd>Enter</kbd> / double-click | Finish drawing waypoints |
| <kbd>Ctrl</kbd>/<kbd>Cmd</kbd> + <kbd>S</kbd> | Save the scenario file |
| <kbd>F1</kbd> | Documentation |
| <kbd>←</kbd> <kbd>→</kbd> | Move to the menu on the left or right while a menu is open |

`Help → Keyboard shortcuts` shows the same list in the page.
