# Codex + Blender modular asset pipeline

This workflow turns a written asset spec into reproducible geometry and GLB files. Use it for geometric pieces (floor, wall, door, stairs, crates, barrels, bridges), not as a guarantee of polished organic character art.

## Setup
Install Blender from https://www.blender.org/download/ and ensure `blender --version` works in your terminal. On macOS the executable is commonly inside `/Applications/Blender.app/Contents/MacOS/Blender`. Verify your installed path. Open the repo in Cursor or start Codex CLI in it. Give Codex only the asset-related task; use a separate Git branch/worktree from gameplay changes.

References: https://docs.blender.org/manual/en/latest/advanced/command_line/arguments.html and https://docs.blender.org/api/current/bpy.ops.export_scene.html (match API docs to the installed Blender version). Use Blender's bundled Python with bpy; normal Python alone cannot run the generator.

## Repeatable loop
1. Define asset ID, placement, exact bounds/pivot, variant and palette.
2. Ask Codex to inspect the asset standards and propose a minimal batch, rather than generating hundreds of objects.
3. Have Codex create a versioned Blender Python script in `scripts/blender/`. Use explicit deterministic geometry, fixed palette and predictable material names. Avoid relying on active selection, arbitrary plugins or network downloads.
4. Run in background with factory startup in a **new output directory**; do not run destructive scripts in a live artist .blend file:
   ```bash
   blender --background --factory-startup --python-exit-code 1 \
     --python scripts/blender/generate_starter_kit.py -- \
     --output assets/generated/review-001
   python3 scripts/blender/validate_kit.py assets/generated/review-001
   ```
   On macOS substitute the verified executable path if necessary. Script refuses an existing output directory. Generated outputs are disposable review artifacts; original scripts and approved sources are durable.
5. Inspect each GLB by importing into a clean Blender scene or loading in Three.js. Use a 3x3 floor, walls, door, stairs and token for size/pivot/orientation inspection. Compare variants at the same world transform. Review screenshots and visual quality, not only successful export.
6. Approve or revise. Don't overwrite existing approved assets; version new batches and register IDs in the asset catalog. Commit generator and approved manifests; use Git LFS/object storage for large binaries as needed.

## Example included
`generate_starter_kit.py` generates a small original dungeon set with floor, intact and broken wall, closed and open door, stairs, crate and a simple token base. It exports GLB and a manifest with placement, pivot, footprint and collision hints. These are graybox/first-pass assets, not polished final artwork. The validator checks manifest IDs, file presence and GLB header/chunk integrity. It is not a substitute for visual, gameplay collision or performance QA.

## Prompt: new modular asset batch
> Read AGENTS.md, docs/ART_DIRECTION.md, docs/ASSET_STANDARDS.md and docs/BLENDER_PIPELINE.md. Inspect the existing generator. Add a small original gothic dungeon prop batch: barrel, rubble and a bridge with an intact and collapsed variant. Use one Blender unit per grid cell, X/Y horizontal, Z-up, negative Y facing positive Three.js +Z. Preserve shared origin for variants. Use deterministic primitive geometry, muted palette and simple beveled shapes. Export one GLB per asset and generate versioned manifest entries. Run Blender with factory startup in a new output directory (never overwrite existing source or generated kit). Run the validator and report exact files, tests, triangle estimates and unverified visual issues. Do not modify combat logic or copy existing commercial assets.

## Prompt: improve art quality
> Inspect the generated kit in a clean review scene. Preserve all IDs, dimensions, variants, pivot conventions and metadata. Improve the stone silhouettes and color breakup using a small number of original material variations. Keep wall edges and tile seams aligned. Don't add photorealistic textures or complex shaders, and respect triangle budgets. Generate a separate review batch and compare before/after screenshots from the same orthographic camera.

## Three.js integration outline
- Load GLB via GLTFLoader or useGLTF using URL from approved catalog.
- Put the loaded scene inside an object-placement group; transform the group, not individual exported node offsets.
- Map a cell-centered pivot to (x+0.5, z, y+0.5) and edge pivots to edge coordinates.
- Cache shared geometry/materials and instance suitable repeated meshes. Clone per-instance state only when necessary.
- Render a door's current server state by selecting the corresponding model ID; update navigation only from server state.
- Use separate logical collision/visibility metadata; a mesh can be decorative and never authorizes movement.

## Asset approval
Use the checklist in ASSET_STANDARDS.md. Inspect sources/license for all externally generated or downloaded assets. Record Blender version, script commit, output manifest hash and reviewer. If Blender is not installed, Codex can prepare code and instructions but must not claim exports succeeded.
