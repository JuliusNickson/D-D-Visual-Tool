use super::*;
use crate::skirmish::Side;
use grid_engine::surface::Footprint;
use uuid::Uuid;
use Command::*;
use Resource::*;

fn at(x: i32) -> GridPosition {
    GridPosition { x, y: 0, z: 0 }
}

fn hall() -> SurfaceGraph {
    SurfaceGraph::new((0..40).map(at), [], [])
        .unwrap()
        .with_airspace(
            grid_engine::GridBounds {
                width: 40,
                height: 1,
                min_elevation: 0,
                max_elevation: 1,
            },
            [],
        )
}

fn creature(n: u32) -> Combatant {
    Combatant {
        id: EntityId(Uuid::from_u128(n.into())),
        side: Side::Players,
        size: Footprint::SINGLE,
        position: at(n as i32),
        remaining_feet: 10,
        remaining_flight_feet: 5,
    }
}

fn pair() -> Combat {
    Combat::draft(hall(), vec![(creature(8), -1), (creature(0), 10)]).unwrap()
}

fn accept(c: &mut Combat, cmd: Command) {
    let rev = c.revision();
    c.apply(rev, cmd).unwrap();
    assert_eq!(c.revision(), rev + 1);
}

fn reject(c: &mut Combat, cmd: Command, error: CombatError) {
    let before = (
        c.phase(),
        c.round(),
        c.current(),
        c.revision(),
        c.order().to_vec(),
        c.board().combatants().to_vec(),
    );
    assert_eq!(c.apply(c.revision(), cmd), Err(error));
    assert_eq!(
        before,
        (
            c.phase(),
            c.round(),
            c.current(),
            c.revision(),
            c.order().to_vec(),
            c.board().combatants().to_vec()
        )
    );
}

#[test]
fn signed_initiative_preserves_dm_order_for_ties() {
    let mut c = Combat::draft(
        hall(),
        vec![
            (creature(0), i32::MIN),
            (creature(3), 2),
            (creature(1), 2),
            (creature(2), i32::MAX),
        ],
    )
    .unwrap();
    assert_eq!((c.phase(), c.current(), c.round()), (Phase::Draft, None, 0));
    accept(&mut c, Start);
    for round in 1..=2 {
        for n in [2, 3, 1, 0] {
            let id = creature(n).id;
            assert_eq!((c.round(), c.current()), (round, Some(id)));
            accept(&mut c, EndTurn(id));
        }
    }
    assert_eq!(c.round(), 3);
}

#[test]
fn roster_limits_and_speeds_are_checked_before_start() {
    let roster = |size| (0..size).map(|n| (creature(n), 0)).collect();
    for size in [0, MAX_COMBATANTS as u32 + 1] {
        assert_eq!(
            Combat::draft(hall(), roster(size)),
            Err(StartError::InvalidRoster)
        );
    }
    assert!(Combat::draft(hall(), roster(MAX_COMBATANTS as u32)).is_ok());
    let a = creature(1);
    assert_eq!(
        Combat::draft(hall(), vec![(a, 3), (a, 4)]),
        Err(StartError::InvalidRoster)
    );
    for (walk, flight) in [(MAX_FEET + 1, 0), (0, MAX_FEET + 1)] {
        let invalid = Combatant {
            remaining_feet: walk,
            remaining_flight_feet: flight,
            ..a
        };
        assert_eq!(
            Combat::draft(hall(), vec![(invalid, 0)]),
            Err(StartError::InvalidRoster)
        );
    }
}

#[test]
fn only_the_incoming_creature_refills_even_across_rounds() {
    let mut c = pair();
    let (a, b) = (creature(0).id, creature(8).id);
    accept(&mut c, Start);
    for resource in [Action, BonusAction] {
        reject(&mut c, Spend(b, resource), CombatError::NotCurrentTurn);
        accept(&mut c, Spend(a, resource));
        reject(&mut c, Spend(a, resource), CombatError::AlreadySpent);
    }
    accept(&mut c, Spend(b, Reaction));
    reject(&mut c, Spend(b, Reaction), CombatError::AlreadySpent);
    reject(
        &mut c,
        Spend(creature(5).id, Reaction),
        CombatError::Board(SkirmishError::UnknownCombatant),
    );
    reject(&mut c, EndTurn(b), CombatError::NotCurrentTurn);
    accept(&mut c, EndTurn(a));
    assert_eq!(c.order()[1].resources, Resources::FULL);
    assert_eq!(
        c.order()[0].resources,
        Resources {
            action: false,
            bonus_action: false,
            reaction: true
        }
    );
    accept(&mut c, Spend(a, Reaction));
    accept(&mut c, Spend(b, Reaction));
    accept(&mut c, EndTurn(b));
    assert_eq!(c.order()[0].resources, Resources::FULL);
    reject(&mut c, Spend(b, Reaction), CombatError::AlreadySpent);
    accept(&mut c, EndTurn(a));
    accept(&mut c, Spend(b, Reaction));
}

