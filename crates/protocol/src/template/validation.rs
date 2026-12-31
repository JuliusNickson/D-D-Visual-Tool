use super::*;
use std::collections::{BTreeMap, BTreeSet, HashSet};

pub const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    TooLarge,
    InvalidDocument,
    UnsupportedVersion,
    InvalidText,
    OutsideBounds,
    LimitExceeded,
    Empty,
    DuplicateSurface,
    DuplicateId,
    MissingSurface,
    InvalidEdgeState,
    DuplicateEdge,
    InvalidSlope,
    ReservedRun,
    ObstructedEntrance,
    InvalidFacing,
    Occupied,
    EdgeInsideProp,
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
pub struct Issue {
    pub path: String,
    pub problem: Problem,
}

impl Issue {
    fn new(path: impl Into<String>, problem: Problem) -> Self {
        Self {
            path: path.into(),
            problem,
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Warning {
    MissingSpawns,
    IsolatedAreas(usize),
    DisconnectedStarts,
}

#[derive(Debug)]
pub struct ValidatedTemplate {
    pub document: MapTemplate,
    pub warnings: Vec<Warning>,
    // Authoring geometry captured at validation time. Never serialized.
    walkable: BTreeSet<MapCell>,
    barriers: BTreeSet<Boundary>,
    links: BTreeMap<MapCell, Vec<MapCell>>,
}

impl ValidatedTemplate {
    pub fn walkable_cells(&self) -> impl Iterator<Item = MapCell> + '_ {
        self.walkable.iter().copied()
    }

    pub fn blocking_edges(&self) -> impl Iterator<Item = (MapCell, MapCell)> + '_ {
        self.barriers.iter().copied()
    }

    /// Every door with the pair of cells beside it and whether it starts open.
    pub fn doors(&self) -> impl Iterator<Item = (MapItemId, (MapCell, MapCell), bool)> + '_ {
        let edges = self.document.map_data.edges.iter();
        edges
            .filter(|e| e.kind == EdgeKind::Door)
            .map(|e| (e.id, edge_slot(e), e.state == EdgeState::Open))
    }

    /// Every obstacle that can break or fall, with the cells it occupies. An open door counts.
    /// A wall that was authored broken does not.
    pub fn breakable_edges(&self) -> impl Iterator<Item = (MapItemId, (MapCell, MapCell))> + '_ {
        let edges = self.document.map_data.edges.iter();
        edges
            .filter(|e| e.state != EdgeState::Broken)
            .map(|e| (e.id, edge_slot(e)))
    }

    pub fn breakable_props(&self) -> impl Iterator<Item = (MapItemId, Vec<MapCell>)> + '_ {
        let props = self.document.map_data.props.iter();
        props.map(|p| (p.id, prop_cells(p).collect()))
    }

    /// One pair per validated flight, ordered from the lower to the upper landing.
    pub fn slopes(&self) -> impl Iterator<Item = (MapCell, MapCell)> + '_ {
        self.links.iter().flat_map(|(&from, ends)| {
            ends.iter()
                .filter_map(move |&to| (from.z < to.z).then_some((from, to)))
        })
    }
}

fn clean(value: &mut String, limit: usize, path: &str) -> Result<(), Issue> {
    if value.chars().any(char::is_control) || !(1..=limit).contains(&value.trim().chars().count()) {
        return Err(Issue::new(path, Problem::InvalidText));
    }
    *value = value.trim().to_owned();
    Ok(())
}

/// Validate a portable, saved document. Partial editor drafts may still be empty.
pub fn parse_template(bytes: &[u8]) -> Result<ValidatedTemplate, Issue> {
    if bytes.len() > MAX_BYTES {
        return Err(Issue::new("$", Problem::TooLarge));
    }
    let doc: MapTemplate =
        serde_json::from_slice(bytes).map_err(|_| Issue::new("$", Problem::InvalidDocument))?;
    validate(doc)
}

type Boundary = (MapCell, MapCell);

