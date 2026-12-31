use super::*;
use combat_core::skirmish::combat::{
    Command::*, DamageComponent, DamageKind, Dice, HealthChange::*, Phase, Resource::*,
};
use grid_engine::GridPosition;
use persistence::{
    profiles,
    templates::{self, StoreError},
};
use protocol::{profile::parse_profile, template::lantern_tavern};
use server::combats::{apply, apply_with_dice, create, load, Action::*, Error, Placement};

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn saved_combat_is_atomic_and_resumes_without_the_library() {
    let admin = persistence::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("combat_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let map = templates::create(&pool, lantern_tavern().unwrap())
        .await
        .unwrap();
    let doc = skirmishes::profile("Wolf", "enemy", 1, 30);
    let mut doc: serde_json::Value = serde_json::from_str(&doc).unwrap();
    doc["resistances"] = json!(["fire"]);
    let profile = profiles::create(&pool, parse_profile(doc.to_string().as_bytes()).unwrap())
        .await
        .unwrap();
    let at = |x, y, z| GridPosition { x, y, z };
    let first = Placement {
        profile: profile.id,
        revision: 1,
        at: at(8, 8, 0),
        initiative: 11,
    };
    let party = [
        first,
        Placement {
            at: at(8, 3, 0),
            ..first
        },
    ];
    let capture = async |revision, roster: &[Placement]| {
        create(&pool, Uuid::new_v4(), map.id, revision, roster).await
    };
    assert!(matches!(
        capture(2, &party).await,
        Err(Error::Storage(StoreError::Stale))
    ));
    assert!(matches!(
        capture(
            1,
            &[Placement {
                revision: 2,
                ..first
            }]
        )
        .await,
        Err(Error::Storage(StoreError::Stale))
    ));
    assert!(matches!(
        capture(1, &[first, first]).await,
        Err(Error::Placement(_))
    ));

    // Fail the second write, after inserting the draft or updating the snapshot.
    sqlx::query("ALTER TABLE combat_events ADD CONSTRAINT fail_event CHECK (false)")
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        capture(1, &party).await,
        Err(Error::Storage(StoreError::Unavailable))
    ));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM saved_combats")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
    sqlx::query("ALTER TABLE combat_events DROP CONSTRAINT fail_event")
        .execute(&pool)
        .await
        .unwrap();
    let request = Uuid::new_v4();
    let attempt = || create(&pool, request, map.id, 1, &party);
    let (one, two) = tokio::join!(attempt(), attempt());
    let draft = match (one, two) {
        (Ok(saved), Err(Error::AlreadyCreated(id)))
        | (Err(Error::AlreadyCreated(id)), Ok(saved))
            if saved.id == id =>
        {
            saved
        }
        _ => panic!("creation retry must identify the single committed draft"),
    };
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM saved_combats")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    let id = draft.id;
    let a = draft.sources.roster[0].id;
    let b = draft.sources.roster[1].id;
    assert_ne!(a, b);
    assert_eq!(load(&pool, id).await.unwrap().combat, draft.combat);
    drop(draft);
    sqlx::query("DELETE FROM map_templates")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("DELETE FROM character_profiles")
        .execute(&pool)
        .await
        .unwrap();

    let start = Uuid::new_v4();
    let started = apply(&pool, id, start, 1, Turn(Start)).await.unwrap();
    assert_eq!(started.combat.current(), Some(a));
    assert!(matches!(
        apply(&pool, id, start, 1, Turn(Start)).await,
        Err(Error::AlreadyAccepted(2, None))
    ));
    assert!(matches!(
        apply(&pool, id, Uuid::new_v4(), 2, Turn(EndTurn(b))).await,
        Err(Error::Rejected(_))
    ));
    sqlx::query("ALTER TABLE combat_events ADD CONSTRAINT fail_event CHECK (revision < 3)")
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        apply(&pool, id, Uuid::new_v4(), 2, Turn(Pause)).await,
        Err(Error::Storage(StoreError::Unavailable))
    ));
    assert_eq!(load(&pool, id).await.unwrap().combat, started.combat);
    sqlx::query("ALTER TABLE combat_events DROP CONSTRAINT fail_event")
        .execute(&pool)
        .await
        .unwrap();
    let spend = || apply(&pool, id, Uuid::new_v4(), 2, Turn(Spend(b, Reaction)));
    let (x, y) = tokio::join!(spend(), spend());
    assert!(matches!(
        (x, y),
        (Ok(_), Err(Error::Storage(StoreError::Stale)))
            | (Err(Error::Storage(StoreError::Stale)), Ok(_))
    ));
    let step = |rev, cmd| apply(&pool, id, Uuid::new_v4(), rev, cmd);
    step(3, Walk(a, at(8, 6, 1))).await.unwrap();
    step(4, Fly(a, at(8, 4, 2))).await.unwrap();
    step(5, Turn(Spend(a, Action))).await.unwrap();
    // Up to this point the saved turns have exactly the M5.2 shape.
    let legacy: bool =
        sqlx::query_scalar("SELECT NOT (state->'turns'->0 ? 'hp') FROM saved_combats WHERE id=$1")
            .bind(id.0)
            .fetch_one(&pool)
            .await
            .unwrap();
    assert!(legacy);
    let max = profile.document.max_hp;
    let hit = step(6, Turn(Health(b, Damage(7)))).await.unwrap();
    assert_eq!(hit.combat.order()[0].hp.current, max);
    assert_eq!(hit.combat.order()[1].hp.current, max - 7);
    step(7, Turn(Health(b, ReplaceTemporary(4)))).await.unwrap();
    let paused = step(8, Turn(Pause)).await.unwrap();
    pool.close().await;

    let pool = reconnect(&schema).await;
    let recovered = load(&pool, id).await.unwrap();
    assert_eq!(recovered.combat, paused.combat);
    assert_eq!(recovered.sources.map.document, map.document);
    assert_eq!(
        recovered.sources.roster[1].profile.document,
        profile.document
    );
    assert_eq!(recovered.combat.phase(), Phase::Paused);
    assert!(!recovered.combat.order()[1].resources.reaction);
    assert!(!recovered.combat.order()[0].resources.action);
    let step = |rev, cmd| apply(&pool, id, Uuid::new_v4(), rev, Turn(cmd));
    step(9, Resume).await.unwrap();
    let second = step(10, EndTurn(a)).await.unwrap();
    assert!(second.combat.order()[1].resources.reaction);
    let next = step(11, EndTurn(b)).await.unwrap();
    assert_eq!(next.combat.round(), 2);
    let mover = next.combat.board().combatants()[0];
    assert_eq!(
        (mover.remaining_feet, mover.remaining_flight_feet),
        (30, 60)
    );
    // The captured fire resistance still applies after source deletion and restart.
    let fire = |amount| DamageComponent {
        kind: DamageKind::Fire,
        amount,
    };
    let hit = step(12, Health(b, TypedDamage(vec![fire(5), fire(7)])))
        .await
        .unwrap();
    assert_eq!(hit.combat.order()[1].hp.current, max - 9);
    assert_eq!(hit.combat.order()[1].hp.temporary, 0);
    step(13, Health(b, TypedDamage(vec![fire(99)])))
        .await
        .unwrap();
    let defeated = load(&pool, id).await.unwrap();
    assert!(defeated.combat.order()[1].hp.is_defeated());
    assert_eq!(defeated.combat.order()[0].hp.current, max);
    let request = Uuid::new_v4();
    let check = Roll(
        Dice {
            count: 1,
            sides: 20,
            bonus: 2,
        },
        None,
    );
    let rolled = apply_with_dice(&pool, id, request, 14, check.clone(), |_| 17)
        .await
        .unwrap();
    assert!(matches!(
        rolled.outcome,
        Some(protocol::combat::CombatOutcome::Roll {
            total: 19,
            damage: None,
            ..
        })
    ));
    let never = |_| panic!("a retry or stale write drew dice");
    assert!(matches!(
        apply_with_dice(&pool, id, request, 14, check.clone(), never).await,
        Err(Error::AlreadyAccepted(
            15,
            Some(protocol::combat::CombatOutcome::Roll { total: 19, .. })
        ))
    ));
    assert!(matches!(
        apply_with_dice(&pool, id, Uuid::new_v4(), 14, check, never).await,
        Err(Error::Storage(StoreError::Stale))
    ));
    step(15, EndCombat).await.unwrap();
    assert_eq!(
        load(&pool, id).await.unwrap().combat.phase(),
        Phase::Completed
    );
    let history:Vec<(i32,String)>=sqlx::query_as("SELECT revision,payload::text FROM combat_events WHERE combat_id=$1 AND actor='local_dm' ORDER BY revision")
        .bind(id.0).fetch_all(&pool).await.unwrap();
    assert_eq!(
        history.iter().map(|e| e.0).collect::<Vec<_>>(),
        (1..=16).collect::<Vec<_>>()
    );
    assert!(history[2].1.contains("Reaction"));
    assert!(history[3].1.contains("Walk"));
    assert!(history[6].1.contains("Damage"));
    assert!(history[12].1.contains("TypedDamage"));
    assert!(history[7].1.contains("ReplaceTemporary"));
    sqlx::query("UPDATE saved_combats SET state=jsonb_set(state,'{current}','32')")
        .execute(&pool)
        .await
        .unwrap();
    assert!(matches!(
        load(&pool, id).await,
        Err(Error::Storage(StoreError::Unsupported))
    ));
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
