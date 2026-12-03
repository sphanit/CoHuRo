# Robots

The **Robots** window lists the robots in the scenario. To add a robot, use `+ Add robot` and click the floor, or use `Add to scenario` on a body in **Robot bodies**.

## Bodies

The simulator has the following built-in bodies.

| Body | Footprint radius | Default max speed |
|---|---|---|
| Delivery rover | 0.38 m | 1.0 m/s |
| Service robot | 0.32 m | 1.0 m/s |
| Mobile base | 0.22 m | 0.8 m/s |
| Humanoid | 0.28 m | 1.1 m/s |

Any URDF robot can also be added as a body (see [URDF robots](urdf-robots.md)). The body sets the looks, the footprint and the default speed. However, the motion is always that of a differential-drive unicycle with acceleration limits.

## Planners

At every simulation step, each robot goes through the same five steps, as shown below. Only step 4, the local planner, changes with the planner you choose.

![How a robot moves, every simulation step](../ros2_ws/src/cohuro_bridge/web/docs/img/robot-pipeline.svg "From task to motion, the robot goes from its goal to a global A* path, a lookahead point, the local planner and the drive")

| Planner | Behaviour |
|---|---|
| `dwa_social` | This dynamic window approach scores trajectories against the predicted motion of people. It uses an asymmetric personal-space cost, which is larger in front of fast walkers and on their right, so that the robot keeps right. It avoids conversation circles and keeps clear of walls. |
| `social_force` | The robot is a social-force agent. It is pulled along its path and pushed away from people (where they are now and where they will be in 0.8 s), other robots and walls. The pushes are tuned for robots of about 1 m/s and scaled down for slower ones, so that a slow robot isn't turned away from every doorway. |
| `stop_wait` | The robot follows the path and stops whenever someone is within the comfort distance in front of it. |
| `naive` | The robot follows the path and ignores people. It serves as a baseline. |
| `external` | The robot is driven by `/cmd_vel` from ROS 2 (Nav2 or your own node). It stops if the commands are older than 0.5 s of simulation time. |

Every planner except `naive` follows an A* global path, which treats standing people, conversation circles, queues and parked robots as temporary obstacles. The path is planned again every 2.5 s, and also after 3 s without moving. A robot on `dwa_social` or `social_force` can still be stuck after that (about 6 s), for example when it faces someone in a doorway who is waiting for it, or when it is pressed into a corner. In this case, it backs off for 1.5 s to let the other one pass, unless someone is right behind it.

![Proxemic zones and the social DWA planner](../ros2_ws/src/cohuro_bridge/web/docs/img/social-dwa.svg "On the left are the proxemic zones that the metrics use. On the right, social DWA rolls out candidate motions and drives the cheapest one that keeps out of people's way")

> [!TIP]
> All planners share the same drive step and acceleration limits, so that a batch comparison in [Results](results.md) compares only how they decide. The planner code is in `Sim._plan()` in `web/js/sim.js`.

## Tasks

| Task | Behaviour | Settings |
|---|---|---|
| `goto` | The robot drives to `goal`. | `then` is `stop` (the default, which ends the trial when every robot has arrived), `return` (the robot shuttles between start and goal) or `random` (the robot picks a new random goal). |
| `patrol` | The robot loops over its `waypoints`. | Draw the waypoints with the tool. |
| `random` | The robot roams between random goals. | `area` (optional) |
| `follow` | The robot follows a person at `followDist` (1.3 m) and matches their speed. | `target` is the person's id, for example `lead-1`. |
| `guide` | The robot leads a person to `goal`. It slows down when the person is more than 2.6 m behind, and it waits when they are more than 4 m behind. | `target` |
| `idle` | The robot stays where it is. | |

A goal on another floor is reached by the stairs (the humanoid) or by an elevator (robots on wheels), as explained below.

## Robots and elevators

In a world with [several floors](worlds.md#several-floors-stairs-and-elevators), only the humanoid body or a robot with `"stairs": true` climbs stairs. Robots on wheels plan on a map in which the flights are blocked. When their goal is on another floor, they take an elevator that serves both floors in the following steps.

1. The robot drives to the landing in front of the elevator doors and waits there.
2. It drives in once the car stands at its floor with the doors open.
3. It waits in the car until the car is sent to the goal's floor, and rides with it.
4. It gets out and goes on.

The scenario decides who presses the buttons, using the robot's `autoLift`.

| `autoLift` | The robot |
|---|---|
| `false` (default) | The robot presses nothing, and something else calls the car and sends it. This can be a [script event](scenario-files.md#events) (for example the `waitingLift` trigger with a `lift` action), `/sim/control` from ROS, or the View → Doors and elevators window. |
| `true` | The robot calls the car and sends it to its goal's floor itself, as a robot connected to the building's elevator system would do. |
| `"ask"` | The robot asks the people around it out loud. While it waits at the landing, it asks someone to call the elevator, and in the car it asks someone to press its floor. The nearest person walking about within 6 m answers ("Sure, I will get it for you."), walks to the buttons beside the doors and calls the car. Once the robot is inside, the person sends the car to the robot's floor, and the robot thanks them. If nobody is around, the robot asks again every 15 s and as soon as someone comes within range. |

With `"ask"`, the field `liftHelp` changes how the robot asks, for example `{ "range": 6, "every": 15, "ask": "…", "send": "…", "reply": "…", "thanks": "…" }`. It holds the distance in metres, the seconds between requests, and the lines that the robot and its helper say. [People](people.md#other-floors-stairs-and-elevators) describes who can help.

A robot whose way goes through a closed door, or through a door that is too little open for it, drives up to the door and waits there until it opens enough. People can be scripted to hold such a door open (see [Robots at closed doors](worlds.md#obstacles) and [People holding doors](worlds.md#people-holding-doors)).

Without an elevator that serves both floors, the robot waits. The time spent waiting for an elevator doesn't count as frozen in the [metrics](results.md#metrics). The [INRIA scenario](worlds.md#the-inria-world) uses `"ask"`.

## Tuning

- **Max speed**, **comfort distance** and **social weight** are set in the robot card. The comfort distance is the personal-space radius used by the social planners. The social weight sets how strongly people's space counts against reaching the goal quickly.
- The **start** pose (x, z and the yaw in degrees) and the **goal** can be picked in the view.
- Some settings exist only in the scenario file. These are `maxAccel` (0.8 m/s²), `maxTurn` (1.6 rad/s), `radius` (which overrides the footprint), `stairs` (whether the robot climbs stairs), and `autoLift` and `liftHelp` for elevators (see above). [Fields of `robots[]`](scenario-files.md#fields-of-robots) describes them.

The robot card also has the robot's [Sensors](sensors.md#editing-sensors), its [conversation settings](conversations.md#conversation-settings-in-the-editors), `Chase cam` and `Delete robot`.
