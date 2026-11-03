import { useEffect, useEffectEvent, type RefObject } from "react";
import type { Palette, PrintScene } from "@/features/site/scene/print-scene";

export const PHONE_STAND = "/site/phone-stand.bin";

type Options = {
    url: string;
    palette: "light" | "dark";
    fill?: number;
    /** Called once the scene is up; returns the per-frame step (time in ms since start, true with reduced motion). */
    start: (scene: PrintScene) => (t: number, reduced: boolean) => void;
};

/**
 * Runs a site scene on a canvas. three.js and the model load only after the page is up (they're not in the site's own
 * chunk), frames run only while the canvas is on screen, and with reduced motion the step runs once and stops.
 */
export function useSiteScene(canvas: RefObject<HTMLCanvasElement | null>, { url, palette, fill, start }: Options) {
    const onStart = useEffectEvent(start);

    useEffect(() => {
        const el = canvas.current;
        if (!el) return;
        let disposed = false;
        let scene: PrintScene | null = null;
        let raf = 0;
        let visible = false;
        let step: ((t: number, reduced: boolean) => void) | null = null;
        let t0 = 0;
        let paused = 0;
        let pausedAt = 0;
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

        const resize = () => {
            if (!scene) return;
            const { width, height } = el.getBoundingClientRect();
            if (width > 0 && height > 0) scene.resize(width, height);
        };
        const resizer = new ResizeObserver(() => {
            resize();
            if (reduced && step) step(0, true);
        });
        const tick = (now: number) => {
            if (!step || !visible) return;
            step(now - t0 - paused, false);
            raf = requestAnimationFrame(tick);
        };
        const watcher = new IntersectionObserver((entries) => {
            const was = visible;
            visible = entries.some((e) => e.isIntersecting);
            if (reduced || !step) return;
            if (visible && !was) {
                if (pausedAt) paused += performance.now() - pausedAt;
                pausedAt = 0;
                raf = requestAnimationFrame(tick);
            } else if (!visible && was) {
                pausedAt = performance.now();
                cancelAnimationFrame(raf);
            }
        });

        Promise.all([import("@/features/site/scene/print-scene"), import("@/features/site/scene/mesh-asset")])
            .then(async ([{ PrintScene, LIGHT, DARK }, { loadMeshAsset }]) => {
                const asset = await loadMeshAsset(url);
                if (disposed) return;
                const colors: Palette = palette === "dark" ? DARK : LIGHT;
                scene = new PrintScene(el, asset, colors, { fill });
                resize();
                step = onStart(scene);
                t0 = performance.now();
                el.dataset.ready = "true";
                if (reduced) step(0, true);
                else if (visible) raf = requestAnimationFrame(tick);
            })
            .catch((err) => console.error("site scene:", err));

        resizer.observe(el);
        watcher.observe(el);
        return () => {
            disposed = true;
            cancelAnimationFrame(raf);
            resizer.disconnect();
            watcher.disconnect();
            scene?.dispose();
        };
    }, [canvas, url, palette, fill]);
}
