import { useRef } from "react";
import { SITE_MODELS, type SiteModel } from "./models";
import { ModelNav } from "./ModelNav";
import { modelRotation, modelSteps } from "./rotation";
import { LAYER_HEIGHT, NOTHING } from "./scene/constants";
import type { PrintScene } from "./scene/print-scene";
import { figCaption } from "./ui";
import { useSiteScene } from "./useSiteScene";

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
    callout.style.setProperty("--lead", `${lead}px`);
    callout.style.transform = `translate(${at.x}px, ${at.y}px)`;
}

const caption = (model: SiteModel, index: number) => `FIG. 0${index + 1} · ${model.name} · 1 PART · PLA`;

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
        start: (scene, load) => {
            const models = modelRotation(scene, load, 0);
            let p = plan(scene);
            let cycleStart = 0;

            return (t, reduced) => {
                // A model picked with the buttons starts from its first step (once it has loaded).
                if (pick.current !== null && models.jump(models.index + pick.current, redraw)) {
                    pick.current = null;
                    p = plan(scene);
                    cycleStart = t;
                }
                if (!reduced && t - cycleStart >= p.cycleMs) {
                    // Next model once this one's loop is over (or this one again, if the next hasn't loaded yet).
                    if (models.next()) p = plan(scene);
                    cycleStart = t;
                }
                const cycle = reduced ? p.modelMs + p.rise * 0.55 : t - cycleStart;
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
                scene.setTurn(reduced ? 0 : 0.28 * Math.sin(t / 5200));
                const { anchor } = scene.render();

                if (figure.current) figure.current.textContent = caption(models.model, models.index);
                if (readout.current) {
                    readout.current.textContent = modeling
                        ? `STEP ${step + 1} / ${p.steps.length} · ${p.steps[step]!.label.toUpperCase()}`
                        : done
                          ? `${p.total} / ${p.total} LAYERS · DONE`
                          : `LAYER ${layer} / ${p.total} · 0.2 MM`;
                }
                if (callout.current && label.current) {
                    callout.current.hidden = !anchor;
                    if (anchor) {
                        label.current.textContent = `LAYER ${layer} / ${p.total}`;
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
                    className="absolute inset-0 block size-full cursor-grab touch-pan-y select-none [&.dragging]:cursor-grabbing"
                    aria-label="Small household parts, each modeled step by step as a wireframe, then printed: the printed part dithered, the rest as a wireframe"
                />
                {/* The layer label: a dot on the contour, a leader line, and the label on a backing in the page's color, so it
                    reads over the print, its shadow or the wireframe. data-flip puts it left of the contour. */}
                <div
                    ref={callout}
                    className="group pointer-events-none absolute top-0 left-0 flex items-center will-change-transform data-flip:-translate-x-full data-flip:flex-row-reverse"
                    hidden
                >
                    <i className="-mt-[3.5px] -ml-[3.5px] size-[7px] rounded-full bg-accent group-data-flip:-mr-[3.5px] group-data-flip:ml-0" />
                    <span className="relative -translate-y-px pl-[calc(var(--lead,34px)+6px)] font-mono text-[11px] font-medium tracking-[0.06em] whitespace-nowrap text-accent group-data-flip:pr-[calc(var(--lead,34px)+6px)] group-data-flip:pl-0 before:absolute before:top-1/2 before:left-1 before:h-px before:w-[var(--lead,34px)] before:bg-accent before:content-[''] group-data-flip:before:right-1 group-data-flip:before:left-auto">
                        <b ref={label} className="bg-ground px-1 py-0.5 font-[inherit]" />
                    </span>
                </div>
            </div>
            <figcaption className={`${figCaption} border-rule text-muted`}>
                <span className="inline-flex items-center gap-2.5">
                    <ModelNav
                        onStep={(delta) => {
                            pick.current = (pick.current ?? 0) + delta;
                            redraw();
                        }}
                    />
                    <span ref={figure}>{caption(SITE_MODELS[0]!, 0)}</span>
                </span>
                <span ref={readout}>STEP 1 · BASE</span>
            </figcaption>
        </figure>
    );
}
