use super::*;
use Displacement::*;

fn push(dx: i32, dy: i32, distance_feet: u32) -> Displacement {
    Force {
        dx,
        dy,
        distance_feet,
    }
}

#[test]
fn push_stops_before_either_side_and_never_spends_or_logs_an_override() {
    for side in [Players, Enemies] {
        let mut s = start(vec![one(1, Players, 0), one(2, side, 3)]);
        let effect = push(1, 0, 30);
        let p = s.preview_displacement(1, id(1), effect).unwrap();
        assert_eq!(p.path, [at(0, 0), at(1, 0), at(2, 0)]);
        assert!(p.stopped_early);
        assert_eq!(p.distance_feet, 10);
        assert_eq!(s.revision(), 1);
        assert_eq!(s.displace(1, id(1), effect).unwrap(), p);
        assert_eq!(s.displace(1, id(1), effect), Err(SkirmishError::Stale));
        assert_eq!(
            s.displace(2, id(1), effect),
            Err(SkirmishError::BlockedPush)
        );
        assert_eq!(s.combatants()[0].remaining_feet, 30);
        assert_eq!(s.revision(), 2);
        assert!(s.overrides().is_empty());
    }
}

#[test]
fn push_checks_swept_corners_wide_tokens_wall_and_drop() {
    let cells = (0..6)
        .flat_map(|x| (0..3).map(move |y| at(x, y)))
        .filter(|p| *p != at(3, 1));
    let g = SurfaceGraph::new(cells, [(at(1, 0), at(2, 0))], []).unwrap();
    let mut s = Skirmish::start(g, vec![one(1, Players, 0)]).unwrap();
    assert_eq!(
        s.displace(1, id(1), push(1, 0, 20)).unwrap().distance_feet,
        5
    );
    assert_eq!(
        s.displace(2, id(1), push(1, 1, 5)),
        Err(SkirmishError::BlockedPush)
    );
    assert!(!s.displace(2, id(1), push(0, 1, 5)).unwrap().stopped_early);
    assert_eq!(
        s.displace(3, id(1), push(1, 0, 15)).unwrap().path,
        [at(1, 1), at(2, 1)]
    );
    let big = Combatant {
        size: Footprint::square(2).unwrap(),
        ..one(1, Players, 0)
    };
    let blocker = Combatant {
        position: at(3, 1),
        ..one(2, Players, 3)
    };
    let mut wide = Skirmish::start(hall(6, 2), vec![big, blocker]).unwrap();
    assert_eq!(
        wide.displace(1, id(1), push(1, 0, 20))
            .unwrap()
            .distance_feet,
        5
    );
    assert_eq!(
        wide.displace(
            2,
            id(1),
            Teleport {
                destination: at(2, 0),
                range_feet: 30
            }
        ),
        Err(SkirmishError::Occupied)
    );
}

#[test]
fn teleport_measures_across_floors_and_requires_a_free_supported_destination() {
    let high = GridPosition { z: 2, ..at(1, 0) };
    let g = SurfaceGraph::new([at(0, 0), at(1, 0), high], [(at(0, 0), at(1, 0))], []).unwrap();
    let mut s = Skirmish::start(g, vec![one(1, Players, 0), one(2, Enemies, 1)]).unwrap();
    let teleport = |destination, range_feet| Teleport {
        destination,
        range_feet,
    };
    for (effect, err) in [
        (teleport(high, 9), SkirmishError::OutOfRange),
        (teleport(at(1, 0), 30), SkirmishError::Occupied),
        (teleport(at(2, 0), 30), SkirmishError::Unsupported),
        (teleport(at(0, 0), 30), SkirmishError::Unchanged),
        (
            teleport(at(i32::MIN, i32::MAX), 1000),
            SkirmishError::OutOfRange,
        ),
        (teleport(high, 1001), SkirmishError::InvalidDisplacement),
        (push(0, 0, 5), SkirmishError::InvalidDisplacement),
        (push(i32::MAX, 1, 5), SkirmishError::InvalidDisplacement),
        (push(0, 1, 6), SkirmishError::InvalidDisplacement),
    ] {
        assert_eq!(s.displace(1, id(1), effect), Err(err));
    }
    let result = s.displace(1, id(1), teleport(high, 10)).unwrap();
    assert_eq!(result.path, [at(0, 0), high]);
    assert_eq!(result.distance_feet, 10);
    assert_eq!(s.combatants()[0].remaining_feet, 30);
    assert_eq!(s.revision(), 2);
    assert!(s.overrides().is_empty());
}

#[test]
fn flight_budget_is_separate_and_split_moves_share_the_revision() {
    let air = grid_engine::GridBounds {
        width: 6,
        height: 1,
        min_elevation: 0,
        max_elevation: 2,
    };
    let flyer = Combatant {
        remaining_flight_feet: 10,
        ..one(1, Players, 0)
    };
    let mut s = Skirmish::start(
        hall(6, 1).with_airspace(air, []),
        vec![flyer, one(2, Enemies, 5)],
    )
    .unwrap();
    assert_eq!(s.fly(1, id(2), at(4, 0)), Err(SkirmishError::Unreachable));
    let path = s.preview_flight(1, id(1), at(1, 0)).unwrap();
    assert_eq!(s.fly(1, id(1), at(1, 0)).unwrap(), path);
    assert_eq!(s.combatants()[0].remaining_feet, 30);
    assert_eq!(s.walk(1, id(1), at(2, 0)), Err(SkirmishError::Stale));
    s.walk(2, id(1), at(2, 0)).unwrap();
    assert_eq!(s.combatants()[0].remaining_flight_feet, 5);
    assert_eq!(s.fly(3, id(1), at(4, 0)), Err(SkirmishError::Unreachable));
    s.fly(3, id(1), at(3, 0)).unwrap();
    assert_eq!(s.combatants()[0].remaining_flight_feet, 0);
    assert_eq!(s.combatants()[0].remaining_feet, 25);
    assert_eq!(s.revision(), 4);
}
