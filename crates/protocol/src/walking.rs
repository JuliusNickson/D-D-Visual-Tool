//! Local walk practice. This contract is independent of the live Scout socket.
use crate::template::MapCell;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct WalkId(pub Uuid);

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum WalkScenario {
    LanternTavern,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct StartWalk {
    pub scenario: WalkScenario,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct WalkIntent {
    pub destination: MapCell,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct WalkPoint {
    pub cell: MapCell,
    pub cost_feet: u32,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct WalkView {
    pub id: WalkId,
    pub revision: i32,
    pub scenario: WalkScenario,
    pub position: MapCell,
    pub remaining_feet: u32,
    pub reachable: Vec<WalkPoint>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct WalkPreview {
    pub id: WalkId,
    pub revision: i32,
    pub path: Vec<WalkPoint>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct WalkAccepted {
    pub view: WalkView,
    pub path: Vec<WalkPoint>,
}

pub(crate) fn declarations() -> String {
    [
        WalkId::decl(),
        WalkScenario::decl(),
        StartWalk::decl(),
        WalkIntent::decl(),
        WalkPoint::decl(),
        WalkView::decl(),
        WalkPreview::decl(),
        WalkAccepted::decl(),
    ]
    .iter()
    .map(|decl| format!("export {decl}\n"))
    .collect()
}
