import { useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { readStored, writeStored } from "@/lib/storage";
import { Button } from "@infill/ui/components/button";
import { useWorkbench } from "../store";

const sizeKey = "infill.code.height";
export function CodeDock({ children, visible, historical }: { children: ReactNode; visible: boolean; historical: boolean }) {
    const [full, setFull] = useState(false);
    const [size, setSize] = useState(() => Number(readStored(sizeKey)) || 340);
    const dock = useRef<HTMLElement>(null);
    const close = useWorkbench((s) => s.setCodeOpen);
    function resize(value: number) {
        const next = Math.max(220, Math.min(value, window.innerHeight - 300));
        setSize(next);
        writeStored(sizeKey, String(next));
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
                        : "relative flex h-[min(var(--dock),max(220px,100dvh_-_300px))] shrink-0 flex-col border-t",
            )}
            style={{ "--dock": size + "px" } as React.CSSProperties}
        >
            {!historical && !full && (
                <div
                    role="separator"
                    tabIndex={0}
                    aria-label="Resize code workspace"
                    aria-valuenow={size}
                    aria-orientation="horizontal"
                    aria-valuemin={220}
                    aria-valuemax={Math.max(size, window.innerHeight - 300)}
                    className="absolute inset-x-0 -top-1 z-20 h-2 cursor-row-resize touch-none hover:bg-brand/40 focus-visible:bg-brand/40"
                    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                    onPointerMove={(e) => {
                        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                        const rect = dock.current!.getBoundingClientRect();
                        resize(rect.bottom - e.clientY);
                    }}
                    onDoubleClick={() => resize(340)}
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
