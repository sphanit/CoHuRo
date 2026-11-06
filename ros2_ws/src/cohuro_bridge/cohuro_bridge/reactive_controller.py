#!/usr/bin/env python3
"""A deliberately simple example controller that drives a robot through the bridge without Nav2.

It reads odom, scan and sim_goal and publishes cmd_vel: steer toward the goal, pushed away from
lidar returns closer than `clearance` metres, slowing down when anything is in front. Use it as a
template for your own social navigation policy (replace `command()`).

  ros2 run cohuro_bridge reactive_controller
  ros2 run cohuro_bridge reactive_controller --ros-args -r __ns:=/r2      # for robot r2
"""
import math

import rclpy
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node
from rclpy.qos import DurabilityPolicy, QoSProfile, ReliabilityPolicy, qos_profile_sensor_data

from geometry_msgs.msg import PoseStamped, Twist
from nav_msgs.msg import Odometry
from sensor_msgs.msg import LaserScan


def yaw_of(q):
    """Rotation about Z (radians) of quaternion q."""
    return math.atan2(2.0 * (q.w * q.z + q.x * q.y), 1.0 - 2.0 * (q.y * q.y + q.z * q.z))


class ReactiveController(Node):
    def __init__(self):
        super().__init__('reactive_controller')
        # Parameters: max_speed (m/s) and clearance (m: lidar returns closer than this push the robot away).
        # Topics are relative, so a namespace (-r __ns:=/r2) points the controller at another robot.
        self.max_v = self.declare_parameter('max_speed', 0.7).value
        self.clearance = self.declare_parameter('clearance', 1.2).value
        latched = QoSProfile(depth=1, durability=DurabilityPolicy.TRANSIENT_LOCAL, reliability=ReliabilityPolicy.RELIABLE)
        self.create_subscription(Odometry, 'odom', self._odom, 10)
        self.create_subscription(LaserScan, 'scan', self._scan, qos_profile_sensor_data)
        self.create_subscription(PoseStamped, 'sim_goal', self._goal, latched)
        self.create_subscription(PoseStamped, 'goal_pose', self._goal, 10)
        self.pub = self.create_publisher(Twist, 'cmd_vel', 10)
        self.pose = None
        self.scan = None
        self.goal = None
        # Commands at 20 Hz, comfortably inside the 0.5 s after which the simulator stops a robot without fresh commands.
        self.create_timer(0.05, self._tick)

    def _odom(self, m):
        p = m.pose.pose
        self.pose = (p.position.x, p.position.y, yaw_of(p.orientation))

    def _scan(self, m):
        self.scan = m

    def _goal(self, m):
        self.goal = (m.pose.position.x, m.pose.position.y)
        self.get_logger().info(f'New goal {self.goal[0]:.2f}, {self.goal[1]:.2f}')

    def command(self):
        """Return (v, w). Replace this with your own policy."""
        x, y, th = self.pose
        gx, gy = self.goal
        dist = math.hypot(gx - x, gy - y)
        if dist < 0.3:
            return 0.0, 0.0
        # attraction in the robot frame
        bearing = math.atan2(gy - y, gx - x) - th
        ax, ay = math.cos(bearing), math.sin(bearing)
        # repulsion from nearby lidar returns (scan is already in the robot frame)
        rx = ry = 0.0
        front = float('inf')
        s = self.scan
        if s is not None:
            for i, r in enumerate(s.ranges):
                if not math.isfinite(r):
                    continue
                a = s.angle_min + i * s.angle_increment
                if abs(a) < 0.35:
                    front = min(front, r)
                if r < self.clearance:
                    k = (self.clearance - r) / self.clearance
                    rx -= math.cos(a) * k * k
                    ry -= math.sin(a) * k * k
        # The repulsion is summed over every close return; dividing by ~1 per 10 degrees of beams makes the weight
        # independent of the scan's resolution. The robot then heads along attraction + 2 x repulsion.
        n = max(1, len(s.ranges) // 36) if s is not None else 1
        dx, dy = ax + 2.0 * rx / n, ay + 2.0 * ry / n
        heading = math.atan2(dy, dx)
        w = max(-1.2, min(1.2, 1.8 * heading))
        v = self.max_v * max(0.0, math.cos(heading)) * min(1.0, dist / 1.5)
        # Slow to a stop when something is within 0.9 m straight ahead (+-20 degrees), fully stopped at 0.45 m.
        if front < 0.9:
            v *= max(0.0, (front - 0.45) / 0.45)
        return v, w

    def _tick(self):
        if self.pose is None or self.goal is None:
            return
        v, w = self.command()
        t = Twist()
        t.linear.x = float(v)
        t.angular.z = float(w)
        self.pub.publish(t)


def main(args=None):
    rclpy.init(args=args)
    node = ReactiveController()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):   # Ctrl-C, and the SIGINT ros2 launch sends
        pass
    finally:
        # Without commands the simulator stops the robot within 0.5 s, so nothing needs publishing here: by now ROS
        # has shut down and the publisher can no longer be used.
        node.destroy_node()
        rclpy.try_shutdown()


if __name__ == '__main__':
    main()
