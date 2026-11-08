import { useRef } from "react";
import phonePosterUrl from "./assets/hero-poster-phone.webp";
import posterUrl from "./assets/hero-poster.webp";
import { SITE_MODELS, type SiteModel } from "./models";
import { ModelNav } from "./ModelNav";
import { modelRotation, modelSteps } from "./rotation";
import { LAYER_HEIGHT, NOTHING } from "./scene/constants";
import type { PrintScene } from "./scene/print-scene";
import { FigureCaption } from "./components";
import { setText, useSiteScene } from "./useSiteScene";

const STEP_MS = 450;
const HOLD_MS = 2600;
/** Printing takes longer for taller parts, but not in proportion: a short part shouldn't crawl. */
const riseMs = (layers: number) => 4000 + layers * 9;

/** The leader line from the contour to the label: this long when there's room, never shorter than the minimum. */
const LEAD = 34;
const MIN_LEAD = 12;

/**
 * Put the layer label beside the contour, outside it: right of its rightmost point when the label fits there, else left
 * of its leftmost point, else on whichever side has more room (with a shorter leader). It keeps its side while that
 * still fits. The label has a backing in the page's color, so it stays readable over the print, its shadow or the
 * wireframe.
 */
function placeCallout(callout: HTMLElement, label: HTMLElement, anchor: { right: { x: number; y: number }; left: { x: number; y: number } }, width: number) {
    const need = label.offsetWidth + 10; // the label and the gap before it
    const roomRight = width - anchor.right.x - need;
    const roomLeft = anchor.left.x - need;
    // Stay on the current side while it has room for the shortest leader, so the label doesn't hop as the model sways.
    const was = callout.hasAttribute("data-flip");
    const flip = (was ? roomLeft : roomRight) >= MIN_LEAD ? was : roomRight < LEAD && (roomLeft >= LEAD || roomLeft > roomRight);
    const at = flip ? anchor.left : anchor.right;
    const lead = Math.max(MIN_LEAD, Math.min(LEAD, flip ? roomLeft : roomRight));
    callout.toggleAttribute("data-flip", flip);
    callout.style.setProperty("--lead", String(lead));
    callout.style.transform = `translate(${at.x}px, ${at.y}px)`;
}

/**
 * The posters' sizes in pixels (twice the canvas, on a wide screen and on a phone), and what the caption says about the
 * moment they show. Phones get theirs by screen width, not srcset widths: at 3x, a browser choosing by pixels would take
 * the big one, and the dither doesn't need the extra pixels.
 */
const POSTER = { width: 1160, height: 1068 };
const PHONE_POSTER = { width: 724, height: 668 };
const PHONE_POSTER_MEDIA = "(max-width: 480px)";
const POSTER_READOUT = "LAYER 260 / 473 · 0.2 MM";

const caption = (model: SiteModel, index: number) => `FIG. 0${index + 1} · ${model.name}`;

/** One model's loop: its modeling steps as wireframes, then the print, then a pause on the finished part. */
function plan(scene: PrintScene) {
    const { final, steps } = modelSteps(scene);
    const [z0, z1] = scene.partRange(final);
    const total = Math.round((z1 - z0) / LAYER_HEIGHT);
    const modelMs = steps.length * STEP_MS;
    const rise = riseMs(total);
    return { final, steps, z0, z1, total, modelMs, rise, cycleMs: modelMs + rise + HOLD_MS };
}

