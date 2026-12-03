# Results and metrics

`Results` shows live metrics for the current run, a table of every finished trial, and batch comparisons of planners. Each robot gets one row. When ROS is connected, the same metrics are also published on `/sim/metrics`.

## Metrics

| Metric | Definition |
|---|---|
| Goal | It is 1 if the robot reached its first goal within 0.3 m (0.35 m for a robot driven from ROS). It is computed only for the `goto` and `guide` tasks and stays empty for the others. |
| Time (s) | Time taken to reach the first goal |
| Min gap (m) | Smallest body-to-body distance to any person during the run |
| < 1.2 m (s) | Time during which someone is inside the personal zone |
| < 0.45 m (s) | Time during which someone is inside the intimate zone |
| Contacts | Number of distinct body contacts with people |
| Frozen (s) | Time the robot stood still while it still had somewhere to go (the freezing robot problem). Talking to someone, waiting for an elevator and waiting at a closed door don't count. |
| In group (s) | Time spent inside a conversation circle |
| Path (m) | Distance travelled |
| Avg speed | Mean speed over the run |
| Talks | Number of conversations that got as far as talking. The JSON and CSV exports also have `talk_s` (the time spent in conversations, from asking to the end), `asked` (the conversations the robot started) and `declined`. |

While a robot is in a conversation, the person it talks with is not counted for the minimum gap or for the proxemic zones. Similarly, standing still to talk is not counted as frozen. Further, a trial does not end while a conversation is going on.

## Batch comparison

`Run batch` runs the current scenario without rendering, once for every seed and planner, and reports the mean ± standard deviation of each planner. You choose the number of seeds per planner (5 by default) and the planners to compare. Social DWA and Stop and wait are ticked at first, and `external` is never offered because nothing would drive it. Every robot in the scenario gets the planner that is being tested. The seeds are the scenario's own seed followed by +101, +202 and so on, so that a batch is also reproducible. Scenarios without a duration run for 60 s, and every run is also added to the trials table.

## Exports

- `Copy trajectories (CSV)` gives `t, kind, id, x, z, yaw, speed, level` at 10 Hz for every robot and person, in editor coordinates. The column `level` is the floor.
- `Copy metrics (JSON)` gives the rows of this run with the field names used on `/sim/metrics`. These are `success`, `time_to_goal_s`, `goals`, `path_m`, `avg_speed`, `min_gap_m`, `intimate_s`, `personal_s`, `collisions`, `group_intrusion_s`, `freeze_s`, `interactions`, `talk_s`, `asked` and `declined`.
- `Copy trials (CSV)` gives the trials table.

All three exports are also in the `Results` menu, and the first two are in `File` as well.
