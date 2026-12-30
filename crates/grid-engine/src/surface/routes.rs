//! Budget-limited Dijkstra search. Both previews and committed walks use this tree.
use super::{offset, Cell, Crossing, Footprint, Occupants, SurfaceGraph};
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

/// Feet first, then length on the map. Many routes tie on feet because a diagonal costs the same.
type Cost = (u32, u64);

/// The best way into a cell from one neighbor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Arrival {
    turns: u32,
    /// Where the route was before that neighbor. `None` when the neighbor is the origin.
    before: Option<Cell>,
}

#[derive(Debug, Default, PartialEq, Eq)]
struct Label {
    cost: Cost,
    /// Every neighbor that gives this same cost. Empty for the origin.
    arrivals: BTreeMap<Cell, Arrival>,
}

impl Label {
    /// Continue to `to` with the fewest turns. Remaining ties follow logical coordinates.
    fn leave(&self, from: Cell, to: Cell) -> Arrival {
        self.arrivals
            .iter()
            .map(|(&before, a)| Arrival {
                turns: a.turns + u32::from(heading(before, from) != heading(from, to)),
                before: Some(before),
            })
            .min_by_key(|a| (a.turns, a.before))
            .unwrap_or(Arrival {
                turns: 0,
                before: None,
            })
    }
}

/// Walking straight onto a flight is not a turn, so height is ignored.
fn heading(from: Cell, to: Cell) -> (i8, i8) {
    let sign = |a: i32, b: i32| b.cmp(&a) as i8;
    (sign(from.x, to.x), sign(from.y, to.y))
}

