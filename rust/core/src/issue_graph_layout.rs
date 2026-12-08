use std::collections::HashMap;

use serde::Deserialize;

const GOLDEN_ANGLE: f64 = 2.399_963_229_728_653;
const LINK_DISTANCE: f64 = 112.0;
const CHARGE_DISTANCE: f64 = 520.0;
const MIN_ENERGY: f64 = 0.001;
const ENERGY_RETENTION: f64 = 0.977_237_220_955_810_7;
const MAX_COLLISION_DISTANCE: f64 = 42.0;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayoutNode {
    pub id: String,
    pub x: Option<f64>,
    pub y: Option<f64>,
    pub is_root: bool,
}

#[derive(Deserialize)]
pub struct LayoutLink {
    pub source: String,
    pub target: String,
}

#[derive(Clone, Copy, Default)]
struct Point {
    x: f64,
    y: f64,
}

impl Point {
    fn length_squared(self) -> f64 {
        self.x * self.x + self.y * self.y
    }

    fn difference(self, other: Self) -> Self {
        Self {
            x: self.x - other.x,
            y: self.y - other.y,
        }
    }

    fn scaled(self, scale: f64) -> Self {
        Self {
            x: self.x * scale,
            y: self.y * scale,
        }
    }

    fn add(self, offset: Self) -> Self {
        Self {
            x: self.x + offset.x,
            y: self.y + offset.y,
        }
    }

    fn bounded(self) -> Self {
        Self {
            x: self.x.clamp(-1_000_000_000.0, 1_000_000_000.0),
            y: self.y.clamp(-1_000_000_000.0, 1_000_000_000.0),
        }
    }

    fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite()
    }
}

fn layout_center(width: f64, height: f64) -> Point {
    Point {
        x: if width.is_finite() {
            width.max(0.0) * 0.5
        } else {
            480.0
        },
        y: if height.is_finite() {
            height.max(0.0) * 0.5
        } else {
            290.0
        },
    }
    .bounded()
}

pub fn initial_positions(width: f64, height: f64, count: usize) -> Vec<f32> {
    let center = layout_center(width, height);
    (0..count)
        .flat_map(|index| {
            let position = initial_position(center, index);
            [position.x as f32, position.y as f32]
        })
        .collect()
}

fn initial_position(center: Point, index: usize) -> Point {
    let angle = index as f64 * GOLDEN_ANGLE;
    let radius = 28.0 * ((index + 1) as f64).sqrt();
    center.add(Point {
        x: angle.cos() * radius,
        y: angle.sin() * radius,
    })
}

fn apart(a: Point, b: Point, left: usize, right: usize) -> Point {
    let delta = a.difference(b);
    if delta.length_squared() > 0.000_001 {
        return delta;
    }
    // Overlapping persisted coordinates still separate in a deterministic direction.
    let angle = ((left.min(right) ^ left.max(right).wrapping_mul(131)) % 360) as f64;
    let sign = if left < right { 0.1 } else { -0.1 };
    Point {
        x: angle.cos() * sign,
        y: angle.sin() * sign,
    }
}

struct Body {
    position: Point,
    velocity: Point,
    pinned: bool,
    radius: f64,
}

impl Body {
    fn predicted(&self) -> Point {
        self.position.add(self.velocity)
    }

    fn accelerate(&mut self, force: Point) {
        if !self.pinned {
            self.velocity = self.velocity.add(force);
        }
    }
}

struct Spring {
    source: usize,
    target: usize,
    bias: f64,
}

#[derive(Clone, Copy)]
struct Square {
    min: Point,
    extent: f64,
}

impl Square {
    fn enclosing(points: &[Point]) -> Self {
        let mut min = points.first().copied().unwrap_or_default();
        let mut max = min;
        for &point in points {
            min.x = min.x.min(point.x);
            min.y = min.y.min(point.y);
            max.x = max.x.max(point.x);
            max.y = max.y.max(point.y);
        }
        Self {
            min,
            extent: (max.x - min.x).max(max.y - min.y).max(1.0),
        }
    }

