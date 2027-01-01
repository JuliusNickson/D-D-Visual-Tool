use super::*;
use crate::skirmish::Side;
use grid_engine::{
    surface::{Cover, Footprint},
    GridBounds,
};

const ONE: Footprint = Footprint::SINGLE;
const DOOR: u128 = 1;
const WALL: u128 = 2;
const RAIL: u128 = 3;
const TABLE: u128 = 4;
const CRATE: u128 = 5;

fn at(x: i32, y: i32, z: i32) -> GridPosition {
    GridPosition { x, y, z }
}
fn id(n: u128) -> ObjectId {
    ObjectId(Uuid::from_u128(n))
}
fn door(n: u128) -> DoorId {
    DoorId(Uuid::from_u128(n))
}

/// A 12 by 6 ground floor and a 12 by 4 bridge two levels above it. On the ground a flight climbs
/// from (0, 5) to (2, 5). On the bridge a closed door and a wall stand after x = 5 and x = 8, a
/// rail on the edge at (3, 3), a table on (10, 0) and (11, 0), and a crate on (11, 3).
fn terrain() -> Terrain {
    let ground = (0..12).flat_map(|x| (0..5).map(move |y| at(x, y, 0)));
    let bridge = (0..12).flat_map(|x| (0..4).map(move |y| at(x, y, 2)));
    let floors: Vec<_> = ground
        .chain(bridge)
        .chain([at(0, 5, 0), at(2, 5, 1)])
        .collect();
    let props = [at(10, 0, 2), at(11, 0, 2), at(11, 3, 2)];
    let door_edge = (at(5, 0, 2), at(6, 0, 2));
    let wall = (at(8, 0, 2), at(9, 0, 2));
    let rail = (at(3, 3, 2), at(3, 4, 2));
    let walkable = floors.iter().copied().filter(|p| !props.contains(p));
    let graph = SurfaceGraph::new(
        walkable,
        [door_edge, wall, rail],
        [(at(0, 5, 0), at(2, 5, 1))],
    )
    .unwrap()
    .with_airspace(
        GridBounds {
            width: 12,
            height: 6,
            min_elevation: 0,
            max_elevation: 4,
        },
        floors.iter().copied(),
    );
    let edge = |n, (a, b)| Object::new(id(n), Place::Edge(a, b));
    Terrain {
        graph,
        doors: vec![Door::new(door(DOOR), door_edge, false)],
        objects: vec![
            edge(DOOR, door_edge),
            edge(WALL, wall),
            edge(RAIL, rail),
            Object::new(id(TABLE), Place::Cells(props[..2].to_vec())),
            Object::new(id(CRATE), Place::Cells(props[2..].to_vec())),
        ],
    }
}

fn who(n: u128) -> EntityId {
    EntityId(Uuid::from_u128(n))
}

/// A scout on the bridge, a 2-wide ogre, a 4-wide giant and a guard on the ground below them.
fn roster() -> Vec<Participant> {
    [
        (1, 1, at(1, 0, 2)),
        (2, 2, at(3, 0, 2)),
        (3, 4, at(6, 0, 0)),
        (4, 1, at(1, 0, 0)),
    ]
    .map(|(n, size, position)| Participant {
        creature: Combatant {
            id: who(n),
            side: Side::Players,
            size: Footprint::square(size).unwrap(),
            position,
            remaining_feet: 30,
            remaining_flight_feet: 30,
        },
        initiative: 10 - n as i32,
        max_hp: 20,
        defenses: Defenses::default(),
    })
    .into()
}

