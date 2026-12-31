use super::{CombatError, MAX_HP};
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
