// The share images, as React components for Satori: the landing page's drawing sheet at 1200 x 630. Satori reads the
// components without rendering them in React, so there are no hooks, and "use no memo" keeps the React Compiler from adding
// some. Styles are inline, and an element with more than one child has to say display: flex.
import type { CSSProperties, ReactNode } from "react";
import { INFILL_PATTERNS, LETTERS, LETTERS_VIEWBOX, type InfillPatternId } from "../logotype";
import { OG_HEIGHT, OG_WIDTH, PAGES, type PageKey } from "../seo";
import scene from "./scene.png?inline";

const INK = "#15181c";
const MUTED = "#5b636e";
const GROUND = "#eef0f2";
const RULE = "#cdd2d8";
const NODE = "#9aa2ad";
const ACCENT = "#3d84ea";

/** The sheet's rails and the rule under the header, and where the header sits. */
const RAIL = 48;
const HEADER = 84;
const SCENE_WIDTH = 580;
const SCENE_HEIGHT = 534;
/** Where the layer contour reaches furthest right in the scene picture: the callout starts there. */
const CONTOUR = { x: 380, y: 284 };

const mono: CSSProperties = { fontFamily: "Geist Mono", fontWeight: 500, fontSize: 18, letterSpacing: "0.06em" };

function Node({ x, y }: { x: number; y: number }) {
    "use no memo";
    return <div style={{ position: "absolute", left: x - 4, top: y - 4, width: 7, height: 7, backgroundColor: NODE }} />;
}

/** The ground, rails and nodes, the logo and the address: what every image shares. */
function Sheet({ path, children }: { path: string; children: ReactNode }) {
    "use no memo";
    return (
        <div style={{ display: "flex", position: "relative", width: OG_WIDTH, height: OG_HEIGHT, backgroundColor: GROUND, color: INK, fontFamily: "Geist" }}>
            <div style={{ position: "absolute", left: RAIL, top: 0, width: 1, height: OG_HEIGHT, backgroundColor: RULE }} />
            <div style={{ position: "absolute", left: OG_WIDTH - RAIL, top: 0, width: 1, height: OG_HEIGHT, backgroundColor: RULE }} />
            <div style={{ position: "absolute", left: 0, top: HEADER, width: OG_WIDTH, height: 1, backgroundColor: RULE }} />
            <Node x={RAIL} y={HEADER} />
            <Node x={OG_WIDTH - RAIL} y={HEADER} />
            <div
                style={{
                    position: "absolute",
                    left: RAIL + 32,
                    right: RAIL + 32,
                    top: 0,
                    height: HEADER,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                }}
            >
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <Logo />
                    <svg viewBox={LETTERS_VIEWBOX} width={65} height={27} fill={INK}>
                        <path d={LETTERS} />
                    </svg>
                </div>
                <div style={{ ...mono, color: MUTED }}>infill.build{path === "/" ? "" : path}</div>
            </div>
            {children}
        </div>
    );
}

function Logo() {
    "use no memo";
    return (
        <svg viewBox="5 5 22 22" width={32} height={32} fill="none" stroke="#4C8BF5">
            <path d="M7.7 7.7 24.3 24.3M7.7 24.3 24.3 7.7M7.7 16 16 7.7 24.3 16 16 24.3Z" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
            <rect x={6.5} y={6.5} width={19} height={19} rx={3.5} strokeWidth={2.4} />
        </svg>
    );
}

/** A corner of the figure's crop marks. */
function Crop({ x, y, flip }: { x: number; y: number; flip?: boolean }) {
    "use no memo";
    const side = flip
        ? { borderBottom: `1px solid ${INK}`, borderRight: `1px solid ${INK}` }
        : { borderTop: `1px solid ${INK}`, borderLeft: `1px solid ${INK}` };
    return <div style={{ position: "absolute", left: x, top: y, width: 18, height: 18, ...side }} />;
}