fn fight() -> Combat {
    let mut c = Combat::draft(terrain(), roster()).unwrap();
    c.apply(1, Command::Start).unwrap();
    c
}
fn send(c: &mut Combat, change: TerrainChange) -> Result<(), CombatError> {
    c.apply(c.revision(), Command::Terrain(change))
}
fn reload(c: &Combat) -> Result<Combat, InvalidSnapshot> {
    Combat::restore(terrain(), roster(), c.revision(), c.snapshot())
}
/// The change is accepted and the fight reopens exactly as it was.
fn accept(c: &mut Combat, change: TerrainChange) {
    send(c, change).unwrap();
    assert_eq!(reload(c).as_ref(), Ok(&*c));
}
fn reject(c: &mut Combat, change: TerrainChange, error: CombatError) {
    let before = (c.snapshot(), c.revision());
    assert_eq!(send(c, change), Err(error));
    assert_eq!((c.snapshot(), c.revision()), before);
}
fn hp(current: u32, maximum: u32) -> ObjectHp {
    ObjectHp { current, maximum }
}
fn sees(c: &Combat, a: GridPosition, b: GridPosition) -> bool {
    c.board.terrain.cover(a, ONE, b, ONE).unwrap() != Cover::Total
}
fn steps(c: &Combat, a: GridPosition, b: GridPosition) -> bool {
    c.board.terrain.neighbors(a, ONE).contains_key(&b)
}

#[test]
fn objects_need_hp_before_damage_and_break_at_zero() {
    use TerrainChange::*;
    let mut c = fight();
    let (left, right) = (at(8, 0, 2), at(9, 0, 2));
    reject(&mut c, Damage(id(WALL), 5), CombatError::NoObjectHp);
    for bad in [hp(0, 10), hp(11, 10), hp(1, 0), hp(1, 100_000)] {
        reject(&mut c, SetHp(id(WALL), bad), CombatError::InvalidObjectHp);
    }
    accept(&mut c, SetHp(id(WALL), hp(10, 10)));
    reject(
        &mut c,
        SetHp(id(WALL), hp(10, 10)),
        CombatError::UnchangedHp,
    );
    reject(&mut c, Damage(id(WALL), 0), CombatError::InvalidAmount);
    accept(&mut c, Damage(id(WALL), 9));
    assert_eq!(c.objects()[1].state, ObjectState::Standing(Some(hp(1, 10))));
    assert!(!sees(&c, left, right) && !steps(&c, left, right));
    accept(&mut c, Damage(id(WALL), 50));
    assert_eq!(c.objects()[1].state, ObjectState::Broken);
    assert!(sees(&c, left, right) && steps(&c, left, right));
    for change in [
        Damage(id(WALL), 1),
        Break(id(WALL)),
        SetHp(id(WALL), hp(5, 5)),
    ] {
        reject(&mut c, change, CombatError::ObjectBroken);
    }
    reject(&mut c, Break(id(99)), CombatError::UnknownObject);
}

#[test]
fn a_broken_door_stays_passable_and_ignores_door_commands() {
    let mut c = fight();
    let lock = || Command::Door(DoorChange::Set(door(DOOR), DoorState::Locked));
    c.apply(c.revision(), lock()).unwrap();
    accept(&mut c, TerrainChange::Break(id(DOOR)));
    assert!(steps(&c, at(5, 0, 2), at(6, 0, 2)));
    // It no longer takes a place among the changed doors.
    assert!(c.snapshot().doors.is_empty());
    assert_eq!(
        c.apply(c.revision(), lock()),
        Err(CombatError::ObjectBroken)
    );
}

#[test]
fn broken_props_leave_walkable_floor() {
    let mut c = fight();
    let table = [at(10, 0, 2), at(11, 0, 2)];
    assert!(table.iter().all(|&p| !c.board.terrain.supports(p, ONE)));
    accept(&mut c, TerrainChange::Break(id(TABLE)));
    accept(&mut c, TerrainChange::Break(id(CRATE)));
    assert!(table.iter().all(|&p| c.board.terrain.supports(p, ONE)));
    assert!(c.board.terrain.supports(at(11, 3, 2), ONE));
}

