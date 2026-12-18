// Shared three.js scene for Infill: used by the browser viewport and the headless agent renderer.
// Plain three.js, built-in materials only, no React. The caller owns the renderer and the render loop.
import * as THREE from "three";
import { sharedSurfaces } from "./shared-surfaces.ts";

import * as tokens from "@infill/ui/tokens";
import {
    decodeFloat32,
    decodeUint32,
    partColors,
    type CameraSpec,
    type EntityRef,
    type Layout,
    type Matrix4,
    type MeshPayload,
    type PartMesh,
} from "@infill/schemas";

export const COMPARISON_COLORS = { added: "#32c967", removed: "#f15151" };
type Change = keyof typeof COMPARISON_COLORS;

// Hatch in the existing surface pass so shared patches stay solid and no extra faces compete for depth.
function setChangeMaterial(material: THREE.MeshStandardMaterial, change: Change | null) {
    if (!change) {
        Reflect.deleteProperty(material, "onBeforeCompile");
        Reflect.deleteProperty(material, "customProgramCacheKey");
        return;
    }
    material.color.set(COMPARISON_COLORS[change]);
    material.customProgramCacheKey = () => "hatch-" + change;
    material.onBeforeCompile = (shader, renderer) => {
        const added = change === "added";
        shader.uniforms.hatchScale = { value: renderer.getPixelRatio() };
        const ink = added ? "gl_FragColor.rgb *= 1.0 - 0.20 * stripe;" : "gl_FragColor.rgb *= 1.0 - 0.26 * stripe; gl_FragColor.a *= 1.0 + 0.25 * stripe;";
        const hatch = `
            // gl_FragCoord starts at the bottom left. Keep the spacing in CSS pixels.
            float axis = (gl_FragCoord.x ${added ? "-" : "+"} gl_FragCoord.y) * 0.70710678 / hatchScale;
            float distanceToLine = abs(mod(axis, 8.0) - 4.0);
            float aa = 0.6 / hatchScale;
            float stripe = 1.0 - smoothstep(0.9 - aa, 0.9 + aa, distanceToLine);
            ${ink}
            #include <dithering_fragment>
        `;
        shader.fragmentShader = "uniform float hatchScale;\n" + shader.fragmentShader.replace("#include <dithering_fragment>", hatch);
    };
}

export type Theme = "light" | "dark";
export type ViewName = "iso" | "front" | "back" | "top" | "bottom" | "right" | "left";
/** A standard view, or "user": the camera a link was made from. */
export type RenderView = ViewName | "user";
export type Axis = "x" | "y" | "z";
export type Vec3 = [number, number, number];

/**
 * Neutrals of the plate, grid, edges and guides: Infill's greys (packages/ui) at the lightness each one needs, a step
 * apart from the panels so the plate reads as a surface. three.js can't read CSS variables, and the agent's renders use
 * the same colors.
 */
const THEMES = {
    light: {
        plate: "#e6e9ec",
        gridMinor: "#d7dbe0",
        gridMajor: "#c3c9d0",
        plateEdge: tokens.light.node,
        edges: tokens.light.foreground,
        edgeOpacity: 0.7,
        shadow: 0.16,
        cap: "#767e89",
        guide: "#767e89",
    },
    dark: {
        plate: "#191d22",
        gridMinor: "#252a31",
        gridMajor: "#343a42",
        plateEdge: tokens.dark.node,
        edges: "#050608",
        edgeOpacity: 0.8,
        shadow: 0.35,
        cap: "#545c66",
        guide: tokens.dark.mutedForeground,
    },
} as const;

const OVERHANG_COLOR = "#ef4444";
/** Reference parts are see-through, so what is printed around them stays in view: surfaces, their edges, and the cut face in a section. */
const REFERENCE_OPACITY = { surface: 0.42, selected: 0.62, edges: 0.55, cap: 0.34 };
const LABEL_NDC_PER_PX = 0.0016;
/** Highlights for the agent and selections in the viewport share one color, so "the yellow face" means the same to both. */
const HIGHLIGHT_COLOR = "#facc15";
const MEASURE_COLOR = "#0ea5e9";

export const VIEW_DIRECTIONS: Record<ViewName, THREE.Vector3> = {
    iso: new THREE.Vector3(1, -1.25, 0.95).normalize(),
    front: new THREE.Vector3(0, -1, 0),
    back: new THREE.Vector3(0, 1, 0),
    // A hair of tilt keeps +Y up on screen without changing camera.up (orbit controls rely on a fixed up).
    top: new THREE.Vector3(0, -1e-4, 1).normalize(),
    right: new THREE.Vector3(1, 0, 0),
    left: new THREE.Vector3(-1, 0, 0),
    // From below, to see overhangs. The plate is single-sided, so it doesn't block the view.
    bottom: new THREE.Vector3(0, -1e-4, -1).normalize(),
};

/** The top corners, counter-clockwise seen from above. Corner 0 is the "iso" view. */
export const ISO_CORNERS = ["front-right", "back-right", "back-left", "front-left"] as const;

/** The iso view from one of the four top corners (0 = front-right, as "iso"), a quarter turn about Z apart. */
export function isoDirection(corner: number): THREE.Vector3 {
    return VIEW_DIRECTIONS.iso.clone().applyAxisAngle(new THREE.Vector3(0, 0, 1), ((corner % 4) * Math.PI) / 2);
}

/**
 * Highlight a whole part, or some of its faces, edges and vertices (ids = indices into part.faces() etc.).
 * Applies to every copy of the part, or only to `instance` when given.
 */
export type Highlight = { part: string; instance?: string; faces?: number[]; edges?: number[]; vertices?: number[] };

/**
 * A section cut. The cut faces the matching standard view: x keeps x ≤ offset (seen from the right),
 * y keeps y ≥ offset (seen from the front), z keeps z ≤ offset (seen from the top). flip keeps the other side.
 */
export type Section = { axis: Axis; offset: number; flip?: boolean };

/** A point-to-point measurement: up to two fixed points, plus the point under the cursor while placing them. */
export type Measurement = { points: Vec3[]; cursor?: Vec3 | null };

/** What to show on top of the plain model. All optional; the default is the plain model. */
export type DisplayOptions = {
    /** Both versions live in the same scene so switching only changes visibility. */
    comparison?: {
        mode: "before" | "after" | "overlay";
        focus?: string;
        layers: Record<string, { before: boolean; name: string; style: "added" | "removed" | "changed" | "same"; sharedCopies?: string[] }>;
    };
    /** Fixed bounds for matched renders. */
    frame?: { min: Vec3; max: Vec3 };
    /** Paint downward faces steeper than `overhangDeg` from vertical (not resting on the plate) red. */
    overhangs?: boolean;
    overhangDeg?: number;
    /** Highlight parts or entities in yellow. Other parts are dimmed. */
    highlight?: Highlight[];
    section?: Section | null;
    /** Show part names. */
    labels?: boolean;
    /** Subtle overall width, depth and height guides around the model (viewport). */
    dimensions?: boolean;
    /** Picked entities (viewport): highlighted like `highlight`, without dimming anything. */
    selection?: EntityRef[];
    measure?: Measurement | null;
};

/** What is under the pointer. `snap` is where a measurement would attach (vertex, circle center or surface point). */
export type PickResult =
    | { type: "entity"; ref: EntityRef; point: THREE.Vector3; snap: THREE.Vector3; circle: boolean }
    | { type: "section"; point: THREE.Vector3; snap: THREE.Vector3 };

export type PickOptions = {
    /** Pointer position in CSS pixels relative to the canvas, and the canvas size. */
    x: number;
    y: number;
    width: number;
    height: number;
    camera?: THREE.Camera;
    /** Vertices and edges this close to the pointer (px) win over the face under it. */
    vertexPx?: number;
    edgePx?: number;
    /** Snap to the centers of circular edges (for measuring hole spacing). */
    circleCenters?: boolean;
};

export type PartSceneOptions = {
    theme?: Theme;
    /** Build plate size in mm (X, Y). */
    plate?: [number, number];
};

