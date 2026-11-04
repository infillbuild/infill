import { useRef } from "react";
import { SITE_MODELS, type SiteModel } from "@/features/site/models";
import { ModelNav } from "@/features/site/ModelNav";
import { modelRotation, modelSteps } from "@/features/site/rotation";
import { LAYER_HEIGHT, NOTHING } from "@/features/site/scene/constants";
import type { PrintScene } from "@/features/site/scene/print-scene";
import { useSiteScene } from "@/features/site/useSiteScene";

const STEP_MS = 450;
const HOLD_MS = 2600;
/** Printing takes longer for taller parts, but not in proportion: a short part shouldn't crawl. */
const riseMs = (layers: number) => 6000 + layers * 12;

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
                        // Point left of the contour when the label wouldn't fit on its right.
                        callout.current.classList.toggle("flip", anchor.x > (canvas.current?.clientWidth ?? 0) - 170);
                        callout.current.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
                        label.current.textContent = `LAYER ${layer} / ${p.total}`;
                    }
                }
            };
        },
    });

    return (
        <figure className="hero-figure">
            <div className="hero-stage">
                <canvas
                    ref={canvas}
                    className="hero-canvas"
                    aria-label="Small household parts, each modeled step by step as a wireframe, then printed: the printed part dithered, the rest as a wireframe"
                />
                <div ref={callout} className="callout" hidden>
                    <i />
                    <span ref={label} />
                </div>
            </div>
            <figcaption className="fig-caption">
                <span className="fig-title">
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
