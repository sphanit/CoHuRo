# Characters and animation

This page is about the bodies of the people. It explains what the characters are, how they are animated and how to add your own. Their behaviour, such as where they walk and which tasks they do, is described in [People](people.md).

## The built-in characters

- **Who.** There are seven men, seven women, four children and four older people, plus a mannequin. Two of the men and two of the women are also older. Two characters have a higher level of detail, and they are called the "hero" characters (`man_hero`, `woman_hero`).
- **Made from.** The characters are made from the CC0 assets of MakeHuman (body shapes, skins, hair, clothes with normal maps and shoes). They are generated in Blender with the MPFB extension and rigged on the skeleton of the Universal Animation Library (Quaternius, CC0).
- **Size.** Men are about 1.76 m tall and women about 1.64 m, and each person varies a little. Older people are 5 cm shorter, and children have their own height of 1.1 to 1.25 m.
- **Who gets which.** The `Appearance` of a group picks the category. Within the category, each person's body is picked by their random tint, so that a scenario always looks the same.

The characters are listed in `tools/people/people.json` and built by `tools/people/build_people.sh` (see [Adding your own characters](#adding-your-own-characters)).

## How they move

- **Walking** uses the clips of the animation library, with a formal walk for the characters in suits. **Sitting** (idle, and talking at a table) also comes from the library.
- **Standing, talking, jogging and running** are this project's own clips (`tools/people/make_clips.py`), keyed on the same skeleton. The feet are planted, roll from heel to toe and are reached by inverse kinematics, so that they don't slide. While standing, people shift their weight from leg to leg, and in conversations they also make hand gestures, nod and glance. When running, they lean forward, have a flight phase and counter-rotate the chest.
- **Speed.** People blend from walking to jogging above about 1.75 m/s, and to a full run above about 3 m/s. Every clip plays at the speed for which its feet were made, scaled to the person's size and pace.
- **Procedural motion** is laid over the clips (`web/js/motion.js` and `web/js/render.js`), and the hands are placed by two-bone inverse kinematics. It adds nods and head shakes, looking at robots, holding a phone, carrying a box, pushing a walking frame and typing. Older people also walk with a slight stoop.
- **On stairs**, people step from tread to tread.
  - Each foot is put on its own tread by inverse kinematics. It stays flat while it carries weight and rolls onto its ball as it pushes off.
  - When going up, a swinging foot lifts before it moves forward, so that it clears the edge of the step. When going down, it moves forward before it drops.
  - The walk clip is kept in step with the feet, so that the arms swing with them. The body is lowered when a leg would otherwise have to stretch too far.
  - People lean into the climb, look down at the steps and hold the rail when it is within reach.
- **Seated** people are fitted to their seat from their own body.
  - The renderer poses them in the seated clip, finds the underside of their hips on the mesh and puts it on the seat, with the hips over its middle. This works for any body size, including the characters you add.
  - Their hands stay on top of their thighs rather than inside them, and above the desk or table in front of them. Their forearms rest on the surface at the depth of the sleeve.
  - People at a desk type with the keyboard within easy reach, and they stop typing while they speak.
  - Seats at round tables are as far from the edge of the table as desk chairs are from the desk (21 cm).
- **Waving.** When a person calls a robot over, the right hand waves beside the head with the palm forward. The arm is posed from its rest pose with a fixed elbow direction, so that the hand never flips over.

The clips come from the library's `UAL1_Standard.glb` ([download the library](https://quaternius.itch.io/universal-animation-library)). `UAL=/path/to/UAL1_Standard.glb tools/people/build_people.sh` cuts `web/assets/anim/ual.glb` again, and `python3 tools/people/make_clips.py tools/people/ual_skeleton.glb ros2_ws/src/cohuro_bridge/web/assets/anim/stand_run.glb` rebuilds the project's own clips. The numbers of those clips, such as the stride, the lean and the arm swing, are at the bottom of `make_clips.py`.

## How they look

- **Baked textures** are made in Blender with Cycles on the finished figure. They add ambient occlusion in the eye sockets and eyelids, under collars and hems, and between the fingers. They also add the colour of the hair on the scalp under it, skin pores, fine creases and roughness, and detailed eyes with natural iris colours. The hero characters also have 2K textures and a subdivided body and clothes.
- **Skin** is shaded in the browser with a soft, reddish fall-off of light past the shadow line. This approximates the scattering of light under the skin.
- **Hair** is drawn as a cut-out that writes depth, so that its cards hide each other correctly. A second, blended pass draws its soft edges.
- **Clothing colours** differ from person to person, and they are picked from a palette of everyday colours by the person's random tint.
  - The main top, a second top (a shirt under a jacket) and the trousers or skirt each change colour, while the fabric keeps its shading, weave and folds.
  - Prints, piping, buttons and a white shirt under a jacket keep their own colours.
  - About a third of the people keep the outfit's own colours, and a matching top and bottom (a suit) stay matched.
  - The palettes are `CLOTH` in `web/js/render.js`.

## Adding your own characters

New characters are made in the same way as the built-in ones. They are designed with MPFB (MakeHuman for Blender), described by an entry in `tools/people/people.json`, and built by `tools/people/build_people.sh`. The build puts them on the skeleton of the animation library, so that they walk, jog, run, stand, talk and sit like everyone else. They also get the same baked textures, seat fitting and clothing colours.

**1. Install the tools once.** You need Blender 4.2 or newer with the [MPFB extension](https://extensions.blender.org/add-ons/mpfb/). Further, copy the [MakeHuman system asset pack](http://files.makehumancommunity.org/asset_packs/makehuman_system_assets/) (CC0) into the user data folder of MPFB, which is shown in the MPFB preferences in Blender. The build also needs Python 3 with numpy.

**2. Design the character in MPFB and save it.**

- In Blender, create a human with MPFB and shape it. Set the macro sliders (gender, age, muscle, weight, height, proportions, ethnicity) and any detail sliders (face, nose, torso and so on). Then choose a skin, an eye colour (an eye material), eyebrows, eyelashes, hair and clothes.
- In the sidebar tab of MPFB, open **Manage save files → Human save files**, type a name without spaces and click **Save new presets**. MPFB writes `human.<name>.json` to its config folder, which on Linux is `~/.config/blender/<version>/extensions/.user/user_default/mpfb/config/`.
- Copy that file next to `people.json`, for example into `tools/people/saved/`.

A `.mhm` file saved by the MakeHuman 1.x desktop program works in the same way.

**3. Add an entry to `tools/people/people.json`** that points at the file, as follows.

```json
{ "key": "woman_nurse", "category": "woman", "from": "saved/human.nurse.json" }
```

The build reads the sliders and assets from the file. The fields you give in the entry win over those of the file. Hence, you can still add `hero`, `edit` or `formal`, or change one thing such as `"eyes": "blue"`. The `macro` field is merged slider by slider.

You can also skip the saved file and write every field yourself, as in this example.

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

The name of an asset is its folder in the user data folder of MPFB. For example, `hair/ponytail01` is named `"ponytail01"`.

**4. Build the character** with the key of its entry. Without a key, every character is rebuilt.

```bash
BLENDER=/path/to/blender tools/people/build_people.sh woman_nurse
```

This writes `web/assets/people/woman_nurse.glb` and rewrites `web/assets/people/index.json` from the whole of `people.json`.

**5. Reload the page.** People whose `Appearance` matches the `category` of the character can now be drawn with it.

> [!TIP]
> With the ROS 2 launch, run `colcon build` before reloading, so that the new file is installed.

The table below shows what a saved file brings with it.

| Carried over | Not carried over |
|---|---|
| Macro and detail sliders | Colour adjustments and makeup made in MPFB (use `edit` instead) |
| Skin | Procedural eye colours |
| Eye colour, when it is an eye material | Expressions |
| Eyebrows, eyelashes, hair and clothes | A body proxy, teeth and tongue |

Assets are matched to the data folder of MPFB by their UUID first and then by their name. Therefore, the names used by MakeHuman (`HighPolyEyes`, `Eyelashes01`) are found too. The skeleton is always the one the simulator needs.

> [!NOTE]
> When something can't be used, the build prints a `NOTE` line that names it and leaves it out. This happens with an asset, a skin or a detail slider that isn't installed, with a body proxy and with procedural eyes. A file without a skin needs `"skin"` in the entry, because the default skin of MakeHuman is not part of the asset pack.

The fields of a `people.json` entry are listed below.

| Field | Default | Meaning |
|---|---|---|
| `key` | (required) | File name of the character (`<key>.glb`), which is also the name used to build it |
| `from` | | A character saved by MPFB (`human.<name>.json`) or by MakeHuman (`.mhm`), relative to `people.json`. It fills in every field below that the entry doesn't give. |
| `category` | (required) | It is `man`, `woman`, `child`, `elder` or `mannequin`, or a list such as `["man", "elder"]`. It decides which `Appearance` settings pick the character. `Mixed` draws from men, women, older people and mannequins, and `Families` draws from men, women and children. |
| `macro` | all 0.5 | The macro sliders of MPFB, from 0 to 1. They are `gender` (0 is female, 1 is male), `age` (0.5 is a young adult, 1 the oldest), `weight`, `muscle`, `height`, `proportions`, `cupsize` and `firmness`. Further, `race` has weights for `african`, `asian` and `caucasian` (a third each by default). |
| `skin` | (required, or from `from`) | Skin asset from `skins/`. It is the folder name, or the path inside `skins/` when the file is named differently. |
| `targets` | none | The detail sliders of MakeHuman, such as `[{"target": "nose-scale-horiz-incr", "value": 0.5}, ...]`. They are named after the files in the `data/targets/` folder of MPFB without `.target.gz`, so that `nose/nose-scale-horiz-incr.target.gz` becomes `nose-scale-horiz-incr`. |
| `skin_mix` | | Other skins blended in, such as `[["middleage_african_female", 0.3], ...]`, for a tone between the stock skins |
| `eyes` | `brown` | The eye colour is an eye material from `eyes/materials/` (`blue`, `brownlight` and so on). `brown` and `green` are toned-down versions made by the build. |
| `eyebrows`, `eyelashes` | `eyebrow001`, `eyelashes01` | Assets from `eyebrows/` and `eyelashes/` |
| `hair` | none | Asset from `hair/` |
| `clothes` | none | Assets from `clothes/`, shoes included, in the order in which they are put on |
| `formal` | false | The character walks with the formal walk of the library, as the characters in suits do. |
| `hero` | false | The character gets 2K textures and a subdivided body and clothes, and its file grows from about 3 MB to about 9 MB. |
| `edit` | | It repaints textures per asset name. It can cover a printed logo (`patch`), recolour pieces of clothing (`recolor`), tint hair or irises (`tint`, `tint_colour`) and grey the hair (`grey`). `edit_pixels` in `tools/people/blender_people.py` describes each option. |
| `plain`, `proxy` | | The mannequin uses them. It gets one flat colour instead of a skin, and a low-poly proxy mesh from `proxymeshes/` instead of the detailed body. |

Within a category, each person's body is picked by their random tint, which comes from a random stream separate from the simulation. Therefore, adding a character can change who wears which body, but it never changes trajectories or metrics.

The assets from the MakeHuman system pack are CC0. If you use assets from elsewhere, check their licences before you share the characters.
