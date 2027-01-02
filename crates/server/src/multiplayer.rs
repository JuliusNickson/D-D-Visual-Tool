//! M8.1 permission boundary. Guest routes and credentials live in library/guests.rs.
//! Actor IDs must come from a trusted authenticated session, never a request body.
use crate::{combats::Saved, library::combats::view};
use protocol::{
    combat::{CombatCommand, CombatView},
    multiplayer::{
        AudienceCombatView, AudienceRole, OwnedCombatant, VisibleBattlefield, VisibleCombatant,
    },
    profile::ProfileKind,
    skirmish::{CombatantId, CombatantView},
    template::{EdgeKind, MapCell, MapItemId, MapProp, PropAsset},
};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// Same denial for wrong fight, unknown actor, hidden entity and missing ownership.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Denied;

#[derive(Default)]
pub struct Reveal {
    cells: HashSet<MapCell>,
    objects: HashSet<MapItemId>,
    tokens: HashSet<Uuid>,
}

impl Reveal {
    /// Explicit DM-approved reveal; no automatic fog or line-of-sight inference.
    pub fn new(
        cells: impl IntoIterator<Item = MapCell>,
        objects: impl IntoIterator<Item = MapItemId>,
        tokens: impl IntoIterator<Item = CombatantId>,
    ) -> Self {
        Self {
            cells: cells.into_iter().collect(),
            objects: objects.into_iter().collect(),
            tokens: tokens.into_iter().map(|id| id.0).collect(),
        }
    }

    fn covers(&self, at: MapCell, width: u8, height: u8) -> bool {
        (0..i32::from(width)).all(|dx| {
            (0..i32::from(height)).all(|dy| {
                at.x.checked_add(dx)
                    .zip(at.y.checked_add(dy))
                    .is_some_and(|(x, y)| self.cells.contains(&MapCell { x, y, z: at.z }))
            })
        })
    }

    fn token(&self, token: &CombatantView) -> bool {
        self.tokens.contains(&token.id.0)
            && self.covers(token.position, token.size_cells, token.size_cells)
    }

    fn prop(&self, prop: &MapProp) -> bool {
        let (w, h) = match prop.asset_id {
            PropAsset::DungeonCrate => (1, 1),
            PropAsset::TablePlaceholder if prop.facing.is_multiple_of(2) => (2, 1),
            PropAsset::TablePlaceholder => (1, 2),
        };
        self.objects.contains(&prop.id) && self.covers(prop.at, w, h)
    }
}

struct Member {
    role: AudienceRole,
    owned: HashSet<Uuid>,
    reveal: Reveal,
}

/// Internal membership model for one fight. Never serialized.
pub struct RoomPermissions {
    fight: Uuid,
    dm: Uuid,
    members: HashMap<Uuid, Member>,
}

/// Explicitly separate the DM type from the audience type; no blanket serialization.
#[derive(Debug)]
pub enum Projection {
    Dm(Box<CombatView>),
    Audience(Box<AudienceCombatView>),
}

impl RoomPermissions {
    pub fn new(fight: Uuid, dm: Uuid) -> Result<Self, Denied> {
        if fight.is_nil() || dm.is_nil() {
            return Err(Denied);
        }
        Ok(Self {
            fight,
            dm,
            members: HashMap::new(),
        })
    }

    /// DM-only membership CRUD. full must be a trusted current server projection.
    /// A player can own multiple PCs; each PC has at most one player owner.
    pub fn set_member(
        &mut self,
        actor: Uuid,
        member: Uuid,
        role: AudienceRole,
        owned: &[CombatantId],
        full: &CombatView,
    ) -> Result<(), Denied> {
        if actor != self.dm
            || full.id.0 != self.fight
            || member.is_nil()
            || member == self.dm
            || (role == AudienceRole::Spectator && !owned.is_empty())
            || owned.len() > full.combatants.len()
            || (!self.members.contains_key(&member) && self.members.len() >= 16)
        {
            return Err(Denied);
        }
        let ids: HashSet<_> = owned.iter().map(|id| id.0).collect();
        if ids.len() != owned.len()
            || ids.iter().any(|id| {
                !full
                    .combatants
                    .iter()
                    .any(|c| c.id.0 == *id && c.kind == ProfileKind::Player)
                    || self
                        .members
                        .iter()
                        .any(|(who, m)| *who != member && m.owned.contains(id))
            })
        {
            return Err(Denied);
        }
        // Changing role/ownership clears the reveal. The DM must reapprove it.
        self.members.insert(
            member,
            Member {
                role,
                owned: ids,
                reveal: Reveal::default(),
            },
        );
        Ok(())
    }

    pub fn revoke(&mut self, actor: Uuid, member: Uuid) -> Result<(), Denied> {
        if actor != self.dm || self.members.remove(&member).is_none() {
            return Err(Denied);
        }
        Ok(())
    }

    pub fn reveal(&mut self, actor: Uuid, member: Uuid, reveal: Reveal) -> Result<(), Denied> {
        if actor != self.dm {
            return Err(Denied);
        }
        self.members.get_mut(&member).ok_or(Denied)?.reveal = reveal;
        Ok(())
    }

    /// Called with a restored saved fight, never a request-supplied view.
    pub fn project_saved(&self, actor: Uuid, saved: Saved) -> Result<Projection, Denied> {
        if saved.id.0 != self.fight || !self.can_read(actor, saved.id.0) {
            return Err(Denied);
        }
        self.project(actor, view(saved))
    }

