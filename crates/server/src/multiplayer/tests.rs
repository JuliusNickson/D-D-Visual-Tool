use super::*;
use crate::combats::{Member as CapturedMember, Sources};
use combat_core::{skirmish::combat::Command, EncounterId, EntityId};
use grid_engine::GridPosition;
use protocol::{
    combat::{ConditionId, DownStatus},
    profile::{parse_profile, ProfileId, ProfileOwner, SavedProfile},
    template::{lantern_tavern, SavedTemplate, TemplateId},
};
use serde_json::{json, Value};

const DM: Uuid = Uuid::from_u128(100);
const PLAYER: Uuid = Uuid::from_u128(101);
const SPECTATOR: Uuid = Uuid::from_u128(102);
const OTHER: Uuid = Uuid::from_u128(103);
const FIGHT: Uuid = Uuid::from_u128(200);
const PC: CombatantId = CombatantId(Uuid::from_u128(201));
const ALLY: CombatantId = CombatantId(Uuid::from_u128(202));
const ENEMY: CombatantId = CombatantId(Uuid::from_u128(203));
const HIDDEN: CombatantId = CombatantId(Uuid::from_u128(204));

fn at(x: i32, y: i32, z: i32) -> MapCell {
    MapCell { x, y, z }
}

fn saved() -> Saved {
    let roster = [
        (PC, "Hero", "player", (8, 8, 0), 20),
        (ALLY, "Companion", "player", (9, 8, 0), 18),
        (ENEMY, "Visible foe", "enemy", (9, 3, 0), 15),
        (HIDDEN, "SECRET_MONSTER", "enemy", (8, 3, 2), 30),
    ]
    .into_iter()
    .map(|(id, name, kind, (x, y, z), initiative)| {
        let profile = json!({
            "schemaVersion":1,"name":name,"kind":kind,"emblem":"wolf","sizeCells":1,
            "armorClass":13,"maxHp":97,"speeds":{"walk":30,"climb":0,"fly":60,"swim":0,"burrow":0},
            "modifiers":{"str":3,"dex":1,"con":1,"int":-2,"wis":0,"cha":-1},
            "abilities":[],"resistances":["fire"],"notes":"SECRET_PROFILE","aurora":"","obsidian":""
        });
        CapturedMember {
            id: EntityId(id.0),
            profile: SavedProfile {
                id: ProfileId(Uuid::new_v4()),
                owner: ProfileOwner::LocalDm,
                revision: 1,
                document: parse_profile(&serde_json::to_vec(&profile).unwrap())
                    .unwrap()
                    .into_document(),
            },
            start: GridPosition { x, y, z },
            initiative,
        }
    })
    .collect();
    let mut map = lantern_tavern().unwrap().document;
    map.name = "SECRET_MAP".into();
    let sources = Sources {
        map: SavedTemplate {
            id: TemplateId(Uuid::new_v4()),
            revision: 1,
            created_at: String::new(),
            updated_at: String::new(),
            document: map,
        },
        roster,
    };
    let mut combat = sources.build(None).unwrap();
    combat.apply(1, Command::Start).unwrap();
    Saved {
        id: EncounterId(FIGHT),
        sources,
        combat,
        outcome: None,
    }
}

fn fixture() -> CombatView {
    view(saved())
}
fn policy(full: &CombatView) -> RoomPermissions {
    let mut room = RoomPermissions::new(FIGHT, DM).unwrap();
    room.set_member(DM, PLAYER, AudienceRole::Player, &[PC], full)
        .unwrap();
    room.set_member(DM, SPECTATOR, AudienceRole::Spectator, &[], full)
        .unwrap();
    room
}

fn disclose(full: &CombatView) -> Reveal {
    let cells = [at(8, 8, 0), at(9, 8, 0), at(9, 3, 0), at(8, 3, 0)];
    Reveal::new(
        cells,
        full.document.map_data.edges.iter().map(|e| e.id),
        [PC, ALLY, ENEMY, HIDDEN],
    )
}

