import { AgentBand } from "./AgentBand";
import { ConnectAgent } from "./ConnectAgent";
import { HeroPrint } from "./HeroPrint";
import { APP_URL } from "./Layout";
import { SectionHead } from "./SectionHead";
import { Wordmark } from "./Wordmark";
import { button, buttonGhost, eyebrow, section } from "./ui";

const MCP_URL = "https://infill.build/mcp";

/** A grid of hairline cells, each with a node at its top left corner. */
const cells = "grid border-t border-l border-rule";
const cell = "cell-node grid min-w-0 content-start gap-3 border-r border-b border-rule p-6";
const cellTitle = "text-[19px] font-semibold tracking-[-0.015em]";
const tag = "inline-flex items-center gap-[7px] justify-self-start border border-rule bg-ground px-[9px] py-[5px] font-mono text-xs font-medium text-accent";
const tagOk = `${tag} before:size-1.5 before:bg-accent before:content-['']`;

export function Landing() {
    return (
        <>
            <section
                className={`${section} grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-center pt-[clamp(40px,6vw,72px)] pb-[clamp(32px,4vw,48px)] max-[860px]:grid-cols-1`}
                aria-labelledby="hero-title"
            >
                <div className="grid content-center gap-[22px]">
                    <h1 id="hero-title" className="text-[clamp(42px,6.2vw,80px)] leading-[0.98] font-bold tracking-[-0.045em]">
                        If you can describe it, you can <span className="layers">print&nbsp;it</span>.
                    </h1>
                    <p className="max-w-[40ch] text-[clamp(17px,1.5vw,19px)] text-muted">
                        Infill lets you design your own 3D prints. Describe what you want to make, and let your agent turn it into something you can print.
                    </p>
                    <div className="flex flex-wrap gap-2.5">
                        <a href={APP_URL} className={button}>
                            Start making
                        </a>
                        <a href="#agent" className={`${buttonGhost} group`}>
                            Connect your agent
                            {/* Down to the agent section; it nudges down on hover. */}
                            <svg
                                viewBox="0 0 16 16"
                                aria-hidden="true"
                                className="ml-2 inline-block size-3.5 fill-none stroke-current stroke-[1.5] align-[-1px] motion-safe:transition-transform motion-safe:group-hover:translate-y-0.5"
                            >
                                <path d="M8 2v11M3.5 8.5 8 13l4.5-4.5" strokeLinecap="square" />
                            </svg>
                        </a>
                    </div>
                </div>
                <HeroPrint />
            </section>

            <section className={section} id="how" aria-labelledby="how-title">
                <SectionHead label="How it works" title="From an idea to a part that fits" id="how-title" />
                <ol className={`${cells} grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))]`}>
                    <Step n="01" title="Describe it">
                        Say what you need in plain words: what it's for, what it attaches to, the sizes you measured.
                    </Step>
                    <Step n="02" title="Watch it build">
                        Your agent writes the design as real CAD and builds it. Every version shows up live in your browser.
                    </Step>
                    <Step n="03" title="Print it">
                        Walls, overhangs and every joint are checked for your printer and material. Then it goes to your slicer, plates laid out.
                    </Step>
                </ol>
            </section>

            <section className={section} aria-labelledby="change-title">
                <SectionHead label="In the browser" title="Change it the way you'd explain it" id="change-title">
                    Point at the part you mean, drag a number, or just say what's wrong. Your agent picks it up from there.
                </SectionHead>
                <div className={`${cells} grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))]`}>
                    <div className={`${cell} bg-cell`}>
                        <h3 className={cellTitle}>Point at a face</h3>
                        <svg viewBox="0 0 220 120" aria-hidden="true" className="h-auto w-full max-w-[260px]">
                            <path d="M60 44 L110 19 L170 49 L120 74 Z" className="fill-accent/14 stroke-accent stroke-[1.4]" />
                            <path d="M60 44 V79 L120 109 V74 M120 109 L170 84 V49" className="fill-none stroke-ink stroke-1" />
                            <path d="M118 40 l0 16 l4 -4 l3 7 l3 -1 l-3 -7 l6 0 z" className="fill-accent" />
                        </svg>
                        <span className={tag}>Top face · round the corners, 3 mm</span>
                    </div>
                    <div className={`${cell} bg-cell`}>
                        <h3 className={cellTitle}>Drag a parameter</h3>
                        <Slider label="Wall thickness" min="1.2" max="4.0" value="2.0 mm" at={0.4} />
                        <Slider label="Hinge clearance" min="0.1" max="0.5" value="0.3 mm" at={0.5} />
                    </div>
                    <div className={`${cell} bg-cell`}>
                        <h3 className={cellTitle}>Checked before you print</h3>
                        <div className="grid justify-items-start gap-1.5">
                            <span className={tagOk}>Walls 2 mm and up</span>
                            <span className={tagOk}>Overhangs supported</span>
                            <span className={tagOk}>Lid · sliding fit</span>
                            <span className={tagOk}>Fits the plate</span>
                        </div>
                    </div>
                    <div className={`${cell} bg-cell`}>
                        <h3 className={cellTitle}>Straight to your slicer</h3>
                        <svg viewBox="0 0 220 120" aria-hidden="true" className="h-auto w-full max-w-[260px]">
                            <rect x="40" y="12" width="140" height="96" className="fill-ground stroke-node stroke-1 [stroke-dasharray:3_3]" />
                            <g className="fill-none stroke-ink stroke-1">
                                <rect x="54" y="26" width="52" height="40" />
                                <rect x="114" y="26" width="30" height="22" />
                                <rect x="150" y="26" width="16" height="22" />
                                <circle cx="126" cy="80" r="8" />
                                <circle cx="150" cy="80" r="8" />
                                <rect x="54" y="74" width="44" height="16" />
                            </g>
                        </svg>
                        <span className={tag}>1 plate · printer and filament set</span>
                    </div>
                </div>
            </section>

            <section className={section} aria-labelledby="ideas-title">
                <SectionHead label="What you can make" title="Anything you can describe in shapes and sizes" id="ideas-title">
                    Parts, enclosures, mechanisms, and models with geometric forms. Organic shapes like figurines aren't a good fit yet: Infill models in exact
                    CAD geometry, not sculpted meshes.
                </SectionHead>
                <ul className={`${cells} grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))]`}>
                    <Idea kind="REPLACEMENT PART">“A knob for my stove. The shaft is 6 mm with a flat side.”</Idea>
                    <Idea kind="MOUNT">“A wall mount for my router, two screws, cables out the bottom.”</Idea>
                    <Idea kind="ENCLOSURE">“A case for a Raspberry Pi 5 with a sliding lid and vents over the CPU.”</Idea>
                    <Idea kind="MODEL">“An arch bridge for my model railway, split so it fits on the plate.”</Idea>
                </ul>
            </section>

            <section className="rail-nodes border-t border-rule bg-dark text-dark-ink" id="agent" aria-labelledby="agent-title">
                <div className="grid gap-9 px-gutter py-[clamp(48px,7vw,88px)]">
                    <SectionHead label="Your agent" title="Use the agent you already have" id="agent-title" dark>
                        Connect Claude Code, Codex, Cursor, OpenCode, Pi or any other MCP client to Infill. It designs where you already work, and you watch
                        every build in the browser.
                    </SectionHead>
                    <AgentBand />
                    <ConnectAgent url={MCP_URL} />
                </div>
            </section>

            <section className={`${section} overflow-hidden pb-0`} aria-labelledby="closing-title">
                <div className="flex flex-wrap items-end justify-between gap-6">
                    <h2 id="closing-title" className="text-[clamp(36px,5vw,64px)] leading-none font-bold tracking-[-0.04em]">
                        What will you <span className="layers">make</span>?
                    </h2>
                    <a href={APP_URL} className={button}>
                        Start making
                    </a>
                </div>
                <Wordmark />
            </section>
        </>
    );
}

function Step({ n, title, children }: { n: string; title: string; children: string }) {
    return (
        <li className={cell}>
            <span className={eyebrow}>{n}</span>
            <h3 className={cellTitle}>{title}</h3>
            <p className="text-muted">{children}</p>
        </li>
    );
}

function Idea({ kind, children }: { kind: string; children: string }) {
    return (
        <li className={cell}>
            <span className={eyebrow}>{kind}</span>
            <p className="text-lg leading-[1.45] tracking-[-0.01em]">{children}</p>
        </li>
    );
}

function Slider({ label, min, max, value, at }: { label: string; min: string; max: string; value: string; at: number }) {
    return (
        <div className="grid gap-2 font-mono text-xs font-medium text-muted">
            <span>{label}</span>
            <div className="relative my-2 h-px bg-ink">
                <div className="absolute -top-px left-0 h-[3px] bg-accent" style={{ width: `${at * 100}%` }} />
                <div className="absolute -top-1.5 size-3 border border-ink bg-ground" style={{ left: `calc(${at * 100}% - 6px)` }} />
            </div>
            <div className="flex justify-between">
                <span>{min}</span>
                <b className="font-medium text-accent">{value}</b>
                <span>{max}</span>
            </div>
        </div>
    );
}