/** One placed copy of a part: an assembly instance or an item on a plate. Its arrays are in world coordinates. */
type PartEntry = {
    /** The part's name (entity ids belong to the part). */
    name: string;
    /** The instance or plate item, e.g. "Leg #2" or "Leg (spare)". */
    instance: string;
    /** A reference part: not printed, drawn see-through. */
    reference: boolean;
    group: THREE.Group;
    geometry: THREE.BufferGeometry;
    mesh: THREE.Mesh;
    /** Double-sided twin of the mesh for raycasting (back faces seen through a section cut are the cap). Not in the scene. */
    pickMesh: THREE.Mesh;
    faceRanges: [number, number][];
    /** B-rep edge polylines (xyz) and per-edge [firstPoint, pointCount]. */
    edgePoints: Float32Array;
    edgeRanges: [number, number][];
    /** B-rep vertex positions (xyz). */
    vertices: Float32Array;
    /** Centers of closed circular edges, by edge id. */
    circles: Map<number, THREE.Vector3>;
    /** Model size, for sizing edge and vertex highlights. */
    diag: number;
    originalColor: THREE.Color;
    comparisonGroup?: THREE.Group;
    overlays: THREE.Object3D[];
};

/** One model on a build plate, assembled or laid out on one of its print plates. Z is up; the plate is the XY plane at z = 0. */
export class PartScene {
    readonly scene = new THREE.Scene();
    readonly camera: THREE.PerspectiveCamera;
    private theme: Theme;
    private defaultPlate: [number, number];
    private plateSize: [number, number];
    private payload: MeshPayload | null = null;
    private layout: Layout = { kind: "assembled" };
    /** The infinite grid (assembled) or the build plate (plate layout). */
    private plateGroup = new THREE.Group();
    /** Dimension guides and plate size labels. */
    private guideGroup = new THREE.Group();
    /** Which sides of the model the guides are drawn on, from where the camera is: "sx,sy". */
    private guideSides = "";
    private modelGroup = new THREE.Group();
    private shadowPlane: THREE.Mesh;
    private keyLight: THREE.DirectionalLight;
    /** Everything shown, reference parts included: what the camera frames. */
    private bounds = new THREE.Box3();
    /** What gets printed (everything, when nothing does): what the dimension guides and render captions measure. */
    private measured = new THREE.Box3();
    private parts: PartEntry[] = [];
    private display: DisplayOptions = {};
    private baseKey = "";
    private clipPlanes: THREE.Plane[] = [];
    /** Viewport-only overlays that change often (selection, hover, measurement): rebuilt without touching the rest. */
    private interactionGroup = new THREE.Group();
    private hover: EntityRef | null = null;
    private worldPerPixel: number | null = null;

    /** Renderer settings the scene expects (color space, shadows, clipping). */
    static configureRenderer(renderer: THREE.WebGLRenderer): void {
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.NeutralToneMapping;
        renderer.localClippingEnabled = true;
    }

    constructor(options: PartSceneOptions = {}) {
        this.theme = options.theme ?? "light";
        this.defaultPlate = options.plate ?? [256, 256];
        this.plateSize = this.defaultPlate;

        this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 20000);
        this.camera.up.set(0, 0, 1);