/** The hero: the site's models in turn, each modeled step by step as a wireframe, then printed layer by layer, turning slowly. */
export function HeroPrint() {
    const canvas = useRef<HTMLCanvasElement>(null);
    const callout = useRef<HTMLDivElement>(null);
    const label = useRef<HTMLSpanElement>(null);
    const readout = useRef<HTMLSpanElement>(null);
    const figure = useRef<HTMLSpanElement>(null);
    /** Models to step by with the buttons, until the scene gets to it. */
    const pick = useRef<number | null>(null);

    const redraw = useSiteScene(canvas, {
        url: SITE_MODELS[0]!.url,
        palette: "light",
        fill: 0.8,
        poster: true,
        start: (scene, load, startsStill) => {
            const models = modelRotation(scene, load, 0, startsStill);
            let p = plan(scene);
            let cycleStart = 0;

            return (t, still) => {
                // A model picked with the buttons starts from its first step (once it has loaded).
                if (pick.current !== null && models.jump(models.index + pick.current, redraw)) {
                    pick.current = null;
                    p = plan(scene);
                    cycleStart = t;
                }
                if (!still && t - cycleStart >= p.cycleMs) {
                    // Next model once this one's loop is over (or this one again, if the next hasn't loaded yet).
                    if (models.next()) p = plan(scene);
                    cycleStart = t;
                }
                const cycle = still ? p.modelMs + p.rise * 0.55 : t - cycleStart;
                const modeling = cycle < p.modelMs;
                const step = modeling ? Math.min(p.steps.length - 1, Math.floor(cycle / STEP_MS)) : p.steps.length - 1;
                const k = modeling ? 0 : Math.min(1, (cycle - p.modelMs) / p.rise);
                const layer = Math.max(1, Math.round(k * p.total));
                const done = k >= 1;

                // While modeling, only the current step shows, as a wireframe (its layer below the part). Then the model prints.
                p.steps.forEach((s, i) => {
                    if (s.index !== p.final) scene.setPartLayer(s.index, i === step && modeling ? p.z0 - 1 : NOTHING);
                });
                scene.setPartLayer(
                    p.final,
                    modeling ? (step === p.steps.length - 1 ? p.z0 - 1 : NOTHING) : done ? p.z1 + 1 : p.z0 + layer * LAYER_HEIGHT - LAYER_HEIGHT / 2,
                );
                scene.setTurn(still ? 0 : 0.28 * Math.sin(t / 5200));
                const { anchor } = scene.render();

                if (figure.current) setText(figure.current, caption(models.model, models.index));
                if (readout.current) {
                    setText(
                        readout.current,
                        modeling
                            ? `STEP ${step + 1} / ${p.steps.length} · ${p.steps[step]!.label.toUpperCase()}`
                            : done
                              ? `${p.total} / ${p.total} LAYERS · DONE`
                              : `LAYER ${layer} / ${p.total} · 0.2 MM`,
                    );
                }
                if (callout.current && label.current) {
                    callout.current.hidden = !anchor;
                    if (anchor) {
                        setText(label.current, `LAYER ${layer} / ${p.total}`);
                        placeCallout(callout.current, label.current, anchor, canvas.current?.clientWidth ?? 0);
                    }
                }
            };
        },
    });

    return (
        <figure className="grid min-w-0 gap-2.5">
            <div className="crop-marks aspect-[1/0.92] max-w-full">
                <canvas
                    ref={canvas}
                    className="peer absolute inset-0 block size-full cursor-grab touch-pan-y select-none [&.dragging]:cursor-grabbing"
                    aria-label="Small household parts, each modeled step by step as a wireframe, then printed: the printed part dithered, the rest as a wireframe"
                />
                {/* The scene as a picture (scripts/hero-poster.mjs), from the first paint until the scene is up: three.js
                    takes a moment to load, and a machine with no GPU keeps this until someone reaches for the scene. */}
                <picture className="pointer-events-none absolute inset-0 block size-full transition-opacity duration-300 peer-data-ready:opacity-0 motion-reduce:transition-none">
                    <source media={PHONE_POSTER_MEDIA} srcSet={phonePosterUrl} {...PHONE_POSTER} />
                    <img src={posterUrl} alt="" {...POSTER} fetchPriority="high" className="block size-full" />
                </picture>
                {/* The layer label: a dot on the contour, a leader line, and the label on a backing in the page's color, so it
                    reads over the print, its shadow or the wireframe. data-flip puts it left of the contour. All of it hangs
                    off a zero-size box and moves by transforms only (--lead is the leader's length in px), since it changes
                    as the model turns: laying anything out for it would count as the page shifting. */}
                <div ref={callout} className="group pointer-events-none absolute top-0 left-0 will-change-transform" hidden>
                    <i className="absolute -top-[3.5px] -left-[3.5px] size-[7px] rounded-full bg-brand" />
                    <i className="absolute top-0 left-0 h-px w-[34px] origin-left [translate:4px_0] [scale:calc(var(--lead,34)/34)_1] bg-brand group-data-flip:[translate:-4px_0] group-data-flip:[scale:calc(var(--lead,34)/-34)_1]" />
                    <span className="absolute top-0 left-0 [translate:calc(var(--lead,34)*1px+6px)_-50%] font-mono text-[11px] font-medium tracking-[0.06em] whitespace-nowrap text-brand group-data-flip:[translate:calc(-100%-var(--lead,34)*1px-6px)_-50%]">
                        <b ref={label} className="block bg-background px-1 py-0.5 font-[inherit]" />
                    </span>
                </div>
            </div>
            <FigureCaption className="@max-[540px]:flex-col @max-[540px]:items-start @max-[540px]:gap-1.5">
                <span className="inline-flex items-center gap-2.5">
                    <ModelNav
                        onStep={(delta) => {
                            pick.current = (pick.current ?? 0) + delta;
                            redraw();
                        }}
                    />
                    <span>
                        <span ref={figure}>{caption(SITE_MODELS[0]!, 0)}</span>
                        {/* What every model has in common: the part phones have no room for. */}
                        <span className="@max-[360px]:hidden"> · 1 PART · PLA</span>
                    </span>
                </span>
                <span ref={readout}>{POSTER_READOUT}</span>
            </FigureCaption>
        </figure>
    );
}
