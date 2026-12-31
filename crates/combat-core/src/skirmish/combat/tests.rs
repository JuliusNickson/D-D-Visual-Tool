use super::doors::{Door, Terrain};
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

fn participant(creature: Combatant, initiative: i32, max_hp: u32) -> Participant {
    Participant {
        creature,
        initiative,
        max_hp,
        defenses: Defenses::default(),
    }
}

fn pair() -> Combat {
    Combat::draft(
        hall(),
        vec![
            participant(creature(8), -1, 24),
            participant(creature(0), 10, 24),
        ],
    )
    .unwrap()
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
            participant(creature(0), i32::MIN, 24),
            participant(creature(3), 2, 24),
            participant(creature(1), 2, 24),
            participant(creature(2), i32::MAX, 24),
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
    let roster = |size| (0..size).map(|n| participant(creature(n), 0, 24)).collect();
    for size in [0, MAX_COMBATANTS as u32 + 1] {
        assert_eq!(
            Combat::draft(hall(), roster(size)),
            Err(StartError::InvalidRoster)
        );
    }
    assert!(Combat::draft(hall(), roster(MAX_COMBATANTS as u32)).is_ok());
    let a = creature(1);
    assert_eq!(
        Combat::draft(hall(), vec![participant(a, 3, 24), participant(a, 4, 24)]),
        Err(StartError::InvalidRoster)
    );
    for (walk, flight) in [(MAX_FEET + 1, 0), (0, MAX_FEET + 1)] {
        let invalid = Combatant {
            remaining_feet: walk,
            remaining_flight_feet: flight,
            ..a
        };
        assert_eq!(
            Combat::draft(hall(), vec![participant(invalid, 0, 24)]),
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
            reaction: true,
            interaction: true,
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
    let mut c = Combat::draft(hall(), vec![participant(a, 0, 24)]).unwrap();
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
        vec![
            participant(creature(8), -1, 24),
            participant(creature(0), 10, 24),
        ],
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
    let roster = || {
        vec![
            participant(creature(8), -1, 24),
            participant(creature(0), 10, 24),
        ]
    };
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
    slow[1].creature.remaining_feet = 4;
    let mut other = roster();
    other[1].creature.id = creature(7).id;
    let mut reordered = roster();
    reordered[0].initiative = 20;
    for bad in [slow, other, reordered] {
        assert_eq!(
            Combat::restore(hall(), bad, c.revision(), c.snapshot()),
            Err(InvalidSnapshot)
        );
    }
}

#[test]
fn health_follows_target_across_turns_and_never_refills_with_resources() {
    use HealthChange::*;
    let mut c = pair();
    let (a, b) = (creature(0).id, creature(8).id);
    let hp = |c: &Combat| (c.order()[1].hp.current, c.order()[1].hp.temporary);
    accept(&mut c, Start);
    let original = c.order()[0].clone();
    accept(&mut c, Health(b, ReplaceTemporary(9)));
    accept(&mut c, Health(b, ReplaceTemporary(5)));
    accept(&mut c, Health(b, Damage(3)));
    assert_eq!(hp(&c), (24, 2));
    accept(&mut c, Health(b, Damage(9)));
    assert_eq!(hp(&c), (17, 0));
    assert_eq!(c.order()[0], original);
    accept(&mut c, EndTurn(a));
    assert_eq!(hp(&c), (17, 0));
    accept(&mut c, Health(b, Damage(MAX_HP)));
    assert_eq!(hp(&c), (0, 0));
    reject(&mut c, Health(b, Damage(1)), CombatError::UnchangedHp);
    accept(&mut c, Health(b, Heal(2)));
    accept(&mut c, Health(b, ReplaceTemporary(MAX_HP)));
    accept(&mut c, Health(b, Heal(MAX_HP)));
    assert_eq!(hp(&c), (24, MAX_HP));
    accept(&mut c, Health(b, ReplaceTemporary(0)));
    assert_eq!(hp(&c), (24, 0));
}

#[test]
fn invalid_health_commands_preserve_the_entire_turn_and_revision() {
    use HealthChange::*;
    let mut c = pair();
    let a = creature(0).id;
    let hit = || Health(a, Damage(1));
    reject(&mut c, hit(), CombatError::WrongPhase);
    accept(&mut c, Start);
    let before = c.snapshot();
    assert_eq!(
        c.apply(1, hit()),
        Err(CombatError::Board(SkirmishError::Stale))
    );
    assert_eq!(c.snapshot(), before);
    assert_eq!(c.revision(), 2);
    for change in [
        Damage(0),
        Heal(0),
        Damage(MAX_HP + 1),
        Heal(u32::MAX),
        ReplaceTemporary(MAX_HP + 1),
    ] {
        reject(&mut c, Health(a, change), CombatError::InvalidAmount);
    }
    reject(&mut c, Health(a, Heal(1)), CombatError::UnchangedHp);
    reject(
        &mut c,
        Health(a, ReplaceTemporary(0)),
        CombatError::UnchangedHp,
    );
    reject(
        &mut c,
        Health(creature(7).id, Damage(1)),
        CombatError::Board(SkirmishError::UnknownCombatant),
    );
    accept(&mut c, Pause);
    reject(&mut c, hit(), CombatError::WrongPhase);
    accept(&mut c, EndCombat);
    reject(&mut c, hit(), CombatError::WrongPhase);
}

#[test]
fn recovered_health_is_bounded_by_the_captured_profile() {
    let a = creature(0);
    for max in [0, MAX_HP + 1] {
        assert_eq!(
            Combat::draft(hall(), vec![participant(a, 0, max)]),
            Err(StartError::InvalidRoster)
        );
    }
    let mut c = Combat::draft(hall(), vec![participant(a, 0, MAX_HP)]).unwrap();
    accept(&mut c, Start);
    accept(&mut c, Health(a.id, HealthChange::Damage(1)));
    accept(&mut c, Health(a.id, HealthChange::ReplaceTemporary(3)));
    let restore = |max| {
        Combat::restore(
            hall(),
            vec![participant(a, 0, max)],
            c.revision(),
            c.snapshot(),
        )
    };
    assert_eq!(restore(MAX_HP).unwrap(), c);
    assert_eq!(restore(10), Err(InvalidSnapshot));
}

fn part(kind: DamageKind, amount: u32) -> DamageComponent {
    DamageComponent { kind, amount }
}

#[test]
fn mixed_hit_groups_before_rounding_and_spends_temporary_hp_once() {
    use DamageKind::*;
    use HealthChange::*;
    let mut target = participant(creature(8), -1, 24);
    let b = target.creature.id;
    target.defenses = Defenses {
        resistances: [Fire, Cold, Acid].into(),
        vulnerabilities: [Lightning, Cold, Acid].into(),
        immunities: [Acid].into(),
    };
    let mut c = Combat::draft(hall(), vec![target, participant(creature(0), 10, 24)]).unwrap();
    accept(&mut c, Start);
    accept(&mut c, Health(b, ReplaceTemporary(6)));
    let before = c.order()[0].clone();
    // Fire 3+3 halves to 3, lightning doubles to 4, cold 5 halves then doubles
    // to 4, acid is immune and force adds 2. Total 13, of which 6 is absorbed.
    accept(
        &mut c,
        Health(
            b,
            TypedDamage(vec![
                part(Fire, 3),
                part(Cold, 5),
                part(Acid, MAX_HP),
                part(Force, 2),
                part(Fire, 3),
                part(Lightning, 2),
            ]),
        ),
    );
    assert_eq!(
        c.order()[1].hp,
        HitPoints {
            current: 17,
            temporary: 0
        }
    );
    assert_eq!(c.order()[0], before);
}

#[test]
fn invalid_or_fully_negated_hits_leave_hp_and_revision_intact() {
    use DamageKind::*;
    use HealthChange::*;
    let mut target = participant(creature(0), 0, 24);
    target.defenses.resistances.insert(Fire);
    target.defenses.immunities.insert(Cold);
    let id = target.creature.id;
    let mut c = Combat::draft(hall(), vec![target]).unwrap();
    accept(&mut c, Start);
    accept(&mut c, Health(id, ReplaceTemporary(2)));
    for parts in [
        vec![],
        vec![part(Force, 1), part(Cold, 0)],
        vec![part(Cold, u32::MAX)],
        vec![part(Fire, 1); MAX_DAMAGE_COMPONENTS + 1],
    ] {
        reject(
            &mut c,
            Health(id, TypedDamage(parts)),
            CombatError::InvalidAmount,
        );
    }
    reject(
        &mut c,
        Health(id, TypedDamage(vec![part(Fire, 1), part(Cold, 3)])),
        CombatError::UnchangedHp,
    );
}

#[test]
fn defeat_keeps_occupancy_and_turns_until_healed_even_after_restore() {
    use HealthChange::*;
    let (a, b) = (creature(0).id, creature(1).id);
    let roster = || {
        let mut target = participant(creature(1), 0, MAX_HP);
        target.defenses.vulnerabilities.insert(DamageKind::Fire);
        vec![participant(creature(0), 1, 24), target]
    };
    let mut c = Combat::draft(hall(), roster()).unwrap();
    accept(&mut c, Start);
    accept(&mut c, Health(b, ReplaceTemporary(MAX_HP)));
    accept(
        &mut c,
        Health(
            b,
            TypedDamage(vec![part(DamageKind::Fire, MAX_HP); MAX_DAMAGE_COMPONENTS]),
        ),
    );
    assert!(c.order()[1].hp.is_defeated());
    accept(&mut c, Health(b, ReplaceTemporary(5)));
    let mut c = Combat::restore(hall(), roster(), c.revision(), c.snapshot()).unwrap();
    assert_eq!(c.board().combatants()[1], creature(1));
    assert!(c.walk(c.revision(), a, at(1)).is_err());
    for _ in 0..3 {
        accept(&mut c, EndTurn(a));
        assert_eq!(c.current(), Some(b));
        assert!(c.order()[1].hp.is_defeated());
        accept(&mut c, EndTurn(b));
    }
    accept(&mut c, Health(b, Heal(1)));
    assert!(!c.order()[1].hp.is_defeated());
    assert_eq!(c.order()[1].hp.temporary, 5);
}

#[test]
fn only_downed_creatures_accept_outcomes_and_healing_clears_them() {
    let mut c = pair();
    let id = creature(8).id;
    accept(&mut c, Start);
    let mark = Adjudicate(id, Decision::Defeated);
    reject(&mut c, mark.clone(), CombatError::InvalidDecision);
    accept(&mut c, Health(id, HealthChange::Damage(24)));
    accept(&mut c, Adjudicate(id, Decision::Unconscious));
    accept(&mut c, mark.clone());
    reject(&mut c, mark, CombatError::InvalidDecision);
    accept(&mut c, EndTurn(creature(0).id));
    assert_eq!(c.current(), Some(id));
    let roster = vec![
        participant(creature(8), -1, 24),
        participant(creature(0), 10, 24),
    ];
    let mut restored = Combat::restore(hall(), roster, c.revision(), c.snapshot()).unwrap();
    assert_eq!(restored, c);
    accept(&mut restored, Health(id, HealthChange::ReplaceTemporary(1)));
    assert_eq!(restored.order()[1].decision, Decision::Defeated);
    accept(&mut restored, Health(id, HealthChange::Heal(1)));
    assert_eq!(restored.order()[1].decision, Decision::Pending);
}

#[test]
fn fixed_rolls_resolve_damage_and_record_even_zero() {
    let mut c = pair();
    accept(&mut c, Start);
    let id = c.order[0].id;
    c.order[0].defenses.resistances.insert(DamageKind::Fire);
    let target = Some((id, DamageKind::Fire));
    let dice = Dice {
        count: 2,
        sides: 6,
        bonus: -1,
    };
    let mut fixed = [2, 6].into_iter();
    let hit = c
        .roll(2, dice, target, |sides| {
            assert_eq!(sides, 6);
            fixed.next().unwrap()
        })
        .unwrap();
    assert_eq!(
        hit,
        Roll {
            faces: vec![2, 6],
            total: 7,
            damage: Some(3)
        }
    );
    assert_eq!(c.order[0].hp.current, 21);
    assert_eq!(c.order[1].hp.current, 24);
    assert_eq!(c.roll(3, dice, target, |_| 1).unwrap().damage, Some(0));
    assert_eq!(
        c.roll(
            4,
            Dice {
                bonus: -100,
                ..dice
            },
            target,
            |_| 1
        )
        .unwrap()
        .damage,
        Some(0)
    );
    let check = c
        .roll(
            5,
            Dice {
                count: 100,
                sides: 100,
                bonus: 100,
            },
            None,
            |_| 100,
        )
        .unwrap();
    assert_eq!((check.total, check.damage), (10100, None));
    assert_eq!(c.revision(), 6);
    assert_eq!(c.order[0].hp.current, 21);
}

#[test]
fn rejected_rolls_preserve_state_and_validate_before_drawing() {
    let mut c = pair();
    let dice = Dice {
        count: 1,
        sides: 20,
        bonus: 0,
    };
    let unexpected = |_| panic!("unexpected draw");
    assert_eq!(
        c.roll(1, dice, None, unexpected),
        Err(CombatError::WrongPhase)
    );
    accept(&mut c, Start);
    let before = c.snapshot();
    assert!(c.roll(1, dice, None, unexpected).is_err());
    assert!(c
        .roll(
            2,
            dice,
            Some((creature(7).id, DamageKind::Fire)),
            unexpected
        )
        .is_err());
    for bad in [
        Dice { count: 0, ..dice },
        Dice { count: 101, ..dice },
        Dice { sides: 3, ..dice },
        Dice { bonus: 101, ..dice },
    ] {
        assert_eq!(
            c.roll(2, bad, None, unexpected),
            Err(CombatError::InvalidDice)
        );
    }
    for face in [0, 21] {
        assert_eq!(
            c.roll(2, dice, None, |_| face),
            Err(CombatError::InvalidDice)
        );
    }
    assert_eq!(c.snapshot(), before);
    assert_eq!(c.revision(), 2);
}

#[test]
fn dm_corrections_require_a_reason_and_valid_totals() {
    let mut c = pair();
    accept(&mut c, Start);
    let id = c.order[0].id;
    let edit = |current, temporary, reason: &str| {
        Health(
            id,
            HealthChange::Override {
                hp: HitPoints { current, temporary },
                reason: reason.into(),
            },
        )
    };
    for reason in ["  ", "two\nlines", "trailing\n", &"a".repeat(201)] {
        reject(&mut c, edit(0, 0, reason), CombatError::InvalidReason);
    }
    reject(&mut c, edit(25, 0, "fix"), CombatError::InvalidAmount);
    reject(&mut c, edit(0, 100000, "fix"), CombatError::InvalidAmount);
    reject(&mut c, edit(24, 0, "fix"), CombatError::UnchangedHp);
    accept(&mut c, edit(0, 99999, &"a".repeat(200)));
    assert_eq!(
        c.order[0].hp,
        HitPoints {
            current: 0,
            temporary: 99999
        }
    );
}

mod conditions {
    use super::*;
    use Boundary::*;
    use ConditionChange::{Apply, Edit, Remove};
    use ConditionKind::*;

    fn effect(kind: ConditionKind, boundary: Option<Boundary>) -> Effect {
        Effect {
            kind,
            source: Some(creature(0).id),
            target: creature(8).id,
            note: String::new(),
            concentration: None,
            duration: boundary.map(|boundary| Countdown {
                boundary,
                remaining: 1,
            }),
        }
    }
    fn put(c: &mut Combat, e: Effect) -> ConditionId {
        accept(c, Command::Condition(Apply(e)));
        ConditionId(c.revision())
    }
    fn active() -> Combat {
        let mut c = pair();
        accept(&mut c, Start);
        c
    }

    #[test]
    fn precise_boundaries_even_when_skipping_downed_creatures() {
        let mut c = active();
        let a = creature(0).id;
        let b = creature(8).id;
        for (kind, boundary) in [
            (Poisoned, TargetStart),
            (Prone, SourceEnd),
            (Grappled, SourceStart),
            (Burning, TargetEnd),
            (Stunned, RoundStart),
        ] {
            put(&mut c, effect(kind, Some(boundary)));
        }
        accept(&mut c, Health(b, HealthChange::Damage(24)));
        accept(&mut c, Pause);
        let before = c.snapshot();
        reject(
            &mut c,
            Command::Condition(Remove(ConditionId(3))),
            CombatError::WrongPhase,
        );
        assert_eq!(before, c.snapshot());
        accept(&mut c, Resume);
        reject(&mut c, EndTurn(b), CombatError::NotCurrentTurn);
        assert_eq!(c.conditions.len(), 5);
        accept(&mut c, EndTurn(a));
        assert_eq!(
            c.conditions
                .iter()
                .map(|v| v.effect.kind)
                .collect::<Vec<_>>(),
            [Grappled, Burning, Stunned]
        );
        accept(&mut c, EndTurn(b));
        assert_eq!(c.round(), 2);
        assert!(c.conditions.is_empty());
    }

    #[test]
    fn one_creature_ticks_once_and_edit_keeps_id() {
        let a = creature(0);
        let mut c = Combat::draft(hall(), vec![participant(a, 1, 24)]).unwrap();
        accept(&mut c, Start);
        let id = put(
            &mut c,
            Effect {
                target: a.id,
                ..effect(Prone, None)
            },
        );
        accept(
            &mut c,
            Command::Condition(Edit(
                id,
                Some(Countdown {
                    boundary: SourceStart,
                    remaining: 2,
                }),
                "Trip".into(),
            )),
        );
        accept(&mut c, EndTurn(a.id));
        assert_eq!(c.conditions[0].id, id);
        assert_eq!(c.conditions[0].effect.duration.unwrap().remaining, 1);
        accept(&mut c, EndTurn(a.id));
        assert!(c.conditions.is_empty());
    }

    #[test]
    fn links_follow_only_their_own_root_on_replacement_and_expiry() {
        let mut c = active();
        let a = creature(0).id;
        let b = creature(8).id;
        let root = Effect {
            target: a,
            ..effect(Concentrating, Some(SourceEnd))
        };
        let id = put(&mut c, root.clone());
        let linked = Effect {
            concentration: Some(id),
            ..effect(Prone, None)
        };
        put(&mut c, linked.clone());
        let other = put(
            &mut c,
            Effect {
                source: Some(b),
                ..effect(Concentrating, None)
            },
        );
        put(
            &mut c,
            Effect {
                source: Some(b),
                concentration: Some(other),
                ..effect(Prone, None)
            },
        );
        let before = c.snapshot();
        reject(
            &mut c,
            Command::Condition(Apply(Effect {
                source: None,
                ..root.clone()
            })),
            CombatError::InvalidCondition,
        );
        assert_eq!(before, c.snapshot());
        let replacement = put(&mut c, root);
        assert_eq!(c.conditions.len(), 3);
        reject(
            &mut c,
            Command::Condition(Apply(linked.clone())),
            CombatError::InvalidCondition,
        );
        reject(
            &mut c,
            Command::Condition(Apply(Effect {
                concentration: Some(other),
                ..linked.clone()
            })),
            CombatError::InvalidCondition,
        );
        put(
            &mut c,
            Effect {
                concentration: Some(replacement),
                ..linked
            },
        );
        accept(&mut c, EndTurn(a));
        assert_eq!(c.conditions.len(), 2);
        accept(&mut c, Command::Condition(Remove(other)));
        assert!(c.conditions.is_empty());
    }

    #[test]
    fn zero_speed_cannot_refund_spent_movement_or_clear_other_locks() {
        let mut c = active();
        let a = creature(0).id;
        c.walk(c.revision(), a, at(1)).unwrap();
        let bind = |kind| Effect {
            target: a,
            ..effect(kind, None)
        };
        let g = put(&mut c, bind(Grappled));
        let s = put(&mut c, bind(Stunned));
        let before = c.snapshot();
        assert_eq!(
            c.walk(c.revision(), a, at(2)),
            Err(CombatError::Immobilized)
        );
        assert_eq!(c.fly(c.revision(), a, at(2)), Err(CombatError::Immobilized));
        assert_eq!(before, c.snapshot());
        accept(&mut c, Command::Condition(Remove(g)));
        assert!(c.immobilized(a));
        accept(&mut c, Command::Condition(Remove(s)));
        assert!(!c.immobilized(a));
        assert_eq!(c.board.combatants()[1].remaining_feet, 5);
        c.fly(c.revision(), a, at(2)).unwrap();
    }

    #[test]
    fn invalid_conditions_duplicates_and_overflow_are_atomic() {
        let mut c = active();
        let base = effect(Prone, None);
        put(&mut c, base.clone());
        for e in [
            base.clone(),
            Effect {
                note: "\n".into(),
                ..effect(Stunned, None)
            },
            Effect {
                target: creature(7).id,
                ..effect(Poisoned, None)
            },
            Effect {
                source: None,
                ..effect(Prone, Some(SourceEnd))
            },
            Effect {
                duration: Some(Countdown {
                    boundary: TargetEnd,
                    remaining: 0,
                }),
                ..effect(Stunned, None)
            },
            effect(Custom, None),
        ] {
            reject(
                &mut c,
                Command::Condition(Apply(e)),
                CombatError::InvalidCondition,
            );
        }
        for i in 1..MAX_CONDITIONS {
            put(
                &mut c,
                Effect {
                    note: i.to_string(),
                    ..effect(Custom, None)
                },
            );
        }
        let before = c.snapshot();
        reject(
            &mut c,
            Command::Condition(Apply(effect(Poisoned, None))),
            CombatError::InvalidCondition,
        );
        assert_eq!(before, c.snapshot());
    }

    #[test]
    fn restore_rejects_dangling_links_and_impossible_ids() {
        let mut c = active();
        put(&mut c, effect(Prone, None));
        let restore = |c: &Combat| {
            Combat::restore(
                hall(),
                vec![
                    participant(creature(8), -1, 24),
                    participant(creature(0), 10, 24),
                ],
                c.revision(),
                c.snapshot(),
            )
        };
        assert_eq!(restore(&c).unwrap(), c);
        c.conditions[0].id = ConditionId(4);
        assert_eq!(restore(&c), Err(InvalidSnapshot));
        c.conditions[0].id = ConditionId(3);
        c.conditions[0].effect.concentration = Some(ConditionId(3));
        assert_eq!(restore(&c), Err(InvalidSnapshot));
    }
}

fn door(n: u128, x: i32, open: bool) -> Door {
    Door::new(DoorId(Uuid::from_u128(n)), (at(x), at(x + 1)), open)
}

/// A corridor with closed doors after squares 2 and 4, and an open one after 20.
fn corridor() -> Terrain {
    let shut = [(at(2), at(3)), (at(5), at(4))];
    Terrain {
        graph: SurfaceGraph::new((0..40).map(at), shut, [])
            .unwrap()
            .with_airspace(
                grid_engine::GridBounds {
                    width: 40,
                    height: 1,
                    min_elevation: 0,
                    max_elevation: 1,
                },
                [],
            ),
        doors: vec![door(1, 2, false), door(2, 4, false), door(3, 20, true)],
        objects: Vec::new(),
    }
}

fn travellers() -> Vec<Participant> {
    let mut hero = creature(1);
    hero.remaining_feet = 30;
    vec![
        participant(hero, 10, 24),
        participant(creature(3), 5, 24),
        participant(creature(21), 1, 24),
    ]
}

fn handle(actor: Combatant, n: u128, open: bool) -> Command {
    Command::Door(DoorChange::Use {
        actor: actor.id,
        door: DoorId(Uuid::from_u128(n)),
        open,
    })
}

fn rule(n: u128, state: DoorState) -> Command {
    Command::Door(DoorChange::Set(DoorId(Uuid::from_u128(n)), state))
}

fn step(c: &mut Combat, who: Combatant, x: i32) -> Result<Vec<Waypoint>, CombatError> {
    c.walk(c.revision(), who.id, at(x))
}

#[test]
fn a_creature_opens_a_door_mid_move_and_keeps_walking() {
    use grid_engine::surface::Cover;
    let hero = creature(1);
    let mut roster = travellers();
    roster.remove(1);
    let mut c = Combat::draft(corridor(), roster).unwrap();
    reject(&mut c, handle(hero, 1, true), CombatError::WrongPhase);
    accept(&mut c, Start);
    let sight = |c: &Combat| {
        let one = Footprint::SINGLE;
        c.board.terrain.cover(at(2), one, at(3), one).unwrap()
    };
    // One square short of the door.
    reject(&mut c, handle(hero, 1, true), CombatError::DoorOutOfReach);
    step(&mut c, hero, 2).unwrap();
    assert!(step(&mut c, hero, 3).is_err());
    assert_eq!(sight(&c), Cover::Total);
    accept(&mut c, handle(hero, 1, true));
    assert_eq!(sight(&c), Cover::None);
    assert_eq!(c.board().combatants()[0].remaining_feet, 25);
    assert!(!c.order()[0].resources.interaction && c.order()[0].resources.action);
    step(&mut c, hero, 4).unwrap();
    assert_eq!(c.board().combatants()[0].remaining_feet, 15);

    // The second door costs the action. A third use has nothing left to spend.
    accept(&mut c, handle(hero, 2, true));
    assert!(!c.order()[0].resources.action);
    reject(&mut c, handle(hero, 2, false), CombatError::AlreadySpent);
    step(&mut c, hero, 5).unwrap();
    // Bonus action, reaction and other creatures' interactions are untouched.
    assert!(c.order()[0].resources.bonus_action && c.order()[0].resources.reaction);
    assert!(c.order()[1].resources.interaction);

    accept(&mut c, EndTurn(hero.id));
    assert!(!c.order()[0].resources.interaction);
    accept(&mut c, EndTurn(creature(21).id));
    assert_eq!(c.order()[0].resources, Resources::FULL);
}

#[test]
fn door_use_checks_turn_lock_state_and_identity_and_the_dm_ignores_cost() {
    let (hero, guard) = (creature(1), creature(3));
    let mut c = Combat::draft(corridor(), travellers()).unwrap();
    accept(&mut c, Start);
    reject(&mut c, handle(guard, 1, true), CombatError::NotCurrentTurn);
    reject(&mut c, handle(hero, 9, true), CombatError::UnknownDoor);
    reject(&mut c, rule(9, DoorState::Open), CombatError::UnknownDoor);
    reject(
        &mut c,
        rule(1, DoorState::Closed),
        CombatError::DoorUnchanged,
    );
    step(&mut c, hero, 2).unwrap();
    reject(&mut c, handle(hero, 1, false), CombatError::DoorUnchanged);
    // The DM acts far away and out of turn without spending anything.
    accept(&mut c, rule(1, DoorState::Locked));
    accept(&mut c, rule(3, DoorState::Locked));
    assert!(c.order().iter().all(|t| t.resources == Resources::FULL));
    reject(&mut c, handle(hero, 1, true), CombatError::DoorLocked);
    accept(&mut c, rule(1, DoorState::Closed));
    accept(&mut c, handle(hero, 1, true));
    accept(&mut c, Pause);
    reject(&mut c, rule(1, DoorState::Closed), CombatError::WrongPhase);
    accept(&mut c, Resume);
    accept(&mut c, EndCombat);
    reject(&mut c, rule(1, DoorState::Closed), CombatError::WrongPhase);
}

#[test]
fn a_door_never_closes_on_a_wide_creature_in_the_doorway() {
    let floor = (0..6).flat_map(|x| (0..2).map(move |y| GridPosition { x, y, z: 0 }));
    let terrain = || Terrain {
        graph: SurfaceGraph::new(floor.clone(), [], []).unwrap(),
        doors: vec![door(1, 2, true)],
        objects: Vec::new(),
    };
    let mut ogre = creature(2);
    ogre.size = Footprint::square(2).unwrap();
    let roster = || vec![participant(ogre, 1, 24)];
    let mut c = Combat::draft(terrain(), roster()).unwrap();
    accept(&mut c, Start);
    for cmd in [handle(ogre, 1, false), rule(1, DoorState::Locked)] {
        reject(&mut c, cmd, CombatError::DoorObstructed);
    }
    // A save that closes the door on the creature is damaged.
    let mut saved = c.snapshot();
    assert!(Combat::restore(terrain(), roster(), c.revision(), c.snapshot()).is_ok());
    saved.doors = vec![doors::ChangedDoor {
        id: DoorId(Uuid::from_u128(1)),
        state: DoorState::Closed,
    }];
    assert_eq!(
        Combat::restore(terrain(), roster(), c.revision(), saved),
        Err(InvalidSnapshot)
    );
    // Stepping through leaves it beside the door, where any covered square reaches.
    step(&mut c, ogre, 3).unwrap();
    accept(&mut c, handle(ogre, 1, false));
    assert!(step(&mut c, ogre, 2).is_err());
}

#[test]
fn doors_restore_as_differences_and_reject_damaged_saves() {
    let hero = creature(1);
    let mut c = Combat::draft(corridor(), travellers()).unwrap();
    accept(&mut c, Start);
    step(&mut c, hero, 2).unwrap();
    accept(&mut c, handle(hero, 1, true));
    accept(&mut c, rule(2, DoorState::Locked));
    accept(&mut c, rule(3, DoorState::Closed));
    accept(&mut c, rule(3, DoorState::Open));
    let rev = c.revision();
    let restore = |s| Combat::restore(corridor(), travellers(), rev, s);
    // The reopened door matches the map again, so it is not stored.
    assert_eq!(c.snapshot().doors.len(), 2);
    let mut loaded = restore(c.snapshot()).unwrap();
    assert_eq!(loaded, c);
    assert!(!loaded.order()[0].resources.interaction);
    // One door is open and the next is locked.
    assert!(step(&mut loaded, hero, 5).is_err());
    step(&mut loaded, hero, 4).unwrap();

    let entry = |n, state| doors::ChangedDoor {
        id: DoorId(Uuid::from_u128(n)),
        state,
    };
    for bad in [
        vec![entry(9, DoorState::Open)],
        vec![entry(1, DoorState::Closed)],
        vec![entry(1, DoorState::Open), entry(1, DoorState::Locked)],
    ] {
        let mut saved = c.snapshot();
        saved.doors = bad;
        assert_eq!(restore(saved), Err(InvalidSnapshot));
    }
    // A draft cannot have changed doors.
    let draft = Combat::draft(corridor(), travellers()).unwrap();
    let mut saved = draft.snapshot();
    saved.doors = vec![entry(1, DoorState::Open)];
    assert_eq!(
        Combat::restore(corridor(), travellers(), 1, saved),
        Err(InvalidSnapshot)
    );
}

#[test]
fn changed_doors_are_limited_until_one_returns_to_its_original_state() {
    let max = MAX_CHANGED_DOORS as i32;
    let cells = 0..max + 2;
    let mut c = Combat::draft(
        Terrain {
            graph: SurfaceGraph::new(cells.map(at), [], []).unwrap(),
            doors: (0..=max).map(|x| door(x as u128, x, true)).collect(),
            objects: Vec::new(),
        },
        vec![participant(creature(0), 1, 24)],
    )
    .unwrap();
    accept(&mut c, Start);
    for n in 0..max {
        accept(&mut c, rule(n as u128, DoorState::Closed));
    }
    let last = max as u128;
    reject(
        &mut c,
        rule(last, DoorState::Closed),
        CombatError::TooManyDoors,
    );
    // A door that already changed can keep changing.
    accept(&mut c, rule(0, DoorState::Locked));
    accept(&mut c, rule(0, DoorState::Open));
    accept(&mut c, rule(last, DoorState::Closed));
}
