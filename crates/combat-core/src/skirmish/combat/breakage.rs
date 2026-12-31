//! Objects that break and floors that collapse during a fight. The captured map never changes.
use super::*;
use std::collections::BTreeSet;
use uuid::Uuid;

/// Both share the 64 KiB saved state with doors, conditions and turns.
pub const MAX_CHANGED_OBJECTS: usize = 128;
pub const MAX_COLLAPSED: usize = 256;

/// The map item ID of a door, wall or prop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ObjectId(pub Uuid);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ObjectHp {
    pub current: u32,
    pub maximum: u32,
}

impl ObjectHp {
    fn valid(self) -> bool {
        (1..=MAX_HP).contains(&self.maximum) && (1..=self.maximum).contains(&self.current)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ObjectState {
    /// HP exists only after the DM sets it.
    Standing(Option<ObjectHp>),
    Broken,
    /// Went down with its floor. Rebuilt from the collapsed squares, never saved.
    Fallen,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    /// A door or wall between two cells. One may lie outside the map.
    Edge(GridPosition, GridPosition),
    /// Every cell under a solid prop.
    Cells(Vec<GridPosition>),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Object {
    pub id: ObjectId,
    pub state: ObjectState,
    place: Place,
}

impl Object {
    /// The surface graph must already contain this obstacle.
    pub fn new(id: ObjectId, place: Place) -> Self {
        Self {
            id,
            state: ObjectState::Standing(None),
            place,
        }
    }

    /// A wall or door stands while either side has a floor. A prop needs all of its squares.
    fn held(&self, graph: &SurfaceGraph) -> bool {
        match &self.place {
            Place::Edge(a, b) => graph.has_floor(*a) || graph.has_floor(*b),
            Place::Cells(cells) => cells.iter().all(|&c| graph.has_floor(c)),
        }
    }

    fn saved(&self) -> Option<ChangedObject> {
        let hp = match self.state {
            ObjectState::Standing(Some(hp)) => Some(hp),
            ObjectState::Broken => None,
            ObjectState::Standing(None) | ObjectState::Fallen => return None,
        };
        Some(ChangedObject { id: self.id, hp })
    }
}

/// DM rulings. None of them costs a creature anything or happens on its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub enum TerrainChange {
    SetHp(ObjectId, ObjectHp),
    /// Final amount. The object breaks at zero.
    Damage(ObjectId, u32),
    Break(ObjectId),
    Collapse(Vec<GridPosition>),
    /// Put down a creature that lost its floor. `damage` is final and may be zero.
    Land {
        actor: EntityId,
        to: GridPosition,
        damage: u32,
    },
}

/// Without HP the object is broken.
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct ChangedObject {
    pub(super) id: ObjectId,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) hp: Option<ObjectHp>,
}

/// `[x, y, z]`, to keep large collapses small.
pub(super) type SavedCell = (i32, i32, i32);

impl Combat {
    pub fn objects(&self) -> &[Object] {
        &self.objects
    }

    /// Squares that lost their floor in this fight.
    pub fn collapsed(&self) -> &BTreeSet<GridPosition> {
        &self.collapsed
    }

    /// Creatures the DM still has to put down, in roster order.
    pub fn unsupported(&self) -> impl Iterator<Item = EntityId> + '_ {
        let creatures = self.board.combatants.iter();
        creatures
            .filter(|c| !self.board.terrain.supports(c.position, c.size))
            .map(|c| c.id)
    }

    pub(super) fn require_floor(&self, id: EntityId) -> Result<(), CombatError> {
        if self.unsupported().any(|u| u == id) {
            return Err(CombatError::NoFloor);
        }
        Ok(())
    }

    pub(super) fn door_stands(&self, door: DoorId) -> bool {
        !self
            .objects
            .iter()
            .any(|o| o.id.0 == door.0 && !matches!(o.state, ObjectState::Standing(_)))
    }

