//! Allowlisted player/spectator projection, not a network endpoint.
use crate::{
    combat::{CombatId, CombatPhase},
    profile::{ProfileKind, TokenEmblem},
    skirmish::CombatantId,
    template::{MapCell, MapConnection, MapEdge, MapProp, Surface},
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum AudienceRole {
    Player,
    Spectator,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VisibleCombatant {
    pub id: CombatantId,
    pub name: String,
    pub kind: ProfileKind,
    pub emblem: TokenEmblem,
    pub size_cells: u8,
    pub position: MapCell,
    pub controlled: bool,
}

/// Only a player's own visible combatants get exact resources.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OwnedCombatant {
    pub id: CombatantId,
    pub current_hp: u32,
    pub maximum_hp: u32,
    pub temporary_hp: u32,
    pub remaining_feet: u32,
    pub remaining_flight_feet: u32,
    pub action: bool,
    pub bonus_action: bool,
    pub reaction: bool,
    pub interaction: bool,
}

/// Sparse view, deliberately not a portable authoring document.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VisibleBattlefield {
    pub width: u32,
    pub height: u32,
    pub surfaces: Vec<Surface>,
    pub edges: Vec<MapEdge>,
    pub connections: Vec<MapConnection>,
    pub props: Vec<MapProp>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AudienceCombatView {
    pub id: CombatId,
    pub role: AudienceRole,
    pub battlefield: VisibleBattlefield,
    pub combatants: Vec<VisibleCombatant>,
    pub owned: Vec<OwnedCombatant>,
    pub phase: CombatPhase,
    pub round: u32,
    pub current: Option<CombatantId>,
    pub order: Vec<CombatantId>,
}

pub(crate) fn declarations() -> String {
    [
        AudienceRole::decl(),
        VisibleCombatant::decl(),
        OwnedCombatant::decl(),
        VisibleBattlefield::decl(),
        AudienceCombatView::decl(),
    ]
    .iter()
    .map(|decl| format!("export {decl}\n"))
    .collect()
}