    fn distance_squared(self, point: Point) -> f64 {
        let max = self.min.add(Point {
            x: self.extent,
            y: self.extent,
        });
        point
            .difference(Point {
                x: point.x.clamp(self.min.x, max.x),
                y: point.y.clamp(self.min.y, max.y),
            })
            .length_squared()
    }

    fn split(self) -> [Self; 4] {
        let extent = self.extent * 0.5;
        [
            Self {
                min: self.min,
                extent,
            },
            Self {
                min: self.min.add(Point { x: 0.0, y: extent }),
                extent,
            },
            Self {
                min: self.min.add(Point { x: extent, y: 0.0 }),
                extent,
            },
            Self {
                min: self.min.add(Point {
                    x: extent,
                    y: extent,
                }),
                extent,
            },
        ]
    }
}

struct Cell {
    square: Square,
    start: usize,
    end: usize,
    center: Point,
    children: [Option<usize>; 4],
}

struct SpatialTree {
    order: Vec<usize>,
    cells: Vec<Cell>,
}

impl SpatialTree {
    fn new(points: &[Point]) -> Self {
        let mut tree = Self {
            order: (0..points.len()).collect(),
            cells: Vec::with_capacity(points.len().div_ceil(4)),
        };
        tree.build(points, Square::enclosing(points), 0, points.len());
        tree
    }

    fn build(
        &mut self,
        points: &[Point],
        square: Square,
        start: usize,
        end: usize,
    ) -> Option<usize> {
        if start == end {
            return None;
        }
        let center = self.order[start..end]
            .iter()
            .fold(Point::default(), |sum, &index| sum.add(points[index]))
            .scaled(1.0 / (end - start) as f64);
        let id = self.cells.len();
        self.cells.push(Cell {
            square,
            start,
            end,
            center,
            children: [None; 4],
        });
        if end - start <= 8 || square.extent < 0.5 {
            return Some(id);
        }
        let squares = square.split();
        let x_cut = squares[2].min.x;
        let y_cut = squares[1].min.y;
        let middle = self.partition(start, end, |index| points[index].x < x_cut);
        let north_west = self.partition(start, middle, |index| points[index].y < y_cut);
        let north_east = self.partition(middle, end, |index| points[index].y < y_cut);
        let ranges = [
            (start, north_west),
            (north_west, middle),
            (middle, north_east),
            (north_east, end),
        ];
        self.cells[id].children = std::array::from_fn(|child| {
            let (start, end) = ranges[child];
            self.build(points, squares[child], start, end)
        });
        Some(id)
    }

    fn partition(&mut self, start: usize, end: usize, before_cut: impl Fn(usize) -> bool) -> usize {
        let mut boundary = start;
        for index in start..end {
            if before_cut(self.order[index]) {
                self.order.swap(index, boundary);
                boundary += 1;
            }
        }
        boundary
    }

    fn repulsion(&self, points: &[Point], index: usize, cell: usize) -> Point {
        let position = points[index];
        let cell = &self.cells[cell];
        let nearest = cell.square.distance_squared(position);
        if nearest > CHARGE_DISTANCE * CHARGE_DISTANCE {
            return Point::default();
        }
        let delta = position.difference(cell.center);
        let distance = delta.length_squared();
        let approx = nearest > 0.0
            && distance * 0.81 > cell.square.extent * cell.square.extent
            && distance < CHARGE_DISTANCE * CHARGE_DISTANCE;
        if approx {
            return delta.scaled((cell.end - cell.start) as f64 / distance.max(1.0));
        }
        if cell.children.iter().any(Option::is_some) {
            return cell
                .children
                .iter()
                .flatten()
                .fold(Point::default(), |force, &child| {
                    force.add(self.repulsion(points, index, child))
                });
        }
        self.order[cell.start..cell.end]
            .iter()
            .filter(|&&other| other != index)
            .fold(Point::default(), |force, &other| {
                let delta = apart(position, points[other], index, other);
                let distance = delta.length_squared();
                if distance < CHARGE_DISTANCE * CHARGE_DISTANCE {
                    force.add(delta.scaled(1.0 / distance.max(1.0)))
                } else {
                    force
                }
            })
    }

