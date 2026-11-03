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
};

export type MeshAsset = { parts: PartAsset[]; box: THREE.Box3 };

type Header = {
    scale: number;
    parts: { name: string; vertStart: number; vertCount: number; triStart: number; triCount: number; edgeStart: number; edgeCount: number }[];
    counts: { positions: number; indices: number; edges: number };
};

const cache = new Map<string, Promise<MeshAsset>>();

export function loadMeshAsset(url: string): Promise<MeshAsset> {
    let pending = cache.get(url);
    if (!pending) {
        pending = fetch(url)
            .then((res) => {
                if (!res.ok) throw new Error(`${url}: ${res.status}`);
                return res.arrayBuffer();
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
        return { name: p.name, geometry, positions: pos, indices: idx, edges: edge, zMin: partBox.min.z, zMax: partBox.max.z };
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
