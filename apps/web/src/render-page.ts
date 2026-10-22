// Headless render page: the server loads this in Chrome and calls window.infill.render().
// Uses the same scene package as the viewport, so the agent sees what the user sees.
import * as THREE from "three";
import type { CameraSpec, Layout, MeshPayload } from "@infill/schemas";
import { PartScene, renderViews, type DisplayOptions, type RenderView } from "@infill/scene";

export type RenderRequest = {
    meshUrl: string;
    display?: DisplayOptions;
    views?: RenderView[];
    tile?: [number, number];
    camera?: CameraSpec;
    /** Assembled (default) or one plate. */
    layout?: Layout;
    zoom?: number;
};

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
PartScene.configureRenderer(renderer);
const scene = new PartScene({ theme: "light" });

async function render(req: RenderRequest): Promise<string> {
    const res = await fetch(req.meshUrl);
    if (!res.ok) throw new Error(`mesh ${res.status}`);
    const mesh = (await res.json()) as MeshPayload;
    scene.setModel(mesh, req.layout ?? { kind: "assembled" });
    scene.setDisplay(req.display ?? {});
    const [tw, th] = req.tile ?? [512, 384];
    const canvas = renderViews(renderer, scene, { views: req.views, camera: req.camera, tileWidth: tw, tileHeight: th, zoom: req.zoom });
    return canvas.toDataURL("image/png");
}

const gl = renderer.getContext();
(window as unknown as { infill: unknown }).infill = {
    ready: true,
    info: { renderer: gl.getParameter(gl.RENDERER) as string, webgl2: renderer.capabilities.isWebGL2 },
    render,
};
