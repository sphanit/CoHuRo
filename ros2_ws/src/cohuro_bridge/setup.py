import os
from glob import glob

from setuptools import setup

package_name = 'cohuro_bridge'


def tree(src):
    """Install a whole directory (the simulator web page) under share/<package>/."""
    out = {}
    for root, _, files in os.walk(src):
        if files:
            out.setdefault(os.path.join('share', package_name, root), []).extend(os.path.join(root, f) for f in files)
    return list(out.items())


setup(
    name=package_name,
    version='0.4.0',
    packages=[package_name],
    data_files=[
        ('share/ament_index/resource_index/packages', ['resource/' + package_name]),
        ('share/' + package_name, ['package.xml']),
        ('share/' + package_name + '/launch', glob('launch/*.py')),
        ('share/' + package_name + '/config', glob('config/*')),
        ('share/' + package_name + '/rviz', glob('rviz/*')),
    ] + tree('web'),
    install_requires=['setuptools'],
    zip_safe=True,
    maintainer='cohuro',
    maintainer_email='you@example.com',
    description='ROS 2 bridge for CoHuRo, the browser simulator for humans and robots sharing space',
    license='MIT',
    entry_points={
        'console_scripts': [
            'bridge = cohuro_bridge.bridge_node:main',
            'goal_sender = cohuro_bridge.goal_sender:main',
            'reactive_controller = cohuro_bridge.reactive_controller:main',
        ],
    },
)
