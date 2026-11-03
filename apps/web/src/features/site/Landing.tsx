import { Link } from "@tanstack/react-router";
import { AgentBand } from "@/features/site/AgentBand";
import { HeroPrint } from "@/features/site/HeroPrint";
import { Wordmark } from "@/features/site/Wordmark";

const MCP_URL = "https://infill.build/mcp";

export function Landing() {
    return (
        <>
            <section className="sec hero" aria-labelledby="hero-title">
                <div className="hero-copy">
                    <h1 id="hero-title">
                        If you can describe it, you can <span className="layers">print&nbsp;it.</span>
                    </h1>
                    <p className="lede">
                        Infill lets you design your own 3D prints. Describe what you want to make, and let your agent turn it into something you can print.
                    </p>
                    <div className="actions">
                        <Link to="/projects" className="btn">
                            Start making
                        </Link>
                        <a href="#agent" className="btn ghost">
                            Connect your agent
                        </a>
                    </div>
                </div>
                <HeroPrint />
            </section>

            <section className="sec" id="how" aria-labelledby="how-title">
                <header className="sec-head">
                    <p className="eyebrow">How it works</p>
                    <h2 id="how-title">From an idea to a part that fits</h2>
                </header>
                <ol className="steps">
                    <li className="cell">
                        <span className="eyebrow">01</span>
                        <h3>Describe it</h3>
                        <p>Say what you need in plain words: what it's for, what it attaches to, the sizes you measured.</p>
                    </li>
                    <li className="cell">
                        <span className="eyebrow">02</span>
                        <h3>Watch it build</h3>
                        <p>Your agent writes the design as real CAD and builds it. Every version shows up live in your browser.</p>
                    </li>
                    <li className="cell">
                        <span className="eyebrow">03</span>
                        <h3>Print it</h3>
                        <p>Walls, overhangs and every joint are checked for your printer and material. Then it goes to your slicer, plates laid out.</p>
                    </li>
                </ol>
            </section>

            <section className="sec" aria-labelledby="change-title">
                <header className="sec-head">
                    <p className="eyebrow">In the browser</p>
                    <h2 id="change-title">Change it the way you'd explain it</h2>
                    <p>Point at the part you mean, drag a number, or just say what's wrong. Your agent picks it up from there.</p>
                </header>
                <div className="moments">
                    <div className="cell moment">
                        <h3>Point at a face</h3>
                        <svg viewBox="0 0 220 120" aria-hidden="true" className="moment-art">
                            <path d="M60 44 L110 19 L170 49 L120 74 Z" className="picked" />
                            <path d="M60 44 V79 L120 109 V74 M120 109 L170 84 V49" className="edge" />
                            <path d="M118 40 l0 16 l4 -4 l3 7 l3 -1 l-3 -7 l6 0 z" className="cursor" />
                        </svg>
                        <span className="tag">Top face · round the corners, 3 mm</span>
                    </div>
                    <div className="cell moment">
                        <h3>Drag a parameter</h3>
                        <Slider label="Wall thickness" min="1.2" max="4.0" value="2.0 mm" at={0.4} />
                        <Slider label="Hinge clearance" min="0.1" max="0.5" value="0.3 mm" at={0.5} />
                    </div>
                    <div className="cell moment">
                        <h3>Checked before you print</h3>
                        <div className="tags">
                            <span className="tag ok">Walls 2 mm and up</span>
                            <span className="tag ok">Overhangs supported</span>
                            <span className="tag ok">Lid · sliding fit</span>
                            <span className="tag ok">Fits the plate</span>
                        </div>
                    </div>
                    <div className="cell moment">
                        <h3>Straight to your slicer</h3>
                        <svg viewBox="0 0 220 120" aria-hidden="true" className="moment-art">
                            <rect x="40" y="12" width="140" height="96" className="plate" />
                            <rect x="54" y="26" width="52" height="40" className="item" />
                            <rect x="114" y="26" width="30" height="22" className="item" />
                            <rect x="150" y="26" width="16" height="22" className="item" />
                            <circle cx="126" cy="80" r="8" className="item" />
                            <circle cx="150" cy="80" r="8" className="item" />
                            <rect x="54" y="74" width="44" height="16" className="item" />
                        </svg>
                        <span className="tag">1 plate · printer and filament set</span>
                    </div>
                </div>
            </section>

            <section className="sec" aria-labelledby="ideas-title">
                <header className="sec-head">
                    <p className="eyebrow">What you can make</p>
                    <h2 id="ideas-title">Anything you can describe in shapes and sizes</h2>
                    <p>
                        Parts, enclosures, mechanisms, and models with geometric forms. Organic shapes like figurines aren't a good fit yet: Infill models in
                        exact CAD geometry, not sculpted meshes.
                    </p>
                </header>
                <ul className="ideas">
                    <li>
                        <span className="spec">REPLACEMENT PART</span>
                        <p>“A knob for my stove. The shaft is 6 mm with a flat side.”</p>
                    </li>
                    <li>
                        <span className="spec">MOUNT</span>
                        <p>“A wall mount for my router, two screws, cables out the bottom.”</p>
                    </li>
                    <li>
                        <span className="spec">ENCLOSURE</span>
                        <p>“A case for a Raspberry Pi 5 with a sliding lid and vents over the CPU.”</p>
                    </li>
                    <li>
                        <span className="spec">MODEL</span>
                        <p>“An arch bridge for my model railway, split so it fits on the plate.”</p>
                    </li>
                </ul>
            </section>

            <section className="band" id="agent" aria-labelledby="agent-title">
                <div className="band-inner">
                    <header className="sec-head">
                        <p className="eyebrow">Your agent</p>
                        <h2 id="agent-title">Use the agent you already have</h2>
                        <p>
                            Connect Claude Code, OpenCode, Pi or any other MCP client to Infill. It designs in your terminal, and you watch every build in the
                            browser.
                        </p>
                    </header>
                    <AgentBand />
                    <div className="connect">
                        <span className="eyebrow">Add Infill to Claude Code</span>
                        <code>claude mcp add --transport http infill {MCP_URL}</code>
                        <span className="connect-note">Other agents: add {MCP_URL} as an HTTP MCP server.</span>
                    </div>
                </div>
            </section>

            <section className="sec closing" aria-labelledby="closing-title">
                <div className="closing-row">
                    <h2 id="closing-title">
                        What will you <span className="layers">make?</span>
                    </h2>
                    <Link to="/projects" className="btn">
                        Start making
                    </Link>
                </div>
                <Wordmark />
            </section>
        </>
    );
}

function Slider({ label, min, max, value, at }: { label: string; min: string; max: string; value: string; at: number }) {
    return (
        <div className="slider">
            <span>{label}</span>
            <div className="track">
                <div className="fill" style={{ width: `${at * 100}%` }} />
                <div className="knob" style={{ left: `calc(${at * 100}% - 6px)` }} />
            </div>
            <div className="ticks">
                <span>{min}</span>
                <b>{value}</b>
                <span>{max}</span>
            </div>
        </div>
    );
}
