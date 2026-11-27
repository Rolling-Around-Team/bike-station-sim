# App-integrated humanoid recovery

Recovered 2026-10-05 from the original creator's official free Standard distributions. No paid pack, account creation or key was used.

## Ready-to-integrate output

- `derivatives/female.glb`
- `derivatives/male.glb`
- `asset_registry.json` is the machine-readable contract and file hashes

Each derivative is a real skinned humanoid with 65 joints, separate long-sleeved clothing, long trousers, rounded footwear, three selectable hair meshes, optional eyeglasses and six retargeted animation clips. The two assets differ by source geometry, not by a claim about an individual's sex or gender. All styling is synthetic visualization and must remain separate from source persona facts and mobility-engine behavior.

Names: `Hair_short`, `Hair_bob`, `Hair_crop`, `Eyewear`. Set exactly one hair option visible before the first frame. Material names: `Shirt`, `Trousers`, `Shoes`, `Hair`, `Skin`, `Glasses`, `Eyes`. Reuse geometry and textures; clone skeletons and material instances per avatar.

The `CharacterRoot` parent already normalizes the bob-hair rest pose to 1.6955 m and grounds it at Y=0. Forward is +Z, up is +Y. Additional stature scaling is requestedHeight / 1.6955. Hair styles can change the top bound slightly. The UI must keep clip motion separate from world route/speed logic.

## Animation caveat

The source animation library and character bases share all 65 joint names, but their rest poses and bone lengths differ. These derivatives use source action rotations relative to the target's rest pose. Translation is retained only for root/pelvis in the authoring stage; use model-embedded rotations plus the application's contact IK. The exporter may emit constant rest translations on other bones, which must not be replaced with the unrelated source rig's translations.

Included: Idle_Loop, Interact, Push_Loop, Sitting_Idle_Loop, Walk_Formal_Loop, Walk_Loop. No pedaling clip exists in this Standard set. Cycling needs procedural IK in the application. A pose preview is not evidence of real-time browser behavior or validated foot/hand contact.

## Source and license evidence

Official source pages:
- https://quaternius.itch.io/universal-base-characters
- https://quaternius.itch.io/universal-animation-library
- https://quaternius.com/license.html

Both pack-specific current itch pages and the downloaded pack's bundled license identify CC0 1.0. The general creator website currently states Quaternius Asset License (QAL) v1.0, updated 2026-08-28. It permits use/modification and distribution of completed products that incorporate assets, while excluding standalone redistribution of the assets themselves. This conflicting presentation is recorded, not silently resolved into a broader redistribution grant.

Conservative delivery rule: integrate the derivatives into the completed application. Do not put raw ZIPs, original assets, source Blender files or a standalone character-asset pack in a public downloadable reproducibility bundle. This is a practical distribution boundary, not a legal opinion.

The `source_private/` directory is local working material only and must be excluded from public deployment and release archives. Evidence HTML pages are private provenance records, not app assets. `evidence/source_manifest.json` records the acquired archives' exact SHA256 and upload IDs; `evidence/base_LICENSE.txt` and `evidence/animation_LICENSE.txt` retain their bundled notices.

Original models and animations: Quaternius. Clothing, footwear, eyeglass construction, normalization and rest-relative retargeting were generated for this simulation. No endorsement by Quaternius is claimed.
