import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaneGeometry, Triangle, BufferGeometry, Float32BufferAttribute } from "three";
import { sharedSurfaces } from "../src/shared-surfaces.ts";

function area(mesh: BufferGeometry | null) {
    if (!mesh) return 0;
    const vertices = mesh.getAttribute("position");
    const t = new Triangle();
    let sum = 0;
    for (let i = 0; i < vertices.count; i += 3) {
        t.a.fromBufferAttribute(vertices, i);
        t.b.fromBufferAttribute(vertices, i + 1);
        t.c.fromBufferAttribute(vertices, i + 2);
        sum += t.getArea();
    }
    return sum;
}

await test("partial wall overlap is symmetric across different triangulations", () => {
    const wide = new PlaneGeometry(130, 40, 8, 3);
    const narrow = new PlaneGeometry(80, 40);
    for (const [a, b] of [
        [wide, narrow],
        [narrow, wide],
    ] as const) {
        const { shared, unique } = sharedSurfaces([a]).split(b);
        assert.ok(Math.abs(area(shared) - 3200) < 0.001);
        assert.ok(Math.abs(area(unique) - (b === wide ? 2000 : 0)) < 0.001);
        const ghost = sharedSurfaces([a]).split(b, false);
        assert.equal(ghost.shared, null);
        assert.ok(Math.abs(area(ghost.unique) - area(unique)) < 0.001);
    }
});
await test("a gap, opposite normals and touching edges have no shared area", () => {
    const compare = sharedSurfaces([new PlaneGeometry(20, 20)]);
    assert.equal(compare.split(new PlaneGeometry(20, 20).translate(0, 0, 0.01)).shared, null);
    assert.equal(compare.split(new PlaneGeometry(20, 20).rotateX(Math.PI)).shared, null);
    assert.equal(compare.split(new PlaneGeometry(20, 20).translate(20, 0, 0)).shared, null);
});
await test("a slot between two patches stays unpainted on a rotated wall", () => {
    const patches = [-6, 6].map((x) => new PlaneGeometry(8, 10).translate(x, 0, 0).rotateY(0.73));
    const overlap = sharedSurfaces(patches).split(new PlaneGeometry(20, 10).rotateY(0.73));
    assert.ok(Math.abs(area(overlap.shared) - 160) < 0.001);
});

await test("ghost lines stop at the shared wall, leaving no duplicate outline", () => {
    const lines = new BufferGeometry().setAttribute("position", new Float32BufferAttribute([-15, 10, 0, 15, 10, 0, -10, -10, 0, 10, -10, 0], 3));
    const remaining = sharedSurfaces([new PlaneGeometry(20, 20)])
        .edges(lines)
        ?.getAttribute("position");
    assert.equal(remaining?.count, 4);
    assert.ok(Math.abs(remaining.getX(1) + 10) < 0.001);
    assert.ok(Math.abs(remaining.getX(2) - 10) < 0.001);
});
