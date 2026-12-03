<img src="../ros2_ws/src/cohuro_bridge/web/assets/logo.svg" alt="CoHuRo logo" width="72" align="right">

# CoHuRo documentation

CoHuRo is a browser-based simulator for humans and robots that share the same space. It is made for studying human-robot interaction during navigation, and it simulates the following.

- **People** walk, queue, chat, sit and climb stairs, and a social force model drives them.
- **Robots** use built-in social navigation planners, or they are driven by your own controller or by Nav2 through ROS 2.
- **Conversations** between robots and people are scripted with text to speech or driven from ROS.
- **Worlds** come from built-in places, from your own floor plans with several floors, or from imported 3D scans.
- **Sensors** (2D and 3D lidars, RGB and RGB-D cameras) and **social navigation metrics** measure what happens.

![The Busy plaza scenario with pedestrians, a conversation circle and two robots](../ros2_ws/src/cohuro_bridge/web/docs/img/hero.jpg "The Busy plaza scenario with pedestrians, a conversation circle and two robots that use different planners")

<p align="center">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/office.jpg" alt="Open-plan office with people working seated at their desks" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/station.jpg" alt="Station concourse with travellers, benches and a delivery robot" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/talk.jpg" alt="A robot and a visitor in conversation, with a speech bubble" width="32%">
</p>

The guide has five parts. The first two parts show how to run and watch scenarios, and the third shows how to build your own. The last two parts are useful when you connect ROS 2 or change the code.

## 🚀 Start here

- [Getting started](getting-started.md) explains how to run the simulator with or without ROS 2. It gives a first tour, shows how the page and ROS 2 connect, and defines the terms used in this guide.

## 🖥️ Using the simulator

- [The interface](interface.md) describes the menus, the windows, selecting and inspecting, the cameras, the View menu and the keyboard shortcuts.
- [Running scenarios](scenarios.md) presents the built-in experiments and the settings that every scenario has.
- [Results and metrics](results.md) explains what is measured, how to compare planners in batches, and how to export the results.

## 🧩 Building scenarios

- [People](people.md) covers groups, their tasks and settings, regions, and how people move.
- [Robots](robots.md) covers robot bodies, planners, tasks and tuning.
- [Sensors](sensors.md) covers 2D and 3D lidars and RGB and RGB-D cameras. It explains how they are found in URDFs, edited, simulated and published.
- [Conversations and speech](conversations.md) explains how robots and people talk, and covers dialogues, text to speech and their ROS topics.
- [Worlds](worlds.md) covers built-in places, obstacles and doors, your own floor plans (`walk`), several floors with stairs and elevators, and imported meshes.
- [Scenario files](scenario-files.md) describes the JSON format field by field, together with the scripted events.

## 🔌 Robots and ROS 2

- [URDF robots](urdf-robots.md) shows how to import any robot described in URDF, either in the page, into the library or from ROS.
- [ROS 2](ros2.md) covers the bridge, Nav2, topics and frames, and switching trials while ROS is connected.

## 🛠️ Going further

- [Characters and animation](characters.md) explains the people's bodies, how they move and look, and how to add your own characters.
- [Rendering speed](rendering.md) covers the frame rate, the GPU, and what to do when the page is slow.
- [Extending the code](extending.md) shows where things are in the code and how to add planners, tasks, obstacles and places. It also explains how to run the simulator headless.
- [Tools reference](tools.md) lists every script, ROS node and launch file together with its options.
- [Troubleshooting](troubleshooting.md) lists common problems and their fixes.

> [!TIP]
> Are you looking for one field of a scenario file, such as `walk`, `autoLift` or `delay`? [Scenario files](scenario-files.md) lists every field and links to the pages that explain it. The search box in the sidebar of the in-app documentation searches every page.
