//! Translate broken objects and collapsed floors between the fight and the DM's map document.
use super::*;
use combat_core::skirmish::combat as rules;
use protocol::template::{EdgeKind, EdgeSide, EdgeState, MapEdge, MapTemplate};
use std::collections::{HashMap, HashSet};

/// Remove what the fight destroyed, so the document stays a valid map that matches the rules.
pub(super) fn project(combat: &rules::Combat, document: &mut MapTemplate) -> CombatTerrain {
    let map = &mut document.map_data;
    let states: HashMap<_, _> = combat.objects().iter().map(|o| (o.id.0, o.state)).collect();
    let gone = |id: MapItemId| {
        states
            .get(&id.0)
            .is_some_and(|s| !matches!(s, rules::ObjectState::Standing(_)))
    };
    let lost = combat.collapsed();
    map.surfaces.retain(|s| {
        !lost.contains(&position(MapCell {
            x: s.x,
            y: s.y,
            z: s.z,
        }))
    });
    map.spawns.retain(|s| !lost.contains(&position(s.at)));
    let floors: HashSet<_> = map.surfaces.iter().map(|s| (s.x, s.y, s.z)).collect();
    let mut broken_edges = Vec::new();
    map.edges.retain_mut(|edge| {
        let broken = gone(edge.id);
        let held = floors.contains(&(edge.at.x, edge.at.y, edge.at.z));
        let other = across(edge);
        if (broken && edge.kind == EdgeKind::Door)
            || !(held || floors.contains(&(other.at.x, other.at.y, other.at.z)))
        {
            broken_edges.push(edge.clone());
            return false;
        }
        // The map format needs a floor under every edge. Name this one from the side that is left.
        if !held {
            *edge = other;
        }
        if broken {
            edge.state = EdgeState::Broken;
        }
        true
    });
    let mut broken_props = Vec::new();
    map.props.retain(|prop| {
        let gone = gone(prop.id);
        if gone {
            broken_props.push(prop.clone());
        }
        !gone
    });
    let links: Vec<_> = combat
        .break_triggers()
        .map(|(id, cells)| BreakTrigger {
            object_id: MapItemId(id.0),
            cells: cells.into_iter().map(cell).collect(),
        })
        .collect();
    CombatTerrain {
        break_triggers: (!links.is_empty()).then_some(links),
        object_hp: combat
            .objects()
            .iter()
            .filter_map(|o| match o.state {
                rules::ObjectState::Standing(Some(hp)) => Some(ObjectHp {
                    object_id: MapItemId(o.id.0),
                    current_hp: hp.current,
                    maximum_hp: hp.maximum,
                }),
                _ => None,
            })
            .collect(),
        broken_edges,
        broken_props,
        collapsed: lost.iter().copied().map(cell).collect(),
        unsupported: combat.unsupported().map(|id| CombatantId(id.0)).collect(),
    }
}

/// The same boundary, described from its other side.
fn across(edge: &MapEdge) -> MapEdge {
    let (dx, dy, side) = match edge.side {
        EdgeSide::PositiveX => (1, 0, EdgeSide::NegativeX),
        EdgeSide::NegativeX => (-1, 0, EdgeSide::PositiveX),
        EdgeSide::PositiveY => (0, 1, EdgeSide::NegativeY),
        EdgeSide::NegativeY => (0, -1, EdgeSide::PositiveY),
    };
    MapEdge {
        at: MapCell {
            x: edge.at.x + dx,
            y: edge.at.y + dy,
            ..edge.at
        },
        side,
        ..edge.clone()
    }
}

pub(super) fn hp(id: MapItemId, current: u32, maximum: u32) -> Command {
    Command::Terrain(rules::TerrainChange::SetHp(
        rules::ObjectId(id.0),
        rules::ObjectHp { current, maximum },
    ))
}
pub(super) fn damage(id: MapItemId, amount: u32) -> Command {
    Command::Terrain(rules::TerrainChange::Damage(rules::ObjectId(id.0), amount))
}
pub(super) fn smash(id: MapItemId) -> Command {
    Command::Terrain(rules::TerrainChange::Break(rules::ObjectId(id.0)))
}
pub(super) fn link(id: MapItemId, cells: Vec<MapCell>) -> Command {
    Command::Terrain(rules::TerrainChange::Link(
        rules::ObjectId(id.0),
        cells.into_iter().map(position).collect(),
    ))
}
pub(super) fn collapse(cells: Vec<MapCell>) -> Command {
    Command::Terrain(rules::TerrainChange::Collapse(
        cells.into_iter().map(position).collect(),
    ))
}
pub(super) fn land(who: CombatantId, to: MapCell, damage: u32) -> Command {
    Command::Terrain(rules::TerrainChange::Land {
        actor: EntityId(who.0),
        to: position(to),
        damage,
    })
}

pub(super) fn command(change: rules::TerrainChange) -> CombatCommand {
    use rules::TerrainChange::*;
    match change {
        Link(id, cells) => CombatCommand::SetBreakTrigger {
            object_id: MapItemId(id.0),
            cells: cells.into_iter().map(cell).collect(),
        },
        SetHp(id, hp) => CombatCommand::SetObjectHp {
            object_id: MapItemId(id.0),
            current_hp: hp.current,
            maximum_hp: hp.maximum,
        },
        Damage(id, amount) => CombatCommand::DamageObject {
            object_id: MapItemId(id.0),
            amount,
        },
        Break(id) => CombatCommand::BreakObject {
            object_id: MapItemId(id.0),
        },
        Collapse(cells) => CombatCommand::CollapseFloor {
            cells: cells.into_iter().map(cell).collect(),
        },
        Land { actor, to, damage } => CombatCommand::LandCreature {
            combatant_id: CombatantId(actor.0),
            destination: cell(to),
            damage,
        },
    }
}
