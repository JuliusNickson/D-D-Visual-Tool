use super::*;

const DOOR: &str = "1a470000-0000-4000-8000-000000000064";

fn at(x: i32, y: i32, z: i32) -> Value {
    json!({"x":x,"y":y,"z":z})
}

fn intent(cmd: Value) -> String {
    json!({"requestId":Uuid::new_v4(),"command":cmd}).to_string()
}

#[tokio::test]
async fn door_commands_reject_malformed_input() {
    let c = Client::new(None).await;
    let id = Uuid::new_v4();
    let path = format!("/api/v1/combats/{id}/commands");
    let tag = Some("\"1\"");
    for (cmd, code) in [
        (
            json!({"kind":"useDoor","combatantId":id,"doorId":id,"open":true}),
            503,
        ),
        (json!({"kind":"setDoor","doorId":id,"state":"locked"}), 503),
        (json!({"kind":"useDoor","doorId":id,"open":true}), 400),
        (
            json!({"kind":"useDoor","combatantId":id,"doorId":id,"open":"yes"}),
            400,
        ),
        (
            json!({"kind":"useDoor","combatantId":id,"doorId":id,"open":true,"free":true}),
            400,
        ),
        (json!({"kind":"setDoor","doorId":id,"state":"broken"}), 400),
        (json!({"kind":"setDoor","doorId":7,"state":"open"}), 400),
    ] {
        let got = c.call("POST", &path, tag, &intent(cmd.clone())).await.0;
        assert_eq!(got, code, "{cmd}");
    }
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn doors_change_a_saved_fight_and_never_its_map() {
    let admin = persistence::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("doors_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    // Move the first perimeter wall inside, between (3, 3) and (4, 3), as a door.
    let mut doc =
        serde_json::to_value(protocol::template::lantern_tavern().unwrap().document).unwrap();
    let edge = &mut doc["mapData"]["edges"][0];
    assert_eq!(edge["id"], DOOR);
    edge["at"] = at(3, 3, 0);
    edge["side"] = json!("positiveX");
    edge["kind"] = json!("door");
    edge["state"] = json!("closed");
    let parsed = protocol::template::parse_template(doc.to_string().as_bytes()).unwrap();
    let map = persistence::templates::create(&pool, parsed).await.unwrap();
    let profile = skirmishes::profile("Scout", "player", 1, 30);
    let (_, p) = c.call("POST", "/api/v1/profiles", None, &profile).await;
    let member = |spot| json!({"profileId":p["id"],"profileRevision":1,"initiative":0,"at":spot});
    let body = json!({"requestId":Uuid::new_v4(),"expectedRevision":1,
        "combatants":[member(at(1,3,0)),member(at(6,8,0))]});
    let create = format!("{ROOT}/{}/combats", map.id.0);
    let (code, draft) = c.call("POST", &create, None, &body.to_string()).await;
    assert_eq!(code, 201);
    let (a, b) = (
        draft["combat"]["combatants"][0]["id"].clone(),
        draft["combat"]["combatants"][1]["id"].clone(),
    );
    assert_eq!(draft["combat"]["lockedDoors"], json!([]));
    assert_eq!(draft["combat"]["document"], doc);
    assert_eq!(draft["combat"]["order"][0]["interaction"], true);
    let url = format!(
        "/api/v1/combats/{}",
        draft["combat"]["id"].as_str().unwrap()
    );
    let path = format!("{url}/commands");
    let send = async |rev: i32, body: &str| {
        c.call("POST", &path, Some(&format!("\"{rev}\"")), body)
            .await
    };
    let post = async |rev: i32, cmd: Value| send(rev, &intent(cmd)).await;
    let use_door = |who: &Value, open: bool| json!({"kind":"useDoor","combatantId":who,"doorId":DOOR,"open":open});
    let set = |state: &str| json!({"kind":"setDoor","doorId":DOOR,"state":state});
    let walk = |x| json!({"kind":"walk","combatantId":a,"destination":at(x,3,0)});
    assert_eq!(post(1, set("open")).await.0, 422);
    assert_eq!(post(1, json!({"kind":"start"})).await.0, 200);

    // Walk up, open, and keep walking on one 30-foot budget.
    assert_eq!(post(2, use_door(&a, true)).await.0, 422);
    assert_eq!(post(2, walk(3)).await.0, 200);
    let aim =
        json!({"combatantId":a,"aim":{"kind":"line","origin":at(3,3,0),"lengthFt":5,"facing":2}});
    let look = async |rev: i32| {
        let path = format!("{url}/targeting");
        c.call("POST", &path, Some(&format!("\"{rev}\"")), &aim.to_string())
            .await
    };
    assert_eq!(look(3).await.1["cells"], json!([]));
    let open = intent(use_door(&a, true));
    let (x, y) = tokio::join!(send(3, &open), send(3, &open));
    assert_eq!(x, y);
    let (code, opened) = x;
    assert_eq!(code, 200);
    assert_eq!(
        opened["outcome"],
        json!({"kind":"doorUsed","actionSpent":false})
    );
    let combat = &opened["combat"];
    assert_eq!(combat["document"]["mapData"]["edges"][0]["state"], "open");
    assert_eq!(combat["order"][0]["interaction"], false);
    assert_eq!(combat["order"][0]["action"], true);
    assert_eq!(look(4).await.1["cells"], json!([at(4, 3, 0)]));
    assert_eq!(look(3).await.0, 412);
    let (_, through) = post(4, walk(4)).await;
    assert_eq!(through["combat"]["combatants"][0]["remainingFeet"], 15);
    assert_eq!(send(3, &intent(use_door(&a, false))).await.0, 412);

    // Closing it again costs the action, and then nothing is left to spend.
    let (_, shut) = post(5, use_door(&a, false)).await;
    assert_eq!(shut["outcome"]["actionSpent"], true);
    assert_eq!(shut["combat"]["order"][0]["action"], false);
    assert_eq!(post(6, use_door(&a, true)).await.0, 422);
    assert_eq!(post(6, use_door(&b, true)).await.0, 422);
    let missing = json!({"kind":"setDoor","doorId":Uuid::new_v4(),"state":"open"});
    assert_eq!(post(6, missing).await.0, 404);
    // A wall is not a door, even with a valid ID.
    let wall = json!({"kind":"setDoor","doorId":doc["mapData"]["edges"][1]["id"],"state":"open"});
    assert_eq!(post(6, wall).await.0, 404);
    let (_, locked) = post(6, set("locked")).await;
    assert!(locked.get("outcome").is_none());
    assert_eq!(locked["combat"]["lockedDoors"], json!([DOOR]));
    assert_eq!(locked["combat"]["document"], doc);
    drop(c);
    pool.close().await;

    // Another server process reads the same doors and replays the same reply.
    let pool = reconnect(&schema).await;
    let c = Client::new(Some(pool.clone())).await;
    assert_eq!(c.call("GET", &url, None, "").await.1, locked["combat"]);
    let (code, retry) = c.call("POST", &path, Some("\"3\""), &open).await;
    assert_eq!(code, 200);
    assert_eq!(retry["outcome"], opened["outcome"]);
    assert_eq!(retry["combat"], locked["combat"]);
    let (_, log) = c.call("GET", &format!("{url}/history"), None, "").await;
    assert_eq!(log["events"][0]["command"], set("locked"));
    assert_eq!(log["events"][1]["command"], use_door(&a, false));
    assert_eq!(log["events"][1]["outcome"]["actionSpent"], true);
    // Neither the library map nor the captured copy changed.
    let (_, source) = c
        .call("GET", &format!("{ROOT}/{}", map.id.0), None, "")
        .await;
    assert_eq!(source["revision"], 1);
    assert_eq!(source["document"], doc);
    let captured: String =
        sqlx::query_scalar("SELECT (sources->'map'->'document')::text FROM saved_combats")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&captured).unwrap(), doc);

    // Saves from before M7 have neither field. They reopen with authored doors.
    sqlx::query(
        "UPDATE saved_combats SET state = jsonb_set(state - 'doors', '{turns}',
            (SELECT jsonb_agg(t #- '{resources,interaction}')
             FROM jsonb_array_elements(state->'turns') t))",
    )
    .execute(&pool)
    .await
    .unwrap();
    let (code, old) = c.call("GET", &url, None, "").await;
    assert_eq!(code, 200);
    assert_eq!(old["lockedDoors"], json!([]));
    assert_eq!(old["order"][0]["interaction"], true);
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
