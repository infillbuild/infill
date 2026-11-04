import { useRef } from "react";
import { EVERYTHING, NOTHING } from "@/features/site/scene/constants";
import { PHONE_STAND, useSiteScene } from "@/features/site/useSiteScene";

const LOOP_MS = 27000;

type Line =
    | { at: number; kind: "user"; text: string; typeMs: number }
    | { at: number; kind: "call"; tool: string; text: string }
    | { at: number; kind: "ok" | "done"; text: string };

/** The modeling steps, in the order the agent writes them (as in the hero); `{angle}` and `{slot}` are per version. */
const STEPS = ["Base", "Lip", "Support, {angle}°", "Strut", "Cable slot, {slot} mm", "Window", "Rounded edges, 1 mm"];
const V1_PARAMS = { angle: "70", slot: "14" };
const fill = (step: string, params: Record<string, string>) => step.replace(/\{(\w+)\}/g, (_, key: string) => params[key] ?? "");

// When each version is modeled and printed, ms.
const MODEL = { start: 3300, stepMs: 520 };
const V1 = { build: 7100, start: 7400, ms: 3600 };
const EDIT = 14300;
const V2 = { build: 14900, start: 15200, ms: 3700 };

// The session the band plays back, with Infill's real tool names: the agent writes model.py one feature at a time, each
// edit drawn as a wireframe, then builds; the change edits two numbers and builds again.
const LINES: Line[] = [
    { at: 0, kind: "user", text: "a phone stand for my desk, leaning back about 70°, with a slot for the cable", typeMs: 1900 },
    { at: 2300, kind: "call", tool: "get_printer_profile", text: "PLA · 0.4 mm nozzle" },
    { at: 2800, kind: "call", tool: "create_project", text: "Phone stand" },
    ...STEPS.map((step, i): Line => ({
        at: MODEL.start + i * MODEL.stepMs,
        kind: "call",
        tool: i === 0 ? "create" : "insert",
        text: `model.py · ${fill(step, V1_PARAMS).toLowerCase()}`,
    })),
    { at: V1.build, kind: "call", tool: "build", text: "version 1" },
    { at: V1.start + V1.ms + 200, kind: "ok", text: "1 part, prints on its side without supports" },
    { at: 11800, kind: "user", text: "lean it back a bit more, and make the cable slot wider", typeMs: 1600 },
    { at: EDIT, kind: "call", tool: "str_replace", text: "model.py · 70° → 64°, slot 14 → 20 mm" },
    { at: V2.build, kind: "call", tool: "build", text: "version 2" },
    { at: V2.start + V2.ms + 200, kind: "ok", text: "walls 5 mm · fits the plate" },
    { at: 19800, kind: "call", tool: "open_in_slicer", text: "1 plate" },
    { at: 20400, kind: "done", text: "Ready in your slicer: version 2, printed on its side." },
];

const progress = (t: number, start: number, ms: number) => (t - start) / ms;

export function AgentBand() {
    const canvas = useRef<HTMLCanvasElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const lines = useRef<(HTMLDivElement | null)[]>([]);
    const typed = useRef<(HTMLSpanElement | null)[]>([]);
    const caption = useRef<HTMLSpanElement>(null);

    useSiteScene(canvas, {
        url: PHONE_STAND,
        palette: "dark",
        fill: 0.78,
        start: (scene) => {
            const v1 = scene.indexOf("v1");
            const v2 = scene.indexOf("v2");
            const r1 = scene.partRange(v1);
            const r2 = scene.partRange(v2);
            // Version 1's modeling steps, then the finished version 1 as the last one.
            const steps = [...scene.names.flatMap((name, index) => (name.startsWith("v1:") ? [index] : [])), v1];
            for (const name of scene.names) scene.setPartLayer(scene.indexOf(name), NOTHING);
            const wire = (z0: number) => z0 - 1;
            const layer = (k: number, [z0, z1]: [number, number]) => (k >= 1 ? EVERYTHING : z0 + (z1 - z0) * k);

            return (time, reduced) => {
                const t = reduced ? LOOP_MS - 1000 : time % LOOP_MS;
                LINES.forEach((line, i) => {
                    const el = lines.current[i];
                    if (el) el.hidden = t < line.at;
                    const span = typed.current[i];
                    if (line.kind === "user" && span)
                        span.textContent = line.text.slice(0, Math.round(line.text.length * Math.min(1, (t - line.at) / line.typeMs)));
                });
                // Keep the newest line in view, like a terminal does.
                if (body.current) body.current.scrollTop = body.current.scrollHeight;

                // While the agent writes model.py, the latest step shows as a wireframe; then version 1 prints.
                const step = t < MODEL.start ? -1 : Math.min(steps.length - 1, Math.floor((t - MODEL.start) / MODEL.stepMs));
                const k1 = progress(t, V1.start, V1.ms);
                const k2 = progress(t, V2.start, V2.ms);
                steps.forEach((index, i) => {
                    if (index !== v1) scene.setPartLayer(index, i === step && t < V1.start ? wire(r1[0]) : NOTHING);
                });
                scene.setPartLayer(v1, t >= EDIT ? NOTHING : k1 >= 0 ? layer(k1, r1) : step === steps.length - 1 ? wire(r1[0]) : NOTHING);
                // The edit swaps in version 2 as a wireframe; then it prints.
                scene.setPartLayer(v2, t < EDIT ? NOTHING : k2 >= 0 ? layer(k2, r2) : wire(r2[0]));
                scene.setTurn(0.6 + (reduced ? 0 : time / 9000));
                scene.render();

                if (caption.current) {
                    caption.current.textContent =
                        k2 >= 1
                            ? "VERSION 2 · READY TO PRINT"
                            : k2 >= 0
                              ? "BUILDING VERSION 2"
                              : t >= EDIT
                                ? "EDITING · VERSION 2"
                                : k1 >= 1
                                  ? "VERSION 1"
                                  : k1 >= 0
                                    ? "BUILDING VERSION 1"
                                    : step >= 0
                                      ? `MODELING · STEP ${step + 1} / ${steps.length}`
                                      : "WAITING FOR YOUR AGENT";
                }
            };
        },
    });

    return (
        <div className="band-grid">
            <div
                className="term"
                role="img"
                aria-label="A terminal session in which an agent uses Infill's tools to write a phone stand's model feature by feature, build it, change it and send it to the slicer"
            >
                <div className="term-bar" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <span>~/projects</span>
                </div>
                <div ref={body} className="term-body" aria-hidden="true">
                    {LINES.map((line, i) => (
                        <div
                            key={line.text}
                            ref={(el) => {
                                lines.current[i] = el;
                            }}
                            className={`term-line ${line.kind}`}
                            hidden={i > 0}
                        >
                            {line.kind === "user" ? (
                                <>
                                    &gt;{" "}
                                    <span
                                        ref={(el) => {
                                            typed.current[i] = el;
                                        }}
                                    />
                                </>
                            ) : line.kind === "call" ? (
                                <>
                                    ● infill · <b>{line.tool}</b> <span>{line.text}</span>
                                </>
                            ) : line.kind === "ok" ? (
                                <>✓ {line.text}</>
                            ) : (
                                line.text
                            )}
                        </div>
                    ))}
                </div>
            </div>
            <figure className="band-figure">
                <canvas ref={canvas} className="band-canvas" aria-hidden="true" />
                <figcaption>
                    <span ref={caption}>WAITING FOR YOUR AGENT</span>
                    <span>LIVE IN YOUR BROWSER</span>
                </figcaption>
            </figure>
        </div>
    );
}
