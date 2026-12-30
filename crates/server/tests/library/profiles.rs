use super::*;

const PROFILES: &str = "/api/v1/profiles";

fn example(name: &str) -> Value {
    json!({"schemaVersion":1,"kind":"enemy","emblem":"wolf","name":name,"sizeCells":2,"armorClass":13,
        "maxHp":24,"speeds":{"walk":40,"climb":0,"fly":0,"swim":0,"burrow":0},
        "modifiers":{"str":3,"dex":1,"con":1,"int":-2,"wis":0,"cha":-1},
        "abilities":[],"resistances":["fire"],"notes":"private", "aurora":"", "obsidian":""})
}

#[tokio::test]
async fn the_profile_library_requires_an_authorized_local_session() {
    let client = Client::new(None).await;
    let item = format!("{PROFILES}/{}", Uuid::new_v4());
    for (method, path) in [
        ("GET", PROFILES),
        ("POST", PROFILES),
        ("GET", item.as_str()),
        ("PUT", &item),
        ("DELETE", &item),
    ] {
        let mut req = client.request(method, path).body(Body::empty()).unwrap();
        req.headers_mut().remove("authorization");
        let res = client.router.clone().oneshot(req).await.unwrap();
        assert_eq!(res.status(), 404);
        assert_eq!(res.headers()["cache-control"], "no-store");
    }
    assert_eq!(client.call("GET", PROFILES, None, "").await.0, 503);
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn durable_profiles_reject_untrusted_data_and_stale_mutations() {
    let admin = PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("profiles_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let client = Client::new(Some(pool.clone())).await;
    let post = async |doc: Value| client.call("POST", PROFILES, None, &doc.to_string()).await;
    let (code, first) = post(example("Wolf")).await;
    assert_eq!(code, 201);
    assert_eq!(first["revision"], 1);
    assert_eq!(first["owner"], "localDm");
    let (_, copy) = post(example("Wolf")).await;
    assert_ne!(first["id"], copy["id"]);
    let mut forged = example("No");
    forged["owner"] = json!("localDm");
    assert_eq!(post(forged).await.0, 422);
    assert_eq!(client.call("POST", PROFILES, None, "{").await.0, 400);
    assert_eq!(
        client
            .call("POST", PROFILES, None, &" ".repeat(32769))
            .await
            .0,
        413
    );
    let list = client.call("GET", PROFILES, None, "").await.1;
    assert_eq!(list["items"].as_array().unwrap().len(), 2);
    assert!(!list.to_string().contains("private"));
    let item = format!("{PROFILES}/{}", first["id"].as_str().unwrap());
    let second = Client::new(Some(pool.clone())).await;
    assert_eq!(second.call("GET", &item, None, "").await.1, first);
    let one = Some(r#""1""#);
    let mut bad = example("Bad");
    bad["maxHp"] = json!(0);
    assert_eq!(
        client.call("PUT", &item, one, &bad.to_string()).await.0,
        422
    );
    assert_eq!(client.call("DELETE", &item, None, "").await.0, 428);
    let a = example("Wolf A").to_string();
    let b = example("Wolf B").to_string();
    let (x, y) = tokio::join!(
        client.call("PUT", &item, one, &a),
        second.call("PUT", &item, one, &b)
    );
    assert!(matches!((x.0, y.0), (200, 412) | (412, 200)));
    assert_eq!(client.call("DELETE", &item, one, "").await.0, 412);
    assert_eq!(client.call("GET", &item, None, "").await.1["revision"], 2);
    assert_eq!(
        client.call("DELETE", &item, Some(r#""2""#), "").await.0,
        204
    );
    assert_eq!(client.call("GET", &item, None, "").await.0, 404);
    let path = format!("{PROFILES}/{}", copy["id"].as_str().unwrap());
    assert_eq!(client.call("GET", &path, None, "").await.1, copy);
    sqlx::query("UPDATE character_profiles SET document='{}'::jsonb")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(client.call("PUT", &path, one, &a).await.0, 422);
    pool.close().await;
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn practice_uses_saved_stats_and_rejects_replays_and_foreign_targets() {
    let admin = PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("practice_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let (_, p) = c
        .call("POST", PROFILES, None, &example("Wolf").to_string())
        .await;
    let path = format!("{PROFILES}/{}", p["id"].as_str().unwrap());
    let create = format!("{path}/practice");
    let first = r#"{"expectedRevision":1}"#;
    let (code, view) = c.call("POST", &create, None, first).await;
    assert_eq!(code, 201);
    assert_eq!(view["profileId"], p["id"]);
    assert_eq!(view["profileRevision"], 1);
    assert!(!view.to_string().contains("private"));
    let a = &view["fighters"][0];
    let b = &view["fighters"][1];
    assert_ne!(a["id"], b["id"]);
    assert_eq!(a["currentHp"], 24);
    assert_eq!(b["currentHp"], 24);
    let url = format!("/api/v1/practice/{}", view["id"].as_str().unwrap());
    let hit = format!("{url}/damage");
    let one = Some(r#""1""#);
    let strike = json!({"targetId":a["id"],"amount":7}).to_string();
    for (method, target) in [("POST", &create), ("GET", &url), ("POST", &hit)] {
        let mut req = c.request(method, target).body(Body::empty()).unwrap();
        req.headers_mut().remove("authorization");
        assert_eq!(c.router.clone().oneshot(req).await.unwrap().status(), 404);
    }
    let other = Client::new(Some(pool.clone())).await;
    assert_eq!(other.call("GET", &url, None, "").await.0, 404);
    assert_eq!(c.call("POST", &hit, None, &strike).await.0, 428);
    let foreign = json!({"targetId":p["id"],"amount":1}).to_string();
    assert_eq!(c.call("POST", &hit, one, &foreign).await.0, 404);
    let forged = json!({"targetId":a["id"],"amount":1,"currentHp":0}).to_string();
    assert_eq!(c.call("POST", &hit, one, &forged).await.0, 400);
    let (x, y) = tokio::join!(
        c.call("POST", &hit, one, &strike),
        c.call("POST", &hit, one, &strike)
    );
    assert!(matches!((x.0, y.0), (200, 412) | (412, 200)));
    let (_, after) = c.call("GET", &url, None, "").await;
    assert_eq!(after["revision"], 2);
    assert_eq!(after["fighters"][0]["currentHp"], 17);
    assert_eq!(after["fighters"][1], *b);
    assert_eq!(c.call("GET", &path, None, "").await.1, p);
    let mut edited = example("Changed");
    edited["maxHp"] = json!(36);
    assert_eq!(c.call("PUT", &path, one, &edited.to_string()).await.0, 200);
    assert_eq!(c.call("POST", &create, None, first).await.0, 409);
    assert_eq!(c.call("GET", &url, None, "").await.1, after);
    let (_, next) = c
        .call("POST", &create, None, r#"{"expectedRevision":2}"#)
        .await;
    assert_eq!(next["maxHp"], 36);
    assert_eq!(c.call("GET", &url, None, "").await.0, 404);
    assert_eq!(c.call("DELETE", &path, Some(r#""2""#), "").await.0, 204);
    let next_url = format!("/api/v1/practice/{}", next["id"].as_str().unwrap());
    pool.close().await;
    assert_eq!(c.call("GET", &next_url, None, "").await.1, next);
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
