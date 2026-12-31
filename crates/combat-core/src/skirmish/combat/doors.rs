//! Doors that change during a fight. The captured map keeps its authored states.
use super::*;
use uuid::Uuid;

/// Changed doors share the 64 KiB saved state with conditions and turns.
pub const MAX_CHANGED_DOORS: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct DoorId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DoorState {
    Open,
    Closed,
    Locked,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Door {
    pub id: DoorId,
    pub state: DoorState,
    authored: DoorState,
    /// The two cells on either side. One may lie outside the map.
    edge: (GridPosition, GridPosition),
}

impl Door {
    /// The surface graph must already block this edge unless the door is open.
    pub fn new(id: DoorId, edge: (GridPosition, GridPosition), open: bool) -> Self {
        let state = if open {
            DoorState::Open
        } else {
            DoorState::Closed
        };
        Self {
            id,
            state,
            authored: state,
            edge,
        }
    }

    pub(super) fn reset(&mut self) {
        self.state = self.authored;
    }

    fn sides_covered_by(&self, c: &Combatant) -> usize {
        c.size
            .cells(c.position)
            .flatten()
            .filter(|&p| p == self.edge.0 || p == self.edge.1)
            .count()
    }
}

/// A walking graph with the doors and breakable objects that can change it.
pub struct Terrain {
    pub graph: SurfaceGraph,
    pub doors: Vec<Door>,
    /// Doors appear here too, under the same ID.
    pub objects: Vec<Object>,
}

impl From<SurfaceGraph> for Terrain {
    fn from(graph: SurfaceGraph) -> Self {
        Self {
            graph,
            doors: Vec::new(),
            objects: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum DoorChange {
    /// The current creature opens or closes a door beside it. The first use each
    /// turn is its free object interaction. Another one costs its action.
    Use {
        actor: EntityId,
        door: DoorId,
        open: bool,
    },
    /// DM ruling. Ignores reach, locks and turn order.
    Set(DoorId, DoorState),
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct ChangedDoor {
    pub(super) id: DoorId,
    pub(super) state: DoorState,
}

impl Combat {
    pub fn doors(&self) -> &[Door] {
        &self.doors
    }

    pub(super) fn change_door(&mut self, change: DoorChange) -> Result<(), CombatError> {
        let (id, next) = match change {
            DoorChange::Use { door, open, .. } if open => (door, DoorState::Open),
            DoorChange::Use { door, .. } => (door, DoorState::Closed),
            DoorChange::Set(door, state) => (door, state),
        };
        let index = self
            .doors
            .iter()
            .position(|d| d.id == id)
            .ok_or(CombatError::UnknownDoor)?;
        if !self.door_stands(id) {
            return Err(CombatError::ObjectBroken);
        }
        let door = &self.doors[index];
        if let DoorChange::Use { actor, .. } = change {
            self.require_turn(actor)?;
            let creature = &self.board.combatants[self.board.index(actor)?];
            if door.sides_covered_by(creature) == 0 {
                return Err(CombatError::DoorOutOfReach);
            }
            if door.state == DoorState::Locked {
                return Err(CombatError::DoorLocked);
            }
        }
        if door.state == next {
            return Err(CombatError::DoorUnchanged);
        }
        // Only a creature wider than one cell can stand in an open doorway.
        if next != DoorState::Open
            && self
                .board
                .combatants
                .iter()
                .any(|c| door.sides_covered_by(c) == 2)
        {
            return Err(CombatError::DoorObstructed);
        }
        if door.state == door.authored && self.changed_doors().count() >= MAX_CHANGED_DOORS {
            return Err(CombatError::TooManyDoors);
        }
        // Last check. Nothing has changed yet.
        if let DoorChange::Use { actor, .. } = change {
            let resources = &mut self.target(actor)?.resources;
            if resources.interaction {
                resources.interaction = false;
            } else if resources.action {
                resources.action = false;
            } else {
                return Err(CombatError::AlreadySpent);
            }
        }
        self.set_door(index, next);
        Ok(())
    }

    fn set_door(&mut self, index: usize, state: DoorState) {
        let door = &mut self.doors[index];
        door.state = state;
        self.board
            .terrain
            .set_barrier(door.edge, state != DoorState::Open);
    }

    fn changed_doors(&self) -> impl Iterator<Item = &Door> {
        self.doors.iter().filter(|d| d.state != d.authored)
    }

    pub(super) fn saved_doors(&self) -> Vec<ChangedDoor> {
        self.changed_doors()
            .map(|d| ChangedDoor {
                id: d.id,
                state: d.state,
            })
            .collect()
    }

    /// Each saved entry must name a different door and differ from the captured map.
    pub(super) fn restore_doors(&mut self, saved: Vec<ChangedDoor>) -> Result<(), InvalidSnapshot> {
        if saved.len() > MAX_CHANGED_DOORS {
            return Err(InvalidSnapshot);
        }
        for ChangedDoor { id, state } in saved {
            let index = self
                .doors
                .iter()
                .position(|d| d.id == id && d.state == d.authored && d.state != state)
                .ok_or(InvalidSnapshot)?;
            self.set_door(index, state);
        }
        Ok(())
    }
}
