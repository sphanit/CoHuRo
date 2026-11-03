#!/usr/bin/env python3
"""Test the simulator's ROS 2 conversation topics: a visitor and a robot talk, driven entirely from ROS.

    ros2 launch cohuro_bridge sim.launch.py scenario:=talk_ros     # in another terminal, with the page open
    python3 tools/ros/talk_test.py                                  # visitors-6 calls r1 over
    python3 tools/ros/talk_test.py --robot-asks                     # r1 asks, visitors-6 accepts over ROS
    python3 tools/ros/talk_test.py --no-audio                       # text only

The conversation is started on /interaction/start, followed on /interaction/state, voiced line by line (the text on
the speaker's audio_text topic, then the line spoken by text to speech on its audio topic; each line is confirmed on
/sim/speech) and ended on /interaction/end. Exits 0 when the conversation ran and ended, 1 otherwise. In the
simulator only people accept or decline; a robot always takes part.

Text to speech is the simulator's own (cohuro_bridge/tts.py): Piper after tools/tts/setup_piper.py, else espeak-ng,
espeak, pico2wave or festival. Without any, the lines are sent as text only.
"""
import argparse
import array
import json
import os
import re
import sys
import time

import rclpy
from rclpy.qos import DurabilityPolicy, HistoryPolicy, QoSProfile, ReliabilityPolicy
from std_msgs.msg import MultiArrayDimension, String, UInt8MultiArray

try:  # the installed package (workspace sourced), else the source tree next to this script
    from cohuro_bridge import tts
except ImportError:
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'ros2_ws', 'src', 'cohuro_bridge'))
    from cohuro_bridge import tts

# /interaction/state is latched; a deep queue keeps events that arrive together (accepted, joining, talking)
LATCHED = QoSProfile(depth=50, history=HistoryPolicy.KEEP_LAST, durability=DurabilityPolicy.TRANSIENT_LOCAL,
                     reliability=ReliabilityPolicy.RELIABLE)
# (speaker, line): H is the visitor, R the robot
DIALOGUE = [
    ('H', 'Excuse me, can you help me?'),
    ('R', 'Of course! What are you looking for?'),
    ('H', 'Where is the information desk?'),
    ('R', 'Go straight ahead and turn left at the fountain. It is next to the main entrance.'),
    ('H', 'And when does it close?'),
    ('R', 'It is open until six this evening.'),
    ('H', 'Great, thank you!'),
    ('R', 'You are welcome. Have a nice day!'),
]


def ros_name(person):
    """Person ids in topic names: everything but letters, digits and _ becomes _ (visitors-6 -> visitors_6)."""
    return re.sub(r'[^A-Za-z0-9_]', '_', person)


