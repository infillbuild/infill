import { useRef } from "react";
import { EVERYTHING, NOTHING } from "@/features/site/scene/constants";
import { PHONE_STAND, useSiteScene } from "@/features/site/useSiteScene";

type Line =
    | { at: number; kind: "user"; text: string; typeMs: number }
    | { at: number; kind: "call"; tool: string; text: string }
    | { at: number; kind: "ok" | "done"; text: string };

/**
 * What the stand shows from `at` on, until the next entry: a modeling step's part as a wireframe (by its label in the
 * model file, the hero's steps), or a build printing layer by layer over `ms` ("" is the finished stand).
 */
type Shot = { at: number; step: string; caption: string } & ({ wire: true } | { wire?: false; ms: number; done: string });

const STEP_MS = 520;
const FIRST = ["Base", "Lip", "Support, 64°", "Strut"];
const ADDED = ["Cable slot, 20 mm", "Window", "Rounded edges, 1 mm"];
const MODEL_AT = 3200;
const V1_BUILD = MODEL_AT + FIRST.length * STEP_MS + 200;
const ASK = { at: V1_BUILD + 1300, typeMs: 2000 };
const EDIT_AT = ASK.at + ASK.typeMs + 500;
const V2 = { build: EDIT_AT + ADDED.length * STEP_MS + 200, ms: 3700 };
const DONE_AT = V2.build + 300 + V2.ms + 1400;
const LOOP_MS = DONE_AT + 6000;

const edits = (steps: string[], at: number, first: boolean) =>
    steps.map((step, i): Line => ({
        at: at + i * STEP_MS,
        kind: "call",
        tool: first && i === 0 ? "create" : "insert",
        text: `model.py · ${step.toLowerCase()}`,
    }));
const wires = (steps: string[], at: number) =>
    steps.map((step, i): Shot => ({ at: at + i * STEP_MS, step, wire: true, caption: `MODELING · ${step.toUpperCase()}` }));

// The session the band plays back, with Infill's real tool names: the agent writes model.py one feature at a time, each
// edit drawn as a wireframe, and builds (no print yet); asked for more, it adds the cable slot, the window and the
// rounded edges, and builds again: the stand in the hero, which prints.
const LINES: Line[] = [
    { at: 0, kind: "user", text: "a phone stand for my desk that leans back about 64°", typeMs: 1500 },
    { at: 2200, kind: "call", tool: "get_printer_profile", text: "PLA · 0.4 mm nozzle" },
    { at: 2700, kind: "call", tool: "create_project", text: "Phone stand" },
    ...edits(FIRST, MODEL_AT, true),
    { at: V1_BUILD, kind: "call", tool: "build", text: "version 1" },
    { at: V1_BUILD + 500, kind: "ok", text: "1 part, prints on its side without supports" },
    { ...ASK, kind: "user", text: "add a slot for the charging cable and a window in the back, and round the edges" },
    ...edits(ADDED, EDIT_AT, false),
    { at: V2.build, kind: "call", tool: "build", text: "version 2" },
    { at: V2.build + 300 + V2.ms + 200, kind: "ok", text: "walls 5 mm · fits the plate" },
    { at: DONE_AT - 600, kind: "call", tool: "open_in_slicer", text: "1 plate" },
    { at: DONE_AT, kind: "done", text: "Ready in your slicer: version 2, printed on its side." },
];

const SHOTS: Shot[] = [
    ...wires(FIRST, MODEL_AT),
    // Version 1 builds but doesn't print: it stays a wireframe.
    { at: V1_BUILD + 300, step: "Strut", wire: true, caption: "VERSION 1" },
    ...wires(ADDED, EDIT_AT),
    { at: V2.build + 300, step: "", ms: V2.ms, caption: "BUILDING VERSION 2", done: "VERSION 2 · READY TO PRINT" },
];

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
            // The last modeling step has no part of its own: it's the finished stand.
            const stand = scene.indexOf("stand");
            const parts = SHOTS.map((shot) => (shot.step ? scene.indexOf(`step:${shot.step}`) : -1)).map((i) => (i < 0 ? stand : i));
            for (const name of scene.names) scene.setPartLayer(scene.indexOf(name), NOTHING);
            let shown = -1;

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

                // One part at a time: the latest shot's, as a wireframe or printing.
                const i = SHOTS.findLastIndex((shot) => shot.at <= t);
                const shot = SHOTS[i];
                const part = i < 0 ? -1 : parts[i]!;
                if (shown !== part) {
                    if (shown >= 0) scene.setPartLayer(shown, NOTHING);
                    shown = part;
                }
                let text = "WAITING FOR YOUR AGENT";
                if (shot && part >= 0) {
                    const [z0, z1] = scene.partRange(part);
                    if (shot.wire) {
                        scene.setPartLayer(part, z0 - 1);
                        text = shot.caption;
                    } else {
                        const k = (t - shot.at) / shot.ms;
                        scene.setPartLayer(part, k >= 1 ? EVERYTHING : z0 + (z1 - z0) * k);
                        text = k >= 1 ? shot.done : shot.caption;
                    }
                }
                scene.setTurn(0.6 + (reduced ? 0 : time / 9000));
                scene.render();
                if (caption.current) caption.current.textContent = text;
            };
        },
    });

    return (
        <div className="band-grid">
            <div
                className="term"
                role="img"
                aria-label="A terminal session in which an agent uses Infill's tools to write a phone stand's model feature by feature, build it, add a cable slot, a window and rounded edges, and send it to the slicer"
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
