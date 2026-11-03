import { useRef } from "react";
import { EVERYTHING, NOTHING } from "@/features/site/scene/constants";
import { PHONE_STAND, useSiteScene } from "@/features/site/useSiteScene";

const LOOP_MS = 25000;

type Line =
    | { at: number; kind: "user"; text: string; typeMs: number }
    | { at: number; kind: "call"; tool: string; text: string }
    | { at: number; kind: "ok" | "note" | "done"; text: string };

// The session the band plays back, with Infill's real tool names. The stand prints as each build runs.
const LINES: Line[] = [
    { at: 0, kind: "user", text: "a phone stand for my desk, leaning back about 70°, with a slot for the cable", typeMs: 1900 },
    { at: 2400, kind: "call", tool: "get_printer_profile", text: "PLA · 0.4 mm nozzle" },
    { at: 3000, kind: "call", tool: "create_project", text: "Phone stand" },
    { at: 3600, kind: "call", tool: "build", text: "version 1" },
    { at: 7900, kind: "call", tool: "render", text: "iso · side" },
    { at: 8500, kind: "ok", text: "1 part, prints on its side without supports" },
    { at: 9600, kind: "user", text: "lean it back a bit more, and make the cable slot wider", typeMs: 1600 },
    { at: 11800, kind: "call", tool: "str_replace", text: "angle 70 → 64 · slot 14 → 20 mm" },
    { at: 12400, kind: "call", tool: "build", text: "version 2" },
    { at: 16700, kind: "ok", text: "walls 5 mm · fits the plate" },
    { at: 17400, kind: "call", tool: "open_in_slicer", text: "1 plate" },
    { at: 18100, kind: "done", text: "Ready in your slicer: version 2, printed on its side." },
];

// When each version prints, ms. Version 1 makes way for version 2.
const V1 = { start: 3900, ms: 3600, gone: 12600 };
const V2 = { start: 12700, ms: 3700 };

const progress = (t: number, start: number, ms: number) => (t - start) / ms;

export function AgentBand() {
    const canvas = useRef<HTMLCanvasElement>(null);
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
            // The hero's modeling steps live in the same file; the band only shows the two versions.
            for (const name of scene.names) if (name.startsWith("step:")) scene.setPartLayer(scene.indexOf(name), NOTHING);
            const layer = (k: number, [z0, z1]: [number, number]) => (k < 0 ? NOTHING : k >= 1 ? EVERYTHING : z0 + (z1 - z0) * k);
            return (time, reduced) => {
                const t = reduced ? LOOP_MS - 1000 : time % LOOP_MS;
                LINES.forEach((line, i) => {
                    const el = lines.current[i];
                    if (el) el.hidden = t < line.at;
                    const span = typed.current[i];
                    if (line.kind === "user" && span)
                        span.textContent = line.text.slice(0, Math.round(line.text.length * Math.min(1, (t - line.at) / line.typeMs)));
                });
                const k1 = progress(t, V1.start, V1.ms);
                const k2 = progress(t, V2.start, V2.ms);
                scene.setPartLayer(v1, t >= V1.gone ? NOTHING : layer(k1, r1));
                scene.setPartLayer(v2, layer(k2, r2));
                scene.setTurn(0.6 + (reduced ? 0 : time / 9000));
                scene.render();
                if (caption.current) {
                    caption.current.textContent =
                        k2 >= 1
                            ? "VERSION 2 · READY TO PRINT"
                            : k2 >= 0
                              ? "BUILDING VERSION 2"
                              : k1 >= 1
                                ? "VERSION 1"
                                : k1 >= 0
                                  ? "BUILDING VERSION 1"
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
                aria-label="A terminal session in which an agent uses Infill's tools to design, build, change and slice a phone stand"
            >
                <div className="term-bar" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <span>~/projects</span>
                </div>
                <div className="term-body" aria-hidden="true">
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
