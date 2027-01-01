use super::*;

const DOOR: &str = "1a470000-0000-4000-8000-000000000064";

fn at(x: i32, y: i32, z: i32) -> Value {
    json!({"x":x,"y":y,"z":z})
}
fn intent(cmd: Value) -> String {
    json!({"requestId":Uuid::new_v4(),"command":cmd}).to_string()
}

#[tokio::test]
async fn breakage_commands_reject_malformed_input() {
    let c = Client::new(None).await;
    let id = Uuid::new_v4();
    let path = format!("/api/v1/combats/{id}/commands");
    for (cmd, code) in [
        (json!({"kind":"breakObject","objectId":id}), 503),
        (json!({"kind":"damageObject","objectId":id,"amount":5}), 503),
        (
            json!({"kind":"setObjectHp","objectId":id,"currentHp":5,"maximumHp":5}),
            503,
        ),
        // The largest collapse one fight allows still fits the body limit.
        (
            json!({"kind":"collapseFloor","cells":vec![at(39, 39, -4); 256]}),
            503,
        ),
        (
            json!({"kind":"landCreature","combatantId":id,"destination":at(1,1,0),"damage":0}),
            503,
        ),
        (json!({"kind":"breakObject"}), 400),
        (
            json!({"kind":"damageObject","objectId":id,"amount":-1}),
            400,
        ),
        (
            json!({"kind":"setObjectHp","objectId":id,"maximumHp":5}),
            400,
        ),
        (json!({"kind":"collapseFloor","cells":[{"x":1,"y":1}]}), 400),
        (
            json!({"kind":"landCreature","combatantId":id,"destination":at(1,1,0)}),
            400,
        ),
    ] {
        let body = intent(cmd.clone());
        let got = c.call("POST", &path, Some("\"1\""), &body);
        assert_eq!(got.await.0, code, "{cmd}");
    }
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn breakage_changes_a_saved_fight_and_survives_a_restart_before_anyone_lands() {
    let admin = persistence::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("breakage_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    // A closed door between (3, 3) and (4, 3), as in the door test.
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
    let member = async |name: &str, size: u8, spot: Value| {
        let profile = skirmishes::profile(name, "player", size, 30);
        let (_, p) = c.call("POST", "/api/v1/profiles", None, &profile).await;
        json!({"profileId":p["id"],"profileRevision":1,"initiative":0,"at":spot})
    };
    // The scout stands on the balcony, directly above the guard.
    let body = json!({"requestId":Uuid::new_v4(),"expectedRevision":1,"combatants":[
        member("Scout", 1, at(8,3,2)).await, member("Guard", 1, at(8,3,0)).await,
        member("Ogre", 2, at(9,2,2)).await]});
    let create = format!("{ROOT}/{}/combats", map.id.0);
    let (code, draft) = c.call("POST", &create, None, &body.to_string()).await;
    assert_eq!(code, 201, "{draft}");
    let ids: Vec<_> = (0..3)
        .map(|i| draft["combat"]["combatants"][i]["id"].clone())
        .collect();
    let untouched = json!({"objectHp":[],"brokenEdges":[],"brokenProps":[],"collapsed":[],
        "unsupported":[]});
    assert_eq!(draft["combat"]["terrain"], untouched);
    assert_eq!(draft["combat"]["document"], doc);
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
    let smash = |id: &Value| json!({"kind":"breakObject","objectId":id});
    assert_eq!(post(1, smash(&json!(DOOR))).await.0, 422);
    assert_eq!(post(1, json!({"kind":"start"})).await.0, 200);

    // Door: HP, damage, then broken. A retry applies once.
    let hit = |n: u32| json!({"kind":"damageObject","objectId":DOOR,"amount":n});
    assert_eq!(post(2, hit(4)).await.0, 422);
    let hp = json!({"kind":"setObjectHp","objectId":DOOR,"currentHp":10,"maximumHp":10});
    let (_, set) = post(2, hp).await;
    assert_eq!(
        set["combat"]["terrain"]["objectHp"],
        json!([{"objectId":DOOR,"currentHp":10,"maximumHp":10}])
    );
    let blow = intent(hit(4));
    let (x, y) = tokio::join!(send(3, &blow), send(3, &blow));
    assert_eq!(x, y);
    assert_eq!(
        x.1["outcome"],
        json!({"kind":"objectDamaged","remainingHp":6})
    );
    assert_eq!(send(3, &intent(hit(4))).await.0, 412);
    let (_, broken) = post(4, hit(6)).await;
    assert_eq!(broken["outcome"]["remainingHp"], 0);
    let terrain = &broken["combat"]["terrain"];
    assert_eq!(terrain["brokenEdges"], json!([doc["mapData"]["edges"][0]]));
    assert_eq!(terrain["objectHp"], json!([]));
    let edges = broken["combat"]["document"]["mapData"]["edges"]
        .as_array()
        .unwrap();
    assert!(edges.iter().all(|e| e["id"] != DOOR));
    let open = json!({"kind":"setDoor","doorId":DOOR,"state":"open"});
    assert_eq!(post(5, open).await.0, 422);

    // A broken wall stays on the map as broken. A crate leaves its square.
    let wall = &doc["mapData"]["edges"][1];
    assert_eq!(wall["kind"], "wall");
    let (_, walled) = post(5, smash(&wall["id"])).await;
    let shown = &walled["combat"]["document"]["mapData"]["edges"][0];
    assert_eq!(
        (&shown["id"], &shown["state"]),
        (&wall["id"], &json!("broken"))
    );
    let crate_ = &doc["mapData"]["props"][0];
    let (_, cleared) = post(6, smash(&crate_["id"])).await;
    assert_eq!(cleared["combat"]["terrain"]["brokenProps"], json!([crate_]));
    assert_eq!(post(7, smash(&crate_["id"])).await.0, 422);
    assert_eq!(post(7, smash(&json!(Uuid::new_v4()))).await.0, 404);

    // Drop the balcony under the scout and one corner of the ogre.
    let fall = |cells: Value| json!({"kind":"collapseFloor","cells":cells});
    assert_eq!(post(7, fall(json!([]))).await.0, 422);
    assert_eq!(post(7, fall(json!([at(8, 4, 2)]))).await.0, 422);
    let holes = json!([at(8, 3, 2), at(9, 3, 2)]);
    let (code, fell) = post(7, fall(holes.clone())).await;
    assert_eq!(code, 200, "{fell}");
    assert_eq!(
        fell["outcome"],
        json!({"kind":"floorCollapsed","unsupported":[ids[0],ids[2]]})
    );
    let combat = fell["combat"].clone();
    assert_eq!(combat["terrain"]["collapsed"], holes);
    // What is left is still a valid map.
    let left = combat["document"].to_string();
    protocol::template::parse_template(left.as_bytes()).unwrap();
    drop(c);
    pool.close().await;

    // Another server process reopens the fight before anyone is put down.
    let pool = reconnect(&schema).await;
    let c = Client::new(Some(pool.clone())).await;
    assert_eq!(c.call("GET", &url, None, "").await, (200, combat));
    let post = async |rev: i32, cmd: Value| {
        c.call("POST", &path, Some(&format!("\"{rev}\"")), &intent(cmd))
            .await
    };
    let walk = json!({"kind":"walk","combatantId":ids[0],"destination":at(8,2,2)});
    assert_eq!(post(8, walk).await.0, 422);
    let land = |who: &Value, to: Value, damage: u32| json!({"kind":"landCreature","combatantId":who,"destination":to,"damage":damage});
    assert_eq!(post(8, land(&ids[0], at(8, 3, 0), 3)).await.0, 422);
    assert_eq!(post(8, land(&ids[1], at(7, 3, 0), 3)).await.0, 422);
    let (_, scout) = post(8, land(&ids[0], at(7, 3, 0), 3)).await;
    assert_eq!(scout["combat"]["combatants"][0]["position"], at(7, 3, 0));
    assert_eq!(scout["combat"]["combatants"][0]["remainingFeet"], 30);
    let turn = &scout["combat"]["order"][0];
    assert_eq!(
        turn["currentHp"].as_u64().unwrap() + 3,
        turn["maximumHp"].as_u64().unwrap()
    );
    let (code, ogre) = post(9, land(&ids[2], at(9, 2, 0), 0)).await;
    assert_eq!(code, 200, "{ogre}");
    assert_eq!(ogre["combat"]["terrain"]["unsupported"], json!([]));
    let (_, log) = c.call("GET", &format!("{url}/history"), None, "").await;
    assert_eq!(log["events"][0]["command"], land(&ids[2], at(9, 2, 0), 0));
    assert_eq!(log["events"][2]["command"], fall(holes));
    assert_eq!(log["events"][2]["outcome"], fell["outcome"]);
    assert_eq!(log["events"][5]["outcome"], broken["outcome"]);
    // Neither the library map nor the captured copy changed.
    let source = format!("{ROOT}/{}", map.id.0);
    let (_, source) = c.call("GET", &source, None, "").await;
    assert_eq!(
        (&source["revision"], &source["document"]),
        (&json!(1), &doc)
    );
    let captured: String =
        sqlx::query_scalar("SELECT (sources->'map'->'document')::text FROM saved_combats")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&captured).unwrap(), doc);

    // A linked support arms without dropping the floor. Its direct break is one
    // durable command even when the response is lost and retried after restart.
    let support = &doc["mapData"]["props"][1]["id"];
    let cells = json!([at(7, 3, 0)]);
    let link = json!({"kind":"setBreakTrigger","objectId":support,"cells":cells});
    assert_eq!(
        post(
            10,
            json!({"kind":"setBreakTrigger","objectId":support,"cells":[at(3,5,0)]})
        )
        .await
        .0,
        422
    );
    let (status, armed) = post(10, link.clone()).await;
    assert_eq!(status, 200, "{armed}");
    assert_eq!(
        armed["combat"]["terrain"]["breakTriggers"],
        json!([{"objectId":support,"cells":cells}])
    );
    let fire = intent(smash(support));
    let send = async |client: &Client, rev: i32| {
        client
            .call("POST", &path, Some(&format!("\"{rev}\"")), &fire)
            .await
    };
    assert_eq!(send(&c, 10).await.0, 412);
    let (status, fired) = send(&c, 11).await;
    assert_eq!(status, 200, "{fired}");
    assert_eq!(
        fired["outcome"],
        json!({"kind":"triggeredCollapse","cells":cells,"unsupported":[ids[0]]})
    );
    assert!(fired["combat"]["terrain"].get("breakTriggers").is_none());
    drop(c);
    pool.close().await;
    let pool = reconnect(&schema).await;
    let c = Client::new(Some(pool.clone())).await;
    let (_, retried) = send(&c, 11).await;
    assert_eq!(retried["acceptedRevision"], 12);
    assert_eq!(retried["combat"], fired["combat"]);
    assert_eq!(retried["outcome"], fired["outcome"]);
    let (_, log) = c.call("GET", &format!("{url}/history"), None, "").await;
    assert_eq!(log["events"][0]["outcome"], fired["outcome"]);
    assert_eq!(log["events"][1]["command"], link);
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
