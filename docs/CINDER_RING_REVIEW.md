# Cinder Ring combat and character review

## What to play

- Start in the Cinder Ring against the training dummy. Hold F to focus, press I to fire, and then press R during recoil. The reload begins as the firing animation recovers. Try right mouse and left mouse together to use the pointer.
- Use C, Space, and Shift in succession to slide, vault, and surge in the air. Compare slide distance and landing recovery on dry stone and in rain.
- In a sparring match, use the plinths to block incoming fire. Vault onto a plinth or step around its edge to regain an angle. Test an aimed shot followed by a breaker against an exposed rival.
- Against sparring AI, tap Q just before a cut lands. Press E during the riposte window. Against the guard dummy, use J and K to compare chip damage and guard breaks.
- In Roster, toggle **Source GLB**, inspect a three-quarter or rear view, and select an animation clip. The four-view export records the shown finish in its filename. The JSON visual verdict also records the source checksum and presentation build.

## Engineering checks

- The staged asset check verified 160 pinned GLBs. Existing tests cover 30 playable rigs, both blade loadouts, and the source asset contract.
- Fixed-step tests exercise parry timing, riposte, stance and poise, hit-confirmed chains, directional aim, early reload buffering, cover collision, ground and air travel, and shot elevation. Rig tests compare visible blade poses against sampled hit edges and track the projector muzzle with the left hand.
- Chromium desktop checks covered assisted and pointer aim, damage and ammo spend, reload, stance cycling, evade, slide, vault, air surge, and a Fire-to-Frost reaction in rain. At a 390 × 844 touch viewport, both fighters remained inside the canvas and touch fire, reload and vault worked.
- The roster turntable played source clips, loaded alternate viewpoints, and exported a four-view image and a checksum-linked verdict.
- The 68-second rain benchmark produced a usable JSON export on Chromium with SwiftShader. The recorded window contained eight hits, one seal, one shot and one traversal move. The software rendering run verifies the workload and export. Physical-device frame pacing and input latency still need measurement.

## Art review

All 30 playable rigs have individual Forge finishes. The finishes add bone-mounted pieces and assigned materials over the pinned skinned characters. The head, shoulders and back are especially important to check in the turntable because those areas identify a fighter at arena distance. Each source asset remains available for inspection. The 128 candidate entries use their pinned source assets.

The idle matchup and roster turntable are useful for judging surface and silhouette. Inspect blade contact and shoulder-camera recoil in motion before signing off. The source rigs still determine base body proportions, hands and underlying deformation. Close-up head and hand fidelity varies across the roster. The browser review establishes a visible upgrade and a functional combat pass. Final asset approval requires an identity-by-identity art and deformation review.

## Browser captures

![Kiln and Rime source assets and Forge finishes in three-quarter views](cinder-ring-evidence/fighters.jpg)

![Wide melee and shoulder-aim camera views alongside the portrait touch layout](cinder-ring-evidence/combat.jpg)