class TalkTest:
    def __init__(self, node, human, robot, root):
        self.node, self.human, self.robot = node, human, robot
        self.events, self.lines, self.cid, self.armed = [], {}, None, False
        pub = lambda topic, kind=String: node.create_publisher(kind, topic, 10)
        self.start, self.response, self.end = pub('/interaction/start'), pub('/interaction/response'), pub('/interaction/end')
        ns = {'H': f'/humans/{ros_name(human)}', 'R': '' if root else f'/{robot}'}
        self.say = {k: pub(f'{n}/audio_text') for k, n in ns.items()}
        self.sound = {k: pub(f'{n}/audio', UInt8MultiArray) for k, n in ns.items()}
        node.create_subscription(String, '/interaction/state', self._state, LATCHED)
        node.create_subscription(String, '/sim/speech', self._speech, 10)

    def _state(self, msg):
        ev = json.loads(msg.data)
        if not self.armed:  # the latched event of an earlier conversation
            return
        if ev.get('event') == 'error':
            print(f'  error: {ev.get("error")} (command {ev.get("command")})')
            self.events.append(ev)
            return
        if ev.get('event') == 'started' and ev.get('human') == self.human and ev.get('robot') == self.robot:
            self.cid = ev.get('id')
        if self.cid and ev.get('id') == self.cid:
            extra = f' ({ev["outcome"]}: {ev.get("reason")})' if ev.get('event') == 'ended' else f' by {ev["by"]}' if ev.get('by') else ''
            print(f'  event {ev["event"]:9s} {ev["id"]}  phase {ev.get("phase")}, gap {ev.get("gap")} m{extra}')
            self.events.append(ev)

    def _speech(self, msg):
        """A line is counted once it has its text: audio that arrives first is published again when the text joins it."""
        m = json.loads(msg.data)
        if self.cid and m.get('interaction') == self.cid and m.get('text') and m.get('id') not in self.lines:
            self.lines[m.get('id')] = m
            print(f'  heard  {m.get("agent")}: "{m.get("text")}" (source {m.get("source")})')

    def speak(self, who, text, wav):
        """The line as text, then as audio: the page joins audio that arrives within 2.5 s of its text to that line."""
        self.say[who].publish(String(data=text))
        if wav:
            msg = UInt8MultiArray(data=array.array('B', wav))
            msg.layout.dim.append(MultiArrayDimension(label='audio/wav', size=len(wav), stride=1))
            self.sound[who].publish(msg)

    def spin(self, seconds):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            rclpy.spin_once(self.node, timeout_sec=0.05)

    def wait(self, test, seconds, what):
        until = time.monotonic() + seconds
        while time.monotonic() < until:
            rclpy.spin_once(self.node, timeout_sec=0.05)
            found = test()
            if found:
                return found
            if any(e.get('event') == 'error' for e in self.events):
                raise RuntimeError(f'the simulator reported an error while {what}')
        raise RuntimeError(f'timed out after {seconds:.0f} s {what}')

    def event(self, *names):
        return next((e for e in self.events if e.get('event') in names), None)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('--human', default='visitors-6', help='person id (default visitors-6)')
    ap.add_argument('--robot', default='r1', help='robot id (default r1)')
    ap.add_argument('--not-root', action='store_true', help='the robot is not on root topics (use /<robot>/audio_text)')
    ap.add_argument('--robot-asks', action='store_true', help='the robot starts and the person accepts over ROS')
    ap.add_argument('--timeout', type=float, default=90, help='seconds to wait for them to meet (default 90)')
    ap.add_argument('--no-audio', action='store_true', help='send the lines as text only')
    ap.add_argument('--engine', default='auto', help='text-to-speech engine: auto (default), piper, espeak-ng, espeak, pico2wave, festival')
    ap.add_argument('--human-gender', choices=['f', 'm'], default='f', help="the visitor's voice: f (default) or m")
    a = ap.parse_args()

    # every line spoken before the conversation starts, so nothing waits on the engine; each speaker keeps one voice
    voices = {'R': {'kind': 'robot', 'seed': 7}, 'H': {'kind': 'human', 'gender': a.human_gender, 'seed': 7}}
    audio = [None] * len(DIALOGUE)
    if not a.no_audio:
        engine = tts.engine(a.engine)
        if not engine:
            what = 'installed' if a.engine == 'auto' else f'"{a.engine}" available'
            print(f'WARNING: no text-to-speech engine {what}; sending text only. Run tools/tts/setup_piper.py '
                  '(or sudo apt install espeak-ng), or pass --no-audio.')
        else:
            print(f'Speaking the lines with {tts.describe(a.engine)} ...')
            try:
                for i, (who, text) in enumerate(DIALOGUE):
                    audio[i], _ = tts.synthesize(text, voices[who], a.engine)
            except RuntimeError as e:
                print(f'FAILED: text to speech: {e}', file=sys.stderr)
                return 1

    rclpy.init()
    node = rclpy.create_node('talk_test')
    t = TalkTest(node, a.human, a.robot, not a.not_root)
    try:
        print('Waiting for the simulator bridge ...')
        t.wait(lambda: node.count_subscribers('/interaction/start') > 0, 15, 'waiting for the bridge on /interaction/start'
               ' (is it running, on the same ROS_DOMAIN_ID?)')
        t.spin(1.0)  # let the speech topics connect; drop the latched state of earlier conversations
        t.armed = True

        first, second = (a.robot, a.human) if a.robot_asks else (a.human, a.robot)
        print(f'Starting: "{first} {second}" on /interaction/start')
        t.start.publish(String(data=f'{first} {second}'))
        t.wait(lambda: t.cid, 10, 'waiting for the conversation to start (is the page open on the talk_ros scenario?)')
        if a.robot_asks:
            t.wait(lambda: t.event('asking'), a.timeout, f'waiting for {a.robot} to ask')
            print(f'Answering: "{a.human} accept" on /interaction/response')
            t.response.publish(String(data=f'{a.human} accept'))
        t.wait(lambda: t.event('talking', 'ended'), a.timeout, 'waiting for them to come together')
        if t.event('ended'):
            raise RuntimeError('the conversation ended before they could talk')

        for (who, text), wav in zip(DIALOGUE, audio):
            seconds = tts.wav_duration(wav) if wav else 0.0
            print(f'Saying ({who}): {text}' + (f'  [+ {len(wav) // 1024} KB audio, {seconds:.1f} s]' if wav else ''))
            n = len(t.lines)
            t.speak(who, text, wav)
            t.wait(lambda: len(t.lines) > n, 10, 'waiting for the line on /sim/speech')
            t.spin(max(seconds, len(text.split()) / 2.75) + 0.8)  # the audio's length, or the time to read it

        print(f'Ending: "{t.cid}" on /interaction/end')
        t.end.publish(String(data=t.cid))
        ended = t.wait(lambda: t.event('ended'), 15, 'waiting for the conversation to end')
        print(f'Done: {len(t.lines)} of {len(DIALOGUE)} lines confirmed, ended with outcome "{ended["outcome"]}".')
        return 0 if len(t.lines) == len(DIALOGUE) else 1
    except RuntimeError as e:
        print(f'FAILED: {e}', file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        if t.cid:
            t.end.publish(String(data=t.cid))
        return 1
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == '__main__':
    sys.exit(main())
