# Character Forge · Combat Dynamics Lab

**The Cinder Ring** is a browser combat testbed. Load any two of Aetherion’s 30 fighter rigs, practice on a training dummy, or switch to a guard dummy to test chip damage and guard breaks.

## Run locally or deploy to Vercel

Node 22 or newer.

```sh
npm ci
npm test
npm run dev
```

On Vercel, import this repository and choose the branch you want to preview. Use the repository root with the Vite preset. The checked-in configuration runs `npm run build` and serves `dist/`; there are no required environment variables, services or accounts in the game. The build stages 160 GLBs from pinned GitHub revisions, verifies their SHA-256 digests and bundles them as same-origin static files. The combat and review pages load only their selected models. Fresh builds require access to those public GitHub sources.

## Test the ring

| Input | Action |
| --- | --- |
| WASD or arrows | Move. The fighter faces the opponent. |
| J | Quick cut |
| K | Breaker, which can break a guard |
| L | Cast a seal at the opponent's position when casting starts |
| Q | Hold guard |
| Space | Evade in the movement direction, or retreat from neutral |

Touch controls are available on mobile. Choose Rain, cast a Fire seal, then switch to Frost and cast again promptly to see **Thermal Shock**. The bottom of the screen shows combat reactions, wetness and traction. All feedback is available with sound muted.

## Runtime and source ownership

- **Aetherion** supplies 30 game GLBs with skinning, textures, motion clips and hand sockets. **Arsenal Forge** supplies the katana and greatsword meshes with grip and edge markers. [The roster manifest](data/roster.json) and [weapon manifest](data/lab-assets.json) pin the source revisions and checksums.
- The lab samples the attached blades at 30 Hz and checks the sweep against the opponent's torso capsule during active frames. The standalone host owns movement, stamina and timing. **Ability Matrix UCSM** commits hit damage, statuses and elemental reactions. Three.js consumes the resulting cues for animation, weapon trails, particles, sound and hit stop.
- **Motion and presentation.** Rendering is decoupled from the 30 Hz simulation. Positions are interpolated between ticks, facing is damped, and every clip plays on a weighted mixer, so states cross-fade instead of popping. Movement blends the authored run, backpedal and strafe cycles by local velocity with a shared foot phase. Strikes use two clip slots so chained cuts blend into each other. One shared arc curve (anticipation, an ease-out cut inside the active window, then follow-through) drives both the visible blade and the contact test. Hits add a spring flinch, hit stop, a camera punch and an impact light. A knockout plays in slow motion.
- **Rendering.** PMREM image-based lighting, camera-relative rim lights, a 2048 shadow map that follows the fight, contact shadows, MSAA, bloom on HDR effects, and a grade pass (vignette, grain, impact fringe). The camera stays side-on to the fighters, and WASD movement is screen-relative. Low-power devices skip bloom and MSAA. With reduced motion, slow motion, shake and punch are off.
- **Biome Triad** samples stone and basalt. Its surface layer receives seal impacts and weather, drives the ground display and traction, and only sends newly derived environment events back to UCSM. Direct impact confirmations are filtered to avoid reapplying the same event.
- The upstream simulation modules are pinned to [Ability Matrix 6c0f22f](https://github.com/jrmoyler/Ability-Matrix/tree/6c0f22f480033aef5cc6077a73e44bf02c36e2a6/packs/sandbox/src/combat/ucsm) and [Biome Triad 6ef756e](https://github.com/jrmoyler/biome-triad/tree/6ef756ee5c41e1250264a59103536e9ddeee477d/extensions/surface-state/src). Ability Matrix's MIT notice is included beside its sources.

## Roster review and performance

**Roster** opens all 30 combat rigs and 128 named character, creature and manifestation candidates. Filter by name, ID, Oath or collection. The turntable provides four angles, source-image links, animation playback and SHA-linked verdict export. The [acceptance record and render sheets](docs/ROSTER_ACCEPTANCE.md) document the available revisions, visual findings and device test procedure.

**Performance** runs a scripted combat benchmark in rain and exports timing samples with device and render details. Final art approval and physical-device results are pending.

The 125 original production slots, [skeleton contract](data/skeleton-contract.json), [production bible](docs/CHARACTER_PRODUCTION_BIBLE.md) and [interoperability contract](shared/INTEGRATION.md) remain with the source.
