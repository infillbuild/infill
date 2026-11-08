import * as THREE from "three";
import * as tokens from "@infill/ui/tokens";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { EVERYTHING, LAYER_HEIGHT, NOTHING } from "./constants";
import { contourAt, creasesOf, type MeshAsset, type PartAsset } from "./mesh-asset";

// The site's drawing of a part being printed. What is already printed (below the current layer) is a solid rendered as
// 1-bit ordered dither that fades into the page toward the edges; what is still to print is a hairline wireframe of the
// part's real B-rep edges, hidden edges dashed; the current layer is a contour in the accent color.
//
// Draw order (renderOrder): 1 depth of the printed volume, 2 the printed volume's shadow on the ground, 3 dithered
// printed volume, 4 depth of the unprinted volume, 5 hidden edges, 6 visible edges, 7 layer contour.
//
// The shadow is cast by what's printed only, from the same light that shades it: each frame the printed volume is drawn
// as seen from the light into a small mask (its own render layer), and the ground dithers where that mask covers it.

export type Palette = { ink: string; hidden: string; accent: string };
export const LIGHT: Palette = { ink: tokens.light.foreground, hidden: tokens.light.node, accent: tokens.hex(tokens.light.brand) };
export const DARK: Palette = { ink: tokens.dark.foreground, hidden: tokens.dark.node, accent: tokens.hex(tokens.dark.brand) };

export type Frame = {
    /**
     * Where the layer contour reaches furthest right and furthest left on screen, in CSS px from the canvas's top left.
     * Null with no contour.
     */
    anchor: { right: { x: number; y: number }; left: { x: number; y: number } } | null;
};

type PartView = {
    asset: PartAsset;
    group: THREE.Group;
    layer: { value: number };
    edgeMaterials: LineMaterial[];
    contour: LineSegments2;
    contourLayer: number;
    contourPoints: number[];
    /** Segments the contour's buffer holds; it's reused for every layer and only replaced when a layer needs more. */
    contourCapacity: number;
    /** Where curved faces turn away from the viewer, redrawn as the model turns; drawn like a visible edge. */
    silhouette: LineSegments2;
    silhouettePoints: number[];
    silhouetteCapacity: number;
};

/** The shadow mask's size in texels, and the render layer its casters live on. */
const SHADOW_SIZE = 512;
const SHADOW_LAYER = 1;

const BAYER = /* glsl */ `
    float bayer4(vec2 cell) {
        const float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
        vec2 q = mod(cell, 4.0);
        return (m[int(q.x) + int(q.y) * 4] + 0.5) / 16.0;
    }
`;

const WORLD_VERTEX = /* glsl */ `
    varying vec3 vWorld;
    varying vec3 vNormalW;
    void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
    }
`;

