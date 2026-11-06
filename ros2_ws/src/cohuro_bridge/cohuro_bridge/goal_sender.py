#!/usr/bin/env python3
"""Forwards the simulator's scenario goal (sim_goal) to Nav2 as a NavigateToPose action.

Every time a trial starts (scenario or world switch, reset) or a scripted event changes the robot's goal,
the bridge publishes it on sim_goal (transient local). This node waits for Nav2's bt_navigator, clears
both costmaps (so obstacles from the previous world don't linger) and sends the new goal, which preempts
the previous one. A goal Nav2 rejects (bt_navigator not active yet) is retried.

When a new trial starts (/sim/status), a goal left over from the previous trial is cancelled, so Nav2
does not keep chasing it in a scenario where ROS does not drive the robot.
"""
import json
import math

import rclpy
from rclpy.action import ActionClient
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node
from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy
from rclpy.time import Time

from geometry_msgs.msg import PoseStamped
from nav2_msgs.action import NavigateToPose
from nav2_msgs.srv import ClearEntireCostmap
from std_msgs.msg import String


def secs(stamp):
    """A builtin_interfaces/Time as float seconds."""
    return Time.from_msg(stamp).nanoseconds * 1e-9


# State: pending = the newest goal not sent yet, goal_handle = the Nav2 goal being worked on, sent = its (x, y) for
# logs. Goals are only sent from the 0.5 s timer (_tick), so several quick goal changes collapse into one.
class GoalSender(Node):
    def __init__(self):
        super().__init__('cohuro_goal_sender')
        topic = self.declare_parameter('goal_topic', 'sim_goal').value
        action = self.declare_parameter('action_name', 'navigate_to_pose').value
        qos = QoSProfile(depth=1, durability=DurabilityPolicy.TRANSIENT_LOCAL, reliability=ReliabilityPolicy.RELIABLE)
        self.client = ActionClient(self, NavigateToPose, action)
        self.clear = [self.create_client(ClearEntireCostmap, name) for name in
                      ('global_costmap/clear_entirely_global_costmap', 'local_costmap/clear_entirely_local_costmap')]
        self.create_subscription(PoseStamped, topic, self._on_goal, qos)
        self.create_subscription(String, '/sim/status', self._on_status, qos)
        self.pending = None
        self.sent = None
        self.goal_handle = None
        self.goal_t = 0.0        # sim_goal stamp of the goal Nav2 is working on (ROS time of its trial)
        self.trial_t = 0.0       # ROS time the current trial started at
        self.settle = float(self.declare_parameter('settle_time', 1.0).value)  # s of sim time after a new trial
        self.waiting_logged = False
        self.rejected_logged = False
        self.create_timer(0.5, self._tick)

    def _on_goal(self, msg):
        # The bridge only publishes when the goal changes or a new trial starts, so every message is a new goal.
        self.pending = msg

    def _on_status(self, msg):
        try:
            t = float(json.loads(msg.data).get('time_offset', 0.0))
        except (ValueError, TypeError, AttributeError):
            return
        if t <= self.trial_t:
            return
        self.trial_t = t
        # Goals are stamped with the ROS time they were published at, so anything older belongs to an earlier trial.
        if self.pending is not None and secs(self.pending.header.stamp) < t:
            self.pending = None
        if self.goal_handle is not None and self.goal_t < t:
            self.get_logger().info('New trial: cancelling the previous Nav2 goal')
            self.goal_handle.cancel_goal_async()
            self.goal_handle = None
        for c in self.clear:
            if c.service_is_ready():
                c.call_async(ClearEntireCostmap.Request())

    def _tick(self):
        if self.pending is None:
            return
        # A new trial puts the robot back at its start: give the costmaps a moment to follow it before planning
        if self.get_clock().now().nanoseconds * 1e-9 < self.trial_t + self.settle:
            return
        if not self.client.server_is_ready():
            if not self.waiting_logged:
                self.get_logger().info('Waiting for Nav2 (navigate_to_pose action)...')
                self.waiting_logged = True
            return
        msg, self.pending = self.pending, None
        # No cancel here: bt_navigator preempts the running goal when a new one arrives. Cancelling at the same
        # moment races the preemption, and Nav2 can then abort the new goal along with the old one.
        self.goal_handle = None
        for c in self.clear:
            if c.service_is_ready():
                c.call_async(ClearEntireCostmap.Request())
        goal = NavigateToPose.Goal()
        goal_t = secs(msg.header.stamp)
        goal.pose = PoseStamped(header=msg.header, pose=msg.pose)
        goal.pose.header.stamp = self.get_clock().now().to_msg()
        self.sent = (round(msg.pose.position.x, 2), round(msg.pose.position.y, 2))
        q = msg.pose.orientation
        # Heading of the goal (a quaternion about Z), for the log only.
        yaw = math.degrees(math.atan2(2 * q.w * q.z, 1 - 2 * q.z * q.z))
        if not self.rejected_logged:
            self.get_logger().info(f'Sending goal ({self.sent[0]}, {self.sent[1]}, {yaw:.0f} deg) to Nav2')
        self.client.send_goal_async(goal).add_done_callback(lambda fut: self._accepted(fut, msg, goal_t))

    def _accepted(self, fut, msg, goal_t):
        h = fut.result()
        if not h.accepted:
            # bt_navigator rejects goals until its lifecycle is active: try again unless a newer goal came in
            if not self.rejected_logged:
                self.get_logger().info('Nav2 is not ready for goals yet; retrying')
                self.rejected_logged = True
            if self.pending is None and goal_t >= self.trial_t:
                self.pending = msg
            return
        self.rejected_logged = False
        if self.pending is not None or goal_t < self.trial_t:
            h.cancel_goal_async()  # superseded while it was being sent
            return
        self.goal_handle, self.goal_t = h, goal_t
        h.get_result_async().add_done_callback(lambda f: self._done(f, h))

    def _done(self, fut, h):
        if h is not self.goal_handle:
            return  # a goal we replaced or cancelled; its result says nothing about the current one
        self.goal_handle = None
        status = fut.result().status
        # action_msgs/GoalStatus codes: 4 SUCCEEDED, 5 CANCELED, 6 ABORTED.
        names = {4: 'reached', 5: 'canceled', 6: 'aborted'}
        self.get_logger().info(f'Nav2 goal {names.get(status, status)}')


def main(args=None):
    rclpy.init(args=args)
    node = GoalSender()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):   # Ctrl-C, and the SIGINT ros2 launch sends
        pass
    finally:
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == '__main__':
    main()