    fn visit_near(&self, position: Point, cell: usize, visit: &mut impl FnMut(usize)) {
        let cell = &self.cells[cell];
        if cell.square.distance_squared(position) > MAX_COLLISION_DISTANCE * MAX_COLLISION_DISTANCE
        {
            return;
        }
        if cell.children.iter().any(Option::is_some) {
            for &child in cell.children.iter().flatten() {
                self.visit_near(position, child, visit);
            }
        } else {
            for &index in &self.order[cell.start..cell.end] {
                visit(index);
            }
        }
    }
}

/// Owns positions, forces and cooling. The Webview and Worker supply a frame clock.
pub struct Layout {
    bodies: Vec<Body>,
    lookup: HashMap<String, usize>,
    springs: Vec<Spring>,
    center: Point,
    energy: f64,
    target_energy: f64,
}

impl Layout {
    pub fn new(nodes: Vec<LayoutNode>, links: Vec<LayoutLink>, width: f64, height: f64) -> Self {
        let center = layout_center(width, height);
        let mut lookup = HashMap::with_capacity(nodes.len());
        let bodies = nodes
            .into_iter()
            .enumerate()
            .map(|(index, node)| {
                lookup.insert(node.id, index);
                let default = initial_position(center, index);
                let position = Point {
                    x: node.x.filter(|x| x.is_finite()).unwrap_or(default.x),
                    y: node.y.filter(|y| y.is_finite()).unwrap_or(default.y),
                }
                .bounded();
                Body {
                    position,
                    velocity: Point::default(),
                    pinned: false,
                    radius: if node.is_root { 21.0 } else { 20.0 },
                }
            })
            .collect::<Vec<_>>();

        let mut degrees = vec![0; bodies.len()];
        let mut connections = Vec::with_capacity(links.len());
        for link in links {
            if let (Some(&source), Some(&target)) =
                (lookup.get(&link.source), lookup.get(&link.target))
                && source != target
            {
                degrees[source] += 1;
                degrees[target] += 1;
                connections.push((source, target));
            }
        }
        let springs = connections
            .into_iter()
            .map(|(source, target)| Spring {
                source,
                target,
                bias: f64::from(degrees[source]) / f64::from(degrees[source] + degrees[target]),
            })
            .collect();
        Self {
            bodies,
            lookup,
            springs,
            center,
            energy: 1.0,
            target_energy: 0.0,
        }
    }

    pub fn positions(&self) -> Vec<f32> {
        self.bodies
            .iter()
            .flat_map(|body| [body.position.x as f32, body.position.y as f32])
            .collect()
    }

    pub fn wake(&mut self) {
        self.energy = self.energy.max(0.16);
    }

    pub fn pin(&mut self, id: &str, x: f64, y: f64, release: bool) {
        let Some(&index) = self.lookup.get(id) else {
            return;
        };
        let position = Point { x, y };
        if !position.is_finite() {
            return;
        }
        let body = &mut self.bodies[index];
        body.position = position.bounded();
        body.velocity = Point::default();
        body.pinned = !release;
        self.target_energy = if self.bodies.iter().any(|item| item.pinned) {
            0.17
        } else {
            0.0
        };
        self.energy = self.energy.max(if release { 0.22 } else { 0.17 });
    }

    pub fn reset(&mut self) {
        for (index, body) in self.bodies.iter_mut().enumerate() {
            body.position = initial_position(self.center, index);
            body.velocity = Point::default();
            body.pinned = false;
        }
        self.energy = 1.0;
        self.target_energy = 0.0;
    }

