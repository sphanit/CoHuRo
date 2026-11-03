# Robots

The **Robots** window lists the robots in the scenario. Add one with `+ Add robot` and click the floor, or use `Add to scenario` on a body in **Robot bodies**.

## Bodies

Built-in bodies:

| Body | Footprint radius | Default max speed |
|---|---|---|
| Delivery rover | 0.38 m | 1.0 m/s |
| Service robot | 0.32 m | 1.0 m/s |
| Mobile base | 0.22 m | 0.8 m/s |
| Humanoid | 0.28 m | 1.1 m/s |

Any URDF robot can be added as a body too (see [URDF robots](urdf-robots.md)). Bodies affect looks, footprint and default speed. Motion is always a differential-drive unicycle with acceleration limits.

## Planners

Every simulation step, each robot goes through the same five steps. Only step 4, the local planner, changes with the planner you choose:

![How a robot moves, every simulation step](../ros2_ws/src/cohuro_bridge/web/docs/img/robot-pipeline.svg "From task to motion: goal, global A* path, lookahead point, local planner, drive")

| Planner | Behaviour |
|---|---|
| `dwa_social` | Dynamic window approach that scores trajectories against predicted people, using an asymmetric personal-space cost (larger in front of fast walkers, larger on their right, so it keeps right). It avoids conversation circles and keeps clear of walls. |
| `social_force` | The robot is a social-force agent: pulled along its path, pushed away from people (where they are now and where they will be in 0.8 s), other robots and walls. The pushes are tuned for robots of about 1 m/s and scaled down for slower ones, so a slow robot isn't turned away from every doorway. |
| `stop_wait` | Follows the path and stops whenever someone is within the comfort distance in front |
| `naive` | Pure path following, ignoring people. A baseline. |
| `external` | Driven by `/cmd_vel` from ROS 2 (Nav2 or your node). Stops if commands are older than 0.5 s of sim time. |

Every planner except `naive` follows an A* global path that treats standing people, conversation circles, queues and parked robots as temporary obstacles. The path is planned again every 2.5 s, and after 3 s without moving. A robot on `dwa_social` or `social_force` that is still stuck after that (about 6 s), for example face to face with someone in a doorway who is waiting for it, or pressed into a corner, backs off for 1.5 s, unless someone is right behind it, to let the other one pass.

![Proxemic zones and the social DWA planner](../ros2_ws/src/cohuro_bridge/web/docs/img/social-dwa.svg "Left: the proxemic zones the metrics use. Right: social DWA rolls out candidate motions and drives the cheapest one that keeps out of people's way")

> [!TIP]
> All planners share the same drive step and acceleration limits, so a batch comparison in [Results](results.md) compares only how they decide. The planner code is in `Sim._plan()` in `web/js/sim.js`.

## Tasks

| Task | Behaviour | Settings |
|---|---|---|
| `goto` | Drive to `goal` | `then`: `stop` (default; ends the trial when every robot has arrived), `return` (shuttle between start and goal), `random` (new random goal) |
| `patrol` | Loop over `waypoints` | Draw them with the tool |
| `random` | Roam random goals | `area` (optional) |
| `follow` | Follow a person at `followDist` (1.3 m), matching their speed | `target` (person id, e.g. `lead-1`) |
| `guide` | Lead a person to `goal`: slow down when they are more than 2.6 m behind, wait when more than 4 m | `target` |
| `idle` | Stay put | |

A goal on another floor is reached by the stairs (the humanoid) or by elevator (robots on wheels), below.

## Robots and elevators

In a world with [several floors](worlds.md#several-floors-stairs-and-elevators), only the humanoid body, or a robot with `"stairs": true`, climbs stairs. Robots on wheels plan on a map where the flights are blocked. When their goal is on another floor, they take an elevator that serves both floors:

1. drive to the landing in front of its doors and wait there;
2. drive in once the car stands at their floor with its doors open;
3. wait in the car until it is sent to the goal's floor, and ride;
4. get out and go on.

Who presses the buttons is up to the scenario, with the robot's `autoLift`:

| `autoLift` | The robot |
|---|---|
| `false` (default) | Presses nothing. Someone else calls the car and sends it: a [script event](scenario-files.md#events) (for example the `waitingLift` trigger with a `lift` action), `/sim/control` from ROS, or the View → Doors and elevators window. |
| `true` | Calls the car and sends it to its goal's floor itself, as a robot connected to the building's elevator system would. |
| `"ask"` | Asks the people around it, out loud. Waiting at the landing it asks someone to call the elevator, in the car to press its floor. The nearest person walking about within 6 m answers ("Sure, I will get it for you."), walks to the buttons beside the doors, calls the car, and once the robot is in, sends it to the robot's floor; the robot thanks them. With nobody around it asks again every 15 s, and as soon as someone comes within range. |

With `"ask"`, `liftHelp` changes how it asks: `{ "range": 6, "every": 15, "ask": "…", "send": "…", "reply": "…", "thanks": "…" }` (the distance in metres, the seconds between requests, and the lines the robot and its helper say). Who can help is described in [People](people.md#other-floors-stairs-and-elevators).

A robot whose way is through a closed door, or one too little open for it, drives up to the door and waits there until it opens enough; people can be scripted to hold it open (see [Robots at closed doors](worlds.md#obstacles) and [People holding doors](worlds.md#people-holding-doors)).

Without an elevator that serves both floors, the robot waits. Time spent waiting for an elevator doesn't count as frozen in the [metrics](results.md#metrics). The [INRIA scenario](worlds.md#the-inria-world) uses `"ask"`.

## Tuning

- **Max speed**, **comfort distance** (the personal-space radius used by the social planners) and **social weight** (how strongly people's space counts against reaching the goal quickly).
- **Start** pose (x, z, yaw in degrees) and **goal** can be picked in the view.
- In the scenario file only: `maxAccel` (0.8 m/s²) and `maxTurn` (1.6 rad/s), `radius` (footprint override), `stairs` (whether it climbs stairs), and `autoLift` and `liftHelp` (elevators, above). See [Fields of `robots[]`](scenario-files.md#fields-of-robots).

The robot card also has its [Sensors](sensors.md#editing-sensors), its [conversation settings](conversations.md#conversation-settings-in-the-editors), `Chase cam` and `Delete robot`.
