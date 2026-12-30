//! Deterministic HP isolation exercise. Damage is a final, DM-adjudicated amount.
use crate::EntityId;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Fighter {
    pub id: EntityId,
    pub current_hp: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Practice {
    fighters: [Fighter; 2],
    revision: i32,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PracticeError {
    InvalidStart,
    InvalidAmount,
    Stale,
    UnknownTarget,
    Depleted,
}

impl Practice {
    pub fn start(ids: [EntityId; 2], max_hp: u32) -> Result<Self, PracticeError> {
        if ids[0] == ids[1] || max_hp == 0 {
            return Err(PracticeError::InvalidStart);
        }
        Ok(Self {
            fighters: ids.map(|id| Fighter {
                id,
                current_hp: max_hp,
            }),
            revision: 1,
        })
    }
    pub fn fighters(&self) -> [Fighter; 2] {
        self.fighters
    }
    pub fn revision(&self) -> i32 {
        self.revision
    }
    pub fn damage(
        &mut self,
        expected: i32,
        target: EntityId,
        amount: u32,
    ) -> Result<(), PracticeError> {
        if expected != self.revision {
            return Err(PracticeError::Stale);
        }
        if !(1..=99999).contains(&amount) {
            return Err(PracticeError::InvalidAmount);
        }
        let fighter = self
            .fighters
            .iter_mut()
            .find(|f| f.id == target)
            .ok_or(PracticeError::UnknownTarget)?;
        if fighter.current_hp == 0 {
            return Err(PracticeError::Depleted);
        }
        let next = self.revision.checked_add(1).ok_or(PracticeError::Stale)?;
        fighter.current_hp = fighter.current_hp.saturating_sub(amount);
        self.revision = next;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;
    const A: EntityId = EntityId(Uuid::from_u128(10));
    const B: EntityId = EntityId(Uuid::from_u128(11));

    #[test]
    fn instances_have_distinct_identity_and_independent_health() {
        assert!(Practice::start([A, A], 24).is_err());
        assert!(Practice::start([A, B], 0).is_err());
        let mut p = Practice::start([A, B], 24).unwrap();
        p.damage(1, A, 7).unwrap();
        assert_eq!(p.fighters().map(|f| f.current_hp), [17, 24]);
        p.damage(2, B, 99).unwrap();
        assert_eq!(p.fighters().map(|f| f.current_hp), [17, 0]);
        assert_eq!(p.damage(3, B, 1), Err(PracticeError::Depleted));
        assert_eq!(p.revision(), 3);
    }

    #[test]
    fn invalid_damage_and_replays_do_not_mutate() {
        let mut p = Practice::start([A, B], 12).unwrap();
        p.damage(1, B, 2).unwrap();
        assert_eq!(p.damage(1, B, 2), Err(PracticeError::Stale));
        assert_eq!(
            p.damage(2, EntityId(Uuid::nil()), 1),
            Err(PracticeError::UnknownTarget)
        );
        for amount in [0, 100000, u32::MAX] {
            assert_eq!(p.damage(2, A, amount), Err(PracticeError::InvalidAmount));
        }
        assert_eq!(p.fighters().map(|f| f.current_hp), [12, 10]);
        assert_eq!(p.revision(), 2);
    }
}
