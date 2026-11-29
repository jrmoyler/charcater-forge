# Armor fitting across the roster

The fitter keeps the original scale, anisotropy, gap and clipping limits. It keeps the first-pass fit for combinations that already clear those limits. Rejected pieces get a short list of slot-specific retries. Belts can move toward the waist, cuirasses can redistribute width and depth, bracers can try a smaller scale near the forearm, and cloaks can move back from the torso. Each retry still uses the original shell push and body tuck caps. It must cover at least as many body samples as the original fit and clear every limit. Paired pieces use the same scale on both sides.

The mount path still uses the pinned Arsenal Forge GLBs, their UVs and authored materials. Weight transfer welds donor positions at UV and material seams, includes eligible secondary influences and searches for the nearest donors regardless of spatial cell boundaries. The belt follows the hips and lower spine. Cloak weighting blends toward the pelvis below the waist and retains the transferred shoulder weights up top. Rigid pieces retain their bone attachment. The loader updates normals after shell deformation and applies the mirror winding correction after positions and weights are assigned.

## Measured results

| Measure | PR #6 | Upgrade |
| --- | ---: | ---: |
| Bind passes across 1,800 combinations | 1,502 | 1,615 |
| Bind flagged | 298 | 185 |
| Bind and all six sampled motions pass | 826 | 894 |
| Clipping flags among the 126,072 samples for pieces that passed bind in both runs | 13,449 | 12,674 |

The refit recovered 113 bind combinations with zero bind regressions. Bracers gained 29, chest pieces 14, cloaks 12 and belts 7. For the combined bind and motion check, 84 combinations gained a pass and 16 lost one. The matrix includes those regressions and the 185 remaining bind rejections.

| Motion | Side samples per run | PR #6 clipping flags | Upgrade clipping flags |
| --- | ---: | ---: | ---: |
| Running | 27,000 | 5,775 | 5,365 |
| Dodging | 22,500 | 5,605 | 5,277 |
| Crouching | 18,000 | 3,177 | 2,823 |
| Melee | 40,500 | 7,361 | 6,667 |
| Spellcasting | 33,750 | 5,689 | 5,116 |
| Shield guarding | 11,250 | 1,927 | 1,752 |

These counts include the candidate geometry for bind-rejected pieces. The [compatibility matrix](armor-fit-evidence/compatibility-matrix.csv) lists the bind outcome and the 12 before-and-after motion outcomes for every fighter and piece. The [JSON summary](armor-fit-evidence/summary.json) includes coverage counts and a slot breakdown.

## Validation method

The bind matrix covers all 30 playable fighters and 60 equipment pieces. The motion audit uses one piece at a time on the same pinned rigs and the production `mountFighter.animate` path at 60 Hz. It samples at 10 Hz across ten scenarios.

| Motion | Sampled scenarios | Frames per side |
| --- | --- | ---: |
| Running | Forward run at 5 m/s | 12 |
| Dodging | Left and right dodge | 10 |
| Crouching | Procedural 24 cm drop and forward lean, scaled with the rig | 8 |
| Melee | Katana light and riposte, greatsword heavy | 18 |
| Spellcasting | Staff release and channel | 15 |
| Shield guarding | Arsenal round-shield guard | 5 |

The CPU audit skins candidate armor and the relevant body region with the sampled bone transforms, then compares their radial envelopes in a frame attached to the body part. A sample flags clipping above the existing 6% vertex or 5% cell limit, with the existing 10 mm tolerance. A frame with fewer than half the bind pose's tested body samples is marked low coverage. The matrix gives clipping priority when both occur and the summary counts them separately. For paired slots both sides must pass. The audit also measures candidate geometry for bind-rejected equipment so motion diagnoses are available for it. The combined pass requires both bind and every measured motion to pass.

The 150 decorative accessory combinations have no shell-clearance check and are marked unmeasured in the motion matrix. The test samples individual slots and assigned body regions. Interactions between stacked armor pieces, Character Forge decorative meshes, other weapon and ability variants, and poses between sampled frames remain untested. The crouch uses the visible rig's procedural API as a stress test. The clearance test is a radial proxy and can miss triangle intersections or flag thin and open geometry. Visual checks use software WebGL. Physical-device performance remains untested.

## Rendered evidence

| Fighter and piece | PR #6 | Upgrade |
| --- | --- | --- |
| Oath 01 Sorcerer, belt 02 in bind pose | ![PR #6 belt in bind pose](armor-fit-evidence/belt-sorcerer-bind-before.jpg) | ![Refitted belt in bind pose](armor-fit-evidence/belt-sorcerer-bind-after.jpg) |
| Oath 01 Sorcerer, belt 02 during a right dodge | ![PR #6 belt during a right dodge](armor-fit-evidence/belt-sorcerer-dodge-before.jpg) | ![Refitted belt during a right dodge](armor-fit-evidence/belt-sorcerer-dodge-after.jpg) |
| Oath 11 Sorcerer, bracers 01 in shield guard | ![PR #6 bracers in shield guard](armor-fit-evidence/bracer-sorcerer-guard-before.jpg) | ![Refitted bracers in shield guard](armor-fit-evidence/bracer-sorcerer-guard-after.jpg) |
| Oath 02 Sorcerer, cloak 01 during staff release | ![PR #6 cloak during staff release](armor-fit-evidence/cloak-sorcerer-cast-before.jpg) | ![Reweighted cloak during staff release](armor-fit-evidence/cloak-sorcerer-cast-after.jpg) |

The baseline belt and bracers are force-mounted for visual comparison because the normal mount rejects them. The belt saw 12 flagged motion samples across 68 frames before the upgrade and zero after. The selected cloak still shows intersections around the shoulder and back. The [capture metadata](armor-fit-evidence/captures.json) records the mounted items, exact pose and bind metrics.

## Reproduce

```sh
npm ci
npm test
npm run build
node scripts/arsenal-fit-report.mjs
node scripts/arsenal-motion-report.mjs /tmp/armor-after.json
git worktree add --detach ../forge-pr6 19e99f77ed2042bcf83d0dd5f5a688123e53344c
npm ci --prefix ../forge-pr6
ARMOR_BASELINE_CHECKOUT=../forge-pr6 node scripts/arsenal-motion-report.mjs /tmp/armor-before.json
node scripts/compare-armor-fit.mjs /tmp/armor-before.json /tmp/armor-after.json
```

The comparison uses the PR #6 fitter and weight transfer for the baseline and shares the scenario inputs and clearance measurement. The complete motion JSON also records the worst sampled frame and coverage per side and motion. The optional second argument to the motion script filters by comma-separated fighter IDs. Set `ARMOR_AUDIT_PIECES=belt/02,cloak/01` to limit a diagnostic run to selected equipment slugs.

To reproduce the screenshots, copy `tools/armor-fit-preview.html` and `scripts/armor-fit-poses.mjs` into the baseline checkout at the same paths. Link or stage `public` there, serve both checkouts with Vite and run `node scripts/capture-armor-fit.mjs http://localhost:4173 http://localhost:5173`. The capture script requires Playwright and Chromium and also accepts a `CHROMIUM_PATH`. The two servers must start on the ports supplied to the script.