#[test]
fn a_collapse_takes_what_it_carries_and_leaves_the_floor_below() {
    let mut c = fight();
    // One end of the table, the floor inside the rail and one side of the door and the wall.
    let holes = [at(10, 0, 2), at(3, 3, 2), at(6, 0, 2), at(8, 0, 2)];
    let below = |p: GridPosition| GridPosition { z: 0, ..p };
    assert!(!sees(&c, below(holes[0]), holes[0]));
    accept(&mut c, TerrainChange::Collapse(holes.into()));
    let state = |n: u128| c.objects().iter().find(|o| o.id == id(n)).unwrap().state;
    assert_eq!(state(TABLE), ObjectState::Fallen);
    assert_eq!(state(RAIL), ObjectState::Fallen);
    // The other side still holds these up.
    assert_eq!(state(DOOR), ObjectState::Standing(None));
    assert_eq!(state(WALL), ObjectState::Standing(None));
    assert!(!sees(&c, at(8, 0, 2), at(9, 0, 2)));
    // The rest of the table's space is free floor.
    assert!(c.board.terrain.supports(at(11, 0, 2), ONE));
    for p in holes {
        assert!(!c.board.terrain.has_floor(p) && c.board.terrain.has_floor(below(p)));
        assert!(sees(&c, below(p), p));
    }
    reject(
        &mut c,
        TerrainChange::Break(id(TABLE)),
        CombatError::ObjectBroken,
    );
    // Losing the second side brings the door down too.
    accept(&mut c, TerrainChange::Collapse(vec![at(5, 0, 2)]));
    assert_eq!(c.objects()[0].state, ObjectState::Fallen);
}

#[test]
fn collapses_reject_landings_holes_repeats_and_the_last_floor() {
    let mut c = fight();
    let hole = at(3, 3, 2);
    accept(&mut c, TerrainChange::Collapse(vec![hole]));
    for (cells, error) in [
        (vec![], CombatError::InvalidCollapse),
        (vec![hole], CombatError::InvalidCollapse),
        (vec![at(4, 3, 2), at(4, 3, 2)], CombatError::InvalidCollapse),
        (vec![at(0, 0, 1)], CombatError::InvalidCollapse),
        (vec![at(i32::MAX, 0, 0)], CombatError::InvalidCollapse),
        (vec![at(4, 3, 2), at(0, 5, 0)], CombatError::StairLanding),
        (vec![at(2, 5, 1)], CombatError::StairLanding),
    ] {
        reject(&mut c, TerrainChange::Collapse(cells), error);
    }
    let small = SurfaceGraph::new([at(0, 0, 0), at(1, 0, 0)], [], []).unwrap();
    let mut one = roster();
    one.truncate(1);
    one[0].creature.position = at(0, 0, 0);
    let mut c = Combat::draft(small, one).unwrap();
    c.apply(1, Command::Start).unwrap();
    let all = vec![at(0, 0, 0), at(1, 0, 0)];
    assert_eq!(
        send(&mut c, TerrainChange::Collapse(all)),
        Err(CombatError::LastFloor)
    );
}

#[test]
fn creatures_of_every_size_wait_for_the_dm_and_land_with_damage() {
    let mut c = fight();
    let waiting = |c: &Combat| c.unsupported().collect::<Vec<_>>();
    // The whole space under the scout, one square of the ogre and one of the giant.
    let holes = vec![at(1, 0, 2), at(4, 1, 2), at(9, 3, 0)];
    accept(&mut c, TerrainChange::Collapse(holes));
    // The guard under the bridge keeps its floor.
    assert_eq!(waiting(&c), [who(1), who(2), who(3)]);
    let rev = c.revision();
    assert_eq!(c.walk(rev, who(1), at(0, 0, 2)), Err(CombatError::NoFloor));
    assert_eq!(c.fly(rev, who(1), at(0, 0, 2)), Err(CombatError::NoFloor));

    let land = |n, to, damage| TerrainChange::Land {
        actor: who(n),
        to,
        damage,
    };
    let occupied = CombatError::Board(SkirmishError::Occupied);
    let unsupported = || CombatError::Board(SkirmishError::Unsupported);
    reject(&mut c, land(1, at(1, 0, 0), 5), occupied);
    reject(&mut c, land(1, at(1, 0, 2), 5), unsupported());
    reject(
        &mut c,
        land(1, at(2, 0, 0), 100_000),
        CombatError::InvalidAmount,
    );
    reject(&mut c, land(4, at(2, 0, 0), 0), CombatError::StillSupported);
    reject(&mut c, land(2, at(4, 1, 2), 0), unsupported());
    accept(&mut c, land(1, at(2, 0, 0), 6));
    assert_eq!(c.order()[0].hp.current, 14);
    assert_eq!(c.board().combatants()[0].remaining_feet, 30);
    // The turn order goes on while others still wait, and the save stays valid.
    c.apply(c.revision(), Command::EndTurn(who(1))).unwrap();
    assert_eq!(reload(&c).as_ref(), Ok(&c));
    assert_eq!(waiting(&c), [who(2), who(3)]);
    accept(&mut c, land(2, at(3, 0, 0), 99_999));
    assert!(c.order()[1].hp.is_defeated());
    // A 4-wide giant needs a clear 4 by 4 space on the ground.
    reject(&mut c, land(3, at(7, 0, 0), 0), unsupported());
    accept(&mut c, land(3, at(5, 1, 0), 0));
    assert_eq!(waiting(&c), []);
    let rev = c.revision();
    assert!(c.walk(rev, who(2), at(3, 1, 0)).is_ok());
}

