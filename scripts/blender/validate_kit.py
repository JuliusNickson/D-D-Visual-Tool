"""Check starter-kit manifest and GLB container structure using standard Python."""
import argparse
import json
from pathlib import Path
import struct


def validate_glb(path):
    data = path.read_bytes()
    if len(data) < 20:
        raise ValueError(f"{path.name}: truncated GLB")
    magic, version, length = struct.unpack_from("<4sII", data)
    if magic != b"glTF" or version != 2 or length != len(data):
        raise ValueError(f"{path.name}: invalid GLB header")
    offset = 12
    chunk_types = []
    document = None
    while offset < length:
        if offset + 8 > length:
            raise ValueError(f"{path.name}: truncated chunk header")
        size, kind = struct.unpack_from("<I4s", data, offset)
        offset += 8
        end = offset + size
        if size % 4 or end > length:
            raise ValueError(f"{path.name}: invalid chunk length")
        chunk_types.append(kind)
        if kind == b"JSON":
            document = json.loads(data[offset:end])
        offset = end
    if chunk_types[0] != b"JSON" or not document or not document.get("meshes"):
        raise ValueError(f"{path.name}: missing GLB JSON/meshes")
    if document.get("asset", {}).get("version") != "2.0":
        raise ValueError(f"{path.name}: invalid glTF version")
    if document.get("cameras"):
        raise ValueError(f"{path.name}: unexpected camera")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("directory", type=Path)
    root = p.parse_args().directory.resolve()
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if manifest["schema_version"] != 1 or not manifest["assets"]:
        raise ValueError("Unsupported or empty manifest")
    ids, files = set(), set()
    for entry in manifest["assets"]:
        asset_id, file = entry["id"], entry["file"]
        if asset_id in ids or file in files:
            raise ValueError(f"Duplicate ID or file: {asset_id}")
        if Path(file).name != file or not file.endswith(".glb"):
            raise ValueError(f"Expected flat relative GLB name: {file}")
        if not all(k in entry for k in ("family", "state", "category", "footprint",
                                       "pivot", "placement", "collision_hint", "provenance")):
            raise ValueError(f"Incomplete metadata: {asset_id}")
        validate_glb(root / file)
        ids.add(asset_id)
        files.add(file)
        print(f"OK {asset_id}")
    if files != {x.name for x in root.glob("*.glb")}:
        raise ValueError("Unreferenced GLB files")
    print(f"Validated {len(ids)} assets (container and metadata only).")


if __name__ == "__main__":
    main()
