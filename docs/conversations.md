# Conversations and speech

Robots and people can stop and talk to each other: standing, or with the person staying seated. Either one can start. A person a robot asks can say yes or no. What anyone says appears in a speech bubble above them and plays through the computer's speakers. Conversations can be fully scripted (dialogues spoken with text to speech), fully driven from ROS (your dialogue system sends the text and audio), typed in the page, or any mix of these.

![A robot and a visitor talking in the plaza](../ros2_ws/src/cohuro_bridge/web/docs/img/talk.jpg "Conversations: info robot in a plaza. The robot answers a visitor; its line is shown above it and spoken with text to speech")

## How a conversation goes

![Phases of a conversation](../ros2_ws/src/cohuro_bridge/web/docs/img/conversation.svg "The phases of a conversation, and the events published on /interaction/state")

| Phase (event) | What happens |
|---|---|
| Robot approaching (`approach`) | A robot that asks from further away than `callDist` (4 m between bodies) first drives towards the person. The person carries on and has not noticed it yet. |
| Asking (`asking`) | The robot stops and turns to the person, and says its opening line if its dialogue starts with the robot. The person stops, looks at the robot and decides (see [Answering](#answering)). A line the robot says now from ROS or the Talk window is its question too: the person hears it out before deciding. |
| Declining (after `declined`) | The person shakes their head, says their `decline` line if they have one, and carries on. |
| Coming together (`joining`) | One of them walks up to the other, to `talkGap` (0.8 m between bodies). |
| Talking (`talking`) | They face each other. Whoever is speaking uses the talking animation, standing or seated, and people listening to the robot nod now and then. The dialogue runs one line at a time. |
| Ended (`ended`) | Both go back to what they were doing. For `cooldown` (30 s) the person neither starts a conversation by themselves nor is chosen by one that starts by itself. |

Every phase change is also published on `/interaction/state`, with a few more events (`started`, `accepted`, `declined`, `error`). See [Conversation events](#conversation-events).

Who walks up to whom:

- A person who is **sitting**, standing in a **conversation circle** or **queuing** stays where they are, and the robot comes to them. It picks a spot in front of them if there is room (beside them at a desk).
- Otherwise the one who started walks up: the robot when it asked, the person when they called the robot over. The robot stops and waits for them.
- A robot on the **External (ROS 2 cmd_vel)** planner is driven by your controller, so the simulator never moves it. A person who can walk goes to it. For a seated person, your controller has to bring the robot within talking distance; the conversation waits up to `joinTimeout` (45 s) and then fails.
- A person who calls a robot over without walking to it (sitting, in a circle or in a queue) raises a hand and waves until it arrives.

A robot that moves on before they talk ends the conversation (`aborted`), so its person cannot answer a later request or walk after it:

- **It leaves the room it asked in** (see [Who answers a robot](people.md#who-answers-a-robot)) for 2 s: it is neither inside that room nor within 2.5 m of one of its doors, on either side. Turning round at the door does not count.
- **They end up more than 3 m further apart** than the closest they have been (`callDist` at least) for 2 s, whoever moved.
- **It is asked to start another conversation** from ROS or the Talk window: its current one ends first (`ended`, `reason`: `r1 started another conversation`).

Neither distance rule applies while the simulator itself drives the robot to the person (a robot on a built-in planner approaching, or walking up to someone seated). A robot on a built-in planner stands still during a conversation: a goal it is sent then is kept and taken up once the conversation ends. A task planner that gives up on a request ends the conversation with `/interaction/end`.

While they talk, the robot's light turns violet and pulses with its voice, a dashed violet line on the floor joins the two (`View → Conversation links`), and both get name labels.

## Starting a conversation

- **Talk window** (`Talk` menu, or `T`): choose the robot (or the nearest free one), the person (a specific person, the nearest free person, or the nearest in a group), who starts, how the person answers and, optionally, a dialogue. Then click `Start`. The inspector also has `Talk to the nearest person` for a robot and `Call a robot over` for a person.
- **Script events**: the `interact` action, with any trigger. For example, the robot asks whoever comes within 2 m:

  ```json
  { "when": { "robot": "r1", "humanWithin": 2 }, "do": "interact", "robot": "r1", "human": "nearest",
    "dialogue": ["R: Hello! Can I help you?", "H: No thanks, just looking."] }
  ```

  `human` is a person's id or `"nearest"` (the nearest free person in the robot's room, see [Who answers a robot](people.md#who-answers-a-robot)); `group` picks the nearest free member of a group instead. `"initiator": "human"` makes the person start. The event can also carry `respond`, `accept`, `decline` and the timing fields below.

- **By themselves**: give a person group or a robot an `interaction.initiate` chance. Each time a person and a robot come within `range` (3 m between bodies) of each other counts as one encounter, and the chance is drawn once per encounter. The draws use their own random stream from the scenario seed, so the same seed replays the same conversations, and conversation settings never change anything else in a run.
- **From ROS**: publish on `/interaction/start` (see [Speech and conversation topics](#speech-and-conversation-topics)).

A robot or person can be in one conversation at a time.

## Answering

How a person answers a robot that asks is the `respond` setting of their group, or of the conversation itself:

| `respond` | The person |
|---|---|
| `random` (default) | Agrees with chance `accept` (0.75), after a short pause to think. Drawn from the scenario seed. |
| `ros` | Waits for an answer from `/interaction/response`, or from the `Accept` / `Decline` buttons in the Talk window or the inspector. Without an answer within `responseTimeout` (20 s), they decline. |
| `accept`, `decline` | Always agrees, or always declines. |

An answer can arrive early, while the robot is still approaching; it counts once the robot asks.

## Dialogues

A dialogue is a list of turns, one per line:

```text
R: Hello! Can I help you find something?
H: Yes, where is the museum?
R: Walk straight ahead and turn right after the fountain.
H: [wait 15]
R: Enjoy your visit.
```

- `R:` is the robot and `H:` the person (`Robot:`, `Human:`, `P:` and `Person:` work too, in any case). Lines without one of these are skipped. Scripted lines are spoken with text to speech.
- `[wait 15]` waits up to 15 s for that side to say something from ROS or the Talk window, then carries on. This mixes a script with a live party, for example a scripted visitor talking to a robot whose answers come from your dialogue system.
- Each line starts `turnGap` (0.4 s) after the previous one has finished playing. In JSON a line can also be an object, `{ "who": "robot", "text": "...", "pause": 1.5 }`, with its own pause after it.
- A line the one who starts has first is their opening line: the robot says it as it asks, and the person as they call the robot over.

Which dialogue a conversation uses:

1. Its own: from the `interact` event, the Talk window or `/interaction/start`.
2. Otherwise the robot's (`robots[].interaction.dialogue`) when the robot starts, and the person's group's (`humans[].interaction.dialogue`) when the person starts. Each falls back to the other.
3. A list of several dialogues (a list of lists) gives alternatives. They are used in a shuffled rotation, so none comes round again until all have been used, and never the same one twice in a row. Lists of `decline` lines rotate the same way. The order comes from the scenario seed for scripted and random-start conversations, so runs replay. For conversations started in the page or from ROS it is random, so repeated tests hear different dialogues.

   Give every group that may talk its own dialogues. A group without any falls back to the robot's dialogue, which is written for the robot's side of a conversation.

Without any dialogue the conversation is **free**: lines come from the Talk window or ROS. It ends after `timeout` seconds (30) in which nobody says anything (`0` = never), or when you end it.

## Speech: text, audio and text to speech

| Where a line comes from | Shown above the speaker | Audio | Sent to ROS |
|---|---|---|---|
| Scripted dialogue, `say` events | yes | text to speech | the speaker's `audio` (WAV) and `audio_text`, `/sim/speech` |
| Typed in the Talk window | yes | none: typed lines are never spoken | the speaker's `audio_text`, `/sim/speech` |
| A robot's or person's `audio_text` / `audio` topic | yes | the audio you send, if any | `/sim/speech` |

**Text to speech** for scripted lines comes from, in order:

1. The ROS bridge, when the page is connected to it. It uses Piper if it is set up, else `espeak-ng`, `espeak`, `pico2wave` or `festival` (parameter `tts_engine`, default `auto`), and also publishes the audio on the speaker's `audio` topic, so your robot software hears scripted people as audio as well as text.
2. `serve.py`, without ROS, with the same engines.
3. The browser's own voices.
4. Nothing: the line is shown as text only.

> [!TIP]
> **Piper** gives natural neural voices and is the recommended engine. Set it up once with the commands below; without it, `sudo apt install espeak-ng` gives a robotic but working voice.

Set Piper up once:

```bash
python3 tools/tts/setup_piper.py                # 4 female, 4 male, 2 robot voices, about 850 MB with Piper itself
python3 tools/tts/setup_piper.py --set small    # 1 voice of each kind, about 430 MB
python3 tools/tts/setup_piper.py --add en_GB-alba-medium:female   # one more voice from huggingface.co/rhasspy/piper-voices
```

It installs Piper into its own virtual environment and downloads the voices into `~/.local/share/cohuro/piper` (or `$COHURO_PIPER_HOME`). Piper's Python packages (numpy 2, onnxruntime) never mix with the Python ROS uses. Then restart `serve.py` or the bridge: they say `Text to speech for scripted lines: piper (10 voices)`. Piper runs as a small helper process that keeps voices loaded, so a line takes a fraction of a second after the first one in each voice. Without the setup, `sudo apt install espeak-ng` gives a robotic but working voice.

Every person sounds different. The voice follows their character: a woman's voice for women and girls, a man's for men and boys. Children speak higher and older people slower, and each person gets their own voice from the pool, with their own speed. Robots speak with the robot voices.

To choose a voice, give a robot or a person group a `voice`:

```json
"voice": { "model": "en_GB-jenny_dioco-medium", "rate": 150, "pitch": 55 }
```

- `model` picks a downloaded Piper voice.
- `engine` makes this agent use another engine when it is available, for example `"engine": "espeak"` for a robot that should sound like a machine.
- `variant` (espeak's `m1`–`m7`, `f1`–`f5`, `klatt`, `whisper`...) and `lang` apply to espeak.
- `pitch` runs 0–99, with 50 being the voice's own pitch; `rate` is in words per minute.

**Sound** plays through the computer's default speakers. The sound button or <kbd>M</kbd> switches speech on and off, and the Talk window has a volume slider. Switching sound off stops playback only: text to speech is still published on ROS.

> [!IMPORTANT]
> Browsers only allow a page to play sound after you click or press a key on it. Until then the sound button in the play controls is amber and lines are shown as text only.

**Timing**: a scripted line lasts until its audio has played, so the conversation keeps pace with the voices. Without audio (sound off, no engine, or the browser not allowed to play sound yet), a line lasts its estimated length, about 165 words a minute of simulation time. Batch runs and headless runs always use the estimate.

**Bubbles** sit above the speaker's name label and show who is speaking and where the line came from (`typed`, `ROS`; scripted lines have no tag). A line that arrives as audio first shows 🔊 until its text arrives.

**Audio and text from ROS** for the same robot or person are joined into one line when they arrive within 2.5 s of each other, in either order. Audio that arrives while that agent's earlier audio is still playing is queued behind it and plays without a gap, so you can stream a reply in chunks. Different speakers can talk at the same time.

## Speech and conversation topics

Each robot and each person has two speech topics. Messages you publish there are played and shown in the simulator, and the bridge publishes there what the simulator makes them say. The bridge ignores its own messages when they come back to it.

| Topic | Type | |
|---|---|---|
| `[/<robot>]/audio` | std_msgs/UInt8MultiArray | Audio of what the robot says. The first robot uses `/audio`, like `/cmd_vel`. |
| `[/<robot>]/audio_text` | std_msgs/String | Text of what the robot says |
| `/humans/<person>/audio` | std_msgs/UInt8MultiArray | Audio of what the person says |
| `/humans/<person>/audio_text` | std_msgs/String | Text of what the person says |
| `/interaction/start` | std_msgs/String | Start a conversation (in) |
| `/interaction/response` | std_msgs/String | A person's answer (in) |
| `/interaction/end` | std_msgs/String | End conversations (in) |
| `/interaction/state` | std_msgs/String (JSON) | Every change of every conversation (out, latched) |
| `/sim/speech` | std_msgs/String (JSON) | Every line anyone says (out) |

- **Audio** messages hold a whole audio file in `data`: WAV, MP3, OGG or FLAC, anything the browser can decode. Raw 16-bit little-endian PCM also works, at the bridge's `audio_rate` (16000 Hz) and `audio_channels` (1). The bridge's own audio is WAV, with `layout.dim[0].label` set to `audio/wav`.
- **Person names** in topics have every character other than letters, digits and `_` replaced by `_`: `walkers-3` uses `/humans/walkers_3/audio_text`. Commands accept ids written either way. With very large crowds, `human_topics:=false` turns the per-person topics off.
- **`/interaction/start`**: two ids, the first of which starts. `r1 guest-1` means the robot asks, and `guest-1 r1` means the person calls the robot over. `r1` alone (or `r1 nearest`) makes the robot ask the nearest free person in its room (see [Who answers a robot](people.md#who-answers-a-robot)), and `guest-1` alone makes the person call the nearest free robot. A robot already in a conversation leaves it for the new one. JSON gives every option: `{"robot": "r1", "human": "nearest", "group": "visitors", "initiator": "robot", "respond": "ros", "accept": 0.5, "dialogue": ["R: Hello!", "H: [wait 20]"], "decline": "No thanks", "timeout": 0}`.
- **`/interaction/response`**: `guest-1 accept` or `guest-1 decline`. `accept` alone answers the first conversation that is waiting. In JSON: `{"human": "guest-1", "accept": true}`.
- **`/interaction/end`**: a conversation id (`c2`), a robot or person id (ends theirs), or `all` / empty.
- **`/interaction/state`**: one JSON message for every change in every conversation. See [Conversation events](#conversation-events) below.
- **`/sim/speech`**: `{t, id, agent, kind, text, source, interaction, tts, topic}` with `source` one of `script`, `gui` or `ros`. Audio from ROS that arrived before its text is published again with `"update": true` once the text is in.

## Conversation events

`/interaction/state` gets one message each time a conversation changes. It is latched, so a node that starts late still receives the most recent event. Each message names its `event`:

| Event | When it is sent | What happens |
|---|---|---|
| `started` | A conversation was created: in the page, by a script event, by a random start or on `/interaction/start` | Always the first event of a conversation. It carries the conversation's `id` (`c1`, `c2`...), `robot`, `human` and `initiator`. |
| `approach` | The robot started it but is further than `callDist` (4 m) from the person | The robot drives closer. The person carries on and has not noticed it yet. Only sent when a robot starts from far away. |
| `asking` | The robot is close enough to ask | Both stop. The robot says its opening line if its dialogue starts with one, and the person decides. With `respond: ros` this is the moment to publish an answer on `/interaction/response`. |
| `accepted` | The person said yes | `by` tells who decided: `random`, `accept`, `ros` (from `/interaction/response`) or `gui` (the Accept button). `joining` follows. |
| `declined` | The person said no | `by` is `timeout` when no answer came within `responseTimeout`. The person shakes their head and says their `decline` line if they have one; then `ended` follows, with outcome `declined`. |
| `joining` | They come together | One walks up to the other until they are `talkGap` (0.8 m) apart (see who walks, above). When a person starts the conversation, this comes straight after `started`, with no asking. |
| `talking` | They are close enough and face each other | The dialogue runs, or lines come from ROS and the Talk window. |
| `ended` | It is over | Both go back to what they were doing. `outcome` says how it ended and `reason` gives details (below). |
| `error` | A command on `/interaction/start`, `/response` or `/end` could not be carried out | For example an unknown id, a person already in a conversation, nobody free in the robot's room, or no conversation waiting for an answer. Carries `command` and `error` instead of the conversation fields. |

Typical sequences:

| Situation | Events |
|---|---|
| The robot asks someone far away, who agrees | `started` → `approach` → `asking` → `accepted` → `joining` → `talking` → `ended` |
| The robot asks someone nearby, who declines | `started` → `asking` → `declined` → `ended` (outcome `declined`) |
| A person calls the robot over | `started` → `joining` → `talking` → `ended` |

Fields of every conversation event:

| Field | |
|---|---|
| `t` | ROS time of the event (simulation time plus the trial offset, like every stamp) |
| `event` | One of the events above |
| `id` | Conversation id: `c1`, `c2`... in the order they started this trial |
| `robot`, `human` | Who is talking |
| `initiator` | `robot` or `human` |
| `phase` | The phase it is in now: `approach`, `asking`, `declining`, `joining`, `talking` or `ended` |
| `respond` | How the person answers: `random`, `ros`, `accept` or `decline` |
| `decision` | `true` (agreed), `false` (declined) or `null` (not decided, or the person started it) |
| `by` | Who decided: `random`, `accept`, `decline`, `ros`, `gui` or `timeout` |
| `outcome`, `reason` | Set in `ended`: see below |
| `source` | What started it: `script`, `random`, `gui` or `ros` |
| `gap` | Distance between their bodies, in metres |
| `line`, `lines` | Dialogue progress: lines said so far, and lines in the dialogue (0 for a free conversation) |
| `t0` | Simulation time it started |

Outcomes in `ended`:

| Outcome | |
|---|---|
| `completed` | The dialogue ran to its end, or a free conversation fell silent for `timeout` seconds after someone had spoken |
| `declined` | The person said no, or did not answer in time (`reason`: `no answer`) |
| `timeout` | A free conversation in which nobody said anything for `timeout` seconds |
| `failed` | They could not get close enough: the robot never got within `callDist`, or they could not come together within `joinTimeout` |
| `aborted` | Someone moved away while they talked (more than 2.5 m beyond `talkGap` for 2 s), the robot moved on before they talked (`reason`: `r1 left the room`, `r1 moved away`, or the person's id when they moved away; see [How a conversation goes](#how-a-conversation-goes)), or someone left the scene |
| `ended` | Ended by `/interaction/end`, the End button or a script; `reason` says which |

An example:

```json
{"t": 1042.3, "event": "accepted", "id": "c3", "robot": "r1", "human": "guest-1", "initiator": "robot",
 "phase": "asking", "respond": "ros", "decision": true, "by": "ros", "outcome": null, "reason": null,
 "source": "ros", "gap": 3.42, "line": 1, "lines": 0, "t0": 35.1}
```

`tools/ros/talk_test.py` runs a whole conversation from ROS and checks every step (see [Tools reference](tools.md#toolsrostalk_testpy)). By hand, in the `talk_ros` scenario:

```bash
ros2 topic pub --once /interaction/start std_msgs/msg/String "{data: 'r1 guest-1'}"
ros2 topic pub --once /interaction/response std_msgs/msg/String "{data: 'guest-1 accept'}"
ros2 topic pub --once /audio_text std_msgs/msg/String "{data: 'Hello! How can I help you?'}"
ros2 topic pub --once /humans/guest_1/audio_text std_msgs/msg/String "{data: 'Where is the exit?'}"
ros2 topic echo /interaction/state
```

Sending a WAV file as the robot's voice:

```python
import array, sys, time, rclpy
from std_msgs.msg import UInt8MultiArray
rclpy.init()
node = rclpy.create_node('say_wav')
pub = node.create_publisher(UInt8MultiArray, '/audio', 10)
time.sleep(1.0)  # let the bridge discover the publisher
pub.publish(UInt8MultiArray(data=array.array('B', open(sys.argv[1], 'rb').read())))
time.sleep(0.5)
```

## Conversation settings in the editors

Each group card in **People** and each robot card in **Robots** has a `Conversations` section: how the people answer robots and their chance to accept, the chance to start a conversation and within what range, the dialogue (one turn per line), and what people say when they decline. The **Script** window adds the `Start a conversation` and `Say a line (spoken)` actions.
