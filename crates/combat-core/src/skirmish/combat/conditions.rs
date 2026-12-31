//! A fight accepts one command per revision, so the applying revision is a
//! stable, non-reusable condition ID within this fight, including after reload.
use super::*;

pub const MAX_CONDITIONS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConditionId(pub i32);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConditionKind {
    Grappled,
    Stunned,
    Poisoned,
    Prone,
    Burning,
    Concentrating,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Boundary {
    TargetStart,
    TargetEnd,
    SourceStart,
    SourceEnd,
    RoundStart,
}

/// Absence of a countdown means manual removal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Countdown {
    pub boundary: Boundary,
    pub remaining: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Effect {
    pub kind: ConditionKind,
    pub target: EntityId,
    pub source: Option<EntityId>,
    pub concentration: Option<ConditionId>,
    pub duration: Option<Countdown>,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Condition {
    pub id: ConditionId,
    pub effect: Effect,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConditionChange {
    Apply(Effect),
    Edit(ConditionId, Option<Countdown>, String),
    Remove(ConditionId),
}

impl Effect {
    fn overlaps(&self, other: &Self) -> bool {
        self.target == other.target
            && self.kind == other.kind
            && self.source == other.source
            && (self.kind != ConditionKind::Custom || self.note.trim() == other.note.trim())
    }

    fn ticks(
        &self,
        boundary: Boundary,
        outgoing: EntityId,
        incoming: EntityId,
        wrap: bool,
    ) -> bool {
        match boundary {
            Boundary::TargetEnd => self.target == outgoing,
            Boundary::SourceEnd => self.source == Some(outgoing),
            Boundary::RoundStart => wrap,
            Boundary::TargetStart => self.target == incoming,
            Boundary::SourceStart => self.source == Some(incoming),
        }
    }
}

fn remove_group(items: &mut Vec<Condition>, id: ConditionId) {
    items.retain(|c| c.id != id && c.effect.concentration != Some(id));
}

impl Combat {
    pub fn conditions(&self) -> &[Condition] {
        &self.conditions
    }

    pub fn immobilized(&self, id: EntityId) -> bool {
        self.conditions.iter().any(|c| {
            c.effect.target == id
                && matches!(
                    c.effect.kind,
                    ConditionKind::Grappled | ConditionKind::Stunned
                )
        })
    }

    // Validate both candidate writes and restored state. Only earlier, direct
    // concentration roots can own a link. Chains and cycles are impossible.
    pub(super) fn valid_conditions(&self, items: &[Condition], revision: i32) -> bool {
        if items.len() > MAX_CONDITIONS {
            return false;
        }
        for (i, c) in items.iter().enumerate() {
            let e = &c.effect;
            let earlier = &items[..i];
            if !(3..=revision).contains(&c.id.0)
                || earlier.last().is_some_and(|p| p.id.0 >= c.id.0)
                || earlier.iter().any(|p| e.overlaps(&p.effect))
                || self.board.index(e.target).is_err()
                || e.source.is_some_and(|id| self.board.index(id).is_err())
                || e.note.len() > 120
                || e.note.chars().any(char::is_control)
                || (e.kind == ConditionKind::Custom && e.note.trim().is_empty())
                || (e.kind == ConditionKind::Concentrating
                    && (e.source != Some(e.target) || e.concentration.is_some()))
                || e.duration.is_some_and(|d| {
                    !(1..=999).contains(&d.remaining)
                        || (matches!(d.boundary, Boundary::SourceStart | Boundary::SourceEnd)
                            && e.source.is_none())
                })
                || e.concentration.is_some_and(|root| {
                    !earlier.iter().any(|p| {
                        p.id == root
                            && p.effect.kind == ConditionKind::Concentrating
                            && Some(p.effect.target) == e.source
                    })
                })
            {
                return false;
            }
        }
        true
    }

    pub(super) fn change_condition(
        &mut self,
        change: ConditionChange,
        revision: i32,
    ) -> Result<(), CombatError> {
        let mut next = self.conditions.clone();
        match change {
            ConditionChange::Apply(effect) => {
                if effect.kind == ConditionKind::Concentrating {
                    if let Some(old) = next
                        .iter()
                        .find(|c| c.effect.kind == effect.kind && c.effect.target == effect.target)
                        .map(|c| c.id)
                    {
                        remove_group(&mut next, old);
                    }
                }
                next.push(Condition {
                    id: ConditionId(revision),
                    effect,
                });
            }
            ConditionChange::Edit(id, duration, note) => {
                let c = next
                    .iter_mut()
                    .find(|c| c.id == id)
                    .ok_or(CombatError::InvalidCondition)?;
                c.effect.duration = duration;
                c.effect.note = note;
            }
            ConditionChange::Remove(id) => remove_group(&mut next, id),
        }
        if next == self.conditions || !self.valid_conditions(&next, revision) {
            return Err(CombatError::InvalidCondition);
        }
        self.conditions = next;
        Ok(())
    }

    // End, round wrap and start belong to one atomic transition. A condition
    // subscribes to exactly one boundary, even in a one-creature fight.
    pub(super) fn tick_conditions(&mut self, outgoing: EntityId, incoming: EntityId, wrap: bool) {
        let mut expired = Vec::new();
        for c in &mut self.conditions {
            if let Some(mut d) = c.effect.duration {
                if c.effect.ticks(d.boundary, outgoing, incoming, wrap) {
                    d.remaining -= 1;
                    if d.remaining == 0 {
                        expired.push(c.id);
                    }
                    c.effect.duration = Some(d);
                }
            }
        }
        for id in expired {
            remove_group(&mut self.conditions, id);
        }
    }
}
