#!/usr/bin/env bash
# Rebuild the pedestrian characters (web/assets/people/) and, with UAL set, their clips (web/assets/anim/ual.glb).
#
#   BLENDER=/path/to/blender [UAL=/path/to/UAL1_Standard.glb] tools/people/build_people.sh [key ...]
#
# Needs:
#   - Blender 4.2 or newer with the MPFB extension (https://extensions.blender.org/add-ons/mpfb/) installed and
#     enabled, and the MakeHuman "system assets" pack (CC0, http://files.makehumancommunity.org/asset_packs/
#     makehuman_system_assets/) copied into MPFB's user data folder (Blender: MPFB's preferences show where).
#   - Python 3 with numpy.
#   - UAL (optional): the Universal Animation Library's Unreal-Godot/UAL1_Standard.glb (Quaternius, CC0,
#     https://quaternius.itch.io/universal-animation-library), to cut the skeleton and clips again.
# Characters are listed in tools/people/people.json; with keys, only those are rebuilt.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WEB="$HERE/../../ros2_ws/src/socnav_bridge/web/assets"
BLENDER="${BLENDER:-blender}"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

if [ -n "${UAL:-}" ]; then
  mkdir -p "$WEB/anim"
  python3 "$HERE/trim_ual.py" "$UAL" "$HERE/ual_skeleton.glb" Idle_Loop
  # speeds: the library's root-motion version of each clip, root travel / duration
  python3 "$HERE/trim_ual.py" "$UAL" "$WEB/anim/ual.glb" \
    Walk_Loop=walk:0.975,Walk_Formal_Loop=walk_formal:0.975,Sitting_Idle_Loop=sit,Sitting_Talking_Loop=sit_talk
fi
SKEL="$HERE/ual_skeleton.glb"
# this project's standing, talking, jogging and running clips, on the same skeleton
python3 "$HERE/make_clips.py" "$SKEL" "$WEB/anim/stand_run.glb"

"$BLENDER" --background --python "$HERE/blender_people.py" -- "$HERE/people.json" "$TMP" "$@"
mkdir -p "$WEB/people"
for f in "$TMP"/*.glb; do
  python3 "$HERE/fit_skeleton.py" "$f" "$SKEL" "$WEB/people/$(basename "$f")"
done
python3 - "$HERE/people.json" "$WEB/people/index.json" <<'PY'
import json, sys
specs = json.load(open(sys.argv[1]))
rows = [{'file': s['key'] + '.glb', 'category': s['category'], **({'formal': True} if s.get('formal') else {})} for s in specs]
open(sys.argv[2], 'w').write('[\n' + ',\n'.join('  ' + json.dumps(r) for r in rows) + '\n]\n')
PY
echo "Characters written to $WEB/people"
