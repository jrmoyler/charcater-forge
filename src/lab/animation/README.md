# Layered animation system

`src/lab/fighter.js` builds every fighter on this module. The public fighter API
(`root`, `pose`, `animate`, `impact`, `edges`, `anchor`) is unchanged; new members are
listed at the end. Import the hooks from `src/lab/animation/index.js`.

## Frame pipeline (`animate(state, dt)`)

1. **Clips** are resampled at load from the authored 10–14 keys/s linear tracks to a 60 Hz
   spline that passes through every key (`clip-smoothing.js`).
2. **Locomotion** is planned from the smoothed velocity (`planLocomotion`): a slow set
   (walk, backpedal, strafes) and a fast set (run, sprint) blended by speed, the fast set
   reversed for backward travel, and the lower body yaw-warped up to 60° toward the travel
   direction while the spine counter-turns. All gaits share one phase whose 0 is the left
   toe plant measured on each clip (`analyzeGait`), so crossfaded gaits put their feet down
   together. Each cycle is re-timed so the supporting toe moves at a constant rate, cadence
   is clamped to 0.6–1.6× the authored tempo, and the remaining speed difference is taken
   by stride warping (`warpStride`).
3. **Actions** (gameplay modes) crossfade on critically damped weights. Melee and casts
   ride an additive upper-body layer over running legs once the fighter is moving. During
   a strike's contact window the visible pose hands over to the deterministic `pose()`
   sample, so the drawn blade matches the hit test. Procedural layers are scaled to zero
   during that window.
4. **Body layers**: weight shift on underdamped springs (anticipation and overshoot on
   starts, stops and turns, banking into turns, a pelvis dip on hard acceleration),
   chest drag on yaw rate, a directional hit chain from pelvis to head, look-at with head
   lead on turns, weapon and cloth sway.
5. **Feet**: toe planting with world locks, swing clearance, ground height under each foot,
   pelvis drop on over-reach, analytic soft two-bone IK that keeps foot orientation.
6. **Knockdown**: `mode === 'down'` or `knockdown()` hands the body to a powered ragdoll.
   Its joint motors always drive toward the fall clip, never limp. When the sim leaves
   `down` or `getUp()` is called, the fighter rises through the fall clip run backwards.

## Hooks

All hooks take the object returned by `loadFighter` / `mountFighter` (or its
`.animation` controller). Call them every frame while the motion runs. A request fades in
on a spring and fades out about 0.25 s after the last call (`params.ttl`). A gameplay
action from the duel sim (light, heavy, dodge and so on) takes priority over a request.

```js
import { playMove, castPose, setWeaponClass, swingPose, weaponSet } from './animation/index.js';
```

### `playMove(fighter, moveId, phase01, params = {}) → { id, resolvedFrom, clip, time01 }`

Combat Dynamics strings, finishers, parries and dodges. `phase01` is the move's own 0–1
progress. The phase is remapped to anticipation, strike and recovery (`remapPhase`), so the
wind-up holds and the strike crosses fast.

- Known ids: `string-1`…`string-4`, `light`, `heavy`, `finisher`, `launcher`, `riposte`,
  `counter`, `sweep`, `parry`, `guard-break`, `stagger`, `dodge-back`, `dodge-forward`,
  `dodge-left`, `dodge-right`, `roll` (`MOVE_IDS`). Other ids resolve by keyword
  (`parry-high` → parry, `combo-3` → string-3, `evade-left` → dodge-left).
- `params`: `intensity` (default 1), `direction {x, z}` (local; x is right, z is forward)
  for dodges and flinches, `mirror`, `clip` (override the base clip), `keys {windup, impact}`
  (clip-normalised contact keys), `weaponClass`, `swing`, `ttl`, `fadeIn` (Hz).

### `castPose(fighter, archetype, phase01, params = {}) → { id, clip, time01 }`

Ability cast archetypes (`CAST_IDS`): `palm-thrust`, `two-hand-channel`, `overhead-slam`,
`ground-sweep`, `summon-kneel`, `sigil-draw`, `beam-hold`, `self-charge`, `throw`,
`dash-strike`. Each drives hand IK, spine twist, lean and crouch through anticipation,
release and recovery. Unknown ids fall back to `palm-thrust`.

- `params`: `hand` (`'L'` default, `'R'`), `intensity`, `loopTime` (clip time for
  sustained archetypes such as `beam-hold`), `clip`, `ttl`, `fadeIn`.

### Weapon classes

`weaponSet(weaponClass) → profile` returns the data for `blade`, `heavy-blade`, `polearm`,
`blunt`, `dual`, `bow`, `crossbow`, `firearm`, `focus` and `shield` (`WEAPON_CLASS_IDS`):

- `grip`: `'one' | 'two' | 'dual' | 'offhand'`, `hand`, `support.along` (off-hand distance
  along the weapon from the primary grip, metres)
- `rest`: Euler (YXZ) of the weapon pivot at rest
- `carry`: idle, guard and forward hand placement
- `sway`: spring frequency (Hz), damping and amount for weapon follow-through
- `swings.{light,heavy,riposte,special}`: base clip and shaping hints

`setWeaponClass(fighter, weaponClass) → profile` switches grip, rest angle, sway and the
off-hand or aim carry. Unknown classes resolve to `blade`. `blade` and `heavy-blade` keep the
gameplay-sampled strike arc unchanged. `swingPose(fighter, weaponClass, swing, phase01,
params)` plays a class swing through `playMove`.

## Fighter members added

| Member | Purpose |
| --- | --- |
| `animation` | Controller: `request()`, `setWeaponClass()`, `setLookTarget()`, `gaits`, `plan`, `legs`, `ragdoll`, `rig` |
| `knockdown(strength, fromX, fromZ, { recover = true })` | Start a powered-ragdoll fall pushed away from `(fromX, fromZ)` |
| `getUp()` | Rise from the ground through the reversed fall |
| `setLookTarget(vector3 \| null)` | World point for the head and neck. Defaults to the aim point or the sim heading |
| `setWeaponClass(id)` | Same as the hook |
| `impact(strength, fromX, fromZ, { knockdown, recover })` | Unchanged signature. The fourth argument is optional |

## Rig API for custom pose functions

`fighter.animation.request({ clip, time01, phase01, procedural, params, ttl, fadeIn })` runs
`procedural(rig, phase01, weight, params)` after the body layers each frame. `rig` provides
`toWorld(out, x, y, z)` in rig-scaled character space (x left, y up, z forward),
`reach('L' | 'R', target, pole, weight)`, `lean(pitch, roll)`, `twist(yaw)`,
`crouch(metres)`, `look(down)`, `flinch(amount, direction)`, `bones` and three scratch vectors.
