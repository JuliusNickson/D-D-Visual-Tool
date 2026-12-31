use super::*;

fn intent(cmd: Value) -> String {
    json!({"requestId":Uuid::new_v4(),"command":cmd}).to_string()
}

#[tokio::test]
async fn combat_requires_local_dm_and_bounded_typed_requests() {
    let c = Client::new(None).await;
    let id = Uuid::new_v4();
    let create = format!("{ROOT}/{id}/combats");
    let read = format!("/api/v1/combats/{id}");
    let cmd = format!("{read}/commands");
    for (method, path) in [("POST", &create), ("GET", &read), ("POST", &cmd)] {
        let mut req = c.request(method, path).body(Body::empty()).unwrap();
        req.headers_mut().remove("authorization");
        let denied = c.router.clone().oneshot(req).await.unwrap();
        assert_eq!(denied.status(), 404);
        assert_eq!(denied.headers()["cache-control"], "no-store");
        assert_eq!(c.call("DELETE", path, None, "").await.0, 405);
    }
    let tag = Some("\"1\"");
    let start = intent(json!({"kind":"start"}));
    assert_eq!(c.call("POST", &cmd, None, &start).await.0, 428);
    assert_eq!(c.call("POST", &cmd, Some("1"), &start).await.0, 400);
    assert_eq!(c.call("POST", &cmd, tag, &start).await.0, 503);
    assert_eq!(c.call("GET", &read, None, "").await.0, 503);
    for invalid in [
        json!({"kind":"start","actor":"DM"}),
        json!({"kind":"damage","combatantId":id,"amount":1,"currentHp":0}),
        json!({"kind":"heal","combatantId":id,"amount":-1}),
        json!({"kind":"typedDamage","combatantId":id,"parts":[{"amount":3,"damageType":"bogus"}]}),
        json!({"kind":"typedDamage","combatantId":id,"parts":[{"amount":3,"damageType":"fire","immune":true}]}),
        json!({"kind":"adjudicate","combatantId":id,"status":"removed"}),
        json!({"kind":"move"}),
        json!({"kind":"endTurn"}),
        json!({"kind":"spend","resource":"spell","combatantId":id}),
    ] {
        assert_eq!(c.call("POST", &cmd, tag, &intent(invalid)).await.0, 400);
    }
    let largest = intent(json!({"kind":"typedDamage","combatantId":id,
        "parts":vec![json!({"amount":99999,"damageType":"bludgeoning"});32]}));
    assert_eq!(c.call("POST", &cmd, tag, &largest).await.0, 503);
    for (path, limit) in [(&cmd, 2048), (&create, 16384)] {
        assert_eq!(
            c.call("POST", path, tag, &" ".repeat(limit + 1)).await.0,
            413
        );
    }
    let member =
        json!({"profileId":id,"profileRevision":1,"initiative":0,"at":{"x":0,"y":0,"z":0}});
    for (len, code) in [(0, 400), (32, 503), (33, 400)] {
        let body =
            json!({"requestId":id,"expectedRevision":1,"combatants":vec![member.clone();len]});
        assert_eq!(
            c.call("POST", &create, None, &body.to_string()).await.0,
            code
        );
    }
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn combat_api_retries_races_and_session_restart() {
    let admin = persistence::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("combat_api_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let map = persistence::templates::create(&pool, protocol::template::lantern_tavern().unwrap())
        .await
        .unwrap();
    let mut profile: Value =
        serde_json::from_str(&skirmishes::profile("Wolf", "enemy", 1, 30)).unwrap();
    profile["resistances"] = json!(["cold"]);
    profile["immunities"] = json!(["poison"]);
    profile["vulnerabilities"] = json!(["fire"]);
    let (_, p) = c
        .call("POST", "/api/v1/profiles", None, &profile.to_string())
        .await;
    let create = format!("{ROOT}/{}/combats", map.id.0);
    let member = |y| json!({"profileId":p["id"],"profileRevision":1,"initiative":-2,"at":{"x":8,"y":y,"z":0}});
    let mut body =
        json!({"requestId":Uuid::new_v4(),"expectedRevision":2,"combatants":[member(8),member(3)]});
    assert_eq!(
        c.call("POST", &create, None, &body.to_string()).await.0,
        409
    );
    body["expectedRevision"] = json!(1);
    let (code, draft) = c.call("POST", &create, None, &body.to_string()).await;
    assert_eq!(code, 201);
    let view = &draft["combat"];
    assert_eq!(view["phase"], "draft");
    assert_eq!(view["current"], Value::Null);
    for private in [
        "private",
        "vulnerabilities",
        "immunities",
        "resistances",
        "notes",
        "maxHp",
        "profileId",
        "sources",
        "events",
        "requestId",
    ] {
        assert!(!view.to_string().contains(private));
    }
    let a = &view["combatants"][0]["id"];
    let b = &view["combatants"][1]["id"];
    assert_ne!(a, b);
    let url = format!("/api/v1/combats/{}", view["id"].as_str().unwrap());
    let cmd = format!("{url}/commands");
    let post = async |rev: i32, s: &str| c.call("POST", &cmd, Some(&format!("\"{rev}\"")), s).await;
    let start = intent(json!({"kind":"start"}));
    let (x, y) = tokio::join!(post(1, &start), post(1, &start));
    assert_eq!(x, y);
    assert_eq!(x.0, 200);
    assert_eq!(&x.1["combat"]["current"], a);
    let wrong = intent(json!({"kind":"endTurn","combatantId":b}));
    assert_eq!(post(2, &wrong).await.0, 422);
    let spend = || intent(json!({"kind":"spend","combatantId":b,"resource":"reaction"}));
    let (one, two) = (spend(), spend());
    let (x, y) = tokio::join!(post(2, &one), post(2, &two));
    assert!(matches!((x.0, y.0), (200, 412) | (412, 200)));
    assert_eq!(post(3, &spend()).await.0, 422);
    assert_eq!(post(3, &start).await.0, 409);
    assert_eq!(post(1, &start.replace("start", "pause")).await.0, 409);
    let walk = intent(json!({"kind":"walk","combatantId":a,"destination":{"x":8,"y":6,"z":1}}));
    assert_eq!(
        post(3, &walk).await.1["combat"]["combatants"][0]["remainingFeet"],
        20
    );
    let fly = intent(json!({"kind":"fly","combatantId":a,"destination":{"x":8,"y":4,"z":2}}));
    assert_eq!(post(4, &fly).await.0, 200);
    let paused = post(5, &intent(json!({"kind":"pause"}))).await.1;
    assert_eq!(paused["revision"], 6);
    assert_eq!(paused["combat"]["order"][1]["reaction"], false);
    assert_eq!(paused["combat"]["order"][1]["maximumHp"], 24);
    assert_eq!(paused["combat"]["order"][1]["currentHp"], 24);
    assert_eq!(paused["combat"]["order"][1]["temporaryHp"], 0);
    let old = c.key;
    drop(c);
    pool.close().await;

    let pool = reconnect(&schema).await;
    let c = Client::new(Some(pool.clone())).await;
    let resume = intent(json!({"kind":"resume"}));
    let mut denied = c
        .request("POST", &cmd)
        .header("content-type", "application/json")
        .header("if-match", "\"6\"")
        .body(Body::from(resume.clone()))
        .unwrap();
    denied
        .headers_mut()
        .insert("authorization", format!("Bearer {old}").parse().unwrap());
    assert_eq!(
        c.router.clone().oneshot(denied).await.unwrap().status(),
        404
    );
    assert_eq!(
        c.call("GET", &url, None, "").await,
        (200, paused["combat"].clone())
    );
    let retry = c.call("POST", &cmd, Some("\"1\""), &start).await;
    assert_eq!(retry.0, 200);
    assert_eq!(retry.1["acceptedRevision"], 2);
    assert_eq!(retry.1["combat"], paused["combat"]);
    let retry = c.call("POST", &create, None, &body.to_string()).await;
    assert_eq!(retry.0, 200);
    assert_eq!(retry.1["acceptedRevision"], 1);
    assert_eq!(retry.1["combat"], paused["combat"]);
    body["combatants"][0]["initiative"] = json!(1);
    assert_eq!(
        c.call("POST", &create, None, &body.to_string()).await.0,
        409
    );
    let post = async |rev: i32, s: &str| c.call("POST", &cmd, Some(&format!("\"{rev}\"")), s).await;
    assert_eq!(post(6, &resume).await.0, 200);
    let end = |who: &Value| intent(json!({"kind":"endTurn","combatantId":who}));
    let next = post(7, &end(a)).await.1;
    assert_eq!(&next["combat"]["current"], b);
    assert_eq!(next["combat"]["order"][1]["reaction"], true);
    let round = post(8, &end(b)).await.1;
    assert_eq!(round["combat"]["round"], 2);
    assert_eq!(round["combat"]["combatants"][0]["remainingFeet"], 30);
    let temp = intent(json!({"kind":"setTemporaryHp","combatantId":b,"amount":5}));
    assert_eq!(
        post(
            9,
            &intent(json!({"kind":"heal","combatantId":b,"amount":1}))
        )
        .await
        .0,
        422
    );
    assert_eq!(post(9, &temp).await.0, 200);
    let hit = intent(json!({"kind":"damage","combatantId":b,"amount":8}));
    let result = post(10, &hit).await;
    assert_eq!(result.0, 200);
    assert_eq!(post(10, &hit).await, result);
    assert_eq!(result.1["combat"]["order"][0]["currentHp"], 24);
    assert_eq!(result.1["combat"]["order"][1]["currentHp"], 21);
    assert_eq!(result.1["combat"]["order"][1]["temporaryHp"], 0);
    let heal = intent(json!({"kind":"heal","combatantId":b,"amount":2}));
    assert_eq!(post(10, &heal).await.0, 412);
    assert_eq!(
        post(11, &heal).await.1["combat"]["order"][1]["currentHp"],
        23
    );
    let source = format!("/api/v1/profiles/{}", p["id"].as_str().unwrap());
    assert_eq!(c.call("DELETE", &source, Some("\"1\""), "").await.0, 204);
    let typed = |parts: Value| intent(json!({"kind":"typedDamage","combatantId":b,"parts":parts}));
    assert_eq!(
        post(12, &typed(json!([{"amount":9,"damageType":"poison"}])))
            .await
            .0,
        422
    );
    let mixed = typed(
        json!([{"amount":3,"damageType":"cold"},{"amount":1,"damageType":"cold"},
        {"amount":999,"damageType":"poison"},{"amount":4,"damageType":"fire"}]),
    );
    let result = post(12, &mixed).await;
    assert_eq!(result.1["combat"]["order"][1]["currentHp"], 13);
    assert_eq!(post(12, &mixed).await, result);
    let hit = typed(json!([{"amount":7,"damageType":"fire"}]));
    assert_eq!(
        post(13, &hit).await.1["combat"]["order"][1]["downStatus"],
        "pending"
    );
    let mark = intent(json!({"kind":"adjudicate","combatantId":b,"status":"defeated"}));
    assert_eq!(post(13, &mark).await.0, 412);
    assert_eq!(post(14, &mark).await.0, 200);
    let saved = c.call("GET", &url, None, "").await.1;
    assert_eq!(saved["order"][1]["downStatus"], "defeated");
    assert_eq!(saved["combatants"].as_array().unwrap().len(), 2);
    assert_eq!(saved["current"], *a);
    assert_eq!(
        post(15, &intent(json!({"kind":"endCombat"}))).await.1["combat"]["phase"],
        "completed"
    );
    assert_eq!(post(16, &resume).await.0, 409);
    assert_eq!(post(16, &intent(json!({"kind":"resume"}))).await.0, 422);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM combat_events")
            .fetch_one(&pool)
            .await
            .unwrap(),
        16
    );
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
