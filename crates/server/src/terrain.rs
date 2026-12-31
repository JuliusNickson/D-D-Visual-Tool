//! Adapt validated authoring geometry without exposing map DTOs to the grid engine.
use combat_core::skirmish::combat::{Door, DoorId, Object, ObjectId, Place, Terrain};
use grid_engine::{
    surface::{InvalidFlight, SurfaceGraph},
    GridBounds, GridPosition,
};
use protocol::template::{MapCell, ValidatedTemplate};

fn cell(MapCell { x, y, z }: MapCell) -> GridPosition {
    GridPosition { x, y, z }
}

pub fn walking_graph(template: &ValidatedTemplate) -> Result<SurfaceGraph, InvalidFlight> {
    let pair = |(a, b)| (cell(a), cell(b));
    let terrain = SurfaceGraph::new(
        template.walkable_cells().map(cell),
        template.blocking_edges().map(pair),
        template.slopes().map(pair),
    )?;
    let map = &template.document.map_data;
    let bounds = GridBounds {
        width: map.width,
        height: map.height,
        min_elevation: -4,
        max_elevation: 8,
    };
    let floors = map.surfaces.iter().map(|s| GridPosition {
        x: s.x,
        y: s.y,
        z: s.z,
    });
    Ok(terrain.with_airspace(bounds, floors))
}

/// The walking graph together with the doors and objects a saved fight can change.
pub fn combat_terrain(template: &ValidatedTemplate) -> Result<Terrain, InvalidFlight> {
    let doors = template
        .doors()
        .map(|(id, (a, b), open)| Door::new(DoorId(id.0), (cell(a), cell(b)), open))
        .collect();
    let edges = template
        .breakable_edges()
        .map(|(id, (a, b))| Object::new(ObjectId(id.0), Place::Edge(cell(a), cell(b))));
    let props = template.breakable_props().map(|(id, cells)| {
        let cells = cells.into_iter().map(cell).collect();
        Object::new(ObjectId(id.0), Place::Cells(cells))
    });
    Ok(Terrain {
        graph: walking_graph(template)?,
        doors,
        objects: edges.chain(props).collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use grid_engine::surface::{Cover, Crossing, Footprint};
    use protocol::template::{
        lantern_tavern, parse_template, ConnectionKind, EdgeKind, EdgeSide, EdgeState,
    };

    const ONE: Footprint = Footprint::SINGLE;
    fn at(x: i32, y: i32, z: i32) -> GridPosition {
        GridPosition { x, y, z }
    }

    #[test]
    fn tavern_walks_both_flights_and_respects_props_starts_and_stacked_floors() {
        let template = lantern_tavern().unwrap();
        let g = walking_graph(&template).unwrap();
        let lower = at(8, 8, 0);
        let landing = at(8, 6, 1);
        let upper = at(8, 4, 2);
        let balcony = at(8, 3, 2);
        for (a, b) in [(lower, landing), (landing, upper)] {
            assert_eq!(g.neighbors(a, ONE)[&b], Crossing::Slope);
            assert_eq!(g.neighbors(b, ONE)[&a].feet(), 10);
        }
        assert_eq!(g.neighbors(landing, ONE).len(), 2);
        assert_eq!(g.neighbors(upper, ONE)[&balcony].feet(), 5);
        assert!(!g.neighbors(at(8, 3, 0), ONE).contains_key(&balcony));
        for (x, y) in [(2, 2), (3, 5), (4, 5), (6, 2), (6, 3), (8, 7)] {
            assert!(!g.supports(at(x, y, 0), ONE));
        }
        for spawn in &template.document.map_data.spawns {
            assert!(g.supports(cell(spawn.at), ONE));
        }
        let mut doc = template.document;
        doc.map_data.connections[0].kind = ConnectionKind::Ramp;
        doc.map_data.connections.reverse();
        doc.map_data.surfaces.reverse();
        doc.map_data.edges.reverse();
        let parsed = parse_template(&serde_json::to_vec(&doc).unwrap()).unwrap();
        assert_eq!(walking_graph(&parsed).unwrap(), g);
    }

    #[test]
    fn tavern_sight_uses_balcony_floors_open_stairs_and_tables() {
        let g = walking_graph(&lantern_tavern().unwrap()).unwrap();
        let cover = |a, b| g.cover(a, ONE, b, ONE).unwrap();
        // The balcony floor hides the square below it.
        assert_eq!(cover(at(8, 3, 0), at(8, 3, 2)), Cover::Total);
        // Stair runs are open, so both landings of a flight see each other.
        assert_eq!(cover(at(8, 8, 0), at(8, 6, 1)), Cover::None);
        assert_eq!(cover(at(8, 6, 1), at(8, 4, 2)), Cover::None);
        // A table covers (3, 5) and (4, 5) without hiding the far side.
        assert_eq!(cover(at(2, 5, 0), at(5, 5, 0)), Cover::ThreeQuarters);
    }

    #[test]
    fn interior_door_and_wall_states_apply_to_both_directions_on_one_level() {
        let mut doc = lantern_tavern().unwrap().document;
        let (a, b) = (at(8, 3, 0), at(9, 3, 0));
        for (kind, state, can_cross) in [
            (EdgeKind::Door, EdgeState::Closed, false),
            (EdgeKind::Door, EdgeState::Open, true),
            (EdgeKind::Wall, EdgeState::Intact, false),
            (EdgeKind::Wall, EdgeState::Broken, true),
        ] {
            let e = &mut doc.map_data.edges[0];
            e.at = MapCell {
                x: b.x,
                y: b.y,
                z: b.z,
            };
            e.side = EdgeSide::NegativeX;
            e.kind = kind;
            e.state = state;
            let parsed = parse_template(&serde_json::to_vec(&doc).unwrap()).unwrap();
            let graph = walking_graph(&parsed).unwrap();
            assert_eq!(graph.neighbors(a, ONE).contains_key(&b), can_cross);
            assert_eq!(graph.neighbors(b, ONE).contains_key(&a), can_cross);
            assert!(graph.neighbors(at(8, 3, 2), ONE).contains_key(&at(9, 3, 2)));
            let seen = if can_cross { Cover::None } else { Cover::Total };
            assert_eq!(graph.cover(a, ONE, b, ONE), Some(seen));
            assert_eq!(graph.cover(b, ONE, a, ONE), Some(seen));
            let above = graph.cover(at(8, 3, 2), ONE, at(9, 3, 2), ONE);
            assert_eq!(above, Some(Cover::None));
        }
    }
}
