"""Start the simulator bridge (and the simulator web page), RViz, and optionally an example controller.

  ros2 launch cohuro_bridge sim.launch.py
  ros2 launch cohuro_bridge sim.launch.py scenario:=ros_nav2 controller:=reactive
  ros2 launch cohuro_bridge sim.launch.py scenario:=talk_ros tts_engine:=festival
  ros2 launch cohuro_bridge sim.launch.py browser:=default      # the page in the desktop's own browser (xdg-open)
"""
import os

from ament_index_python.packages import get_package_share_directory
from launch import LaunchDescription
from launch.actions import DeclareLaunchArgument, ExecuteProcess, LogInfo, OpaqueFunction, TimerAction
from launch.conditions import IfCondition
from launch.substitutions import LaunchConfiguration, PythonExpression
from launch_ros.actions import Node
from launch_ros.parameter_descriptions import ParameterValue


def _open_page(context, url):
    """Open the page on the right GPU (see cohuro_bridge/browser.py): browser:=auto | nvidia | default."""
    from cohuro_bridge import browser
    a = LaunchConfiguration
    if a('open_browser').perform(context).lower() not in ('true', '1', 'yes'):
        return []
    url = ''.join(u if isinstance(u, str) else u.perform(context) for u in url)
    kind, how, note = browser.plan(url, a('browser').perform(context))
    out = [LogInfo(msg=note)] if note else []
    if kind == 'nvidia':
        cmd, env = how
        return out + [ExecuteProcess(cmd=cmd, additional_env=env, output='log')]
    return out + ([ExecuteProcess(cmd=['xdg-open', url], output='log')] if kind == 'default' else [])


def generate_launch_description():
    share = get_package_share_directory('cohuro_bridge')
    a = LaunchConfiguration
    # The page opens the scenario named in the URL hash, e.g. http://localhost:8080/#ros_nav2.
    url = ['http://localhost:', a('http_port'), '/#', a('scenario')]
    return LaunchDescription([
        DeclareLaunchArgument('ws_port', default_value='9095', description='WebSocket port the page connects to'),
        DeclareLaunchArgument('http_port', default_value='8080', description='Port serving the simulator page'),
        DeclareLaunchArgument('scenario', default_value='ros_nav2', description='Scenario the page opens with'),
        DeclareLaunchArgument('root_robot', default_value='auto', description='Robot on root topics (auto = first robot)'),
        DeclareLaunchArgument('pose_robot', default_value='auto', description='Robot whose pose is on /robot_pose (auto = the root robot, none = no robot)'),
        DeclareLaunchArgument('cmd_vel_stamped', default_value='false', description='Expect geometry_msgs/TwistStamped on cmd_vel'),
        DeclareLaunchArgument('web_root', default_value='', description='Override the folder with the simulator page'),
        DeclareLaunchArgument('rviz', default_value='true'),
        DeclareLaunchArgument('open_browser', default_value='true', description='Open the simulator page in a browser'),
        DeclareLaunchArgument('browser', default_value='auto',
                              description='auto | nvidia | default | none: nvidia opens the page in a Chrome of its own on '
                                          'the NVIDIA GPU; auto does so when the desktop runs on another GPU (PRIME '
                                          'on-demand), else uses xdg-open like default'),
        DeclareLaunchArgument('controller', default_value='none', description='none | reactive (example controller for the root robot)'),
        DeclareLaunchArgument('tts_engine', default_value='auto', description='Text to speech for scripted lines: auto | espeak-ng | espeak | pico2wave | festival | piper | none'),
        DeclareLaunchArgument('piper_model', default_value='', description='Voice model (.onnx) for a separately installed piper program; not needed after tools/tts/setup_piper.py'),
        DeclareLaunchArgument('audio_rate', default_value='16000', description='Sample rate of raw PCM on audio topics'),
        DeclareLaunchArgument('human_topics', default_value='true', description='audio / audio_text topics for every person'),

        Node(package='cohuro_bridge', executable='bridge', name='cohuro_bridge', output='screen',
             parameters=[{'ws_port': ParameterValue(a('ws_port'), value_type=int),
                          'http_port': ParameterValue(a('http_port'), value_type=int),
                          'root_robot': ParameterValue(a('root_robot'), value_type=str),
                          'pose_robot': ParameterValue(a('pose_robot'), value_type=str),
                          'cmd_vel_stamped': ParameterValue(a('cmd_vel_stamped'), value_type=bool),
                          'web_root': ParameterValue(a('web_root'), value_type=str),
                          'tts_engine': ParameterValue(a('tts_engine'), value_type=str),
                          'piper_model': ParameterValue(a('piper_model'), value_type=str),
                          'audio_rate': ParameterValue(a('audio_rate'), value_type=int),
                          'human_topics': ParameterValue(a('human_topics'), value_type=bool)}]),
        Node(package='rviz2', executable='rviz2', name='rviz2', output='log',
             arguments=['-d', os.path.join(share, 'rviz', 'cohuro.rviz')],
             parameters=[{'use_sim_time': True}], condition=IfCondition(a('rviz'))),
        Node(package='cohuro_bridge', executable='reactive_controller', name='reactive_controller', output='screen',
             parameters=[{'use_sim_time': True}],
             condition=IfCondition(PythonExpression(["'", a('controller'), "' == 'reactive'"]))),
        LogInfo(msg=['Simulator page: ', *url]),
        # Wait two seconds so the bridge's web server is up before the browser opens the page.
        TimerAction(period=2.0, actions=[OpaqueFunction(function=_open_page, kwargs={'url': url})]),
    ])
