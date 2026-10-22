import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { CameraSpec, EntityRef, Layout, MeshPayload } from "@infill/schemas";
import { PartScene, type DisplayOptions, type Section, type Theme, type Vec3, type ViewName } from "@infill/scene";
import { Box, Boxes, LayoutGrid, Maximize, PanelTop, Ruler, Scissors, Square, SquareDashedBottom, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import { useCreateLink } from "@/api/links";
import { WithTooltip } from "@/components/WithTooltip";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Toggle } from "@/components/ui/toggle";
import { useWorkbench } from "@/features/workbench/store";
import { ContextMenu, LinkCopied, MeasureReadout, SectionPanel, SelectionPanel } from "@/features/workbench/viewport/ViewportPanels";
import { cn } from "@/lib/utils";

type Props = {
    mesh: MeshPayload | null;
    theme: Theme;
    display: DisplayOptions;
    overhangs: boolean;
    onToggleOverhangs: () => void;
    /** Changing this re-frames the camera (e.g. when switching projects). */
    frameKey: string;
    /** Re-frame when the model's size changes a lot. Off for slider previews, so the view holds still while dragging. */
    reframe?: boolean;
    /** What picks refer to: the project and version on screen. null turns picking off (e.g. while a slider preview is shown). */
    target: { projectId: string; seq: number } | null;
    /** A camera to apply once per key instead of framing, e.g. the view a link was made from. */
    camera?: { key: string; spec: CameraSpec } | null;
    /** Assembled, or one of the print plates. Switching is view-only. */
    layout: Layout;
    className?: string;
};

type Mode = "select" | "measure";
type Ctx = { renderer: THREE.WebGLRenderer; scene: PartScene; controls: OrbitControls; view: ViewName };

const VIEWS: { view: ViewName; label: string; icon: typeof Box }[] = [
    { view: "iso", label: "Iso", icon: Box },
    { view: "front", label: "Front", icon: Square },
    { view: "top", label: "Top", icon: PanelTop },
    { view: "right", label: "Right", icon: SquareDashedBottom },
];

const CLICK_SLOP = 4; // px of pointer travel that still counts as a click, not an orbit
const NO_REFS: EntityRef[] = [];
const NO_POINTS: Vec3[] = [];

