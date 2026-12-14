import type { Review } from "../Comparison";
import { useEffect, useEffectEvent, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { CameraSpec, EntityRef, Layout, MeshPayload } from "@infill/schemas";
import { PartScene, type DisplayOptions, type Theme, type Vec3, type ViewName } from "@infill/scene";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import { linkText, useCreateLink } from "@/api/links";
import { useWorkbench, useWorkbenchStoreApi, type Tool } from "@/features/workbench/store";
import { ContextMenu, LinkCopied, MeasureReadout, SectionPanel, SelectionPanel } from "@/features/workbench/viewport/ViewportPanels";
import { cn } from "@/lib/utils";

/** What the editor's controls outside the canvas (tool bar, gizmo, inspector) can ask of the stage. */
export type ViewportApi = {
    /** A named view, any direction (the camera's position relative to the target), or none to fit from the current one. */
    frame: (view?: ViewName | THREE.Vector3) => void;

    toggleSection: () => void;
    copyLink: () => void;
};

type Props = {
    review?: Review;
    onCloseComparison: () => void;
    mesh: MeshPayload | null;
    theme: Theme;
    display: DisplayOptions;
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
    /** Show the picked entities in a card on the stage (when the inspector, which normally shows them, is hidden). */
    selectionCard: boolean;
    /** Called when the camera turns, with its orientation (for the view gizmo). */
    onCamera?: (orientation: THREE.Quaternion) => void;
    ref?: Ref<ViewportApi>;
    className?: string;
};

type Ctx = { renderer: THREE.WebGLRenderer; scene: PartScene; controls: OrbitControls; view: ViewName | THREE.Vector3 };

const CLICK_SLOP = 4; // px of pointer travel that still counts as a click, not an orbit
const NO_REFS: EntityRef[] = [];
const NO_POINTS: Vec3[] = [];

export function Viewport({
    review,
    onCloseComparison,
    mesh,
    theme,
    display,
    frameKey,
    reframe = true,
    target,
    camera,
    layout,
    selectionCard,
    onCamera,
    ref,
    className,
}: Props) {
    const container = useRef<HTMLDivElement>(null);
    const ctx = useRef<Ctx | null>(null);
    const lastFrameKey = useRef<string | null>(null);
    const lastLayout = useRef<string | null>(null);
    const appliedCamera = useRef<string | null>(null);
    const cursor = useRef<Vec3 | null>(null);
    const store = useWorkbenchStoreApi();
    const storedSelection = useWorkbench((s) => s.selection);
    const setStoredSelection = useWorkbench((s) => s.setSelection);
    const mode = useWorkbench((s) => review?.tool ?? s.tool);
    const section = useWorkbench((s) => (review ? review.section : s.section));
    const setSection = useWorkbench((s) => review?.setSection ?? s.setSection);
    // Measured points are positions in one model and layout: they start fresh in another.
    const layoutKey = JSON.stringify(layout);
    const [measure, setMeasure] = useState<{ key: string; points: Vec3[] }>({ key: "", points: [] });
    const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
    const [copied, setCopied] = useState<{ text: string; label: string; ok: boolean; id: number } | null>(null);
    const createLink = useCreateLink();

    const measureKey = `${frameKey}|${layoutKey}|${review?.key ?? ""}|${review?.mode ?? ""}`;
    const points = measure.key === measureKey ? measure.points : NO_POINTS;
    const setPoints = (update: (prev: Vec3[]) => Vec3[]) => setMeasure((m) => ({ key: measureKey, points: update(m.key === measureKey ? m.points : []) }));
    const selection = target && storedSelection.seq === target.seq ? storedSelection.refs : NO_REFS;
    const changeSelection = (refs: EntityRef[]) => setStoredSelection(target?.seq ?? 0, refs);

    const bbox = mesh?.bbox ?? null;
    const merged = useMemo<DisplayOptions>(
        () => ({ ...display, section, selection, measure: mode === "measure" ? { points, cursor: null } : null }),
        [display, section, selection, mode, points],
    );

    const changeMode = (next: Tool) => (review ? review.changeTool(next) : store.getState().setTool(next));

    // Leaving the measure tool (from anywhere: the tool bar, a key, the readout) drops its points.
    const [lastMode, setLastMode] = useState(mode);
    if (lastMode !== mode) {
        setLastMode(mode);
        if (mode === "select") setMeasure({ key: "", points: [] });
    }
    useEffect(() => {
        if (mode === "select") cursor.current = null;
        ctx.current?.scene.setHover(null);
    }, [mode]);

    const reportCamera = useEffectEvent((q: THREE.Quaternion) => onCamera?.(q));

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
        const written = writeClipboard(request.then(linkText)).then(
            () => true,
            () => false,
        );
        try {
            const link = await request;
            const ok = await Promise.race([written, new Promise<boolean>((r) => setTimeout(() => r(false), 1500))]);
            setCopied({ text: linkText(link), label: link.label, ok, id: Date.now() });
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
        const hit = target || review ? pickAt(c, e, false) : null;
        const hovered = hit?.type === "entity" ? hit.ref : null;
        c.scene.setHover(review ? null : hovered);
        canvas.style.cursor = hovered ? "pointer" : "";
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
        if (review) {
            if (e.button === 0) {
                const hit = pickAt(c, e, false);
                const name = hit?.type === "entity" ? display.comparison?.layers[hit.ref.part]?.name : null;
                review.select(name === review.focus ? null : (name ?? null));
            }
            return;
        }
        if (!target) return;
        const hit = pickAt(c, e, false);
        const picked = hit?.type === "entity" ? hit.ref : null;
        if (e.button === 0) {
            const additive = e.shiftKey || e.metaKey || e.ctrlKey;
            if (!picked) {
                if (!additive) changeSelection([]);
            } else if (additive) {
                changeSelection(selection.some((r) => same(r, picked)) ? selection.filter((r) => !same(r, picked)) : [...selection, picked]);
            } else changeSelection([picked]);
        } else if (e.button === 2) {
            if (picked && !selection.some((r) => same(r, picked))) changeSelection([picked]);
            const rect = container.current!.getBoundingClientRect();
            setMenu({ x: e.clientX - rect.left, y: e.clientY - rect.top });
        }
    });

    const onKey = useEffectEvent((e: KeyboardEvent) => {
        if (e.defaultPrevented) return;
        if (isTyping(e.target)) return;
        const mod = e.metaKey || e.ctrlKey;
        if (!review && mod && e.key.toLowerCase() === "l") {
            e.preventDefault();
            void copyLink();
        } else if (mod && e.key.toLowerCase() === "e") {
            e.preventDefault();
            const s = store.getState();
            s.setCodeOpen(!s.codeOpen);
        } else if (mod && e.key === "\\") {
            e.preventDefault();
            const s = store.getState();
            s.setPanelsHidden(!s.panelsHidden);
        } else if (e.key === "Escape") {
            setMenu(null);
            const { selectedPart, setSelectedPart } = store.getState();
            if (mode === "measure" && points.length) setPoints(() => []);
            else if (mode === "measure") changeMode("select");
            else if (review) onCloseComparison();
            else if (selection.length) changeSelection([]);
            else if (selectedPart) setSelectedPart(null);
        } else if (!mod && !e.altKey && !e.shiftKey) {
            const key = e.key.toLowerCase();
            if (key === "m") changeMode(mode === "measure" ? "select" : "measure");
            else if (key === "v") changeMode("select");
            else if (key === "s") toggleSection();
            else if (!review && key === "o") store.getState().setOverhangs(!store.getState().overhangs);
            else if (key === "f") frame();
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

        let width = 0;
        let height = 0;
        const resize = () => {
            const { clientWidth: w, clientHeight: h } = el;
            if (!w || !h || (w === width && h === height)) return;
            const aspect = height ? width / height : 0;
            width = w;
            height = h;
            renderer.setSize(w, h, false);
            // Preserve framing when the limiting dimension changes.
            const next = w / h;
            if (aspect > 0 && Math.min(1, aspect) !== Math.min(1, next)) {
                scene.camera.position
                    .sub(controls.target)
                    .multiplyScalar(Math.min(1, aspect) / Math.min(1, next))
                    .add(controls.target);
            }
            scene.camera.aspect = next;
            scene.camera.updateProjectionMatrix();
        };
        frameView(c, el, "iso");

        let raf = 0;
        const orientation = new THREE.Quaternion(0, 0, 0, 0);
        const loop = () => {
            // setSize clears the drawing buffer. Resize here so we redraw before paint.
            resize();
            controls.update();
            // Keep selected edges and vertices a constant size on screen.
            const distance = scene.camera.position.distanceTo(controls.target);
            scene.setPixelScale((2 * distance * Math.tan(THREE.MathUtils.degToRad(scene.camera.fov) / 2)) / Math.max(1, height));
            scene.updateGuides();
            renderer.render(scene.scene, scene.camera);
            if (!orientation.equals(scene.camera.quaternion)) {
                orientation.copy(scene.camera.quaternion);
                reportCamera(orientation.clone());
            }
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
    const returnCamera = useRef<CameraSpec | null>(null);
    const wasComparing = useRef(false);
    const showModel = useEffectEvent(() => {
        const c = ctx.current;
        const el = container.current;
        if (!c || !el) return;
        if (review && !wasComparing.current && lastFrameKey.current) returnCamera.current = c.scene.cameraSpec(c.controls.target);
        wasComparing.current = !!review;
        const boundsChanged = c.scene.setModel(mesh, layout, merged);
        const projectChanged = lastFrameKey.current !== frameKey;
        const layoutChanged = lastLayout.current !== null && lastLayout.current !== layoutKey;
        lastLayout.current = layoutKey;
        if (mesh && !review && returnCamera.current) {
            c.controls.target.copy(c.scene.applyCameraSpec(returnCamera.current, el.clientWidth / Math.max(1, el.clientHeight)));
            c.controls.update();
            returnCamera.current = null;
            lastFrameKey.current = frameKey;
        } else if (mesh && camera && appliedCamera.current !== camera.key) {
            appliedCamera.current = camera.key;
            lastFrameKey.current = frameKey;
            c.controls.target.copy(c.scene.applyCameraSpec(camera.spec, el.clientWidth / Math.max(1, el.clientHeight)));
            c.controls.update();
        } else if (mesh && (projectChanged || layoutChanged || (boundsChanged && reframe))) {
            frameView(c, el, review && lastFrameKey.current ? c.scene.camera.position.clone().sub(c.controls.target) : c.view);
            lastFrameKey.current = frameKey;
        }
    });

    useEffect(() => showModel(), [mesh, frameKey, camera?.key, layoutKey]);

    useEffect(() => pushDisplay(), [merged]);

    /** Frame the model from a view, or (fit) from the direction the camera looks now: only zoom and center change. */
    const frame = (view?: ViewName | THREE.Vector3) => {
        const c = ctx.current;
        if (c && container.current) frameView(c, container.current, view ?? c.scene.camera.position.clone().sub(c.controls.target));
    };

    const focus = review?.focus ?? null;
    const previousFocus = useRef<string | null>(null);
    const frameFocus = useEffectEvent(() => frame());
    useEffect(() => {
        if (display.comparison && focus !== previousFocus.current) frameFocus();
        previousFocus.current = focus;
    }, [focus, display.comparison]);
    useEffect(() => {
        cursor.current = null;
        ctx.current?.scene.setHover(null);
    }, [measureKey]);

    function toggleSection() {
        if (section) return setSection(null);
        const z = bbox ? (bbox.min[2] + bbox.max[2]) / 2 : 5;
        setSection({ axis: "z", offset: round(z), flip: false });
    }

    useImperativeHandle(ref, () => ({
        frame,
        toggleSection,
        copyLink: () => void copyLink(),
    }));

    return (
        <div className={cn("relative overflow-clip", className)}>
            <div
                ref={container}
                className="absolute inset-0 focus-visible:outline-none"
                role={review ? "region" : undefined}
                aria-label={review ? "Comparison viewport" : undefined}
                tabIndex={review ? 0 : undefined}
                onPointerDown={(e) => {
                    if (review) e.currentTarget.focus({ preventScroll: true });
                }}
                onKeyDown={(e) => {
                    if (review && mode === "select" && e.code === "Space") {
                        e.preventDefault();
                        review.setPeek(true);
                    }
                }}
                onKeyUp={(e) => {
                    if (e.code === "Space") review?.setPeek(false);
                }}
                onBlur={() => review?.setPeek(false)}
            />

            {section && bbox && (
                <SectionPanel
                    section={section}
                    bbox={bbox}
                    onChange={setSection}
                    className="absolute bottom-16 left-1/2 max-w-[calc(100%-1rem)] -translate-x-1/2"
                />
            )}

            <div className="pointer-events-none absolute top-15 right-3 flex max-w-[calc(100%-1.5rem)] flex-col items-end gap-2 *:pointer-events-auto">
                {copied && <LinkCopied key={copied.id} {...copied} onClose={() => setCopied(null)} />}
                {mode === "measure" && (
                    <MeasureReadout
                        version={review ? (review.mode === "before" ? review.pair.from : review.pair.to) : undefined}
                        points={points}
                        onClear={() => setPoints(() => [])}
                        onClose={() => changeMode("select")}
                    />
                )}
                {selectionCard && mode === "select" && target && selection.length > 0 && (
                    <SelectionPanel target={target} selection={selection} onCopyLink={() => void copyLink()} onClear={() => changeSelection([])} />
                )}
            </div>

            {!review && menu && (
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

/** Point the camera at the model from one of the standard views, or from a direction. */
function frameView(c: Ctx, el: HTMLElement, view: ViewName | THREE.Vector3): void {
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
