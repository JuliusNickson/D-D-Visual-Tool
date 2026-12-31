use super::*;

fn at(x: i32, y: i32, z: i32) -> Value {
    json!({"x":x,"y":y,"z":z})
}

#[tokio::test]
async fn targeting_requires_local_dm_and_bounded_typed_requests() {
    let c = Client::new(None).await;
    let id = Uuid::new_v4();
    let preview = format!("/api/v1/combats/{id}/targeting");
    let abilities = format!("/api/v1/combats/{id}/abilities");
    for (method, path) in [("POST", &preview), ("GET", &abilities)] {
        let mut req = c.request(method, path).body(Body::empty()).unwrap();
        req.headers_mut().remove("authorization");
        let denied = c.router.clone().oneshot(req).await.unwrap();
        assert_eq!(denied.status(), 404);
        assert_eq!(c.call("DELETE", path, None, "").await.0, 405);
    }
    assert_eq!(c.call("GET", &abilities, None, "").await.0, 503);
    let body = |aim: Value| json!({"combatantId":id,"aim":aim}).to_string();
    let tag = Some("\"1\"");
    let ball = body(json!({"kind":"sphere","origin":at(0,0,0),"radiusFt":20}));
    assert_eq!(c.call("POST", &preview, None, &ball).await.0, 428);
    assert_eq!(c.call("POST", &preview, tag, &ball).await.0, 503);
    let large = " ".repeat(1025);
    assert_eq!(c.call("POST", &preview, tag, &large).await.0, 413);
    for (aim, code) in [
        (json!({"kind":"creature","combatantId":id}), 503),
        (json!({"kind":"cube","origin":at(0,0,0),"sizeFt":200}), 503),
        (json!({"kind":"cube","origin":at(0,0,0),"sizeFt":205}), 422),
        (
            json!({"kind":"sphere","origin":at(0,0,0),"radiusFt":0}),
            422,
        ),
        (
            json!({"kind":"sphere","origin":at(0,0,0),"radiusFt":12}),
            422,
        ),
        (
            json!({"kind":"sphere","origin":at(0,0,0),"radiusFt":-5}),
            400,
        ),
        (
            json!({"kind":"sphere","origin":at(0,0,0),"radiusFt":65535}),
            422,
        ),
        (
            json!({"kind":"cone","origin":at(0,0,0),"lengthFt":15,"facing":7}),
            503,
        ),
        (
            json!({"kind":"cone","origin":at(0,0,0),"lengthFt":15,"facing":8}),
            422,
        ),
        (json!({"kind":"line","origin":at(0,0,0),"lengthFt":15}), 400),
        (
            json!({"kind":"cylinder","origin":at(0,0,0),"radiusFt":5}),
            400,
        ),
        (
            json!({"kind":"sphere","origin":at(0,0,0),"radiusFt":5,"targets":[]}),
            400,
        ),
    ] {
        let got = c.call("POST", &preview, tag, &body(aim.clone())).await.0;
        assert_eq!(got, code, "{aim}");
    }
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn targeting_previews_a_saved_fight_without_changing_it() {
    let admin = persistence::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("targeting_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let map = persistence::templates::create(&pool, protocol::template::lantern_tavern().unwrap())
        .await
        .unwrap();
    let mut profile: Value =
        serde_json::from_str(&skirmishes::profile("Mage", "player", 1, 30)).unwrap();
    let ability = |name: &str, range: u16| {
        json!({"name":name,"kind":"spell","rangeFt":range,"attackBonus":0,
            "diceCount":8,"dieSides":6,"damageBonus":0,"damageType":"fire"})
    };
    profile["abilities"] = json!([ability("Touch", 5), ability("Burst", 25)]);
    let (code, p) = c
        .call("POST", "/api/v1/profiles", None, &profile.to_string())
        .await;
    assert_eq!(code, 201);
    // The mage is by the stairs. One creature stands under the balcony and one on it.
    let member = |spot| json!({"profileId":p["id"],"profileRevision":1,"initiative":0,"at":spot});
    let body = json!({"requestId":Uuid::new_v4(),"expectedRevision":1,
        "combatants":[member(at(8,8,0)),member(at(8,3,0)),member(at(8,3,2))]});
    let create = format!("{ROOT}/{}/combats", map.id.0);
    let (code, draft) = c.call("POST", &create, None, &body.to_string()).await;
    assert_eq!(code, 201);
    let who = |n: usize| draft["combat"]["combatants"][n]["id"].clone();
    let url = format!(
        "/api/v1/combats/{}",
        draft["combat"]["id"].as_str().unwrap()
    );

    // The captured abilities survive deletion of the library profile.
    let source = format!("/api/v1/profiles/{}", p["id"].as_str().unwrap());
    assert_eq!(c.call("DELETE", &source, tag(), "").await.0, 204);
    let (code, listed) = c.call("GET", &format!("{url}/abilities"), None, "").await;
    assert_eq!(code, 200);
    assert_eq!(listed["combatants"][0]["combatantId"], who(0));
    assert_eq!(listed["combatants"][2]["abilities"], profile["abilities"]);
    assert!(!listed.to_string().contains("private"));

    let path = format!("{url}/targeting");
    let ask = async |rev: &str, ability: Value, aim: Value| {
        let mut body = json!({"combatantId":who(0),"aim":aim});
        if !ability.is_null() {
            body["ability"] = ability;
        }
        c.call("POST", &path, Some(rev), &body.to_string()).await
    };
    let burst = json!({"kind":"sphere","origin":at(8,3,0),"radiusFt":10});
    let (code, hit) = ask("\"1\"", json!(1), burst.clone()).await;
    assert_eq!(code, 200);
    assert_eq!(hit["distanceFt"], 25);
    assert_eq!(hit["inRange"], true);
    // The balcony is within 10 feet, but its floor shelters the creature above.
    assert_eq!(
        hit["targets"],
        json!([{"combatantId":who(1),"distanceFt":25,"cover":"none"}])
    );
    let cells = hit["cells"].as_array().unwrap();
    assert!(cells.contains(&at(8, 3, 0)) && !cells.contains(&at(8, 3, 2)));
    let short = ask("\"1\"", json!(0), burst.clone()).await.1;
    assert_eq!(short["inRange"], false);
    assert_eq!(short["targets"], hit["targets"]);
    assert_eq!(
        ask("\"1\"", Value::Null, burst.clone()).await.1["inRange"],
        Value::Null
    );
    let single = json!({"kind":"creature","combatantId":who(2)});
    let (code, single) = ask("\"1\"", json!(1), single).await;
    assert_eq!(code, 200);
    assert_eq!(single["targets"][0]["distanceFt"], 25);
    assert_eq!(single["cells"], json!([at(8, 3, 2)]));

    for (rev, ability, aim, code) in [
        ("\"2\"", json!(1), burst.clone(), 412),
        ("\"1\"", json!(2), burst.clone(), 422),
        (
            "\"1\"",
            Value::Null,
            json!({"kind":"sphere","origin":at(12,3,0),"radiusFt":10}),
            422,
        ),
        (
            "\"1\"",
            Value::Null,
            json!({"kind":"creature","combatantId":Uuid::new_v4()}),
            404,
        ),
    ] {
        assert_eq!(ask(rev, ability, aim.clone()).await.0, code, "{aim}");
    }
    let missing = format!("/api/v1/combats/{}/targeting", Uuid::new_v4());
    let body = json!({"combatantId":who(0),"aim":burst}).to_string();
    assert_eq!(c.call("POST", &missing, tag(), &body).await.0, 404);

    // No preview changed the fight or its log.
    let (code, after) = c.call("GET", &url, None, "").await;
    assert_eq!(code, 200);
    assert_eq!(after, draft["combat"]);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM combat_events")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}

fn tag() -> Option<&'static str> {
    Some("\"1\"")
}
