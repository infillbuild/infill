import { useRef } from "react";
import { SITE_MODELS, type SiteModel } from "./models";
import { ModelNav } from "./ModelNav";
import { modelRotation, modelSteps } from "./rotation";
import { EVERYTHING, NOTHING } from "./scene/constants";
import type { PrintScene } from "./scene/print-scene";
import { FigureCaption } from "./components";
import { setText, useSiteScene } from "./useSiteScene";

type Line =
    | { at: number; kind: "user"; text: string; typeMs: number }
    | { at: number; kind: "call"; tool: string; text: string }
    | { at: number; kind: "ok" | "done"; text: string };

/** What the model shows from `at` on, until the next shot: a part as a wireframe, or printing layer by layer over `ms`. */
type Shot = { at: number; part: number; caption: string } & ({ wire: true } | { wire?: false; ms: number; done: string });

const STEP_MS = 520;
const PRINT_MS = 3000;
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

/** How each kind of terminal line looks: your prompts and the last line bright, Infill's tool calls muted with the tool in bold. */
const LINE_CLASS: Record<Line["kind"], string> = {
    user: "mt-2.5 text-dark-ink first:mt-0",
    call: "text-dark-muted [&_b]:font-medium [&_b]:text-dark-ink",
    ok: "pl-[2ch] text-dark-accent",
    done: "mt-2.5 text-dark-ink",
};

/** The terminal's lines for a session, all hidden; `typed` gets the span each user line types into. */
function renderLines(body: HTMLElement, lines: Line[]) {
    const els: HTMLElement[] = [];
    const typed: (HTMLElement | null)[] = [];
    body.replaceChildren();
    for (const line of lines) {
        const el = document.createElement("div");
        el.className = LINE_CLASS[line.kind];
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
        start: (scene, load, startsStill) => {
            const models = modelRotation(scene, load, OFFSET, startsStill);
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

            return (time, still) => {
                // A model picked with the buttons starts its session over (once it has loaded).
                if (pick.current !== null && models.jump(models.index + pick.current, redraw)) {
                    pick.current = null;
                    restart(time);
                }
                if (!still && time - loopStart >= s.loopMs) {
                    // Next model once this session is over (or this one again, if the next hasn't loaded yet).
                    if (models.next()) restart(time);
                    else loopStart = time;
                }
                const t = still ? s.loopMs - 1000 : time - loopStart;
                let changed = still;
                s.lines.forEach((line, i) => {
                    const el = view?.els[i];
                    if (el && el.hidden !== t < line.at) {
                        el.hidden = t < line.at;
                        changed = true;
                    }
                    const span = view?.typed[i];
                    if (line.kind === "user" && span) {
                        const typed = line.text.slice(0, Math.round(line.text.length * Math.min(1, Math.max(0, (t - line.at) / line.typeMs))));
                        changed = setText(span, typed) || changed;
                    }
                });
                // Keep the newest line in view, like a terminal does (reading its height lays out the page: only after a change).
                if (changed && body.current) body.current.scrollTop = body.current.scrollHeight;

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
                scene.setTurn(0.6 + (still ? 0 : time / 9000));
                scene.render();
                if (caption.current) setText(caption.current, text);
            };
        },
    });

    return (
        <div className="grid grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] items-stretch gap-[clamp(20px,3vw,40px)] max-[860px]:grid-cols-1">
            {/* A fixed height: older lines scroll away at the top, so the page doesn't move as the session plays. */}
            <div
                className="flex h-[440px] min-w-0 flex-col border border-dark-rule bg-term font-mono text-[13px] leading-[1.8] max-[860px]:h-[360px]"
                role="img"
                aria-label="A terminal session in which an agent uses Infill's tools to write a model feature by feature, build it, add the features you ask for, and send it to the slicer"
            >
                <div className="flex items-center gap-1.5 border-b border-dark-rule px-3 py-[9px]" aria-hidden="true">
                    <i className="size-2 bg-term-dot" />
                    <i className="size-2 bg-term-dot" />
                    <i className="size-2 bg-term-dot" />
                    <span className="ml-auto text-[11px] text-term-path">~/projects</span>
                </div>
                <div
                    ref={body}
                    className="grid min-h-0 flex-1 content-start gap-0.5 overflow-hidden px-[18px] py-4 [overflow-wrap:anywhere]"
                    aria-hidden="true"
                />
            </div>
            <figure className="grid min-h-[360px] min-w-0 grid-rows-[minmax(0,1fr)_auto] gap-2.5 max-[860px]:min-h-0">
                <canvas
                    ref={canvas}
                    className="relative block size-full cursor-grab touch-pan-y select-none max-[860px]:aspect-[1/0.8] [&.dragging]:cursor-grabbing"
                    aria-hidden="true"
                />
                <FigureCaption className="@max-[420px]:flex-col @max-[420px]:items-start @max-[420px]:gap-1.5">
                    <span className="inline-flex items-center gap-2.5">
                        <ModelNav
                            onStep={(delta) => {
                                pick.current = (pick.current ?? 0) + delta;
                                redraw();
                            }}
                        />
                        <span ref={caption}>WAITING FOR YOUR AGENT</span>
                    </span>
                    <span>LIVE IN YOUR BROWSER</span>
                </FigureCaption>
            </figure>
        </div>
    );
}