#[test]
fn confirmed_movement_and_turns_share_one_revision_and_refill_by_id() {
    let mut c = pair();
    let (a, b) = (creature(0).id, creature(8).id);
    accept(&mut c, Start);
    assert_eq!(c.walk(2, b, at(7)), Err(CombatError::NotCurrentTurn));
    c.walk(2, a, at(1)).unwrap();
    assert_eq!(
        c.apply(2, EndTurn(a)),
        Err(CombatError::Board(SkirmishError::Stale))
    );
    accept(&mut c, Spend(a, Action));
    assert_eq!(
        c.fly(3, a, at(2)),
        Err(CombatError::Board(SkirmishError::Stale))
    );
    c.fly(4, a, at(2)).unwrap();
    let balances = |c: &Combat| {
        let mover = c.board().combatants()[1];
        (mover.remaining_feet, mover.remaining_flight_feet)
    };
    assert_eq!(balances(&c), (5, 0));
    assert!(c.fly(5, a, at(3)).is_err());
    c.walk(5, a, at(3)).unwrap();
    accept(&mut c, EndTurn(a));
    assert_eq!(balances(&c), (0, 0));
    c.walk(7, b, at(7)).unwrap();
    accept(&mut c, EndTurn(b));
    assert_eq!(balances(&c), (10, 5));
    assert_eq!(c.board().combatants()[1].position, at(3));
    assert_eq!(c.board().combatants()[0].remaining_feet, 5);
}

#[test]
fn pause_preserves_spending_and_completion_is_terminal() {
    let a = creature(0).id;
    for end_paused in [true, false] {
        let mut c = pair();
        for cmd in [EndCombat, Resume, Pause, Spend(a, Reaction), EndTurn(a)] {
            reject(&mut c, cmd, CombatError::WrongPhase);
        }
        accept(&mut c, Start);
        reject(&mut c, Start, CombatError::WrongPhase);
        reject(&mut c, Resume, CombatError::WrongPhase);
        accept(&mut c, Spend(a, Action));
        accept(&mut c, Pause);
        assert_eq!(c.current(), Some(a));
        for cmd in [Pause, Start, Spend(a, Reaction), EndTurn(a)] {
            reject(&mut c, cmd, CombatError::WrongPhase);
        }
        assert_eq!(c.fly(c.revision(), a, at(1)), Err(CombatError::WrongPhase));
        if !end_paused {
            accept(&mut c, Resume);
            reject(&mut c, Spend(a, Action), CombatError::AlreadySpent);
        }
        accept(&mut c, EndCombat);
        assert_eq!(
            (c.phase(), c.current(), c.round()),
            (Phase::Completed, None, 1)
        );
        for cmd in [
            Start,
            Pause,
            Resume,
            EndCombat,
            EndTurn(a),
            Spend(a, Reaction),
        ] {
            reject(&mut c, cmd, CombatError::WrongPhase);
        }
        assert_eq!(c.walk(c.revision(), a, at(1)), Err(CombatError::WrongPhase));
    }
}

#[test]
fn solo_turn_wraps_and_overflow_never_partially_refreshes() {
    let a = creature(0);
    let mut c = Combat::draft(hall(), vec![(a, 0)]).unwrap();
    accept(&mut c, Start);
    accept(&mut c, Spend(a.id, Action));
    accept(&mut c, EndTurn(a.id));
    assert_eq!((c.round(), c.current()), (2, Some(a.id)));
    accept(&mut c, Spend(a.id, Action));
    c.round = u32::MAX;
    reject(&mut c, EndTurn(a.id), CombatError::RoundExhausted);
    c.board.revision = i32::MAX;
    reject(
        &mut c,
        Pause,
        CombatError::Board(SkirmishError::RevisionExhausted),
    );
}

#[test]
fn restored_turns_keep_initiative_distinct_from_board_order() {
    let mut c = pair();
    let a = creature(0).id;
    let b = creature(8).id;
    accept(&mut c, Start);
    c.walk(c.revision(), a, at(1)).unwrap();
    accept(&mut c, EndTurn(a));
    accept(&mut c, Spend(b, BonusAction));
    accept(&mut c, Spend(a, Reaction));
    accept(&mut c, Pause);
    let mut loaded = Combat::restore(
        hall(),
        vec![(creature(8), -1), (creature(0), 10)],
        c.revision(),
        c.snapshot(),
    )
    .unwrap();
    assert_eq!(loaded, c);
    assert_eq!(loaded.current(), Some(b));
    accept(&mut loaded, Resume);
    accept(&mut loaded, EndTurn(b));
    assert_eq!(loaded.board().combatants()[1].remaining_feet, 10);
    assert!(loaded.order()[0].resources.reaction);
}

#[test]
fn restore_rejects_inconsistent_revisions_rosters_and_limits() {
    let mut c = pair();
    let roster = || vec![(creature(8), -1), (creature(0), 10)];
    assert_eq!(
        Combat::restore(hall(), roster(), 2, c.snapshot()),
        Err(InvalidSnapshot)
    );
    accept(&mut c, Start);
    c.walk(c.revision(), creature(0).id, at(1)).unwrap();
    assert_eq!(
        Combat::restore(hall(), roster(), 1, c.snapshot()),
        Err(InvalidSnapshot)
    );
    let mut slow = roster();
    slow[1].0.remaining_feet = 4;
    let mut other = roster();
    other[1].0.id = creature(7).id;
    let mut reordered = roster();
    reordered[0].1 = 20;
    for bad in [slow, other, reordered] {
        assert_eq!(
            Combat::restore(hall(), bad, c.revision(), c.snapshot()),
            Err(InvalidSnapshot)
        );
    }
}
