# Character Forge production bible — reference-exact authoring

The supplied 125 rows are **production allocation slots**, not a verified inventory of 125 actual named characters, references or existing playable models. Before authoring, inspect current Aetherion roster registries, 114 recovered reference-image identities documented by the README, reference rights, GLBs and gameplay spawn paths; replace these slots with the verified actual roster and add or remove slots as needed. Preserve names, silhouette, asymmetrical features, clothing construction and reference proportions. Do not reuse generic faces or toy-like low-poly body candidates as final artwork.

## Reference approval + fidelity
- Mandatory: authoritative art path and SHA256, front/back/side reconstruction notes, face close-up reference, palette/material samples and construction sheet.
- DCC output includes real identifiable geometry (face, hair, armor, cloth folds), PBR materials, plausible topology, appropriate LODs and original asymmetry.
- Rigging uses correct anatomical landmarks; deformation reviewed across crouch, run, block, attack, spellcasting, 90-degree joints and full facial expressions.
- Animations include 8-direction locomotion if the gameplay camera requires it, anticipation/contact/recovery, separate upper/lower body blending, root motion contract, dual-wield and ranged poses when applicable.
- Crowd and creatures use specialized skeleton variants; do not squash every creature into humanoid topology.
- Validate weapons/armor on actual rig sockets across all test animations; no floating grips, interpenetrating capes, head clipping or sliding feet.
- Deliver turntable/render comparisons with lighting and camera locked between reference/target where feasible. Human art review required for 'reference exact'.

## Identity/character registry
Do not infer or invent canonical character names; map `character-production-slots.125.json` against Aetherion's actual asset registry and canon. Produce a diff and evidence ledger. Each authoritative reference is a blocker if missing, even if a placeholder mesh can run.

## Assignment
Agent A: inventory/approved art hash capture; B: distinctive faces/head meshes; C: hair and cloth; D: skinning and facial controls; E: animation library and retargeting; F: creature-specific rigs; G: engine parity; H: armor/equipment penetration tests; final integrator reconciles game spawning and UCSM actor IDs.
