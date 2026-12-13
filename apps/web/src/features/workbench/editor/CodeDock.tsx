import { useRef, useState, type ReactNode } from "react";
import { Maximize2, Minimize2, PanelBottom, PanelRight, X } from "lucide-react";
import { readStored, writeStored } from "@/lib/storage";
import { Button } from "@infill/ui/components/button";
import { useWorkbench } from "../store";

const sizeKey = (side: boolean) => (side ? "infill.code.width" : "infill.code.height");
function clamp(n: number, side: boolean) {
    const extent = side ? window.innerWidth : window.innerHeight;
    return Math.max(side ? 400 : 220, Math.min(n, extent - (side ? 900 : 300)));
}
export function CodeDock({ children, visible, historical }: { children: ReactNode; visible: boolean; historical: boolean }) {
    const side = useWorkbench((s) => s.codeSide);
    const setSide = useWorkbench((s) => s.setCodeSide);
    const [full, setFull] = useState(false);
    const [size, setSize] = useState(() => Number(readStored(sizeKey(side))) || (side ? 520 : 340));
    const dock = useRef<HTMLElement>(null);
    const close = useWorkbench((s) => s.setCodeOpen);
    function resize(value: number) {
        const next = clamp(value, side);
        setSize(next);
        writeStored(sizeKey(side), String(next));
    }
    const actions = [
        {
            title: side ? "Dock below" : "Dock right",
            Icon: side ? PanelBottom : PanelRight,
            click: () => {
                setSize(Number(readStored(sizeKey(!side))) || (side ? 340 : 520));
                setSide(!side);
                setFull(false);
            },
        },
        { title: full ? "Restore workspace" : "Maximize workspace", Icon: full ? Minimize2 : Maximize2, click: () => setFull(!full) },
        { title: "Close the code", Icon: X, click: () => close(false) },
    ];
    return (
        <section
            ref={dock}
            aria-label="Code workspace"
            className={
                !visible
                    ? "hidden"
                    : full
                      ? "fixed inset-0 z-50 flex flex-col bg-card"
                      : side
                        ? "relative flex h-full w-[min(var(--dock),max(400px,100vw_-_900px))] shrink-0 flex-col border-l bg-card max-[1300px]:fixed max-[1300px]:inset-0 max-[1300px]:z-40 max-[1300px]:w-full"
                        : "relative flex h-[min(var(--dock),max(220px,100dvh_-_300px))] shrink-0 flex-col border-t bg-card"
            }
            style={{ "--dock": size + "px" } as React.CSSProperties}
        >
            {!full && (
                <div
                    role="separator"
                    tabIndex={0}
                    aria-label="Resize code workspace"
                    aria-valuenow={size}
                    aria-orientation={side ? "vertical" : "horizontal"}
                    className={
                        "absolute z-20 touch-none hover:bg-brand/40 focus-visible:bg-brand/40 " +
                        (side ? "inset-y-0 -left-1 w-2 cursor-col-resize" : "inset-x-0 -top-1 h-2 cursor-row-resize")
                    }
                    onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
                    onPointerMove={(e) => {
                        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                        const rect = dock.current!.getBoundingClientRect();
                        resize(side ? rect.right - e.clientX : rect.bottom - e.clientY);
                    }}
                    onDoubleClick={() => resize(side ? 520 : 340)}
                    onKeyDown={(e) => {
                        if (e.key.startsWith("Arrow")) {
                            e.preventDefault();
                            resize(size + (["ArrowUp", "ArrowLeft"].includes(e.key) ? 32 : -32));
                        }
                    }}
                />
            )}
            <div className="absolute top-2 right-2 z-10 flex gap-0.5 bg-card">
                {actions.map(({ title, Icon, click }) => (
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