#[test]
fn damaged_saves_are_rejected() {
    let mut c = fight();
    accept(&mut c, TerrainChange::Break(id(WALL)));
    accept(
        &mut c,
        TerrainChange::Collapse(vec![at(1, 0, 2), at(3, 3, 2)]),
    );
    let load = |objects: &[(u128, Option<ObjectHp>)], collapsed: &[SavedCell]| {
        let mut saved = c.snapshot();
        let entry = |&(n, hp)| ChangedObject { id: id(n), hp };
        saved.objects = objects.iter().map(entry).collect();
        saved.collapsed = collapsed.to_vec();
        Combat::restore(terrain(), roster(), c.revision(), saved)
    };
    let (wall, holes) = ((WALL, None), [(1, 0, 2), (3, 3, 2)]);
    assert_eq!(load(&[wall], &holes).as_ref(), Ok(&c));
    for objects in [
        vec![wall, wall],
        vec![(99, None)],
        // The rail fell with its floor, so it has no entry of its own.
        vec![wall, (RAIL, None)],
        vec![(WALL, Some(hp(0, 5)))],
    ] {
        assert_eq!(load(&objects, &holes), Err(InvalidSnapshot));
    }
    for collapsed in [vec![(3, 3, 2), (1, 0, 2)], vec![(1, 0, 2), (0, 5, 0)]] {
        assert_eq!(load(&[wall], &collapsed), Err(InvalidSnapshot));
    }
    // A creature may float only where a square of its space collapsed.
    let mut saved = c.snapshot();
    saved.turns[0].position = at(1, 0, 3);
    let floating = Combat::restore(terrain(), roster(), c.revision(), saved);
    assert_eq!(floating, Err(InvalidSnapshot));
}

#[test]
fn terrain_changes_need_active_play_and_respect_the_limits() {
    let mut c = fight();
    c.apply(c.revision(), Command::Pause).unwrap();
    reject(
        &mut c,
        TerrainChange::Break(id(WALL)),
        CombatError::WrongPhase,
    );

    let floor = (0..40).flat_map(|x| (0..8).map(move |y| at(x, y, 0)));
    let edge = |n: i32| Place::Edge(at(n % 39, 7, 0), at(n % 39 + 1, 7, 0));
    let max = MAX_CHANGED_OBJECTS as i32;
    let mut one = roster();
    one.truncate(1);
    one[0].creature.position = at(0, 7, 0);
    let mut c = Combat::draft(
        Terrain {
            graph: SurfaceGraph::new(floor.clone(), [], []).unwrap(),
            doors: Vec::new(),
            objects: (0..=max)
                .map(|n| Object::new(id(n as u128), edge(n)))
                .collect(),
        },
        one,
    )
    .unwrap();
    c.apply(1, Command::Start).unwrap();
    for n in 0..max {
        send(&mut c, TerrainChange::SetHp(id(n as u128), hp(2, 2))).unwrap();
    }
    let last = id(max as u128);
    reject(
        &mut c,
        TerrainChange::Break(last),
        CombatError::TooManyObjects,
    );
    // An object that already has HP can still break.
    send(&mut c, TerrainChange::Break(id(0))).unwrap();
    let many = floor.clone().take(MAX_COLLAPSED + 1).collect();
    reject(
        &mut c,
        TerrainChange::Collapse(many),
        CombatError::TooManyCollapsed,
    );
}

