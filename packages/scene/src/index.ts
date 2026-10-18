// Shared three.js scene for Partsmith: used by the browser viewport and the headless agent renderer.
// Plain three.js, built-in materials only, no React. The caller owns the renderer and the render loop.
import * as THREE from "three";
import { decodeFloat32, decodeUint32, type MeshPayload, type PartMesh } from "@partsmith/schemas";

export type Theme = "light" | "dark";
export type ViewName = "iso" | "front" | "top" | "right" | "bottom";
export type Axis = "x" | "y" | "z";

export const PART_PALETTE = ["#4C8BF5", "#F59E0B", "#10B981", "#EF4444", "#8B5CF6", "#EC4899"];

const THEMES = {
  light: { plate: "#e9eaed", gridMinor: "#d9dbe0", gridMajor: "#c4c7ce", plateEdge: "#b9bcc4", edges: "#11141b", edgeOpacity: 0.7, shadow: 0.16, cap: "#7c818c" },
  dark: { plate: "#1d1f24", gridMinor: "#2d3038", gridMajor: "#3c4049", plateEdge: "#4a4e58", edges: "#05060a", edgeOpacity: 0.8, shadow: 0.35, cap: "#5b606b" },
} as const;

const OVERHANG_COLOR = "#ef4444";
const LABEL_NDC_PER_PX = 0.0016;
const HIGHLIGHT_COLOR = "#facc15";

export const VIEW_DIRECTIONS: Record<ViewName, THREE.Vector3> = {
  iso: new THREE.Vector3(1, -1.25, 0.95).normalize(),
  front: new THREE.Vector3(0, -1, 0),
  // A hair of tilt keeps +Y up on screen without changing camera.up (orbit controls rely on a fixed up).
  top: new THREE.Vector3(0, -1e-4, 1).normalize(),
  right: new THREE.Vector3(1, 0, 0),
  // From below, to see overhangs. The plate is single-sided, so it doesn't block the view.
  bottom: new THREE.Vector3(0, -1e-4, -1).normalize(),
};

/** What to show on top of the plain model. All optional; the default is the plain model. */
export type DisplayOptions = {
  /** Paint downward faces steeper than `overhangDeg` from vertical (not resting on the plate) red. */
  overhangs?: boolean;
  overhangDeg?: number;
  /** Highlight whole parts or specific faces (face ids = indices into part.faces()). Other parts are dimmed. */
  highlight?: { part: string; faces?: number[] }[];
  /**
   * Cut the model with a plane. The cut faces the matching standard view:
   * x keeps x ≤ offset (seen from the right), y keeps y ≥ offset (seen from the front), z keeps z ≤ offset (seen from the top).
   */
  section?: { axis: Axis; offset: number } | null;
  /** Show part names. */
  labels?: boolean;
};

export type PartSceneOptions = {
  theme?: Theme;
  /** Build plate size in mm (X, Y). */
  plate?: [number, number];
};

type PartEntry = {
  name: string;
  group: THREE.Group;
  geometry: THREE.BufferGeometry;
  mesh: THREE.Mesh;
  faceRanges: [number, number][];
  overlays: THREE.Object3D[];
};

/** One model on a build plate. Z is up; the plate is the XY plane at z = 0. */
export class PartScene {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private theme: Theme;
  private plateSize: [number, number];
  private plateGroup = new THREE.Group();
  private modelGroup = new THREE.Group();
  private shadowPlane: THREE.Mesh;
  private keyLight: THREE.DirectionalLight;
  private bounds = new THREE.Box3();
  private parts: PartEntry[] = [];
  private display: DisplayOptions = {};
  private clipPlanes: THREE.Plane[] = [];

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
    this.plateSize = options.plate ?? [256, 256];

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