    pub fn can_read(&self, actor: Uuid, fight: Uuid) -> bool {
        fight == self.fight && (actor == self.dm || self.members.contains_key(&actor))
    }

    /// Full history, captured profiles, private assets, targeting previews and
    /// raw command outcomes remain DM-only.
    pub fn can_read_private(&self, actor: Uuid, fight: Uuid) -> bool {
        actor == self.dm && fight == self.fight
    }

    pub(crate) fn project(&self, actor: Uuid, full: CombatView) -> Result<Projection, Denied> {
        if full.id.0 != self.fight {
            return Err(Denied);
        }
        if actor == self.dm {
            return Ok(Projection::Dm(Box::new(full)));
        }
        let member = self.members.get(&actor).ok_or(Denied)?;
        Ok(Projection::Audience(Box::new(member.project(full))))
    }

    /// Authorization precheck only. Never use as proof of a legal domain mutation.
    /// Movement/door requests still need a non-leaking path/target policy and
    /// transaction-scoped revision and membership checks before public exposure.
    pub fn check_command(
        &self,
        actor: Uuid,
        full: &CombatView,
        command: &CombatCommand,
    ) -> Result<(), Denied> {
        if full.id.0 != self.fight {
            return Err(Denied);
        }
        if actor == self.dm {
            return Ok(());
        }
        let m = self.members.get(&actor).ok_or(Denied)?;
        if m.role != AudienceRole::Player {
            return Err(Denied);
        }
        let (id, destination, door) = match command {
            CombatCommand::Walk {
                combatant_id,
                destination,
            }
            | CombatCommand::Fly {
                combatant_id,
                destination,
            } => (combatant_id, Some(destination), None),
            CombatCommand::UseDoor {
                combatant_id,
                door_id,
                ..
            } => (combatant_id, None, Some(door_id)),
            CombatCommand::EndTurn { combatant_id } | CombatCommand::Spend { combatant_id, .. } => {
                (combatant_id, None, None)
            }
            _ => return Err(Denied),
        };
        let token = full
            .combatants
            .iter()
            .find(|c| c.id == *id && m.controls(c))
            .ok_or(Denied)?;
        if destination.is_some_and(|at| !m.reveal.covers(*at, token.size_cells, token.size_cells)) {
            return Err(Denied);
        }
        if door.is_some_and(|id| {
            !full.document.map_data.edges.iter().any(|e| {
                e.id == *id
                    && e.kind == EdgeKind::Door
                    && m.reveal.objects.contains(&e.id)
                    && m.reveal.cells.contains(&e.at)
            })
        }) {
            return Err(Denied);
        }
        Ok(())
    }
}

impl Member {
    fn controls(&self, c: &CombatantView) -> bool {
        self.role == AudienceRole::Player
            && c.kind == ProfileKind::Player
            && self.owned.contains(&c.id.0)
            && self.reveal.token(c)
    }

    fn project(&self, full: CombatView) -> AudienceCombatView {
        let map = full.document.map_data;
        let visible = |c: &MapCell| self.reveal.cells.contains(c);
        let combatants: Vec<_> = full
            .combatants
            .iter()
            .filter(|c| self.reveal.token(c))
            .map(|c| VisibleCombatant {
                id: c.id,
                name: c.name.clone(),
                kind: c.kind,
                emblem: c.emblem,
                size_cells: c.size_cells,
                position: c.position,
                controlled: self.controls(c),
            })
            .collect();
        let allowed: HashSet<_> = combatants.iter().map(|c| c.id.0).collect();
        let owned = full
            .combatants
            .iter()
            .filter(|c| self.controls(c))
            .filter_map(|c| {
                let t = full.order.iter().find(|t| t.combatant_id == c.id)?;
                Some(OwnedCombatant {
                    id: c.id,
                    current_hp: t.current_hp,
                    maximum_hp: t.maximum_hp,
                    temporary_hp: t.temporary_hp,
                    remaining_feet: c.remaining_feet,
                    remaining_flight_feet: c.remaining_flight_feet,
                    action: t.action,
                    bonus_action: t.bonus_action,
                    reaction: t.reaction,
                    interaction: t.interaction,
                })
            })
            .collect();
        AudienceCombatView {
            id: full.id,
            role: self.role,
            battlefield: VisibleBattlefield {
                width: map.width,
                height: map.height,
                surfaces: map
                    .surfaces
                    .into_iter()
                    .filter(|s| {
                        visible(&MapCell {
                            x: s.x,
                            y: s.y,
                            z: s.z,
                        })
                    })
                    .collect(),
                edges: map
                    .edges
                    .into_iter()
                    .filter(|e| self.reveal.objects.contains(&e.id) && visible(&e.at))
                    .collect(),
                connections: map
                    .connections
                    .into_iter()
                    .filter(|c| {
                        self.reveal.objects.contains(&c.id)
                            && visible(&c.lower)
                            && visible(&c.upper)
                    })
                    .collect(),
                props: map
                    .props
                    .into_iter()
                    .filter(|p| self.reveal.prop(p))
                    .collect(),
            },
            combatants,
            owned,
            phase: full.phase,
            round: full.round,
            current: full.current.filter(|id| allowed.contains(&id.0)),
            order: full
                .order
                .into_iter()
                .map(|t| t.combatant_id)
                .filter(|id| allowed.contains(&id.0))
                .collect(),
        }
    }
}

#[cfg(test)]
mod tests;