fn audience(p: Projection) -> AudienceCombatView {
    match p {
        Projection::Audience(v) => *v,
        Projection::Dm(_) => panic!("DM view returned to audience"),
    }
}

#[test]
fn same_fight_has_three_distinct_serialized_projections() {
    let full = fixture();
    let mut room = policy(&full);
    // New members see nothing until explicitly revealed.
    let empty = audience(room.project_saved(PLAYER, saved()).unwrap());
    assert!(empty.combatants.is_empty() && empty.battlefield.surfaces.is_empty());
    assert!(empty.owned.is_empty() && empty.order.is_empty());
    room.reveal(DM, PLAYER, disclose(&full)).unwrap();
    room.reveal(DM, SPECTATOR, disclose(&full)).unwrap();

    let Projection::Dm(dm) = room.project_saved(DM, saved()).unwrap() else {
        panic!("DM")
    };
    assert_eq!(dm.combatants.len(), 4);
    assert_eq!(dm.current, Some(HIDDEN));
    assert_eq!(dm.document.name, "SECRET_MAP");
    let p = audience(room.project_saved(PLAYER, saved()).unwrap());
    let s = audience(room.project_saved(SPECTATOR, saved()).unwrap());
    assert_eq!(p.combatants.len(), 3);
    assert_eq!(p.owned.len(), 1);
    assert_eq!(p.owned[0].id, PC);
    assert_eq!(p.owned[0].maximum_hp, 97);
    assert!(
        !p.combatants
            .iter()
            .find(|c| c.id == ENEMY)
            .unwrap()
            .controlled
    );
    assert!(p.combatants.iter().find(|c| c.id == PC).unwrap().controlled);
    assert_eq!(p.current, None);
    assert_eq!(p.order, vec![PC, ALLY, ENEMY]);
    assert_eq!(s.combatants.len(), 3);
    assert!(s.owned.is_empty() && s.combatants.iter().all(|c| !c.controlled));
    for value in [
        serde_json::to_value(p).unwrap(),
        serde_json::to_value(s).unwrap(),
    ] {
        let text = value.to_string();
        for secret in [
            "SECRET",
            "lockedDoors",
            "breakTriggers",
            "notes",
            "resistances",
            "condition",
            "templateId",
            "sourceRevision",
            "revision",
            "spawns",
            "initiative",
            "speedFeet",
            "profileId",
            "terrain",
        ] {
            assert!(!text.contains(secret), "{secret}: {text}");
        }
        assert!(!text.contains(&HIDDEN.0.to_string()));
        assert!(value["battlefield"]["surfaces"]
            .as_array()
            .unwrap()
            .iter()
            .all(|s| s["z"] == 0));
        assert!(value["battlefield"].get("spawns").is_none());
    }
}

