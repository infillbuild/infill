import { useCallback, useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { MeshAsset } from "@/features/site/scene/mesh-asset";
import type { Palette, PrintScene } from "@/features/site/scene/print-scene";

export type LoadModel = (url: string) => Promise<MeshAsset>;

type Options = {
    /** The model the scene starts with. */
    url: string;
    palette: "light" | "dark";
    fill?: number;
    /**
     * Called once the scene is up; returns the per-frame step (time in ms since start, true with reduced motion). `load`
     * fetches another model (cached), for `scene.setAsset`.
     */
    start: (scene: PrintScene, load: LoadModel) => (t: number, reduced: boolean) => void;
};

/**
 * Runs a site scene on a canvas; returns a function that draws a frame now (for a change made from outside the loop,
 * e.g. a button, which with reduced motion would otherwise wait for the next resize). three.js and the model load only after the page is up (they're not in the site's own
 * chunk), frames run only while the canvas is on screen, and with reduced motion the step runs once and stops.
 */
export function useSiteScene(canvas: RefObject<HTMLCanvasElement | null>, { url, palette, fill, start }: Options) {
    const onStart = useEffectEvent(start);
    const redraw = useRef<() => void>(() => {});

    useEffect(() => {
        const el = canvas.current;
        if (!el) return;
        let disposed = false;
        let scene: PrintScene | null = null;
        let raf = 0;
        let visible = false;
        let step: ((t: number, reduced: boolean) => void) | null = null;
        // The scene's own clock: the time between frames, added up. It starts at 0, never runs backward, and stands still
        // while the canvas is off screen or the tab is in the background. (A frame's timestamp can be a few ms earlier
        // than performance.now() read just before it, so subtracting a start time could give a negative time.)
        let clock = 0;
        let last: number | null = null;
        let failed = false;
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

        const resize = () => {
            if (!scene) return;
            const { width, height } = el.getBoundingClientRect();
            if (width > 0 && height > 0) scene.resize(width, height);
        };
        redraw.current = () => {
            if (reduced && step) step(0, true);
        };
        const resizer = new ResizeObserver(() => {
            resize();
            if (reduced && step) step(0, true);
        });
        // Drag left/right to turn the model; it coasts a little after letting go. Vertical swipes still scroll (touch-action).
        const RADIANS_PER_PX = 0.009;
        let dragging: number | null = null;
        let lastX = 0;
        let velocity = 0;
        const down = (e: PointerEvent) => {
            if (!scene || (e.pointerType === "mouse" && e.button !== 0)) return;
            dragging = e.pointerId;
            lastX = e.clientX;
            velocity = 0;
            el.setPointerCapture(e.pointerId);
            el.classList.add("dragging");
        };
        const move = (e: PointerEvent) => {
            if (!scene || e.pointerId !== dragging) return;
            const delta = (e.clientX - lastX) * RADIANS_PER_PX;
            lastX = e.clientX;
            velocity = delta;
            scene.spin(delta);
            if (reduced) step?.(0, true);
        };
        const up = (e: PointerEvent) => {
            if (e.pointerId !== dragging) return;
            dragging = null;
            if (reduced) velocity = 0;
            el.classList.remove("dragging");
        };
        el.addEventListener("pointerdown", down);
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
        el.addEventListener("pointercancel", up);

        const tick = (now: number) => {
            if (!step || !visible) return;
            if (dragging === null && Math.abs(velocity) > 1e-4) {
                scene?.spin(velocity);
                velocity *= 0.92;
            }
            if (last !== null) clock += Math.min(Math.max(now - last, 0), 100);
            last = now;
            raf = requestAnimationFrame(tick);
            try {
                step(clock, false);
            } catch (err) {
                // Keep the loop going; one bad frame shouldn't freeze the page. Report it once.
                if (!failed) console.error("site scene:", err);
                failed = true;
            }
        };
        const watcher = new IntersectionObserver((entries) => {
            const was = visible;
            visible = entries.some((e) => e.isIntersecting);
            if (reduced || !step) return;
            if (visible && !was) {
                last = null;
                raf = requestAnimationFrame(tick);
            } else if (!visible && was) {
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
                step = onStart(scene, loadMeshAsset);
                el.dataset.ready = "true";
                if (reduced) step(0, true);
                else if (visible) raf = requestAnimationFrame(tick);
            })
            .catch((err) => console.error("site scene:", err));

        resizer.observe(el);
        watcher.observe(el);
        return () => {
            disposed = true;
            redraw.current = () => {};
            cancelAnimationFrame(raf);
            resizer.disconnect();
            watcher.disconnect();
            el.removeEventListener("pointerdown", down);
            el.removeEventListener("pointermove", move);
            el.removeEventListener("pointerup", up);
            el.removeEventListener("pointercancel", up);
            scene?.dispose();
        };
    }, [canvas, url, palette, fill]);
    return useCallback(() => redraw.current(), []);
}
