import { AgentBand } from "./AgentBand";
import { MCP_URL } from "./agents";
import { ConnectAgent } from "./ConnectAgent";
import { HeroPrint } from "./HeroPrint";
import { ArrowDownIcon, ButtonLink, Cell, CellGrid, CellTitle, Eyebrow, Section, SectionHead, Tag } from "./components";
import { APP_URL } from "./Layout";
import { Wordmark } from "./Wordmark";

/** The landing page. `signedIn`, as for the header: its calls to action open the app instead of offering to start. */
export function Landing({ signedIn = false }: { signedIn?: boolean }) {
    const cta = signedIn ? "Open Infill" : "Start making";
    return (
        <>
            <Section
                className="grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-center pt-[clamp(40px,6vw,72px)] pb-[clamp(32px,4vw,48px)] max-[860px]:grid-cols-1"
                aria-labelledby="hero-title"
            >
                <div className="grid content-center gap-[22px]">
                    <h1 id="hero-title" className="text-[clamp(42px,6.2vw,80px)] leading-[0.98] font-bold tracking-[-0.045em]">
                        If you can describe it, you can <span className="layers">print&nbsp;it</span>.
                    </h1>
                    <p className="max-w-[40ch] text-[clamp(17px,1.5vw,19px)] text-muted-foreground">
                        Infill lets you design your own 3D prints. Describe what you want to make, and let your agent turn it into something you can print.
                    </p>
                    <div className="flex flex-wrap gap-2.5">
                        <ButtonLink size="xl" href={APP_URL}>
                            {cta}
                        </ButtonLink>
                        {/* Outlined in ink, not the hairline grey: the second call to action, next to the first. */}
                        <ButtonLink variant="outline" size="xl" href="#agent" className="border-foreground">
                            Connect your agent
                            <ArrowDownIcon />
                        </ButtonLink>
                    </div>
                    {!signedIn && <EarlyAccess />}
                </div>
                <HeroPrint />
            </Section>

            <Section id="how" aria-labelledby="how-title">
                <SectionHead label="How it works" title="From an idea to a part that fits" id="how-title" />
                <CellGrid as="ol" min={260}>
                    <Step n="01" title="Describe it">
                        Say what you need in plain words: what it's for, what it attaches to, the sizes you measured.
                    </Step>
                    <Step n="02" title="Watch it build">
                        Your agent writes the design as real CAD and builds it. Every version shows up live in your browser.
                    </Step>
                    <Step n="03" title="Print it">
                        Walls, overhangs and every joint are checked for your printer and material. Then it goes to your slicer, plates laid out.
                    </Step>
                </CellGrid>
            </Section>

            <Section aria-labelledby="change-title">
                <SectionHead label="In the browser" title="Change it the way you'd explain it" id="change-title">
                    Point at the part you mean, drag a number, or just say what's wrong. Your agent picks it up from there.
                </SectionHead>
                <CellGrid min={250}>
                    <Cell filled>
                        <CellTitle>Point at a face</CellTitle>
                        <svg viewBox="0 0 220 120" aria-hidden="true" className="h-auto w-full max-w-[260px]">
                            <path d="M60 44 L110 19 L170 49 L120 74 Z" className="fill-brand/14 stroke-brand stroke-[1.4]" />
                            <path d="M60 44 V79 L120 109 V74 M120 109 L170 84 V49" className="fill-none stroke-foreground stroke-1" />
                            <path d="M118 40 l0 16 l4 -4 l3 7 l3 -1 l-3 -7 l6 0 z" className="fill-brand" />
                        </svg>
                        <Tag>Top face · round the corners, 3 mm</Tag>
                    </Cell>
                    <Cell filled>
                        <CellTitle>Drag a parameter</CellTitle>
                        <Slider label="Wall thickness" min="1.2" max="4.0" value="2.0 mm" at={0.4} />
                        <Slider label="Hinge clearance" min="0.1" max="0.5" value="0.3 mm" at={0.5} />
                    </Cell>
                    <Cell filled>
                        <CellTitle>Checked before you print</CellTitle>
                        <div className="grid justify-items-start gap-1.5">
                            <Tag check>Walls 2 mm and up</Tag>
                            <Tag check>Overhangs supported</Tag>
                            <Tag check>Lid · sliding fit</Tag>
                            <Tag check>Fits the plate</Tag>
                        </div>
                    </Cell>
                    <Cell filled>
                        <CellTitle>Straight to your slicer</CellTitle>
                        <svg viewBox="0 0 220 120" aria-hidden="true" className="h-auto w-full max-w-[260px]">
                            <rect x="40" y="12" width="140" height="96" className="fill-background stroke-node stroke-1 [stroke-dasharray:3_3]" />
                            <g className="fill-none stroke-foreground stroke-1">
                                <rect x="54" y="26" width="52" height="40" />
                                <rect x="114" y="26" width="30" height="22" />
                                <rect x="150" y="26" width="16" height="22" />
                                <circle cx="126" cy="80" r="8" />
                                <circle cx="150" cy="80" r="8" />
                                <rect x="54" y="74" width="44" height="16" />
                            </g>
                        </svg>
                        <Tag>1 plate · printer and filament set</Tag>
                    </Cell>
                </CellGrid>
            </Section>

            <Section aria-labelledby="ideas-title">
                <SectionHead label="What you can make" title="Anything you can describe in shapes and sizes" id="ideas-title">
                    Parts, enclosures, mechanisms, and models with geometric forms. Organic shapes like figurines aren't a good fit yet: Infill models in exact
                    CAD geometry, not sculpted meshes.
                </SectionHead>
                <CellGrid as="ul" min={250}>
                    <Idea kind="REPLACEMENT PART">“A knob for my stove. The shaft is 6 mm with a flat side.”</Idea>
                    <Idea kind="MOUNT">“A wall mount for my router, two screws, cables out the bottom.”</Idea>
                    <Idea kind="ENCLOSURE">“A case for a Raspberry Pi 5 with a sliding lid and vents over the CPU.”</Idea>
                    <Idea kind="MODEL">“An arch bridge for my model railway, split so it fits on the plate.”</Idea>
                </CellGrid>
            </Section>

            <Section tone="dark" id="agent" aria-labelledby="agent-title">
                <SectionHead label="Your agent" title="Use the agent you already have" id="agent-title">
                    Connect Claude Code, Codex, Cursor, OpenCode, Pi or any other MCP client to Infill. It designs where you already work, and you watch every
                    build in the browser.
                </SectionHead>
                <AgentBand />
                <ConnectAgent url={MCP_URL} />
                <p className="text-sm text-muted-foreground">
                    Stuck, or using another agent?{" "}
                    <a href="/docs/connect-your-agent" className="text-foreground underline underline-offset-3">
                        Read the setup guide
                    </a>
                    .
                </p>
            </Section>

            <Section className="overflow-hidden pb-0" aria-labelledby="closing-title">
                <div className="flex flex-wrap items-end justify-between gap-6">
                    <h2 id="closing-title" className="text-[clamp(36px,5vw,64px)] leading-none font-bold tracking-[-0.04em]">
                        What will you <span className="layers">make</span>?
                    </h2>
                    <div className="grid justify-items-start gap-3">
                        <ButtonLink size="xl" href={APP_URL}>
                            {cta}
                        </ButtonLink>
                        {!signedIn && <EarlyAccess />}
                    </div>
                </div>
                <Wordmark />
            </Section>
        </>
    );
}

