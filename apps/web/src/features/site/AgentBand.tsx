import { useRef } from "react";
import { SITE_MODELS, type SiteModel } from "@/features/site/models";
import { ModelNav } from "@/features/site/ModelNav";
import { modelRotation, modelSteps } from "@/features/site/rotation";
import { EVERYTHING, NOTHING } from "@/features/site/scene/constants";
import type { PrintScene } from "@/features/site/scene/print-scene";
import { useSiteScene } from "@/features/site/useSiteScene";

type Line =
    | { at: number; kind: "user"; text: string; typeMs: number }
    | { at: number; kind: "call"; tool: string; text: string }
    | { at: number; kind: "ok" | "done"; text: string };

/** What the model shows from `at` on, until the next shot: a part as a wireframe, or printing layer by layer over `ms`. */
type Shot = { at: number; part: number; caption: string } & ({ wire: true } | { wire?: false; ms: number; done: string });

const STEP_MS = 520;
const PRINT_MS = 3700;
/** The band starts this many models ahead of the hero, so the two don't show the same one. */
const OFFSET = 1;
const typing = (text: string) => text.length * 24;

/**
 * The session the band plays back for one model, with Infill's real tool names: the agent writes model.py one feature
 * at a time, each edit drawn as a wireframe, and builds version 1 (no print yet); asked for more, it adds the remaining
 * features and builds version 2, which prints. The features are the model's own modeling steps, as in the hero.
 */
function session(model: SiteModel, scene: PrintScene) {
    const { steps } = modelSteps(scene);
    const first = steps.slice(0, model.firstSteps);
    const added = steps.slice(model.firstSteps);
    const lines: Line[] = [];
    const shots: Shot[] = [];
    const edit = (list: typeof steps, at: number, create: boolean) =>
        list.forEach((step, i) => {
            const t = at + i * STEP_MS;
            const tool = create && i === 0 ? "create" : "insert";
            lines.push({ at: t, kind: "call", tool, text: `model.py · ${step.label.toLowerCase()}` });
            shots.push({ at: t, part: step.index, wire: true, caption: `MODELING · ${step.label.toUpperCase()}` });
        });

    lines.push({ at: 0, kind: "user", text: model.prompt, typeMs: typing(model.prompt) });
    let t = typing(model.prompt) + 500;
    lines.push({ at: t, kind: "call", tool: "get_printer_profile", text: "PLA · 0.4 mm nozzle" });
    lines.push({ at: t + 500, kind: "call", tool: "create_project", text: model.project });
    t += 1000;
    edit(first, t, true);
    t += first.length * STEP_MS + 200;
    lines.push({ at: t, kind: "call", tool: "build", text: "version 1" });
    shots.push({ at: t + 300, part: first.at(-1)!.index, wire: true, caption: "VERSION 1" });
    lines.push({ at: t + 500, kind: "ok", text: `1 part, prints ${model.orientation} without supports` });
    t += 1300;
    lines.push({ at: t, kind: "user", text: model.followUp, typeMs: typing(model.followUp) });
    t += typing(model.followUp) + 500;
    edit(added, t, false);
    t += added.length * STEP_MS + 200;
    lines.push({ at: t, kind: "call", tool: "build", text: "version 2" });
    shots.push({ at: t + 300, part: added.at(-1)!.index, ms: PRINT_MS, caption: "BUILDING VERSION 2", done: "VERSION 2 · READY TO PRINT" });
    t += 300 + PRINT_MS + 200;
    lines.push({ at: t, kind: "ok", text: model.check });
    lines.push({ at: t + 600, kind: "call", tool: "open_in_slicer", text: "1 plate" });
    lines.push({ at: t + 1200, kind: "done", text: `Ready in your slicer: version 2, printed ${model.orientation}.` });
    return { lines, shots, loopMs: t + 1200 + 6000 };
}

