"""Simulator bridge + RViz + a minimal Nav2 stack (planner, DWB controller, behaviors, BT navigator)
driving the root robot, plus a node that sends each scenario goal to Nav2.

  ros2 launch cohuro_bridge nav2.launch.py
  ros2 launch cohuro_bridge nav2.launch.py scenario:=doorway params_file:=/path/to/my_nav2.yaml

In the simulator, the robot must use the planner "External (ROS 2 cmd_vel)" (the ros_nav2 scenario
already does). Map -> odom is published by the bridge (perfect localization), so no AMCL is needed.
"""
import os
import tempfile

from ament_index_python.packages import get_package_share_directory
from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument, IncludeLaunchDescription, OpaqueFunction
from launch.launch_description_sources import PythonLaunchDescriptionSource
from launch.substitutions import LaunchConfiguration
from launch_ros.actions import Node


def nav2_nodes(context):
    # Planner plugin names changed from "pkg/Class" to "pkg::Class" after Humble. The params file uses the old form;
    # on newer distros a copy with the new form is written to a temporary file and used instead.
    src = LaunchConfiguration('params_file').perform(context)
    text = open(src).read()
    distro = os.environ.get('ROS_DISTRO', 'humble').lower()
    if distro not in ('foxy', 'galactic', 'humble'):
        text = text.replace('nav2_navfn_planner/NavfnPlanner', 'nav2_navfn_planner::NavfnPlanner')
    fd, params = tempfile.mkstemp(prefix='cohuro_nav2_', suffix='.yaml')
    with os.fdopen(fd, 'w') as f:
        f.write(text)
    common = dict(output='screen', parameters=[params, {'use_sim_time': True}])
    return [
        Node(package='nav2_controller', executable='controller_server', name='controller_server', **common),
        Node(package='nav2_planner', executable='planner_server', name='planner_server', **common),
        Node(package='nav2_behaviors', executable='behavior_server', name='behavior_server', **common),
        Node(package='nav2_bt_navigator', executable='bt_navigator', name='bt_navigator', **common),
        # Brings the four Nav2 servers above up in order (node_names in nav2_params.yaml).
        Node(package='nav2_lifecycle_manager', executable='lifecycle_manager', name='lifecycle_manager_navigation', **common),
    ]


def generate_launch_description():
    share = get_package_share_directory('cohuro_bridge')
    a = LaunchConfiguration
    return LaunchDescription([
        DeclareLaunchArgument('params_file', default_value=os.path.join(share, 'config', 'nav2_params.yaml')),
        DeclareLaunchArgument('scenario', default_value='ros_nav2'),
        DeclareLaunchArgument('rviz', default_value='true'),
        DeclareLaunchArgument('open_browser', default_value='true'),
        DeclareLaunchArgument('browser', default_value='auto', description='auto | nvidia | default | none, as in sim.launch.py'),
        DeclareLaunchArgument('http_port', default_value='8080'),
        DeclareLaunchArgument('ws_port', default_value='9095'),
        IncludeLaunchDescription(
            PythonLaunchDescriptionSource(os.path.join(share, 'launch', 'sim.launch.py')),
            launch_arguments={'scenario': a('scenario'), 'rviz': a('rviz'), 'open_browser': a('open_browser'), 'browser': a('browser'),
                              'http_port': a('http_port'), 'ws_port': a('ws_port'), 'controller': 'none'}.items()),
        OpaqueFunction(function=nav2_nodes),
        Node(package='cohuro_bridge', executable='goal_sender', name='cohuro_goal_sender', output='screen',
             parameters=[{'use_sim_time': True}]),
    ])