export class PrintScene {
    readonly renderer: THREE.WebGLRenderer;
    private scene = new THREE.Scene();
    private camera = new THREE.OrthographicCamera();
    private model = new THREE.Group();
    private pivot = new THREE.Group();
    private floor: THREE.Mesh | null = null;
    private parts: PartView[] = [];
    private palette: Palette;
    private shared = {
        uPixel: { value: 2 },
        uCenter: { value: new THREE.Vector2() },
        uRadius: { value: 400 },
        uLight: { value: new THREE.Vector3(0, 0, 1) },
    };
    private size = new THREE.Vector2(1, 1);
    /** The printed volume as seen from the light, for the shadow (render layer SHADOW_LAYER). */
    private shadowMask = new THREE.WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthBuffer: false });
    private lightCamera = new THREE.OrthographicCamera();
    private lightMatrix = { value: new THREE.Matrix4() };
    private center = new THREE.Vector3();
    private radius = 1;
    private viewDir = new THREE.Vector3(-1.3, -1.15, 0.95).normalize(); // front three-quarter: the lip faces the viewer
    private turn = 0;
    /** Fraction of the canvas's shorter side the model's bounding sphere spans. */
    private fill: number;

    constructor(canvas: HTMLCanvasElement, asset: MeshAsset, palette: Palette, options: { fill?: number; dither?: number } = {}) {
        this.palette = palette;
        this.fill = options.fill ?? 0.82;
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, premultipliedAlpha: false });
        this.renderer.setClearColor(0x000000, 0);
        this.shared.uPixel.value = options.dither ?? 2;
        this.camera.up.set(0, 0, 1);
        this.pivot.add(this.model);
        this.scene.add(this.pivot);
        this.setAsset(asset);
    }

    /** Show another model in place of the current one, on the same canvas (and WebGL context). Every part starts hidden. */
    setAsset(asset: MeshAsset) {
        this.clear();
        asset.box.getCenter(this.center);
        this.radius = asset.box.getSize(new THREE.Vector3()).length() / 2;
        this.model.position.copy(this.center).multiplyScalar(-1);
        this.pivot.position.copy(this.center);
        this.floor = this.shadow(asset);
        this.scene.add(this.floor);
        for (const part of asset.parts) this.parts.push(this.part(part));
        for (let i = 0; i < this.parts.length; i++) this.setPartLayer(i, NOTHING);
        this.frame();
    }

    /** Free the current model's GPU resources. The asset's own geometry stays usable: three.js uploads it again if needed. */
    private clear() {
        const free = (root: THREE.Object3D) =>
            root.traverse((o) => {
                const mesh = o as THREE.Mesh;
                mesh.geometry?.dispose();
                if (mesh.material) (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => m.dispose());
            });
        for (const part of this.parts) {
            free(part.group);
            this.model.remove(part.group);
        }
        this.parts = [];
        if (this.floor) {
            free(this.floor);
            this.scene.remove(this.floor);
            this.floor = null;
        }
    }

    /** The model's turn about its vertical axis, radians (the scene's own motion). */
    setTurn(angle: number) {
        this.turn = angle;
        this.pivot.rotation.z = this.turn + this.spun;
    }

    /** Turn by hand, on top of the scene's own motion, radians. */
    spin(delta: number) {
        this.spun += delta;
        this.pivot.rotation.z = this.turn + this.spun;
    }

    private spun = 0;

    /** One layer height for every part (the hero). */
    setLayer(h: number) {
        for (let i = 0; i < this.parts.length; i++) this.setPartLayer(i, h);
    }

    setPartLayer(index: number, h: number) {
        const part = this.parts[index]!;
        part.layer.value = h;
        part.group.visible = h > NOTHING;
    }

    get names(): string[] {
        return this.parts.map((p) => p.asset.name);
    }

    indexOf(name: string): number {
        return this.parts.findIndex((p) => p.asset.name === name);
    }

    get partCount() {
        return this.parts.length;
    }

    partRange(index: number): [number, number] {
        const { asset } = this.parts[index]!;
        return [asset.zMin, asset.zMax];
    }

    get height(): [number, number] {
        return [Math.min(...this.parts.map((p) => p.asset.zMin)), Math.max(...this.parts.map((p) => p.asset.zMax))];
    }

    resize(width: number, height: number) {
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        this.renderer.setPixelRatio(ratio);
        this.renderer.setSize(width, height, false);
        this.size.set(width, height);
        this.shared.uPixel.value = 2 * ratio;
        this.frame();
    }

    /** Fit the camera and the fat lines to the canvas and the current model. */
    private frame() {
        const { x: width, y: height } = this.size;
        for (const part of this.parts) {
            for (const m of part.edgeMaterials) m.resolution.set(width, height);
            part.contour.material.resolution.set(width, height);
        }
        const half = this.radius / this.fill;
        const aspect = width / height;
        const [w, h] = aspect >= 1 ? [half * aspect, half] : [half, half / aspect];
        Object.assign(this.camera, { left: -w, right: w, top: h, bottom: -h, near: -this.radius * 10, far: this.radius * 10 });
        this.camera.updateProjectionMatrix();
    }

    /**
     * Compile the shaders ahead of the first frame, which would otherwise wait for them on the main thread (where the
     * browser compiles in parallel, this doesn't). Every model uses the same ones, so this is needed once.
     */
    prepare(): Promise<unknown> {
        return this.renderer.compileAsync(this.scene, this.camera);
    }

    render(): Frame {
        this.camera.position.copy(this.center).addScaledVector(this.viewDir, this.radius * 3);
        this.camera.lookAt(this.center);
        this.camera.updateMatrixWorld();
        this.scene.updateMatrixWorld();

        // Light from the upper left of the view, so the top reads light and the sides darker.
        const light = new THREE.Vector3(-0.55, 0.75, 0.6).normalize().applyQuaternion(this.camera.quaternion);
        this.shared.uLight.value.copy(light);
        // No shadow while nothing is printed yet (the wireframes): no mask to draw, and no ground to shade.
        const printed = this.parts.some((p) => p.group.visible && p.layer.value > p.asset.zMin);
        if (this.floor) this.floor.visible = printed;
        if (printed) this.renderShadowMask(light);
        const ratio = this.renderer.getPixelRatio();
        const c = this.center.clone().project(this.camera);
        this.shared.uCenter.value.set(((c.x + 1) / 2) * this.size.x * ratio, ((c.y + 1) / 2) * this.size.y * ratio);
        this.shared.uRadius.value = Math.min(this.size.x, this.size.y) * ratio * 0.62;

        let right: { x: number; y: number } | null = null;
        let left: { x: number; y: number } | null = null;
        const p = new THREE.Vector3();
        for (const part of this.parts) {
            this.updateContour(part);
            if (part.group.visible) this.updateSilhouette(part);
            const pts = part.contourPoints;
            if (!part.contour.visible) continue;
            for (let i = 0; i < pts.length; i += 3) {
                p.fromArray(pts, i).applyMatrix4(part.group.matrixWorld).project(this.camera);
                const x = ((p.x + 1) / 2) * this.size.x;
                const y = ((1 - p.y) / 2) * this.size.y;
                if (!right || x > right.x) right = { x, y };
                if (!left || x < left.x) left = { x, y };
            }
        }
        this.renderer.render(this.scene, this.camera);
        return { anchor: right && left ? { right, left } : null };
    }

    dispose() {
        this.clear();
        this.shadowMask.dispose();
        this.renderer.dispose();
    }

    /** Draw the printed volume from the light into the shadow mask, and keep the matrix that maps the ground into it. */
    private renderShadowMask(light: THREE.Vector3) {
        const cam = this.lightCamera;
        const r = this.radius;
        cam.position.copy(this.center).addScaledVector(light, r * 3);
        cam.up.set(0, 0, 1);
        cam.lookAt(this.center);
        Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: 0, far: r * 6 });
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld();
        cam.layers.set(SHADOW_LAYER);
        this.lightMatrix.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);

        const clear = this.renderer.getClearAlpha();
        this.renderer.setRenderTarget(this.shadowMask);
        this.renderer.setClearColor(0x000000, 0);
        this.renderer.clear();
        this.renderer.render(this.scene, cam);
        this.renderer.setRenderTarget(null);
        this.renderer.setClearColor(0x000000, clear);
    }

    private updateContour(part: PartView) {
        const h = part.layer.value;
        const inside = h > part.asset.zMin && h < part.asset.zMax;
        part.contour.visible = inside;
        if (!inside) return;
        // Recut only when the layer changes, a printer's layer at a time.
        const layer = Math.round(h / LAYER_HEIGHT);
        if (layer === part.contourLayer) return;
        part.contourLayer = layer;
        part.contourPoints.length = 0;
        contourAt(part.asset, h, part.contourPoints);
        part.contourCapacity = writeSegments(part.contour, part.contourPoints, part.contourCapacity);
    }

    /** The silhouettes of the part's curved faces as seen now: crease edges with one side facing the camera. */
    private updateSilhouette(part: PartView) {
        const creases = creasesOf(part.asset);
        const pts = part.silhouettePoints;
        pts.length = 0;
        if (creases.length) {
            // The view direction in the part's own coordinates (the model turns; the camera doesn't).
            const view = this.viewDir.clone().transformDirection(part.group.matrixWorld.clone().invert());
            for (let i = 0; i < creases.length; i += 12) {
                const front = creases[i + 6]! * view.x + creases[i + 7]! * view.y + creases[i + 8]! * view.z;
                const back = creases[i + 9]! * view.x + creases[i + 10]! * view.y + creases[i + 11]! * view.z;
                if (front > 0 !== back > 0) for (let k = 0; k < 6; k++) pts.push(creases[i + k]!);
            }
        }
        part.silhouetteCapacity = writeSegments(part.silhouette, pts, part.silhouetteCapacity);
    }

    private part(asset: PartAsset): PartView {
        const group = new THREE.Group();
        this.model.add(group);
        const layer = { value: EVERYTHING };
        const offset = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };

        // 1: depth of the printed volume, both sides, so dither gaps never let hidden edges through.
        const printedDepth = new THREE.ShaderMaterial({
            ...offset,
            side: THREE.DoubleSide,
            colorWrite: false,
            uniforms: { uLayer: layer },
            vertexShader: WORLD_VERTEX,
            fragmentShader: /* glsl */ `
                uniform float uLayer;
                varying vec3 vWorld;
                void main() { if (vWorld.z > uLayer) discard; gl_FragColor = vec4(0.0); }
            `,
        });
        // 3: the printed volume as dither. Back faces show through the cut: shade them as the flat top of the print.
        const dither = (side: THREE.Side, cap: boolean) =>
            new THREE.ShaderMaterial({
                ...offset,
                side,
                depthWrite: false,
                depthFunc: THREE.LessEqualDepth,
                uniforms: { uLayer: layer, uInk: { value: new THREE.Color(this.palette.ink) }, uCap: { value: cap ? 1 : 0 }, ...this.shared },
                vertexShader: WORLD_VERTEX,
                fragmentShader: /* glsl */ `
                    uniform float uLayer;
                    uniform vec3 uInk;
                    uniform float uCap;
                    uniform float uPixel;
                    uniform vec2 uCenter;
                    uniform float uRadius;
                    uniform vec3 uLight;
                    varying vec3 vWorld;
                    varying vec3 vNormalW;
                    ${BAYER}
                    void main() {
                        if (vWorld.z > uLayer) discard;
                        float lit = uCap > 0.5 ? max(uLight.z, 0.0) : max(dot(normalize(vNormalW), uLight), 0.0);
                        float density = mix(0.9, 0.1, lit);
                        float fade = clamp(1.45 - length(gl_FragCoord.xy - uCenter) / uRadius, 0.0, 1.0);
                        if (density * fade <= bayer4(floor(gl_FragCoord.xy / uPixel))) discard;
                        gl_FragColor = vec4(uInk, 1.0);
                    }
                `,
            });
        // 4: depth of the unprinted volume: it hides edges behind it, but nothing of it is drawn.
        const unprintedDepth = new THREE.ShaderMaterial({
            ...offset,
            side: THREE.FrontSide,
            colorWrite: false,
            uniforms: { uLayer: layer },
            vertexShader: WORLD_VERTEX,
            fragmentShader: /* glsl */ `
                uniform float uLayer;
                varying vec3 vWorld;
                void main() { if (vWorld.z <= uLayer) discard; gl_FragColor = vec4(0.0); }
            `,
        });

        const add = (material: THREE.Material, order: number) => {
            const mesh = new THREE.Mesh(asset.geometry, material);
            mesh.renderOrder = order;
            mesh.frustumCulled = false;
            group.add(mesh);
        };
        add(printedDepth, 1);
        add(dither(THREE.FrontSide, false), 3);
        add(dither(THREE.BackSide, true), 3);
        add(unprintedDepth, 4);

        // The printed volume again, for the shadow mask only: drawn from the light, never by the view camera.
        const caster = new THREE.Mesh(
            asset.geometry,
            new THREE.ShaderMaterial({
                side: THREE.DoubleSide,
                depthTest: false,
                depthWrite: false,
                uniforms: { uLayer: layer },
                vertexShader: WORLD_VERTEX,
                fragmentShader: /* glsl */ `
                    uniform float uLayer;
                    varying vec3 vWorld;
                    void main() { if (vWorld.z > uLayer) discard; gl_FragColor = vec4(1.0); }
                `,
            }),
        );
        caster.layers.set(SHADOW_LAYER);
        caster.frustumCulled = false;
        group.add(caster);

        // 5 and 6: the B-rep edges. Hidden ones only above the layer (the dither already shows the printed volume), dashed.
        const edgeGeometry = new LineSegmentsGeometry().setPositions(asset.edges);
        const edgeMaterials: LineMaterial[] = [];
        const edges = (hidden: boolean) => {
            const material = new LineMaterial({
                color: hidden ? this.palette.hidden : this.palette.ink,
                linewidth: 1,
                dashed: hidden,
                dashSize: 1.4,
                gapSize: 1.4,
                depthWrite: false,
                depthFunc: hidden ? THREE.GreaterDepth : THREE.LessEqualDepth,
            });
            clipLines(material, layer, hidden);
            const lines = new LineSegments2(edgeGeometry, material);
            if (hidden) lines.computeLineDistances();
            lines.renderOrder = hidden ? 5 : 6;
            lines.frustumCulled = false;
            group.add(lines);
            edgeMaterials.push(material);
        };
        edges(true);
        edges(false);
        const silhouette = new LineSegments2(new LineSegmentsGeometry(), edgeMaterials[1]);
        silhouette.renderOrder = 6;
        silhouette.frustumCulled = false;
        group.add(silhouette);

        // 7: the current layer.
        const contour = new LineSegments2(
            new LineSegmentsGeometry(),
            new LineMaterial({ color: this.palette.accent, linewidth: 2, depthTest: false, depthWrite: false }),
        );
        contour.renderOrder = 7;
        contour.frustumCulled = false;
        contour.visible = false;
        group.add(contour);

        return {
            asset,
            group,
            layer,
            edgeMaterials,
            contour,
            contourLayer: NaN,
            contourPoints: [],
            contourCapacity: 0,
            silhouette,
            silhouettePoints: [],
            silhouetteCapacity: 0,
        };
    }

    /** The ground under the model: dithered where the printed volume's shadow falls, softened at its edge. */
    private shadow(asset: MeshAsset): THREE.Mesh {
        const span = this.radius * 6;
        const geometry = new THREE.PlaneGeometry(span, span);
        const material = new THREE.ShaderMaterial({
            depthWrite: false,
            uniforms: {
                uInk: { value: new THREE.Color(this.palette.ink) },
                uMask: { value: this.shadowMask.texture },
                uLightMatrix: this.lightMatrix,
                uTexel: { value: 1 / SHADOW_SIZE },
                ...this.shared,
            },
            vertexShader: /* glsl */ `
                varying vec3 vWorld;
                void main() {
                    vec4 world = modelMatrix * vec4(position, 1.0);
                    vWorld = world.xyz;
                    gl_Position = projectionMatrix * viewMatrix * world;
                }
            `,
            fragmentShader: /* glsl */ `
                uniform vec3 uInk;
                uniform sampler2D uMask;
                uniform mat4 uLightMatrix;
                uniform float uTexel;
                uniform float uPixel;
                uniform vec2 uCenter;
                uniform float uRadius;
                varying vec3 vWorld;
                ${BAYER}
                void main() {
                    vec4 p = uLightMatrix * vec4(vWorld, 1.0);
                    vec2 uv = p.xy / p.w * 0.5 + 0.5;
                    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) discard;
                    // 5 of the 4x4 pattern's 16 dots where the shadow is full (the levels go in sixteenths). Most dots
                    // stay off even under full shadow, so they're dropped before reading the mask.
                    float fade = clamp(1.45 - length(gl_FragCoord.xy - uCenter) / uRadius, 0.0, 1.0);
                    float threshold = bayer4(floor(gl_FragCoord.xy / uPixel));
                    if (0.33 * fade <= threshold) discard;
                    // A soft edge: the mask averaged over a few texels around the point.
                    float shade = 0.0;
                    for (int i = -2; i <= 2; i++)
                        for (int j = -2; j <= 2; j++) shade += texture2D(uMask, uv + vec2(float(i), float(j)) * uTexel * 1.5).a;
                    shade /= 25.0;
                    if (0.33 * shade * fade <= threshold) discard;
                    gl_FragColor = vec4(uInk, 1.0);
                }
            `,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(this.center.x, this.center.y, asset.box.min.z - 0.05);
        mesh.renderOrder = 2;
        mesh.frustumCulled = false;
        return mesh;
    }
}

/**
 * Put line segments (xyz xyz …) into a fat-line object; returns the segments its buffer holds now. three.js fixes how
 * many segments a line geometry can draw the first time it renders it, so the buffer is reused with room to spare, and
 * only replaced (a new geometry) when more segments need room.
 */
function writeSegments(lines: LineSegments2, points: number[], capacity: number): number {
    const count = points.length / 6;
    // Also on the first write, even of nothing: a new geometry has no buffer yet.
    if (count > capacity || capacity === 0) {
        capacity = Math.max(count * 2, 256);
        lines.geometry.dispose();
        lines.geometry = new LineSegmentsGeometry().setPositions(new Float32Array(capacity * 6));
    }
    const buffer = (lines.geometry.attributes.instanceStart as THREE.InterleavedBufferAttribute).data;
    (buffer.array as Float32Array).set(points);
    buffer.needsUpdate = true;
    lines.geometry.instanceCount = count;
    return capacity;
}

/** Teach a fat-line material the layer: hidden edges only above it. */
function clipLines(material: LineMaterial, layer: { value: number }, hidden: boolean) {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uLayer = layer;
        shader.vertexShader = shader.vertexShader.replace(
            "void main() {",
            `varying float vZ;
            void main() {
                vZ = (modelMatrix * vec4(position.y < 0.5 ? instanceStart : instanceEnd, 1.0)).z;`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
            "void main() {",
            `uniform float uLayer;
            varying float vZ;
            void main() {
                ${hidden ? "if (vZ <= uLayer) discard;" : ""}`,
        );
    };
    material.customProgramCacheKey = () => (hidden ? "site-edge-hidden" : "site-edge");
}
