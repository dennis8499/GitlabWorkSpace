export interface LayoutNode { id: string; x?: number; y?: number; isRoot: boolean }
export interface LayoutEdge { source: string; target: string }

const bound = (n: number) => Math.max(-1e9, Math.min(1e9, n));
const center = (size: number, fallback: number) => Number.isFinite(size) ? bound(Math.max(0, size) * 0.5) : fallback;
const goldenAngle = 2.399963229728653;
const chargeRange2 = 520 ** 2;
const minEnergy = 0.001;

function initial(x: number, y: number, index: number) {
  const angle = index * goldenAngle, radius = 28 * Math.sqrt(index + 1);
  return { x: x + Math.cos(angle) * radius, y: y + Math.sin(angle) * radius };
}

export function initialPositions(width: number, height: number, count: number): Float32Array {
  const x = center(width, 480), y = center(height, 290);
  const positions = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const point = initial(x, y, i);
    positions[2 * i] = point.x;
    positions[2 * i + 1] = point.y;
  }
  return positions;
}

interface Body {
  x: number; y: number; vx: number; vy: number; pinned: boolean; radius: number;
}
interface Cell {
  x: number; y: number; size: number; cx: number; cy: number; start: number; end: number; children: number[];
}

// Avoid random jitter so saved, overlapping coordinates separate identically in either execution mode.
function separation(i: number, j: number) {
  const angle = ((Math.min(i, j) ^ (Math.max(i, j) * 131)) >>> 0) % 360;
  const sign = i < j ? 0.1 : -0.1;
  return { x: Math.cos(angle) * sign, y: Math.sin(angle) * sign };
}

/** Reuse the partition buffer and quadtree cells across simulation steps. */
class SpatialTree {
  private readonly order: Uint32Array;
  private readonly cells: Cell[] = [];
  private used = 0;
  readonly x: Float64Array;
  readonly y: Float64Array;

  constructor(count: number) {
    this.order = new Uint32Array(count);
    this.x = new Float64Array(count);
    this.y = new Float64Array(count);
  }

  rebuild(nodes: Body[], predicted: boolean) {
    this.used = 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < nodes.length; i++) {
      const body = nodes[i];
      const x = body.x + (predicted ? body.vx : 0), y = body.y + (predicted ? body.vy : 0);
      this.x[i] = x; this.y[i] = y; this.order[i] = i;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    return this.build(minX, minY, Math.max(1, maxX - minX, maxY - minY), 0, nodes.length);
  }

  private partition(start: number, end: number, axis: Float64Array, cut: number) {
    let split = start;
    for (let i = start; i < end; i++) {
      const id = this.order[i];
      if (axis[id] < cut) {
        this.order[i] = this.order[split];
        this.order[split++] = id;
      }
    }
    return split;
  }

  private build(x: number, y: number, size: number, start: number, end: number): Cell {
    const index = this.used++;
    const cell = this.cells[index] ??= { x, y, size, cx: 0, cy: 0, start, end, children: [] };
    let cx = 0, cy = 0;
    for (let i = start; i < end; i++) { cx += this.x[this.order[i]]; cy += this.y[this.order[i]]; }
    cell.x = x; cell.y = y; cell.size = size; cell.start = start; cell.end = end;
    cell.cx = cx * (1 / (end - start)); cell.cy = cy * (1 / (end - start));
    cell.children.length = 0;
    if (end - start > 8 && size >= 0.5) {
      const half = size / 2;
      const middle = this.partition(start, end, this.x, x + half);
      const west = this.partition(start, middle, this.y, y + half);
      const east = this.partition(middle, end, this.y, y + half);
      const add = (left: number, top: number, a: number, b: number) => {
        if (a >= b) return;
        cell.children.push(this.used);
        this.build(left, top, half, a, b);
      };
      add(x, y, start, west); add(x, y + half, west, middle);
      add(x + half, y, middle, east); add(x + half, y + half, east, end);
    }
    return cell;
  }

  visit(i: number, collision: boolean, apply: (j: number, dx: number, dy: number, weight: number) => void, index = 0) {
    const cell = this.cells[index], x = this.x[i], y = this.y[i];
    const gapX = Math.max(0, cell.x - x, x - (cell.x + cell.size));
    const gapY = Math.max(0, cell.y - y, y - (cell.y + cell.size));
    const nearest = gapX * gapX + gapY * gapY;
    if (nearest > (collision ? 42 ** 2 : chargeRange2)) return;
    if (!collision && nearest > 0) {
      const dx = x - cell.cx, dy = y - cell.cy, distance = dx * dx + dy * dy;
      if (distance * 0.81 > cell.size * cell.size && distance < chargeRange2) {
        apply(-1, dx, dy, cell.end - cell.start);
        return;
      }
    }
    if (cell.children.length) {
      for (const child of cell.children) this.visit(i, collision, apply, child);
    } else {
      for (let k = cell.start; k < cell.end; k++) {
        const j = this.order[k];
        if (collision ? j > i : j !== i) apply(j, x - this.x[j], y - this.y[j], 1);
      }
    }
  }
}