// The unordered pair of adjacent cell centers identifies a unique grid edge,
// including perimeter edges whose second center is outside the board.
fn boundary(a: MapCell, b: MapCell) -> Boundary {
    (a.min(b), a.max(b))
}

fn offset(c: MapCell, dx: i32, dy: i32) -> MapCell {
    MapCell {
        x: c.x + dx,
        y: c.y + dy,
        ..c
    }
}

fn edge_slot(edge: &MapEdge) -> Boundary {
    let (dx, dy) = match edge.side {
        EdgeSide::PositiveX => (1, 0),
        EdgeSide::NegativeX => (-1, 0),
        EdgeSide::PositiveY => (0, 1),
        EdgeSide::NegativeY => (0, -1),
    };
    boundary(edge.at, offset(edge.at, dx, dy))
}

fn prop_cells(p: &MapProp) -> impl Iterator<Item = MapCell> {
    let end = match p.asset_id {
        PropAsset::DungeonCrate => None,
        PropAsset::TablePlaceholder if p.facing.is_multiple_of(2) => Some(offset(p.at, 1, 0)),
        PropAsset::TablePlaceholder => Some(offset(p.at, 0, 1)),
    };
    std::iter::once(p.at).chain(end)
}

fn validate(mut doc: MapTemplate) -> Result<ValidatedTemplate, Issue> {
    use Problem::*;
    if doc.schema_version != SCHEMA_VERSION {
        return Err(Issue::new("schemaVersion", UnsupportedVersion));
    }
    clean(&mut doc.name, 120, "name")?;
    let m = &mut doc.map_data;
    if !(1..=40).contains(&m.width) || !(1..=40).contains(&m.height) {
        return Err(Issue::new("mapData", OutsideBounds));
    }
    for (field, count, max) in [
        ("surfaces", m.surfaces.len(), 8192),
        ("edges", m.edges.len(), 4096),
        ("connections", m.connections.len(), 512),
        ("props", m.props.len(), 1024),
        ("spawns", m.spawns.len(), 128),
    ] {
        if count > max {
            return Err(Issue::new(format!("mapData.{field}"), LimitExceeded));
        }
    }
    if m.surfaces.is_empty() {
        return Err(Issue::new("mapData.surfaces", Empty));
    }
    let mut floors = BTreeSet::new();
    for (i, s) in m.surfaces.iter().enumerate() {
        let c = MapCell {
            x: s.x,
            y: s.y,
            z: s.z,
        };
        if !(0..m.width as i32).contains(&c.x)
            || !(0..m.height as i32).contains(&c.y)
            || !(-4..=8).contains(&c.z)
        {
            return Err(Issue::new(format!("mapData.surfaces[{i}]"), OutsideBounds));
        }
        if !floors.insert(c) {
            return Err(Issue::new(
                format!("mapData.surfaces[{i}]"),
                DuplicateSurface,
            ));
        }
    }
    // Check membership before doing arithmetic on any supplied position.
    let mut ids = HashSet::new();
    let mut supported = |id: MapItemId, at: MapCell, path: &str| {
        if !ids.insert(id) {
            return Err(Issue::new(path, DuplicateId));
        }
        if !floors.contains(&at) {
            return Err(Issue::new(path, MissingSurface));
        }
        Ok(())
    };
    let mut edges = BTreeSet::new();
    let mut barriers = BTreeSet::new();
    for (i, e) in m.edges.iter().enumerate() {
        let path = format!("mapData.edges[{i}]");
        supported(e.id, e.at, &path)?;
        let slot = edge_slot(e);
        if !edges.insert(slot) {
            return Err(Issue::new(path, DuplicateEdge));
        }
        match (e.kind, e.state) {
            (EdgeKind::Wall, EdgeState::Intact) | (EdgeKind::Door, EdgeState::Closed) => {
                barriers.insert(slot);
            }
            (EdgeKind::Wall, EdgeState::Broken) | (EdgeKind::Door, EdgeState::Open) => {}
            _ => return Err(Issue::new(path, InvalidEdgeState)),
        }
    }
    let mut runs = BTreeSet::new();
    let mut landings = BTreeSet::new();
    let mut links: BTreeMap<MapCell, Vec<MapCell>> = BTreeMap::new();
    for (i, link) in m.connections.iter().enumerate() {
        let path = format!("mapData.connections[{i}]");
        let (a, b) = (link.lower, link.upper);
        supported(link.id, a, &path)?;
        if !floors.contains(&b) {
            return Err(Issue::new(path, MissingSurface));
        }
        if b.z != a.z + 1 || !matches!((a.x.abs_diff(b.x), a.y.abs_diff(b.y)), (2, 0) | (0, 2)) {
            return Err(Issue::new(path, InvalidSlope));
        }
        for (from, to) in [(a, b), (b, a)] {
            let run = offset(from, (to.x - from.x) / 2, (to.y - from.y) / 2);
            if floors.contains(&run) || !runs.insert(run) {
                return Err(Issue::new(path, ReservedRun));
            }
            if edges.contains(&boundary(from, run)) {
                return Err(Issue::new(path, ObstructedEntrance));
            }
            landings.insert(from);
            links.entry(from).or_default().push(to);
        }
    }
    let mut props = BTreeSet::new();
    for (i, p) in m.props.iter().enumerate() {
        let path = format!("mapData.props[{i}]");
        supported(p.id, p.at, &path)?;
        if p.facing > 3 {
            return Err(Issue::new(path, InvalidFacing));
        }
        for c in prop_cells(p) {
            if !floors.contains(&c) {
                return Err(Issue::new(path, MissingSurface));
            }
            if landings.contains(&c) || !props.insert(c) {
                return Err(Issue::new(path, Occupied));
            }
        }
        if prop_cells(p)
            .nth(1)
            .is_some_and(|c| edges.contains(&boundary(p.at, c)))
        {
            return Err(Issue::new(path, EdgeInsideProp));
        }
    }
    let mut starts = BTreeSet::new();
    for (i, s) in m.spawns.iter_mut().enumerate() {
        let path = format!("mapData.spawns[{i}]");
        supported(s.id, s.at, &path)?;
        clean(&mut s.label, 60, &format!("{path}.label"))?;
        if s.facing > 3 {
            return Err(Issue::new(path, InvalidFacing));
        }
        if props.contains(&s.at) || !starts.insert(s.at) {
            return Err(Issue::new(path, Occupied));
        }
    }
    floors.retain(|c| !props.contains(c));
    let warnings = connectivity(floors.clone(), &starts, &barriers, &links);
    Ok(ValidatedTemplate {
        document: doc,
        warnings,
        walkable: floors,
        barriers,
        links,
    })
}

