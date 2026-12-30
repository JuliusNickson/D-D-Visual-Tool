use super::*;

const WALKS: &str = "/api/v1/walks";
const TAVERN: &str = r#"{"scenario":"lantern_tavern"}"#;
const TARGET: &str = r#"{"destination":{"x":8,"y":3,"z":2}}"#;
const INITIAL: Option<&str> = Some(r#""1""#);

async fn start(c: &Client) -> (String, Value) {
    let (status, view) = c.call("POST", WALKS, None, TAVERN).await;
    assert_eq!(status, 201);
    let id = Uuid::parse_str(view["id"].as_str().unwrap()).unwrap();
    (format!("{WALKS}/{id}"), view)
}

#[tokio::test]
async fn tavern_walk_previews_both_flights_then_spends_exactly_the_confirmed_path() {
    let c = Client::new(None).await;
    let (url, view) = start(&c).await;
    let preview = format!("{url}/preview");
    let apply = format!("{url}/move");
    assert_eq!(view["revision"], 1);
    assert_eq!(view["remainingFeet"], 30);
    assert_eq!(view["scenario"], "lantern_tavern");
    assert_eq!(view["position"], json!({"x":8,"y":8,"z":0}));
    let expected = json!([
        {"cell":{"x":8,"y":8,"z":0},"costFeet":0},
        {"cell":{"x":8,"y":6,"z":1},"costFeet":10},
        {"cell":{"x":8,"y":4,"z":2},"costFeet":20},
        {"cell":{"x":8,"y":3,"z":2},"costFeet":25}
    ]);
    let reachable = view["reachable"].as_array().unwrap();
    assert!(reachable.contains(&expected[3]));
    // Ground at exactly the same x/y requires walking around the reserved run.
    assert!(reachable.contains(&json!({"cell":{"x":8,"y":3,"z":0},"costFeet":30})));
    assert!(reachable.contains(&json!({"cell":{"x":7,"y":9,"z":0},"costFeet":5})));
    assert!(!reachable.iter().any(|p| p["cell"] == view["position"]));
    let (status, proposal) = c.call("POST", &preview, INITIAL, TARGET).await;
    assert_eq!(status, 200);
    assert_eq!(
        proposal,
        json!({"id":view["id"],"revision":1,"path":expected})
    );
    assert_eq!(c.call("GET", &url, None, "").await, (200, view));
    let (status, reply) = c.call("POST", &apply, INITIAL, TARGET).await;
    assert_eq!(status, 200);
    assert_eq!(reply["path"], expected);
    let after = &reply["view"];
    assert_eq!(after["revision"], 2);
    assert_eq!(after["position"], expected[3]["cell"]);
    assert_eq!(after["remainingFeet"], 5);
    for endpoint in [&preview, &apply] {
        assert_eq!(c.call("POST", endpoint, INITIAL, TARGET).await.0, 412);
        // Returning to the ground at identical x/y requires more than the last 5 feet.
        let ground = r#"{"destination":{"x":8,"y":3,"z":0}}"#;
        assert_eq!(
            c.call("POST", endpoint, Some(r#""2""#), ground).await.0,
            422
        );
    }
    assert_eq!(c.call("GET", &url, None, "").await.1, *after);
    let last = r#"{"destination":{"x":9,"y":3,"z":2}}"#;
    let (status, reply) = c.call("POST", &apply, Some(r#""2""#), last).await;
    assert_eq!(status, 200);
    assert_eq!(reply["view"]["remainingFeet"], 0);
    assert_eq!(reply["view"]["reachable"], json!([]));
    assert_eq!(c.call("POST", &apply, Some(r#""3""#), TARGET).await.0, 422);
    assert_eq!(c.call("GET", &url, None, "").await.1, reply["view"]);
}

#[tokio::test]
async fn walk_intents_are_guarded_bounded_and_cannot_supply_cost_or_path() {
    let c = Client::new(None).await;
    let (url, view) = start(&c).await;
    let apply = format!("{url}/move");
    let mut req = c.request("POST", &apply).body(Body::from(TARGET)).unwrap();
    req.headers_mut().remove("authorization");
    assert_eq!(c.router.clone().oneshot(req).await.unwrap().status(), 404);
    assert_eq!(
        c.call(
            "POST",
            WALKS,
            None,
            r#"{"scenario":"lantern_tavern","remainingFeet":999}"#
        )
        .await
        .0,
        400
    );
    assert_eq!(c.call("POST", &apply, None, TARGET).await.0, 428);
    assert_eq!(
        c.call("POST", &apply, INITIAL, &" ".repeat(1025)).await.0,
        413
    );
    assert_eq!(c.call("GET", &apply, None, "").await.0, 405);
    for invalid in [
        r#"{"destination":{"x":8,"y":3,"z":2},"costFeet":0}"#,
        r#"{"destination":{"x":8,"y":3,"z":2},"path":[]}"#,
        r#"{"destination":{"x":8,"y":3,"z":2,"secret":true}}"#,
        r#"{"destination":{"x":8.5,"y":3,"z":2}}"#,
    ] {
        assert_eq!(c.call("POST", &apply, INITIAL, invalid).await.0, 400);
    }
    for pt in [[8, 8, 0], [8, 7, 0], [6, 3, 0], [i32::MAX, i32::MIN, 0]] {
        let [x, y, z] = pt;
        let intent = json!({"destination":{"x":x,"y":y,"z":z}}).to_string();
        assert_eq!(c.call("POST", &apply, INITIAL, &intent).await.0, 422);
    }
    assert_eq!(c.call("GET", &url, None, "").await, (200, view));
    let (new_url, _) = start(&c).await;
    assert_ne!(new_url, url);
    assert_eq!(c.call("POST", &apply, INITIAL, TARGET).await.0, 404);
    assert_eq!(
        c.call("GET", &new_url, None, "").await.1["remainingFeet"],
        30
    );
}

#[tokio::test]
async fn two_simultaneous_walks_against_one_revision_spend_once() {
    let c = Client::new(None).await;
    let (url, _) = start(&c).await;
    let apply = format!("{url}/move");
    let (a, b) = tokio::join!(
        c.call("POST", &apply, INITIAL, TARGET),
        c.call("POST", &apply, INITIAL, TARGET)
    );
    let mut codes = [a.0, b.0];
    codes.sort();
    assert_eq!(codes, [200, 412]);
    let (_, state) = c.call("GET", &url, None, "").await;
    assert_eq!(state["revision"], 2);
    assert_eq!(state["remainingFeet"], 5);
}
