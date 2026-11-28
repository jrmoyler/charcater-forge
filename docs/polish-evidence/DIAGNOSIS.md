# Why the fighters read as hand-drawn ragdolls

Evidence: `before/` (captured from `8589100`, before any change) and `after/` (same
scripted duel, cameras and frame numbers). Captures come from `tools/pose-lab.html`. It
drives the real `Duel` with scripted input at a fixed 60 Hz clock and renders through the
shipping fighter, arena and post chain. Rendering used SwiftShader in headless Chrome.
The side-by-side sheets are `sheet-motion.jpg` (idle, run, strafe, run-reverse, slide),
`sheet-combat.jpg` (vault, combo, hit reaction, knockdown), `sheet-closeup.jpg` (Kiln front and
back, Rime front) and `sheet-roster.jpg` (Forge finish on the roster turntable, bind pose).
Rerun the captures with `npx vite --port 5184` and open
`/tools/pose-lab.html?scenario=combo`. `window.__lab.reset(name)` and `__lab.advance(frames)`
step the duel deterministically.

## Measured causes

### Motion

| # | Cause | Evidence | Read |
| --- | --- | --- | --- |
| 1 | **Every clip is ~12 keys/s with LINEAR interpolation**. All 23 clips use 12.1–12.8 keys/s. | GLB sampler data | This is animation on twos. Each joint moves at constant speed between keys and changes direction in one frame at every key, with no slow-in, slow-out or arcs. This was the biggest single cause of the hand-drawn look. |
| 2 | **Feet skate at nearly full ground speed**. One phase drove every gait at `speed / 3.45 / clipDuration`. The strafe and backpedal clips are walking clips at 0.4–0.9 m/s that played at 3.45 m/s. Phase offsets were hand-tuned (`back: 0.75, right: 0.04`). | Planted-toe drift (toe < 7.5 cm): forward 3.09 m/s, strafe 3.08, backward 2.78, diagonal 2.99, aim-walk 2.10, guard-walk 1.21 m/s | Figures glide over the floor like puppets dragged on a string. |
| 3 | **The authored stance foot accelerates through support**. The run toe moves 1.2 m/s after heel strike and 4 m/s at push-off. The ankle rises from heel-off onward, so ankle-based contact misses most of the stance. | Toe and ankle trajectories sampled from `run` | A single playback rate cannot match the ground. A plant lock must hold through the stance. |
| 4 | **Whole-body lean and hit flinch rotate the `lean` group at the root**. That group contains the feet. | `fighter.js` (old) `lean.rotation` from acceleration and flinch | On every start, stop and hit the whole figure pivots like a board about a point under the pelvis, and the feet tilt or lift. This is the clearest ragdoll read. |
| 5 | **No locomotion IK**. Feet were only held below 1.45 m/s with an unsoftened solver and a 12 cm release. | `holdSupportFeet` | Feet pop when the hold releases. Ground height under each foot was ignored. |
| 6 | **Actions replace the legs**. Melee lunges move the root at 1.5–3.25 m/s while the attack clip's legs stand still. | `updateLayers` (old) | The fighter slides into every swing. |
| 7 | **Crossfades use exponential damping** at 24/13 Hz. | `damp()` on layer weights | A blend starts at full speed and ends slowly, so transitions snap in. |
| 8 | **Death is the canned clip squeezed into 34 ticks**. It ignores the hit and has no recovery path. | `sampleTime('down')` | A limp, pre-baked fall that looks the same whatever hit it. |
| 9 | **No look-at, no head lead, no secondary motion**. The weapon is rigid in the hand, and the Forge cloth panels are rigid cards on `spine2`. | — | No follow-through, so nothing settles. |

### Look

| # | Cause | Evidence | Read |
| --- | --- | --- | --- |
| 10 | **NaN highlights**. The Arsenal katana and greatsword use `KHR_materials_anisotropy` without a `TANGENT` attribute. Anisotropic GGX produced non-finite texels that UnrealBloom blew up. | `before/idle-2`, `strafe-1`, `turn-2`, `slide-0`, `knockdown-2`: hard white squares. An intermediate capture during this work rendered a fully black frame from the same NaN. | Broken frames. |
| 11 | **Atlas seam bleed**. The character textures are 1024² JPEG bakes with hundreds of small UV islands on black. Trilinear mips average the islands with the background. | `oath_01_ninja_base` and `orm`, extracted | A dark outline runs round every island at arena distance. It looks like ink linework. |
| 12 | **Characters never received shadows** (`receiveShadow` false). Hemisphere fill was 1.7 against a 3.05 key. | `mountFighter`, `createArena` | Arms and armour cast nothing on the torso. Shading flattens toward cel shading. |
| 13 | **Forge finishes were built from drawn primitives**. Straps were 6-sided `TubeGeometry` 3–15 mm thick. Cloth was a zero-thickness double-sided sheet. Plates had 2 bevel segments. Every material shared one 64 px noise bump. | `character-art.js` (old) | The straps read as pen lines and the cape as a paper card. Lacquer, leather, brass and cloth all had the same plastic surface. |
| 14 | **No specular anti-aliasing or skin response**. Normal-map edges sparkled, and skin lit like the cloth beside it. | — | Grey, waxy hands and faces. |

### Animation review of the original (register 4, character)

```
Weight & timing          1/3   linear 12 keys/s, no ease; feet slide at 3 m/s
Anticipation             1/3   strikeArc has a wind-up; locomotion starts and stops have none
Staging & clarity        2/3   silhouettes read; broken by bloom squares
Follow-through/overlap   0/3   rigid weapon, cloth, spine and head
Easing / spacing         0/3   linear spacing throughout
Arcs                     1/3   key-to-key straight lines
Secondary action         0/3
Exaggeration balance     2/3
Appeal / no twins        2/3
Continuity of space      1/3   feet do not respect the floor
Interruptibility         2/3   the sim handles it; visible blends snap
Intent (row 14)          2/3
```

