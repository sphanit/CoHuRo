# Third-party notices

SocNav Sim includes the following third-party software and assets. Everything else in this repository is the
project's own work.

## Software

| Component | Where | Licence | Source |
|---|---|---|---|
| three.js r160 | `web/vendor/three/` | MIT (`web/vendor/three/LICENSE`) | https://github.com/mrdoob/three.js |
| urdf-loader | `web/js/urdf/` | Apache-2.0 (`web/js/urdf/LICENSE`) | https://github.com/gkjohnson/urdf-loaders |

## Robot models

| Component | Where | Licence | Source |
|---|---|---|---|
| TurtleBot3 Burger description (URDF, meshes) by ROBOTIS | `web/robots/turtlebot3_burger/` | Apache-2.0 (`LICENSE` in that folder) | https://github.com/ROBOTIS-GIT/turtlebot3 |

## Characters and animation

| Component | Where | Licence | Source |
|---|---|---|---|
| MakeHuman system assets: base mesh and body shapes, skins, eyes, eyebrows, eyelashes, hair, clothes, shoes, proxy mesh | baked into `web/assets/people/*.glb` | CC0 1.0 (released as CC0 by the MakeHuman team in September 2020) | http://files.makehumancommunity.org/asset_packs/makehuman_system_assets/ |
| Universal Animation Library (Standard) by Quaternius: its skeleton, which all characters use, and the Walk, Walk Formal, Sitting Idle and Sitting Talking clips | `web/assets/anim/ual.glb`, baked into `web/assets/people/*.glb`; `tools/people/ual_skeleton.glb` | CC0 1.0 | https://quaternius.itch.io/universal-animation-library |

The characters were generated with MPFB (MakeHuman for Blender, GPL-3.0-or-later) and Blender (GPL-2.0-or-later)
using the scripts in `tools/people/`. Neither tool is included here, and their licences do not apply to the
generated characters.

The standing, talking, jogging and running clips (`web/assets/anim/stand_run.glb`, made by `tools/people/make_clips.py`), the
procedural animation in `web/js/motion.js` (nods, head shakes, fallback clips) and the scripts in `tools/people/`
are the project's own.

## Textures and skies

| Component | Where | Licence | Source |
|---|---|---|---|
| HDR skies: Royal Esplanade, Venice Sunset, Pedestrian Overpass, Moonless Golf | `web/assets/*.hdr` | CC0 1.0 | https://polyhaven.com/hdris |
| "Wood Floor" by Dimitrios Savva (diffuse, normal and roughness maps, 1K) | `web/assets/wood_floor_*.jpg` | CC0 1.0 | https://polyhaven.com/a/wood_floor |

Paths are relative to `ros2_ws/src/socnav_bridge/`.

## Downloaded on your machine, not included

`tools/tts/setup_piper.py` downloads these into `~/.local/share/socnav_sim/piper` when you run it. They are not part of this project and are not redistributed with it. The simulator runs Piper as a separate program.

| Component | Licence | Source |
|---|---|---|
| Piper text to speech (`piper-tts` 1.8.0, in its own virtual environment) | GPL-3.0-or-later | https://github.com/OHF-voice/piper1-gpl |
| Piper voices (en_US lessac, amy, kristin, ryan, joe, john, hfc_female, hfc_male; en_GB jenny_dioco, alan) | Each voice's own licence, on its `MODEL_CARD` | https://huggingface.co/rhasspy/piper-voices |
