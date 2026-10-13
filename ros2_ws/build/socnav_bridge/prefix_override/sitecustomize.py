import sys
if sys.prefix == '/usr':
    sys.real_prefix = sys.prefix
    sys.prefix = sys.exec_prefix = '/home/phani/HRI_Sim/development version/HRI_SIm/socnav_sim/ros2_ws/install/socnav_bridge'