## What changed

Motion (`src/lab/animation/*`, `src/lab/fighter.js`):

- Clips are resampled through a non-uniform Catmull-Rom spline at 60 Hz. The spline passes
  through every authored key, and tangents are damped at holds so poses do not overshoot.
  Peak per-sample jerk drops by more than 40% (tested).
- Gaits are measured on the rig at load: stance speed and direction from the **toe**,
  contact curves that reject swing scuffs, plant and lift phases, and mean foot offsets.
  The cycle is re-timed so the stance toe moves at a constant rate.
- The locomotion plan is driven by velocity. A walk set and a run/sprint set blend by
  speed. Backward travel at speed reverses the run cycle. The lower body yaw-warps up to
  60° toward travel and the spine counter-turns. Cadence is clamped to 0.6–1.6× the
  authored tempo, and stride warping takes the remaining speed difference.
- Toe planting uses world locks, heel-strike capture, lift-off release and 9.5 cm swing
  clearance. Analytic soft two-bone IK keeps foot orientation, and the pelvis drops when
  the planted toe is out of reach. Planted-toe drift after the change: forward 0.15,
  strafe 0.04, backward 0.02, diagonal 0.04, aim-walk 0.02 and guard-walk 0.01 m/s
  (tested below 0.3 m/s).
- Weight shift runs on underdamped springs on the pelvis and spine, not the root: forward
  lean that overshoots on stops, banking in turns, a pelvis dip on hard acceleration, and
  chest drag on yaw rate. The feet stay planted throughout.
- Hit reaction is directional. A five-link spring chain carries the hit from pelvis to
  head, with a knee dip and an arm flail, and its direction comes from the attacker's
  position.
- Melee and casts layer an additive upper body over running legs. The visible pose still
  hands over to the deterministic contact sample in the strike window (the existing test
  still passes).
- Layer weights are critically damped, so crossfades ease at both ends.
- Look-at keeps the head and neck on the opponent, and the head leads turns.
- Weapon sway and Forge cloth swing each run on their own spring.
- Knockdown uses a powered ragdoll. Joint motors start at 25% and rise as the body falls,
  the hit direction kicks the pelvis and spine, the body slides and settles, and a get-up
  runs the fall backwards when the sim leaves `down`.

Look (`src/character-art.js`, `src/lab/arena.js`):

- An HDR guard pass removes non-finite texels and clamps the peak before bloom. Weapon
  tangents are built where possible, and anisotropy is dropped where they cannot be built.
- The atlas is padded by push-pull dilation of base colour, normal, ORM and emissive. The
  padding uses the ORM background as the island mask, so mips no longer draw seams.
  Anisotropic filtering is set to 8×.
- Character self-shadowing is on, with retuned normal and constant bias.
- Hemisphere fill drops from 1.7 to 1.05 and IBL rises from 0.42 to 0.62, so the key and
  rim lights model forms.
- Per-foot contact shadows ground each step.
- Character shader: geometric specular AA, a warm subsurface stand-in on skin detected
  from albedo, and grazing sheen on rough cloth.
- Forge finishes: straps are swept rounded-rectangle bands laid against the body; only
  lacing under 3.5 mm stays round, now with 8 sides. Cloth has thickness, side walls and a
  heavier hem, and hangs from a pivot so it swings. Plates have 4-segment bevels, bright
  worn edges and darker undersides. Materials are physically based: lacquered plates
  with clear coat, hammered metal fittings, grained leather with sheen, woven cloth with
  sheen and enamel inlays. Each has its own procedural micro-normal.
- The grade adds a gentle S-curve and a split tone over ACES. ACES stays, because AgX
  desaturates the Aetherion palette's saturated oranges and blues.
- Roster: **Source GLB** still shows the shipped asset untouched. The surface pass applies
  only with the Forge finish.

## Performance

| Measure | Before | After |
| --- | --- | --- |
| `animate()` CPU per fighter (Node, 3000 frames) | 0.26 ms | 0.36 ms |
| `pose()` contact sample | 0.086 ms | 0.074 ms |
| Rain benchmark, SwiftShader 960×600, run 1 | 1.31 FPS · p95 1317 ms | 1.34 FPS · p95 1700 ms |
| Rain benchmark, SwiftShader 960×600, run 2 | 1.14 FPS · p95 1500 ms (incomplete workload) | 1.25 FPS · p95 1633 ms |

The added CPU cost is about 0.2 ms per frame for both fighters, about 1.2% of a 60 Hz
frame. Mean software-rendered frame time is unchanged within run-to-run noise. The p95 is
about 10–25% higher in software rendering, where fragment cost dominates: self-shadowing,
physical Forge materials and the HDR guard pass. Physical-device runs are still needed. The
low-power path still skips bloom, MSAA, shadows and the HDR guard pass.

## Known limits

- Hand, face and deformation fidelity are limited by the source meshes and 1024² bakes.
  The bakes are painted, so some brush texture remains by design.
- The strafe clips walk diagonally. Fast strafes therefore use the warped run, and the
  slow set keeps the authored strafes.
- No screen-space AO. The baked ORM occlusion and per-foot contact shadows stand in for it
  within the performance budget.
- The ragdoll is pose-space and has no colliders. The fall clip owns ground contact.
- SwiftShader frames prove correctness, not GPU frame pacing.