#[test]
fn break_trigger_consumes_once_on_direct_or_lethal_break() {
    use TerrainChange::*;
    for lethal in [false, true] {
        let mut c = fight();
        let gap = at(1, 0, 2);
        accept(&mut c, Link(id(CRATE), vec![gap]));
        accept(&mut c, SetHp(id(CRATE), hp(30, 30)));
        accept(&mut c, Damage(id(CRATE), 29));
        assert!(c.collapsed().is_empty());
        assert!(c.unsupported().next().is_none());
        let before = c.revision();
        accept(
            &mut c,
            if lethal {
                Damage(id(CRATE), 1)
            } else {
                Break(id(CRATE))
            },
        );
        assert_eq!(c.revision(), before + 1);
        assert!(c.break_triggers().next().is_none());
        assert_eq!(c.unsupported().collect::<Vec<_>>(), vec![who(1)]);
        assert!(c.collapsed().contains(&gap));
        assert!(!steps(&c, at(0, 0, 2), gap));
        reject(&mut c, Break(id(CRATE)), CombatError::ObjectBroken);
    }
}

#[test]
fn trigger_rejects_self_and_cross_dependencies_and_preserves_other_links() {
    use TerrainChange::*;
    let mut c = fight();
    let gap = at(1, 0, 2);
    let base = at(11, 3, 2);
    reject(
        &mut c,
        Link(id(CRATE), vec![base]),
        CombatError::InvalidTrigger,
    );
    accept(&mut c, Link(id(CRATE), vec![at(10, 0, 2)]));
    reject(
        &mut c,
        Link(id(TABLE), vec![base]),
        CombatError::InvalidTrigger,
    );
    accept(&mut c, Link(id(CRATE), vec![gap]));
    reject(
        &mut c,
        Link(id(TABLE), vec![gap]),
        CombatError::InvalidTrigger,
    );
    reject(&mut c, Collapse(vec![base]), CombatError::InvalidTrigger);
    reject(&mut c, Collapse(vec![gap]), CombatError::InvalidTrigger);
    accept(&mut c, Link(id(TABLE), vec![at(3, 0, 2)]));
    accept(&mut c, Break(id(TABLE)));
    assert_eq!(
        c.break_triggers().collect::<Vec<_>>(),
        vec![(id(CRATE), vec![gap])]
    );
    accept(&mut c, Link(id(CRATE), vec![]));
    accept(&mut c, Collapse(vec![base]));
    assert!(!c.collapsed().contains(&gap));
}

#[test]
fn trigger_bounds_and_malformed_snapshot_are_rejected() {
    use TerrainChange::*;
    let mut c = fight();
    let squares = (0..65).map(|i| at(i % 12, i / 12, 0)).collect();
    reject(
        &mut c,
        Link(id(CRATE), squares),
        CombatError::InvalidTrigger,
    );
    reject(
        &mut c,
        Link(id(CRATE), vec![at(2, 0, 2); 2]),
        CombatError::InvalidTrigger,
    );
    accept(&mut c, Link(id(CRATE), vec![at(1, 0, 2)]));
    let mut snap = c.snapshot();
    snap.triggers[0].1 = vec![(11, 3, 2)];
    assert_eq!(
        Combat::restore(terrain(), roster(), c.revision(), snap),
        Err(InvalidSnapshot)
    );
    accept(&mut c, Link(id(CRATE), vec![at(2, 0, 2)]));
    accept(&mut c, Break(id(CRATE)));
    assert!(c.collapsed().contains(&at(2, 0, 2)));
    assert!(!c.collapsed().contains(&at(1, 0, 2)));
}