    this.shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShadowMaterial({ opacity: THEMES[this.theme].shadow, transparent: true }),
    );
    this.shadowPlane.receiveShadow = true;
    this.shadowPlane.position.z = 0.02;

    this.scene.add(this.plateGroup, this.shadowPlane, this.modelGroup);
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

  /** Replace the displayed model. Returns true if the model's bounds changed noticeably (callers may re-frame). */
  setModel(payload: MeshPayload | null): boolean {
    const previous = this.bounds.clone();
    disposeGroup(this.modelGroup);
    this.parts = [];
    this.bounds.makeEmpty();
    if (payload) {
      payload.parts.forEach((part, i) => {
        const entry = this.buildPart(part, i);
        this.parts.push(entry);
        this.modelGroup.add(entry.group);
      });
      this.bounds.setFromObject(this.modelGroup);
    }
    this.updateShadowFrustum();
    this.applyDisplay();
    return previous.isEmpty() || !boxesClose(previous, this.bounds);
  }

  /** Overlays: overhangs, highlights, section cut and labels. Cheap to call repeatedly. */
  setDisplay(display: DisplayOptions): void {
    this.display = display;
    this.applyDisplay();
  }

  /** Bounds of the model, or of the build plate when empty. */
  frameBounds(): THREE.Box3 {
    if (!this.bounds.isEmpty()) return this.bounds.clone();
    const [w, d] = this.plateSize;
    return new THREE.Box3(new THREE.Vector3(-w / 2, -d / 2, 0), new THREE.Vector3(w / 2, d / 2, 20));
  }

  /** Point the main (perspective) camera at the model from a named direction, fitting it to the viewport. */
  frame(view: ViewName, aspect: number, target = new THREE.Vector3()): THREE.Vector3 {
    fitPerspective(this.camera, this.frameBounds(), view, aspect, target);
    return target;
  }

  /** A standalone camera for a view: orthographic for front/top/right (measurable), perspective for iso. */
  cameraFor(view: ViewName, aspect: number): THREE.Camera {
    const box = this.frameBounds();
    if (view === "iso") {
      const cam = new THREE.PerspectiveCamera(this.camera.fov, aspect, 0.5, 20000);
      cam.up.set(0, 0, 1);
      fitPerspective(cam, box, view, aspect, new THREE.Vector3());
      return cam;
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const dir = VIEW_DIRECTIONS[view];
    // Visible extent on screen for each view: (horizontal, vertical).
    const [w, h] = view === "front" ? [size.x, size.z] : view === "top" || view === "bottom" ? [size.x, size.y] : [size.y, size.z];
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
    this.modelGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Sprite) || !obj.userData.labelPx) return;
      const [w, h] = obj.userData.labelPx as [number, number];
      const material = obj.material as THREE.SpriteMaterial;
      material.sizeAttenuation = worldPerPixel !== null;
      const k = worldPerPixel ?? LABEL_NDC_PER_PX;
      obj.scale.set(w * k, h * k, 1);
    });
  }

  partNames(): string[] {
    return this.parts.map((p) => p.name);
  }

  dispose(): void {
    disposeGroup(this.modelGroup);
    disposeGroup(this.plateGroup);
    this.shadowPlane.geometry.dispose();
    (this.shadowPlane.material as THREE.Material).dispose();
  }

  // -------------------------------------------------------------------------

  private buildPart(part: PartMesh, index: number): PartEntry {
    const group = new THREE.Group();
    group.name = part.name;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(decodeFloat32(part.positions), 3));
    geometry.setIndex(new THREE.BufferAttribute(decodeUint32(part.indices), 1));
    // Every face has its own vertices, so normals are smooth within a face and sharp between faces.
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    const color = new THREE.Color(part.color ?? PART_PALETTE[index % PART_PALETTE.length]);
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
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { part: part.name, faceRanges: part.faceRanges, kind: "model" };
    group.add(mesh);

    const edgePoints = decodeFloat32(part.edgePositions);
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
    return { name: part.name, group, geometry, mesh, faceRanges: part.faceRanges as [number, number][], overlays: [] };
  }

  private applyDisplay(): void {
    const d = this.display;
    this.clipPlanes = d.section ? [sectionPlane(d.section.axis, d.section.offset)] : [];
    const highlighted = new Map((d.highlight ?? []).map((h) => [h.part, h.faces]));
    const dimOthers = highlighted.size > 0;

    for (const part of this.parts) {
      for (const o of part.overlays) {
        part.group.remove(o);
        disposeObject(o);
      }
      part.overlays = [];

      // Base material state: clipping, dimming.
      const isHighlighted = highlighted.has(part.name);
      const dim = dimOthers && !isHighlighted;
      part.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          const m = obj.material as THREE.Material & { opacity: number };
          m.clippingPlanes = this.clipPlanes;
          if (obj.userData.kind === "model") {
            m.transparent = dim;
            m.opacity = dim ? 0.22 : 1;
            m.depthWrite = !dim;
            m.needsUpdate = true;
          }
          if (obj.userData.kind === "edges") m.opacity = dim ? 0.15 : THEMES[this.theme].edgeOpacity;
        }
      });

      if (this.clipPlanes.length && !dim) {
        // Back faces seen through the cut read as a solid cross-section.
        const cap = new THREE.Mesh(
          part.geometry,
          new THREE.MeshBasicMaterial({ color: THEMES[this.theme].cap, side: THREE.BackSide, clippingPlanes: this.clipPlanes }),
        );
        cap.userData = { kind: "overlay", sharedGeometry: true };
        this.addOverlay(part, cap);
      }

      if (d.overhangs && !dim) {
        const idx = overhangTriangles(part.geometry, d.overhangDeg ?? 45);
        if (idx.length) this.addOverlay(part, overlayMesh(part.geometry, idx, OVERHANG_COLOR, 0.6, this.clipPlanes));
      }

      if (isHighlighted) {
        const faces = highlighted.get(part.name);
        if (faces?.length) {
          const idx = faceTriangles(part.geometry, part.faceRanges, faces);
          if (idx.length) this.addOverlay(part, overlayMesh(part.geometry, idx, HIGHLIGHT_COLOR, 0.75, this.clipPlanes));
        }
      }

      if (d.labels) {
        const label = makeLabel(part.name, this.theme);
        if (label) {
          const box = new THREE.Box3().setFromObject(part.mesh);
          label.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z);
          this.addOverlay(part, label);
        }
      }
    }
  }

  private addOverlay(part: PartEntry, obj: THREE.Object3D): void {
    part.overlays.push(obj);
    part.group.add(obj);
  }

  private buildPlate(): void {
    disposeGroup(this.plateGroup);
    const theme = THEMES[this.theme];
    const [w, d] = this.plateSize;

    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ color: theme.plate, roughness: 0.95, metalness: 0, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }),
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
    this.plateGroup.add(lines([-w / 2, -d / 2, 0, w / 2, -d / 2, 0, w / 2, -d / 2, 0, w / 2, d / 2, 0, w / 2, d / 2, 0, -w / 2, d / 2, 0, -w / 2, d / 2, 0, -w / 2, -d / 2, 0], theme.plateEdge));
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

function fitPerspective(camera: THREE.PerspectiveCamera, box: THREE.Box3, view: ViewName, aspect: number, target: THREE.Vector3): void {
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const dir = VIEW_DIRECTIONS[view];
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

function sectionPlane(axis: Axis, offset: number): THREE.Plane {
  // three.js keeps the side where plane.distanceToPoint(p) >= 0.
  if (axis === "x") return new THREE.Plane(new THREE.Vector3(-1, 0, 0), offset);
  if (axis === "y") return new THREE.Plane(new THREE.Vector3(0, 1, 0), -offset);
  return new THREE.Plane(new THREE.Vector3(0, 0, -1), offset);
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
    if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments || o instanceof THREE.Sprite) {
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
export { THREE };
