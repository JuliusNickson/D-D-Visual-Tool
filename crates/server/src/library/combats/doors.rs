//! Translate doors between the fight and the map document sent to the DM.
use super::*;
use combat_core::skirmish::combat as rules;
use protocol::template::{EdgeState, MapItemId, MapTemplate};
use std::collections::HashMap;

/// Write the current states into the captured document. Returns the locked doors,
/// which the map format can only show as closed.
pub(super) fn project(doors: &[rules::Door], document: &mut MapTemplate) -> Vec<MapItemId> {
    let states: HashMap<_, _> = doors.iter().map(|d| (d.id.0, d.state)).collect();
    let mut locked = Vec::new();
    for edge in &mut document.map_data.edges {
        let Some(&state) = states.get(&edge.id.0) else {
            continue;
        };
        edge.state = match state {
            rules::DoorState::Open => EdgeState::Open,
            rules::DoorState::Closed | rules::DoorState::Locked => EdgeState::Closed,
        };
        if state == rules::DoorState::Locked {
            locked.push(edge.id);
        }
    }
    locked
}

pub(super) fn used(who: CombatantId, door: MapItemId, open: bool) -> Command {
    Command::Door(rules::DoorChange::Use {
        actor: EntityId(who.0),
        door: rules::DoorId(door.0),
        open,
    })
}

pub(super) fn ruled(door: MapItemId, state: DoorState) -> Command {
    Command::Door(rules::DoorChange::Set(
        rules::DoorId(door.0),
        match state {
            DoorState::Open => rules::DoorState::Open,
            DoorState::Closed => rules::DoorState::Closed,
            DoorState::Locked => rules::DoorState::Locked,
        },
    ))
}

pub(super) fn command(change: rules::DoorChange) -> CombatCommand {
    match change {
        rules::DoorChange::Use { actor, door, open } => CombatCommand::UseDoor {
            combatant_id: CombatantId(actor.0),
            door_id: MapItemId(door.0),
            open,
        },
        rules::DoorChange::Set(door, state) => CombatCommand::SetDoor {
            door_id: MapItemId(door.0),
            state: match state {
                rules::DoorState::Open => DoorState::Open,
                rules::DoorState::Closed => DoorState::Closed,
                rules::DoorState::Locked => DoorState::Locked,
            },
        },
    }
}
