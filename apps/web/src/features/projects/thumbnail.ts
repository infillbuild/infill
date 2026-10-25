// Project thumbnails: one shared offscreen renderer draws a version's iso view into an image, so a project grid
// holds plain <img>s rather than a WebGL context per card. Versions never change, so each image is made once per theme.
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import * as THREE from "three";
import type { MeshPayload } from "@infill/schemas";
import { PartScene, type Theme } from "@infill/scene";
import { meshQuery } from "@/api/projects";

const WIDTH = 640;
const HEIGHT = 480;
const cache = new Map<string, string>();
let shared: { renderer: THREE.WebGLRenderer; scene: PartScene } | null = null;

function render(mesh: MeshPayload, theme: Theme): string {
    if (!shared) {
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        PartScene.configureRenderer(renderer);
        renderer.setPixelRatio(1);
        renderer.setSize(WIDTH, HEIGHT, false);
        renderer.setClearColor(0x000000, 0);
        shared = { renderer, scene: new PartScene({ theme }) };
    }
    const { renderer, scene } = shared;
    scene.setTheme(theme);
    scene.setModel(mesh, { kind: "assembled" });
    renderer.render(scene.scene, scene.cameraFor("iso", WIDTH / HEIGHT, undefined, 1.15));
    return renderer.domElement.toDataURL("image/png");
}

/** An image of the version's assembled model from the iso view, or null while its mesh loads. */
export function useThumbnail(projectId: string, seq: number | null, theme: Theme): string | null {
    const key = `${projectId}:${seq}:${theme}`;
    const { data: mesh } = useQuery({ ...meshQuery(projectId, seq ?? 0), enabled: seq !== null && !cache.has(key) });
    return useMemo(() => {
        const hit = cache.get(key);
        if (hit || !mesh) return hit ?? null;
        const url = render(mesh, theme);
        cache.set(key, url);
        return url;
    }, [key, mesh, theme]);
}
