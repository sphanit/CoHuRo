# Characters and animation

This page is about the people's bodies: what the characters are, how they are animated, and how to add your own. Their behaviour (where they walk, what tasks they do) is in [People](people.md).

## The built-in characters

- **Who**: seven men, seven women, four children and four older people (two of the men and two of the women are older too), plus a mannequin. Two are higher-detail "hero" characters (`man_hero`, `woman_hero`).
- **Made from**: MakeHuman's CC0 assets (body shapes, skins, hair, clothes with normal maps, shoes), generated in Blender with the MPFB extension and rigged on the skeleton of the Universal Animation Library (Quaternius, CC0).
- **Size**: men are about 1.76 m tall and women about 1.64 m (older people 5 cm less, children their own height of 1.1 to 1.25 m), each varied a little.
- **Who gets which**: a group's `Appearance` picks the category; within it, each person's body is picked by their random tint, so a scenario always looks the same.

The characters are listed in `tools/people/people.json` and built by `tools/people/build_people.sh` (see [Adding your own characters](#adding-your-own-characters)).

## How they move

- **Walking** uses the animation library's clips (a formal walk for the suited characters); **sitting** (idle, and talking at a table) is the library's too.
- **Standing, talking, jogging and running** are this project's own clips (`tools/people/make_clips.py`), keyed on the same skeleton: planted feet that roll from heel to toe and are reached by inverse kinematics, so they don't slide; weight shifting from leg to leg while standing, with hand gestures, nods and glances in conversation; a forward lean, flight phase and counter-rotating chest when running.
- **Speed**: people blend from walking to jogging above about 1.75 m/s and to a full run above about 3 m/s. Every clip plays at the speed its feet were made for, scaled to the person's size and pace.
- **Laid over the clips** is this project's procedural motion (`web/js/motion.js` and `web/js/render.js`, the hands placed by two-bone inverse kinematics): nods and head shakes, looking at robots, holding a phone, carrying a box, pushing a walking frame and typing. Older people walk with a slight stoop.
- **On stairs** people step from tread to tread. Each foot is put on its own tread by inverse kinematics, flat while it carries weight and rolling onto its ball as it pushes off. Going up, a swinging foot lifts before it moves forward (clearing the step's edge); going down, it moves forward before it drops. The walk clip is kept in step with the feet so the arms swing with them, the body is lowered when a leg would otherwise have to stretch too far, and people lean into the climb, look down at the steps and hold the rail when it is within reach.
- **Seated** people are fitted to their seat from their own body: the renderer poses them in the seated clip, finds the underside of their hips on the mesh and puts it on the seat, with the hips over its middle. This works for any body size, including characters you add. Their hands stay on top of their thighs rather than inside them, and above the desk or table in front of them; forearms rest on the surface at the depth of the sleeve. People at a desk type with the keyboard within easy reach, and stop typing while they speak. Seats at round tables are as far from the table's edge as desk chairs are from the desk (21 cm).
- **Waving**: calling a robot over, the right hand waves beside the head with the palm forward. The arm is posed from its rest pose with a fixed elbow direction, so the hand never flips over.

The clips come from the library's `UAL1_Standard.glb` ([download the library](https://quaternius.itch.io/universal-animation-library)): `UAL=/path/to/UAL1_Standard.glb tools/people/build_people.sh` cuts `web/assets/anim/ual.glb` again, and `python3 tools/people/make_clips.py tools/people/ual_skeleton.glb ros2_ws/src/socnav_bridge/web/assets/anim/stand_run.glb` rebuilds the project's own clips. The numbers of those clips, such as stride, lean and arm swing, are at the bottom of `make_clips.py`.

## How they look

- **Baked texture work**, done in Blender with Cycles on the finished figure: ambient occlusion (eye sockets and eyelids, under collars and hems, between the fingers), the hair's colour on the scalp under it, skin pores, fine creases and roughness, and detailed eyes with natural iris colours. The hero characters add 2K textures and a subdivided body and clothes.
- **Skin** is shaded in the browser with a soft, reddish fall-off of light past the shadow line (an approximation of light scattering under the skin).
- **Hair** is drawn as a cut-out that writes depth (so its cards hide each other correctly), plus a blended pass for its soft edges.
- **Clothing colours** differ per person, picked from a palette of everyday colours by their random tint. The main top, a second top (a shirt under a jacket) and the trousers or skirt each change colour, keeping the fabric's shading, weave and folds; prints, piping, buttons and a white shirt under a jacket keep theirs. About a third keep the outfit's own colours, and a matching top and bottom (a suit) stay matched. The palettes are `CLOTH` in `web/js/render.js`.

## Adding your own characters

New characters are made the same way as the built-in ones: with MPFB (MakeHuman for Blender), described by an entry in `tools/people/people.json` and built by `tools/people/build_people.sh`. The build puts them on the animation library's skeleton, so they walk, jog, run, stand, talk and sit like everyone else, and get the same baked textures, seat fitting and clothing colours.

**1. Install the tools** (once): Blender 4.2 or newer with the [MPFB extension](https://extensions.blender.org/add-ons/mpfb/), and the [MakeHuman system asset pack](http://files.makehumancommunity.org/asset_packs/makehuman_system_assets/) (CC0) copied into MPFB's user data folder; MPFB's preferences in Blender show where that folder is. The build also needs Python 3 with numpy.

**2. Design the character in MPFB and save it.**

- In Blender, create a human with MPFB and shape it: the macro sliders (gender, age, muscle, weight, height, proportions, ethnicity), any detail sliders (face, nose, torso…), a skin, an eye colour (an eye material), eyebrows, eyelashes, hair and clothes.
- In MPFB's sidebar tab, open **Manage save files → Human save files**, type a name without spaces and click **Save new presets**. MPFB writes `human.<name>.json` to its config folder (on Linux `~/.config/blender/<version>/extensions/.user/user_default/mpfb/config/`).
- Copy that file next to `people.json`, for example into `tools/people/saved/`.

A `.mhm` file saved by the MakeHuman 1.x desktop program works the same way.

**3. Add an entry to `tools/people/people.json`** that points at the file:

```json
{ "key": "woman_nurse", "category": "woman", "from": "saved/human.nurse.json" }
```

The build reads the sliders and assets from the file. Fields you give in the entry win over the file's, so you can still add `hero`, `edit` or `formal`, or change one thing (`"eyes": "blue"`); `macro` is merged slider by slider.

You can also skip the saved file and write every field yourself:

```json
{
  "key": "woman_nurse",
  "category": "woman",
  "macro": { "gender": 0, "age": 0.55, "weight": 0.5, "muscle": 0.5, "height": 0.45,
             "race": { "caucasian": 0.5, "african": 0.5, "asian": 0 } },
  "skin": "young_caucasian_female",
  "eyes": "brown",
  "hair": "ponytail01",
  "clothes": ["female_casualsuit01", "shoes05"]
}
```

An asset's name is its folder in MPFB's user data folder, for example `hair/ponytail01` → `"ponytail01"`.

**4. Build it**, with the entry's key (or no key to rebuild every character):

```bash
BLENDER=/path/to/blender tools/people/build_people.sh woman_nurse
```

This writes `web/assets/people/woman_nurse.glb` and rewrites `web/assets/people/index.json` from the whole of `people.json`.

**5. Reload the page.** People whose `Appearance` matches the character's `category` can now be drawn with it.

> [!TIP]
> With the ROS 2 launch, run `colcon build` before reloading, so the new file is installed.

What a saved file brings with it:

| Carried over | Not carried over |
|---|---|
| Macro and detail sliders | Colour adjustments and makeup made in MPFB (use `edit` instead) |
| Skin | Procedural eye colours |
| Eye colour, when it is an eye material | Expressions |
| Eyebrows, eyelashes, hair and clothes | A body proxy, teeth and tongue |

Assets are matched to MPFB's data folder by their UUID, then by name, so MakeHuman's names (`HighPolyEyes`, `Eyelashes01`) are found too. The skeleton is always the one the simulator needs.

> [!NOTE]
> When something can't be used (an asset, skin or detail slider that isn't installed, a body proxy, procedural eyes), the build prints a `NOTE` line naming it and leaves it out. A file without a skin needs `"skin"` in the entry: MakeHuman's default skin is not one of the asset pack's.

Fields of a `people.json` entry:

| Field | Default | Meaning |
|---|---|---|
| `key` | (required) | File name of the character (`<key>.glb`), and the name to build it by |
| `from` | | A character saved by MPFB (`human.<name>.json`) or MakeHuman (`.mhm`), relative to `people.json`. Fills in every field below that the entry doesn't give. |
| `category` | (required) | `man`, `woman`, `child`, `elder` or `mannequin`, or a list (`["man", "elder"]`): which `Appearance` settings pick it. `Mixed` draws from men, women, older people and mannequins; `Families` from men, women and children. |
| `macro` | all 0.5 | MPFB's macro sliders, 0 to 1: `gender` (0 female, 1 male), `age` (0.5 is a young adult, 1 the oldest), `weight`, `muscle`, `height`, `proportions`, `cupsize`, `firmness`, and `race` with weights for `african`, `asian` and `caucasian` (default a third each) |
| `skin` | (required, or from `from`) | Skin asset, from `skins/`: its folder name, or its path inside `skins/` when the file is named differently |
| `targets` | none | MakeHuman's detail sliders: `[{"target": "nose-scale-horiz-incr", "value": 0.5}, ...]`, named as the files in MPFB's `data/targets/` folder without `.target.gz` (`nose/nose-scale-horiz-incr.target.gz` → `nose-scale-horiz-incr`) |
| `skin_mix` | | Other skins blended in: `[["middleage_african_female", 0.3], ...]`, for a tone between the stock ones |
| `eyes` | `brown` | Eye colour: an eye material from `eyes/materials/` (`blue`, `brownlight`…); `brown` and `green` are toned-down versions made by the build |
| `eyebrows`, `eyelashes` | `eyebrow001`, `eyelashes01` | Assets from `eyebrows/` and `eyelashes/` |
| `hair` | none | Asset from `hair/` |
| `clothes` | none | Assets from `clothes/`, shoes included, in the order they are put on |
| `formal` | false | Walks with the library's formal walk (the suited characters) |
| `hero` | false | 2K textures and a subdivided body and clothes, about 9 MB instead of 3 MB |
| `edit` | | Repaint textures, per asset name: cover a printed logo (`patch`), recolour pieces of clothing (`recolor`), tint hair or irises (`tint`, `tint_colour`), grey hair (`grey`). `edit_pixels` in `tools/people/blender_people.py` describes each option. |
| `plain`, `proxy` | | Used by the mannequin: one flat colour instead of a skin, and a low-poly proxy mesh from `proxymeshes/` instead of the detailed body |

Within a category, each person's body is picked by their random tint, which comes from a random stream separate from the simulation. Adding a character can change who wears which body, but never trajectories or metrics.

Assets from the MakeHuman system pack are CC0. If you use assets from elsewhere, check their licences before you share the characters.
