use super::*;

const PROFILES: &str = "/api/v1/profiles";
const ONE: Option<&str> = Some(r#""1""#);
const TWO: Option<&str> = Some(r#""2""#);

pub(super) fn profile(name: &str, kind: &str, size: u8, walk: u16) -> String {
    json!({"schemaVersion":1,"kind":kind,"emblem":"wolf","name":name,"sizeCells":size,"armorClass":13,
        "maxHp":24,"speeds":{"walk":walk,"climb":0,"fly":60,"swim":0,"burrow":0},
        "modifiers":{"str":3,"dex":1,"con":1,"int":-2,"wis":0,"cha":-1},
        "abilities":[],"resistances":[],"notes":"private", "aurora":"", "obsidian":""})
    .to_string()
}
fn at(x: i32, y: i32, z: i32) -> Value {
    json!({"x":x,"y":y,"z":z})
}
fn to(x: i32, y: i32, z: i32) -> String {
    json!({"destination":at(x, y, z)}).to_string()
}
fn ruling(change: &Value, reason: &str) -> String {
    json!({"change":change,"reason":reason}).to_string()
}
fn place(profile: &Value, spot: Value) -> Value {
    json!({"profileId":profile["id"],"profileRevision":1,"at":spot})
}
fn body(combatants: Value) -> String {
    json!({"expectedRevision":1,"combatants":combatants}).to_string()
}
fn cells(points: &Value) -> Vec<&Value> {
    let points = points.as_array().unwrap();
    points.iter().map(|p| &p["cell"]).collect()
}

#[tokio::test]
async fn skirmish_routes_are_guarded_and_bounded() {
    let c = Client::new(None).await;
    let id = Uuid::new_v4();
    let create = format!("{ROOT}/{id}/skirmishes");
    let read = format!("/api/v1/skirmishes/{id}");
    let creature = format!("{read}/combatants/{id}");
    let [range, preview, apply, overrule] =
        ["range", "preview", "move", "override"].map(|p| format!("{creature}/{p}"));
    for (method, path) in [
        ("POST", &create),
        ("GET", &read),
        ("GET", &range),
        ("POST", &preview),
        ("POST", &apply),
        ("POST", &overrule),
    ] {
        let mut req = c.request(method, path).body(Body::empty()).unwrap();
        req.headers_mut().remove("authorization");
        let denied = c.router.clone().oneshot(req).await.unwrap();
        assert_eq!(denied.status(), 404);
        assert_eq!(denied.headers()["cache-control"], "no-store");
        assert_eq!(c.call("DELETE", path, ONE, "").await.0, 405);
    }
    let good = json!({"profileId":id,"profileRevision":1,"at":at(0, 0, 0)});
    assert_eq!(
        c.call("POST", &create, None, &body(json!([good]))).await.0,
        503
    );
    let with = |key: &str, value: Value| {
        let mut p = good.clone();
        p[key] = value;
        body(json!([p]))
    };
    for bad in [
        "{".into(),
        body(json!([])),
        body(json!(vec![&good; 33])),
        json!({"expectedRevision":0,"combatants":[good]}).to_string(),
        json!({"expectedRevision":1,"combatants":[good],"document":{}}).to_string(),
        with("profileRevision", json!(0)),
        with("remainingFeet", json!(999)),
        with("kind", json!("player")),
        with("at", json!({"x":0.5,"y":0,"z":0})),
    ] {
        assert_eq!(c.call("POST", &create, None, &bad).await.0, 400, "{bad}");
    }
    let huge = " ".repeat(16 * 1024 + 1);
    assert_eq!(c.call("POST", &create, None, &huge).await.0, 413);
    assert_eq!(c.call("GET", &read, None, "").await.0, 404);
    assert_eq!(c.call("GET", &range, None, "").await.0, 404);
    assert_eq!(c.call("POST", &apply, None, &to(0, 0, 0)).await.0, 428);
    assert_eq!(c.call("POST", &apply, ONE, &to(0, 0, 0)).await.0, 404);
    assert_eq!(c.call("POST", &apply, ONE, &" ".repeat(1025)).await.0, 413);

    // Each request is checked before the skirmish is looked up.
    let place = json!({"kind":"place","at":at(0, 0, 0)});
    let fine = ruling(&place, "Pushed");
    assert_eq!(c.call("POST", &overrule, None, &fine).await.0, 428);
    assert_eq!(c.call("POST", &overrule, ONE, &fine).await.0, 404);
    let longest = ruling(&place, &"😀".repeat(200));
    assert_eq!(c.call("POST", &overrule, ONE, &longest).await.0, 404);
    let escaped = format!(
        r#"{{"change":{place},"reason":"{}"}}"#,
        r"\ud83d\ude00".repeat(200)
    );
    assert_eq!(c.call("POST", &overrule, ONE, &escaped).await.0, 404);
    for reason in ["", "   ", "two\nlines", &"x".repeat(201)] {
        let (status, error) = c
            .call("POST", &overrule, ONE, &ruling(&place, reason))
            .await;
        assert_eq!(status, 422, "{reason:?}");
        assert_eq!(
            error["message"],
            "Give a reason of 1–200 characters on one line."
        );
    }
    for bad in [
        json!({"change":place}),
        json!({"reason":"x"}),
        json!({"change":place,"reason":"x","revision":9}),
        json!({"change":{"kind":"place","at":at(0, 0, 0),"remainingFeet":5},"reason":"x"}),
        json!({"change":{"kind":"movement","remainingFeet":-5},"reason":"x"}),
        json!({"change":{"kind":"hp","at":at(0, 0, 0)},"reason":"x"}),
    ] {
        assert_eq!(
            c.call("POST", &overrule, ONE, &bad.to_string()).await.0,
            400,
            "{bad}"
        );
    }
    let huge = " ".repeat(4 * 1024 + 1);
    assert_eq!(c.call("POST", &overrule, ONE, &huge).await.0, 413);
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn saved_profiles_share_the_tavern_stairs_with_allies_but_not_enemies() {
    let admin = PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("skirmish_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let tavern = protocol::template::lantern_tavern().unwrap().document;
    let tavern = serde_json::to_value(tavern).unwrap();
    let map = c.call("POST", ROOT, None, &tavern.to_string()).await.1;
    let map_url = format!("{ROOT}/{}", map["id"].as_str().unwrap());
    let create = format!("{map_url}/skirmishes");
    let save = async |doc: String| c.call("POST", PROFILES, None, &doc).await.1;
    let hero = save(profile("Hero", "player", 1, 30)).await;
    let wolf = save(profile("Wolf", "enemy", 1, 40)).await;
    let ogre = save(profile("Ogre", "enemy", 2, 40)).await;
    let (foot, landing, top, balcony) = (at(8, 8, 0), at(8, 6, 1), at(8, 4, 2), at(8, 3, 2));

    // Two heroes share one profile. The second waits on the landing, the only way up.
    let roster = body(json!([
        place(&hero, foot.clone()),
        place(&hero, landing.clone()),
        place(&ogre, at(1, 7, 0)),
    ]));
    let (status, view) = c.call("POST", &create, None, &roster).await;
    assert_eq!(status, 201, "{view}");
    assert_eq!(view["revision"], 1);
    assert_eq!(view["templateId"], map["id"]);
    assert_eq!(view["sourceRevision"], 1);
    assert_eq!(view["document"], map["document"]);
    assert_eq!(view["overrides"], json!([]));
    assert!(!view.to_string().contains("private"));
    let team = view["combatants"].as_array().unwrap();
    assert_ne!(team[0]["id"], team[1]["id"]);
    assert_eq!(
        team[2],
        json!({"id":team[2]["id"],"name":"Ogre","kind":"enemy","emblem":"wolf","sizeCells":2,
            "position":at(1, 7, 0),"speedFeet":40,"remainingFeet":40,"flightSpeedFeet":60,"remainingFlightFeet":60})
    );
    let url = format!("/api/v1/skirmishes/{}", view["id"].as_str().unwrap());
    let who = |i: usize| format!("{url}/combatants/{}", team[i]["id"].as_str().unwrap());
    let (first, second, large) = (who(0), who(1), who(2));

    let range = c.call("GET", &format!("{first}/range"), None, "").await.1;
    assert_eq!(range["passing"], json!([{"cell":landing,"costFeet":10}]));
    assert!(!cells(&range["reachable"]).contains(&&landing));
    let up = to(8, 3, 2);
    let expected = json!([{"cell":foot,"costFeet":0},{"cell":landing,"costFeet":10},
        {"cell":top,"costFeet":20},{"cell":balcony,"costFeet":25}]);
    let (preview, apply) = (format!("{first}/preview"), format!("{first}/move"));
    assert_eq!(
        c.call("POST", &preview, ONE, &up).await,
        (200, json!({"revision":1,"path":expected}))
    );
    // Stopping on the ally is refused by both endpoints and spends nothing.
    for endpoint in [&preview, &apply] {
        let (status, error) = c.call("POST", endpoint, ONE, &to(8, 6, 1)).await;
        assert_eq!(status, 422);
        assert_eq!(error["message"], "Another creature is in that space.");
    }
    assert_eq!(c.call("GET", &url, None, "").await, (200, view.clone()));

    // A 2x2 creature needs every square free, and stairs are one square wide.
    let ogre_range = c.call("GET", &format!("{large}/range"), None, "").await.1;
    assert!(cells(&ogre_range["reachable"])
        .iter()
        .all(|cell| cell["z"] == 0));

    let (a, b) = tokio::join!(
        c.call("POST", &apply, ONE, &up),
        c.call("POST", &apply, ONE, &up)
    );
    let (winner, loser) = if a.0 == 200 { (a, b) } else { (b, a) };
    assert_eq!((winner.0, loser.0), (200, 412));
    let moved = winner.1;
    assert_eq!(moved["revision"], 2);
    assert_eq!(moved["path"], expected);
    assert!(moved.get("document").is_none());
    assert_eq!(moved["combatants"][0]["position"], balcony);
    assert_eq!(moved["combatants"][0]["remainingFeet"], 5);
    assert_eq!(moved["combatants"][1], team[1]);
    // One revision covers everyone.
    let follow = format!("{second}/move");
    assert_eq!(c.call("POST", &follow, ONE, &to(8, 4, 2)).await.0, 412);
    assert_eq!(c.call("POST", &follow, TWO, &up).await.0, 422);
    assert_eq!(c.call("POST", &follow, TWO, &to(8, 4, 2)).await.0, 200);
    let stranger = format!("{url}/combatants/{}/move", Uuid::new_v4());
    assert_eq!(c.call("POST", &stranger, TWO, &up).await.0, 404);

    // The DM puts the ogre on the balcony, which it could never climb to.
    let three = Some(r#""3""#);
    let overrule = format!("{large}/override");
    let before = c.call("GET", &url, None, "").await.1;
    let onto = |spot: Value| json!({"kind":"place","at":spot});
    for (revision, change, status, message) in [
        (
            TWO,
            onto(at(9, 2, 2)),
            412,
            "The skirmish changed. Refresh the current positions.",
        ),
        (
            three,
            onto(balcony.clone()),
            422,
            "Another creature is in that space.",
        ),
        (
            three,
            onto(at(1, 1, 0)),
            422,
            "The creature does not fit on the floor there.",
        ),
        (
            three,
            onto(at(1, 7, 0)),
            422,
            "That would not change anything.",
        ),
        (
            three,
            json!({"kind":"movement","remainingFeet":1001}),
            422,
            "Movement left must be 0–1000 ft.",
        ),
    ] {
        let reply = c
            .call("POST", &overrule, revision, &ruling(&change, "x"))
            .await;
        assert_eq!(
            (reply.0, &reply.1["message"]),
            (status, &json!(message)),
            "{change}"
        );
    }
    assert_eq!(c.call("GET", &url, None, "").await.1, before);
    let spot = at(9, 2, 2);
    let lift = ruling(&onto(spot.clone()), "  Lifted by a spell ");
    let (a, b) = tokio::join!(
        c.call("POST", &overrule, three, &lift),
        c.call("POST", &overrule, three, &lift)
    );
    let (winner, loser) = if a.0 == 200 { (a, b) } else { (b, a) };
    assert_eq!((winner.0, loser.0), (200, 412));
    let entry = json!({"revision":4,"combatantId":team[2]["id"],"reason":"Lifted by a spell",
        "change":{"kind":"place","from":at(1, 7, 0),"to":spot}});
    assert_eq!(winner.1["revision"], 4);
    assert_eq!(winner.1["entry"], entry);
    assert_eq!(winner.1["combatants"][2]["position"], spot);
    assert_eq!(winner.1["combatants"][2]["remainingFeet"], 40);
    assert_eq!(winner.1["combatants"][0], before["combatants"][0]);
    let refill = json!({"kind":"movement","remainingFeet":30});
    let (status, reply) = c
        .call(
            "POST",
            &format!("{first}/override"),
            Some(r#""4""#),
            &ruling(&refill, "New round"),
        )
        .await;
    assert_eq!(status, 200);
    assert_eq!(
        reply["entry"]["change"],
        json!({"kind":"movement","fromFeet":5,"toFeet":30})
    );
    assert_eq!(reply["combatants"][0]["remainingFeet"], 30);
    let log = c.call("GET", &url, None, "").await.1["overrides"].clone();
    assert_eq!(log, json!([entry, reply["entry"]]));

    // Later edits to the map or profile never reach a running skirmish.
    let before = c.call("GET", &url, None, "").await.1;
    let mut edited = tavern.clone();
    edited["name"] = json!("Changed");
    let hero_url = format!("{PROFILES}/{}", hero["id"].as_str().unwrap());
    let faster = profile("Hero", "player", 1, 60);
    assert_eq!(c.call("PUT", &hero_url, ONE, &faster).await.0, 200);
    let (status, error) = c.call("POST", &create, None, &roster).await;
    assert_eq!((status, &error["code"]), (409, &json!("conflict")));
    assert_eq!(
        c.call("PUT", &map_url, ONE, &edited.to_string()).await.0,
        200
    );
    assert_eq!(c.call("POST", &create, None, &roster).await.0, 409);
    assert_eq!(c.call("GET", &url, None, "").await.1, before);
    let other = Client::new(Some(pool.clone())).await;
    assert_eq!(other.call("GET", &url, None, "").await.0, 404);

    // The same stairs with an enemy on the landing.
    let start =
        |combatants: Value| json!({"expectedRevision":2,"combatants":combatants}).to_string();
    let mut hero_now = place(&hero, foot.clone());
    hero_now["profileRevision"] = json!(2);
    for (spots, index, problem) in [
        (json!([hero_now, place(&wolf, foot.clone())]), 1, "occupied"),
        (json!([place(&ogre, landing.clone())]), 0, "missing_surface"),
        (json!([place(&wolf, at(8, 7, 0))]), 0, "missing_surface"),
        (
            json!([place(&wolf, at(i32::MAX, 0, 0))]),
            0,
            "missing_surface",
        ),
    ] {
        let (status, error) = c.call("POST", &create, None, &start(spots)).await;
        assert_eq!(status, 422);
        assert_eq!(
            error["issues"],
            json!([{"path":format!("combatants[{index}].at"),"problem":problem}])
        );
    }
    // Failed starts keep the current skirmish.
    assert_eq!(c.call("GET", &url, None, "").await.1, before);
    let blocked = start(json!([hero_now, place(&wolf, landing.clone())]));
    let (status, next) = c.call("POST", &create, None, &blocked).await;
    assert_eq!(status, 201);
    assert_eq!(next["combatants"][0]["speedFeet"], 60);
    assert_eq!(c.call("GET", &url, None, "").await.0, 404);
    let hero_url = format!(
        "/api/v1/skirmishes/{}/combatants/{}",
        next["id"].as_str().unwrap(),
        next["combatants"][0]["id"].as_str().unwrap()
    );
    let range = c
        .call("GET", &format!("{hero_url}/range"), None, "")
        .await
        .1;
    assert_eq!(range["passing"], json!([]));
    assert!(cells(&range["reachable"]).iter().all(|cell| cell["z"] == 0));
    let blocked = c.call("POST", &format!("{hero_url}/move"), ONE, &up).await;
    assert_eq!(blocked.0, 422);

    pool.close().await;
    assert_eq!(c.call("POST", &create, None, &roster).await.0, 503);
    assert_eq!(
        c.call("GET", &format!("{hero_url}/range"), None, "")
            .await
            .1,
        range
    );
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}

#[tokio::test]
async fn special_moves_require_local_access_and_strict_versioned_intents() {
    let c = Client::new(None).await;
    let root = format!(
        "/api/v1/skirmishes/{}/combatants/{}",
        Uuid::new_v4(),
        Uuid::new_v4()
    );
    for suffix in [
        "teleport",
        "teleport/preview",
        "force",
        "force/preview",
        "flight/preview",
        "flight/move",
        "flight/range",
    ] {
        let path = format!("{root}/{suffix}");
        let get = suffix == "flight/range";
        let mut req = c
            .request(if get { "GET" } else { "POST" }, &path)
            .body(Body::empty())
            .unwrap();
        req.headers_mut().remove("authorization");
        let denied = c.router.clone().oneshot(req).await.unwrap();
        assert_eq!(denied.status(), 404);
        assert_eq!(denied.headers()["cache-control"], "no-store");
        assert_eq!(c.call("DELETE", &path, None, "").await.0, 405);
        if get {
            continue;
        }
        assert_eq!(c.call("POST", &path, None, "{}").await.0, 428);
        assert_eq!(c.call("POST", &path, ONE, &" ".repeat(1025)).await.0, 413);
        let body = if suffix.starts_with("teleport") {
            json!({"rangeFeet":30,"destination":at(1,2,0)})
        } else if suffix.starts_with("force") {
            json!({"dx":1,"dy":0,"distanceFeet":10})
        } else {
            json!({"destination":at(1,2,0)})
        };
        assert_eq!(c.call("POST", &path, ONE, &body.to_string()).await.0, 404);
        for key in [
            "remainingFeet",
            "remainingFlightFeet",
            "path",
            "preview",
            "override",
        ] {
            let mut bad = body.clone();
            bad[key] = json!(1);
            assert_eq!(c.call("POST", &path, ONE, &bad.to_string()).await.0, 400);
        }
    }
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn special_moves_use_captured_speeds_and_one_atomic_revision() {
    let admin = PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("travel_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let tavern = protocol::template::lantern_tavern().unwrap().document;
    let map = c
        .call("POST", ROOT, None, &serde_json::to_string(&tavern).unwrap())
        .await
        .1;
    let save = profile("Hawk", "player", 1, 30);
    let hero = c.call("POST", PROFILES, None, &save).await.1;
    let create = format!("{ROOT}/{}/skirmishes", map["id"].as_str().unwrap());
    let roster = body(json!([
        place(&hero, at(1, 8, 0)),
        place(&hero, at(4, 8, 0))
    ]));
    let (code, view) = c.call("POST", &create, None, &roster).await;
    assert_eq!(code, 201);
    let url = format!("/api/v1/skirmishes/{}", view["id"].as_str().unwrap());
    let who = format!(
        "{url}/combatants/{}",
        view["combatants"][0]["id"].as_str().unwrap()
    );
    let push = format!("{who}/force");
    let teleport = format!("{who}/teleport");
    let flight = format!("{who}/flight");
    let force = r#"{"dx":1,"dy":0,"distanceFeet":30}"#;
    assert_eq!(
        c.call(
            "DELETE",
            &format!("{PROFILES}/{}", hero["id"].as_str().unwrap()),
            ONE,
            ""
        )
        .await
        .0,
        204
    );
    pool.close().await;
    let (code, p) = c.call("POST", &format!("{push}/preview"), ONE, force).await;
    assert_eq!(code, 200);
    assert_eq!(
        p,
        json!({"revision":1,"result":{"path":[at(1,8,0),at(2,8,0),at(3,8,0)],"distanceFeet":10,"stoppedEarly":true}})
    );
    assert_eq!(c.call("GET", &url, None, "").await.1, view);
    let (code, m) = c.call("POST", &push, ONE, force).await;
    assert_eq!(code, 200);
    assert_eq!(m["revision"], 2);
    assert_eq!(m["result"], p["result"]);
    assert_eq!(c.call("POST", &push, TWO, force).await.0, 422);
    let jump = json!({"destination":at(8,3,2),"rangeFeet":25}).to_string();
    let preview = format!("{teleport}/preview");
    assert_eq!(c.call("POST", &preview, ONE, &jump).await.0, 412);
    let short = json!({"destination":at(8,3,2),"rangeFeet":20}).to_string();
    assert_eq!(c.call("POST", &teleport, TWO, &short).await.0, 422);
    let (code, p) = c.call("POST", &preview, TWO, &jump).await;
    assert_eq!(code, 200);
    assert_eq!(p["result"]["path"], json!([at(3, 8, 0), at(8, 3, 2)]));
    let (code, m) = c.call("POST", &teleport, TWO, &jump).await;
    assert_eq!(code, 200);
    assert_eq!(m["result"], p["result"]);
    assert_eq!(m["combatants"][0]["remainingFeet"], 30);
    assert_eq!(m["combatants"][0]["remainingFlightFeet"], 60);
    let three = Some(r#""3""#);
    let dest = to(8, 3, 0);
    let (status, r) = c.call("GET", &format!("{flight}/range"), None, "").await;
    assert_eq!(status, 200);
    assert!(cells(&r["reachable"]).contains(&&at(8, 3, 0)));
    assert!(!cells(&r["reachable"]).contains(&&at(8, 3, 1)));
    let (code, p) = c
        .call("POST", &format!("{flight}/preview"), three, &dest)
        .await;
    assert_eq!(code, 200);
    let path = p["path"].as_array().unwrap();
    assert!(path.len() > 3); // must leave the balcony before descending
    let spent = path.last().unwrap()["costFeet"].as_u64().unwrap();
    let fly = format!("{flight}/move");
    let (a, b) = tokio::join!(
        c.call("POST", &fly, three, &dest),
        c.call("POST", &fly, three, &dest)
    );
    let (accepted, stale) = if a.0 == 200 { (a, b) } else { (b, a) };
    assert_eq!((accepted.0, stale.0), (200, 412));
    assert_eq!(accepted.1["path"], p["path"]);
    let after = c.call("GET", &url, None, "").await.1;
    assert_eq!(after["revision"], 4);
    assert_eq!(after["overrides"], json!([]));
    assert_eq!(after["combatants"][0]["remainingFlightFeet"], 60 - spent);
    assert_eq!(after["combatants"][0]["remainingFeet"], 30);
    assert_eq!(after["combatants"][1], view["combatants"][1]);
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
