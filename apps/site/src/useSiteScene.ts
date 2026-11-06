import { useCallback, useEffect, useEffectEvent, useRef, type RefObject } from "react";
import type { MeshAsset } from "./scene/mesh-asset";
import type { Palette, PrintScene } from "./scene/print-scene";

export type LoadModel = (url: string) => Promise<MeshAsset>;

/** The scenes move slowly, in coarse dither: 30 frames a second look the same as 60 and cost half. Dragging runs at full rate. */
const FRAME_MS = 1000 / 30 - 4;
/** This many frames in a row, each this far apart, means the device can't keep up: the scene stops on a still. */
const SLOW_FRAMES = 20;
const SLOW_MS = 80;

/** Run in a worker: says whether WebGL here is on the CPU, or missing. */
const GPU_PROBE = `
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    const info = gl && gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
    postMessage(!gl || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer));
`;
/** A GPU answers in milliseconds. Taking this long to set up WebGL is an answer too. */
const GPU_PROBE_MS = 3000;

let noGpu: Promise<boolean> | undefined;

/**
 * Whether this machine has no GPU to draw with (WebGL on the CPU, a blocklisted GPU, or no WebGL). Without one, setting up
 * WebGL alone holds up the page for seconds, and every frame after that takes a core, so it isn't worth it for a
 * decoration. Asked in a worker, because the question itself takes that long on the main thread. A browser that can't
 * ask (no OffscreenCanvas in workers) is taken to have a GPU; the scene's own frame rate check is the net under that.
 */
function hasNoGpu(): Promise<boolean> {
    noGpu ??= new Promise((resolve) => {
        if (!("OffscreenCanvas" in window)) return resolve(false);
        const url = URL.createObjectURL(new Blob([GPU_PROBE], { type: "text/javascript" }));
        const worker = new Worker(url);
        const answer = (value: boolean) => {
            resolve(value);
            clearTimeout(timer);
            worker.terminate();
            URL.revokeObjectURL(url);
        };
        const timer = setTimeout(() => answer(true), GPU_PROBE_MS);
        worker.addEventListener("message", (e: MessageEvent<boolean>) => answer(e.data));
        worker.addEventListener("error", () => answer(false));
    });
    return noGpu;
}

/** Resolves when the browser has a moment, so the scene's slow steps don't add up to one long task. */
const idle = () =>
    new Promise<void>((resolve) => {
        if ("requestIdleCallback" in window) requestIdleCallback(() => resolve(), { timeout: 1000 });
        else setTimeout(resolve, 100);
    });

/** Set an element's text only if it changed (even the same text makes the browser lay out again). True when it did. */
export function setText(el: HTMLElement, text: string): boolean {
    if (el.textContent === text) return false;
    el.textContent = text;
    return true;
}

type Options = {
    /** The model the scene starts with. */
    url: string;
    palette: "light" | "dark";
    fill?: number;
    /** There's a picture behind the canvas: with no GPU the scene doesn't start until someone reaches for it. */
    poster?: boolean;
    /**
     * Called once the scene is up; returns the per-frame step (time in ms since start, true for a still: reduced motion,
     * no GPU, or a device that can't keep up). `load` fetches another model (cached), for `scene.setAsset`. `still` says
     * the scene starts as a still, so it won't get to the next model by itself.
     */
    start: (scene: PrintScene, load: LoadModel, still: boolean) => (t: number, still: boolean) => void;
};

/**
 * Runs a site scene on a canvas; returns a function that draws a frame now (for a change made from outside the loop,
 * e.g. a button, which on a still would otherwise wait for the next resize). three.js and the model load only once the
 * canvas is close to the screen and the browser is idle (they're not in the site's own chunk), and frames run only while
 * the canvas is on screen. A still (reduced motion, no GPU, or a device that turns out too slow) runs the step once and
 * stops. The canvas gets data-ready once the scene is up.
 */
