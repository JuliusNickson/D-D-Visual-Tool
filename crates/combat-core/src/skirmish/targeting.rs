//! Read-only suggestions for the DM. Nothing here changes the encounter.
use super::{Skirmish, SkirmishError};
use crate::EntityId;
use grid_engine::{
    surface::{distance_feet, Cover, Footprint, Shape},
    GridPosition,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aim {
    Creature(EntityId),
    Area { origin: GridPosition, shape: Shape },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Target {
    pub id: EntityId,
    /// From the acting creature.
    pub distance_feet: u32,
    /// From the acting creature, or from the origin of an area.
    pub cover: Cover,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Targeting {
    /// From the acting creature to the aimed creature or area origin.
    pub distance_feet: u32,
    pub cover: Cover,
    pub cells: Vec<GridPosition>,
    /// In roster order. An area includes allies, defeated creatures and the acting creature.
    pub targets: Vec<Target>,
}

impl Skirmish {
    pub fn target(&self, actor: EntityId, aim: Aim) -> Result<Targeting, SkirmishError> {
        let actor = self.combatants[self.index(actor)?];
        let measure = |to, size| {
            let cover = self.terrain.cover(actor.position, actor.size, to, size);
            let distance = distance_feet(actor.position, actor.size, to, size);
            cover
                .map(|cover| (distance, cover))
                .ok_or(SkirmishError::OutsideMap)
        };
        match aim {
            Aim::Creature(id) => {
                let target = self.combatants[self.index(id)?];
                let (distance_feet, cover) = measure(target.position, target.size)?;
                Ok(Targeting {
                    distance_feet,
                    cover,
                    cells: target.size.cells(target.position).flatten().collect(),
                    targets: vec![Target {
                        id,
                        distance_feet,
                        cover,
                    }],
                })
            }
            Aim::Area { origin, shape } => {
                let (distance, cover) = measure(origin, Footprint::SINGLE)?;
                let cells = self
                    .terrain
                    .area(origin, shape)
                    .ok_or(SkirmishError::OutsideMap)?;
                let targets = self
                    .combatants
                    .iter()
                    .filter(|c| {
                        c.size
                            .cells(c.position)
                            .flatten()
                            .any(|p| cells.contains(&p))
                    })
                    .map(|c| {
                        let cover =
                            self.terrain
                                .cover(origin, Footprint::SINGLE, c.position, c.size);
                        Ok(Target {
                            id: c.id,
                            distance_feet: distance_feet(
                                actor.position,
                                actor.size,
                                c.position,
                                c.size,
                            ),
                            cover: cover.ok_or(SkirmishError::OutsideMap)?,
                        })
                    })
                    .collect::<Result<_, _>>()?;
                Ok(Targeting {
                    distance_feet: distance,
                    cover,
                    cells: cells.into_iter().collect(),
                    targets,
                })
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::skirmish::{Combatant, Side};
    use grid_engine::{surface::SurfaceGraph, GridBounds};
    use uuid::Uuid;

    fn at(x: i32, y: i32) -> GridPosition {
        GridPosition { x, y, z: 0 }
    }
    fn who(n: u128) -> EntityId {
        EntityId(Uuid::from_u128(n))
    }
    /// An ogre covers (4..6, 0..2). A wall separates x 7 from x 8.
    fn fight() -> Skirmish {
        let floors: Vec<_> = (0..10)
            .flat_map(|x| (0..4).map(move |y| at(x, y)))
            .collect();
        let bounds = GridBounds {
            width: 10,
            height: 4,
            min_elevation: 0,
            max_elevation: 1,
        };
        let wall = (0..4).map(|y| (at(7, y), at(8, y)));
        let terrain = SurfaceGraph::new(floors.iter().copied(), wall, [])
            .unwrap()
            .with_airspace(bounds, floors);
        let creature = |n, side, width, position| Combatant {
            id: who(n),
            side,
            size: Footprint::square(width).unwrap(),
            position,
            remaining_feet: 30,
            remaining_flight_feet: 0,
        };
        let roster = vec![
            creature(1, Side::Players, 1, at(0, 0)),
            creature(2, Side::Players, 1, at(3, 0)),
            creature(3, Side::Enemies, 2, at(4, 0)),
            creature(4, Side::Enemies, 1, at(8, 0)),
        ];
        Skirmish::start(terrain, roster).unwrap()
    }

    #[test]
    fn a_creature_reports_its_own_distance_and_cover() {
        let g = fight();
        let ogre = g.target(who(1), Aim::Creature(who(3))).unwrap();
        assert_eq!((ogre.distance_feet, ogre.cover), (20, Cover::None));
        assert_eq!(ogre.cells.len(), 4);
        assert_eq!(ogre.targets.len(), 1);
        let hidden = g.target(who(1), Aim::Creature(who(4))).unwrap();
        assert_eq!((hidden.distance_feet, hidden.cover), (40, Cover::Total));
        assert_eq!(
            g.target(who(9), Aim::Creature(who(1))),
            Err(SkirmishError::UnknownCombatant)
        );
        assert_eq!(
            g.target(who(1), Aim::Creature(who(9))),
            Err(SkirmishError::UnknownCombatant)
        );
    }

    #[test]
    fn an_area_suggests_every_side_and_partly_covered_large_creatures() {
        let g = fight();
        let ball = |origin, radius| Aim::Area {
            origin,
            shape: Shape::Sphere { radius },
        };
        let ids = |t: &Targeting| t.targets.iter().map(|t| t.id).collect::<Vec<_>>();
        let hit = g.target(who(1), ball(at(3, 0), 1)).unwrap();
        assert_eq!(ids(&hit), [who(2), who(3)]);
        assert_eq!(hit.distance_feet, 15);
        assert_eq!(hit.targets[1].distance_feet, 20);
        // The wall shelters the creature two cells from the origin.
        let hit = g.target(who(1), ball(at(6, 0), 6)).unwrap();
        assert_eq!(ids(&hit), [who(1), who(2), who(3)]);
        assert_eq!(
            g.target(who(1), ball(at(10, 0), 1)),
            Err(SkirmishError::OutsideMap)
        );
        assert_eq!(g, fight());
    }
}
