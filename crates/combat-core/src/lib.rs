//! Pure encounter logic. The M1 demo has no initiative or turn budgets.
pub mod practice;
pub mod skirmish;
pub mod walking;
use grid_engine::{Battlefield, GridBounds, GridPosition, StepError};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct EntityId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct EncounterId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Token {
    pub id: EntityId,
    pub position: GridPosition,
    pub name: &'static str,
}

/// For localhost testing, all connected browsers share one controllable token.
pub const DEMO_HERO: EntityId = EntityId(Uuid::from_u128(1));

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Encounter {
    battlefield: Battlefield,
    tokens: Vec<Token>,
    revision: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MoveError {
    Forbidden,
    StaleRevision,
    InvalidStep(StepError),
    RevisionExhausted,
}

impl Encounter {
    pub fn demo() -> Self {
        let pos = |x, y| GridPosition { x, y, z: 0 };
        Self {
            battlefield: Battlefield {
                bounds: GridBounds {
                    width: 20,
                    height: 20,
                    min_elevation: 0,
                    max_elevation: 0,
                },
                blocked: vec![pos(9, 8), pos(10, 8), pos(11, 8), pos(11, 9)],
            },
            tokens: vec![
                Token {
                    id: DEMO_HERO,
                    position: pos(9, 9),
                    name: "Scout",
                },
                Token {
                    id: EntityId(Uuid::from_u128(2)),
                    position: pos(8, 9),
                    name: "Sentry",
                },
            ],
            revision: 0,
        }
    }

    pub fn map(&self) -> &Battlefield {
        &self.battlefield
    }
    pub fn tokens(&self) -> &[Token] {
        &self.tokens
    }
    pub fn revision(&self) -> u32 {
        self.revision
    }

    pub fn move_token(
        &mut self,
        controlled: EntityId,
        target: EntityId,
        expected: u32,
        to: GridPosition,
    ) -> Result<u32, MoveError> {
        if target != controlled {
            return Err(MoveError::Forbidden);
        }
        if expected != self.revision {
            return Err(MoveError::StaleRevision);
        }
        let index = self
            .tokens
            .iter()
            .position(|t| t.id == target)
            .ok_or(MoveError::Forbidden)?;
        self.battlefield
            .check_step(
                self.tokens[index].position,
                to,
                self.tokens.iter().map(|t| t.position),
            )
            .map_err(MoveError::InvalidStep)?;
        let next = self
            .revision
            .checked_add(1)
            .ok_or(MoveError::RevisionExhausted)?;
        self.tokens[index].position = to;
        self.revision = next;
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_accepted_commands_mutate_the_room() {
        let mut room = Encounter::demo();
        let initial = room.clone();
        let to = GridPosition { x: 10, y: 9, z: 0 };
        assert_eq!(
            room.move_token(DEMO_HERO, room.tokens()[1].id, 0, to),
            Err(MoveError::Forbidden)
        );
        assert_eq!(
            room.move_token(DEMO_HERO, DEMO_HERO, 0, GridPosition { x: 9, y: 8, z: 0 }),
            Err(MoveError::InvalidStep(StepError::Blocked))
        );
        assert_eq!(room, initial);
        assert_eq!(room.move_token(DEMO_HERO, DEMO_HERO, 0, to), Ok(1));
        let moved = room.clone();
        assert_eq!(
            room.move_token(DEMO_HERO, DEMO_HERO, 0, initial.tokens()[0].position),
            Err(MoveError::StaleRevision)
        );
        assert_eq!(room, moved);
        assert_eq!(room.tokens()[0].position, to);
    }
}