    pub fn tick(&mut self) -> bool {
        if self.bodies.is_empty() || self.energy < MIN_ENERGY {
            return false;
        }
        self.energy = self.target_energy + (self.energy - self.target_energy) * ENERGY_RETENTION;

        let points: Vec<_> = self.bodies.iter().map(|body| body.position).collect();
        let tree = SpatialTree::new(&points);
        for (index, body) in self.bodies.iter_mut().enumerate() {
            let force = tree
                .repulsion(&points, index, 0)
                .scaled(self.energy * 205.0);
            body.accelerate(force);
        }

        for spring in &self.springs {
            let a = &self.bodies[spring.source];
            let b = &self.bodies[spring.target];
            let delta = apart(b.predicted(), a.predicted(), spring.target, spring.source);
            let distance = delta.length_squared().sqrt();
            let force = delta.scaled((distance - LINK_DISTANCE) / distance * self.energy * 0.34);
            self.bodies[spring.source].accelerate(force.scaled(1.0 - spring.bias));
            self.bodies[spring.target].accelerate(force.scaled(-spring.bias));
        }

        let center = points
            .iter()
            .fold(Point::default(), |sum, &point| sum.add(point))
            .scaled(1.0 / points.len() as f64);
        let offset = self.center.difference(center);
        for body in self.bodies.iter_mut().filter(|body| !body.pinned) {
            body.position = body.position.add(offset);
        }

        self.collide();
        self.collide();
        for body in self.bodies.iter_mut().filter(|body| !body.pinned) {
            body.velocity = body.velocity.scaled(0.6);
            body.position = body.position.add(body.velocity).bounded();
        }
        self.energy >= MIN_ENERGY
    }

    fn collide(&mut self) {
        let points: Vec<_> = self.bodies.iter().map(Body::predicted).collect();
        let tree = SpatialTree::new(&points);
        for (index, &position) in points.iter().enumerate() {
            tree.visit_near(position, 0, &mut |other| {
                if other <= index {
                    return;
                }
                let a = &self.bodies[index];
                let b = &self.bodies[other];
                let delta = apart(a.predicted(), b.predicted(), index, other);
                let distance_squared = delta.length_squared();
                let radius = a.radius + b.radius;
                if distance_squared >= radius * radius {
                    return;
                }
                let distance = distance_squared.sqrt();
                let force = delta.scaled((radius - distance) / distance);
                let balance = b.radius / radius;
                let a_balance = if b.pinned { 1.0 } else { balance };
                let b_balance = if a.pinned { 1.0 } else { 1.0 - balance };
                self.bodies[index].accelerate(force.scaled(a_balance));
                self.bodies[other].accelerate(force.scaled(-b_balance));
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlapping_nodes_separate_while_dragged_nodes_stay_fixed_and_reset_recovers_the_seed() {
        let nodes = (0..20)
            .map(|i| LayoutNode {
                id: i.to_string(),
                x: Some(120.0),
                y: Some(90.0),
                is_root: true,
            })
            .collect();
        let mut layout = Layout::new(nodes, vec![], 320.0, 300.0);
        layout.pin("0", 120.0, 90.0, false);
        for _ in 0..40 {
            assert!(layout.tick());
        }
        let positions = layout.positions();
        assert_eq!(&positions[..2], &[120.0, 90.0]);
        assert!(
            positions
                .chunks_exact(2)
                .skip(1)
                .all(|pair| pair.iter().all(|value| value.is_finite()) && pair != [120.0, 90.0])
        );
        layout.pin("0", 120.0, 90.0, true);
        assert!((0..340).any(|_| !layout.tick()));
        layout.reset();
        assert_eq!(&layout.positions()[..2], &[188.0, 150.0]);
        assert!(layout.tick());
    }
}
