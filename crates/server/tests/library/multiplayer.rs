use super::*;
use combat_core::EncounterId;
use protocol::{multiplayer::AudienceRole, template::MapCell};
use server::{
    combats::load,
    multiplayer::{Projection, Reveal, RoomPermissions},
};

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn saved_fight_projects_without_exposing_local_dm_routes() {
    let admin = persistence::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("audience_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let map = persistence::templates::create(&pool, protocol::template::lantern_tavern().unwrap())
        .await
        .unwrap();
    let (_, pc) = c
        .call(
            "POST",
            "/api/v1/profiles",
            None,
            &skirmishes::profile("Hero", "player", 1, 30),
        )
        .await;
    let (_, enemy) = c
        .call(
            "POST",
            "/api/v1/profiles",
            None,
            &skirmishes::profile("SECRET_FOE", "enemy", 1, 30),
        )
        .await;
    let body = json!({"requestId":Uuid::new_v4(),"expectedRevision":1,"combatants":[
        {"profileId":pc["id"],"profileRevision":1,"initiative":20,"at":{"x":8,"y":8,"z":0}},
        {"profileId":enemy["id"],"profileRevision":1,"initiative":30,"at":{"x":8,"y":3,"z":2}}
    ]});
    let (status, receipt) = c
        .call(
            "POST",
            &format!("{ROOT}/{}/combats", map.id.0),
            None,
            &body.to_string(),
        )
        .await;
    assert_eq!(status, 201);
    let fight = EncounterId(serde_json::from_value(receipt["combat"]["id"].clone()).unwrap());
    let dm = Uuid::new_v4();
    let player = Uuid::new_v4();
    let spectator = Uuid::new_v4();
    let mut room = RoomPermissions::new(fight.0, dm).unwrap();
    let path = format!("/api/v1/combats/{}", fight.0);
    let cmd = format!("{path}/commands");
    let command =
        |command: Value| json!({"requestId":Uuid::new_v4(),"command":command}).to_string();
    assert_eq!(
        c.call(
            "POST",
            &cmd,
            Some("\"1\""),
            &command(json!({"kind":"start"}))
        )
        .await
        .0,
        200
    );
    let Projection::Dm(full) = room
        .project_saved(dm, load(&pool, fight).await.unwrap())
        .unwrap()
    else {
        panic!("DM")
    };
    let a = full.combatants[0].id;
    let hidden = full.combatants[1].id;
    room.set_member(dm, player, AudienceRole::Player, &[a], &full)
        .unwrap();
    room.set_member(dm, spectator, AudienceRole::Spectator, &[], &full)
        .unwrap();
    for member in [player, spectator] {
        room.reveal(
            dm,
            member,
            Reveal::new([MapCell { x: 8, y: 8, z: 0 }], [], [a]),
        )
        .unwrap();
    }
    let audience = |p| match p {
        Projection::Audience(v) => serde_json::to_value(v).unwrap(),
        Projection::Dm(_) => panic!("audience"),
    };
    let before = audience(
        room.project_saved(player, load(&pool, fight).await.unwrap())
            .unwrap(),
    );
    let display = audience(
        room.project_saved(spectator, load(&pool, fight).await.unwrap())
            .unwrap(),
    );
    assert_eq!(before["owned"].as_array().unwrap().len(), 1);
    assert_eq!(display["owned"], json!([]));
    assert_eq!(before["current"], Value::Null);
    assert!(!before.to_string().contains("SECRET_FOE"));
    assert!(!display.to_string().contains(&hidden.0.to_string()));
    assert_eq!(
        c.call(
            "POST",
            &cmd,
            Some("\"2\""),
            &command(json!({"kind":"damage","combatantId":hidden,"amount":3}))
        )
        .await
        .0,
        200
    );
    assert_eq!(
        before,
        audience(
            room.project_saved(player, load(&pool, fight).await.unwrap())
                .unwrap()
        )
    );
    // Membership identity is not a credential for the existing trusted local editor.
    for route in [
        &path,
        &format!("{path}/history"),
        &format!("{path}/abilities"),
    ] {
        let mut req = c.request("GET", route).body(Body::empty()).unwrap();
        req.headers_mut()
            .insert("authorization", format!("Bearer {player}").parse().unwrap());
        let res = c.router.clone().oneshot(req).await.unwrap();
        assert_eq!(res.status(), 404);
    }
    // Revoke, reload and ensure the same saved fight is no longer available to that actor.
    room.revoke(dm, player).unwrap();
    assert!(room
        .project_saved(player, load(&pool, fight).await.unwrap())
        .is_err());
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