export function useSiteScene(canvas: RefObject<HTMLCanvasElement | null>, { url, palette, fill, poster, start }: Options) {
    const onStart = useEffectEvent(start);
    const redraw = useRef<() => void>(() => {});

    useEffect(() => {
        const el = canvas.current;
        if (!el) return;
        let disposed = false;
        let scene: PrintScene | null = null;
        let raf = 0;
        let visible = false;
        let step: ((t: number, still: boolean) => void) | null = null;
        // The scene's own clock: the time between frames, added up. It starts at 0, never runs backward, and stands still
        // while the canvas is off screen or the tab is in the background. (A frame's timestamp can be a few ms earlier
        // than performance.now() read just before it, so subtracting a start time could give a negative time.)
        let clock = 0;
        let last: number | null = null;
        let failed = false;
        let still = matchMedia("(prefers-reduced-motion: reduce)").matches;
        let slow = 0;
        let booted = false;
        let asleep = false;
        let reached = false;

        const resize = () => {
            if (!scene) return;
            const { width, height } = el.getBoundingClientRect();
            if (width > 0 && height > 0) scene.resize(width, height);
        };
        redraw.current = () => {
            if (still && step) step(0, true);
            else wake();
        };
        const resizer = new ResizeObserver(() => {
            resize();
            if (still && step) step(0, true);
        });
        // Drag left/right to turn the model; it coasts a little after letting go. Vertical swipes still scroll (touch-action).
        const RADIANS_PER_PX = 0.009;
        let dragging: number | null = null;
        let lastX = 0;
        let velocity = 0;
        const down = (e: PointerEvent) => {
            wake();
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
            if (still) step?.(0, true);
        };
        const up = (e: PointerEvent) => {
            if (e.pointerId !== dragging) return;
            dragging = null;
            if (still) velocity = 0;
            el.classList.remove("dragging");
        };
        el.addEventListener("pointerdown", down);
        el.addEventListener("pointermove", move);
        el.addEventListener("pointerup", up);
        el.addEventListener("pointercancel", up);

        const tick = (now: number) => {
            if (!step || !visible) return;
            raf = requestAnimationFrame(tick);
            const coasting = Math.abs(velocity) > 1e-4;
            const byHand = dragging !== null || coasting;
            if (!byHand && last !== null && now - last < FRAME_MS) return;
            if (dragging === null && coasting) {
                scene?.spin(velocity);
                velocity *= 0.92;
            }
            if (last !== null) {
                clock += Math.min(Math.max(now - last, 0), 100);
                slow = !byHand && now - last > SLOW_MS ? slow + 1 : 0;
            }
            last = now;
            if (slow >= SLOW_FRAMES) {
                still = true;
                cancelAnimationFrame(raf);
                step(0, true);
                return;
            }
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
            if (still || !step) return;
            if (visible && !was) {
                last = null;
                raf = requestAnimationFrame(tick);
            } else if (!visible && was) {
                cancelAnimationFrame(raf);
            }
        });

        // Each slow step (three.js evaluating, building the scene and compiling its shaders) in a task of its own.
        const boot = async () => {
            await idle();
            const [{ PrintScene, LIGHT, DARK }, { loadMeshAsset }] = await Promise.all([import("./scene/print-scene"), import("./scene/mesh-asset")]);
            const asset = await loadMeshAsset(url);
            await idle();
            if (disposed) return;
            const colors: Palette = palette === "dark" ? DARK : LIGHT;
            const built = new PrintScene(el, asset, colors, { fill });
            scene = built;
            resize();
            await built.prepare();
            await idle();
            if (disposed) return;
            step = onStart(built, loadMeshAsset, still);
            el.dataset.ready = "true";
            if (still) step(0, true);
            else if (visible) raf = requestAnimationFrame(tick);
        };
        const startScene = () => {
            if (booted) return;
            booted = true;
            boot().catch((err) => console.error("site scene:", err));
        };
        /** Someone reached for a scene that's waiting behind its poster: worth the wait now. */
        const wake = () => {
            reached = true;
            if (asleep) startScene();
            asleep = false;
        };
        // A viewport ahead of the screen, so a scene is there by the time it's scrolled to.
        const near = new IntersectionObserver(
            (entries) => {
                if (!entries.some((e) => e.isIntersecting)) return;
                near.disconnect();
                hasNoGpu()
                    .then((none) => {
                        if (disposed) return;
                        still ||= none;
                        // Keep the poster unless someone already reached for the scene while the question was out.
                        if (none && poster && !reached) asleep = true;
                        else startScene();
                    })
                    .catch((err) => console.error("site scene:", err));
            },
            { rootMargin: "100% 0px" },
        );

        near.observe(el);
        resizer.observe(el);
        watcher.observe(el);
        return () => {
            disposed = true;
            redraw.current = () => {};
            cancelAnimationFrame(raf);
            resizer.disconnect();
            watcher.disconnect();
            near.disconnect();
            el.removeEventListener("pointerdown", down);
            el.removeEventListener("pointermove", move);
            el.removeEventListener("pointerup", up);
            el.removeEventListener("pointercancel", up);
            scene?.dispose();
        };
    }, [canvas, url, palette, fill, poster]);
    return useCallback(() => redraw.current(), []);
}
