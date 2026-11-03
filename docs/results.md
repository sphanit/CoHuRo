# Results and metrics

`Results` shows live metrics for the current run, a table of every finished trial, and batch comparisons of planners. Every robot gets one row. The same metrics are published on `/sim/metrics` when ROS is connected.

## Metrics

| Metric | Definition |
|---|---|
| Goal | 1 if the robot reached its (first) goal, within 0.3 m (0.35 m for a robot driven from ROS). Only for the `goto` and `guide` tasks; empty for the others. |
| Time (s) | Time to the first goal |
| Min gap (m) | Smallest body-to-body distance to any person during the run |
| < 1.2 m (s) | Time with someone inside the personal zone |
| < 0.45 m (s) | Time with someone inside the intimate zone |
| Contacts | Number of distinct body contacts with people |
| Frozen (s) | Time standing still while it still had somewhere to go (the freezing robot problem). Talking to someone, waiting for an elevator and waiting at a closed door don't count. |
| In group (s) | Time inside a conversation circle |
| Path (m) | Distance travelled |
| Avg speed | Mean speed over the run |
| Talks | Conversations that got as far as talking. The JSON and CSV also have `talk_s` (time spent in conversations, from asking to the end), `asked` (conversations the robot started) and `declined` |

While a robot is in a conversation, the person it talks with does not count for min gap or the proxemic zones, and standing still to talk does not count as frozen. A trial does not end while a conversation is going on.

## Batch comparison

`Run batch` runs the current scenario without rendering, once per seed and planner, and reports mean ± standard deviation for each planner. Choose the number of seeds per planner (default 5) and the planners (Social DWA and Stop and wait are ticked at first; `external` is never offered, since nothing drives it). Every robot in the scenario gets the planner being tested. The seeds are the scenario's seed, then +101, +202 and so on, so a batch is reproducible too. Scenarios without a duration run for 60 s. Every run is also added to the trials table.

## Exports

- `Copy trajectories (CSV)` gives `t, kind, id, x, z, yaw, speed, level` at 10 Hz for every robot and person, in editor coordinates (`level`: the floor).
- `Copy metrics (JSON)` gives this run's rows, with the field names used on `/sim/metrics`: `success`, `time_to_goal_s`, `goals`, `path_m`, `avg_speed`, `min_gap_m`, `intimate_s`, `personal_s`, `collisions`, `group_intrusion_s`, `freeze_s`, `interactions`, `talk_s`, `asked`, `declined`.
- `Copy trials (CSV)` gives the trials table.

All three are also in the `Results` menu, and the first two in `File`.
