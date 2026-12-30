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
