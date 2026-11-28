# Character Forge · Combat Dynamics Lab

**The Cinder Ring** is a browser combat testbed. Play Kiln Ninja against Rime Ninja, practice on a training dummy, or switch to a guard dummy to test chip damage and guard breaks.

## Run locally or deploy to Vercel

Node 22 or newer.

```sh
npm ci
npm test
npm run dev
```

On Vercel, import this repository and choose the branch you want to preview. Use the repository root with the Vite preset. The checked-in configuration runs `npm run build` and serves `dist/`; there are no required environment variables, services or accounts in the game. The build stages four GLBs from pinned GitHub revisions, verifies their SHA-256 digests and bundles them as same-origin static files. Fresh builds require access to those public GitHub sources.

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

- **Aetherion** supplies two game GLBs with skinning, textures, motion clips and hand sockets. **Arsenal Forge** supplies the katana and greatsword meshes with grip and edge markers. [The asset manifest](data/lab-assets.json) records each source path, commit and checksum.
- The lab samples the attached blades at 30 Hz and checks the sweep against the opponent's torso capsule during active frames. The standalone host owns movement, stamina and timing. **Ability Matrix UCSM** commits hit damage, statuses and elemental reactions. Three.js consumes the resulting cues for animation, weapon trails, particles, sound and hit stop.
- **Biome Triad** samples stone and basalt. Its surface layer receives seal impacts and weather, drives the ground display and traction, and only sends newly derived environment events back to UCSM. Direct impact confirmations are filtered to avoid reapplying the same event.
- The upstream simulation modules are pinned to [Ability Matrix 6c0f22f](https://github.com/jrmoyler/Ability-Matrix/tree/6c0f22f480033aef5cc6077a73e44bf02c36e2a6/packs/sandbox/src/combat/ucsm) and [Biome Triad 6ef756e](https://github.com/jrmoyler/biome-triad/tree/6ef756ee5c41e1250264a59103536e9ddeee477d/extensions/surface-state/src). Ability Matrix's MIT notice is included beside its sources.

## Production kit

The 125 original production slots, [skeleton contract](data/skeleton-contract.json), [production bible](docs/CHARACTER_PRODUCTION_BIBLE.md) and [interoperability contract](shared/INTEGRATION.md) remain in this repository. This release is a two-character Three.js testbed using assets already in the Aetherion game. Full roster production, reference approvals, Babylon.js parity, network authority and real-device performance measurements are separate production milestones.
