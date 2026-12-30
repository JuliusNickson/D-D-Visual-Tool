//! Portable authoring documents. These never travel on the live demo socket.
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

mod library;
pub use library::*;
mod tavern;
mod validation;
pub use tavern::{lantern_tavern, tavern_typescript};
pub use validation::{parse_template, Issue, Problem, ValidatedTemplate, Warning, MAX_BYTES};

#[cfg(test)]
mod tests;

pub const SCHEMA_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
pub struct MapItemId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MapCell {
    pub x: i32,
    pub y: i32,
    pub z: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MapTemplate {
    pub schema_version: u32,
    pub name: String,
    pub map_data: MapData,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MapData {
    pub width: u32,
    pub height: u32,
    pub surfaces: Vec<Surface>,
    pub edges: Vec<MapEdge>,
    pub connections: Vec<MapConnection>,
    pub props: Vec<MapProp>,
    pub spawns: Vec<MapSpawn>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Surface {
    pub x: i32,
    pub y: i32,
    pub z: i32,
    pub asset_id: FloorAsset,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum FloorAsset {
    DungeonFloorStone,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum EdgeSide {
    PositiveX,
    NegativeX,
    PositiveY,
    NegativeY,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum EdgeKind {
    Wall,
    Door,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum EdgeState {
    Intact,
    Broken,
    Open,
    Closed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MapEdge {
    pub id: MapItemId,
    pub at: MapCell,
    pub side: EdgeSide,
    pub kind: EdgeKind,
    pub state: EdgeState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ConnectionKind {
    Stairs,
    Ramp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MapConnection {
    pub id: MapItemId,
    pub kind: ConnectionKind,
    pub lower: MapCell,
    pub upper: MapCell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum PropAsset {
    DungeonCrate,
    TablePlaceholder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MapProp {
    pub id: MapItemId,
    pub at: MapCell,
    pub asset_id: PropAsset,
    pub facing: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct MapSpawn {
    pub id: MapItemId,
    pub at: MapCell,
    pub label: String,
    pub facing: u8,
}

pub(super) fn declarations() -> String {
    let mut output = format!("export const MAP_SCHEMA_VERSION = {SCHEMA_VERSION} as const;\n");
    for decl in [
        MapItemId::decl(),
        MapCell::decl(),
        FloorAsset::decl(),
        Surface::decl(),
        EdgeSide::decl(),
        EdgeKind::decl(),
        EdgeState::decl(),
        MapEdge::decl(),
        ConnectionKind::decl(),
        MapConnection::decl(),
        PropAsset::decl(),
        MapProp::decl(),
        MapSpawn::decl(),
        MapData::decl(),
        MapTemplate::decl(),
        TemplateId::decl(),
        TemplateSummary::decl(),
        TemplatePage::decl(),
        SavedTemplate::decl(),
        TestEncounterId::decl(),
        CreateTestEncounter::decl(),
        EncounterSource::decl(),
        TestEncounter::decl(),
        Problem::decl(),
        Issue::decl(),
        LibraryCode::decl(),
        LibraryError::decl(),
    ] {
        output.push_str(&format!("export {decl}\n"));
    }
    output
}
