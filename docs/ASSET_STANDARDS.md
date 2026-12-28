# Asset standards

## Units, axes and pivots
Logical grid is (x,y,z) where horizontal cell and elevation tick equal 5 ft. Render convention deliberately uses **1 scene unit per grid cell**, not physical meters: (x+0.5,z,y+0.5) in Three.js for cell centers. For Blender creation use 1 Blender unit, X/Y horizontal, Z vertical. glTF Y-up export maps Blender (X,Y,Z) to (X,Z,-Y); therefore Blender's negative Y corresponds to positive logical map Y / Three.js Z. Apply transforms before export, avoid negative scale.
- Tile: origin centered on tile top at (0,0,0); spans -0.5..+0.5 in Blender X/Y; thickness below Z=0.
- Character/prop: origin centered at ground contact, Z=0; base footprint appropriate to metadata.
- Wall/door edge: origin centered at base of wall on edge; local Blender X is across width, local negative Y is forward; width 1 unless explicitly defined. Placement on a cell edge uses integer boundary and half-cell along the edge.
- Stair: lower landing cell center origin, up toward local -Y (Three.js +Z). Manifest describes lower/upper surfaces; walkability is not inferred from steps.
- Rotations: multiples of 90 degrees around vertical axis in map editor; define orientation zero consistently. Don't mirror asymmetrical assets by negative scale.
- Intact/broken/open variants must share pivot, placement scale and stable family ID. Variants are visual only; collision changes are explicit gameplay metadata.

## Format and organization
GLB/glTF2.0 for distribution; .blend, source textures and original manifests kept separately. Export one GLB per state/asset; embedded materials; no cameras/lights in generic assets. Names lower_snake_case and semantic IDs such as dungeon_wall_stone_01. Do not hardcode paths in gameplay definitions; map asset ID -> version -> authorized URL. Include `schema_version` in manifests, relative path, category, state, footprint, pivot, axis/units, license/provenance, optional collision/edge hints and dependencies. Asset manifest metadata only suggests map editor defaults; server validates maps and does not trust client-provided collision data.

Example:
```json
{"id":"dungeon_wall_stone_01","family":"dungeon_wall_stone","state":"intact","category":"wall","file":"dungeon_wall_stone_01.glb","footprint":[1,1],"pivot":"edge_base_center","placement":"edge","collision_hint":"block_edge","provenance":"original procedural geometry"}
```

## Budgets (initial targets; profile and adjust)
| Asset | Triangle target | Materials | Texture target |
| --- | ---: | ---: | --- |
| Floor tile | <= 200 | 1–2 | shared atlas / 512 |
| Modular wall/door | <= 700 | 1–3 | shared atlas / 512 |
| Small prop | <= 1,000 | 1–3 | 512 |
| Large structure | <= 4,000 | 1–4 | 1024 |
| Static miniature | 1,000–5,000 | 1–3 | 512–1024 |
| VFX mesh | <= 500 | 1–2 | shared texture |
Use instancing for repeated tiles/props; avoid unnecessary geometry, alpha overdraw and per-cell lights. Use UVs and PBR baseColor/roughness/metallic; prefer shared atlas/materials. Maintain a static fallback for animated assets. Performance gate is an actual composite scene on target hardware, not triangle counts alone.

## Approval checklist
- [ ] GLB valid and loadable in Blender or Three.js; no missing textures.
- [ ] Correct pivot, bounds, orientation, scale; rotate and snap alongside 1x1 tile.
- [ ] Stable IDs and variant alignment; no embedded camera/light.
- [ ] Collision metadata checked against intended map edge/surface behavior.
- [ ] Normals correct; material palette coherent; no visible artifacts at gameplay camera.
- [ ] Triangle/material budgets checked; shader and texture memory profiled.
- [ ] Provenance, license/permission and author noted. No trademarked character reproductions or unlicensed asset copies.
- [ ] Reproducible generator source or original .blend committed as appropriate; generated output not edited directly.
- [ ] Test scene screenshot and review notes for approved batch.
