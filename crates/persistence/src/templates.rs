//! Local DM library. All mutations check the stored document before replacing it.
use protocol::template::{
    parse_template, SavedTemplate, TemplateId, TemplatePage, TemplateSummary, ValidatedTemplate,
};
use sqlx::{PgPool, Row};
use uuid::Uuid;

#[derive(Debug)]
pub enum StoreError {
    Missing,
    Stale,
    Unsupported,
    Unavailable,
}

impl From<sqlx::Error> for StoreError {
    fn from(_: sqlx::Error) -> Self {
        Self::Unavailable
    }
}

const FIELDS: &str = r#"id, revision,
    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created,
    to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated,
    CASE WHEN octet_length(map_data::text) <= 4194304 THEN
      json_build_object('name',name,'schemaVersion',schema_version,'mapData',map_data)::text
    END AS doc"#;

#[derive(sqlx::FromRow)]
struct Stored {
    id: Uuid,
    revision: i32,
    created: String,
    updated: String,
    doc: Option<String>,
}

impl Stored {
    fn checked(self) -> Result<SavedTemplate, StoreError> {
        // JSONB emits extra whitespace. Apply the portable limit to compact JSON.
        let raw = self.doc.ok_or(StoreError::Unsupported)?;
        let value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|_| StoreError::Unsupported)?;
        let checked =
            parse_template(value.to_string().as_bytes()).map_err(|_| StoreError::Unsupported)?;
        Ok(SavedTemplate {
            id: TemplateId(self.id),
            revision: self.revision,
            created_at: self.created,
            updated_at: self.updated,
            document: checked.document,
        })
    }
}

pub async fn list(pool: &PgPool, after: Option<TemplateId>) -> Result<TemplatePage, StoreError> {
    let rows = sqlx::query(
        r#"SELECT id,name,revision,
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated,
        left(map_data->>'width', 10) AS width, left(map_data->>'height', 10) AS height
        FROM map_templates WHERE ($1::uuid IS NULL OR id > $1) ORDER BY id LIMIT 51"#,
    )
    .bind(after.map(|id| id.0))
    .fetch_all(pool)
    .await?;
    let mut items = Vec::new();
    for row in rows.iter().take(50) {
        let dimension = |key: &str| -> Result<Option<u32>, sqlx::Error> {
            Ok(row
                .try_get::<Option<String>, _>(key)?
                .and_then(|s| s.parse().ok()))
        };
        items.push(TemplateSummary {
            id: TemplateId(row.try_get("id")?),
            name: row.try_get("name")?,
            width: dimension("width")?,
            height: dimension("height")?,
            revision: row.try_get("revision")?,
            updated_at: row.try_get("updated")?,
        });
    }
    let next_cursor = items
        .last()
        .filter(|_| rows.len() > 50)
        .map(|s| s.id.0.simple().to_string());
    Ok(TemplatePage { items, next_cursor })
}

/// Keep the checked source stable until the encounter has been captured.
pub async fn capture(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    id: TemplateId,
) -> Result<SavedTemplate, StoreError> {
    sqlx::query_as::<_, Stored>(&format!(
        "SELECT {FIELDS} FROM map_templates WHERE id=$1 FOR SHARE"
    ))
    .bind(id.0)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(StoreError::Missing)?
    .checked()
}

pub async fn get(pool: &PgPool, id: TemplateId) -> Result<SavedTemplate, StoreError> {
    sqlx::query_as::<_, Stored>(&format!("SELECT {FIELDS} FROM map_templates WHERE id=$1"))
        .bind(id.0)
        .fetch_optional(pool)
        .await?
        .ok_or(StoreError::Missing)?
        .checked()
}

pub async fn create(pool: &PgPool, input: ValidatedTemplate) -> Result<SavedTemplate, StoreError> {
    let doc = input.document;
    let mut tx = pool.begin().await?;
    let saved = sqlx::query_as::<_, Stored>(&format!(
        "INSERT INTO map_templates(id,name,schema_version,map_data)
        VALUES ($1,$2,$3,$4::jsonb) RETURNING {FIELDS}"
    ))
    .bind(Uuid::new_v4())
    .bind(doc.name)
    .bind(doc.schema_version as i32)
    .bind(serde_json::to_string(&doc.map_data).map_err(|_| StoreError::Unsupported)?)
    .fetch_one(&mut *tx)
    .await?
    .checked()?;
    tx.commit().await?;
    Ok(saved)
}

async fn lock_current(
    pool: &PgPool,
    id: TemplateId,
    expected: i32,
) -> Result<sqlx::Transaction<'_, sqlx::Postgres>, StoreError> {
    let mut tx = pool.begin().await?;
    let current = sqlx::query_as::<_, Stored>(&format!(
        "SELECT {FIELDS} FROM map_templates WHERE id=$1 FOR UPDATE"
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
    id: TemplateId,
    expected: i32,
    input: ValidatedTemplate,
) -> Result<SavedTemplate, StoreError> {
    let mut tx = lock_current(pool, id, expected).await?;
    let doc = input.document;
    let saved = sqlx::query_as::<_, Stored>(&format!(
        "UPDATE map_templates SET name=$2, map_data=$3::jsonb,
        revision=revision+1, updated_at=clock_timestamp() WHERE id=$1 RETURNING {FIELDS}"
    ))
    .bind(id.0)
    .bind(doc.name)
    .bind(serde_json::to_string(&doc.map_data).map_err(|_| StoreError::Unsupported)?)
    .fetch_one(&mut *tx)
    .await?
    .checked()?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn delete(pool: &PgPool, id: TemplateId, expected: i32) -> Result<(), StoreError> {
    let mut tx = lock_current(pool, id, expected).await?;
    sqlx::query("DELETE FROM map_templates WHERE id=$1")
        .bind(id.0)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}