        this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.6).translateZ(100));
        this.keyLight = new THREE.DirectionalLight(0xffffff, 1.7);
        this.keyLight.position.set(-120, -180, 320);
        this.keyLight.castShadow = true;
        this.keyLight.shadow.mapSize.set(2048, 2048);
        this.keyLight.shadow.bias = -0.0004;
        this.keyLight.shadow.radius = 4;
        this.scene.add(this.keyLight, this.keyLight.target);
        const fill = new THREE.DirectionalLight(0xffffff, 0.55);
        fill.position.set(220, 140, 120);
        this.scene.add(fill);

        // No depth writes: the plane only darkens, and would otherwise hide transparent overlays (selected faces) below z = 0.
        this.shadowPlane = new THREE.Mesh(
            new THREE.PlaneGeometry(1, 1),
            new THREE.ShadowMaterial({ opacity: THEMES[this.theme].shadow, transparent: true, depthWrite: false }),
        );
        this.shadowPlane.receiveShadow = true;
        this.shadowPlane.position.z = 0.02;

        this.scene.add(this.plateGroup, this.guideGroup, this.shadowPlane, this.modelGroup, this.interactionGroup);
        this.buildPlate();
        this.updateShadowFrustum();
    }

    setTheme(theme: Theme): void {
        if (theme === this.theme) return;
        this.theme = theme;
        this.buildPlate();
        (this.shadowPlane.material as THREE.ShadowMaterial).opacity = THEMES[theme].shadow;
        this.modelGroup.traverse((obj) => {
            if (obj instanceof THREE.LineSegments && obj.userData.kind === "edges") {
                const m = obj.material as THREE.LineBasicMaterial;
                m.color.set(THEMES[theme].edges);
                m.opacity = THEMES[theme].edgeOpacity;
            }
        });
        this.applyDisplay();
    }

    /**
     * Replace the displayed model, assembled (default) or one of its plates. Returns true if the model's bounds
     * changed noticeably (callers may re-frame).
     */
    setModel(payload: MeshPayload | null, layout: Layout = this.layout, display: DisplayOptions = this.display): boolean {
        this.display = display;
        const previous = this.bounds.clone();
        disposeGroup(this.modelGroup);
        for (const p of this.parts) (p.pickMesh.material as THREE.Material).dispose();
        this.parts = [];
        this.bounds.makeEmpty();
        this.measured.makeEmpty();
        this.baseKey = "";
        this.hover = null;
        this.payload = payload;
        this.layout = layout;
        const plate = payload && layout.kind === "plate" ? payload.plates[layout.index - 1] : undefined;
        this.plateSize = plate ? [plate.size[0], plate.size[1]] : this.defaultPlate;
        if (payload) {
            const colors = partColors(payload);
            const byName = new Map(payload.parts.map((part) => [part.name, { part, color: colors[part.name]! }]));
            const placements = plate ? plate.items : payload.instances;
            for (const placed of placements) {
                const found = byName.get(placed.part);
                if (!found) continue;
                const entry = this.buildPart(found.part, found.color, placed.name, placed.matrix);
                this.parts.push(entry);
                this.modelGroup.add(entry.group);
            }
            this.bounds.setFromObject(this.modelGroup);
            for (const part of this.parts) if (!part.reference) this.measured.expandByObject(part.group);
            if (this.measured.isEmpty()) this.measured.copy(this.bounds);
        }
        this.buildPlate();
        this.updateShadowFrustum();
        this.applyDisplay();
        return previous.isEmpty() || !boxesClose(previous, this.bounds);
    }

    /** Switch between the assembled view and a plate. View-only: same payload, nothing is rebuilt on the server. */
    setLayout(layout: Layout): boolean {
        if (sameLayout(layout, this.layout)) return false;
        return this.setModel(this.payload, layout);
    }

    /** How many plates the current model has. */
    plateCount(): number {
        return this.payload ? this.payload.plates.length : 0;
    }

    /** Overlays: overhangs, highlights, section cut, labels, selection and measurement. Cheap to call repeatedly. */
    setDisplay(display: DisplayOptions): void {
        this.display = display;
        this.applyDisplay();
    }

    /** The entity under the pointer (viewport), drawn lighter than the selection. */
    setHover(ref: EntityRef | null): void {
        if (sameRef(ref, this.hover)) return;
        this.hover = ref;
        this.applyInteraction();
    }

    /**
     * World units per screen pixel at the model, so selected edges and vertices keep a constant on-screen size.
     * null sizes them relative to the model instead (agent renders).
     */
    setPixelScale(worldPerPixel: number | null): void {
        if (worldPerPixel !== null && this.worldPerPixel !== null && Math.abs(worldPerPixel / this.worldPerPixel - 1) < 0.05) return;
        this.worldPerPixel = worldPerPixel;
        if (this.display.selection?.length || this.hover || this.display.measure) this.applyInteraction();
    }

    /** The perspective camera as a spec (stored with links). */
    cameraSpec(target: THREE.Vector3): CameraSpec {
        const c = this.camera;
        return { position: c.position.toArray() as Vec3, target: target.toArray() as Vec3, up: c.up.toArray() as Vec3, fov: c.fov };
    }

    /** Move the perspective camera to a spec; returns its target. */
    applyCameraSpec(spec: CameraSpec, aspect: number): THREE.Vector3 {
        applySpec(this.camera, spec, aspect);
        return new THREE.Vector3(...spec.target);
    }

    /**
     * What is under the pointer: a vertex or edge within a few pixels, else the face hit, else the section cap.
     * Hidden entities (behind the model or cut away by the section) are never picked.
     */
    pick(o: PickOptions): PickResult | null {
        const camera = o.camera ?? this.camera;
        camera.updateMatrixWorld();
        const pointer = new THREE.Vector2(o.x, o.y);
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2((o.x / o.width) * 2 - 1, -(o.y / o.height) * 2 + 1), camera);
        const toScreen = (p: THREE.Vector3, out: THREE.Vector2): boolean => {
            const v = p.clone().project(camera);
            if (v.z < -1 || v.z > 1) return false;
            out.set(((v.x + 1) / 2) * o.width, ((1 - v.y) / 2) * o.height);
            return true;
        };

        // Vertices, then edges: nearest on screen first, then the first one that is actually visible.
        const vertexPx = o.vertexPx ?? 8;
        const vertexHits: { d: number; part: PartEntry; id: number; p: THREE.Vector3 }[] = [];
        const s = new THREE.Vector2();
        for (const part of this.parts) {
            if (!part.group.visible) continue;
            const v = part.vertices;
            for (let i = 0; i < v.length / 3; i++) {
                const p = new THREE.Vector3(v[3 * i], v[3 * i + 1], v[3 * i + 2]);
                if (this.clipped(p) || !toScreen(p, s)) continue;
                const d = s.distanceTo(pointer);
                if (d <= vertexPx) vertexHits.push({ d, part, id: i, p });
            }
        }
        vertexHits.sort((a, b) => a.d - b.d);
        // Each visibility check is a raycast over the whole mesh, so only try the few nearest candidates.
        for (const h of vertexHits.slice(0, 4)) {
            if (this.visible(h.p, camera)) return { type: "entity", ref: refOf(h.part, "vertex", h.id), point: h.p, snap: h.p, circle: false };
        }

        const edgePx = o.edgePx ?? 6;
        const edgeHits: { d: number; part: PartEntry; id: number; p: THREE.Vector3 }[] = [];
        const sa = new THREE.Vector2();
        const sb = new THREE.Vector2();
        const a = new THREE.Vector3();
        const b = new THREE.Vector3();
        for (const part of this.parts) {
            if (!part.group.visible) continue;
            const pts = part.edgePoints;
            part.edgeRanges.forEach(([start, count], id) => {
                let best: { d: number; p: THREE.Vector3 } | null = null;
                for (let k = start; k < start + count - 1; k++) {
                    a.set(pts[3 * k]!, pts[3 * k + 1]!, pts[3 * k + 2]!);
                    b.set(pts[3 * k + 3]!, pts[3 * k + 4]!, pts[3 * k + 5]!);
                    if (!toScreen(a, sa) || !toScreen(b, sb)) continue;
                    const seg = sb.clone().sub(sa);
                    const len2 = seg.lengthSq();
                    const t = len2 > 1e-9 ? THREE.MathUtils.clamp(pointer.clone().sub(sa).dot(seg) / len2, 0, 1) : 0;
                    const d = sa.clone().addScaledVector(seg, t).distanceTo(pointer);
                    if (d > edgePx || (best && d >= best.d)) continue;
                    const p = a.clone().lerp(b, t);
                    if (!this.clipped(p)) best = { d, p };
                }
                if (best) edgeHits.push({ d: best.d, part, id, p: best.p });
            });
        }
        edgeHits.sort((x, y) => x.d - y.d);
        for (const h of edgeHits.slice(0, 4)) {
            if (!this.visible(h.p, camera)) continue;
            const center = o.circleCenters ? h.part.circles.get(h.id) : undefined;
            return { type: "entity", ref: refOf(h.part, "edge", h.id), point: h.p, snap: center?.clone() ?? h.p, circle: Boolean(center) };
        }

        const hit = this.firstSurface(ray);
        if (!hit) return null;
        if (hit.back && this.clipPlanes.length) {
            // Looking into the cut: the cap shows the plane itself.
            const onPlane = ray.ray.intersectPlane(this.clipPlanes[0]!, new THREE.Vector3()) ?? hit.point;
            return { type: "section", point: onPlane, snap: onPlane };
        }
        return { type: "entity", ref: refOf(hit.part, "face", hit.faceId), point: hit.point, snap: hit.point, circle: false };
    }

    /** Bounds of the printed parts shown (assembly or plate items), or of the reference parts when nothing is printed. Empty when nothing is shown. */
    modelBounds(): THREE.Box3 {
        return this.measured.clone();
    }

    /** Reference parts are shown next to printed ones, so modelBounds() covers less than the picture. */
    showsReferenceParts(): boolean {
        return this.parts.some((p) => p.reference) && this.parts.some((p) => !p.reference);
    }

    /** Bounds of the model, or of the build plate when empty. */
    frameBounds(): THREE.Box3 {
        const comparison = this.display.comparison;
        if (comparison?.focus) {
            const box = new THREE.Box3();
            for (const part of this.parts) if (comparison.layers[part.name]?.name === comparison.focus) box.expandByObject(part.group);
            if (!box.isEmpty()) return box;
        }
        const frame = this.display.frame;
        if (frame) return new THREE.Box3(new THREE.Vector3(...frame.min), new THREE.Vector3(...frame.max));
        if (this.layout.kind === "plate") {
            // The whole plate, with its size labels along the edges.
            const [w, d] = this.plateSize;
            const box = new THREE.Box3(new THREE.Vector3(-w / 2, -d / 2, 0), new THREE.Vector3(w / 2, d / 2, 10));
            return this.bounds.isEmpty() ? box : box.union(this.bounds);
        }
        if (!this.bounds.isEmpty()) {
            const box = this.bounds.clone();
            // Room for the dimension guides around the model.
            if (this.display.dimensions && this.layout.kind === "assembled") {
                const pad = guideGap(box.getSize(new THREE.Vector3())) * 1.6;
                box.min.x -= pad;
                box.min.y -= pad;
                box.max.x += pad;
                box.max.y += pad;
            }
            return box;
        }
        const [w, d] = this.plateSize;
        return new THREE.Box3(new THREE.Vector3(-w / 2, -d / 2, 0), new THREE.Vector3(w / 2, d / 2, 20));
    }

    /** Point the main (perspective) camera at the model from a named view or any direction, fitting it to the viewport. */
    frame(view: ViewName | THREE.Vector3, aspect: number, target = new THREE.Vector3()): THREE.Vector3 {
        fitPerspective(this.camera, this.frameBounds(), view, aspect, target);
        return target;
    }

    /** A standalone camera for a view: orthographic for the six sides (measurable), perspective for iso and the user's view. */
    cameraFor(view: RenderView, aspect: number, user?: CameraSpec, zoom = 1): THREE.Camera {
        const box = this.frameBounds();
        if (zoom !== 1) {
            // Zoom in on the middle of the framed area (2 = twice as close).
            const c = box.getCenter(new THREE.Vector3());
            const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5 / zoom);
            box.set(c.clone().sub(half), c.clone().add(half));
        }
        if (view === "user" && user) {
            const cam = new THREE.PerspectiveCamera(user.fov, aspect, 0.5, 20000);
            const target = new THREE.Vector3(...user.target);
            const position = new THREE.Vector3(...user.position).sub(target).divideScalar(zoom).add(target);
            applySpec(cam, { ...user, position: position.toArray() as Vec3 }, aspect);
            return cam;
        }
        if (view === "iso" || view === "user") {
            const cam = new THREE.PerspectiveCamera(this.camera.fov, aspect, 0.5, 20000);
            cam.up.set(0, 0, 1);
            fitPerspective(cam, box, "iso", aspect, new THREE.Vector3());
            return cam;
        }
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const dir = VIEW_DIRECTIONS[view];
        // Visible extent on screen for each view: (horizontal, vertical).
        const [w, h] = view === "front" || view === "back" ? [size.x, size.z] : view === "top" || view === "bottom" ? [size.x, size.y] : [size.y, size.z];
        const margin = 1.15;
        let halfW = (Math.max(w, 1) * margin) / 2;
        let halfH = (Math.max(h, 1) * margin) / 2;
        if (halfW / halfH > aspect) halfH = halfW / aspect;
        else halfW = halfH * aspect;
        const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 100000);
        cam.up.set(0, 0, 1);
        const distance = size.length() * 2 + 100;
        cam.position.copy(center).addScaledVector(dir, distance);
        cam.lookAt(center);
        cam.updateProjectionMatrix();
        return cam;
    }

    /** Cast shadows on the plate. Off for orthographic agent views, where a projected shadow reads as geometry. */
    setShadows(enabled: boolean): void {
        this.shadowPlane.visible = enabled;
        this.keyLight.castShadow = enabled;
    }

    /**
     * Label sizing. null: constant screen size for perspective cameras (default).
     * A number: world units per pixel, for orthographic cameras, where sprites are sized in world units.
     */
    setLabelScale(worldPerPixel: number | null): void {
        this.scene.traverse((obj) => {
            if (!(obj instanceof THREE.Sprite) || !obj.userData.labelPx) return;
            const [w, h] = obj.userData.labelPx as [number, number];
            const material = obj.material as THREE.SpriteMaterial;
            material.sizeAttenuation = worldPerPixel !== null;
            const k = worldPerPixel ?? LABEL_NDC_PER_PX;
            obj.scale.set(w * k, h * k, 1);
        });
    }

    partNames(): string[] {
        return [...new Set(this.parts.map((p) => p.name))];
    }

    dispose(): void {
        disposeGroup(this.modelGroup);
        disposeGroup(this.plateGroup);
        disposeGroup(this.guideGroup);
        disposeGroup(this.interactionGroup);
        for (const p of this.parts) (p.pickMesh.material as THREE.Material).dispose();
        this.shadowPlane.geometry.dispose();
        (this.shadowPlane.material as THREE.Material).dispose();
    }

    // -------------------------------------------------------------------------

    private buildPart(part: PartMesh, paint: string, instance: string, matrix: Matrix4 | null): PartEntry {
        const group = new THREE.Group();
        group.name = instance;
        // Bake the placement into the arrays, so picking, overlays and entity ids all work in world coordinates.
        const m = matrix && !isIdentity(matrix) ? new THREE.Matrix4().set(...(matrix as Mat16)) : null;

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.BufferAttribute(transformed(decodeFloat32(part.positions), m), 3));
        geometry.setIndex(new THREE.BufferAttribute(decodeUint32(part.indices), 1));
        // Every face has its own vertices, so normals are smooth within a face and sharp between faces.
        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();

        const color = new THREE.Color(paint);
        const material = new THREE.MeshStandardMaterial({
            color,
            roughness: 0.62,
            metalness: 0.0,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
            side: THREE.FrontSide,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = part.kind !== "reference";
        mesh.receiveShadow = true;
        mesh.userData = { part: part.name, faceRanges: part.faceRanges, kind: "model" };
        group.add(mesh);

        const pickMesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
        pickMesh.updateMatrixWorld();

        const edgePoints = transformed(decodeFloat32(part.edgePositions), m);
        const segments: number[] = [];
        for (const [start, count] of part.edgeRanges) {
            for (let k = start; k < start + count - 1; k++) {
                segments.push(edgePoints[3 * k]!, edgePoints[3 * k + 1]!, edgePoints[3 * k + 2]!);
                segments.push(edgePoints[3 * k + 3]!, edgePoints[3 * k + 4]!, edgePoints[3 * k + 5]!);
            }
        }
        if (segments.length) {
            const edgeGeometry = new THREE.BufferGeometry();
            edgeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(segments, 3));
            const theme = THEMES[this.theme];
            const edges = new THREE.LineSegments(
                edgeGeometry,
                new THREE.LineBasicMaterial({ color: theme.edges, transparent: true, opacity: theme.edgeOpacity }),
            );
            edges.userData = { kind: "edges" };
            edges.renderOrder = 1;
            group.add(edges);
        }
        const edgeRanges = part.edgeRanges as [number, number][];
        const box = geometry.boundingBox ?? (geometry.computeBoundingBox(), geometry.boundingBox!);
        return {
            name: part.name,
            originalColor: color,
            instance,
            reference: part.kind === "reference",
            group,
            geometry,
            mesh,
            pickMesh,
            faceRanges: part.faceRanges as [number, number][],
            edgePoints,
            edgeRanges,
            vertices: transformed(decodeFloat32(part.vertexPositions), m),
            circles: circleCenters(edgePoints, edgeRanges),
            diag: Math.max(box.getSize(new THREE.Vector3()).length(), 1),
            overlays: [],
        };
    }

    private clipped(p: THREE.Vector3): boolean {
        return this.clipPlanes.some((plane) => plane.distanceToPoint(p) < -1e-6);
    }

    /** The first visible (not cut away) triangle along a ray. */
    private firstSurface(ray: THREE.Raycaster): { part: PartEntry; faceId: number; point: THREE.Vector3; distance: number; back: boolean } | null {
        let best: { part: PartEntry; faceId: number; point: THREE.Vector3; distance: number; back: boolean } | null = null;
        for (const part of this.parts) {
            if (!part.group.visible) continue;
            for (const h of ray.intersectObject(part.pickMesh, false)) {
                if (this.clipped(h.point)) continue;
                if (!best || h.distance < best.distance) {
                    const back = (h.face?.normal.dot(ray.ray.direction) ?? -1) > 0;
                    best = { part, faceId: findFace(part.faceRanges, h.faceIndex ?? 0), point: h.point.clone(), distance: h.distance, back };
                }
                break;
            }
        }
        return best;
    }

    /** Nothing of the model lies between the camera and p. */
    private visible(p: THREE.Vector3, camera: THREE.Camera): boolean {
        const ndc = p.clone().project(camera);
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), camera);
        const target = ray.ray.origin.distanceTo(p);
        const hit = this.firstSurface(ray);
        return !hit || hit.distance >= target - Math.max(2e-3 * target, 0.05);
    }

    private applyDisplay(): void {
        const d = this.display;
        const key = JSON.stringify([d.overhangs, d.overhangDeg, d.highlight, d.section, d.labels, d.dimensions, d.comparison, this.theme]);
        if (key !== this.baseKey) {
            this.baseKey = key;
            this.applyBase();
        }
        this.applyInteraction();
    }

    /** Overlays that change rarely: clipping, dimming, caps, overhangs, highlights, labels. */
    private applyBase(): void {
        const d = this.display;
        this.buildGuides();
        this.clipPlanes = d.section ? [sectionPlane(d.section)] : [];
        const highlights = d.highlight ?? [];
        const dimOthers = highlights.length > 0;
        const surfaces = new Map<string, ReturnType<typeof sharedSurfaces>>();

        for (const part of this.parts) {
            for (const o of part.overlays) {
                part.group.remove(o);
                disposeObject(o);
            }
            part.overlays = [];

            // Base material state: clipping, dimming.
            const h = highlights.find((x) => x.part === part.name && (!x.instance || x.instance === part.instance));
            const isHighlighted = h !== undefined;
            const comparison = d.comparison;
            const layer = comparison?.layers[part.name];
            const overlay = comparison?.mode === "overlay";
            const ghost = overlay && layer?.before;
            const unchanged = layer?.style === "same" || layer?.sharedCopies?.includes(part.instance);
            part.group.visible = !layer || (overlay ? !(ghost && unchanged) : layer.before === (comparison?.mode === "before"));
            if (!part.group.visible) continue;
            // Parts outside a comparison focus fade further than parts beside a highlight, which stay readable as context.
            const unfocused = !!(comparison?.focus && layer?.name !== comparison.focus);
            const dim = (dimOthers && !isHighlighted) || unfocused;
            const reference = part.reference;
            const seeThrough = !!ghost || reference;
            if (layer) {
                if (overlay && !unchanged && layer.style === "changed" && !part.comparisonGroup) {
                    let intersect = surfaces.get(part.name);
                    if (!intersect) {
                        const opposite = this.parts.filter((p) => {
                            const other = comparison?.layers[p.name];
                            return other && other.before !== layer.before && other.name === layer.name && !other.sharedCopies?.includes(p.instance);
                        });
                        intersect = sharedSurfaces(opposite.map((p) => p.geometry));
                        surfaces.set(part.name, intersect);
                    }
                    const group = new THREE.Group();
                    const { shared, unique } = intersect.split(part.geometry, !ghost);
                    const add = (geometry: THREE.BufferGeometry, change: Change | null) => {
                        const patch = new THREE.Mesh(
                            geometry,
                            new THREE.MeshStandardMaterial({
                                color: part.originalColor,
                                roughness: 0.62,
                                polygonOffset: true,
                                polygonOffsetFactor: 1,
                                polygonOffsetUnits: 1,
                            }),
                        );
                        if (change) setChangeMaterial(patch.material, change);
                        patch.receiveShadow = true;
                        patch.userData.kind = "model";
                        group.add(patch);
                    };
                    if (shared) add(shared, null);
                    if (unique) add(unique, ghost ? "removed" : "added");
                    if (ghost) {
                        for (const obj of part.group.children)
                            if (obj instanceof THREE.LineSegments) {
                                const edges = intersect.edges(obj.geometry);
                                if (edges) {
                                    const lines = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ transparent: true }));
                                    lines.userData.kind = "edges";
                                    lines.renderOrder = 1;
                                    group.add(lines);
                                }
                            }
                    }
                    part.comparisonGroup = group;
                    part.group.add(group);
                }
                if (part.comparisonGroup) {
                    part.comparisonGroup.visible = overlay;
                    part.mesh.visible = !overlay;
                    if (layer.before) for (const obj of part.group.children) if (obj instanceof THREE.LineSegments) obj.visible = !overlay;
                }
                const material = part.mesh.material as THREE.MeshStandardMaterial;
                if (layer.style === "added" || layer.style === "removed") {
                    if (!overlay) material.color.copy(part.originalColor);
                    setChangeMaterial(material, overlay ? layer.style : null);
                }
            }
            part.group.traverse((obj) => {
                if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
                    const m = obj.material as THREE.Material & { opacity: number };
                    m.clippingPlanes = this.clipPlanes;
                    if (obj.userData.kind === "model") {
                        obj.castShadow = !seeThrough && !unfocused;
                        m.transparent = dim || seeThrough;
                        const solid = reference ? (isHighlighted ? REFERENCE_OPACITY.selected : REFERENCE_OPACITY.surface) : 1;
                        m.opacity = unfocused ? 0.1 : dim ? 0.22 : ghost ? 0.32 : solid;
                        // In a section a reference part's surfaces do write depth: they then hide its cut face (the cap below)
                        // everywhere but at the cut, as a printed part's opaque surfaces do.
                        m.depthWrite = !dim && (!seeThrough || (reference && !ghost && this.clipPlanes.length > 0));
                        m.needsUpdate = true;
                    }
                    if (obj.userData.kind === "edges") {
                        const line = reference ? REFERENCE_OPACITY.edges : THEMES[this.theme].edgeOpacity;
                        m.opacity = unfocused ? 0.12 : dim ? 0.15 : ghost ? 0.6 : line;
                        if (layer) (m as THREE.LineBasicMaterial).color.set(ghost ? COMPARISON_COLORS.removed : THEMES[this.theme].edges);
                    }
                }
            });

            if (this.clipPlanes.length && !dim && !ghost) {
                // Back faces seen through the cut read as a solid cross-section. A reference part's stays see-through, and
                // is drawn after its surfaces, which have written the depth that keeps it to the cut.
                const material = new THREE.MeshBasicMaterial({ color: THEMES[this.theme].cap, side: THREE.BackSide, clippingPlanes: this.clipPlanes });
                if (reference) Object.assign(material, { transparent: true, opacity: REFERENCE_OPACITY.cap, depthWrite: false });
                const cap = new THREE.Mesh(part.geometry, material);
                if (reference) cap.renderOrder = 0.5;
                cap.userData = { kind: "overlay", sharedGeometry: true };
                this.addOverlay(part, cap);
            }

            // Overhangs matter where something is printed.
            if (d.overhangs && !dim && !reference) {
                const idx = overhangTriangles(part.geometry, d.overhangDeg ?? 45);
                if (idx.length) this.addOverlay(part, overlayMesh(part.geometry, idx, OVERHANG_COLOR, 0.6, this.clipPlanes));
            }

            if (h) {
                const size = { edge: part.diag * 0.005, vertex: part.diag * 0.012 };
                for (const obj of entityOverlays(part, h, HIGHLIGHT_COLOR, 0.8, size, this.clipPlanes)) this.addOverlay(part, obj);
                // Highlighted edges and vertices also show faintly through the model, so hidden ones are still found.
                const hidden = { part: h.part, edges: h.edges, vertices: h.vertices };
                for (const obj of entityOverlays(part, hidden, HIGHLIGHT_COLOR, 0.3, size, this.clipPlanes)) {
                    obj.traverse((o) => {
                        if (o instanceof THREE.Mesh) (o.material as THREE.Material).depthTest = false;
                    });
                    this.addOverlay(part, obj);
                }
            }

            if (d.labels) {
                const label = makeLabel(reference ? `${part.instance} · reference` : part.instance, this.theme);
                if (label) {
                    const box = new THREE.Box3().setFromObject(part.mesh);
                    label.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z);
                    this.addOverlay(part, label);
                }
            }
        }
    }

    /** Selection, hover and measurement: viewport overlays that change with every pointer move. */
    private applyInteraction(): void {
        disposeGroup(this.interactionGroup);
        const d = this.display;
        const px = (n: number, part: PartEntry, fallback: number) => (this.worldPerPixel !== null ? n * this.worldPerPixel : part.diag * fallback);
        const draw = (refs: EntityRef[], opacity: number, widen: number) => {
            // Refs without an instance show on every copy of the part.
            const grouped = new Map<PartEntry, Highlight>();
            for (const r of refs) {
                for (const part of this.parts) {
                    if (part.name !== r.part || (r.instance && r.instance !== part.instance)) continue;
                    const h = grouped.get(part) ?? { part: r.part, faces: [], edges: [], vertices: [] };
                    (r.kind === "face" ? h.faces! : r.kind === "edge" ? h.edges! : h.vertices!).push(r.id);
                    grouped.set(part, h);
                }
            }
            for (const [part, h] of grouped) {
                const size = { edge: px(1.6 * widen, part, 0.004), vertex: px(4.5 * widen, part, 0.01) };
                for (const obj of entityOverlays(part, h, HIGHLIGHT_COLOR, opacity, size, this.clipPlanes)) this.interactionGroup.add(obj);
            }
        };
        if (d.selection?.length) draw(d.selection, 0.72, 1);
        if (this.hover && !d.selection?.some((r) => sameRef(r, this.hover))) draw([this.hover], 0.38, 0.8);

        const m = d.measure;
        if (m && (m.points.length || m.cursor)) {
            const scale = this.worldPerPixel ?? Math.max(this.frameBounds().getSize(new THREE.Vector3()).length(), 1) / 600;
            for (const obj of measurementOverlays(m, scale, this.theme)) this.interactionGroup.add(obj);
        }
    }

    private addOverlay(part: PartEntry, obj: THREE.Object3D): void {
        part.overlays.push(obj);
        part.group.add(obj);
    }

    private buildPlate(): void {
        disposeGroup(this.plateGroup);
        const theme = THEMES[this.theme];
        if (this.layout.kind === "assembled") {
            // An endless floor grid that fades out around the model.
            const size = this.bounds.isEmpty() ? 200 : this.bounds.getSize(new THREE.Vector3()).length();
            const center = this.bounds.isEmpty() ? new THREE.Vector3() : this.bounds.getCenter(new THREE.Vector3());
            const grid = infiniteGrid(theme.gridMinor, theme.gridMajor, new THREE.Vector2(center.x, center.y), Math.max(400, size * 4));
            grid.position.z = -0.05;
            this.plateGroup.add(grid);
            return;
        }
        const [w, d] = this.plateSize;

        const plate = new THREE.Mesh(
            new THREE.PlaneGeometry(w, d),
            new THREE.MeshStandardMaterial({
                color: theme.plate,
                roughness: 0.95,
                metalness: 0,
                polygonOffset: true,
                polygonOffsetFactor: 2,
                polygonOffsetUnits: 2,
            }),
        );
        plate.position.z = -0.05;
        this.plateGroup.add(plate);

        const minor: number[] = [];
        const major: number[] = [];
        const step = 10;
        for (let x = -w / 2; x <= w / 2 + 1e-6; x += step) {
            const target = Math.abs(Math.round(x)) % 50 === 0 ? major : minor;
            target.push(x, -d / 2, 0, x, d / 2, 0);
        }
        for (let y = -d / 2; y <= d / 2 + 1e-6; y += step) {
            const target = Math.abs(Math.round(y)) % 50 === 0 ? major : minor;
            target.push(-w / 2, y, 0, w / 2, y, 0);
        }
        this.plateGroup.add(lines(minor, theme.gridMinor), lines(major, theme.gridMajor));
        this.plateGroup.add(
            lines(
                [
                    -w / 2,
                    -d / 2,
                    0,
                    w / 2,
                    -d / 2,
                    0,
                    w / 2,
                    -d / 2,
                    0,
                    w / 2,
                    d / 2,
                    0,
                    w / 2,
                    d / 2,
                    0,
                    -w / 2,
                    d / 2,
                    0,
                    -w / 2,
                    d / 2,
                    0,
                    -w / 2,
                    -d / 2,
                    0,
                ],
                theme.plateEdge,
            ),
        );
    }

    /** Plate size labels (plate layout) and, when asked for, the model's overall dimensions (assembled). */
    private buildGuides(): void {
        disposeGroup(this.guideGroup);
        const theme = THEMES[this.theme];
        const add = (obj: THREE.Object3D | null) => obj && this.guideGroup.add(obj);
        if (this.layout.kind === "plate") {
            const [w, d] = this.plateSize;
            const gap = Math.max(w, d) * 0.03;
            add(guideLabel(`${guideMm(w)} mm`, new THREE.Vector3(0, -d / 2 - gap, 0), this.theme));
            add(guideLabel(`${guideMm(d)} mm`, new THREE.Vector3(w / 2 + gap, 0, 0), this.theme));
            return;
        }
        if (!this.display.dimensions || this.measured.isEmpty()) return;
        // The size of what gets printed: a reference part beside it is context, not part of the measure.
        const b = this.measured;
        const size = b.getSize(new THREE.Vector3());
        const center = b.getCenter(new THREE.Vector3());
        // Width and depth run along the sides facing the camera, so the model never hides them; the height
        // stands at the corner that is on the silhouette (near in Y, far in X).
        const [sx = 1, sy = -1] = this.guideSides ? this.guideSides.split(",").map(Number) : [];
        const gap = guideGap(size);
        const tick = gap * 0.25;
        const z = b.min.z + 0.1; // above the shadow catcher, which writes depth
        const xNear = sx > 0 ? b.max.x + gap : b.min.x - gap;
        const xFar = sx > 0 ? b.min.x - gap : b.max.x + gap;
        const yNear = sy > 0 ? b.max.y + gap : b.min.y - gap;
        const segs: number[] = [
            b.min.x,
            yNear,
            z,
            b.max.x,
            yNear,
            z,
            b.min.x,
            yNear - tick,
            z,
            b.min.x,
            yNear + tick,
            z,
            b.max.x,
            yNear - tick,
            z,
            b.max.x,
            yNear + tick,
            z,
            xNear,
            b.min.y,
            z,
            xNear,
            b.max.y,
            z,
            xNear - tick,
            b.min.y,
            z,
            xNear + tick,
            b.min.y,
            z,
            xNear - tick,
            b.max.y,
            z,
            xNear + tick,
            b.max.y,
            z,
            xFar,
            yNear,
            b.min.z,
            xFar,
            yNear,
            b.max.z,
            xFar - tick,
            yNear,
            b.min.z,
            xFar + tick,
            yNear,
            b.min.z,
            xFar - tick,
            yNear,
            b.max.z,
            xFar + tick,
            yNear,
            b.max.z,
        ];
        // Opaque, in a muted color: transparent lines lose the sort against the shadow catcher.
        add(lines(segs, theme.guide));
        const out = 3 * tick;
        add(guideLabel(`${guideMm(size.x)} mm`, new THREE.Vector3(center.x, yNear + sy * out, z), this.theme));
        add(guideLabel(`${guideMm(size.y)} mm`, new THREE.Vector3(xNear + sx * out, center.y, z), this.theme));
        add(guideLabel(`${guideMm(size.z)} mm`, new THREE.Vector3(xFar - sx * out, yNear, center.z), this.theme));
    }

    /** Call when the camera moves (viewport render loop): moves the dimension guides to the sides facing it. */
    updateGuides(camera: THREE.Camera = this.camera): void {
        if (!this.display.dimensions || this.layout.kind !== "assembled" || this.measured.isEmpty()) return;
        const c = this.measured.getCenter(new THREE.Vector3());
        const sides = `${camera.position.x >= c.x ? 1 : -1},${camera.position.y >= c.y ? 1 : -1}`;
        if (sides === this.guideSides) return;
        this.guideSides = sides;
        this.buildGuides();
    }

    private updateShadowFrustum(): void {
        const box = this.frameBounds();
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        const extent = Math.max(size.x, size.y, size.z) * 1.6 + 20;
        const cam = this.keyLight.shadow.camera;
        cam.left = -extent;
        cam.right = extent;
        cam.top = extent;
        cam.bottom = -extent;
        cam.near = 1;
        cam.far = 2000;
        this.keyLight.target.position.copy(center);
        this.keyLight.position.copy(center).add(new THREE.Vector3(-0.35, -0.5, 1).normalize().multiplyScalar(600));
        cam.updateProjectionMatrix();
        this.shadowPlane.scale.set(extent * 3, extent * 3, 1);
        this.shadowPlane.position.set(center.x, center.y, 0.02);
    }
}

