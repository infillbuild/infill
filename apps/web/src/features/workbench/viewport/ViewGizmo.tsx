import type { ReactNode } from "react";
import * as THREE from "three";
import { ISO_CORNERS, isoDirection, type ViewName } from "@infill/scene";
import { Maximize } from "lucide-react";
import { FloatingBar } from "@/components/floating-bar";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@infill/ui/components/button";

// The axis colors of the agent's renders (packages/scene/src/render.ts). Clicking an end puts the camera on that side.
const AXES = [
    { axis: "X", dir: new THREE.Vector3(1, 0, 0), color: "#e5484d", positive: "right", negative: "left" },
    { axis: "Y", dir: new THREE.Vector3(0, 1, 0), color: "#30a46c", positive: "back", negative: "front" },
    { axis: "Z", dir: new THREE.Vector3(0, 0, 1), color: "#3e63dd", positive: "top", negative: "bottom" },
] as const;

const VIEW_NAMES: Record<ViewName, string> = {
    iso: "Iso view (front-right)",
    front: "Front view",
    back: "Back view",
    top: "Top view",
    bottom: "Bottom view",
    right: "Right view",
    left: "Left view",
};

type End = { key: string; x: number; y: number; z: number; color: string; label: string | null; view: ViewName; opposite: ViewName };

const RADIUS = 22;

/** The top corner the camera looks from, when it's at one of the four iso views, else null. */
function isoCorner(orientation: THREE.Quaternion): number | null {
    const looking = new THREE.Vector3(0, 0, 1).applyQuaternion(orientation);
    const corner = ISO_CORNERS.findIndex((_, i) => looking.dot(isoDirection(i)) > 0.999);
    return corner === -1 ? null : corner;
}

/**
 * The camera controls, apart from the tools: axes that turn with the camera (click an end to look from that side, the
 * disc behind them for the iso view) and fit. The positive ends carry the axis letter; the negative ends are fainter.
 * Clicking again where the camera already is moves on, the same way for both:
 * - Looking straight along an axis, its near end covers the far one, so clicking it flips to the opposite side (as in
 *   Blender): Front, then the same dot again, is Back.
 * - The disc goes to the front-right iso view; at an iso corner, it turns a quarter about Z to the next one.
 */
export function ViewGizmo({ orientation, onView }: { orientation: THREE.Quaternion; onView: (view?: ViewName | THREE.Vector3) => void }) {
    const inverse = orientation.clone().invert();
    const corner = isoCorner(orientation);
    const nextCorner = corner === null ? 0 : (corner + 1) % 4;
    const ends: End[] = AXES.flatMap((a) => {
        const v = a.dir.clone().applyQuaternion(inverse);
        return [
            { key: `${a.axis}+`, x: v.x * RADIUS, y: -v.y * RADIUS, z: v.z, color: a.color, label: a.axis, view: a.positive, opposite: a.negative },
            { key: `${a.axis}-`, x: -v.x * RADIUS, y: v.y * RADIUS, z: -v.z, color: a.color, label: null, view: a.negative, opposite: a.positive },
        ];
    }).toSorted((a, b) => a.z - b.z);

    return (
        <FloatingBar className="flex-col items-stretch gap-0.5 p-1.5">
            <svg viewBox="-32 -32 64 64" className="size-16 self-center overflow-visible" role="group" aria-label="View direction">
                <ViewTarget label={`Iso view (${ISO_CORNERS[nextCorner]})`} onSelect={() => onView(isoDirection(nextCorner))}>
                    <circle
                        r="30"
                        className="fill-muted/60 stroke-border transition-colors group-hover:fill-muted group-hover:stroke-foreground/30 group-focus-visible:stroke-ring"
                    />
                </ViewTarget>
                {ends.map((e) => {
                    const view = Math.hypot(e.x, e.y) < 2 && e.z > 0 ? e.opposite : e.view;
                    return (
                        <ViewTarget key={e.key} label={VIEW_NAMES[view]} onSelect={() => onView(view)}>
                            {/* The lines meet in the middle, which belongs to the iso disc. */}
                            {e.label && (
                                <line x1="0" y1="0" x2={e.x} y2={e.y} stroke={e.color} strokeWidth="2" strokeLinecap="round" className="pointer-events-none" />
                            )}
                            {/* A larger invisible hit area, so the small negative ends are easy to click. */}
                            <circle cx={e.x} cy={e.y} r="8" fill="transparent" />
                            <circle
                                cx={e.x}
                                cy={e.y}
                                r={e.label ? 9.5 : 7}
                                fill="none"
                                stroke={e.color}
                                strokeWidth="1.5"
                                className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                            />
                            <circle
                                cx={e.x}
                                cy={e.y}
                                r={e.label ? 7 : 4.5}
                                fill={e.color}
                                className={e.label ? undefined : "opacity-35 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"}
                            />
                            {e.label && (
                                <text
                                    x={e.x}
                                    y={e.y}
                                    dy="3"
                                    textAnchor="middle"
                                    className="pointer-events-none fill-white text-[8px] font-semibold select-none"
                                >
                                    {e.label}
                                </text>
                            )}
                        </ViewTarget>
                    );
                })}
            </svg>
            <WithTooltip label="Fit to model" shortcut="F" side="left">
                <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => onView()}>
                    <Maximize /> Fit
                </Button>
            </WithTooltip>
        </FloatingBar>
    );
}

/** One clickable part of the gizmo, focusable and named (by what a click does) for keyboards and screen readers. */
function ViewTarget({ label, onSelect, children }: { label: string; onSelect: () => void; children: ReactNode }) {
    return (
        <g
            role="button"
            tabIndex={0}
            aria-label={label}
            className="group cursor-pointer outline-none"
            onClick={onSelect}
            onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                onSelect();
            }}
        >
            <title>{label}</title>
            {children}
        </g>
    );
}