/** Shared by the inline Worker and the requestAnimationFrame fallback. */
export class IssueGraphLayout {
  private readonly bodies: Body[];
  private readonly lookup = new Map<string, number>();
  private readonly springs: { source: number; target: number; bias: number }[] = [];
  private readonly tree: SpatialTree;
  private readonly cx: number;
  private readonly cy: number;
  private energy = 1;
  private targetEnergy = 0;

  constructor(nodes: LayoutNode[], links: LayoutEdge[], width: number, height: number) {
    this.cx = center(width, 480); this.cy = center(height, 290);
    this.tree = new SpatialTree(nodes.length);
    this.bodies = nodes.map((node, i) => {
      this.lookup.set(node.id, i);
      const fallback = initial(this.cx, this.cy, i);
      return { x: bound(Number.isFinite(node.x) ? node.x! : fallback.x), y: bound(Number.isFinite(node.y) ? node.y! : fallback.y),
        vx: 0, vy: 0, pinned: false, radius: node.isRoot ? 21 : 20 };
    });
    const degree = new Uint32Array(nodes.length);
    for (const link of links) {
      const source = this.lookup.get(link.source), target = this.lookup.get(link.target);
      if (source === undefined || target === undefined || source === target) continue;
      degree[source]++; degree[target]++;
      this.springs.push({ source, target, bias: 0 });
    }
    for (const edge of this.springs) edge.bias = degree[edge.source] / (degree[edge.source] + degree[edge.target]);
  }

  positions(): Float32Array<ArrayBuffer> {
    // The worker transfers this buffer. Simulation state must remain owned by the layout.
    const result = new Float32Array(this.bodies.length * 2);
    for (let i = 0; i < this.bodies.length; i++) {
      result[2 * i] = this.bodies[i].x;
      result[2 * i + 1] = this.bodies[i].y;
    }
    return result;
  }

  wake() { this.energy = Math.max(this.energy, 0.16); }

  pin(id: string, x: number, y: number, release: boolean) {
    const index = this.lookup.get(id);
    if (index === undefined || !Number.isFinite(x) || !Number.isFinite(y)) return;
    Object.assign(this.bodies[index], { x: bound(x), y: bound(y), vx: 0, vy: 0, pinned: !release });
    this.targetEnergy = this.bodies.some(body => body.pinned) ? 0.17 : 0;
    this.energy = Math.max(this.energy, release ? 0.22 : 0.17);
  }

  reset() {
    this.bodies.forEach((body, i) => Object.assign(body, initial(this.cx, this.cy, i), { vx: 0, vy: 0, pinned: false }));
    this.energy = 1; this.targetEnergy = 0;
  }

  private adjust(i: number, j: number, bias?: number) {
    const a = this.bodies[i], b = this.bodies[j];
    let dx = (a.x + a.vx) - (b.x + b.vx), dy = (a.y + a.vy) - (b.y + b.vy);
    if (dx * dx + dy * dy <= 1e-6) ({ x: dx, y: dy } = separation(i, j));
    const distance = Math.sqrt(dx * dx + dy * dy);
    const radius = a.radius + b.radius;
    if (bias === undefined && distance >= radius) return;
    const scale = bias === undefined ? (radius - distance) / distance : (112 - distance) / distance * this.energy * 0.34;
    const balance = bias ?? a.radius / radius;
    const left = bias === undefined && b.pinned ? 1 : 1 - balance;
    const right = bias === undefined && a.pinned ? 1 : balance;
    if (!a.pinned) { a.vx += dx * scale * left; a.vy += dy * scale * left; }
    if (!b.pinned) { b.vx -= dx * scale * right; b.vy -= dy * scale * right; }
  }

  tick(): boolean {
    if (!this.bodies.length || this.energy < minEnergy) return false;
    this.energy = this.targetEnergy + (this.energy - this.targetEnergy) * 0.9772372209558107;
    const root = this.tree.rebuild(this.bodies, false);
    const offsetX = this.cx - root.cx, offsetY = this.cy - root.cy;
    this.bodies.forEach((body, i) => {
      if (body.pinned) return;
      let fx = 0, fy = 0;
      this.tree.visit(i, false, (j, dx, dy, weight) => {
        if (j >= 0 && dx * dx + dy * dy <= 1e-6) ({ x: dx, y: dy } = separation(i, j));
        const distance = dx * dx + dy * dy;
        if (distance >= chargeRange2) return;
        const strength = weight / Math.max(1, distance);
        fx += dx * strength; fy += dy * strength;
      });
      body.vx += fx * (this.energy * 205); body.vy += fy * (this.energy * 205);
    });
    for (const { source, target, bias } of this.springs) this.adjust(source, target, bias);
    for (const body of this.bodies) if (!body.pinned) { body.x += offsetX; body.y += offsetY; }
    for (let pass = 0; pass < 2; pass++) {
      this.tree.rebuild(this.bodies, true);
      for (let i = 0; i < this.bodies.length; i++) this.tree.visit(i, true, j => this.adjust(i, j));
    }
    for (const body of this.bodies) if (!body.pinned) {
      body.vx *= 0.6; body.vy *= 0.6;
      body.x = bound(body.x + body.vx); body.y = bound(body.y + body.vy);
    }
    return this.energy >= minEnergy;
  }
}