/** The terminal's lines for a session, all hidden; `typed` gets the span each user line types into. */
function renderLines(body: HTMLElement, lines: Line[]) {
    const els: HTMLElement[] = [];
    const typed: (HTMLElement | null)[] = [];
    body.replaceChildren();
    for (const line of lines) {
        const el = document.createElement("div");
        el.className = `term-line ${line.kind}`;
        el.hidden = true;
        let span: HTMLElement | null = null;
        if (line.kind === "user") {
            span = document.createElement("span");
            el.append("> ", span);
        } else if (line.kind === "call") {
            const tool = document.createElement("b");
            tool.textContent = line.tool;
            const text = document.createElement("span");
            text.textContent = line.text;
            el.append("● infill · ", tool, " ", text);
        } else {
            el.textContent = line.kind === "ok" ? `✓ ${line.text}` : line.text;
        }
        body.append(el);
        els.push(el);
        typed.push(span);
    }
    return { els, typed };
}

export function AgentBand() {
    const canvas = useRef<HTMLCanvasElement>(null);
    const body = useRef<HTMLDivElement>(null);
    const caption = useRef<HTMLSpanElement>(null);
    /** Models to step by with the buttons, until the scene gets to it. */
    const pick = useRef<number | null>(null);

    const redraw = useSiteScene(canvas, {
        url: SITE_MODELS[OFFSET % SITE_MODELS.length]!.url,
        palette: "dark",
        fill: 0.78,
        start: (scene, load) => {
            const models = modelRotation(scene, load, OFFSET);
            let s = session(models.model, scene);
            let view = body.current ? renderLines(body.current, s.lines) : null;
            let loopStart = 0;
            let shown = -1;

            const restart = (time: number) => {
                s = session(models.model, scene);
                if (body.current) view = renderLines(body.current, s.lines);
                shown = -1;
                loopStart = time;
            };

            return (time, reduced) => {
                // A model picked with the buttons starts its session over (once it has loaded).
                if (pick.current !== null && models.jump(models.index + pick.current, redraw)) {
                    pick.current = null;
                    restart(time);
                }
                if (!reduced && time - loopStart >= s.loopMs) {
                    // Next model once this session is over (or this one again, if the next hasn't loaded yet).
                    if (models.next()) restart(time);
                    else loopStart = time;
                }
                const t = reduced ? s.loopMs - 1000 : time - loopStart;
                s.lines.forEach((line, i) => {
                    const el = view?.els[i];
                    if (el) el.hidden = t < line.at;
                    const span = view?.typed[i];
                    if (line.kind === "user" && span)
                        span.textContent = line.text.slice(0, Math.round(line.text.length * Math.min(1, Math.max(0, (t - line.at) / line.typeMs))));
                });
                // Keep the newest line in view, like a terminal does.
                if (body.current) body.current.scrollTop = body.current.scrollHeight;

                // One part at a time: the latest shot's, as a wireframe or printing.
                const shot = s.shots.findLast((x) => x.at <= t);
                const part = shot ? shot.part : -1;
                if (shown !== part) {
                    if (shown >= 0) scene.setPartLayer(shown, NOTHING);
                    shown = part;
                }
                let text = "WAITING FOR YOUR AGENT";
                if (shot) {
                    const [z0, z1] = scene.partRange(shot.part);
                    if (shot.wire) {
                        scene.setPartLayer(shot.part, z0 - 1);
                        text = shot.caption;
                    } else {
                        const k = (t - shot.at) / shot.ms;
                        scene.setPartLayer(shot.part, k >= 1 ? EVERYTHING : z0 + (z1 - z0) * k);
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
                aria-label="A terminal session in which an agent uses Infill's tools to write a model feature by feature, build it, add the features you ask for, and send it to the slicer"
            >
                <div className="term-bar" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <span>~/projects</span>
                </div>
                <div ref={body} className="term-body" aria-hidden="true" />
            </div>
            <figure className="band-figure">
                <canvas ref={canvas} className="band-canvas" aria-hidden="true" />
                <figcaption>
                    <span className="fig-title">
                        <ModelNav
                            onStep={(delta) => {
                                pick.current = (pick.current ?? 0) + delta;
                                redraw();
                            }}
                        />
                        <span ref={caption}>WAITING FOR YOUR AGENT</span>
                    </span>
                    <span>LIVE IN YOUR BROWSER</span>
                </figcaption>
            </figure>
        </div>
    );
}
