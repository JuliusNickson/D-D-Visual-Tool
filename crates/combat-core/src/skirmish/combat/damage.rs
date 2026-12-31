use super::{Combat, CombatError, Phase, SkirmishError, MAX_HP};
use crate::EntityId;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum DamageKind {
    Acid,
    Bludgeoning,
    Cold,
    Fire,
    Force,
    Lightning,
    Necrotic,
    Piercing,
    Poison,
    Psychic,
    Radiant,
    Slashing,
    Thunder,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DamageComponent {
    pub kind: DamageKind,
    pub amount: u32,
}

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Defenses {
    pub resistances: BTreeSet<DamageKind>,
    pub vulnerabilities: BTreeSet<DamageKind>,
    pub immunities: BTreeSet<DamageKind>,
}

pub const MAX_DAMAGE_COMPONENTS: usize = 32;

impl Defenses {
    pub(super) fn resolve(&self, components: &[DamageComponent]) -> Result<u32, CombatError> {
        if !(1..=MAX_DAMAGE_COMPONENTS).contains(&components.len()) {
            return Err(CombatError::InvalidAmount);
        }
        // Even if every component doubles, 32 * 99,999 * 2 fits in u32.
        let mut totals = BTreeMap::new();
        for component in components {
            if !(1..=MAX_HP).contains(&component.amount) {
                return Err(CombatError::InvalidAmount);
            }
            *totals.entry(component.kind).or_insert(0u32) += component.amount;
        }

        let mut damage = 0;
        for (kind, mut amount) in totals {
            if self.immunities.contains(&kind) {
                continue;
            }
            if self.resistances.contains(&kind) {
                amount /= 2;
            }
            if self.vulnerabilities.contains(&kind) {
                amount *= 2;
            }
            damage += amount;
        }
        Ok(damage)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Dice {
    pub count: u8,
    pub sides: u8,
    pub bonus: i16,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Roll {
    pub faces: Vec<u8>,
    pub total: i32,
    pub damage: Option<u32>,
}

impl Combat {
    /// A zero-damage roll still consumes a revision so retries cannot fish for a better result.
    pub fn roll(
        &mut self,
        expected: i32,
        dice: Dice,
        target: Option<(EntityId, DamageKind)>,
        mut draw: impl FnMut(u8) -> u8,
    ) -> Result<Roll, CombatError> {
        if expected != self.revision() {
            return Err(SkirmishError::Stale.into());
        }
        if self.phase != Phase::Active {
            return Err(CombatError::WrongPhase);
        }
        let revision = self.board.next_revision()?;
        if !(1..=100).contains(&dice.count)
            || !matches!(dice.sides, 4 | 6 | 8 | 10 | 12 | 20 | 100)
            || !(-100..=100).contains(&dice.bonus)
        {
            return Err(CombatError::InvalidDice);
        }
        let target = target
            .map(|(id, kind)| {
                self.order
                    .iter_mut()
                    .find(|t| t.id == id)
                    .map(|t| (t, kind))
                    .ok_or(SkirmishError::UnknownCombatant)
            })
            .transpose()?;
        let mut faces = Vec::with_capacity(dice.count.into());
        let mut total = i32::from(dice.bonus);
        for _ in 0..dice.count {
            let face = draw(dice.sides);
            if !(1..=dice.sides).contains(&face) {
                return Err(CombatError::InvalidDice);
            }
            faces.push(face);
            total += i32::from(face);
        }
        let damage = if let Some((turn, kind)) = target {
            let amount = if total <= 0 {
                0
            } else {
                turn.defenses.resolve(&[DamageComponent {
                    kind,
                    amount: total as u32,
                }])?
            };
            turn.hp = turn.hp.damaged(amount);
            Some(amount)
        } else {
            None
        };
        self.board.revision = revision;
        Ok(Roll {
            faces,
            total,
            damage,
        })
    }
}
