use super::*;
use Problem::*;

fn check(edit: impl FnOnce(&mut MapData)) -> Result<ValidatedTemplate, Issue> {
    let mut doc = tavern::tavern();
    edit(&mut doc.map_data);
    parse_template(&serde_json::to_vec(&doc).unwrap())
}

fn rejects(reason: Problem, edit: impl FnOnce(&mut MapData)) {
    assert_eq!(check(edit).unwrap_err().problem, reason);
}

fn cell(x: i32, y: i32, z: i32) -> MapCell {
    MapCell { x, y, z }
}

#[test]
fn fixture_round_trip() {
    let doc = tavern::tavern();
    let bytes = serde_json::to_vec(&doc).unwrap();
    let result = parse_template(&bytes).unwrap();
    assert_eq!(result.document, doc);
    assert!(result.warnings.is_empty());
    assert_eq!(
        tavern_typescript().unwrap(),
        include_str!("../../../../shared/lantern-tavern.ts").replace("\r\n", "\n")
    );
}

#[test]
fn specification_example_stays_valid() {
    let example = include_str!("../../../../docs/M2_MAP_EDITOR.md")
        .split_once("```json")
        .unwrap()
        .1
        .split_once("```")
        .unwrap()
        .0;
    let parsed = parse_template(example.as_bytes()).unwrap();
    assert_eq!(parsed.document.name, "Landing study");
    assert_eq!(parsed.warnings, vec![Warning::IsolatedAreas(2)]);
}

#[test]
fn strict_wire_shape_and_text() {
    let mut doc = serde_json::to_value(tavern::tavern()).unwrap();
    doc["name"] = "   Inn   ".into();
    doc["mapData"]["spawns"][0]["label"] = "  Front ".into();
    let parse = |v: &serde_json::Value| parse_template(&serde_json::to_vec(v).unwrap());
    let cleaned = parse(&doc).unwrap().document;
    assert_eq!(cleaned.name, "Inn");
    assert_eq!(cleaned.map_data.spawns[0].label, "Front");
    for (pointer, value) in [
        ("/schemaVersion", serde_json::json!(2)),
        ("/name", serde_json::json!("a".repeat(121))),
        (
            "/mapData/props/0/assetId",
            serde_json::json!("https://example.invalid/file"),
        ),
        ("/mapData/spawns/0/id", serde_json::json!("bad")),
        ("/mapData/surfaces/0/x", serde_json::json!(0.5)),
        ("/mapData/spawns/0/label", serde_json::json!("a\nb")),
    ] {
        let mut bad = doc.clone();
        *bad.pointer_mut(pointer).unwrap() = value;
        assert!(parse(&bad).is_err(), "{pointer}");
    }
    let mut missing = doc.clone();
    missing["mapData"].as_object_mut().unwrap().remove("props");
    assert!(parse(&missing).is_err());
    doc["mapData"]["props"][0]["at"]["script"] = true.into();
    assert!(parse(&doc).is_err());
}

#[test]
fn boundaries_and_count_limits() {
    let mut bytes = serde_json::to_vec(&tavern::tavern()).unwrap();
    bytes.resize(MAX_BYTES, b' ');
    assert!(parse_template(&bytes).is_ok());
    bytes.push(b' ');
    assert_eq!(parse_template(&bytes).unwrap_err().problem, TooLarge);
    check(|m| {
        m.width = 40;
        m.height = 40;
        for z in [-4, 8] {
            m.surfaces.push(Surface {
                x: 39,
                y: 39,
                z,
                asset_id: FloorAsset::DungeonFloorStone,
            });
        }
    })
    .unwrap();
    rejects(OutsideBounds, |m| m.width = 41);
    rejects(OutsideBounds, |m| m.height = 0);
    rejects(OutsideBounds, |m| m.surfaces[0].z = -5);
    rejects(OutsideBounds, |m| m.surfaces[0].z = 9);
    rejects(OutsideBounds, |m| m.surfaces[0].x = i32::MIN);
    rejects(MissingSurface, |m| m.connections[0].upper.x = i32::MAX);
    rejects(Empty, |m| m.surfaces.clear());
    rejects(LimitExceeded, |m| {
        m.surfaces.resize(8193, m.surfaces[0].clone())
    });
    rejects(LimitExceeded, |m| m.edges.resize(4097, m.edges[0].clone()));
    rejects(LimitExceeded, |m| {
        m.connections.resize(513, m.connections[0].clone())
    });
    rejects(LimitExceeded, |m| m.props.resize(1025, m.props[0].clone()));
    rejects(LimitExceeded, |m| m.spawns.resize(129, m.spawns[0].clone()));
}

