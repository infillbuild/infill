import * as THREE from "three";

/** One part of a packed model (see apps/web/scripts/pack-mesh.ts), placed as assembled, in mm, Z up. */
export type PartAsset = {
    name: string;
    geometry: THREE.BufferGeometry;
    /** Triangle positions and indices, kept on the CPU to cut the layer contour. */
    positions: Float32Array;
    indices: Uint16Array;
    /** B-rep edges as line segment endpoints (xyz xyz …). */
    edges: Float32Array;
    zMin: number;
    zMax: number;
    /** The first triangle on a curved face; the flat faces' triangles come before it. */
    curvedFrom: number;
};

export type MeshAsset = { parts: PartAsset[]; box: THREE.Box3 };

type Header = {
    scale: number;
    parts: {
        name: string;
        vertStart: number;
        vertCount: number;
        triStart: number;
        triCount: number;
        edgeStart: number;
        edgeCount: number;
        curvedFrom: number;
    }[];
    counts: { positions: number; indices: number; edges: number };
};

const cache = new Map<string, Promise<MeshAsset>>();

export function loadMeshAsset(url: string): Promise<MeshAsset> {
    let pending = cache.get(url);
    if (!pending) {
        pending = fetch(url)
            .then((res) => {
                if (!res.ok || !res.body) throw new Error(`${url}: ${res.status}`);
                // The files are gzipped as they are (scripts/site_models.py), whatever the server does.
                return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
            })
            .then(decode);
        cache.set(url, pending);
    }
    return pending;
}

function decode(buffer: ArrayBuffer): MeshAsset {
    const headerLength = new DataView(buffer).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, headerLength))) as Header;
    const align = (n: number) => Math.ceil(n / 4) * 4;
    let offset = 4 + headerLength;
    const positions = new Int16Array(buffer, offset, header.counts.positions);
    offset = align(offset + positions.byteLength);
    const indices = new Uint16Array(buffer, offset, header.counts.indices);
    offset = align(offset + indices.byteLength);
    const edges = new Int16Array(buffer, offset, header.counts.edges);
    const s = 1 / header.scale;

    const box = new THREE.Box3();
    const parts = header.parts.map((p): PartAsset => {
        const pos = new Float32Array(p.vertCount * 3);
        for (let i = 0; i < pos.length; i++) pos[i] = positions[p.vertStart * 3 + i]! * s;
        const idx = indices.slice(p.triStart * 3, (p.triStart + p.triCount) * 3);
        const edge = new Float32Array(p.edgeCount * 6);
        for (let i = 0; i < edge.length; i++) edge[i] = edges[p.edgeStart * 6 + i]! * s;

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        geometry.setIndex(new THREE.BufferAttribute(idx, 1));
        // Each B-rep face has its own vertices, so normals stay sharp between faces and smooth across curved ones.
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        const partBox = geometry.boundingBox!;
        box.union(partBox);
        return {
            name: p.name,
            geometry,
            positions: pos,
            indices: idx,
            edges: edge,
            zMin: partBox.min.z,
            zMax: partBox.max.z,
            curvedFrom: p.curvedFrom,
        };
    });
    return { parts, box };
}

/** Where the plane z = h cuts the part's triangles, as line segment endpoints. */
export function contourAt(part: PartAsset, h: number, out: number[]): void {
    const { positions: p, indices: idx } = part;
    const hits: number[] = [];
    for (let t = 0; t < idx.length; t += 3) {
        hits.length = 0;
        for (let e = 0; e < 3; e++) {
            const a = idx[t + e]! * 3;
            const b = idx[t + ((e + 1) % 3)]! * 3;
            const [ax, ay, az] = [p[a]!, p[a + 1]!, p[a + 2]!];
            const [bx, by, bz] = [p[b]!, p[b + 1]!, p[b + 2]!];
            const za = az - h;
            const zb = bz - h;
            if ((za < 0 && zb >= 0) || (za >= 0 && zb < 0)) {
                const k = za / (za - zb);
                hits.push(ax + (bx - ax) * k, ay + (by - ay) * k, h);
            }
        }
        if (hits.length === 6) out.push(...hits);
    }
}

const creaseCache = new WeakMap<PartAsset, Float32Array>();

/**
 * The mesh edges inside curved faces: where two triangles of one curved B-rep face meet. Each is a, b and the two
 * triangles' normals (12 floats). A curved face's silhouette runs along these, where one triangle faces the viewer and
 * the other faces away. Flat faces have none, so only triangles from `curvedFrom` on count (the model file says which
 * faces are curved: from the mesh alone, rounding to 0.01 mm makes flat faces look slightly bent). Each B-rep face has
 * its own vertices, so triangles only share an edge within a face, and the face's real edges are drawn already.
 */
export function creasesOf(part: PartAsset): Float32Array {
    const cached = creaseCache.get(part);
    if (cached) return cached;
    const { positions: p, indices: idx } = part;
    const normals = new Float32Array(idx.length); // one per triangle, xyz
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let t = 0; t < idx.length; t += 3) {
        a.fromArray(p, idx[t]! * 3);
        b.fromArray(p, idx[t + 1]! * 3);
        c.fromArray(p, idx[t + 2]! * 3);
        c.sub(b).cross(a.sub(b)).normalize();
        normals.set([c.x, c.y, c.z], t);
    }
    const first = new Map<number, number>(); // edge key → the first triangle on it
    const out: number[] = [];
    const n = p.length / 3;
    for (let t = part.curvedFrom * 3; t < idx.length; t += 3) {
        for (let e = 0; e < 3; e++) {
            const i = idx[t + e]!;
            const j = idx[t + ((e + 1) % 3)]!;
            const key = Math.min(i, j) * n + Math.max(i, j);
            const other = first.get(key);
            if (other === undefined) {
                first.set(key, t);
                continue;
            }
            out.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, p[j * 3]!, p[j * 3 + 1]!, p[j * 3 + 2]!);
            out.push(normals[t]!, normals[t + 1]!, normals[t + 2]!, normals[other]!, normals[other + 1]!, normals[other + 2]!);
        }
    }
    const creases = new Float32Array(out);
    creaseCache.set(part, creases);
    return creases;
}
