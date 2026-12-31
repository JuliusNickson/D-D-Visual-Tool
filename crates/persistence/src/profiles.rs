//! A profile belongs to the trusted local DM. Names are labels, UUIDs are identity.
use crate::templates::StoreError;
use protocol::profile::{
    parse_profile, CheckedProfile, ProfileId, ProfileOwner, ProfilePage, ProfileSummary,
    SavedProfile,
};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    revision: i32,
    doc: Option<String>,
}

const FIELDS: &str =
    "id, revision, CASE WHEN octet_length(document::text) <= 65536 THEN document::text END AS doc";

impl Row {
    fn checked(self) -> Result<SavedProfile, StoreError> {
        let json = self.doc.ok_or(StoreError::Unsupported)?;
        let doc = parse_profile(json.as_bytes()).map_err(|_| StoreError::Unsupported)?;
        Ok(SavedProfile {
            id: ProfileId(self.id),
            owner: ProfileOwner::LocalDm,
            revision: self.revision,
            document: doc.into_document(),
        })
    }
}

pub async fn list(pool: &PgPool, after: Option<ProfileId>) -> Result<ProfilePage, StoreError> {
    let rows = sqlx::query_as::<_, Row>(&format!(
        "SELECT {FIELDS} FROM character_profiles
        WHERE owner='local_dm' AND ($1::uuid IS NULL OR id > $1) ORDER BY id LIMIT 51"
    ))
    .bind(after.map(|id| id.0))
    .fetch_all(pool)
    .await?;
    let more = rows.len() > 50;
    let mut items = Vec::new();
    for row in rows.into_iter().take(50) {
        let saved = row.checked()?;
        items.push(ProfileSummary {
            id: saved.id,
            revision: saved.revision,
            name: saved.document.name,
            kind: saved.document.kind,
            emblem: saved.document.emblem,
        });
    }
    let next_cursor = items.last().filter(|_| more).map(|p| p.id);
    Ok(ProfilePage { items, next_cursor })
}

/// Keep the checked source stable until the encounter has been captured.
pub async fn capture(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: ProfileId,
) -> Result<SavedProfile, StoreError> {
    sqlx::query_as::<_, Row>(&format!(
        "SELECT {FIELDS} FROM character_profiles WHERE id=$1 AND owner='local_dm' FOR SHARE"
    ))
    .bind(id.0)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(StoreError::Missing)?
    .checked()
}

pub async fn get(pool: &PgPool, id: ProfileId) -> Result<SavedProfile, StoreError> {
    sqlx::query_as::<_, Row>(&format!(
        "SELECT {FIELDS} FROM character_profiles WHERE id=$1 AND owner='local_dm'"
    ))
    .bind(id.0)
    .fetch_optional(pool)
    .await?
    .ok_or(StoreError::Missing)?
    .checked()
}

fn encoded(input: CheckedProfile) -> Result<String, StoreError> {
    serde_json::to_string(input.document()).map_err(|_| StoreError::Unsupported)
}

pub async fn create(pool: &PgPool, input: CheckedProfile) -> Result<SavedProfile, StoreError> {
    let mut tx = pool.begin().await?;
    let saved = sqlx::query_as::<_, Row>(&format!(
        "INSERT INTO character_profiles (id,document)
        VALUES ($1,$2::jsonb) RETURNING {FIELDS}"
    ))
    .bind(Uuid::new_v4())
    .bind(encoded(input)?)
    .fetch_one(&mut *tx)
    .await?
    .checked()?;
    tx.commit().await?;
    Ok(saved)
}

async fn lock(
    pool: &PgPool,
    id: ProfileId,
    expected: i32,
) -> Result<Transaction<'_, Postgres>, StoreError> {
    let mut tx = pool.begin().await?;
    let current = sqlx::query_as::<_, Row>(&format!(
        "SELECT {FIELDS} FROM character_profiles
        WHERE id=$1 AND owner='local_dm' FOR UPDATE"
    ))
    .bind(id.0)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(StoreError::Missing)?
    .checked()?;
    if current.revision != expected {
        return Err(StoreError::Stale);
    }
    Ok(tx)
}

pub async fn update(
    pool: &PgPool,
    id: ProfileId,
    expected: i32,
    input: CheckedProfile,
) -> Result<SavedProfile, StoreError> {
    let mut tx = lock(pool, id, expected).await?;
    let saved=sqlx::query_as::<_,Row>(&format!("UPDATE character_profiles SET document=$2::jsonb,
        revision=revision+1, updated_at=clock_timestamp() WHERE id=$1 AND owner='local_dm' RETURNING {FIELDS}"))
        .bind(id.0).bind(encoded(input)?).fetch_one(&mut *tx).await?.checked()?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn delete(pool: &PgPool, id: ProfileId, expected: i32) -> Result<(), StoreError> {
    let mut tx = lock(pool, id, expected).await?;
    sqlx::query("DELETE FROM character_profiles WHERE id=$1 AND owner='local_dm'")
        .bind(id.0)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}
