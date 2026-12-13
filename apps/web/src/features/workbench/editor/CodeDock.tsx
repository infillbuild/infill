import { useEffect, useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@infill/ui/components/button";
import { DEFAULT_CODE_SPLIT, useWorkbench } from "../store";

const minCode = 220;
const minModel = 300;

export function CodeDock({ children, visible, historical }: { children: ReactNode; visible: boolean; historical: boolean }) {
    const [full, setFull] = useState(false);
    const split = useWorkbench((s) => s.codeSplit);
    const setSplit = useWorkbench((s) => s.setCodeSplit);
    const [height, setHeight] = useState(window.innerHeight);
    const dock = useRef<HTMLElement>(null);
    const close = useWorkbench((s) => s.setCodeOpen);
    useEffect(() => {
        const observer = new ResizeObserver(([entry]) => {
            if (entry?.contentRect.height) setHeight(entry.contentRect.height);
        });
        observer.observe(dock.current!.parentElement!);
        return () => observer.disconnect();
    }, []);
    // A smaller window may temporarily constrain the split. Only user edits change the preference.
    const maxCode = Math.max(minCode, height - minModel);
    const clamp = (px: number) => Math.max(minCode, Math.min(px, maxCode));
    const size = clamp(height * split);
    function resize(value: number) {
        if (height > minCode + minModel) setSplit(clamp(value) / height);
    }
    const actions = [
        { title: full ? "Restore workspace" : "Maximize workspace", Icon: full ? Minimize2 : Maximize2, click: () => setFull(!full) },
        { title: "Close the code", Icon: X, click: () => close(false) },
    ];
    return (
        <section
            ref={dock}
            aria-label="Code workspace"
            className={cn(
                "dark bg-card text-card-foreground scheme-dark",
                !visible
                    ? "hidden"
                    : historical
                      ? "relative h-11 shrink-0 border-t"
                      : full
                        ? "fixed inset-0 z-50 flex flex-col"
                        : "relative flex h-(--dock) shrink-0 flex-col border-t",
            )}
            style={{ "--dock": size + "px" } as React.CSSProperties}
        >
            {!historical && !full && (
                <div
                    role="separator"
                    tabIndex={0}
                    aria-label="Resize code workspace"
                    aria-valuenow={Math.round(size)}
                    aria-orientation="horizontal"
                    aria-valuemin={minCode}
                    aria-valuemax={Math.round(maxCode)}
                    className="absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize touch-none hover:bg-brand/40 focus-visible:bg-brand/40"
                    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                    onPointerMove={(e) => {
                        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                        const rect = dock.current!.getBoundingClientRect();
                        resize(rect.bottom - e.clientY);
                    }}
                    onDoubleClick={() => setSplit(DEFAULT_CODE_SPLIT)}
                    onKeyDown={(e) => {
                        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                            e.preventDefault();
                            resize(size + (e.key === "ArrowUp" ? 32 : -32));
                        }
                    }}
                />
            )}
            <div className="absolute top-2 right-2 z-10 flex gap-0.5 bg-card">
                {actions
                    .filter(({ Icon }) => !historical || Icon === X)
                    .map(({ title, Icon, click }) => (
                        <Button key={title} title={title} aria-label={title} size="icon-xs" variant="ghost" onClick={click}>
                            <Icon />
                        </Button>
                    ))}
            </div>
            {historical && <p className="p-3 pr-24 text-xs text-muted-foreground">Viewing history. Return to the latest version to resume editing.</p>}
            <div className={historical ? "hidden" : "min-h-0 flex-1"}>{children}</div>
        </section>
    );
}
