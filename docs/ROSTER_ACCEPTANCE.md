# Aetherion roster acceptance

Source revision `7e80ff06105e58396cb7fe83061502b322e2cbde`. The [manifest](../data/roster.json) identifies the exact model checksum and available reference records. The original 125 Character Forge allocation slots are preserved alongside the 158 identifiable assets in the upstream game and review packages.

| Collection | Count | Verification | Final visual disposition |
| --- | ---: | --- | --- |
| Aetherion game rigs | 30 | All nine combat poses sampled with the katana and greatsword | Pending reference and motion review |
| R08 review candidates | 42 | Every published R08 GLB loaded and rendered | Pending source reconciliation and art review |
| R07 creature reconstructions | 3 | Rendered and compared directly with the supplied concept sheets | Revision required |
| R05 intake candidates | 83 | Latest published binary for each remaining identity loaded and rendered | Pending reconstruction and art review |

The upstream R08 manifest covers 125 records and the pinned Git tree contains 42 R08 binaries. The catalog uses the published R05 export where the R08 binary is absent. The Archivist of the Rime Archive and the player have no identity-specific image linked in the upstream roster index. Many creature records list broad Oath context images and still need model-specific references. [Aetherion source review](https://github.com/jrmoyler/Aetherion-The-Fifteen-Oaths/tree/7e80ff06105e58396cb7fe83061502b322e2cbde/assets/production/reviews).

## Render evidence

The contact sheets cover all 158 assets. They were captured from the Character Forge Three.js review page with a desktop Chromium software renderer in a fixed three-quarter view. The browser rendered every asset without a load error. These sheets establish identity and rendering coverage. Use the review page to examine each asset at full size, inspect the other three angles, and play its motion clips.

- [30 combat rigs](roster-evidence/combat-rigs.jpg)
- [34 named characters](roster-evidence/named-characters.jpg)
- [47 creatures and manifestations, first group](roster-evidence/creatures-1.jpg)
- [47 creatures and manifestations, second group](roster-evidence/creatures-2.jpg)
- [R07 source-to-model comparisons](roster-evidence/r07-reference-comparison.jpg)

### R07 revision findings

| ID | Observed in the rendered model | Required art correction |
| --- | --- | --- |
| `creature-o01-natural` | The burrower has round, isolated orange back plates and smooth cylindrical legs. The source stacks irregular rock plates over a flatter, more articulated chassis. | Rebuild the plate overlap and foreclaw silhouette. Carry the source wrinkles through the shoulder, jaw and foreleg folds. |
| `creature-o03-natural` | The kite reads as a round songbird with low feather separation. Its concept shows a narrower raptor head and longer, interleaved flight feathers. | Rework head profile, wing layering and talons. Check folded and extended wings with the rig. |
| `creature-o04-natural` | The grazer has a short rounded muzzle, a steeply raised rump, and a straight row of bristles. The concept has a broad low head and uneven fur along the back and flanks. | Reblock silhouette and jaw proportions. Use layered bristle masses with irregular length and a skin-to-fur transition. |

The game exports retain baked accessories and held props. Check grip alignment and interference when adding Arena weapons. Approve a model only after reviewing its named revision from all four angles, checking the source silhouette and costume, and recording movement, contact and deformation. The review page exports a verdict with the asset ID, GLB checksum, reference, reviewer and evidence notes. A verdict is a review record and has no effect on the public status until incorporated by the art owner.

## Physical-device performance

Open **Performance** from the Vercel build. The scripted workload uses blade contacts and seals in rain, runs for eight seconds before recording, and captures 60 seconds of frame intervals. Use the same pair of fighter IDs in every repeated run. The export records the build, source revision, hardware label, browser, WebGL renderer, pixel ratio, framebuffer size, p50/p95/p99 intervals, draw calls, triangle peaks, and counts for combat activity. Keep the tab visible and the orientation fixed. An export with zero blade contacts or zero seals is incomplete.

| Device | QA target | Required evidence |
| --- | --- | --- |
| Samsung Galaxy A15 | 30 FPS handheld target | 3 runs on physical hardware in Chrome, with model variant, OS, browser and power mode recorded |
| Steam Deck | 60 FPS handheld target | 3 runs on physical hardware in a named browser, with SteamOS version, refresh rate, power mode and resolution recorded |

Evaluate frame pacing and visible behavior as well as frame rate. Use the input controls for a manual duel after the benchmark. Exercise movement, guard, evade and a weather reaction. Check readable HUD text, weapon/hand contact, and thermal stability on sustained play. A 60-second SwiftShader smoke run completed and exported 192 frame intervals, 10 contacts and 3 seals. It verifies the capture and export workflow in software. This repository contains zero physical-device performance passes.