/** Under a call to action: what Infill costs now. The terms' "Price" section says what may change. */
function EarlyAccess() {
    return <p className="font-mono text-xs font-medium text-muted-foreground">Free during early access.</p>;
}

function Step({ n, title, children }: { n: string; title: string; children: string }) {
    return (
        <Cell as="li">
            <Eyebrow as="span">{n}</Eyebrow>
            <CellTitle>{title}</CellTitle>
            <p className="text-muted-foreground">{children}</p>
        </Cell>
    );
}

function Idea({ kind, children }: { kind: string; children: string }) {
    return (
        <Cell as="li">
            <Eyebrow as="span">{kind}</Eyebrow>
            <p className="text-lg leading-[1.45] tracking-[-0.01em]">{children}</p>
        </Cell>
    );
}

function Slider({ label, min, max, value, at }: { label: string; min: string; max: string; value: string; at: number }) {
    return (
        <div className="grid gap-2 font-mono text-xs font-medium text-muted-foreground">
            <span>{label}</span>
            <div className="relative my-2 h-px bg-foreground">
                <div className="absolute -top-px left-0 h-[3px] bg-brand" style={{ width: `${at * 100}%` }} />
                <div className="absolute -top-1.5 size-3 border border-foreground bg-background" style={{ left: `calc(${at * 100}% - 6px)` }} />
            </div>
            <div className="flex justify-between">
                <span>{min}</span>
                <b className="font-medium text-brand">{value}</b>
                <span>{max}</span>
            </div>
        </div>
    );
}
