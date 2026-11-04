import { useRef } from "react";
import { LAYER_HEIGHT, NOTHING } from "@/features/site/scene/constants";
import { PHONE_STAND, useSiteScene } from "@/features/site/useSiteScene";

const STEP_MS = 450;
const RISE_MS = 12000;
const HOLD_MS = 2600;
/** The finished stand's own modeling step (the packed steps stop before it). */
const LAST_STEP = "Rounded edges, 1 mm";

/** The hero: a phone stand modeled step by step as a wireframe, then printed layer by layer, turning slowly. */
export function HeroPrint() {
    const canvas = useRef<HTMLCanvasElement>(null);
    const callout = useRef<HTMLDivElement>(null);
    const label = useRef<HTMLSpanElement>(null);
    const readout = useRef<HTMLSpanElement>(null);

    useSiteScene(canvas, {
        url: PHONE_STAND,
        palette: "light",
        fill: 0.8,
        start: (scene) => {
            const stand = scene.indexOf("stand");
            const [z0, z1] = scene.partRange(stand);
            const total = Math.round((z1 - z0) / LAYER_HEIGHT);
            // The modeling steps: each an intermediate solid, then the finished stand itself.
            const steps = [
                ...scene.names.flatMap((name, index) => (name.startsWith("step:") ? [{ index, label: name.slice(5) }] : [])),
                { index: stand, label: LAST_STEP },
            ];
            for (const name of scene.names) scene.setPartLayer(scene.indexOf(name), NOTHING);
            const modelMs = steps.length * STEP_MS;

            return (t, reduced) => {
                const cycle = reduced ? modelMs + RISE_MS * 0.55 : t % (modelMs + RISE_MS + HOLD_MS);
                const modeling = cycle < modelMs;
                const step = modeling ? Math.floor(cycle / STEP_MS) : steps.length - 1;
                const k = modeling ? 0 : Math.min(1, (cycle - modelMs) / RISE_MS);
                const layer = Math.max(1, Math.round(k * total));
                const done = k >= 1;

                // While modeling, only the current step shows, as a wireframe (its layer below the part). Then the stand prints.
                steps.forEach((s, i) => {
                    if (s.index !== stand) scene.setPartLayer(s.index, i === step && modeling ? z0 - 1 : NOTHING);
                });
                scene.setPartLayer(
                    stand,
                    modeling ? (step === steps.length - 1 ? z0 - 1 : NOTHING) : done ? z1 + 1 : z0 + layer * LAYER_HEIGHT - LAYER_HEIGHT / 2,
                );
                scene.setTurn(reduced ? 0 : 0.28 * Math.sin(t / 5200));
                const { anchor } = scene.render();

                if (readout.current) {
                    readout.current.textContent = modeling
                        ? `STEP ${step + 1} / ${steps.length} · ${steps[step]!.label.toUpperCase()}`
                        : done
                          ? `${total} / ${total} LAYERS · DONE`
                          : `LAYER ${layer} / ${total} · 0.2 MM`;
                }
                if (callout.current && label.current) {
                    callout.current.hidden = !anchor;
                    if (anchor) {
                        // Point left of the contour when the label wouldn't fit on its right.
                        callout.current.classList.toggle("flip", anchor.x > (canvas.current?.clientWidth ?? 0) - 170);
                        callout.current.style.transform = `translate(${anchor.x}px, ${anchor.y}px)`;
                        label.current.textContent = `LAYER ${layer} / ${total}`;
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
                    aria-label="A phone stand, modeled step by step as a wireframe, then printed: the printed part dithered, the rest as a wireframe"
                />
                <div ref={callout} className="callout" hidden>
                    <i />
                    <span ref={label} />
                </div>
            </div>
            <figcaption className="fig-caption">
                <span>FIG. 01 · PHONE STAND · 1 PART · PLA</span>
                <span ref={readout}>STEP 1 · BASE</span>
            </figcaption>
        </figure>
    );
}
