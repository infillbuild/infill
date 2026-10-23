import * as THREE from "three";
import type { ViewName } from "@infill/scene";
import { Maximize } from "lucide-react";
import { FloatingBar } from "@/components/floating-bar";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@/components/ui/button";

// The axis colors of the agent's renders (packages/scene/src/render.ts).
const AXES = [
    { axis: "X", dir: new THREE.Vector3(1, 0, 0), color: "#e5484d", positive: { view: "right", name: "Right view" }, negative: null },
    { axis: "Y", dir: new THREE.Vector3(0, 1, 0), color: "#30a46c", positive: null, negative: { view: "front", name: "Front view" } },
    {
        axis: "Z",
        dir: new THREE.Vector3(0, 0, 1),
        color: "#3e63dd",
        positive: { view: "top", name: "Top view" },
        negative: { view: "bottom", name: "Bottom view" },
    },
] as const;

type End = { key: string; x: number; y: number; z: number; color: string; label: string | null; target: { view: ViewName; name: string } | null };

const RADIUS = 22;

/**
 * The camera controls, apart from the tools: axes that turn with the camera (click one to look along it, the
 * middle for the iso view) and fit. Replaces the Iso / Front / Top / Right buttons.
 */
export function ViewGizmo({ orientation, onView }: { orientation: THREE.Quaternion; onView: (view?: ViewName) => void }) {
    const inverse = orientation.clone().invert();
    const ends: End[] = AXES.flatMap((a) => {
        const v = a.dir.clone().applyQuaternion(inverse);
        return [
            { key: `${a.axis}+`, x: v.x * RADIUS, y: -v.y * RADIUS, z: v.z, color: a.color, label: a.axis, target: a.positive },
            { key: `${a.axis}-`, x: -v.x * RADIUS, y: v.y * RADIUS, z: -v.z, color: a.color, label: null, target: a.negative },
        ];
    }).toSorted((a, b) => a.z - b.z);

    return (
        <FloatingBar className="flex-col items-stretch gap-0.5 p-1.5">
            <svg viewBox="-32 -32 64 64" className="size-16 self-center" role="group" aria-label="View direction">
                <circle r="30" className="cursor-pointer fill-muted/60 stroke-border" onClick={() => onView("iso")}>
                    <title>Iso view</title>
                </circle>
                {ends.map((e) => (
                    <g key={e.key} onClick={() => e.target && onView(e.target.view)} className={e.target ? "cursor-pointer" : undefined}>
                        {e.target && <title>{e.target.name}</title>}
                        {e.label && <line x1="0" y1="0" x2={e.x} y2={e.y} stroke={e.color} strokeWidth="2" strokeLinecap="round" />}
                        <circle cx={e.x} cy={e.y} r={e.label ? 7 : 4.5} fill={e.color} fillOpacity={e.label ? 1 : 0.35} />
                        {e.label && (
                            <text x={e.x} y={e.y} dy="3" textAnchor="middle" className="pointer-events-none fill-white text-[8px] font-semibold select-none">
                                {e.label}
                            </text>
                        )}
                    </g>
                ))}
            </svg>
            <WithTooltip label="Fit to model" shortcut="F" side="left">
                <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => onView()}>
                    <Maximize /> Fit
                </Button>
            </WithTooltip>
        </FloatingBar>
    );
}
