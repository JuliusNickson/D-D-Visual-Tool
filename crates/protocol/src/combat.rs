//! Saved combat for the local DM. Never expose the private snapshot or raw audit rows.
use crate::{
    profile::{DamageKind, ProfileAbility, ProfileId},
    skirmish::{CombatantId, CombatantView},
    template::{MapCell, MapItemId, MapTemplate, TemplateId},
};
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
pub struct CombatId(pub Uuid);

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombatPlacement {
    pub profile_id: ProfileId,
    pub profile_revision: i32,
    pub at: MapCell,
    pub initiative: i32,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCombat {
    pub request_id: Uuid,
    pub expected_revision: i32,
    pub combatants: Vec<CombatPlacement>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum CombatPhase {
    Draft,
    Active,
    Paused,
    Completed,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum CombatResource {
    Action,
    BonusAction,
    Reaction,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DamagePart {
    pub damage_type: DamageKind,
    pub amount: u32,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum DownStatus {
    Pending,
    Unconscious,
    Defeated,
}

/// A locked door is closed in the map document and listed in `lockedDoors`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum DoorState {
    Open,
    Closed,
    Locked,
}

/// Fight-scoped ID. Equal to the revision that created this condition.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
pub struct ConditionId(pub i32);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum ConditionKind {
    Grappled,
    Stunned,
    Poisoned,
    Prone,
    Burning,
    Concentrating,
    Custom,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum ConditionBoundary {
    TargetStart,
    TargetEnd,
    SourceStart,
    SourceEnd,
    RoundStart,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConditionDuration {
    pub boundary: ConditionBoundary,
    pub remaining: u16,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConditionSpec {
    pub kind: ConditionKind,
    pub target_id: CombatantId,
    pub source_id: Option<CombatantId>,
    pub concentration_id: Option<ConditionId>,
    pub duration: Option<ConditionDuration>,
    pub note: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ActiveCondition {
    pub id: ConditionId,
    pub effect: ConditionSpec,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CombatOutcome {
    /// False when the creature used its free object interaction.
    DoorUsed {
        action_spent: bool,
    },
    ConditionsRemoved {
        condition_ids: Vec<ConditionId>,
    },
    Roll {
        faces: Vec<u8>,
        total: i32,
        damage: Option<u32>,
    },
    OverrideHp {
        previous_hp: u32,
        previous_temporary_hp: u32,
        current_hp: u32,
        temporary_hp: u32,
    },
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DamageTarget {
    pub combatant_id: CombatantId,
    pub damage_type: DamageKind,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CombatCommand {
    /// The current creature opens or closes a door beside it.
    UseDoor {
        combatant_id: CombatantId,
        door_id: MapItemId,
        open: bool,
    },
    /// DM ruling on any door, at no cost.
    SetDoor {
        door_id: MapItemId,
        state: DoorState,
    },
    ApplyCondition {
        effect: ConditionSpec,
    },
    EditCondition {
        condition_id: ConditionId,
        duration: Option<ConditionDuration>,
        note: String,
    },
    RemoveCondition {
        condition_id: ConditionId,
    },
    Roll {
        dice_count: u8,
        die_sides: u8,
        bonus: i16,
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        target: Option<DamageTarget>,
    },
    OverrideHp {
        combatant_id: CombatantId,
        current_hp: u32,
        temporary_hp: u32,
        reason: String,
    },

    Start {},
    Pause {},
    Resume {},
    EndCombat {},
    EndTurn {
        combatant_id: CombatantId,
    },
    Spend {
        combatant_id: CombatantId,
        resource: CombatResource,
    },
    TypedDamage {
        combatant_id: CombatantId,
        parts: Vec<DamagePart>,
    },
    Adjudicate {
        combatant_id: CombatantId,
        status: DownStatus,
    },
    Damage {
        combatant_id: CombatantId,
        amount: u32,
    },
    Heal {
        combatant_id: CombatantId,
        amount: u32,
    },
    SetTemporaryHp {
        combatant_id: CombatantId,
        amount: u32,
    },
    Walk {
        combatant_id: CombatantId,
        destination: MapCell,
    },
    Fly {
        combatant_id: CombatantId,
        destination: MapCell,
    },
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CombatIntent {
    pub request_id: Uuid,
    pub command: CombatCommand,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatTurn {
    pub combatant_id: CombatantId,
    pub initiative: i32,
    pub action: bool,
    pub bonus_action: bool,
    pub reaction: bool,
    /// One free object interaction each turn.
    pub interaction: bool,
    pub current_hp: u32,
    pub maximum_hp: u32,
    pub temporary_hp: u32,
    pub down_status: Option<DownStatus>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatView {
    pub id: CombatId,
    pub revision: i32,
    pub template_id: TemplateId,
    pub source_revision: i32,
    /// The captured map with the current door states.
    pub document: MapTemplate,
    pub locked_doors: Vec<MapItemId>,
    pub combatants: Vec<CombatantView>,
    pub phase: CombatPhase,
    pub round: u32,
    pub current: Option<CombatantId>,
    pub order: Vec<CombatTurn>,
    pub conditions: Vec<ActiveCondition>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatReceipt {
    pub revision: i32,
    pub accepted_revision: i32,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub outcome: Option<CombatOutcome>,
    pub combat: CombatView,
}

/// One accepted change. Creation has no command.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatEvent {
    pub revision: i32,
    // UTC, to the second.
    pub at: String,
    pub command: Option<CombatCommand>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub outcome: Option<CombatOutcome>,
}

/// DM only. Contains correction reasons. Newest first, ending at revision 1.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatHistory {
    pub revision: i32,
    pub events: Vec<CombatEvent>,
}

/// Sizes are 5–200 feet in steps of 5. `facing` counts 45-degree steps from +y toward +x, 0–7.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CombatAim {
    Creature {
        combatant_id: CombatantId,
    },
    Sphere {
        origin: MapCell,
        radius_ft: u16,
    },
    Cone {
        origin: MapCell,
        length_ft: u16,
        facing: u8,
    },
    Line {
        origin: MapCell,
        length_ft: u16,
        facing: u8,
    },
    Cube {
        origin: MapCell,
        size_ft: u16,
    },
}

/// Read only. Supply an ability index from [`CombatAbilities`] to check its range.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TargetingRequest {
    pub combatant_id: CombatantId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub ability: Option<u8>,
    pub aim: CombatAim,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum SuggestedCover {
    None,
    Half,
    ThreeQuarters,
    Total,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SuggestedTarget {
    pub combatant_id: CombatantId,
    /// From the acting creature.
    pub distance_ft: u32,
    /// From the acting creature, or from the origin of an area.
    pub cover: SuggestedCover,
}

/// Suggestions for the DM. `distanceFt`, `cover` and `inRange` describe the aimed point.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TargetingPreview {
    pub revision: i32,
    pub distance_ft: u32,
    pub cover: SuggestedCover,
    pub in_range: Option<bool>,
    pub cells: Vec<MapCell>,
    pub targets: Vec<SuggestedTarget>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatantAbilities {
    pub combatant_id: CombatantId,
    pub abilities: Vec<ProfileAbility>,
}

/// DM only. The abilities captured when the fight was created, in roster order.
#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct CombatAbilities {
    pub revision: i32,
    pub combatants: Vec<CombatantAbilities>,
}

pub(crate) fn declarations() -> String {
    [
        CombatId::decl(),
        CombatPlacement::decl(),
        CreateCombat::decl(),
        CombatPhase::decl(),
        CombatResource::decl(),
        DamagePart::decl(),
        DownStatus::decl(),
        DoorState::decl(),
        DamageTarget::decl(),
        ConditionId::decl(),
        ConditionKind::decl(),
        ConditionBoundary::decl(),
        ConditionDuration::decl(),
        ConditionSpec::decl(),
        ActiveCondition::decl(),
        CombatOutcome::decl(),
        CombatCommand::decl(),
        CombatIntent::decl(),
        CombatTurn::decl(),
        CombatView::decl(),
        CombatReceipt::decl(),
        CombatEvent::decl(),
        CombatHistory::decl(),
        CombatAim::decl(),
        TargetingRequest::decl(),
        SuggestedCover::decl(),
        SuggestedTarget::decl(),
        TargetingPreview::decl(),
        CombatantAbilities::decl(),
        CombatAbilities::decl(),
    ]
    .iter()
    .map(|decl| format!("export {decl}\n"))
    .collect()
}
