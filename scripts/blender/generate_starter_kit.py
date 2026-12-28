"""Headless, original geometry prototype. Run only on a fresh Blender process."""
import argparse
import json
import math
from pathlib import Path
import sys

import bpy


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    return parser.parse_args(argv)


def linear(v):
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def material(name, color):
    rgb = tuple(linear(int(color[i:i + 2], 16) / 255) for i in (0, 2, 4))
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = 0.85
    return m


def box(name, center, dimensions, mat, bevel=0.012, angle=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=center)
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = dimensions
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler.z = angle
    if bevel:
        mod = obj.modifiers.new("Small bevel", "BEVEL")
        mod.width = min(bevel, min(dimensions) / 3)
        mod.segments = 1
    obj.data.materials.append(mat)
    return obj


def reset_objects():
    # Only generated objects in the dedicated factory-startup process.
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)


def export_asset(out, manifest, name, family, state, category, placement,
                 pivot, footprint, collision_hint):
    path = out / f"{name}.glb"
    result = bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB",
                                      export_yup=True, export_animations=False)
    if "FINISHED" not in result or not path.is_file():
        raise RuntimeError(f"GLB export failed: {name}")
    deps = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            evaluated = obj.evaluated_get(deps)
            mesh = evaluated.to_mesh()
            mesh.calc_loop_triangles()
            tris += len(mesh.loop_triangles)
            evaluated.to_mesh_clear()
    manifest.append({
        "id": name, "family": family, "state": state, "category": category,
        "file": path.name, "placement": placement, "pivot": pivot,
        "footprint": footprint, "collision_hint": collision_hint,
        "triangles_estimate": tris,
        "provenance": "Original procedural geometry; generator included."
    })
    reset_objects()


def main():
    if not bpy.app.background:
        raise RuntimeError("Run using Blender --background --factory-startup.")
    out = args().output.resolve()
    out.mkdir(parents=True, exist_ok=False)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = 'NONE'
    stone = material("Muted stone", "747C79")
    stone_light = material("Stone highlight", "A0AAA0")
    dark = material("Mortar charcoal", "454C4B")
    wood = material("Weathered timber", "74533D")
    iron = material("Dark iron", "40484B")
    warm = material("Warm metal", "D9A65E")
    entries = []

    # Tile: exact 1 x 1 cell, top surface z=0.
    box("Mortar base", (0, 0, -0.135), (1, 1, 0.13), dark, 0)
    for x in (-0.25, 0.25):
        for y in (-0.25, 0.25):
            box("Paver", (x, y, -0.035), (0.48, 0.48, 0.07),
                stone_light if x == y else stone, 0.008)
    export_asset(out, entries, "dungeon_floor_stone", "dungeon_floor_stone",
                 "default", "terrain", "cell", "cell_top_center", [1, 1], "walkable_surface")

    # Wall and broken wall share edge-base origin.
    for row in range(3):
        for col in range(2):
            box("Wall stone", (-0.25 + col * 0.5, 0, 0.165 + row * 0.33),
                (0.49, 0.20, 0.32), stone if (row + col) % 2 else stone_light)
    export_asset(out, entries, "dungeon_wall_intact", "dungeon_wall", "intact",
                 "wall", "edge", "edge_base_center", [1, 1], "block_edge")
    for x, y, z, theta in [(-0.32, 0, .12, .1), (-.04, -.04, .10, -.15), (.29, .04, .08, .2)]:
        box("Rubble", (x, y, z), (.26, .20, z * 2), stone, angle=theta)
    export_asset(out, entries, "dungeon_wall_broken", "dungeon_wall", "broken",
                 "wall", "edge", "edge_base_center", [1, 1], "unblocked_edge")

    # Same frame in both states; leaf rotates around left hinge.
    for opened in (False, True):
        for x in (-0.44, 0.44):
            box("Frame post", (x, 0, .49), (.12, .18, .98), stone)
        box("Lintel", (0, 0, .99), (1, .18, .12), stone_light)
        hinge_x = -.38
        angle = -math.pi / 2 if opened else 0
        for col in range(4):
            u = .095 + col * .19
            box("Door plank", (hinge_x + u * math.cos(angle), u * math.sin(angle), .45),
                (.184, .08, .86), wood, angle=angle)
        for z in (.22, .68):
            u = .38
            box("Iron brace", (hinge_x + u * math.cos(angle), u * math.sin(angle), z),
                (.74, .10, .06), iron, angle=angle)
        state = "open" if opened else "closed"
        export_asset(out, entries, f"dungeon_door_{state}", "dungeon_door", state,
                     "door", "edge", "edge_base_center", [1, 1],
                     "unblocked_edge" if opened else "block_edge")

    # Stairs rise one unit over one cell beyond lower cell, in local -Y.
    for step in range(5):
        height = (step + 1) / 5
        box("Step", (0, -.6 - .2 * step, height / 2), (1, .20, height),
            stone_light if step % 2 else stone, .006)
    export_asset(out, entries, "dungeon_stairs_up", "dungeon_stairs_up",
                 "default", "structure", "cell", "lower_cell_center", [1, 2], "connect_surface")
    entries[-1]["surface_hint"] = {"from": [0, 0, 0], "to": [0, 1, 1]}

    box("Crate", (0, 0, .25), (.5, .5, .5), wood, .015)
    for z in (.06, .44):
        box("Crate band", (0, 0, z), (.52, .52, .07), iron)
    export_asset(out, entries, "dungeon_crate", "dungeon_crate",
                 "default", "prop", "cell", "ground_center", [1, 1], "optional_block_cell")

    bpy.ops.mesh.primitive_cylinder_add(vertices=24, radius=.33, depth=.07, location=(0, 0, .035))
    base = bpy.context.object
    base.name = "Token base"
    base.data.materials.append(iron)
    box("Facing mark", (0, -.25, .075), (.12, .08, .02), warm, .004)
    export_asset(out, entries, "token_base_generic", "token_base_generic",
                 "default", "token", "cell", "ground_center", [1, 1], "none")

    manifest = {
        "schema_version": 1,
        "blender_version": bpy.app.version_string,
        "units": "1 Blender unit = 1 scene unit = 5 ft nominal grid cell",
        "axes": "Blender Z-up, -Y forward; glTF Y-up, +Z forward",
        "assets": entries,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Exported {len(entries)} assets to {out}")


if __name__ == "__main__":
    main()