#[test]
fn shared_edges_and_identity() {
    rejects(DuplicateSurface, |m| m.surfaces.push(m.surfaces[0].clone()));
    rejects(DuplicateId, |m| m.props[0].id = m.spawns[0].id);
    rejects(InvalidEdgeState, |m| m.edges[0].state = EdgeState::Open);
    rejects(DuplicateEdge, |m| {
        m.edges[0].side = EdgeSide::PositiveY;
        m.edges[1].at = cell(0, 1, 0);
        m.edges[1].side = EdgeSide::NegativeY;
    });
}

#[test]
fn both_landings_and_the_entire_slope_are_reserved() {
    check(|m| m.connections[0].kind = ConnectionKind::Ramp).unwrap();
    rejects(InvalidSlope, |m| {
        m.connections[0].kind = ConnectionKind::Ramp;
        m.connections[0].upper = cell(9, 4, 2);
    });
    rejects(InvalidSlope, |m| m.connections[0].upper.z = 0);
    rejects(MissingSurface, |m| m.connections[0].upper.z = 2);
    rejects(InvalidSlope, |m| m.connections[0].upper = cell(8, 4, 2));
    for (y, z) in [(7, 0), (7, 1), (5, 1), (5, 2)] {
        rejects(ReservedRun, |m| {
            m.surfaces.push(Surface {
                x: 8,
                y,
                z,
                asset_id: FloorAsset::DungeonFloorStone,
            })
        });
    }
    rejects(ReservedRun, |m| {
        let mut other = m.connections[0].clone();
        other.id = MapItemId(Uuid::from_u128(4321));
        m.connections.push(other);
    });
    for (at, side) in [
        (cell(8, 8, 0), EdgeSide::NegativeY),
        (cell(8, 6, 1), EdgeSide::PositiveY),
        (cell(8, 6, 1), EdgeSide::NegativeY),
        (cell(8, 4, 2), EdgeSide::PositiveY),
    ] {
        rejects(ObstructedEntrance, |m| {
            m.edges[0].at = at;
            m.edges[0].side = side;
        });
        rejects(Occupied, |m| m.props[0].at = at);
    }
}

#[test]
fn rotated_footprints_and_spawns() {
    for facing in 0..4 {
        rejects(Occupied, |m| {
            m.props[1].facing = facing;
            m.spawns[0].at = if facing.is_multiple_of(2) {
                cell(4, 5, 0)
            } else {
                cell(3, 6, 0)
            };
        });
    }
    rejects(MissingSurface, |m| m.props[1].at = cell(11, 6, 0));
    rejects(Occupied, |m| m.props[1].at = m.props[0].at);
    rejects(EdgeInsideProp, |m| {
        m.edges[0].at = m.props[1].at;
        m.edges[0].side = EdgeSide::PositiveX;
    });
    rejects(InvalidFacing, |m| m.props[0].facing = 4);
    rejects(InvalidFacing, |m| m.spawns[0].facing = 255);
    rejects(Occupied, |m| m.spawns[0].at = m.spawns[1].at);
}

#[test]
fn disconnected_starts_are_warnings() {
    assert_eq!(
        check(|m| m.connections.clear()).unwrap().warnings,
        vec![Warning::IsolatedAreas(3), Warning::DisconnectedStarts]
    );
    assert_eq!(
        check(|m| m.spawns.clear()).unwrap().warnings,
        vec![Warning::MissingSpawns]
    );
}

#[test]
fn test_encounter_owns_terrain_in_both_directions() {
    let mut saved = SavedTemplate {
        id: TemplateId(Uuid::from_u128(14)),
        revision: 3,
        created_at: String::new(),
        updated_at: String::new(),
        document: tavern::tavern(),
    };
    let original = saved.document.clone();
    let mut copy = TestEncounter::capture(TestEncounterId(Uuid::from_u128(15)), &saved);
    saved.document.map_data.edges[0].state = EdgeState::Broken;
    saved.document.map_data.surfaces.pop();
    saved.document.map_data.connections.clear();
    saved.revision += 1;
    assert_eq!(copy.source.template_id, saved.id);
    assert_eq!(copy.source.source_revision, 3);
    assert_eq!(copy.document, original);
    let after_edit = saved.document.clone();
    copy.document.map_data.spawns[0].label = "Guest".into();
    copy.document.map_data.props.clear();
    copy.document.map_data.edges.clear();
    assert_eq!(saved.document, after_edit);
}