/** The landing page's: the tagline, with the part being printed beside it, as in its hero. */
export function LandingCard() {
    "use no memo";
    const sceneLeft = OG_WIDTH - RAIL - SCENE_WIDTH - 32;
    const sceneTop = HEADER + 7;
    return (
        <Sheet path="/">
            <div
                style={{
                    position: "absolute",
                    left: RAIL + 32,
                    top: HEADER,
                    width: 500,
                    height: OG_HEIGHT - HEADER,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                }}
            >
                <div style={{ display: "flex", flexDirection: "column", fontSize: 76, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.045em" }}>
                    <div>If you can</div>
                    <div>describe it,</div>
                    <div>you can</div>
                    <div style={{ display: "flex" }}>
                        <div
                            style={{
                                color: "transparent",
                                backgroundClip: "text",
                                backgroundImage: `repeating-linear-gradient(to bottom, ${ACCENT} 0px, ${ACCENT} 3px, transparent 3px, transparent 5.7px)`,
                            }}
                        >
                            print it
                        </div>
                        <div>.</div>
                    </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", marginTop: 32, fontSize: 28, lineHeight: 1.3, color: MUTED }}>
                    <div>Design your own 3D prints,</div>
                    <div>no CAD skills needed.</div>
                </div>
            </div>
            <img src={scene} width={SCENE_WIDTH} height={SCENE_HEIGHT} style={{ position: "absolute", left: sceneLeft, top: sceneTop }} />
            <Crop x={sceneLeft} y={sceneTop} />
            <Crop x={sceneLeft + SCENE_WIDTH - 18} y={sceneTop + SCENE_HEIGHT - 18} flip />
            <div
                style={{
                    position: "absolute",
                    left: sceneLeft + CONTOUR.x - 5,
                    top: sceneTop + CONTOUR.y - 5,
                    width: 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: ACCENT,
                }}
            />
            <div style={{ position: "absolute", left: sceneLeft + CONTOUR.x + 5, top: sceneTop + CONTOUR.y, width: 24, height: 1, backgroundColor: ACCENT }} />
            <div
                style={{
                    ...mono,
                    position: "absolute",
                    left: sceneLeft + CONTOUR.x + 31,
                    top: sceneTop + CONTOUR.y - 15,
                    padding: "2px 6px",
                    fontSize: 17,
                    color: ACCENT,
                    backgroundColor: GROUND,
                }}
            >
                LAYER 260 / 473
            </div>
        </Sheet>
    );
}

/** A content page's: its title and description over the wordmark, filled with an infill pattern and cropped by the bottom edge. */
export function ContentCard({ page, pattern }: { page: PageKey; pattern: InfillPatternId }) {
    "use no memo";
    const { path, shareTitle, description } = PAGES[page];
    const fill = INFILL_PATTERNS.find((p) => p.id === pattern)!;
    const fit = "scale(1.3736)"; // the letters are 728 wide; the drawing is 1000 wide
    return (
        <Sheet path={path}>
            <div style={{ position: "absolute", left: RAIL + 32, right: RAIL + 32, top: HEADER + 44, display: "flex", flexDirection: "column" }}>
                <div style={{ fontSize: 92, lineHeight: 1, fontWeight: 700, letterSpacing: "-0.04em" }}>{shareTitle}</div>
                <div style={{ marginTop: 22, maxWidth: 860, fontSize: 30, lineHeight: 1.3, color: MUTED }}>{description}</div>
            </div>
            <div
                style={{
                    position: "absolute",
                    left: RAIL + 32,
                    right: RAIL + 32,
                    top: 368,
                    display: "flex",
                    justifyContent: "space-between",
                    ...mono,
                    fontSize: 15,
                    color: MUTED,
                }}
            >
                <div>INFILL</div>
                <div>
                    {fill.name.toUpperCase()} · {fill.density}
                </div>
            </div>
            <div style={{ position: "absolute", left: RAIL + 32, right: RAIL + 32, top: 396, height: 1, backgroundColor: RULE }} />
            <svg viewBox="0 0 1000 200" width={OG_WIDTH - 2 * RAIL - 64} height={208} style={{ position: "absolute", left: RAIL + 32, top: 422 }}>
                <defs>
                    <pattern
                        id="fill"
                        width={fill.width}
                        height={fill.height}
                        patternUnits="userSpaceOnUse"
                        patternTransform={"rotate" in fill ? `rotate(${fill.rotate})` : undefined}
                    >
                        <path d={fill.d} fill="none" stroke={INK} strokeWidth={1.6} />
                    </pattern>
                    <mask id="outside" maskUnits="userSpaceOnUse" x={-50} y={-50} width={1100} height={480}>
                        <rect x={-50} y={-50} width={1100} height={480} fill="white" />
                        <path d={LETTERS} transform={fit} fill="black" />
                    </mask>
                    <clipPath id="letters">
                        <path d={LETTERS} transform={fit} />
                    </clipPath>
                </defs>
                <g clipPath="url(#letters)">
                    <rect width={1000} height={480} fill="url(#fill)" />
                </g>
                <g mask="url(#outside)">
                    <path d={LETTERS} transform={fit} fill="none" stroke={INK} strokeWidth={2.9} strokeLinejoin="round" />
                </g>
            </svg>
        </Sheet>
    );
}
