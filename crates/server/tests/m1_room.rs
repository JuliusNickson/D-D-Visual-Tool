use axum::{
    body::{to_bytes, Body},
    http::Request,
};
use futures_util::{SinkExt, StreamExt};
use protocol::RoomEvent;
use serde_json::{json, Value};
use std::time::Duration;
use tokio::{
    net::{TcpListener, TcpStream},
    time::timeout,
};
use tokio_tungstenite::{connect_async, tungstenite::Message, MaybeTlsStream, WebSocketStream};
use tower::ServiceExt;
use uuid::Uuid;

type Peer = WebSocketStream<MaybeTlsStream<TcpStream>>;

async fn start() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, server::app(Default::default()))
            .await
            .unwrap();
    });
    format!("ws://{addr}/api/v1/rooms/demo/ws")
}

async fn join(url: &str) -> (Peer, Value) {
    let (mut peer, _) = connect_async(url).await.unwrap();
    let snapshot = read(&mut peer).await;
    assert_eq!(snapshot["type"], "snapshot");
    (peer, snapshot)
}

async fn read(peer: &mut Peer) -> Value {
    let message = timeout(Duration::from_secs(3), peer.next())
        .await
        .expect("timed out waiting for event")
        .unwrap()
        .unwrap();
    let event: Value = serde_json::from_str(message.to_text().unwrap()).unwrap();
    let typed: RoomEvent = serde_json::from_value(event.clone()).unwrap();
    assert_eq!(serde_json::to_value(typed).unwrap(), event);
    event
}

async fn send(peer: &mut Peer, command: &Value) {
    peer.send(Message::Text(command.to_string().into()))
        .await
        .unwrap();
}

fn step(id: u128, revision: u32, x: i32, y: i32) -> Value {
    json!({"type":"move","protocolVersion":1,"roomId":"demo","requestId":Uuid::from_u128(id),
        "expectedRevision":revision,"payload":{"entityId":Uuid::from_u128(1),"destination":{"x":x,"y":y,"z":0}}})
}

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../../shared/demo-snapshot.json")).unwrap()
}

#[tokio::test]
async fn http_map_matches_socket_fixture() {
    let response = server::app(Default::default())
        .oneshot(
            Request::get("/api/v1/maps/demo")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let bytes = to_bytes(response.into_body(), 8192).await.unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&bytes).unwrap(),
        fixture()["map"]
    );
}

#[tokio::test]
async fn two_clients_converge_after_retries_stale_commands_and_reconnect() {
    let url = start().await;
    let (mut a, initial) = join(&url).await;
    let (mut b, other) = join(&url).await;
    assert_eq!(initial, fixture());
    assert_eq!(other, initial);
    let east = step(101, 0, 10, 9);
    send(&mut a, &east).await;
    let moved = read(&mut a).await;
    assert_eq!(
        moved,
        json!({"type":"entity_moved","roomId":"demo","protocolVersion":1,
        "requestId":east["requestId"],"entityId":east["payload"]["entityId"],
        "position":east["payload"]["destination"],"revision":1})
    );
    assert_eq!(read(&mut b).await, moved);
    send(&mut a, &east).await;
    assert_eq!(read(&mut a).await, moved);
    send(&mut a, &step(101, 1, 10, 10)).await;
    assert_eq!(read(&mut a).await["code"], "request_conflict");
    send(&mut b, &step(102, 0, 10, 10)).await;
    assert_eq!(read(&mut b).await["code"], "stale_revision");
    drop(a);
    send(&mut b, &step(103, 1, 10, 10)).await;
    let next = read(&mut b).await;
    assert_eq!(next["revision"], 2);
    let (mut a, latest) = join(&url).await;
    assert_eq!(latest["revision"], 2);
    assert_eq!(
        latest["tokens"][0]["position"],
        json!({"x":10,"y":10,"z":0})
    );
    send(&mut a, &east).await;
    assert_eq!(read(&mut a).await, moved);
    send(
        &mut a,
        &json!({"type":"resync","roomId":"demo","protocolVersion":1}),
    )
    .await;
    assert_eq!(read(&mut a).await, latest);
}

#[tokio::test]
async fn rejected_commands_leave_snapshot_unchanged() {
    let url = start().await;
    let (mut peer, initial) = join(&url).await;
    let mut sentry = step(4, 0, 8, 10);
    sentry["payload"]["entityId"] = initial["tokens"][1]["entityId"].clone();
    let mut wrong_room = step(5, 0, 10, 9);
    wrong_room["roomId"] = json!("other");
    let mut wrong_version = step(6, 0, 10, 9);
    wrong_version["protocolVersion"] = json!(2);
    for (request, reason) in [
        (step(1, 0, 9, 8), "blocked"),
        (step(2, 0, 8, 9), "occupied"),
        (step(3, 0, 20, 9), "outside_map"),
        (sentry, "forbidden"),
        (wrong_room, "wrong_room"),
        (wrong_version, "version_mismatch"),
        (step(7, 0, 10, 10), "not_cardinal"),
        (json!({"type":"move"}), "invalid_message"),
    ] {
        send(&mut peer, &request).await;
        let error = read(&mut peer).await;
        assert_eq!(error["type"], "rejected");
        assert_eq!(error["requestId"], request["requestId"]);
        assert_eq!(error["code"], reason);
        assert_eq!(error["revision"], 0);
    }
    send(
        &mut peer,
        &json!({"type":"resync","roomId":"demo","protocolVersion":1}),
    )
    .await;
    assert_eq!(read(&mut peer).await, initial);
}

#[tokio::test]
async fn simultaneous_moves_commit_exactly_once() {
    let url = start().await;
    let (mut a, _) = join(&url).await;
    let (mut b, _) = join(&url).await;
    let east = step(11, 0, 10, 9);
    let south = step(12, 0, 9, 10);
    tokio::join!(send(&mut a, &east), send(&mut b, &south));
    let (first_a, first_b) = tokio::join!(read(&mut a), read(&mut b));
    let accepted = if first_a["type"] == "entity_moved" {
        &first_a
    } else {
        &first_b
    };
    assert_eq!(accepted["type"], "entity_moved");
    assert_eq!(accepted["revision"], 1);
    let (loser, first, rejected_id) = if accepted["requestId"] == east["requestId"] {
        (&mut b, &first_b, &south["requestId"])
    } else {
        (&mut a, &first_a, &east["requestId"])
    };
    // The direct rejection may arrive before or after the queued broadcast.
    let second = read(loser).await;
    let (moved, error) = if first == accepted {
        (first, &second)
    } else {
        (&second, first)
    };
    assert_eq!(moved, accepted);
    assert_eq!(error["code"], "stale_revision");
    assert_eq!(error["requestId"], *rejected_id);
    let (_, snapshot) = join(&url).await;
    assert_eq!(snapshot["revision"], 1);
    assert_eq!(snapshot["tokens"][0]["position"], accepted["position"]);
}
