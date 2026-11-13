#!/usr/bin/env python3
"""Count the sensor messages the simulator publishes, as RViz or a robot's software would receive them.

Subscribes (best effort) to every LaserScan and PointCloud2 topic, and to the camera topics asked for, and prints the
messages received so far per topic as one line of JSON a second. Used by tools/bench_sensors.mjs.

  python3 tools/ros/count_topics.py                 # lidars only
  python3 tools/ros/count_topics.py --images raw    # and raw colour and depth images
  python3 tools/ros/count_topics.py --images jpeg   # and compressed colour images
  python3 tools/ros/count_topics.py --images raw --reliable   # reliable subscriptions, which lose no image
"""
import argparse
import json
import sys

import rclpy
from rclpy.node import Node
from rclpy.qos import qos_profile_sensor_data
from sensor_msgs.msg import CompressedImage, Image, LaserScan, PointCloud2

TYPES = {'sensor_msgs/msg/LaserScan': LaserScan, 'sensor_msgs/msg/PointCloud2': PointCloud2,
         'sensor_msgs/msg/Image': Image, 'sensor_msgs/msg/CompressedImage': CompressedImage}


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--images', choices=['none', 'raw', 'jpeg', 'all'], default='none')
    ap.add_argument('--reliable', action='store_true', help='subscribe reliably (as RViz does for images) instead of best effort')
    args = ap.parse_args()
    want = {'sensor_msgs/msg/LaserScan', 'sensor_msgs/msg/PointCloud2'}
    if args.images in ('raw', 'all'):
        want.add('sensor_msgs/msg/Image')
    if args.images in ('jpeg', 'all'):
        want.add('sensor_msgs/msg/CompressedImage')

    rclpy.init()
    node = Node('cohuro_count_topics')
    counts, subs = {}, {}

    def discover():
        for name, types in node.get_topic_names_and_types():
            if name in subs or not types or types[0] not in want:
                continue
            counts[name] = 0
            subs[name] = node.create_subscription(TYPES[types[0]], name, lambda _msg, n=name: counts.__setitem__(n, counts[n] + 1), 10 if args.reliable else qos_profile_sensor_data)

    def report():
        discover()
        print(json.dumps(counts), flush=True)

    node.create_timer(1.0, report)
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, rclpy.executors.ExternalShutdownException):
        pass
    sys.exit(0)


if __name__ == '__main__':
    main()
