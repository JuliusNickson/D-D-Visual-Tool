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
    let log = format!("{read}/history");
    for (method, path) in [
        ("POST", &create),
        ("GET", &read),
        ("POST", &cmd),
        ("GET", &log),
    ] {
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
    assert_eq!(c.call("GET", &log, None, "").await.0, 503);
    for query in ["before=1", "before=-4", "before=x", "limit=9999"] {
        let path = format!("{log}?{query}");
        assert_eq!(c.call("GET", &path, None, "").await.0, 400);
    }
    for invalid in [
        json!({"kind":"start","actor":"DM"}),
        json!({"kind":"damage","combatantId":id,"amount":1,"currentHp":0}),
        json!({"kind":"heal","combatantId":id,"amount":-1}),
        json!({"kind":"typedDamage","combatantId":id,"parts":[{"amount":3,"damageType":"bogus"}]}),
        json!({"kind":"typedDamage","combatantId":id,"parts":[{"amount":3,"damageType":"fire","immune":true}]}),
        json!({"kind":"adjudicate","combatantId":id,"status":"removed"}),
        json!({"kind":"roll","diceCount":1,"dieSides":20,"bonus":0,"faces":[20]}),
        json!({"kind":"overrideHp","combatantId":id,"currentHp":1,"temporaryHp":0}),
        json!({"kind":"move"}),
        json!({"kind":"endTurn"}),
        json!({"kind":"spend","resource":"spell","combatantId":id}),
    ] {
        assert_eq!(c.call("POST", &cmd, tag, &intent(invalid)).await.0, 400);
    }
    let largest = intent(json!({"kind":"typedDamage","combatantId":id,
        "parts":vec![json!({"amount":99999,"damageType":"bludgeoning"});32]}));
    assert_eq!(c.call("POST", &cmd, tag, &largest).await.0, 503);
    for (path, limit) in [(&cmd, 8192), (&create, 16384)] {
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
    // The original M5.2 representation omits HP from every balance.
    assert!(sqlx::query_scalar::<_,bool>("SELECT NOT EXISTS (SELECT FROM saved_combats, jsonb_array_elements(state->'turns') t WHERE t ? 'hp')")
        .fetch_one(&pool).await.unwrap());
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
    let revive = intent(
        json!({"kind":"overrideHp","combatantId":b,"currentHp":24,"temporaryHp":0,"reason":"Restore after ruling"}),
    );
    let restored = post(15, &revive).await;
    assert_eq!(restored.0, 200);
    assert!(restored.1["combat"]["order"][1]["downStatus"].is_null());
    let roll = intent(json!({"kind":"roll","diceCount":2,"dieSides":6,"bonus":1,
        "target":{"combatantId":b,"damageType":"cold"}}));
    assert_eq!(post(15, &roll).await.0, 412);
    let mut denied = c
        .request("POST", &cmd)
        .header("content-type", "application/json")
        .header("if-match", "\"16\"")
        .body(Body::from(roll.clone()))
        .unwrap();
    denied.headers_mut().remove("authorization");
    assert_eq!(
        c.router.clone().oneshot(denied).await.unwrap().status(),
        404
    );
    let (first, retry) = tokio::join!(post(16, &roll), post(16, &roll));
    assert_eq!(first, retry);
    assert_eq!(first.0, 200);
    let outcome = &first.1["outcome"];
    let faces = outcome["faces"].as_array().unwrap();
    assert_eq!(faces.len(), 2);
    let total = 1 + faces.iter().map(|v| v.as_i64().unwrap()).sum::<i64>();
    assert_eq!(outcome["total"], total);
    assert_eq!(outcome["damage"], total / 2);
    assert_eq!(first.1["combat"]["order"][1]["currentHp"], 24 - total / 2);
    assert_eq!(post(16, &roll.replace("cold", "fire")).await.0, 409);
    let edit = |reason| {
        intent(
            json!({"kind":"overrideHp","combatantId":b,"currentHp":7,"temporaryHp":2,"reason":reason}),
        )
    };
    assert_eq!(post(17, &edit(" ")).await.0, 422);
    let correction = edit("Correct transcription");
    let changed = post(17, &correction).await;
    assert_eq!(
        changed.1["outcome"],
        json!({"kind":"overrideHp","previousHp":24-total/2,
        "previousTemporaryHp":0,"currentHp":7,"temporaryHp":2})
    );
    let audit: String = sqlx::query_scalar(
        "SELECT payload::text FROM combat_events WHERE revision=18 AND actor='local_dm'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(audit.contains("Correct transcription"));
    assert!(!changed.1["combat"]
        .to_string()
        .contains("Correct transcription"));
    drop(c);
    pool.close().await;
    let pool = reconnect(&schema).await;
    let c = Client::new(Some(pool.clone())).await;
    let post = async |rev: i32, s: &str| c.call("POST", &cmd, Some(&format!("\"{rev}\"")), s).await;
    assert_eq!(post(17, &correction).await, changed);
    let replay = post(16, &roll).await.1;
    assert_eq!(replay["acceptedRevision"], 17);
    assert_eq!(&replay["outcome"], outcome);
    assert_eq!(replay["combat"], changed.1["combat"]);
    assert_eq!(
        post(18, &intent(json!({"kind":"endCombat"}))).await.1["combat"]["phase"],
        "completed"
    );
    assert_eq!(post(19, &resume).await.0, 409);
    assert_eq!(post(19, &intent(json!({"kind":"resume"}))).await.0, 422);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM combat_events")
            .fetch_one(&pool)
            .await
            .unwrap(),
        19
    );

    // The log returns each accepted input and its outcome, but none of the captured sources.
    let log = format!("{url}/history");
    let (code, history) = c.call("GET", &log, None, "").await;
    assert_eq!(code, 200);
    assert_eq!(history["revision"], 19);
    let events = history["events"].as_array().unwrap();
    let revisions: Vec<_> = events
        .iter()
        .map(|e| e["revision"].as_i64().unwrap())
        .collect();
    assert_eq!(revisions, (1..=19).rev().collect::<Vec<_>>());
    let at = |rev: usize| &events[19 - rev];
    assert_eq!(at(1)["command"], Value::Null);
    let sent = |s: &str| serde_json::from_str::<Value>(s).unwrap()["command"].clone();
    for (rev, input) in [
        (2, &start),
        (4, &walk),
        (5, &fly),
        (7, &resume),
        (10, &temp),
        (12, &heal),
        (13, &mixed),
        (15, &mark),
        (16, &revive),
        (17, &roll),
        (18, &correction),
    ] {
        assert_eq!(at(rev)["command"], sent(input), "revision {rev}");
    }
    assert_eq!(at(3)["command"]["resource"], "reaction");
    assert_eq!(at(6)["command"], json!({"kind":"pause"}));
    assert_eq!(at(8)["command"], json!({"kind":"endTurn","combatantId":a}));
    assert_eq!(at(11)["command"]["kind"], "damage");
    assert_eq!(at(19)["command"], json!({"kind":"endCombat"}));
    assert_eq!(&at(17)["outcome"], outcome);
    assert_eq!(at(18)["outcome"], changed.1["outcome"]);
    assert!(at(12).get("outcome").is_none());
    for private in ["requestId", "sources", "resistances", "notes", "actor"] {
        assert!(!history.to_string().contains(private));
    }
    let (_, page) = c.call("GET", &format!("{log}?before=3"), None, "").await;
    assert_eq!(page["revision"], 19);
    assert_eq!(page["events"], json!([at(2), at(1)]));
    let missing = format!("/api/v1/combats/{}/history", Uuid::new_v4());
    assert_eq!(c.call("GET", &missing, None, "").await.0, 404);
    let mut denied = c.request("GET", &log).body(Body::empty()).unwrap();
    denied.headers_mut().remove("authorization");
    assert_eq!(
        c.router.clone().oneshot(denied).await.unwrap().status(),
        404
    );
    // Pages are bounded and join without gaps.
    sqlx::query(
        "INSERT INTO combat_events(combat_id,revision,request_id,payload)
         SELECT id,n,gen_random_uuid(),'{\"Turn\":\"Pause\"}' FROM saved_combats, generate_series(20,60) n",
    )
    .execute(&pool)
    .await
    .unwrap();
    let first = c.call("GET", &log, None, "").await.1;
    let last = first["events"].as_array().unwrap().last().unwrap()["revision"].clone();
    assert_eq!(first["events"].as_array().unwrap().len(), 50);
    assert_eq!(last, 11);
    let rest = c
        .call("GET", &format!("{log}?before={last}"), None, "")
        .await
        .1;
    assert_eq!(rest["events"].as_array().unwrap().len(), 10);
    assert_eq!(rest["events"][0], *at(10));
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn saved_conditions_retry_expire_and_end_concentration_across_restarts() {
    let admin = persistence::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("effects_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let map = persistence::templates::create(&pool, protocol::template::lantern_tavern().unwrap())
        .await
        .unwrap();
    let (_, profile) = c
        .call(
            "POST",
            "/api/v1/profiles",
            None,
            &skirmishes::profile("Sage", "player", 1, 30),
        )
        .await;
    let member = |y| json!({"profileId":profile["id"],"profileRevision":1,"initiative":8,"at":{"x":8,"y":y,"z":0}});
    let (status,draft)=c.call("POST",&format!("{ROOT}/{}/combats",map.id.0),None,
        &json!({"requestId":Uuid::new_v4(),"expectedRevision":1,"combatants":[member(8),member(3)]}).to_string()).await;
    assert_eq!(status, 201);
    let view = &draft["combat"];
    let a = &view["combatants"][0]["id"];
    let b = &view["combatants"][1]["id"];
    let url = format!("/api/v1/combats/{}", view["id"].as_str().unwrap());
    let path = format!("{url}/commands");
    assert_eq!(
        c.call(
            "POST",
            &path,
            Some("\"1\""),
            &intent(json!({"kind":"start"}))
        )
        .await
        .0,
        200
    );
    assert!(
        sqlx::query_scalar::<_, bool>("SELECT NOT (state ? 'conditions') FROM saved_combats")
            .fetch_one(&pool)
            .await
            .unwrap()
    );
    drop(c);
    pool.close().await;

    let pool = reconnect(&schema).await;
    let c = Client::new(Some(pool.clone())).await;
    let post =
        async |rev: i32, s: &str| c.call("POST", &path, Some(&format!("\"{rev}\"")), s).await;
    let condition = |kind: &str, target: &Value, link: Option<i32>, duration: Value| {
        intent(json!({
        "kind":"applyCondition","effect":{"kind":kind,"targetId":target,"sourceId":a,
        "concentrationId":link,"duration":duration,"note":"DM note"}}))
    };
    let root = condition("concentrating", a, None, Value::Null);
    let (x, y) = tokio::join!(post(2, &root), post(2, &root));
    assert_eq!(x, y);
    assert_eq!(x.0, 200);
    assert_eq!(x.1["combat"]["conditions"][0]["id"], 3);
    assert_eq!(
        post(2, &condition("prone", b, None, Value::Null)).await.0,
        412
    );
    assert_eq!(
        post(3, &condition("stunned", a, Some(9), Value::Null))
            .await
            .0,
        422
    );
    let stun = condition("stunned", a, Some(3), Value::Null);
    let (code, hit) = post(3, &stun).await;
    assert_eq!(code, 200);
    assert_eq!(hit["combat"]["combatants"][0]["speedFeet"], 0);
    assert_eq!(hit["combat"]["combatants"][0]["remainingFeet"], 0);
    for kind in ["walk", "fly"] {
        assert_eq!(
            post(
                4,
                &intent(json!({"kind":kind,"combatantId":a,"destination":{"x":9,"y":8,"z":0}}))
            )
            .await
            .0,
            422
        );
    }
    let burn = condition(
        "burning",
        b,
        None,
        json!({"boundary":"targetEnd","remaining":2}),
    );
    assert_eq!(post(4, &burn).await.0, 200);
    let edit = intent(
        json!({"kind":"editCondition","conditionId":5,"duration":{"boundary":"targetStart","remaining":1},"note":"Revised"}),
    );
    let (_, edited) = post(5, &edit).await;
    assert_eq!(edited["combat"]["conditions"][2]["id"], 5);
    let end = intent(json!({"kind":"endTurn","combatantId":a}));
    let (code, tick) = post(6, &end).await;
    assert_eq!(code, 200);
    assert_eq!(
        tick["outcome"],
        json!({"kind":"conditionsRemoved","conditionIds":[5]})
    );
    drop(c);
    pool.close().await;

    let pool = reconnect(&schema).await;
    let c = Client::new(Some(pool.clone())).await;
    let saved = c.call("GET", &url, None, "").await.1;
    assert_eq!(saved, tick["combat"]);
    let remove = intent(json!({"kind":"removeCondition","conditionId":3}));
    let (code, done) = c.call("POST", &path, Some("\"7\""), &remove).await;
    assert_eq!(code, 200);
    assert_eq!(done["outcome"]["conditionIds"], json!([3, 4]));
    assert_eq!(done["combat"]["conditions"], json!([]));
    assert_eq!(done["combat"]["combatants"][0]["remainingFeet"], 30);
    let (_, retry) = c.call("POST", &path, Some("\"6\""), &end).await;
    assert_eq!(retry["outcome"], tick["outcome"]);
    assert_eq!(retry["combat"], done["combat"]);
    let (_, log) = c.call("GET", &format!("{url}/history"), None, "").await;
    let events = log["events"].as_array().unwrap();
    assert_eq!(events.len(), 8);
    assert_eq!(events[0]["outcome"], done["outcome"]);
    assert_eq!(events[2]["command"]["note"], "Revised");
    assert_eq!(events[4]["command"]["effect"]["concentrationId"], 3);
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
