# Art direction — original gothic tabletop

## Visual goal
Stylized low-poly dark fantasy, like a carefully painted miniature diorama rather than a photorealistic game. Ancient stone, worn timber, muted vegetation, warm candlelight and cold fog. Readability beats atmosphere: tabletop players must identify walkable surfaces, edges, tokens and target overlays immediately.

## Palette (sRGB guide, not strict shader values)
| Role | Color |
| --- | --- |
| Charcoal / background | #202629 |
| Stone midtone | #747C79 |
| Stone highlight | #A0AAA0 |
| Timber | #74533D |
| Moss | #526C52 |
| Cold light | #9CBAC5 |
| Warm light | #D9A65E |
| UI gold | #D6B77A |
| Ally indicator | #62A8DF |
| Enemy indicator | #CD635E |
| Movement preview | #5DBB91 |
| Warning | #E4A34C |

Use material response and color separation rather than extreme saturation. Keep fog soft and optional; don't hide active units with bloom, mist or deep shadows. Use pattern/outline/icon cues alongside color. Minimize distracting VFX; offer reduced motion and disable flashes.

## Camera and lighting
Orthographic, angled down (roughly 35–55 degrees), 90-degree rotation, top-down option. Frame active scene with zoom and pan; selectable floor/cutaway mode. Ambient fill, one soft directional light and localized warm emissive props. Prefer baked/simple tonal shading and limited dynamic shadows in MVP.

## Model design
- Chunky, readable silhouettes; bevel hard edges, vary stone sizes subtly, restrained hand-painted wear.
- Models should look consistent across thematic sets. Avoid highly detailed photorealistic models mixed with minimalist props.
- Props attach cleanly to tile grid; avoid protruding geometry that misrepresents collision.
- Tokens on circular or simple bases, readable facing mark, recognizable silhouette, team ring and optional label. Miniatures can be static first; use simple rotations and movement arcs before rigging.
- Creature footprint is rules-driven, not inferred from model size.
- Destruction: model variants (intact, damaged, broken), debris as decorative mesh. State is server-owned; animation is a client presentation.

## UI direction
Dark charcoal, desaturated green-gray panels, warm metallic accents. Top initiative ribbon, center battlefield, slim left action toolbar, right contextual character/object inspector, bottom turn controls. DM-only tools indicated by clear labels; player view omits editing and hidden data. No tiny labels or needless ornaments. Prioritize contrast, keyboard navigation and tooltips.

## Asset priorities
1. Graybox: ground tile, wall edge, stairs, door, creature primitives.
2. MVP dungeon: stone/wood/dirt tiles, 1-cell wall/door, corner, pillar, stairs, bridge, crates, barrel, rubble, torch, 5 generic tokens.
3. Environment expansion: forest, swamp, ruined building props, enemy variants, status icons and spell VFX.
4. Final polish: character models/animations, lighting presets and optional decorative effects.

A planning ceiling of 85 assets was discussed, but ship a cohesive 10–20 piece kit first. Reuse meshes/materials and generate variants. Use ChatGPT for original concept art, Codex for procedural geometric meshes, Blender/Blockbench for hand refinement; don't assume AI concept art is clean game-ready texture or a 3D model.

## Art acceptance review
At tactical zoom, can DM identify tile heights, blocked edges, doors and token facing? Do assets tile without unintended gaps? Are placement pivots consistent? Are effects legible in both light and dark scenes? Does a generic map look intentional with only the starter kit? Review a composite scene before expanding. Avoid exact copies of commercial game maps/assets; track provenance for every external input.