#[test]
fn ownership_revoke_and_cross_fight_fail_closed() {
    let mut full = fixture();
    let mut room = policy(&full);
    assert_eq!(
        room.set_member(PLAYER, OTHER, AudienceRole::Player, &[ALLY], &full),
        Err(Denied)
    );
    assert_eq!(
        room.set_member(DM, OTHER, AudienceRole::Player, &[PC], &full),
        Err(Denied)
    );
    assert_eq!(
        room.set_member(DM, OTHER, AudienceRole::Player, &[ENEMY], &full),
        Err(Denied)
    );
    assert_eq!(
        room.set_member(DM, OTHER, AudienceRole::Spectator, &[ALLY], &full),
        Err(Denied)
    );
    assert_eq!(
        room.set_member(DM, OTHER, AudienceRole::Player, &[ALLY, ALLY], &full),
        Err(Denied)
    );
    assert_eq!(room.reveal(PLAYER, PLAYER, disclose(&full)), Err(Denied));
    assert!(room.can_read_private(DM, FIGHT));
    assert!(!room.can_read_private(PLAYER, FIGHT));
    assert!(!room.can_read_private(DM, OTHER));
    assert!(room.project_saved(OTHER, saved()).is_err());
    let mut wrong = saved();
    wrong.id = EncounterId(OTHER);
    assert!(room.project_saved(DM, wrong).is_err());
    room.reveal(DM, PLAYER, disclose(&full)).unwrap();
    let end = CombatCommand::EndTurn { combatant_id: PC };
    assert_eq!(room.check_command(PLAYER, &full, &end), Ok(()));
    assert_eq!(room.check_command(SPECTATOR, &full, &end), Err(Denied));
    assert_eq!(room.revoke(PLAYER, SPECTATOR), Err(Denied));
    room.revoke(DM, PLAYER).unwrap();
    assert!(!room.can_read(PLAYER, FIGHT));
    assert!(room.project_saved(PLAYER, saved()).is_err());
    assert_eq!(room.check_command(PLAYER, &full, &end), Err(Denied));
    room.set_member(DM, OTHER, AudienceRole::Player, &[PC], &full)
        .unwrap();
    assert_eq!(room.check_command(OTHER, &full, &end), Err(Denied));
    full.id.0 = OTHER;
    assert_eq!(room.check_command(DM, &full, &end), Err(Denied));
}

#[test]
fn player_intent_allowlist_and_hidden_targets() {
    let full = fixture();
    let mut room = policy(&full);
    room.reveal(DM, PLAYER, disclose(&full)).unwrap();
    let check = |c| room.check_command(PLAYER, &full, &c);
    assert!(check(CombatCommand::Walk {
        combatant_id: PC,
        destination: at(9, 8, 0)
    })
    .is_ok());
    for id in [ALLY, ENEMY, HIDDEN, CombatantId(OTHER)] {
        assert_eq!(
            check(CombatCommand::EndTurn { combatant_id: id }),
            Err(Denied)
        );
    }
    for destination in [at(8, 3, 2), at(i32::MAX, i32::MIN, 0)] {
        assert_eq!(
            check(CombatCommand::Fly {
                combatant_id: PC,
                destination
            }),
            Err(Denied)
        );
    }
    let commands = [
        CombatCommand::Start {},
        CombatCommand::Pause {},
        CombatCommand::Damage {
            combatant_id: PC,
            amount: 1,
        },
        CombatCommand::Heal {
            combatant_id: PC,
            amount: 1,
        },
        CombatCommand::Adjudicate {
            combatant_id: PC,
            status: DownStatus::Defeated,
        },
        CombatCommand::RemoveCondition {
            condition_id: ConditionId(2),
        },
        CombatCommand::CollapseFloor {
            cells: vec![at(8, 8, 0)],
        },
        CombatCommand::UseDoor {
            combatant_id: PC,
            door_id: MapItemId(OTHER),
            open: true,
        },
        CombatCommand::SetBreakTrigger {
            object_id: MapItemId(OTHER),
            cells: vec![],
        },
    ];
    for cmd in commands {
        assert_eq!(check(cmd), Err(Denied));
    }
}

#[test]
fn whole_footprint_and_reveal_reset() {
    let mut full = fixture();
    full.combatants
        .iter_mut()
        .find(|c| c.id == PC)
        .unwrap()
        .size_cells = 2;
    let mut room = policy(&full);
    room.reveal(
        DM,
        PLAYER,
        Reveal::new([at(8, 8, 0), at(9, 8, 0)], [], [PC]),
    )
    .unwrap();
    let p = audience(room.project(PLAYER, full).unwrap());
    assert!(p.combatants.is_empty() && p.owned.is_empty());
    let full = fixture();
    room.reveal(DM, PLAYER, disclose(&full)).unwrap();
    room.set_member(DM, PLAYER, AudienceRole::Spectator, &[], &full)
        .unwrap();
    let p = audience(room.project_saved(PLAYER, saved()).unwrap());
    assert!(p.combatants.is_empty() && p.owned.is_empty());
}

