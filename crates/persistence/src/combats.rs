//! Private local-DM storage. Only the mutable part of the snapshot changes.
use crate::templates::StoreError;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

#[derive(Clone, sqlx::FromRow)]
pub struct Stored {
    pub revision: i32,
    pub sources: String,
    pub state: String,
}

const SELECT: &str = "SELECT revision,sources::text,state::text FROM saved_combats
    WHERE id=$1 AND owner='local_dm' AND schema_version=1";

pub async fn get(pool: &PgPool, id: Uuid) -> Result<Stored, StoreError> {
    sqlx::query_as(SELECT)
        .bind(id)
        .fetch_optional(pool)
        .await?
        .ok_or(StoreError::Missing)
}

pub async fn lock(tx: &mut Transaction<'_, Postgres>, id: Uuid) -> Result<Stored, StoreError> {
    sqlx::query_as(&format!("{SELECT} FOR UPDATE"))
        .bind(id)
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(StoreError::Missing)
}

/// Check after taking the row lock so a racing retry sees the first commit.
pub async fn accepted(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    request: Uuid,
) -> Result<Option<(i32, String)>, StoreError> {
    Ok(sqlx::query_as(
        "SELECT revision,payload::text FROM combat_events WHERE combat_id=$1 AND request_id=$2",
    )
    .bind(id)
    .bind(request)
    .fetch_optional(&mut **tx)
    .await?)
}

#[derive(sqlx::FromRow)]
pub struct Event {
    /// Combat revision when the page was read.
    pub latest: i32,
    pub revision: i32,
    pub at: String,
    pub payload: String,
}

/// Newest first, below `before`. One statement keeps the page and latest revision consistent.
/// Every combat keeps its creation event, so with `before` above 1 no rows means no combat.
pub async fn history(
    pool: &PgPool,
    id: Uuid,
    before: i32,
    limit: i64,
) -> Result<Vec<Event>, StoreError> {
    let events: Vec<Event> = sqlx::query_as(
        r#"SELECT c.revision AS latest, e.revision, e.payload::text AS payload,
            to_char(e.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at
         FROM saved_combats c JOIN combat_events e ON e.combat_id=c.id
         WHERE c.id=$1 AND c.owner='local_dm' AND c.schema_version=1
            AND e.actor='local_dm' AND e.revision<$2
         ORDER BY e.revision DESC LIMIT $3"#,
    )
    .bind(id)
    .bind(before)
    .bind(limit)
    .fetch_all(pool)
    .await?;
    if events.is_empty() {
        return Err(StoreError::Missing);
    }
    Ok(events)
}

pub async fn created(
    tx: &mut Transaction<'_, Postgres>,
    request: Uuid,
) -> Result<Option<Uuid>, StoreError> {
    Ok(sqlx::query_scalar("SELECT combat_id FROM combat_events WHERE actor='local_dm' AND revision=1 AND request_id=$1")
        .bind(request)
        .fetch_optional(&mut **tx)
        .await?)
}

pub struct Write {
    pub id: Uuid,
    pub request: Uuid,
    pub state: String,
    pub event: String,
}

impl Write {
    pub async fn create(
        self,
        mut tx: Transaction<'_, Postgres>,
        sources: String,
    ) -> Result<Uuid, StoreError> {
        sqlx::query(
            "INSERT INTO saved_combats(id,revision,sources,state) VALUES ($1,1,$2::jsonb,$3::jsonb)"
        )
        .bind(self.id)
        .bind(sources)
        .bind(&self.state)
        .execute(&mut *tx)
        .await?;
        if !self.append(&mut tx, 1).await? {
            // A racing creation won. Discard our draft and return the winner.
            let id = created(&mut tx, self.request)
                .await?
                .ok_or(StoreError::Unavailable)?;
            tx.rollback().await?;
            return Ok(id);
        }
        tx.commit().await?;
        Ok(self.id)
    }

    pub async fn advance(
        self,
        mut tx: Transaction<'_, Postgres>,
        expected: i32,
    ) -> Result<(), StoreError> {
        let revision = sqlx::query_scalar(
            "UPDATE saved_combats SET revision=revision+1,state=$3::jsonb
             WHERE id=$1 AND owner='local_dm' AND schema_version=1 AND revision=$2 RETURNING revision"
        )
        .bind(self.id)
        .bind(expected)
        .bind(&self.state)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(StoreError::Stale)?;
        if !self.append(&mut tx, revision).await? {
            return Err(StoreError::Stale);
        }
        tx.commit().await?;
        Ok(())
    }

    async fn append(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        revision: i32,
    ) -> Result<bool, StoreError> {
        let result = sqlx::query(
            "INSERT INTO combat_events(combat_id,revision,request_id,payload)
             VALUES ($1,$2,$3,$4::jsonb)
             ON CONFLICT (actor,request_id) WHERE revision=1 DO NOTHING",
        )
        .bind(self.id)
        .bind(revision)
        .bind(self.request)
        .bind(&self.event)
        .execute(&mut **tx)
        .await?;
        Ok(result.rows_affected() == 1)
    }
}