    pub(super) fn change_terrain(&mut self, change: TerrainChange) -> Result<(), CombatError> {
        match change {
            TerrainChange::SetHp(id, hp) => {
                let (index, old) = self.standing(id)?;
                if !hp.valid() {
                    return Err(CombatError::InvalidObjectHp);
                }
                if old == Some(hp) {
                    return Err(CombatError::UnchangedHp);
                }
                self.require_room(old)?;
                self.objects[index].state = ObjectState::Standing(Some(hp));
            }
            TerrainChange::Damage(id, amount) => {
                let (index, hp) = self.standing(id)?;
                let mut hp = hp.ok_or(CombatError::NoObjectHp)?;
                if !(1..=MAX_HP).contains(&amount) {
                    return Err(CombatError::InvalidAmount);
                }
                hp.current = hp.current.saturating_sub(amount);
                if hp.current == 0 {
                    self.bring_down(index, ObjectState::Broken);
                } else {
                    self.objects[index].state = ObjectState::Standing(Some(hp));
                }
            }
            TerrainChange::Break(id) => {
                let (index, hp) = self.standing(id)?;
                self.require_room(hp)?;
                self.bring_down(index, ObjectState::Broken);
            }
            TerrainChange::Collapse(cells) => {
                self.check_collapse(&cells)?;
                self.collapse(cells);
            }
            TerrainChange::Land { actor, to, damage } => {
                let index = self.board.index(actor)?;
                if self.require_floor(actor).is_ok() {
                    return Err(CombatError::StillSupported);
                }
                if damage > MAX_HP {
                    return Err(CombatError::InvalidAmount);
                }
                self.board.landing(self.board.combatants[index], to)?;
                let turn = self.target(actor)?;
                turn.hp = turn.hp.damaged(damage);
                self.board.combatants[index].position = to;
            }
        }
        Ok(())
    }

    fn standing(&self, id: ObjectId) -> Result<(usize, Option<ObjectHp>), CombatError> {
        let index = self
            .objects
            .iter()
            .position(|o| o.id == id)
            .ok_or(CombatError::UnknownObject)?;
        match self.objects[index].state {
            ObjectState::Standing(hp) => Ok((index, hp)),
            ObjectState::Broken | ObjectState::Fallen => Err(CombatError::ObjectBroken),
        }
    }

    /// An object with HP already has a place in the saved state.
    fn require_room(&self, hp: Option<ObjectHp>) -> Result<(), CombatError> {
        if hp.is_none() && self.saved_objects().len() >= MAX_CHANGED_OBJECTS {
            return Err(CombatError::TooManyObjects);
        }
        Ok(())
    }

    fn check_collapse(&self, cells: &[GridPosition]) -> Result<(), CombatError> {
        let graph = &self.board.terrain;
        let chosen: BTreeSet<_> = cells.iter().copied().collect();
        if chosen.is_empty()
            || chosen.len() != cells.len()
            || !chosen.iter().all(|&c| graph.has_floor(c))
        {
            return Err(CombatError::InvalidCollapse);
        }
        if chosen.iter().any(|&c| graph.is_landing(c)) {
            return Err(CombatError::StairLanding);
        }
        if self.collapsed.len() + chosen.len() > MAX_COLLAPSED {
            return Err(CombatError::TooManyCollapsed);
        }
        if chosen.len() == graph.floor_count() {
            return Err(CombatError::LastFloor);
        }
        Ok(())
    }

    fn collapse(&mut self, cells: Vec<GridPosition>) {
        for &cell in &cells {
            self.board.terrain.remove_floor(cell);
        }
        self.collapsed.extend(cells);
        for index in 0..self.objects.len() {
            let o = &self.objects[index];
            if o.state != ObjectState::Fallen && !o.held(&self.board.terrain) {
                self.bring_down(index, ObjectState::Fallen);
            }
        }
    }

    /// Stop an object from blocking anything. A lost door no longer counts as a changed door.
    fn bring_down(&mut self, index: usize, state: ObjectState) {
        let object = &mut self.objects[index];
        object.state = state;
        match &object.place {
            &Place::Edge(a, b) => self.board.terrain.set_barrier((a, b), false),
            Place::Cells(cells) => {
                for &cell in cells {
                    self.board.terrain.clear_prop(cell);
                }
            }
        }
        let id = object.id.0;
        if let Some(door) = self.doors.iter_mut().find(|d| d.id.0 == id) {
            door.reset();
        }
    }

    pub(super) fn saved_objects(&self) -> Vec<ChangedObject> {
        self.objects.iter().filter_map(Object::saved).collect()
    }

    pub(super) fn saved_collapse(&self) -> Vec<SavedCell> {
        self.collapsed.iter().map(|c| (c.x, c.y, c.z)).collect()
    }

    /// Replay the differences over the captured map. The caller compares the result with the
    /// save, which also rejects repeated, unordered or redundant entries.
    pub(super) fn restore_terrain(
        &mut self,
        objects: &[ChangedObject],
        collapsed: &[SavedCell],
    ) -> Result<(), CombatError> {
        for &ChangedObject { id, hp } in objects {
            self.change_terrain(match hp {
                Some(hp) => TerrainChange::SetHp(id, hp),
                None => TerrainChange::Break(id),
            })?;
        }
        if !collapsed.is_empty() {
            let cells = collapsed.iter().map(|&(x, y, z)| GridPosition { x, y, z });
            self.change_terrain(TerrainChange::Collapse(cells.collect()))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
