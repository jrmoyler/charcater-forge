# Finish pass: armor fit, weapon handling, shields, Gauntlet, highlights, frame pacing

This pass closes the open items from the combat-arsenal integration. Each section says what changed, how it was checked, and what is still open.

## Armor fit: 439 → 1,502 of 1,800 clean

The fitter used to scale and grow a rigid shell and flag anything the body broke through. Gloves, leggings and masks were authored for a generic human, so they fit no one. Two passes now follow the scale step (`src/arsenal/fit.mjs`):

- **Conform** (`conformShell`) pushes the garment outward where the body breaks it. The push is a smooth radial field over height slices and angular sectors. It is dilated and blurred so neighbouring cells move together. Inner and outer surfaces move together, so plates and cloth keep their thickness. Pushes are capped at 4.5 cm × body scale (2.5 cm for gloves, 3 cm for masks).
- **Tuck** (`tuckBody`) pulls body vertices that still break the conformed shell to just inside it. This compresses hair under a helmet or a calf inside a boot. Only body cells covered by the armor move. The browser applies the tuck to a per-fighter geometry clone (`tuckBodyMesh`), so source GLBs and other fighters stay unchanged.
- Uniform growth is preferred over heavy conforming. Gloves are sized by palm width instead of length, because the pack's gloves include a forearm cuff. Pairs are sized from the larger limb and grown by the same step on both sides (`fitSides`), so left and right pieces match. Held props sculpted into a hand are excluded from the glove region.

| Slot | Before | After |
| --- | --- | --- |
| helmet | 4 | 150 |
| glove | 0 | 147 |
| mask | 0 | 126 |
| legs | 0 | 115 |
| boot | 11 | 127 |
| shoulder | 3 | 115 |
| all slots | 439 | 1,502 |

The 298 combinations that still fail are flagged and are not mounted by default. Most are belts, chest pieces, bracers and cloaks on the larger sorcerer silhouettes. The report records the reason for each failure: clipping beyond the caps, anisotropic stretch or oversizing. Fits are measured in the bind pose. Deep bends can still show the body through armor, as with any proxy-weighted garment.

![Ninja with helmet, gloves, greaves and boots](finish-evidence/armor-ninja-helmet-gloves-greaves-boots.jpg)
![Sorcerer with mask, gloves, leggings and cuirass](finish-evidence/armor-sorcerer-mask-gloves-legs-chest.jpg)

## Weapon weight and reach now drive combat timing

`frameData(handling)` (`src/lab/combat-kit.mjs`) turns each registry weapon's rod-inertia timing into per-fighter frame data for the duel. Startup, active and recovery frames scale with the weapon. Stamina cost and poise damage follow mass. Reach sets where the lunge stops and where the AI engages or reads a threat. Hit-stop scales with mass. The katana keeps the reference timing. Each actor carries its own `frames`. Its pose state also passes `moveFrames`, so the visible swing arc and the blade contact sampling use the same windows.

The Gauntlet's host timing (`src/combat/core/moves.js`) is unchanged. Its foes now carry real Arsenal weapons, but their weight does not yet affect Gauntlet move tables.

## Shield guard pose

Shields now use their own block instead of the blade guard (`src/lab/fighter.js`). The face is square to the front and tipped slightly back, with the fist at the sternum and the elbow out. Ward stance uses the same block. A mountFighter `offhand` shield is carried on the left forearm and raised the same way on guard; Gauntlet wardens use it. Shield fighters also get one extra parry frame and a 40% lower guard stamina cost.

![Round shield block](finish-evidence/shield-block-front.jpg) ![Kite shield block, side](finish-evidence/shield-block-side.jpg)

## Gauntlet: real foe weapons, visible guns and touch controls

- Foes carry Arsenal loadouts that match their host weapons. Husks carry a longsword, lancers a spear, wardens a longsword and kite shield, and marksmen a crossbow. The Ravager remains a creature body. The rig's sculpted hand prop is masked out, as in the ring.
- The player's four guns are real models: Breaker → sidearm, Lancet → pulse rifle, Arc caster → beam projector, Havoc → grenade launcher. Guns are mounted on the grip pivot and shown in gun mode, with the firearm animation set. Cycling guns while already in gun mode now updates the host weapon too.
- `src/combat/gauntlet/touch.js` adds touch controls. A floating stick moves the player, and dragging elsewhere turns the camera or sets the cut in Cut mode. Buttons cover every keyboard action. Labels follow the mode: Cut/Fire, Heavy/Aim, Gun/Sword and Pulse/Reload. The layout has short-landscape and portrait variants, and the stage uses `touch-action: none` so drags are not taken by scrolling. Headless check on iPhone 13 landscape: the stick moved the player 6.9 m and Cut fired a string.

![Foe loadouts](finish-evidence/gauntlet-foe-loadouts.jpg)
![Pulse rifle in hand](finish-evidence/gauntlet-pulse-rifle-in-hand.jpg)
![Touch layout, phone landscape](finish-evidence/gauntlet-touch-landscape.jpg)

## Bright effects no longer blow out to white

The HDR guard before bloom used to clamp only at 12. ACES then desaturated bright coloured VFX, such as beams, auras and stacked additive sprites, to white. `src/fx/highlight.js` replaces that guard with a highlight shoulder that keeps hue. Above a knee of 1.6, the brightest channel rolls off toward 5. Weaker channels fall faster in proportion, so saturation survives the tone curve, while neutral whites stay neutral. Non-finite texels are still zeroed. The ring and the Gauntlet both use it. Low-power mode still skips the pass along with bloom.

![Nova Beam keeps its orange and blue](finish-evidence/nova-beam-highlight-shoulder.jpg)

## Frame pacing and the GPU / Steam Deck check

During a 15 s CPU profile of a live duel under SwiftShader, the main thread was 99.6% idle. The slow frames in the software test therefore come from GPU fill: bloom, MSAA and the HDR chain all scale with pixel count. Script cost did not explain them.

`ResolutionGovernor` (`src/lab/quality.mjs`) now watches the 90th-percentile frame interval over 90 frames. If that interval exceeds the 60 Hz budget by more than 15%, the governor reduces the pixel ratio by 10%. Its floor is 60% of the starting ratio. After three calm windows, it raises the ratio by 5% at a time. Both the ring and the Gauntlet use it. It is disabled during the Performance benchmark, which measures a fixed setup, and can also be disabled with `?quality=fixed`. Capture scripts use that flag.

**Still open:** these changes were not measured on a hardware GPU or a Steam Deck, because this environment has neither. On each device:

1. Open **Performance** and run the 68-second rain duel. The governor is off for this run, so you measure the full-quality cost.
2. Export the JSON and compare `measured.p95Ms` and `framesOver33Ms` with the SwiftShader baseline in the combat review.
3. Play the ring and Gauntlet normally for a few minutes, then read `renderer.getPixelRatio()` in the console. If it stays well below the starting ratio, that device needs a lower default preset.

## Character detail (not addressed in code)

The Aetherion source rigs are low-poly with hand-painted textures. Characters that truly look AAA need new sculpted, retopologised and rigged models with PBR texture sets. That is art production work outside this repository. The fitter, mounts and animation already work from the skeleton contract (`data/skeleton-contract.json`), so higher-detail models that follow that contract can replace the current GLBs without code changes.
