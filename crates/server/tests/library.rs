use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
    Router,
};
use serde_json::{json, Value};
use server::library::{routes, Editor};
use sqlx::{migrate::Migrate, postgres::PgPoolOptions, PgPool};
use tower::ServiceExt;
use uuid::Uuid;

const ROOT: &str = "/api/v1/map-templates";
const SESSION: &str = "/api/v1/editor-session";
const HOST: &str = "127.0.0.1:5173";
const ORIGIN: &str = "http://127.0.0.1:5173";

struct Client {
    router: Router,
    key: Uuid,
}
impl Client {
    async fn new(pool: Option<PgPool>) -> Self {
        let router = routes(pool, Editor::new(5173).unwrap());
        let res = router.clone().oneshot(session_request()).await.unwrap();
        assert_eq!(res.status(), 200);
        assert_eq!(res.headers()["cache-control"], "no-store");
        let bytes = to_bytes(res.into_body(), 36).await.unwrap();
        let key = Uuid::parse_str(std::str::from_utf8(&bytes).unwrap()).unwrap();
        Self { router, key }
    }
    fn request(&self, method: &str, path: &str) -> axum::http::request::Builder {
        Request::builder()
            .method(method)
            .uri(path)
            .header("host", HOST)
            .header("origin", ORIGIN)
            .header("sec-fetch-site", "same-origin")
            .header("authorization", format!("Bearer {}", self.key))
    }
    async fn call(&self, method: &str, path: &str, rev: Option<&str>, body: &str) -> (u16, Value) {
        let mut r = self
            .request(method, path)
            .header("content-type", "application/json");
        if let Some(rev) = rev {
            r = r.header("if-match", rev);
        }
        let res = self
            .router
            .clone()
            .oneshot(r.body(Body::from(body.to_owned())).unwrap())
            .await
            .unwrap();
        let (parts, body) = res.into_parts();
        let bytes = to_bytes(body, 4 * 1024 * 1024).await.unwrap();
        let value = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap()
        };
        if let Some(rev) = value.get("revision") {
            assert_eq!(parts.headers["etag"], format!(r#""{rev}""#));
        }
        (parts.status.as_u16(), value)
    }
}

fn session_request() -> Request<Body> {
    Request::post(SESSION)
        .header("host", HOST)
        .header("origin", ORIGIN)
        .header("sec-fetch-site", "same-origin")
        .body(Body::empty())
        .unwrap()
}

#[tokio::test]
async fn sessions_are_opt_in_same_origin_and_process_local() {
    assert_eq!(
        server::app(Default::default())
            .oneshot(session_request())
            .await
            .unwrap()
            .status(),
        404
    );
    let first = Client::new(None).await;
    let next = Client::new(None).await;
    let old = first.request("GET", ROOT).body(Body::empty()).unwrap();
    assert_eq!(
        next.router.clone().oneshot(old).await.unwrap().status(),
        404
    );
    let mut get = session_request();
    *get.method_mut() = axum::http::Method::GET;
    assert_eq!(
        next.router.clone().oneshot(get).await.unwrap().status(),
        404
    );
    for (name, value) in [
        ("host", "example.org"),
        ("origin", "http://127.0.0.1:5174"),
        ("sec-fetch-site", "cross-site"),
    ] {
        let mut req = session_request();
        req.headers_mut().insert(name, value.parse().unwrap());
        assert_eq!(
            next.router.clone().oneshot(req).await.unwrap().status(),
            404
        );
        let mut missing = session_request();
        missing.headers_mut().remove(name);
        assert_eq!(
            next.router.clone().oneshot(missing).await.unwrap().status(),
            404
        );
    }
}

#[tokio::test]
async fn disabled_denied_and_unavailable() {
    let client = Client::new(None).await;
    assert!(Editor::new(0).is_none());
    let request = || client.request("GET", ROOT).body(Body::empty()).unwrap();
    assert_eq!(
        server::app(Default::default())
            .oneshot(request())
            .await
            .unwrap()
            .status(),
        404
    );
    for (name, value) in [
        ("host", "attacker.invalid"),
        ("origin", "null"),
        ("origin", "http://127.0.0.1:5174"),
        ("authorization", "Bearer wrong"),
        ("sec-fetch-site", "cross-site"),
    ] {
        let mut req = request();
        req.headers_mut().insert(name, value.parse().unwrap());
        let denied = client.router.clone().oneshot(req).await.unwrap();
        assert_eq!(denied.status(), 404);
        assert_eq!(denied.headers()["cache-control"], "no-store");
    }
    for name in ["authorization", "origin"] {
        let mut req = client.request("POST", ROOT).body(Body::empty()).unwrap();
        req.headers_mut().remove(name);
        assert_eq!(
            client.router.clone().oneshot(req).await.unwrap().status(),
            404
        );
    }
    assert_eq!(client.call("GET", ROOT, None, "").await.0, 503);
}

fn board(name: &str) -> String {
    json!({"schemaVersion":1,"name":name,"mapData":{"width":3,"height":2,
        "surfaces":[{"x":0,"y":0,"z":0,"assetId":"dungeon_floor_stone"}],
        "edges":[],"connections":[],"props":[],"spawns":[]}})
    .to_string()
}

// Give each run its own schema, including its migration history.
async fn isolated(admin: &PgPool, schema: &str) -> PgPool {
    sqlx::query(&format!("CREATE SCHEMA {schema}"))
        .execute(admin)
        .await
        .unwrap();
    let setup = format!("SET search_path TO {schema}");
    PgPoolOptions::new()
        .after_connect(move |conn, _| {
            let setup = setup.clone();
            Box::pin(async move {
                sqlx::query(&setup).execute(conn).await?;
                Ok(())
            })
        })
        .connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap()
}

#[tokio::test]
#[ignore = "requires isolated development PostgreSQL and DATABASE_URL"]
async fn upgrade_crud_conflicts_and_outage() {
    let admin = PgPool::connect(&std::env::var("DATABASE_URL").unwrap())
        .await
        .unwrap();
    let schema = format!("library_{}", Uuid::new_v4().simple());
    let pool = isolated(&admin, &schema).await;
    let mut conn = pool.acquire().await.unwrap();
    conn.ensure_migrations_table().await.unwrap();
    conn.apply(persistence::MIGRATOR.iter().next().unwrap())
        .await
        .unwrap();
    drop(conn);
    let legacy = Uuid::new_v4();
    let valid = Uuid::new_v4();
    let existing: Value = serde_json::from_str(&board("Original")).unwrap();
    sqlx::query("INSERT INTO map_templates(id,name,map_data) VALUES ($1,'Original',$2::jsonb)")
        .bind(valid)
        .bind(existing["mapData"].to_string())
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO map_templates(id,name,schema_version) VALUES ($1,'legacy',2)")
        .bind(legacy)
        .execute(&pool)
        .await
        .unwrap();
    persistence::migrate(&pool).await.unwrap();
    let c = Client::new(Some(pool.clone())).await;
    let old = format!("{ROOT}/{legacy}");
    let one = Some(r#""1""#);
    let upgraded = c.call("GET", &format!("{ROOT}/{valid}"), None, "").await.1;
    assert_eq!(upgraded["document"], existing);
    assert_eq!(upgraded["revision"], 1);
    assert_eq!(
        c.call("GET", &format!("{ROOT}?cursor=bad"), None, "")
            .await
            .0,
        400
    );
    for method in ["GET", "PUT", "DELETE"] {
        assert_eq!(c.call(method, &old, one, &board("bad")).await.0, 422);
    }
    assert_eq!(
        sqlx::query_scalar::<_, i32>("SELECT revision FROM map_templates WHERE id=$1")
            .bind(legacy)
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    assert_eq!(c.call("PATCH", ROOT, None, "").await.0, 405);
    let no_json = c
        .request("POST", ROOT)
        .body(Body::from(board("test")))
        .unwrap();
    assert_eq!(
        c.router.clone().oneshot(no_json).await.unwrap().status(),
        StatusCode::UNSUPPORTED_MEDIA_TYPE
    );
    assert_eq!(c.call("POST", ROOT, None, "{").await.0, 400);
    assert_eq!(
        c.call(
            "POST",
            ROOT,
            None,
            &"x".repeat(protocol::template::MAX_BYTES + 1)
        )
        .await
        .0,
        413
    );
    let (status, created) = c.call("POST", ROOT, None, &board("First")).await;
    assert_eq!(status, 201);
    assert_eq!(created["revision"], 1);
    let path = format!("{ROOT}/{}", created["id"].as_str().unwrap());
    assert_eq!(c.call("PUT", &path, None, &board("no")).await.0, 428);
    assert_eq!(c.call("DELETE", &path, Some("*"), "").await.0, 400);
    let (status, err) = c.call("PUT", &path, one, &board(" ")).await;
    assert_eq!(status, 422);
    assert_eq!(err["issues"][0]["path"], "name");
    assert_eq!(c.call("GET", &path, None, "").await.1, created);
    let a = board("A");
    let b = board("B");
    let (first, second) =
        tokio::join!(c.call("PUT", &path, one, &a), c.call("PUT", &path, one, &b));
    let (winner, loser) = if first.0 == 200 {
        (first, second)
    } else {
        (second, first)
    };
    assert_eq!((winner.0, loser.0), (200, 412));
    assert_eq!(winner.1["revision"], 2);
    assert_eq!(c.call("DELETE", &path, one, "").await.0, 412);
    assert_eq!(c.call("GET", &path, None, "").await.1, winner.1);
    sqlx::query("INSERT INTO map_templates(id,name) SELECT gen_random_uuid(),'test' FROM generate_series(1,48)").execute(&pool).await.unwrap();
    let page = c.call("GET", ROOT, None, "").await.1;
    assert_eq!(page["items"].as_array().unwrap().len(), 50);
    assert!(!page.to_string().contains("surfaces"));
    let url = format!("{ROOT}?cursor={}", page["nextCursor"].as_str().unwrap());
    let last = c.call("GET", &url, None, "").await.1;
    assert_eq!(last["items"].as_array().unwrap().len(), 1);
    assert!(last["nextCursor"].is_null());
    assert_eq!(c.call("DELETE", &path, Some(r#""2""#), "").await.0, 204);
    assert_eq!(c.call("GET", &path, None, "").await.0, 404);
    pool.close().await;
    assert_eq!(c.call("POST", ROOT, None, &board("offline")).await.0, 503);
    sqlx::query(&format!("DROP SCHEMA {schema} CASCADE"))
        .execute(&admin)
        .await
        .unwrap();
}