// ---------------------------------------------------------------------------

function fitPerspective(camera: THREE.PerspectiveCamera, box: THREE.Box3, view: ViewName | THREE.Vector3, aspect: number, target: THREE.Vector3): void {
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dir = typeof view === "string" ? VIEW_DIRECTIONS[view] : view.clone().normalize();
    const fov = THREE.MathUtils.degToRad(camera.fov);
    const fitHeight = sphere.radius / Math.sin(fov / 2);
    const fitWidth = sphere.radius / Math.sin(Math.atan(Math.tan(fov / 2) * aspect));
    const distance = Math.max(fitHeight, fitWidth) * 1.08;
    target.copy(sphere.center);
    camera.aspect = aspect;
    camera.position.copy(sphere.center).addScaledVector(dir, distance);
    camera.near = Math.max(0.1, distance / 100);
    camera.far = distance * 20 + 2000;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
}

function sectionPlane({ axis, offset, flip }: Section): THREE.Plane {
    // three.js keeps the side where plane.distanceToPoint(p) >= 0.
    const plane =
        axis === "x"
            ? new THREE.Plane(new THREE.Vector3(-1, 0, 0), offset)
            : axis === "y"
              ? new THREE.Plane(new THREE.Vector3(0, 1, 0), -offset)
              : new THREE.Plane(new THREE.Vector3(0, 0, -1), offset);
    return flip ? plane.negate() : plane;
}

