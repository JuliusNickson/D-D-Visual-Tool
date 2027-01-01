use super::*;
use combat_core::EncounterId;
use protocol::skirmish::CombatantId;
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
    guest_flow(pool.clone(), fight, a, hidden).await;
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

async fn guest(
    router: &Router,
    path: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (u16, Value) {
    let mut req = Request::builder()
        .uri(path)
        .method(if body.is_some() { "POST" } else { "GET" })
        .header("host", "127.0.0.1:3012")
        .header("origin", "http://127.0.0.1:3012")
        .header("sec-fetch-site", "same-origin")
        .header("content-type", "application/json");
    if let Some(token) = token {
        req = req.header("authorization", format!("Bearer {token}"));
    }
    let res = router
        .clone()
        .oneshot(
            req.body(Body::from(body.map(|b| b.to_string()).unwrap_or_default()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status().as_u16();
    if status == 200 {
        assert_eq!(res.headers()["cache-control"], "no-store");
    }
    let bytes = to_bytes(res.into_body(), 4 * 1024 * 1024).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn guest_flow(pool: PgPool, fight: EncounterId, pc: CombatantId, hidden: CombatantId) {
    use server::library::guests::Rooms;
    let rooms = Rooms::new(pool.clone(), 3012);
    let audience = rooms.clone().audience();
    let router = routes(Some(pool), Editor::new(5173).unwrap().with_rooms(rooms));
    let session = router.clone().oneshot(session_request()).await.unwrap();
    let bytes = to_bytes(session.into_body(), 36).await.unwrap();
    let c = Client {
        router,
        key: Uuid::parse_str(std::str::from_utf8(&bytes).unwrap()).unwrap(),
    };
    let create = format!("/api/v1/combats/{}/rooms", fight.0);
    let mut req = c.request("POST", &create).body(Body::empty()).unwrap();
    req.headers_mut().remove("authorization");
    assert_eq!(c.router.clone().oneshot(req).await.unwrap().status(), 404);
    let room = async || {
        let (code, v) = c.call("POST", &create, None, "").await;
        assert_eq!(code, 200);
        v["roomId"].as_str().unwrap().to_owned()
    };
    let first = room().await;
    let second = room().await;
    let admin = format!("/api/v1/saved-rooms/{first}");
    let invites = format!("{admin}/invitations");
    let join = format!("/api/v1/guest/{first}/join");
    let read = format!("/api/v1/guest/{first}/snapshot");
    let spec = json!({"role":"player","owned":[pc],"cells":[{"x":8,"y":8,"z":0}],"objects":[],"tokens":[pc]});
    let (code, inv) = c.call("POST", &invites, None, &spec.to_string()).await;
    assert_eq!(code, 200);
    assert_eq!(
        c.call("POST", &invites, None, &spec.to_string()).await.0,
        409
    );
    let ticket = json!({"invite":inv["invite"]});
    let foreign = format!("/api/v1/guest/{second}/join");
    assert_eq!(
        guest(&audience, &foreign, None, Some(ticket.clone()))
            .await
            .0,
        404
    );
    assert_eq!(
        guest(
            &audience,
            &join,
            None,
            Some(json!({"invite":inv["invite"],"role":"dm"}))
        )
        .await
        .0,
        404
    );
    let (a, b) = tokio::join!(
        guest(&audience, &join, None, Some(ticket.clone())),
        guest(&audience, &join, None, Some(ticket))
    );
    assert!(matches!((a.0, b.0), (200, 404) | (404, 200)));
    let joined = if a.0 == 200 { a.1 } else { b.1 };
    let token = joined["session"].as_str();
    let (code, view) = guest(&audience, &read, token, None).await;
    assert_eq!(code, 200);
    assert_eq!(view["owned"][0]["id"], json!(pc));
    assert!(!view.to_string().contains(&hidden.0.to_string()));
    assert!(!view.to_string().contains("SECRET_FOE"));
    assert!(view.get("revision").is_none());
    for path in [
        SESSION,
        &create,
        &format!("/api/v1/combats/{}/history", fight.0),
        &format!("/api/v1/guest/{second}/snapshot"),
    ] {
        assert_eq!(guest(&audience, path, token, None).await.0, 404);
    }
    assert_eq!(guest(&audience, &read, None, None).await.0, 404);
    assert_eq!(guest(&audience, &read, token, Some(json!({}))).await.0, 404);
    use futures_util::{SinkExt, StreamExt};
    use tokio::time::{timeout, Duration};
    use tokio_tungstenite::{
        connect_async,
        tungstenite::{client::IntoClientRequest, Message},
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let service = audience.clone();
    let server = tokio::spawn(async move { axum::serve(listener, service).await.unwrap() });
    let connect = async || {
        let mut request = format!("ws://{addr}/api/v1/guest/{first}/ws")
            .into_client_request()
            .unwrap();
        let headers = request.headers_mut();
        headers.insert("host", "127.0.0.1:3012".parse().unwrap());
        headers.insert("origin", "http://127.0.0.1:3012".parse().unwrap());
        headers.insert("sec-fetch-site", "same-origin".parse().unwrap());
        let (mut peer, _) = connect_async(request).await.unwrap();
        peer.send(Message::Text(json!({"session":token}).to_string().into()))
            .await
            .unwrap();
        peer
    };
    let mut socket = connect().await;
    let initial = read_update(&mut socket).await;
    assert_eq!(initial, json!({"sequence":1,"view":view}));
    let path = format!("/api/v1/combats/{}", fight.0);
    let dm_cmd = format!("{path}/commands");
    let dm = async |rev: i32, command: Value| {
        let body = json!({"requestId":Uuid::new_v4(),"command":command});
        assert_eq!(
            c.call(
                "POST",
                &dm_cmd,
                Some(&format!("\"{rev}\"")),
                &body.to_string()
            )
            .await
            .0,
            200
        );
    };
    dm(3, json!({"kind":"damage","combatantId":hidden,"amount":1})).await;
    assert!(timeout(Duration::from_millis(1400), socket.next())
        .await
        .is_err());
    dm(4, json!({"kind":"endTurn","combatantId":hidden})).await;
    let active = read_update(&mut socket).await;
    assert_eq!(active["sequence"], 2);
    assert_eq!(active["view"]["current"], json!(pc));
    let commands = format!("/api/v1/guest/{first}/commands");
    let send = async |intent: Value| guest(&audience, &commands, token, Some(intent)).await.0;
    let spend = json!({"requestId":Uuid::new_v4(),"expectedSequence":2,"command":{"kind":"spend","combatantId":pc,"resource":"action"}});
    let mut wrong = spend.clone();
    wrong["command"]["combatantId"] = json!(hidden);
    assert_eq!(send(wrong).await, 404);
    let mut stale = spend.clone();
    stale["expectedSequence"] = json!(1);
    assert_eq!(send(stale).await, 409);
    let (left, right) = tokio::join!(send(spend.clone()), send(spend.clone()));
    assert_eq!((left, right), (204, 204));
    drop(socket);
    let mut socket = connect().await;
    let recovered = read_update(&mut socket).await;
    assert_eq!(recovered["sequence"], 3);
    assert_eq!(recovered["view"]["owned"][0]["action"], false);
    assert_eq!(send(spend.clone()).await, 204);
    let mut changed = spend.clone();
    changed["command"]["resource"] = json!("reaction");
    changed["expectedSequence"] = json!(3);
    assert_eq!(send(changed).await, 409);
    let end = json!({"requestId":Uuid::new_v4(),"expectedSequence":3,"command":{"kind":"endTurn","combatantId":pc}});
    assert_eq!(send(end.clone()).await, 204);
    let next = read_update(&mut socket).await;
    assert_eq!(next["sequence"], 4);
    assert_eq!(next["view"]["current"], Value::Null);
    let (code, history) = c.call("GET", &format!("{path}/history"), None, "").await;
    assert_eq!(code, 200);
    assert_eq!(history["revision"], 7);
    assert!(!history.to_string().contains("guest"));
    let remove = format!("{admin}/members/{}", inv["memberId"].as_str().unwrap());
    assert_eq!(c.call("DELETE", &remove, None, "").await.0, 204);
    assert_eq!(guest(&audience, &read, token, None).await.0, 404);
    assert_eq!(send(end.clone()).await, 404);
    assert!(!matches!(
        timeout(Duration::from_secs(4), socket.next())
            .await
            .unwrap(),
        Some(Ok(Message::Text(_)))
    ));
    server.abort();
    let mut display = spec;
    display["role"] = json!("spectator");
    assert_eq!(
        c.call("POST", &invites, None, &display.to_string()).await.0,
        409
    );
    display["owned"] = json!([]);
    let (_, inv) = c.call("POST", &invites, None, &display.to_string()).await;
    let (_, session) = guest(
        &audience,
        &join,
        None,
        Some(json!({"invite":inv["invite"]})),
    )
    .await;
    let token = session["session"].as_str();
    let (_, display) = guest(&audience, &read, token, None).await;
    assert_eq!(display["owned"], json!([]));
    assert_eq!(display["role"], "spectator");
    assert_eq!(guest(&audience, &commands, token, Some(end)).await.0, 404);
    assert_eq!(c.call("DELETE", &admin, None, "").await.0, 204);
    assert_eq!(guest(&audience, &read, token, None).await.0, 404);
}

async fn read_update(
    peer: &mut tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
) -> Value {
    use futures_util::StreamExt;
    let frame = tokio::time::timeout(std::time::Duration::from_secs(6), peer.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let data: Value = serde_json::from_str(frame.to_text().unwrap()).unwrap();
    let _: protocol::multiplayer::GuestUpdate = serde_json::from_value(data.clone()).unwrap();
    data
}
