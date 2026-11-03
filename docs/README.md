<img src="../ros2_ws/src/cohuro_bridge/web/assets/logo.svg" alt="CoHuRo logo" width="72" align="right">

# CoHuRo documentation

CoHuRo is a browser-based simulator for humans and robots sharing space, for human–robot interaction during navigation:

- **people** walking, queuing, chatting, sitting and climbing stairs, driven by a social force model;
- **robots** with built-in social navigation planners, or driven by your own controller or Nav2 through ROS 2;
- **conversations** between robots and people, scripted with text to speech or driven from ROS;
- **worlds** from built-in places, your own floor plans with several floors, or imported 3D scans;
- **sensors** (2D and 3D lidars, RGB and RGB-D cameras) and **social navigation metrics**.

![The Busy plaza scenario: pedestrians, a conversation circle and two robots](../ros2_ws/src/cohuro_bridge/web/docs/img/hero.jpg "The Busy plaza scenario: pedestrians, a conversation circle and two robots with different planners")

<p align="center">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/office.jpg" alt="Open-plan office: people working seated at their desks" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/station.jpg" alt="Station concourse: travellers, benches and a delivery robot" width="32%">
<img src="../ros2_ws/src/cohuro_bridge/web/docs/img/talk.jpg" alt="A robot and a visitor in conversation, with a speech bubble" width="32%">
</p>

The guide is in five parts. Read the first two to run and watch scenarios, the third to build your own, and the last two when you connect ROS 2 or change the code.

## 🚀 Start here

- [Getting started](getting-started.md): run it with or without ROS 2, a first tour, how the page and ROS 2 connect, and the terms used in this guide.

## 🖥️ Using the simulator

- [The interface](interface.md): menus, windows, selecting and inspecting, cameras, the View menu and keyboard shortcuts.
- [Running scenarios](scenarios.md): the built-in experiments and the settings every scenario has.
- [Results and metrics](results.md): what is measured, batch comparisons of planners, and exports.

## 🧩 Building scenarios

- [People](people.md): groups, their tasks and settings, regions, and how people move.
- [Robots](robots.md): bodies, planners, tasks and tuning.
- [Sensors](sensors.md): 2D and 3D lidars, RGB and RGB-D cameras, found in URDFs, edited, simulated and published.
- [Conversations and speech](conversations.md): robots and people talking, dialogues, text to speech, and their ROS topics.
- [Worlds](worlds.md): built-in places, obstacles and doors, your own floor plans (`walk`), several floors with stairs and elevators, imported meshes.
- [Scenario files](scenario-files.md): the JSON format, field by field, and scripted events.

## 🔌 Robots and ROS 2

- [URDF robots](urdf-robots.md): import any robot described in URDF, in the page, into the library or from ROS.
- [ROS 2](ros2.md): the bridge, Nav2, topics and frames, and switching trials while connected.

## 🛠️ Going further

- [Characters and animation](characters.md): the people's bodies, how they move and look, and adding your own characters.
- [Rendering speed](rendering.md): frame rate, the GPU, and what to do when it is slow.
- [Extending the code](extending.md): where things are, adding planners, tasks, obstacles and places, running headless.
- [Tools reference](tools.md): every script, ROS node and launch file, with its options.
- [Troubleshooting](troubleshooting.md): common problems and their fixes.

> [!TIP]
> Looking for one field of a scenario file, such as `walk`, `autoLift` or `delay`? [Scenario files](scenario-files.md) lists every one, with links to the pages that explain them. The search box in the sidebar of the in-app documentation searches every page.