function applySpec(camera: THREE.PerspectiveCamera, spec: CameraSpec, aspect: number): void {
    const target = new THREE.Vector3(...spec.target);
    camera.fov = spec.fov;
    camera.aspect = aspect;
    camera.up.set(...spec.up);
    camera.position.set(...spec.position);
    const distance = camera.position.distanceTo(target);
    camera.near = Math.max(0.1, distance / 100);
    camera.far = distance * 20 + 2000;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
}

type Mat16 = [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
const IDENTITY: Matrix4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A floor grid without edges: 10 mm and 50 mm lines, antialiased, fading out with distance from the model. */
function infiniteGrid(minor: string, major: string, center: THREE.Vector2, fade: number): THREE.Mesh {
    const material = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide, // seen from below too
        uniforms: {
            uMinor: { value: new THREE.Color(minor) },
            uMajor: { value: new THREE.Color(major) },
            uCenter: { value: center },
            uFade: { value: fade },
        },
        vertexShader: `
      varying vec2 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xy;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
        fragmentShader: `
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      uniform vec2 uCenter;
      uniform float uFade;
      varying vec2 vWorld;
      float gridLine(float step) {
        vec2 p = vWorld / step;
        vec2 w = fwidth(p);
        vec2 g = abs(fract(p - 0.5) - 0.5) / w;
        // Lines closer together than a few pixels blur into a haze: fade them out.
        return (1.0 - min(min(g.x, g.y), 1.0)) * (1.0 - smoothstep(0.15, 0.4, max(w.x, w.y)));
      }
      void main() {
        float minorLine = gridLine(10.0);
        float majorLine = gridLine(50.0);
        float fade = 1.0 - smoothstep(uFade * 0.3, uFade, length(vWorld - uCenter));
        // From below, the floor sits between the camera and the model: keep it faint.
        float a = max(minorLine * 0.7, majorLine) * fade * (gl_FrontFacing ? 1.0 : 0.45);
        if (a < 0.004) discard;
        gl_FragColor = vec4(mix(uMinor, uMajor, majorLine), a);
        #include <colorspace_fragment>
      }`,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(fade * 2.2, fade * 2.2), material);
    mesh.position.set(center.x, center.y, 0);
    mesh.renderOrder = -1;
    return mesh;
}

/** Small, muted text for guides: no background box, constant size on screen. */
function guideLabel(text: string, at: THREE.Vector3, theme: Theme): THREE.Sprite | null {
    if (typeof document === "undefined") return null;
    const scale = 2;
    const font = `400 ${11 * scale}px ${tokens.fonts.mono}`;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 8 * scale;
    const h = 16 * scale;
    canvas.width = w;
    canvas.height = h;
    ctx.font = font;
    ctx.fillStyle = THEMES[theme].guide;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillText(text, w / 2, h / 2 + 1);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, sizeAttenuation: false, transparent: true }));
    // Half the size of part labels: guides should stay in the background.
    const px: [number, number] = [(w / scale) * 0.55, (h / scale) * 0.55];
    sprite.scale.set(px[0] * LABEL_NDC_PER_PX, px[1] * LABEL_NDC_PER_PX, 1);
    sprite.position.copy(at);
    sprite.renderOrder = 9;
    sprite.userData = { kind: "guide", labelPx: px };
    return sprite;
}

function sameLayout(a: Layout, b: Layout): boolean {
    return a.kind === b.kind && (a.kind === "assembled" || a.index === (b as { index: number }).index);
}

function isIdentity(m: Matrix4): boolean {
    return m.every((v, i) => Math.abs(v - IDENTITY[i]!) < 1e-12);
}

/** Transform xyz triplets in place. */
function transformed(points: Float32Array, m: THREE.Matrix4 | null): Float32Array {
    if (!m) return points;
    const v = new THREE.Vector3();
    for (let i = 0; i < points.length; i += 3) {
        v.set(points[i]!, points[i + 1]!, points[i + 2]!).applyMatrix4(m);
        points[i] = v.x;
        points[i + 1] = v.y;
        points[i + 2] = v.z;
    }
    return points;
}

function refOf(part: PartEntry, kind: EntityRef["kind"], id: number): EntityRef {
    return { part: part.name, instance: part.instance, kind, id };
}

function sameRef(a: EntityRef | null | undefined, b: EntityRef | null | undefined): boolean {
    return Boolean(a && b && a.part === b.part && a.instance === b.instance && a.kind === b.kind && a.id === b.id) || (!a && !b);
}

/** Face id for a triangle index (faceRanges are sorted by first triangle). */
function findFace(faceRanges: [number, number][], triangle: number): number {
    let lo = 0;
    let hi = faceRanges.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (faceRanges[mid]![0] <= triangle) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

/** Centers of closed edges whose points all lie at one distance from their centroid (holes, bosses). */
function circleCenters(points: Float32Array, ranges: [number, number][]): Map<number, THREE.Vector3> {
    const out = new Map<number, THREE.Vector3>();
    ranges.forEach(([start, count], id) => {
        if (count < 8) return;
        const first = new THREE.Vector3(points[3 * start], points[3 * start + 1], points[3 * start + 2]);
        const lastIndex = start + count - 1;
        const last = new THREE.Vector3(points[3 * lastIndex], points[3 * lastIndex + 1], points[3 * lastIndex + 2]);
        const c = new THREE.Vector3();
        const pts: THREE.Vector3[] = [];
        for (let k = start; k < lastIndex; k++) pts.push(new THREE.Vector3(points[3 * k], points[3 * k + 1], points[3 * k + 2]));
        for (const p of pts) c.add(p);
        c.divideScalar(pts.length);
        const radii = pts.map((p) => p.distanceTo(c));
        const r = radii.reduce((x, y) => x + y, 0) / radii.length;
        if (first.distanceTo(last) > r * 0.02 || r < 1e-6) return;
        if (radii.every((x) => Math.abs(x - r) < r * 0.02)) out.set(id, c);
    });
    return out;
}

/** Overlays for highlighted faces (tinted), edges (tubes) and vertices (dots) of one part. */
function entityOverlays(
    part: PartEntry,
    h: Highlight,
    color: string,
    opacity: number,
    size: { edge: number; vertex: number },
    clip: THREE.Plane[],
): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    if (h.faces?.length) {
        const idx = faceTriangles(part.geometry, part.faceRanges, h.faces);
        if (idx.length) out.push(overlayMesh(part.geometry, idx, color, opacity, clip));
    }
    if (h.edges?.length) {
        const material = new THREE.MeshBasicMaterial({ color, transparent: opacity < 0.8, opacity: Math.min(1, opacity + 0.2), clippingPlanes: clip });
        const segments: [THREE.Vector3, THREE.Vector3][] = [];
        for (const id of h.edges) {
            const range = part.edgeRanges[id];
            if (!range) continue;
            const [start, count] = range;
            const p = part.edgePoints;
            for (let k = start; k < start + count - 1; k++) {
                segments.push([new THREE.Vector3(p[3 * k], p[3 * k + 1], p[3 * k + 2]), new THREE.Vector3(p[3 * k + 3], p[3 * k + 4], p[3 * k + 5])]);
            }
        }
        if (segments.length) out.push(tubes(segments, size.edge, material));
        else material.dispose();
    }
    if (h.vertices?.length) {
        for (const id of h.vertices) {
            const v = part.vertices;
            if (3 * id + 2 >= v.length) continue;
            const dot = new THREE.Mesh(
                new THREE.SphereGeometry(size.vertex, 16, 12),
                new THREE.MeshBasicMaterial({ color, transparent: opacity < 0.8, opacity: Math.min(1, opacity + 0.2), clippingPlanes: clip }),
            );
            dot.position.set(v[3 * id]!, v[3 * id + 1]!, v[3 * id + 2]!);
            dot.renderOrder = 3;
            dot.userData = { kind: "overlay" };
            out.push(dot);
        }
    }
    return out;
}

/** Thin cylinders along line segments, as one instanced mesh (lines are always 1 px wide in WebGL). */
function tubes(segments: [THREE.Vector3, THREE.Vector3][], radius: number, material: THREE.Material): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 8, 1, false), material, segments.length);
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const m = new THREE.Matrix4();
    segments.forEach(([a, b], i) => {
        const dir = b.clone().sub(a);
        const len = dir.length();
        q.setFromUnitVectors(up, len > 1e-9 ? dir.divideScalar(len) : up);
        // A little longer than the segment, so joints between segments don't show gaps.
        m.compose(a.clone().add(b).multiplyScalar(0.5), q, new THREE.Vector3(radius, len + radius, radius));
        mesh.setMatrixAt(i, m);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.renderOrder = 3;
    mesh.userData = { kind: "overlay" };
    return mesh;
}

/** A measurement: points, the line between them (dashed while placing), and the distance. Drawn on top of the model. */
function measurementOverlays(m: Measurement, worldPerPixel: number, theme: Theme): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    const pts = m.points.map((p) => new THREE.Vector3(...p));
    const cursor = m.cursor ? new THREE.Vector3(...m.cursor) : null;
    const dot = (p: THREE.Vector3, r: number, opacity: number) => {
        const mesh = new THREE.Mesh(
            new THREE.SphereGeometry(r * worldPerPixel, 16, 12),
            new THREE.MeshBasicMaterial({ color: MEASURE_COLOR, depthTest: false, transparent: true, opacity }),
        );
        mesh.position.copy(p);
        mesh.renderOrder = 20;
        mesh.userData = { kind: "overlay" };
        out.push(mesh);
    };
    pts.forEach((p) => dot(p, 4, 1));
    const end = pts[1] ?? (pts[0] && cursor ? cursor : null);
    if (cursor && pts.length < 2) dot(cursor, 3.5, 0.7);
    if (pts[0] && end) {
        const geometry = new THREE.BufferGeometry().setFromPoints([pts[0], end]);
        const placing = !pts[1];
        const line = new THREE.Line(
            geometry,
            placing
                ? new THREE.LineDashedMaterial({
                      color: MEASURE_COLOR,
                      depthTest: false,
                      transparent: true,
                      dashSize: 6 * worldPerPixel,
                      gapSize: 4 * worldPerPixel,
                  })
                : new THREE.LineBasicMaterial({ color: MEASURE_COLOR, depthTest: false, transparent: true }),
        );
        if (placing) line.computeLineDistances();
        line.renderOrder = 19;
        line.userData = { kind: "overlay" };
        out.push(line);
        const label = makeLabel(`${formatMm(pts[0].distanceTo(end))} mm`, theme);
        if (label) {
            label.position.copy(pts[0]).add(end).multiplyScalar(0.5);
            label.center.set(0.5, -0.4);
            label.renderOrder = 21;
            out.push(label);
        }
    }
    return out;
}

/** How far the dimension guides stand off the model. */
function guideGap(size: THREE.Vector3): number {
    return Math.max(4, size.length() * 0.1);
}

/** 60, 47.3: whole millimetres stay whole. */
function guideMm(n: number): string {
    return String(Math.round(n * 10) / 10);
}

function formatMm(n: number): string {
    return n >= 100 ? n.toFixed(1) : n.toFixed(2);
}

/** Triangle indices (into the index buffer, as vertex index triplets) facing down steeper than maxDeg from vertical. */
function overhangTriangles(geometry: THREE.BufferGeometry, maxDeg: number): number[] {
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const index = geometry.getIndex()!;
    const limit = Math.sin(THREE.MathUtils.degToRad(maxDeg + 1));
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const n = new THREE.Vector3();
    const out: number[] = [];
    for (let t = 0; t < index.count; t += 3) {
        const ia = index.getX(t);
        const ib = index.getX(t + 1);
        const ic = index.getX(t + 2);
        a.fromBufferAttribute(pos, ia);
        b.fromBufferAttribute(pos, ib);
        c.fromBufferAttribute(pos, ic);
        if (Math.max(a.z, b.z, c.z) <= 0.05) continue; // on the plate
        n.subVectors(b, a).cross(c.clone().sub(a));
        const len = n.length();
        if (len < 1e-12) continue;
        if (n.z / len < -limit) out.push(ia, ib, ic);
    }
    return out;
}

function faceTriangles(geometry: THREE.BufferGeometry, faceRanges: [number, number][], faces: number[]): number[] {
    const index = geometry.getIndex()!;
    const out: number[] = [];
    for (const f of faces) {
        const range = faceRanges[f];
        if (!range) continue;
        const [first, count] = range;
        for (let t = first; t < first + count; t++) out.push(index.getX(3 * t), index.getX(3 * t + 1), index.getX(3 * t + 2));
    }
    return out;
}

function overlayMesh(geometry: THREE.BufferGeometry, indices: number[], color: string, opacity: number, clip: THREE.Plane[]): THREE.Mesh {
    // Own, compact copy of just these triangles, so disposing the overlay never touches the part's buffers.
    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const out = new Float32Array(indices.length * 3);
    indices.forEach((vi, k) => {
        out[3 * k] = pos.getX(vi);
        out[3 * k + 1] = pos.getY(vi);
        out[3 * k + 2] = pos.getZ(vi);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(out, 3));
    const mesh = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: clip }),
    );
    mesh.renderOrder = 2;
    mesh.userData = { kind: "overlay" };
    return mesh;
}

function makeLabel(text: string, theme: Theme): THREE.Sprite | null {
    if (typeof document === "undefined") return null;
    const scale = 2;
    const font = `600 ${13 * scale}px ui-sans-serif, -apple-system, system-ui, sans-serif`;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 16 * scale;
    const h = 24 * scale;
    canvas.width = w;
    canvas.height = h;
    ctx.font = font;
    ctx.fillStyle = theme === "dark" ? "rgba(32,34,40,0.92)" : "rgba(255,255,255,0.92)";
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, 6 * scale);
    ctx.fill();
    ctx.fillStyle = theme === "dark" ? "#f1f2f4" : "#14161b";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 8 * scale, h / 2 + 1);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, sizeAttenuation: false }));
    sprite.scale.set((w / scale) * LABEL_NDC_PER_PX, (h / scale) * LABEL_NDC_PER_PX, 1);
    sprite.center.set(0.5, -0.3);
    sprite.renderOrder = 10;
    sprite.userData = { kind: "overlay", labelPx: [w / scale, h / scale] };
    return sprite;
}

function lines(positions: number[], color: string): THREE.LineSegments {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color }));
}

function disposeObject(obj: THREE.Object3D): void {
    obj.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Sprite) {
            // Section caps reuse the part's geometry: only dispose geometry an object owns.
            if (!o.userData.sharedGeometry && !(o instanceof THREE.Sprite)) o.geometry.dispose();
            const m = o.material as THREE.Material | THREE.Material[];
            (Array.isArray(m) ? m : [m]).forEach((mat) => {
                (mat as THREE.SpriteMaterial).map?.dispose();
                mat.dispose();
            });
        }
    });
}

function disposeGroup(group: THREE.Group): void {
    for (const child of [...group.children]) {
        disposeObject(child);
        group.remove(child);
    }
}

function boxesClose(a: THREE.Box3, b: THREE.Box3): boolean {
    if (a.isEmpty() || b.isEmpty()) return false;
    const size = Math.max(...a.getSize(new THREE.Vector3()).toArray(), 1);
    return a.min.distanceTo(b.min) < size * 0.25 && a.max.distanceTo(b.max) < size * 0.25;
}

export { renderViews, type RenderViewsOptions } from "./render.ts";
export type { CameraSpec, EntityRef, Layout } from "@infill/schemas";
export { THREE };
