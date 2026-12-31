//! Saved combat for the local DM. Never expose the private snapshot or raw audit rows.
use crate::{
    profile::{DamageKind, ProfileId},
    skirmish::{CombatantId, CombatantView},
    template::{MapCell, MapTemplate, TemplateId},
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

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CombatOutcome {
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
    pub document: MapTemplate,
    pub combatants: Vec<CombatantView>,
    pub phase: CombatPhase,
    pub round: u32,
    pub current: Option<CombatantId>,
    pub order: Vec<CombatTurn>,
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

pub(crate) fn declarations() -> String {
    [
        CombatId::decl(),
        CombatPlacement::decl(),
        CreateCombat::decl(),
        CombatPhase::decl(),
        CombatResource::decl(),
        DamagePart::decl(),
        DownStatus::decl(),
        DamageTarget::decl(),
        CombatOutcome::decl(),
        CombatCommand::decl(),
        CombatIntent::decl(),
        CombatTurn::decl(),
        CombatView::decl(),
        CombatReceipt::decl(),
        CombatEvent::decl(),
        CombatHistory::decl(),
    ]
    .iter()
    .map(|decl| format!("export {decl}\n"))
    .collect()
}
