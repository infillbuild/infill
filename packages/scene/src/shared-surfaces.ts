import { Box3, BufferGeometry, Float32BufferAttribute, Triangle, Vector3 } from "three";

// Saved positions are Float32 millimetres. Allow rounding at printer scale,
// without merging nearby parallel walls or opposite sides of a contact.
const tolerance = 0.0001;

function triangles(geometry: BufferGeometry, visit: (t: Triangle, i: number) => void) {
    const position = geometry.getAttribute("position");
    const index = geometry.getIndex();
    const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
    const point = (i: number) => points[index ? index.getX(i) : i]!;
    for (let i = 0; i < (index?.count ?? position.count); i += 3) visit(new Triangle(point(i), point(i + 1), point(i + 2)), i);
}

type Face = { triangle: Triangle; bounds: Box3; normal: Vector3 };
type Search = (bounds: Box3, visit: (face: Face) => void) => void;

// Small bounding volume hierarchy over the previous surface. Limit the
// triangle clipping work to patches in the same place.
function indexFaces(faces: Face[]): Search {
    const box = new Box3();
    for (const face of faces) box.union(face.bounds);
    if (faces.length <= 8)
        return (bounds, visit) => {
            for (const face of faces) if (face.bounds.intersectsBox(bounds)) visit(face);
        };
    const { x, y, z } = box.getSize(new Vector3());
    const axis = x >= y && x >= z ? "x" : y >= z ? "y" : "z";
    const center = (f: Face) => f.bounds.min[axis] + f.bounds.max[axis];
    faces.sort((a, b) => center(a) - center(b));
    const mid = faces.length >> 1;
    const left = indexFaces(faces.slice(0, mid)),
        right = indexFaces(faces.slice(mid));
    return (bounds, visit) => {
        if (!box.intersectsBox(bounds)) return;
        left(bounds, visit);
        right(bounds, visit);
    };
}

// Partition a convex polygon against a triangle, peeling off the outside
// pieces at each edge. A shared patch is emitted once, on the newer side.
function partition(polygon: Vector3[], face: Face) {
    const { a, b, c } = face.triangle;
    const n = face.normal;
    const outside: Vector3[][] = [];
    let inside = polygon;
    let start = c;
    for (const end of [a, b, c]) {
        const inward = new Vector3().subVectors(start, end).cross(n);
        const offset = inward.dot(start);
        const keep: Vector3[] = [],
            cut: Vector3[] = [];
        let prev = inside.at(-1)!;
        let d = inward.dot(prev) - offset;
        for (const point of inside) {
            const next = inward.dot(point) - offset;
            if (d * next < 0) {
                const hit = prev.clone().lerp(point, d / (d - next));
                keep.push(hit);
                cut.push(hit);
            }
            if (next >= 0) keep.push(point);
            if (next <= 0) cut.push(point);
            prev = point;
            d = next;
        }
        if (keep.length < 3) return null;
        if (cut.length >= 3) outside.push(cut);
        inside = keep;
        start = end;
    }
    return { inside, outside };
}

function surface() {
    const positions: number[] = [],
        normals: number[] = [];
    const patch = new Triangle(),
        weights = new Vector3(),
        normal = new Vector3();
    return {
        append(polygon: Vector3[], t: Triangle, ns: Vector3[]) {
            for (let i = 2; i < polygon.length; i++) {
                patch.set(polygon[0]!, polygon[i - 1]!, polygon[i]!);
                if (patch.getArea() <= 1e-12) continue;
                for (const point of [patch.a, patch.b, patch.c]) {
                    positions.push(point.x, point.y, point.z);
                    t.getBarycoord(point, weights);
                    normal.copy(ns[0]!).multiplyScalar(weights.x).addScaledVector(ns[1]!, weights.y).addScaledVector(ns[2]!, weights.z).normalize();
                    normals.push(normal.x, normal.y, normal.z);
                }
            }
        },
        geometry() {
            if (!positions.length) return null;
            const geometry = new BufferGeometry();
            geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
            geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
            return geometry;
        },
    };
}

