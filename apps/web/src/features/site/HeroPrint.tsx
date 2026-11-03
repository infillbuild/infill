import { useRef } from "react";
import { LAYER_HEIGHT, NOTHING } from "@/features/site/scene/constants";
import { PHONE_STAND, useSiteScene } from "@/features/site/useSiteScene";

const RISE_MS = 12000;
const HOLD_MS = 2600;

/** The hero: a phone stand printing, layer by layer, turning slowly. */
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
            const stand = scene.indexOf("v2");
            scene.setPartLayer(scene.indexOf("v1"), NOTHING);
            const [z0, z1] = scene.partRange(stand);
            const total = Math.round((z1 - z0) / LAYER_HEIGHT);
            return (t, reduced) => {
                const k = reduced ? 0.55 : Math.min(1, (t % (RISE_MS + HOLD_MS)) / RISE_MS);
                const layer = Math.max(1, Math.round(k * total));
                const done = k >= 1;
                scene.setPartLayer(stand, done ? z1 + 1 : z0 + layer * LAYER_HEIGHT - LAYER_HEIGHT / 2);
                scene.setTurn(reduced ? 0 : 0.28 * Math.sin(t / 5200));
                const { anchor } = scene.render();
                if (readout.current) readout.current.textContent = done ? `${total} / ${total} LAYERS · DONE` : `LAYER ${layer} / ${total} · 0.2 MM`;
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
                    aria-label="A phone stand, printed up to the current layer: the printed part dithered, the rest as a wireframe"
                />
                <div ref={callout} className="callout" hidden>
                    <i />
                    <span ref={label} />
                </div>
            </div>
            <figcaption className="fig-caption">
                <span>FIG. 01 · PHONE STAND · 1 PART · PLA</span>
                <span ref={readout}>LAYER 1 · 0.2 MM</span>
            </figcaption>
        </figure>
    );
}