#[test]
fn hidden_changes_do_not_change_serialized_audience_view() {
    let full = fixture();
    let mut room = policy(&full);
    room.reveal(DM, PLAYER, disclose(&full)).unwrap();
    let before =
        serde_json::to_value(audience(room.project_saved(PLAYER, saved()).unwrap())).unwrap();
    let mut changed = saved();
    changed
        .combat
        .apply(
            2,
            Command::Health(
                EntityId(HIDDEN.0),
                combat_core::skirmish::combat::HealthChange::Damage(1),
            ),
        )
        .unwrap();
    let after: Value =
        serde_json::to_value(audience(room.project_saved(PLAYER, changed).unwrap())).unwrap();
    assert_eq!(before, after);
}

#[test]
fn geometry_requires_explicit_ids_and_all_footprint_cells() {
    let mut full = fixture();
    let door = MapItemId(Uuid::from_u128(301));
    let table = MapItemId(Uuid::from_u128(302));
    let secret = MapItemId(Uuid::from_u128(303));
    let map = &mut full.document.map_data;
    map.edges = vec![
        serde_json::from_value(
            json!({"id":door,"at":at(8,8,0),"side":"positiveX","kind":"door","state":"closed"}),
        )
        .unwrap(),
        serde_json::from_value(
            json!({"id":secret,"at":at(8,8,0),"side":"positiveY","kind":"wall","state":"intact"}),
        )
        .unwrap(),
    ];
    map.props = vec![serde_json::from_value(
        json!({"id":table,"at":at(8,8,0),"assetId":"table_placeholder","facing":0}),
    )
    .unwrap()];
    full.locked_doors = vec![door];
    full.terrain.break_triggers = Some(vec![protocol::combat::BreakTrigger {
        object_id: secret,
        cells: vec![at(8, 3, 2)],
    }]);
    full.conditions.push(
        serde_json::from_value(json!({"id":2,"effect":{"kind":"custom","targetId":PC,
        "sourceId":HIDDEN,"concentrationId":null,"duration":null,"note":"SECRET_NOTE"}}))
        .unwrap(),
    );
    let mut room = policy(&full);
    room.reveal(DM, PLAYER, Reveal::new([at(8, 8, 0)], [door, table], [PC]))
        .unwrap();
    let step = CombatCommand::UseDoor {
        combatant_id: PC,
        door_id: door,
        open: true,
    };
    assert!(room.check_command(PLAYER, &full, &step).is_ok());
    let p = audience(room.project(PLAYER, full).unwrap());
    assert_eq!(p.battlefield.edges.len(), 1);
    assert_eq!(p.battlefield.edges[0].id, door);
    assert!(p.battlefield.props.is_empty());
    let text = serde_json::to_string(&p).unwrap();
    for secret in [
        secret.0.to_string(),
        HIDDEN.0.to_string(),
        "SECRET_NOTE".into(),
        "lockedDoors".into(),
        "breakTriggers".into(),
    ] {
        assert!(!text.contains(&secret));
    }
}

#[test]
fn room_membership_is_bounded() {
    let full = fixture();
    let mut room = RoomPermissions::new(FIGHT, DM).unwrap();
    for n in 0..16 {
        assert!(room
            .set_member(
                DM,
                Uuid::from_u128(500 + n),
                AudienceRole::Spectator,
                &[],
                &full
            )
            .is_ok());
    }
    assert_eq!(
        room.set_member(DM, OTHER, AudienceRole::Spectator, &[], &full),
        Err(Denied)
    );
    room.revoke(DM, Uuid::from_u128(500)).unwrap();
    assert!(room
        .set_member(DM, OTHER, AudienceRole::Spectator, &[], &full)
        .is_ok());
}