// Static authoring hints only. Count regions without assuming diagonals or climbing.
fn connectivity(
    mut remaining: BTreeSet<MapCell>,
    starts: &BTreeSet<MapCell>,
    barriers: &BTreeSet<Boundary>,
    links: &BTreeMap<MapCell, Vec<MapCell>>,
) -> Vec<Warning> {
    let mut areas = 0;
    let mut started = 0;
    while let Some(seed) = remaining.pop_first() {
        areas += 1;
        let mut has_start = false;
        let mut stack = vec![seed];
        while let Some(c) = stack.pop() {
            has_start |= starts.contains(&c);
            let adjacent = [(1, 0), (-1, 0), (0, 1), (0, -1)]
                .into_iter()
                .map(|(x, y)| offset(c, x, y));
            for next in adjacent.chain(links.get(&c).into_iter().flatten().copied()) {
                if !barriers.contains(&boundary(c, next)) && remaining.remove(&next) {
                    stack.push(next);
                }
            }
        }
        if has_start {
            started += 1;
        }
    }
    let mut warnings = Vec::new();
    if starts.is_empty() {
        warnings.push(Warning::MissingSpawns);
    }
    if areas > 1 {
        warnings.push(Warning::IsolatedAreas(areas));
    }
    if started > 1 {
        warnings.push(Warning::DisconnectedStarts);
    }
    warnings
}
