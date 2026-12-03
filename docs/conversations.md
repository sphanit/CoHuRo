# Conversations and speech

Robots and people can stop and talk to each other, either standing or with the person staying seated. Either side can start, and a person whom a robot asks can say yes or no. What anyone says appears in a speech bubble above them and plays through the computer's speakers. Conversations can be fully scripted, with dialogues spoken by text to speech. They can also be fully driven from ROS, where your dialogue system sends the text and the audio. Further, lines can be typed in the page, and any mix of these ways is possible.

![A robot and a visitor talking in the plaza](../ros2_ws/src/cohuro_bridge/web/docs/img/talk.jpg "In the scenario Conversations, info robot in a plaza, the robot answers a visitor, and its line is shown above it and spoken with text to speech")

## How a conversation goes

![Phases of a conversation](../ros2_ws/src/cohuro_bridge/web/docs/img/conversation.svg "The phases of a conversation, and the events published on /interaction/state")

| Phase (event) | What happens |
|---|---|
| Robot approaching (`approach`) | A robot that asks from further away than `callDist` (4 m between bodies) first drives towards the person. The person carries on and has not noticed it yet. |
| Asking (`asking`) | The robot stops, turns to the person, and says its opening line if its dialogue starts with the robot. The person stops, looks at the robot and decides (see [Answering](#answering)). A line that the robot says at this moment from ROS or the Talk window also counts as its question, and the person hears it out before deciding. |
| Declining (after `declined`) | The person shakes their head, says their `decline` line if they have one, and carries on. |
| Coming together (`joining`) | One of them walks up to the other until they are `talkGap` (0.8 m between bodies) apart. |
| Talking (`talking`) | They face each other. Whoever is speaking uses the talking animation, standing or seated, and people who listen to the robot nod now and then. The dialogue runs one line at a time. |
| Ended (`ended`) | Both go back to what they were doing. For `cooldown` (30 s), the person neither starts a conversation by themselves nor is chosen by a conversation that starts by itself. |

Every phase change is also published on `/interaction/state`, together with a few more events (`started`, `accepted`, `declined`, `error`). [Conversation events](#conversation-events) describes them.

The following rules decide who walks up to whom.

- A person who is **sitting**, standing in a **conversation circle** or **queuing** stays where they are, and the robot comes to them. The robot picks a spot in front of them if there is room, or beside them at a desk.
- Otherwise, the one who started walks up. This is the robot when it asked, and the person when they called the robot over. The robot then stops and waits for them.
- A robot on the **External (ROS 2 cmd_vel)** planner is driven by your controller, so the simulator never moves it. A person who can walk goes to it. For a seated person, however, your controller has to bring the robot within talking distance. The conversation waits up to `joinTimeout` (45 s) for this and then fails.
- A person who calls a robot over without walking to it (because they sit, stand in a circle or queue) raises a hand and waves until the robot arrives.

A robot that moves on before they talk ends the conversation (`aborted`). Hence, its person cannot answer a later request or walk after it. This happens in the following cases.

- **The robot leaves the room in which it asked** (see [Who answers a robot](people.md#who-answers-a-robot)) for 2 s. This means that it is neither inside that room nor within 2.5 m of one of its doors, on either side. Turning round at the door does not count.
- **They end up more than 3 m further apart** than the closest they have been (at least `callDist`) for 2 s, whoever moved.
- **The robot is asked to start another conversation** from ROS or from the Talk window. Its current conversation then ends first (`ended`, with the `reason` `r1 started another conversation`).

Neither distance rule applies while the simulator itself drives the robot to the person. This is the case for a robot on a built-in planner that approaches, or that walks up to someone seated. A robot on a built-in planner stands still during a conversation. A goal that it is sent at this time is kept and taken up once the conversation ends. A task planner that gives up on a request ends the conversation with `/interaction/end`.

While they talk, the robot's light turns violet and pulses with its voice. A dashed violet line on the floor joins the two (`View → Conversation links`), and both get name labels.

## Starting a conversation

- **The Talk window** (`Talk` menu, or `T`). Choose the robot (or the nearest free one) and the person (a specific person, the nearest free person, or the nearest one in a group). Then choose who starts, how the person answers and, optionally, a dialogue, and click `Start`. The inspector also has `Talk to the nearest person` for a robot and `Call a robot over` for a person.
- **Script events.** The `interact` action works with any trigger. In the following example, the robot asks whoever comes within 2 m.

  ```json
  { "when": { "robot": "r1", "humanWithin": 2 }, "do": "interact", "robot": "r1", "human": "nearest",
    "dialogue": ["R: Hello! Can I help you?", "H: No thanks, just looking."] }
  ```

  Here `human` is a person's id or `"nearest"`, which is the nearest free person in the robot's room (see [Who answers a robot](people.md#who-answers-a-robot)). Instead, `group` picks the nearest free member of a group. With `"initiator": "human"`, the person starts. The event can also carry `respond`, `accept`, `decline` and the timing fields described below.

- **By themselves.** Give a group of people or a robot an `interaction.initiate` chance. Each time a person and a robot come within `range` (3 m between bodies) of each other counts as one encounter, and the chance is drawn once per encounter. The draws use their own random stream from the scenario seed. Hence, the same seed replays the same conversations, and conversation settings never change anything else in a run.
- **From ROS.** Publish on `/interaction/start` (see [Speech and conversation topics](#speech-and-conversation-topics)).

A robot or a person can be in only one conversation at a time.

## Answering

The way a person answers a robot that asks is set by `respond`, either in the person's group or in the conversation itself.

| `respond` | The person |
|---|---|
| `random` (default) | The person agrees with the chance `accept` (0.75), after a short pause to think. The draw comes from the scenario seed. |
| `ros` | The person waits for an answer from `/interaction/response`, or from the `Accept` and `Decline` buttons in the Talk window or the inspector. Without an answer within `responseTimeout` (20 s), they decline. |
| `accept`, `decline` | The person always agrees, or always declines. |

An answer can also arrive early, while the robot is still approaching. In this case, it counts once the robot asks.

## Dialogues

A dialogue is a list of turns, with one turn per line, as in the example below.

```text
R: Hello! Can I help you find something?
H: Yes, where is the museum?
R: Walk straight ahead and turn right after the fountain.
H: [wait 15]
R: Enjoy your visit.
```

- `R:` marks the robot and `H:` the person. `Robot:`, `Human:`, `P:` and `Person:` also work, in any case. Lines without one of these marks are skipped. Scripted lines are spoken with text to speech.
- `[wait 15]` waits up to 15 s for that side to say something from ROS or the Talk window, and then carries on. This mixes a script with a live party, for example a scripted visitor who talks to a robot whose answers come from your dialogue system.
- Each line starts `turnGap` (0.4 s) after the previous line has finished playing. In JSON, a line can also be an object such as `{ "who": "robot", "text": "...", "pause": 1.5 }`, which has its own pause after it.
- If the dialogue begins with a line of the side that starts, this line is the opening line. The robot says it as it asks, and the person says it as they call the robot over.

A conversation chooses its dialogue in the following order.

1. It uses its own dialogue, which comes from the `interact` event, the Talk window or `/interaction/start`.
2. Otherwise, it uses the robot's dialogue (`robots[].interaction.dialogue`) when the robot starts, and the dialogue of the person's group (`humans[].interaction.dialogue`) when the person starts. Each one falls back on the other.
3. A list of several dialogues (a list of lists) gives alternatives. They are used in a shuffled rotation, so that none comes round again until all have been used, and the same one is never used twice in a row. Lists of `decline` lines rotate in the same way. For scripted conversations and conversations that start at random, the order comes from the scenario seed, so that runs replay. For conversations started in the page or from ROS, the order is random, so that repeated tests hear different dialogues.

   Give every group that may talk its own dialogues. A group without any dialogue falls back on the robot's dialogue, which is written for the robot's side of a conversation.

Without any dialogue, the conversation is **free**, and its lines come from the Talk window or from ROS. It ends after `timeout` seconds (30) in which nobody says anything, or when you end it. With a `timeout` of `0`, it never ends by itself.

## Speech: text, audio and text to speech

| Where a line comes from | Shown above the speaker | Audio | Sent to ROS |
|---|---|---|---|
| Scripted dialogue, `say` events | yes | text to speech | the speaker's `audio` (WAV) and `audio_text`, and `/sim/speech` |
| Typed in the Talk window | yes | none, because typed lines are never spoken | the speaker's `audio_text`, and `/sim/speech` |
| The `audio_text` or `audio` topic of a robot or a person | yes | the audio you send, if any | `/sim/speech` |

**Text to speech** for scripted lines comes from the first available source in this list.

1. The ROS bridge is used when the page is connected to it. It uses Piper if Piper is set up, and otherwise `espeak-ng`, `espeak`, `pico2wave` or `festival` (parameter `tts_engine`, `auto` by default). It also publishes the audio on the speaker's `audio` topic, so that your robot software hears scripted people as audio as well as text.
2. `serve.py` is used without ROS, with the same engines.
3. The browser's own voices are used next.
4. Otherwise, the line is shown as text only.

> [!TIP]
> **Piper** gives natural neural voices, and it is the recommended engine. Set it up once with the commands below. Without it, `sudo apt install espeak-ng` gives a robotic but working voice.

Piper is set up once with one of the following commands.

```bash
python3 tools/tts/setup_piper.py                # 4 female, 4 male, 2 robot voices, about 850 MB with Piper itself
python3 tools/tts/setup_piper.py --set small    # 1 voice of each kind, about 430 MB
python3 tools/tts/setup_piper.py --add en_GB-alba-medium:female   # one more voice from huggingface.co/rhasspy/piper-voices
```

The script installs Piper into its own virtual environment and downloads the voices into `~/.local/share/cohuro/piper` (or `$COHURO_PIPER_HOME`). Therefore, the Python packages of Piper (numpy 2, onnxruntime) never mix with the Python that ROS uses. Then restart `serve.py` or the bridge, and they report `Text to speech for scripted lines: piper (10 voices)`. Piper runs as a small helper process that keeps the voices loaded. Hence, after the first line in each voice, a line takes only a fraction of a second.

Every person sounds different. The voice follows the character, so that women and girls get a woman's voice and men and boys a man's voice. Children speak higher and older people slower. Further, each person gets their own voice from the pool, with their own speed. Robots speak with the robot voices.

To choose a voice, give a robot or a group of people a `voice`, as in this example.

```json
"voice": { "model": "en_GB-jenny_dioco-medium", "rate": 150, "pitch": 55 }
```

- `model` picks a downloaded Piper voice.
- `engine` makes this agent use another engine when it is available. For example, `"engine": "espeak"` suits a robot that should sound like a machine.
- `variant` (the espeak variants `m1`–`m7`, `f1`–`f5`, `klatt`, `whisper` and so on) and `lang` apply to espeak.
- `pitch` runs from 0 to 99, and 50 is the voice's own pitch. `rate` is in words per minute.

**Sound** plays through the computer's default speakers. The sound button or <kbd>M</kbd> switches speech on and off, and the Talk window has a volume slider. Switching the sound off stops only the playback, and text to speech is still published on ROS.

> [!IMPORTANT]
> Browsers allow a page to play sound only after you have clicked or pressed a key on it. Until then, the sound button in the play controls is amber, and lines are shown as text only.

**Timing.** A scripted line lasts until its audio has played, so that the conversation keeps pace with the voices. Without audio, a line lasts its estimated length of about 165 words a minute of simulation time. This happens when the sound is off, when there is no engine, or when the browser does not yet allow sound. Batch runs and headless runs always use the estimate.

**Bubbles** sit above the speaker's name label. They show who is speaking and where the line came from (`typed` or `ROS`, while scripted lines have no tag). A line that arrives as audio first shows 🔊 until its text arrives.

**Audio and text from ROS** for the same robot or person are joined into one line when they arrive within 2.5 s of each other, in either order. Audio that arrives while the agent's earlier audio is still playing is queued behind it and plays without a gap. Hence, you can stream a reply in chunks. Different speakers can talk at the same time.

**Requests about doors.** People don't read what a robot says, with one exception. A robot's line that asks about a door, such as "Could you open the door fully?", is understood by the person who holds a door for the robot, or by the person with whom it is talking. That person answers and does what the line asks, as described in [Asking in words](worlds.md#people-holding-doors). Only the text of a line is read. Therefore, audio without `audio_text` asks nothing.

## Speech and conversation topics

Each robot and each person has two speech topics. Messages that you publish there are played and shown in the simulator. In turn, the bridge publishes there what the simulator makes them say, and it ignores its own messages when they come back to it.

| Topic | Type | |
|---|---|---|
| `[/<robot>]/audio` | std_msgs/UInt8MultiArray | Audio of what the robot says. The first robot uses `/audio`, like `/cmd_vel`. |
| `[/<robot>]/audio_text` | std_msgs/String | Text of what the robot says |
| `/humans/<person>/audio` | std_msgs/UInt8MultiArray | Audio of what the person says |
| `/humans/<person>/audio_text` | std_msgs/String | Text of what the person says |
| `/interaction/start` | std_msgs/String | Starts a conversation (in). |
| `/interaction/response` | std_msgs/String | Carries a person's answer (in). |
| `/interaction/end` | std_msgs/String | Ends conversations (in). |
| `/interaction/state` | std_msgs/String (JSON) | Carries every change of every conversation (out, latched). |
| `/sim/speech` | std_msgs/String (JSON) | Carries every line that anyone says (out). |

- **Audio** messages hold a whole audio file in `data`. This can be WAV, MP3, OGG, FLAC or anything else the browser can decode. Raw 16-bit little-endian PCM also works, at the bridge's `audio_rate` (16000 Hz) and `audio_channels` (1). The bridge's own audio is WAV, with `layout.dim[0].label` set to `audio/wav`.
- **Person names** in topics have every character other than letters, digits and `_` replaced by `_`. For example, `walkers-3` uses `/humans/walkers_3/audio_text`. Commands accept ids written either way. With very large crowds, `human_topics:=false` turns the topics of each person off.
- **`/interaction/start`** takes two ids, and the first one starts.
  - `r1 guest-1` means that the robot asks, and `guest-1 r1` means that the person calls the robot over.
  - `r1` alone (or `r1 nearest`) makes the robot ask the nearest free person in its room (see [Who answers a robot](people.md#who-answers-a-robot)). `guest-1` alone makes the person call the nearest free robot.
  - A robot that is already in a conversation leaves it for the new one.
  - JSON gives every option, as in `{"robot": "r1", "human": "nearest", "group": "visitors", "initiator": "robot", "respond": "ros", "accept": 0.5, "dialogue": ["R: Hello!", "H: [wait 20]"], "decline": "No thanks", "timeout": 0}`.
- **`/interaction/response`** takes `guest-1 accept` or `guest-1 decline`. `accept` alone answers the first conversation that is waiting. In JSON, the answer is written as `{"human": "guest-1", "accept": true}`.
- **`/interaction/end`** takes a conversation id (`c2`), or a robot or person id to end their conversation. `all` or an empty message ends all conversations.
- **`/interaction/state`** gets one JSON message for every change in every conversation (see [Conversation events](#conversation-events) below).
- **`/sim/speech`** carries `{t, id, agent, kind, text, source, interaction, tts, topic}`, where `source` is `script`, `gui` or `ros`. Audio from ROS that arrived before its text is published again with `"update": true` once the text is in.

## Conversation events

`/interaction/state` gets one message each time a conversation changes. It is latched, so that a node that starts late still receives the most recent event. Each message names its `event`, as listed below.

| Event | When it is sent | What happens |
|---|---|---|
| `started` | A conversation was created in the page, by a script event, by a random start or on `/interaction/start`. | It is always the first event of a conversation. It carries the conversation's `id` (`c1`, `c2` and so on), `robot`, `human` and `initiator`. |
| `approach` | The robot started it but is further than `callDist` (4 m) from the person. | The robot drives closer, while the person carries on and has not noticed it yet. It is sent only when a robot starts from far away. |
| `asking` | The robot is close enough to ask. | Both stop. The robot says its opening line if its dialogue starts with one, and the person decides. With `respond: ros`, this is the moment to publish an answer on `/interaction/response`. |
| `accepted` | The person said yes. | `by` tells who decided, namely `random`, `accept`, `ros` (from `/interaction/response`) or `gui` (the Accept button). `joining` follows. |
| `declined` | The person said no. | `by` is `timeout` when no answer came within `responseTimeout`. The person shakes their head and says their `decline` line if they have one. Then `ended` follows with the outcome `declined`. |
| `joining` | They come together. | One walks up to the other until they are `talkGap` (0.8 m) apart (see who walks, above). When a person starts the conversation, this event comes straight after `started`, without asking. |
| `talking` | They are close enough and face each other. | The dialogue runs, or lines come from ROS and from the Talk window. |
| `ended` | The conversation is over. | Both go back to what they were doing. `outcome` says how it ended, and `reason` gives details (see below). |
| `error` | A command on `/interaction/start`, `/response` or `/end` could not be carried out. | Typical causes are an unknown id, a person already in a conversation, nobody free in the robot's room, or no conversation waiting for an answer. The message carries `command` and `error` instead of the conversation fields. |

The table below shows typical sequences of events.

| Situation | Events |
|---|---|
| The robot asks someone far away, who agrees | `started` → `approach` → `asking` → `accepted` → `joining` → `talking` → `ended` |
| The robot asks someone nearby, who declines | `started` → `asking` → `declined` → `ended` (outcome `declined`) |
| A person calls the robot over | `started` → `joining` → `talking` → `ended` |

Every conversation event has the following fields.

| Field | |
|---|---|
| `t` | ROS time of the event, which is the simulation time plus the trial offset, like every stamp |
| `event` | One of the events above |
| `id` | Conversation id (`c1`, `c2` and so on), in the order in which the conversations started in this trial |
| `robot`, `human` | The two who are talking |
| `initiator` | `robot` or `human` |
| `phase` | The current phase, which is `approach`, `asking`, `declining`, `joining`, `talking` or `ended` |
| `respond` | How the person answers, which is `random`, `ros`, `accept` or `decline` |
| `decision` | `true` (agreed), `false` (declined) or `null` (not decided yet, or the person started it) |
| `by` | Who decided, which is `random`, `accept`, `decline`, `ros`, `gui` or `timeout` |
| `outcome`, `reason` | They are set in `ended` (see below). |
| `source` | What started the conversation, which is `script`, `random`, `gui` or `ros` |
| `gap` | Distance between their bodies, in metres |
| `line`, `lines` | Progress of the dialogue, as the lines said so far and the lines in the dialogue (0 for a free conversation) |
| `t0` | Simulation time at which it started |

An `ended` event has one of the following outcomes.

| Outcome | |
|---|---|
| `completed` | The dialogue ran to its end, or a free conversation fell silent for `timeout` seconds after someone had spoken. |
| `declined` | The person said no, or did not answer in time (with the `reason` `no answer`). |
| `timeout` | Nobody said anything for `timeout` seconds in a free conversation. |
| `failed` | They could not get close enough. Either the robot never got within `callDist`, or they could not come together within `joinTimeout`. |
| `aborted` | Someone moved away while they talked (more than 2.5 m beyond `talkGap` for 2 s), or someone left the scene. It also happens when the robot moved on before they talked (see [How a conversation goes](#how-a-conversation-goes)). The `reason` is then `r1 left the room` or `r1 moved away`, or the person's id when the person moved away. |
| `ended` | It was ended by `/interaction/end`, the End button or a script, and `reason` says which. |

An example event is shown below.

```json
{"t": 1042.3, "event": "accepted", "id": "c3", "robot": "r1", "human": "guest-1", "initiator": "robot",
 "phase": "asking", "respond": "ros", "decision": true, "by": "ros", "outcome": null, "reason": null,
 "source": "ros", "gap": 3.42, "line": 1, "lines": 0, "t0": 35.1}
```

`tools/ros/talk_test.py` runs a whole conversation from ROS and checks every step (see [Tools reference](tools.md#toolsrostalk_testpy)). The same steps can be sent by hand in the `talk_ros` scenario, as follows.

```bash
ros2 topic pub --once /interaction/start std_msgs/msg/String "{data: 'r1 guest-1'}"
ros2 topic pub --once /interaction/response std_msgs/msg/String "{data: 'guest-1 accept'}"
ros2 topic pub --once /audio_text std_msgs/msg/String "{data: 'Hello! How can I help you?'}"
ros2 topic pub --once /humans/guest_1/audio_text std_msgs/msg/String "{data: 'Where is the exit?'}"
ros2 topic echo /interaction/state
```

The following script sends a WAV file as the robot's voice.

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

Each group card in **People** and each robot card in **Robots** has a `Conversations` section. It sets how the people answer robots and their chance to accept, the chance to start a conversation and the range for it, the dialogue (one turn per line), and what people say when they decline. The **Script** window adds the `Start a conversation` and `Say a line (spoken)` actions.
