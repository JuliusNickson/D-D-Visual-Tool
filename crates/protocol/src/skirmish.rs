//! Several saved profiles moving on a captured map. Local DM only, without turns or HP.
use crate::{
    profile::{ProfileId, ProfileKind, TokenEmblem},
    template::{MapCell, MapTemplate, TemplateId},
    walking::WalkPoint,
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct SkirmishId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct CombatantId(pub Uuid);

/// `at` is the minimum x and y of the creature's square.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Placement {
    pub profile_id: ProfileId,
    pub profile_revision: i32,
    pub at: MapCell,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartSkirmish {
    pub expected_revision: i32,
    pub combatants: Vec<Placement>,
}

/// Combatants of the same kind are allies.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatantView {
    pub id: CombatantId,
    pub name: String,
    pub kind: ProfileKind,
    pub emblem: TokenEmblem,
    pub size_cells: u8,
    pub position: MapCell,
    pub speed_feet: u32,
    pub remaining_feet: u32,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SkirmishView {
    pub id: SkirmishId,
    pub revision: i32,
    pub template_id: TemplateId,
    pub source_revision: i32,
    pub document: MapTemplate,
    pub combatants: Vec<CombatantView>,
}

/// `passing` squares can appear inside a path but are never a destination.
#[derive(Debug, Serialize, Deserialize, TS)]
pub struct MoveRange {
    pub revision: i32,
    pub reachable: Vec<WalkPoint>,
    pub passing: Vec<WalkPoint>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct MovePreview {
    pub revision: i32,
    pub path: Vec<WalkPoint>,
}

/// The captured map never changes, so a move does not repeat it.
#[derive(Debug, Serialize, Deserialize, TS)]
pub struct MoveAccepted {
    pub revision: i32,
    pub path: Vec<WalkPoint>,
    pub combatants: Vec<CombatantView>,
}

pub(crate) fn declarations() -> String {
    [
        SkirmishId::decl(),
        CombatantId::decl(),
        Placement::decl(),
        StartSkirmish::decl(),
        CombatantView::decl(),
        SkirmishView::decl(),
        MoveRange::decl(),
        MovePreview::decl(),
        MoveAccepted::decl(),
    ]
    .iter()
    .map(|decl| format!("export {decl}\n"))
    .collect()
}