/// Relative length on the map, with a diagonal close to 1.4 squares.
fn length(crossing: Crossing) -> u64 {
    match crossing {
        Crossing::Cardinal => 5,
        Crossing::Diagonal => 7,
        Crossing::Slope => 10,
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct Routes {
    labels: BTreeMap<Cell, Label>,
    /// Transit only, including allied squares and unsupported air.
    passing: BTreeSet<Cell>,
}

impl Routes {
    fn beyond_origin(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.labels
            .iter()
            .filter(|(_, label)| !label.arrivals.is_empty())
            .map(|(&cell, label)| Waypoint {
                cell,
                cost_feet: label.cost.0,
            })
    }

    /// Legal destinations exclude the origin. Return them in logical coordinate order.
    pub fn reachable(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.beyond_origin()
            .filter(|p| !self.passing.contains(&p.cell))
    }

    /// Transit cells that can appear only inside a path.
    pub fn passing(&self) -> impl Iterator<Item = Waypoint> + '_ {
        self.beyond_origin()
            .filter(|p| self.passing.contains(&p.cell))
    }

    /// Include the zero-cost origin and every waypoint through the destination.
    pub fn path_to(&self, destination: Cell) -> Option<Vec<Waypoint>> {
        if self.passing.contains(&destination) {
            return None;
        }
        let waypoint = |cell| {
            let cost_feet = self.labels.get(&cell)?.cost.0;
            Some(Waypoint { cell, cost_feet })
        };
        let arrivals = &self.labels.get(&destination)?.arrivals;
        let (&from, _) = arrivals.iter().min_by_key(|(&from, a)| (a.turns, from))?;
        let mut path = vec![waypoint(destination)?];
        let (mut cell, mut next) = (destination, Some(from));
        while let Some(previous) = next {
            path.push(waypoint(previous)?);
            next = self.labels.get(&cell)?.arrivals.get(&previous)?.before;
            cell = previous;
        }
        path.reverse();
        Some(path)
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
        self.search(start, size, budget_feet, occupants, false)
    }

    /// Only supported cells can end a flight. Air cells may appear inside its route.
    pub fn flight_routes(
        &self,
        start: Cell,
        size: Footprint,
        budget_feet: u32,
        occupants: &Occupants,
    ) -> Option<Routes> {
        self.air_bounds?;
        self.search(start, size, budget_feet, occupants, true)
    }

    fn search(
        &self,
        start: Cell,
        size: Footprint,
        budget_feet: u32,
        occupants: &Occupants,
        flying: bool,
    ) -> Option<Routes> {
        if !self.supports(start, size) || !occupants.allow_stopping(start, size) {
            return None;
        }
        let mut labels = BTreeMap::from([(start, Label::default())]);
        let mut queue = BinaryHeap::from([Reverse((Cost::default(), start))]);
        // Every step costs feet, so all arrivals at a cell are known before it is expanded.
        while let Some(Reverse((cost, from))) = queue.pop() {
            let (spent, walked) = cost;
            if cost != labels[&from].cost || spent == budget_feet {
                continue;
            }
            let neighbors = if flying {
                self.air_neighbors(from, size, occupants)
            } else {
                self.neighbors_among(from, size, occupants)
            };
            for (to, crossing) in neighbors {
                let multiplier = if !flying && self.difficult_entry(from, to, size) {
                    2
                } else {
                    1
                };
                let Some(total) = spent.checked_add(crossing.feet() * multiplier) else {
                    continue;
                };
                let cost = (total, walked + length(crossing));
                let best = labels.get(&to).map(|label| label.cost);
                if total > budget_feet || best.is_some_and(|best| best < cost) {
                    continue;
                }
                let arrival = labels[&from].leave(from, to);
                let label = labels.entry(to).or_default();
                if best != Some(cost) {
                    *label = Label {
                        cost,
                        ..Label::default()
                    };
                    queue.push(Reverse((cost, to)));
                }
                label.arrivals.insert(from, arrival);
            }
        }
        let passing = labels
            .keys()
            .filter(|&&cell| {
                !occupants.allow_stopping(cell, size) || (flying && !self.supports(cell, size))
            })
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

    fn cells(path: Vec<Waypoint>) -> Vec<(i32, i32)> {
        path.iter().map(|p| (p.cell.x, p.cell.y)).collect()
    }
    fn turns(path: &[(i32, i32)]) -> usize {
        let steps: Vec<_> = path
            .windows(2)
            .map(|p| (p[1].0 - p[0].0, p[1].1 - p[0].1))
            .collect();
        steps.windows(2).filter(|s| s[0] != s[1]).count()
    }

    #[test]
    fn equal_costs_take_a_straight_line_or_a_single_bend() {
        let floor = (0..11).flat_map(|x| (0..11).map(move |y| cell(x, y)));
        let g = SurfaceGraph::new(floor, [], []).unwrap();
        let routes = g.routes(cell(5, 5), ONE, 25).unwrap();
        for point in routes.reachable() {
            let (dx, dy) = (point.cell.x.abs_diff(5), point.cell.y.abs_diff(5));
            let path = cells(routes.path_to(point.cell).unwrap());
            let diagonals = path
                .windows(2)
                .filter(|p| p[0].0 != p[1].0 && p[0].1 != p[1].1)
                .count();
            assert_eq!(point.cost_feet, 5 * dx.max(dy));
            assert_eq!(diagonals, dx.min(dy) as usize, "{path:?}");
            let straight = dx == 0 || dy == 0 || dx == dy;
            assert_eq!(turns(&path), usize::from(!straight), "{path:?}");
        }
    }

    #[test]
    fn a_straight_line_through_an_ally_beats_an_equal_detour() {
        let floor = (0..4).flat_map(|x| (0..3).map(move |y| cell(x, y)));
        let g = SurfaceGraph::new(floor, [], []).unwrap();
        let path = |occupants: Occupants| {
            let routes = g.routes_among(cell(0, 1), ONE, 30, &occupants).unwrap();
            let path = routes.path_to(cell(3, 1)).unwrap();
            (path[path.len() - 1].cost_feet, cells(path))
        };
        let ally = Occupants::default().with_ally(cell(1, 1), ONE);
        assert_eq!(path(ally), (15, vec![(0, 1), (1, 1), (2, 1), (3, 1)]));
        let enemy = Occupants::default().with_other(cell(1, 1), ONE);
        let (cost, around) = path(enemy);
        assert_eq!(cost, 20);
        assert!(!around.contains(&(1, 1)));
    }

    #[test]
    fn feet_still_come_before_length_and_turns() {
        // The straight line is all difficult. The longer way round costs less.
        let floor = (0..5).flat_map(|x| (0..2).map(move |y| cell(x, y)));
        let g = SurfaceGraph::new(floor, [], [])
            .unwrap()
            .with_difficult((1..4).map(|x| cell(x, 0)));
        let path = g
            .routes(cell(0, 0), ONE, 60)
            .unwrap()
            .path_to(cell(4, 0))
            .unwrap();
        assert_eq!(path[path.len() - 1].cost_feet, 20);
        assert_eq!(cells(path), [(0, 0), (1, 1), (2, 1), (3, 1), (4, 0)]);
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