export function Viewport({ mesh, theme, display, overhangs, onToggleOverhangs, frameKey, reframe = true, target, camera, layout, className }: Props) {
    const container = useRef<HTMLDivElement>(null);
    const ctx = useRef<Ctx | null>(null);
    const lastFrameKey = useRef<string | null>(null);
    const lastLayout = useRef<string | null>(null);
    const appliedCamera = useRef<string | null>(null);
    const cursor = useRef<Vec3 | null>(null);
    const setLayout = useWorkbench((s) => s.setLayout);
    const storedSelection = useWorkbench((s) => s.selection);
    const setStoredSelection = useWorkbench((s) => s.setSelection);
    const [mode, setMode] = useState<Mode>("select");
    // Measured points are positions in one model and layout, the section belongs to one model: both start fresh elsewhere.
    const layoutKey = JSON.stringify(layout);
    const [measure, setMeasure] = useState<{ key: string; points: Vec3[] }>({ key: "", points: [] });
    const [sectionState, setSectionState] = useState<{ key: string; section: Section | null }>({ key: "", section: null });
    const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
    const [copied, setCopied] = useState<{ text: string; label: string; ok: boolean; id: number } | null>(null);
    const createLink = useCreateLink();

    const measureKey = `${frameKey}|${layoutKey}`;
    const points = measure.key === measureKey ? measure.points : NO_POINTS;
    const setPoints = (update: (prev: Vec3[]) => Vec3[]) => setMeasure((m) => ({ key: measureKey, points: update(m.key === measureKey ? m.points : []) }));
    const section = sectionState.key === frameKey ? sectionState.section : null;
    const setSection = (s: Section | null) => setSectionState({ key: frameKey, section: s });
    const selection = target && storedSelection.seq === target.seq ? storedSelection.refs : NO_REFS;
    const changeSelection = (refs: EntityRef[]) => setStoredSelection(target?.seq ?? 0, refs);

    const bbox = mesh?.bbox ?? null;
    const merged = useMemo<DisplayOptions>(
        () => ({ ...display, section, selection, measure: mode === "measure" ? { points, cursor: null } : null }),
        [display, section, selection, mode, points],
    );

    const changeMode = (next: Mode) => {
        setMode(next);
        if (next === "select") {
            setPoints(() => []);
            cursor.current = null;
        }
        ctx.current?.scene.setHover(null);
    };

    /** Push display options to the scene, with the live measurement cursor (which changes without re-rendering React). */
    const pushDisplay = useEffectEvent(() => {
        const c = ctx.current;
        if (!c) return;
        c.scene.setDisplay(merged.measure ? { ...merged, measure: { ...merged.measure, cursor: cursor.current } } : merged);
    });

    async function copyLink() {
        const c = ctx.current;
        if (!c || !target) return void toast("Links point at a saved version. Release the slider first.");
        if (selection.length === 0) return void toast("Select a face, edge or vertex first (click it; shift-click adds more).");
        const request = createLink.mutateAsync({
            projectId: target.projectId,
            seq: target.seq,
            entities: selection,
            camera: c.scene.cameraSpec(c.controls.target),
        });
        // Start the clipboard write right away (it needs the key press or click); some browsers never settle it when denied.
        const written = writeClipboard(request.then((r) => r.text)).then(
            () => true,
            () => false,
        );
        try {
            const { link, text } = await request;
            const ok = await Promise.race([written, new Promise<boolean>((r) => setTimeout(() => r(false), 1500))]);
            setCopied({ text, label: link.label, ok, id: Date.now() });
        } catch (err) {
            toast.error(`Could not make a link: ${errorMessage(err)}`);
        }
    }

    // -- picking: clicks select (or place measurement points), hover previews, right-click opens the menu --------

    const pickAt = (c: Ctx, e: { clientX: number; clientY: number }, circleCenters: boolean) => {
        const rect = c.renderer.domElement.getBoundingClientRect();
        return c.scene.pick({ x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height, circleCenters });
    };

    const onHover = useEffectEvent((e: PointerEvent) => {
        const c = ctx.current;
        if (!c) return;
        const canvas = c.renderer.domElement;
        if (mode === "measure") {
            const hit = pickAt(c, e, true);
            cursor.current = hit ? hit.snap.toArray() : null;
            c.scene.setHover(hit?.type === "entity" && hit.ref.kind !== "face" ? hit.ref : null);
            pushDisplay();
            canvas.style.cursor = "crosshair";
            return;
        }
        const hit = target ? pickAt(c, e, false) : null;
        const ref = hit?.type === "entity" ? hit.ref : null;
        c.scene.setHover(ref);
        canvas.style.cursor = ref ? "pointer" : "";
    });

    const onClick = useEffectEvent((e: PointerEvent) => {
        const c = ctx.current;
        if (!c) return;
        if (e.button === 0 && mode === "measure") {
            const hit = pickAt(c, e, true);
            if (!hit) return;
            const p = hit.snap.toArray();
            setPoints((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
            return;
        }
        if (!target) return;
        const hit = pickAt(c, e, false);
        const ref = hit?.type === "entity" ? hit.ref : null;
        if (e.button === 0) {
            const additive = e.shiftKey || e.metaKey || e.ctrlKey;
            if (!ref) {
                if (!additive) changeSelection([]);
            } else if (additive) {
                changeSelection(selection.some((r) => same(r, ref)) ? selection.filter((r) => !same(r, ref)) : [...selection, ref]);
            } else changeSelection([ref]);
        } else if (e.button === 2) {
            if (ref && !selection.some((r) => same(r, ref))) changeSelection([ref]);
            const rect = container.current!.getBoundingClientRect();
            setMenu({ x: e.clientX - rect.left, y: e.clientY - rect.top });
        }
    });

    const onKey = useEffectEvent((e: KeyboardEvent) => {
        if (isTyping(e.target)) return;
        const mod = e.metaKey || e.ctrlKey;
        if (mod && e.key.toLowerCase() === "l") {
            e.preventDefault();
            void copyLink();
        } else if (e.key === "Escape") {
            setMenu(null);
            if (mode === "measure" && points.length) setPoints(() => []);
            else if (mode === "measure") changeMode("select");
            else if (selection.length) changeSelection([]);
        } else if (!mod && !e.altKey && e.key.toLowerCase() === "m") {
            changeMode(mode === "measure" ? "select" : "measure");
        }
    });

    const onPointerLeave = useEffectEvent(() => {
        ctx.current?.scene.setHover(null);
        if (cursor.current) {
            cursor.current = null;
            pushDisplay();
        }
    });

    useEffect(() => {
        const el = container.current!;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
        renderer.setClearColor(0x000000, 0);
        PartScene.configureRenderer(renderer);
        el.appendChild(renderer.domElement);
        const canvas = renderer.domElement;
        canvas.className = "block size-full outline-none";

        // The theme effect below sets the actual theme right after this one.
        const scene = new PartScene({ theme: "light" });
        const controls = new OrbitControls(scene.camera, canvas);
        controls.enableDamping = true;
        controls.dampingFactor = 0.12;
        controls.screenSpacePanning = true;
        controls.zoomToCursor = true;
        const c: Ctx = { renderer, scene, controls, view: "iso" };
        ctx.current = c;
        // Debug handle for poking at the scene from devtools.
        (window as unknown as { __infill?: Ctx }).__infill = c;

        const resize = () => {
            const { clientWidth: w, clientHeight: h } = el;
            if (!w || !h) return;
            renderer.setSize(w, h, false);
            scene.camera.aspect = w / h;
            scene.camera.updateProjectionMatrix();
        };
        const observer = new ResizeObserver(resize);
        observer.observe(el);
        resize();
        frameView(c, el, "iso");

        let raf = 0;
        const loop = () => {
            controls.update();
            // Keep selected edges and vertices a constant size on screen.
            const distance = scene.camera.position.distanceTo(controls.target);
            scene.setPixelScale((2 * distance * Math.tan(THREE.MathUtils.degToRad(scene.camera.fov) / 2)) / Math.max(1, el.clientHeight));
            scene.updateGuides();
            renderer.render(scene.scene, scene.camera);
            raf = requestAnimationFrame(loop);
        };
        loop();

        let down: { x: number; y: number } | null = null;
        let hoverFrame = 0;
        let lastMove: PointerEvent | null = null;
        const onMove = (e: PointerEvent) => {
            lastMove = e;
            if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP) {
                scene.setHover(null); // orbiting
                return;
            }
            if (!down && !hoverFrame) {
                hoverFrame = requestAnimationFrame(() => {
                    hoverFrame = 0;
                    if (lastMove) onHover(lastMove);
                });
            }
        };
        const onLeave = () => {
            lastMove = null;
            onPointerLeave();
        };
        const onDown = (e: PointerEvent) => {
            down = { x: e.clientX, y: e.clientY };
            setMenu(null);
        };
        const onUp = (e: PointerEvent) => {
            const start = down;
            down = null;
            if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) <= CLICK_SLOP) onClick(e);
        };
        const onContextMenu = (e: Event) => e.preventDefault();
        const onKeyDown = (e: KeyboardEvent) => onKey(e);
        canvas.addEventListener("pointermove", onMove);
        canvas.addEventListener("pointerleave", onLeave);
        canvas.addEventListener("pointerdown", onDown);
        canvas.addEventListener("pointerup", onUp);
        canvas.addEventListener("contextmenu", onContextMenu);
        window.addEventListener("keydown", onKeyDown);

        return () => {
            cancelAnimationFrame(raf);
            cancelAnimationFrame(hoverFrame);
            window.removeEventListener("keydown", onKeyDown);
            canvas.removeEventListener("pointermove", onMove);
            canvas.removeEventListener("pointerleave", onLeave);
            canvas.removeEventListener("pointerdown", onDown);
            canvas.removeEventListener("pointerup", onUp);
            canvas.removeEventListener("contextmenu", onContextMenu);
            observer.disconnect();
            controls.dispose();
            scene.dispose();
            renderer.dispose();
            canvas.remove();
            ctx.current = null;
        };
    }, []);

    useEffect(() => {
        ctx.current?.scene.setTheme(theme);
    }, [theme]);

    /** Show the model: from the link's camera once per link, re-framed for a new project or layout, held still otherwise. */
    const showModel = useEffectEvent(() => {
        const c = ctx.current;
        const el = container.current;
        if (!c || !el) return;
        const boundsChanged = c.scene.setModel(mesh, layout);
        const projectChanged = lastFrameKey.current !== frameKey;
        const layoutChanged = lastLayout.current !== null && lastLayout.current !== layoutKey;
        lastLayout.current = layoutKey;
        if (mesh && camera && appliedCamera.current !== camera.key) {
            appliedCamera.current = camera.key;
            lastFrameKey.current = frameKey;
            c.controls.target.copy(c.scene.applyCameraSpec(camera.spec, el.clientWidth / Math.max(1, el.clientHeight)));
            c.controls.update();
        } else if (mesh && (projectChanged || layoutChanged || (boundsChanged && reframe))) {
            frameView(c, el, c.view);
            lastFrameKey.current = frameKey;
        }
        pushDisplay();
    });

    useEffect(() => showModel(), [mesh, frameKey, camera?.key, layoutKey]);

    useEffect(() => pushDisplay(), [merged]);

    const frame = (view: ViewName) => {
        if (ctx.current && container.current) frameView(ctx.current, container.current, view);
    };

    function toggleSection() {
        if (section) return setSection(null);
        const z = bbox ? (bbox.min[2] + bbox.max[2]) / 2 : 5;
        setSection({ axis: "z", offset: round(z), flip: false });
    }

    // shadcn controls on a translucent surface, so the model shows through behind them.
    const surface = "border bg-card/80 shadow-sm backdrop-blur";
    const plates = mesh ? (mesh.plates?.length ? mesh.plates : [{ index: 1, material: "" }]) : [];
    const materials = new Set(plates.map((p) => p.material));
    return (
        <div className={cn("relative overflow-clip", className)}>
            <div ref={container} className="absolute inset-0" />

            {mesh && (
                <div className="absolute top-3 left-3 flex flex-col items-start gap-1.5">
                    <Tabs
                        value={layout.kind === "assembled" ? "assembled" : "plates"}
                        onValueChange={(v) =>
                            v === "assembled" ? setLayout({ kind: "assembled" }) : layout.kind !== "plate" && setLayout({ kind: "plate", index: 1 })
                        }
                    >
                        <TabsList aria-label="Layout" size="sm" variant="inverse">
                            <WithTooltip label="The parts where they go in the finished object" side="bottom">
                                <TabsTrigger value="assembled">
                                    <Boxes className="size-3.5" />
                                    Assembled
                                </TabsTrigger>
                            </WithTooltip>
                            <WithTooltip label="Every printed copy in its print orientation, laid out on the build plate" side="bottom">
                                <TabsTrigger value="plates">
                                    <LayoutGrid className="size-3.5" />
                                    Plates{plates.length > 1 ? ` (${plates.length})` : ""}
                                </TabsTrigger>
                            </WithTooltip>
                        </TabsList>
                    </Tabs>
                    {layout.kind === "plate" && plates.length > 1 && (
                        <Tabs value={String(layout.index)} onValueChange={(v) => setLayout({ kind: "plate", index: Number(v) })}>
                            <TabsList aria-label="Plate" size="sm" variant="inverse">
                                {plates.map((p) => (
                                    <TabsTrigger key={p.index} value={String(p.index)}>
                                        Plate {p.index}
                                        {materials.size > 1 && p.material ? <span className="text-muted-foreground">· {p.material}</span> : null}
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </Tabs>
                    )}
                </div>
            )}

            {section && bbox && <SectionPanel section={section} bbox={bbox} onChange={setSection} className="absolute bottom-14 left-3" />}

            <div role="toolbar" aria-label="View" className={cn("absolute bottom-3 left-3 flex items-center gap-0.5 rounded-lg p-0.5", surface)}>
                {VIEWS.map(({ view, label, icon: Icon }) => (
                    <Button key={view} variant="ghost" size="xs" onClick={() => frame(view)} className="text-muted-foreground">
                        <Icon />
                        {label}
                    </Button>
                ))}
                <Separator orientation="vertical" className="mx-0.5 data-[orientation=vertical]:h-4" />
                <WithTooltip label="Measure point to point. Snaps to vertices and hole centers." shortcut="M">
                    <Toggle
                        size="sm"
                        className="h-6 min-w-0 gap-1 px-2 text-xs text-muted-foreground"
                        pressed={mode === "measure"}
                        onPressedChange={(on) => changeMode(on ? "measure" : "select")}
                    >
                        <Ruler />
                        Measure
                    </Toggle>
                </WithTooltip>
                <WithTooltip label="Cut the model with a section plane">
                    <Toggle
                        size="sm"
                        className="h-6 min-w-0 gap-1 px-2 text-xs text-muted-foreground"
                        pressed={Boolean(section)}
                        onPressedChange={toggleSection}
                    >
                        <Scissors />
                        Section
                    </Toggle>
                </WithTooltip>
                <WithTooltip label="Show overhangs that need support">
                    <Toggle
                        size="sm"
                        className="h-6 min-w-0 gap-1 px-2 text-xs text-muted-foreground data-pressed:bg-destructive/12 data-pressed:text-destructive"
                        pressed={overhangs}
                        onPressedChange={onToggleOverhangs}
                    >
                        <TriangleAlert />
                        Overhangs
                    </Toggle>
                </WithTooltip>
                <Separator orientation="vertical" className="mx-0.5 data-[orientation=vertical]:h-4" />
                <WithTooltip label="Fit to model">
                    <Button
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => frame(ctx.current?.view ?? "iso")}
                        aria-label="Fit to model"
                        className="text-muted-foreground"
                    >
                        <Maximize />
                    </Button>
                </WithTooltip>
            </div>

            <div className="absolute right-3 bottom-14 flex max-w-[calc(100%-1.5rem)] flex-col items-end gap-2">
                {copied && <LinkCopied key={copied.id} {...copied} onClose={() => setCopied(null)} />}
                {mode === "measure" && <MeasureReadout points={points} onClear={() => setPoints(() => [])} onClose={() => changeMode("select")} />}
                {mode === "select" && target && selection.length > 0 && (
                    <SelectionPanel target={target} selection={selection} onCopyLink={() => void copyLink()} onClear={() => changeSelection([])} />
                )}
            </div>

            {menu && (
                <ContextMenu
                    x={menu.x}
                    y={menu.y}
                    canCopy={Boolean(target) && selection.length > 0}
                    hasSelection={selection.length > 0}
                    onCopyLink={() => void copyLink()}
                    onClearSelection={() => changeSelection([])}
                    onMeasure={() => changeMode("measure")}
                    onClose={() => setMenu(null)}
                />
            )}
        </div>
    );
}

/** Point the camera at the model from one of the standard views. */
function frameView(c: Ctx, el: HTMLElement, view: ViewName): void {
    c.view = view;
    const t = c.scene.frame(view, el.clientWidth / Math.max(1, el.clientHeight));
    c.controls.target.copy(t);
    c.controls.update();
}

function same(a: EntityRef, b: EntityRef): boolean {
    return a.part === b.part && a.instance === b.instance && a.kind === b.kind && a.id === b.id;
}

function round(n: number): number {
    return Math.round(n * 10) / 10;
}

/** Keyboard shortcuts stay out of text fields and the code editor. */
function isTyping(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || Boolean(target.closest(".monaco-editor"));
}

/**
 * Write text that is still being fetched to the clipboard. ClipboardItem with a promise keeps the user
 * gesture alive in Safari; elsewhere fall back to writeText once the text is there.
 */
async function writeClipboard(text: Promise<string>): Promise<void> {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
            await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
            return;
        } catch {
            // fall through
        }
    }
    await navigator.clipboard.writeText(await text);
}
