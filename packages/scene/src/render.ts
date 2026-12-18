// Multi-view composite renders (for the agent, and later thumbnails).
import * as THREE from "three";
import type { CameraSpec } from "@infill/schemas";
import type { PartScene, RenderView } from "./index.ts";

export type RenderViewsOptions = {
    views?: RenderView[];
    /** Camera for the "user" view. */
    camera?: CameraSpec;
    tileWidth?: number;
    tileHeight?: number;
    /** CSS color behind the model. */
    background?: string;
    /** Text color for annotations. */
    ink?: string;
    /** 1 fits the model (or the plate); 2 is twice as close, around the middle. */
    zoom?: number;
};

const VIEW_TITLES: Record<RenderView, string> = {
    user: "USER'S VIEW · when the link was made",
    iso: "ISO",
    front: "FRONT · looking +Y",
    back: "BACK · looking −Y",
    top: "TOP · looking −Z",
    right: "RIGHT · looking −X",
    left: "LEFT · looking +X",
    bottom: "BOTTOM · looking +Z (mirrored)",
};

const AXIS_COLORS = { X: "#e5484d", Y: "#30a46c", Z: "#3e63dd" };

/**
 * Render several views of the scene into one annotated image.
 * Front/top/right are orthographic, so sizes can be compared directly; iso is perspective.
 * The renderer should be created with preserveDrawingBuffer: true.
 */
export function renderViews(renderer: THREE.WebGLRenderer, scene: PartScene, options: RenderViewsOptions = {}): HTMLCanvasElement {
    const views = options.views?.length ? options.views : (["iso", "front", "top", "right"] as RenderView[]);
    const tw = options.tileWidth ?? 512;
    const th = options.tileHeight ?? 384;
    const cols = views.length === 1 ? 1 : 2;
    const rows = Math.ceil(views.length / cols);
    const width = cols * tw;
    const height = rows * th;
    // The web app's --viewport and --foreground tokens (light theme).
    const background = options.background ?? "#f1f4f5";
    const ink = options.ink ?? "#090b0c";

    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.setClearColor(new THREE.Color(background), 1);
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);

    const cameras: THREE.Camera[] = [];
    views.forEach((view, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = col * tw;
        const y = (rows - 1 - row) * th; // WebGL origin is bottom-left
        const cam = scene.cameraFor(view, tw / th, options.camera, options.zoom ?? 1);
        cameras.push(cam);
        scene.setShadows(view === "iso" || view === "user");
        scene.setLabelScale(cam instanceof THREE.OrthographicCamera ? (cam.right - cam.left) / tw : null);
        renderer.setViewport(x, y, tw, th);
        renderer.setScissor(x, y, tw, th);
        renderer.render(scene.scene, cam);
    });
    renderer.setScissorTest(false);
    scene.setShadows(true);
    scene.setLabelScale(null);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(renderer.domElement, 0, 0, width, height);

    // The printed parts' size, not the framed area (which includes the plate in the plate layout, and reference parts).
    const model = scene.modelBounds();
    const size = (model.isEmpty() ? scene.frameBounds() : model).getSize(new THREE.Vector3());
    const measured = scene.showsReferenceParts() ? ", printed parts" : "";
    ctx.font = "600 13px ui-sans-serif, -apple-system, system-ui, sans-serif";
    ctx.textBaseline = "top";
    views.forEach((view, i) => {
        const x0 = (i % cols) * tw;
        const y0 = Math.floor(i / cols) * th;

        ctx.fillStyle = ink;
        ctx.globalAlpha = 0.85;
        ctx.fillText(VIEW_TITLES[view], x0 + 12, y0 + 10);
        ctx.globalAlpha = 0.6;
        ctx.font = "12px ui-sans-serif, -apple-system, system-ui, sans-serif";
        ctx.fillText(dimensionText(view, size) + measured, x0 + 12, y0 + 28);
        ctx.font = "600 13px ui-sans-serif, -apple-system, system-ui, sans-serif";
        ctx.globalAlpha = 1;

        drawAxes(ctx, cameras[i]!, x0 + 34, y0 + th - 34, ink);

        // Tile separators.
        ctx.strokeStyle = ink;
        ctx.globalAlpha = 0.12;
        ctx.lineWidth = 1;
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, tw - 1, th - 1);
        ctx.globalAlpha = 1;
    });

    return canvas;
}

function dimensionText(view: RenderView, s: THREE.Vector3): string {
    const f = (n: number) => (Number.isInteger(Math.round(n * 10) / 10) ? Math.round(n).toString() : n.toFixed(1));
    if (view === "front" || view === "back") return `X ${f(s.x)} × Z ${f(s.z)} mm`;
    if (view === "top" || view === "bottom") return `X ${f(s.x)} × Y ${f(s.y)} mm`;
    if (view === "right" || view === "left") return `Y ${f(s.y)} × Z ${f(s.z)} mm`;
    return `${f(s.x)} × ${f(s.y)} × ${f(s.z)} mm (X × Y × Z)`;
}

function drawAxes(ctx: CanvasRenderingContext2D, camera: THREE.Camera, cx: number, cy: number, ink: string): void {
    camera.updateMatrixWorld();
    const inv = new THREE.Matrix4().copy(camera.matrixWorld).invert();
    const axes: [keyof typeof AXIS_COLORS, THREE.Vector3][] = [
        ["X", new THREE.Vector3(1, 0, 0)],
        ["Y", new THREE.Vector3(0, 1, 0)],
        ["Z", new THREE.Vector3(0, 0, 1)],
    ];
    const len = 20;
    ctx.lineWidth = 2;
    ctx.font = "600 11px ui-sans-serif, -apple-system, system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (const [label, dir] of axes) {
        const v = dir.clone().transformDirection(inv); // camera space: x right, y up
        const dx = v.x * len;
        const dy = -v.y * len;
        const color = AXIS_COLORS[label];
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        if (Math.hypot(dx, dy) < 3) {
            // Pointing at or away from the viewer.
            ctx.beginPath();
            ctx.arc(cx, cy, 3, 0, Math.PI * 2);
            if (v.z > 0) ctx.fill();
            else ctx.stroke();
            ctx.fillText(label, cx + 6, cy - 8);
            continue;
        }
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + dx, cy + dy);
        ctx.stroke();
        ctx.fillText(label, cx + dx * 1.35 - 3, cy + dy * 1.35);
    }
    ctx.fillStyle = ink;
    ctx.textBaseline = "top";
}
