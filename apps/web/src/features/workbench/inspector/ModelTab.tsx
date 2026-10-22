import type { ReactNode } from "react";
import type { VersionSummary } from "@infill/schemas";
import { PART_PALETTE } from "@infill/scene";
import { AlertTriangle, Check, CircleX } from "lucide-react";
import { Placeholder } from "@/components/Placeholder";
import { Badge } from "@/components/ui/badge";
import { mm } from "@/lib/utils";

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
    return (
        <section className="border-t px-4 py-3 first:border-t-0">
            <div className="mb-2 flex items-center justify-between">
                <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{title}</h3>
                {right}
            </div>
            {children}
        </section>
    );
}

export function ModelTab({ version, partColors, params }: { version: VersionSummary | null; partColors: Record<string, string>; params: ReactNode }) {
    if (!version) return <Placeholder title="No successful build yet" className="h-auto py-10" />;
    return (
        <div>
            <Section title="Parts" right={<span className="text-xs text-muted-foreground">{version.parts.length}</span>}>
                <ul className="space-y-2.5">
                    {version.parts.map((p, i) => (
                        <li key={p.name} className="text-sm">
                            <div className="flex items-center gap-2">
                                <span className="size-2.5 rounded-full" style={{ background: partColors[p.name] ?? PART_PALETTE[i % PART_PALETTE.length] }} />
                                <span className="font-medium">{p.name}</span>
                                {p.count !== undefined && (
                                    <span className="text-xs text-muted-foreground tabular-nums" title="Copies in the assembly, plus spares (printed only)">
                                        ×{p.count}
                                        {p.spares ? ` + ${p.spares} spare${p.spares === 1 ? "" : "s"}` : ""}
                                    </span>
                                )}
                                {!p.valid && <Badge variant="danger">invalid</Badge>}
                                {p.solids !== 1 && <Badge variant="warning">{p.solids} solids</Badge>}
                                {p.fitsBuildVolume === false && <Badge variant="danger">too big</Badge>}
                                {p.supports === "needed" && <Badge variant="warning">supports</Badge>}
                            </div>
                            <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 pl-[18px] text-xs text-muted-foreground tabular-nums">
                                <span title={p.printSize ? "Size as printed" : undefined}>
                                    {mm((p.printSize ?? p.size)[0])} × {mm((p.printSize ?? p.size)[1])} × {mm((p.printSize ?? p.size)[2])} mm
                                </span>
                                <span>{(p.volume / 1000).toFixed(2)} cm³</span>
                                {p.thinnestWall != null && <span title="Thinnest wall found by sampling">wall ≥ {p.thinnestWall.toFixed(2)} mm</span>}
                                {p.overhangArea != null && (
                                    <span
                                        title="Downward-facing area steeper than the overhang limit, as printed"
                                        className={p.overhangArea > 0 ? "text-warning" : undefined}
                                    >
                                        overhang {Math.round(p.overhangArea)} mm²
                                    </span>
                                )}
                                {p.printDown && (
                                    <span title="The part's own axis that faces the build plate">
                                        prints {p.printDown === "-Z" ? "as modeled" : p.printDown === "+Z" ? "upside down" : `on ${p.printDown}`}
                                    </span>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            </Section>

            {version.joints.length > 0 && (
                <Section title="Joints" right={<span className="text-xs text-muted-foreground">{version.joints.length}</span>}>
                    <ul className="space-y-2">
                        {version.joints.map((j, i) => (
                            <li key={`${j.a}:${j.b}:${j.kind}:${i}`} className="flex gap-2 text-sm">
                                {j.ok ? (
                                    <Check className="mt-0.5 size-3.5 shrink-0 text-success" />
                                ) : (
                                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                                )}
                                <span>
                                    <span className="font-medium">
                                        {j.a} ↔ {j.b}
                                    </span>{" "}
                                    <span className="text-muted-foreground">({j.kind})</span>
                                    <span className="block text-xs text-muted-foreground">{j.state}</span>
                                </span>
                            </li>
                        ))}
                    </ul>
                </Section>
            )}

            <Section title="Printability">
                {version.problems.length > 0 && (
                    <ul className="mb-2 space-y-2">
                        {version.problems.map((w) => (
                            <li key={w} className="flex gap-2 text-sm">
                                <CircleX className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                                <span className="text-foreground/85">{w}</span>
                            </li>
                        ))}
                    </ul>
                )}
                {version.warnings.length === 0 ? (
                    version.problems.length === 0 && (
                        <p className="flex items-center gap-1.5 text-sm text-success">
                            <Check className="size-4" /> No warnings
                        </p>
                    )
                ) : (
                    <ul className="space-y-2">
                        {version.warnings.map((w) => (
                            <li key={w} className="flex gap-2 text-sm">
                                <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                                <span className="text-foreground/85">{w}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </Section>

            {params && <Section title="Parameters">{params}</Section>}
        </div>
    );
}
