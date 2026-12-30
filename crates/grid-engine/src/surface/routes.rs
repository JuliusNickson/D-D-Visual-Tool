//! Budget-limited Dijkstra search. Both previews and committed walks use this tree.
use super::{offset, Cell, Footprint, Occupants, SurfaceGraph};
use std::{
    cmp::Reverse,
    collections::{BTreeMap, BTreeSet, BinaryHeap},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Waypoint {
    pub cell: Cell,
    /// Total feet spent since the origin of this search.
    pub cost_feet: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Routes {
    labels: BTreeMap<Cell, (u32, Option<Cell>)>,
    /// Labeled cells held by an ally. Routes may cross them but never end there.
    passing: BTreeSet<Cell>,
}

impl Routes {
    fn beyond_origin(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.labels
            .iter()
            .filter_map(|(&cell, &(cost_feet, prev))| prev.map(|_| Waypoint { cell, cost_feet }))
    }

    /// Legal destinations exclude the origin. Return them in logical coordinate order.
    pub fn reachable(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.beyond_origin()
            .filter(|p| !self.passing.contains(&p.cell))
    }

    /// Cells a route may cross without stopping. They can appear inside a path.
    pub fn passing(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.beyond_origin()
            .filter(|p| self.passing.contains(&p.cell))
    }

    /// Include the zero-cost origin and every subsequent landing through the destination.
    pub fn path_to(&self, destination: Cell) -> Option<Vec<Waypoint>> {
        if self.passing.contains(&destination) {
            return None;
        }
        let mut path = Vec::new();
        let mut next = Some(destination);
        while let Some(cell) = next {
            let &(cost_feet, previous) = self.labels.get(&cell)?;
            path.push(Waypoint { cell, cost_feet });
            next = previous;
        }
        path.reverse();
        (path.len() > 1).then_some(path)
    }
}

impl SurfaceGraph {
    /// Difficult terrain is an encounter overlay. M2 documents have no difficulty field.
    pub fn with_difficult(mut self, cells: impl IntoIterator<Item = Cell>) -> Self {
        self.difficult = cells
            .into_iter()
            .filter(|p| self.cells.contains(p))
            .collect();
        self
    }

    // Charge once per step if any newly covered square is difficult. A wide
    // footprint retaining the same difficult square does not pay twice.
    fn difficult_entry(&self, from: Cell, to: Cell, size: Footprint) -> bool {
        if self.difficult.is_empty() {
            return false;
        }
        let width = i32::from(size.0);
        for dx in 0..width {
            for dy in 0..width {
                if let Some(p) = offset(to, dx, dy) {
                    let retained = p.z == from.z
                        && p.x >= from.x
                        && p.y >= from.y
                        && p.x.abs_diff(from.x) < width as u32
                        && p.y.abs_diff(from.y) < width as u32;
                    if !retained && self.difficult.contains(&p) {
                        return true;
                    }
                }
            }
        }
        false
    }

    pub fn routes(&self, start: Cell, size: Footprint, budget_feet: u32) -> Option<Routes> {
        self.routes_among(start, size, budget_feet, &Occupants::default())
    }

    /// Routes around and through other creatures. The start must be free of them.
    pub fn routes_among(
        &self,
        start: Cell,
        size: Footprint,
        budget_feet: u32,
        occupants: &Occupants,
    ) -> Option<Routes> {
        if !self.supports(start, size) || !occupants.allow_stopping(start, size) {
            return None;
        }
        let mut labels = BTreeMap::from([(start, (0u32, None))]);
        let mut queue = BinaryHeap::from([Reverse((0u32, start))]);
        // Break equal costs by (x,y,z) and retain the first equal predecessor.
        while let Some(Reverse((spent, from))) = queue.pop() {
            if spent != labels[&from].0 || spent == budget_feet {
                continue;
            }
            for (to, crossing) in self.neighbors_among(from, size, occupants) {
                let multiplier = if self.difficult_entry(from, to, size) {
                    2
                } else {
                    1
                };
                let Some(total) = spent.checked_add(crossing.feet() * multiplier) else {
                    continue;
                };
                if total > budget_feet || labels.get(&to).is_some_and(|(best, _)| *best <= total) {
                    continue;
                }
                labels.insert(to, (total, Some(from)));
                queue.push(Reverse((total, to)));
            }
        }
        let passing = labels
            .keys()
            .filter(|&&cell| !occupants.allow_stopping(cell, size))
            .copied()
            .collect();
        Some(Routes { labels, passing })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ONE: Footprint = Footprint::SINGLE;
    fn cell(x: i32, y: i32) -> Cell {
        Cell { x, y, z: 0 }
    }

    #[test]
    fn route_chooses_a_cheaper_detour_and_breaks_ties_by_coordinates() {
        let cells: Vec<_> = (0..5)
            .flat_map(|x| (0..3).map(move |y| cell(x, y)))
            .collect();
        let make = |input: Vec<_>| {
            SurfaceGraph::new(input, [], [])
                .unwrap()
                .with_difficult((1..4).map(|x| cell(x, 1)))
        };
        let g = make(cells.clone());
        let routes = g.routes(cell(0, 1), ONE, 20).unwrap();
        let path = routes.path_to(cell(4, 1)).unwrap();
        assert_eq!(
            path.iter().map(|p| p.cell).collect::<Vec<_>>(),
            [cell(0, 1), cell(1, 0), cell(2, 0), cell(3, 0), cell(4, 1)]
        );
        assert_eq!(
            path.iter().map(|p| p.cost_feet).collect::<Vec<_>>(),
            [0, 5, 10, 15, 20]
        );
        assert_eq!(
            make(cells.into_iter().rev().collect())
                .routes(cell(0, 1), ONE, 20)
                .unwrap(),
            routes
        );
        assert!(g
            .routes(cell(0, 1), ONE, 19)
            .unwrap()
            .path_to(cell(4, 1))
            .is_none());
    }

    #[test]
    fn every_highlight_matches_a_route_and_zero_budget_has_no_destinations() {
        let start = cell(0, 0);
        let g = SurfaceGraph::new((0..4).map(|x| cell(x, 0)), [], [])
            .unwrap()
            .with_difficult([cell(1, 0), cell(2, 0)]);
        assert!(g.routes(cell(-1, 0), ONE, 30).is_none());
        assert_eq!(g.routes(start, ONE, 0).unwrap().reachable().count(), 0);
        let routes = g.routes(start, ONE, 20).unwrap();
        assert!(routes.path_to(start).is_none());
        assert!(routes.path_to(cell(3, 0)).is_none());
        assert_eq!(
            routes.reachable().map(|p| p.cost_feet).collect::<Vec<_>>(),
            [10, 20]
        );
        for point in routes.reachable() {
            let path = routes.path_to(point.cell).unwrap();
            assert_eq!(path.last(), Some(&point));
            assert_eq!(
                path[0],
                Waypoint {
                    cell: start,
                    cost_feet: 0
                }
            );
        }
    }

    #[test]
    fn wide_token_cannot_route_between_supported_rooms_through_one_square_gap() {
        let floor = (0..5)
            .flat_map(|x| (0..2).map(move |y| cell(x, y)))
            .filter(|p| *p != cell(2, 1));
        let g = SurfaceGraph::new(floor, [], []).unwrap();
        let start = cell(0, 0);
        let end = cell(3, 0);
        assert!(g.supports(end, Footprint(2)));
        assert!(g
            .routes(start, Footprint(2), u32::MAX)
            .unwrap()
            .path_to(end)
            .is_none());
        assert!(g.routes(start, ONE, 15).unwrap().path_to(end).is_some());
    }

    #[test]
    fn large_tokens_pay_once_for_each_new_difficult_strip() {
        let cells = (0..4).flat_map(|x| (0..2).map(move |y| cell(x, y)));
        let g = SurfaceGraph::new(cells, [], [])
            .unwrap()
            .with_difficult([cell(2, 0), cell(2, 1)]);
        let routes = g.routes(cell(0, 0), Footprint(2), 15).unwrap();
        assert_eq!(
            routes.reachable().map(|p| p.cost_feet).collect::<Vec<_>>(),
            [10, 15]
        );
    }
}
