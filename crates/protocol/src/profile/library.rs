use super::*;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct ProfileId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub enum ProfileOwner {
    LocalDm,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct SavedProfile {
    pub id: ProfileId,
    pub owner: ProfileOwner,
    pub revision: i32,
    pub document: CharacterProfile,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct ProfileSummary {
    pub id: ProfileId,
    pub revision: i32,
    pub name: String,
    pub kind: ProfileKind,
    pub emblem: TokenEmblem,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePage {
    pub items: Vec<ProfileSummary>,
    pub next_cursor: Option<ProfileId>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct PracticeId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct FighterId(pub Uuid);

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartPractice {
    pub expected_revision: i32,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PracticeDamage {
    pub target_id: FighterId,
    pub amount: u32,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct FighterView {
    pub id: FighterId,
    pub current_hp: u32,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct PracticeView {
    pub id: PracticeId,
    pub revision: i32,
    pub profile_id: ProfileId,
    pub profile_revision: i32,
    pub name: String,
    pub emblem: TokenEmblem,
    pub max_hp: u32,
    pub fighters: [FighterView; 2],
}
