//! Read-only targeting for the local DM. It never locks, writes or logs a saved combat.
use super::{
    combats::{encounter, failure, rejected, unavailable},
    walks::{cell, input, position, respond},
    *,
};
use crate::combats;
use combat_core::{skirmish::targeting::Aim, EntityId};
use grid_engine::{
    surface::{Cover, Facing, Shape},
    FEET_PER_CELL,
};
use protocol::{combat::*, skirmish::CombatantId};

const MAX_SIZE_FT: u16 = 200;

fn cells(feet: u16) -> Result<u8, Error> {
    let cell = FEET_PER_CELL as u16;
    if !(cell..=MAX_SIZE_FT).contains(&feet) || !feet.is_multiple_of(cell) {
        return Err(rejected("Area sizes are 5–200 feet in steps of 5."));
    }
    u8::try_from(feet / cell).map_err(|_| Error::bad())
}

fn facing(eighths: u8) -> Result<Facing, Error> {
    Facing::new(eighths).ok_or_else(|| rejected("Choose a facing from 0 to 7."))
}

fn aim(wire: CombatAim) -> Result<Aim, Error> {
    let (origin, shape) = match wire {
        CombatAim::Creature { combatant_id } => return Ok(Aim::Creature(EntityId(combatant_id.0))),
        CombatAim::Sphere { origin, radius_ft } => (
            origin,
            Shape::Sphere {
                radius: cells(radius_ft)?,
            },
        ),
        CombatAim::Cone {
            origin,
            length_ft,
            facing: f,
        } => (
            origin,
            Shape::Cone {
                length: cells(length_ft)?,
                facing: facing(f)?,
            },
        ),
        CombatAim::Line {
            origin,
            length_ft,
            facing: f,
        } => (
            origin,
            Shape::Line {
                length: cells(length_ft)?,
                facing: facing(f)?,
            },
        ),
        CombatAim::Cube { origin, size_ft } => (
            origin,
            Shape::Cube {
                size: cells(size_ft)?,
            },
        ),
    };
    Ok(Aim::Area {
        origin: position(origin),
        shape,
    })
}

fn suggested(cover: Cover) -> SuggestedCover {
    match cover {
        Cover::None => SuggestedCover::None,
        Cover::Half => SuggestedCover::Half,
        Cover::ThreeQuarters => SuggestedCover::ThreeQuarters,
        Cover::Total => SuggestedCover::Total,
    }
}

pub(super) async fn preview(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::POST {
        return Err(Error::method());
    }
    let id = encounter(&raw)?;
    let rev = revision(req.headers())?;
    let body: TargetingRequest = input(req, 1024).await?;
    let aim = aim(body.aim)?;
    let saved = combats::load(db.as_ref().ok_or_else(unavailable)?, id)
        .await
        .map_err(failure)?;
    if saved.combat.revision() != rev {
        return Err(failure(StoreError::Stale.into()));
    }
    let actor = EntityId(body.combatant_id.0);
    let result = saved
        .combat
        .board()
        .target(actor, aim)
        .map_err(skirmishes::failure)?;
    let in_range = body
        .ability
        .map(|index| {
            saved
                .sources
                .roster
                .iter()
                .find(|m| m.id == actor)
                .and_then(|m| m.profile.document.abilities.get(usize::from(index)))
                .map(|a| result.distance_feet <= u32::from(a.range_ft))
                .ok_or_else(|| rejected("Choose one of this creature’s abilities."))
        })
        .transpose()?;
    Ok(respond(
        Status::OK,
        rev,
        TargetingPreview {
            revision: rev,
            distance_ft: result.distance_feet,
            cover: suggested(result.cover),
            in_range,
            cells: result.cells.into_iter().map(cell).collect(),
            targets: result
                .targets
                .into_iter()
                .map(|t| SuggestedTarget {
                    combatant_id: CombatantId(t.id.0),
                    distance_ft: t.distance_feet,
                    cover: suggested(t.cover),
                })
                .collect(),
        },
    ))
}

pub(super) async fn abilities(
    State(db): State<Option<PgPool>>,
    Path(raw): Path<String>,
    req: Request,
) -> Result<Response, Error> {
    if req.method() != Method::GET {
        return Err(Error::method());
    }
    let saved = combats::load(db.as_ref().ok_or_else(unavailable)?, encounter(&raw)?)
        .await
        .map_err(failure)?;
    let revision = saved.combat.revision();
    let combatants = saved
        .sources
        .roster
        .into_iter()
        .map(|m| CombatantAbilities {
            combatant_id: CombatantId(m.id.0),
            abilities: m.profile.document.abilities,
        })
        .collect();
    Ok(respond(
        Status::OK,
        revision,
        CombatAbilities {
            revision,
            combatants,
        },
    ))
}
