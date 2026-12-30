//! Metadata for the local library only. The portable document is unchanged.
use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct TemplateId(pub Uuid);

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TemplateSummary {
    pub id: TemplateId,
    pub name: String,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub revision: i32,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct TemplatePage {
    pub items: Vec<TemplateSummary>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SavedTemplate {
    pub id: TemplateId,
    pub revision: i32,
    pub created_at: String,
    pub updated_at: String,
    pub document: MapTemplate,
}

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum LibraryCode {
    InvalidRequest,
    TooLarge,
    InvalidTemplate,
    InvalidProfile,
    NotFound,
    Conflict,
    RevisionRequired,
    Unavailable,
    MethodNotAllowed,
}

#[derive(Debug, Serialize, Deserialize, TS)]
pub struct LibraryError {
    pub code: LibraryCode,
    pub message: String,
    pub issues: Vec<Issue>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct TestEncounterId(pub Uuid);

#[derive(Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateTestEncounter {
    pub expected_revision: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct EncounterSource {
    pub id: TestEncounterId,
    pub template_id: TemplateId,
    pub source_revision: i32,
}

/// The HTTP viewer is read-only. This copy owns all terrain and object state.
#[derive(Debug, Serialize, Deserialize, TS)]
pub struct TestEncounter {
    pub source: EncounterSource,
    pub document: MapTemplate,
}

impl TestEncounter {
    pub fn capture(id: TestEncounterId, saved: &SavedTemplate) -> Self {
        Self {
            source: EncounterSource {
                id,
                template_id: saved.id,
                source_revision: saved.revision,
            },
            document: saved.document.clone(),
        }
    }
}