// Subtract the portion of a ghost edge lying on the other surface.
function subtractEdge(a: Vector3, b: Vector3, face: Face) {
    const { triangle, normal } = face;
    const plane = normal.dot(triangle.a);
    if (Math.abs(normal.dot(a) - plane) > tolerance || Math.abs(normal.dot(b) - plane) > tolerance) return null;
    let low = 0,
        high = 1;
    let start = triangle.c;
    for (const end of [triangle.a, triangle.b, triangle.c]) {
        const inward = new Vector3().subVectors(start, end).cross(normal).normalize();
        const offset = inward.dot(start) - tolerance;
        const x = inward.dot(a) - offset,
            y = inward.dot(b) - offset;
        if (x < 0 && y < 0) return null;
        if (x < 0) low = Math.max(low, x / (x - y));
        if (y < 0) high = Math.min(high, x / (x - y));
        start = end;
    }
    if (low >= high) return null;
    const outside: [Vector3, Vector3][] = [];
    if (low > 0) outside.push([a, a.clone().lerp(b, low)]);
    if (high < 1) outside.push([a.clone().lerp(b, high), b]);
    return outside;
}

/** Index the other version once per changed part, in assembly coordinates. */
export function sharedSurfaces(other: BufferGeometry[]) {
    const faces: Face[] = [];
    for (const mesh of other)
        triangles(mesh, (t) => {
            if (t.getArea() > 1e-12)
                faces.push({ triangle: t, normal: t.getNormal(new Vector3()), bounds: new Box3().setFromPoints([t.a, t.b, t.c]).expandByScalar(tolerance) });
        });
    const search = indexFaces(faces);
    const bounds = new Box3();
    return {
        split(mesh: BufferGeometry, includeShared = true) {
            const shared = surface(),
                unique = surface();
            const normal = new Vector3();
            const ns = [new Vector3(), new Vector3(), new Vector3()];
            const normals = mesh.getAttribute("normal");
            const index = mesh.getIndex();
            triangles(mesh, (t, i) => {
                t.getNormal(normal);
                ns.forEach((n, k) => n.fromBufferAttribute(normals, index ? index.getX(i + k) : i + k));
                const points = [t.a, t.b, t.c];
                let remaining = [points];
                search(bounds.setFromPoints(points), (face) => {
                    if (!remaining.length || normal.dot(face.normal) < 0.999999) return;
                    const offset = face.normal.dot(face.triangle.a);
                    if (points.some((p) => Math.abs(face.normal.dot(p) - offset) > tolerance)) return;
                    remaining = remaining.flatMap((polygon) => {
                        const split = partition(polygon, face);
                        if (!split) return [polygon];
                        if (includeShared) shared.append(split.inside, t, ns);
                        return split.outside;
                    });
                });
                for (const polygon of remaining) unique.append(polygon, t, ns);
            });
            return { shared: shared.geometry(), unique: unique.geometry() };
        },
        edges(mesh: BufferGeometry) {
            const points = mesh.getAttribute("position");
            const positions: number[] = [];
            for (let i = 0; i < points.count; i += 2) {
                const a = new Vector3().fromBufferAttribute(points, i),
                    b = new Vector3().fromBufferAttribute(points, i + 1);
                let segments: [Vector3, Vector3][] = [[a, b]];
                search(bounds.setFromPoints([a, b]), (face) => {
                    segments = segments.flatMap((pair) => subtractEdge(pair[0], pair[1], face) ?? [pair]);
                });
                for (const [p, q] of segments) positions.push(p.x, p.y, p.z, q.x, q.y, q.z);
            }
            if (!positions.length) return null;
            return new BufferGeometry().setAttribute("position", new Float32BufferAttribute(positions, 3));
        },
    };
}
