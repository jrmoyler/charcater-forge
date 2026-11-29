# Character Forge · Combat Dynamics Lab

**The Cinder Ring** is Character Forge’s playable combat arena. Pick from 30 Aetherion fighters and combine blade chains, timed counters, momentum traversal, sidearm fire, and elemental seals against a sparring rival. Training and guard dummies let you isolate each interaction.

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
| WASD or arrows | Move screen-relative to the current camera |
| Space | Vault. Launch out of a slide to carry momentum and gain altitude. |
| Shift / C / X | Surge / slide / evade. Surge is available once per airtime. |
| J / K | Quick cut / breaker. Alternate connected cuts to cancel recovery and build pressure. |
| Q / E | Hold guard or tap at impact to parry. Riposte during the open window. |
| V | Cycle Edge, Ward and Stride. Edge extends chains, Ward improves guard and parry, and Stride improves movement and focus. |
| Right mouse / F | Free aim with the shoulder camera / assisted aim |
| Left mouse or I / R | Fire sidearm / reload |
| L | Place an elemental seal at the rival’s current position |

Use the cover plinths to break a line of fire. Vault onto them for elevation. Slide distance depends on traction. A focused shot exposes an unguarded rival to a stronger melee follow-up. Build pressure with blade hits and parries, then spend it on a focused elemental shot. In rain, cast a Fire seal followed by Frost to trigger **Thermal Shock**.

Touch controls include the same traversal, stance, guard, counter, and combat actions. The Fire button uses assisted aim. In portrait, the camera keeps both fighters in view.

## Runtime and source ownership

- **Aetherion** supplies 30 game GLBs with skinning, textures, motion clips and hand sockets. **Arsenal Forge** supplies the full pinned pack: 75 weapons with LODs, 60 armor pieces, attachments, PBR materials and props, with grip, edge and muzzle markers. Open **Armory** to equip any fighter. On Vercel the pack is served by rewrite from the Arsenal Forge deployment and the build checks its manifest against the pin; set `ARSENAL_PACK_SOURCE=bundle` to embed it (about 873 MB). [The roster manifest](data/roster.json) and [weapon manifest](data/lab-assets.json) pin the source revisions and checksums.
- The lab samples the attached blades at 30 Hz and checks the sweep against the opponent's torso capsule during active frames. The standalone host owns movement, stamina and timing. **Ability Matrix UCSM** commits hit damage, statuses and elemental reactions. Three.js consumes the resulting cues for animation, weapon trails, particles, sound and hit stop.
- **Motion and presentation.** The fighter rig blends directional locomotion, stance-specific posture, traversal and recoil. Grip, hand and muzzle anchors follow the animated bones. The contact windows use their fixed-step blade poses to keep contact and the visible weapon aligned.
- **Rendering.** The wide camera preserves melee spacing and shifts over the shoulder when aiming on landscape displays. The arena uses image-based lighting, contact shadows, restrained bloom and a palette-aware grade. Low-power devices skip bloom and MSAA. Reduced-motion preferences suppress additional shake, slow motion and impact punch.
- **Biome Triad** samples stone and basalt. Its surface layer receives seal impacts and weather, drives the ground display and traction, and only sends newly derived environment events back to UCSM. Direct impact confirmations are filtered to avoid reapplying the same event.
- The upstream simulation modules are pinned to [Ability Matrix 6c0f22f](https://github.com/jrmoyler/Ability-Matrix/tree/6c0f22f480033aef5cc6077a73e44bf02c36e2a6/packs/sandbox/src/combat/ucsm) and [Biome Triad 6ef756e](https://github.com/jrmoyler/biome-triad/tree/6ef756ee5c41e1250264a59103536e9ddeee477d/extensions/surface-state/src). Ability Matrix's MIT notice is included beside its sources.

## Gauntlet, abilities and animation

- **Gauntlet** (`?mode=gauntlet`) brings in the Combat Dynamics arena: stances and ki, combo strings, four firearms, energy abilities, slowed-time cutting with sever, parries, i-frame dodges, finishers, style rank and the tactical pause, against waves of Aetherion foes. The 72 hit-to-effect recipes also play in the duel, only from UCSM-committed outcomes.
- **Ability Codex** (B, keys 1–4) runs all 279 Ability Matrix castables from the selected fighter, each committed to UCSM exactly once, with a full-body cast performance. The sandbox and its engines are vendored byte-for-byte at Ability Matrix 6c0f22f.
- **Animation** (`src/lab/animation/`): clips are resampled to 60 Hz, locomotion is speed-matched with toe-planted foot IK, and spring layers add weight shift, directional hit reactions, look-at and secondary motion. Knockdowns use a powered ragdoll that recovers. Gauntlet moves, ability casts and Arsenal weapon classes all play through this system (`src/lab/animation/wire.js`).

## Finish pass

See [the finish pass notes](docs/FINISH_PASS.md). Armor now conforms over the body and tucks hair, calves and cuffs underneath, raising clean fighter-and-armor combinations from 439 to 1,502 of 1,800. Weapon weight and reach now set duel frame data. Shields have a dedicated block pose. Gauntlet foes carry real Arsenal weapons and the player's guns are visible in hand, with full touch controls. A highlight shoulder keeps bright VFX from washing out to white. An adaptive resolution governor protects frame pacing on fill-limited GPUs; use `?quality=fixed` to disable it.

The [armor-fitting audit](docs/ARMOR_FIT.md) records the updated bind matrix and sampled motion results across the playable roster.

## Roster review and performance

**Roster** opens all 30 combat rigs and 128 named character, creature and manifestation candidates. Filter by name, ID, Oath or collection. The turntable provides four angles, source-image links, animation playback, a Source GLB comparison toggle for playable Forge finishes, and verdict export tied to the source checksum and presentation build. The [acceptance record and render sheets](docs/ROSTER_ACCEPTANCE.md) document the available revisions, visual findings and device test procedure.

**Performance** runs a scripted rain duel with traversal, shooting, blade hits and seals. It exports timing samples, full-frame draw counts, and device and render details. See the [combat review](docs/CINDER_RING_REVIEW.md) for the current browser and art checks.

The 125 original production slots, [skeleton contract](data/skeleton-contract.json), [production bible](docs/CHARACTER_PRODUCTION_BIBLE.md) and [interoperability contract](shared/INTEGRATION.md) remain with the source.
