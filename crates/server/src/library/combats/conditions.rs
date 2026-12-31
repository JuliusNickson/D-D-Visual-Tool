//! Explicit translation keeps private combat state independent of the wire.
use super::*;
use combat_core::skirmish::combat as rules;

pub(super) fn duration(d: ConditionDuration) -> rules::Countdown {
    use rules::Boundary as B;
    use ConditionBoundary::*;
    rules::Countdown {
        remaining: d.remaining,
        boundary: match d.boundary {
            TargetStart => B::TargetStart,
            TargetEnd => B::TargetEnd,
            SourceStart => B::SourceStart,
            SourceEnd => B::SourceEnd,
            RoundStart => B::RoundStart,
        },
    }
}

fn wire_duration(d: rules::Countdown) -> ConditionDuration {
    use rules::Boundary::*;
    use ConditionBoundary as B;
    ConditionDuration {
        remaining: d.remaining,
        boundary: match d.boundary {
            TargetStart => B::TargetStart,
            TargetEnd => B::TargetEnd,
            SourceStart => B::SourceStart,
            SourceEnd => B::SourceEnd,
            RoundStart => B::RoundStart,
        },
    }
}

pub(super) fn effect(e: ConditionSpec) -> rules::Effect {
    use rules::ConditionKind as K;
    use ConditionKind::*;
    rules::Effect {
        target: EntityId(e.target_id.0),
        source: e.source_id.map(|id| EntityId(id.0)),
        duration: e.duration.map(duration),
        note: e.note,
        concentration: e.concentration_id.map(|id| rules::ConditionId(id.0)),
        kind: match e.kind {
            Grappled => K::Grappled,
            Stunned => K::Stunned,
            Poisoned => K::Poisoned,
            Prone => K::Prone,
            Burning => K::Burning,
            Concentrating => K::Concentrating,
            Custom => K::Custom,
        },
    }
}

fn wire(e: &rules::Effect) -> ConditionSpec {
    use rules::ConditionKind::*;
    use ConditionKind as K;
    ConditionSpec {
        target_id: CombatantId(e.target.0),
        source_id: e.source.map(|id| CombatantId(id.0)),
        duration: e.duration.map(wire_duration),
        note: e.note.clone(),
        concentration_id: e.concentration.map(|id| ConditionId(id.0)),
        kind: match e.kind {
            Grappled => K::Grappled,
            Stunned => K::Stunned,
            Poisoned => K::Poisoned,
            Prone => K::Prone,
            Burning => K::Burning,
            Concentrating => K::Concentrating,
            Custom => K::Custom,
        },
    }
}

pub(super) fn active(c: &rules::Condition) -> ActiveCondition {
    ActiveCondition {
        id: ConditionId(c.id.0),
        effect: wire(&c.effect),
    }
}

pub(super) fn command(change: rules::ConditionChange) -> CombatCommand {
    use rules::ConditionChange::*;
    match change {
        Apply(e) => CombatCommand::ApplyCondition { effect: wire(&e) },
        Edit(id, d, note) => CombatCommand::EditCondition {
            condition_id: ConditionId(id.0),
            duration: d.map(wire_duration),
            note,
        },
        Remove(id) => CombatCommand::RemoveCondition {
            condition_id: ConditionId(id.0),
        },
    }
}
