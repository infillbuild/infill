import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { CameraSpec, EntityRef, Layout, MeshPayload } from "@partsmith/schemas";
import { PartScene, type DisplayOptions, type Section, type Theme, type Vec3, type ViewName } from "@partsmith/scene";
import { Box, Boxes, LayoutGrid, Maximize, PanelTop, Ruler, Scissors, Square, SquareDashedBottom, TriangleAlert } from "lucide-react";
import { ContextMenu, LinkCopied, MeasureReadout, SectionPanel, SelectionPanel, Toast } from "@/components/ViewportPanels";
import { api } from "@/lib/api";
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
  selection: EntityRef[];
  onSelectionChange: (refs: EntityRef[]) => void;
  /** A camera to apply once per key instead of framing, e.g. the view a link was made from. */
  camera?: { key: string; spec: CameraSpec } | null;
  /** Assembled, or one of the print plates. Switching is view-only. */
  layout: Layout;
  onLayoutChange: (layout: Layout) => void;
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

export function Viewport({
  mesh,
  theme,
  display,
  overhangs,
  onToggleOverhangs,
  frameKey,
  reframe = true,
  target,
  selection,
  onSelectionChange,
  camera,
  layout,
  onLayoutChange,
  className,
}: Props) {
  const container = useRef<HTMLDivElement>(null);
  const ctx = useRef<Ctx | null>(null);
  const lastFrameKey = useRef<string | null>(null);
  const lastLayout = useRef<string | null>(null);
  const appliedCamera = useRef<string | null>(null);
  const cameraSpec = useRef(camera?.spec);
  cameraSpec.current = camera?.spec;
  const [mode, setMode] = useState<Mode>("select");
  const [section, setSection] = useState<Section | null>(null);
  const [points, setPoints] = useState<Vec3[]>([]);
  const cursor = useRef<Vec3 | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [toast, setToast] = useState<{ text: string; id: number } | null>(null);
  const [copied, setCopied] = useState<{ text: string; label: string; ok: boolean; id: number } | null>(null);

  const bbox = mesh?.bbox ?? null;
  const merged = useMemo<DisplayOptions>(
    () => ({ ...display, section, selection: target ? selection : [], measure: mode === "measure" ? { points, cursor: null } : null }),
    [display, section, target, selection, mode, points],
  );

  // Event handlers are attached once; they read current props and state through this ref.
  const latest = useRef({ mode, points, target, selection, onSelectionChange, merged });
  latest.current = { mode, points, target, selection, onSelectionChange, merged };

  const showToast = (text: string) => setToast({ text, id: Date.now() });

  /** Push display options to the scene, with the live measurement cursor (which changes without re-rendering React). */
  const pushDisplay = () => {
    const c = ctx.current;
    if (!c) return;
    const d = latest.current.merged;
    c.scene.setDisplay(d.measure ? { ...d, measure: { ...d.measure, cursor: cursor.current } } : d);
  };

  async function copyLink() {
    const c = ctx.current;
    const { target: t, selection: sel } = latest.current;
    if (!c || !t) return showToast("Links point at a saved version. Release the slider first.");
    if (sel.length === 0) return showToast("Select a face, edge or vertex first (click it; shift-click adds more).");
    const request = api.createLink(t.projectId, t.seq, sel, c.scene.cameraSpec(c.controls.target));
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
      showToast(`Could not make a link: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const copyRef = useRef(copyLink);
  copyRef.current = copyLink;

  useEffect(() => {
    const el = container.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    PartScene.configureRenderer(renderer);
    el.appendChild(renderer.domElement);
    const canvas = renderer.domElement;
    canvas.className = "block size-full outline-none";

    const scene = new PartScene({ theme });
    const controls = new OrbitControls(scene.camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    ctx.current = { renderer, scene, controls, view: "iso" };
    // Debug handle for poking at the scene from devtools.
    (window as unknown as { __partsmith?: Ctx }).__partsmith = ctx.current;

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
    frame("iso");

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

    // -- picking: clicks select (or place measurement points), hover previews, right-click opens the menu --
    const pickAt = (e: { clientX: number; clientY: number }, measure: boolean) => {
      const rect = canvas.getBoundingClientRect();
      return scene.pick({ x: e.clientX - rect.left, y: e.clientY - rect.top, width: rect.width, height: rect.height, circleCenters: measure });
    };
    let down: { x: number; y: number; button: number } | null = null;
    let hoverFrame = 0;
    let lastMove: PointerEvent | null = null;

    const hover = () => {
      hoverFrame = 0;
      const e = lastMove;
      if (!e) return;
      const { mode: m, target: t } = latest.current;
      if (m === "measure") {
        const hit = pickAt(e, true);
        cursor.current = hit ? (hit.snap.toArray() as Vec3) : null;
        scene.setHover(hit?.type === "entity" && hit.ref.kind !== "face" ? hit.ref : null);
        pushDisplay();
        canvas.style.cursor = "crosshair";
        return;
      }
      const hit = t ? pickAt(e, false) : null;
      const ref = hit?.type === "entity" ? hit.ref : null;
      scene.setHover(ref);
      canvas.style.cursor = ref ? "pointer" : "";
    };
    const onMove = (e: PointerEvent) => {
      lastMove = e;
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP) {
        scene.setHover(null); // orbiting
        return;
      }
      if (!down && !hoverFrame) hoverFrame = requestAnimationFrame(hover);
    };
    const onLeave = () => {
      lastMove = null;
      scene.setHover(null);
      if (cursor.current) {
        cursor.current = null;
        pushDisplay();
      }
    };
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY, button: e.button };
      setMenu(null);
    };
    const onUp = (e: PointerEvent) => {
      const start = down;
      down = null;
      if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_SLOP) return;
      const { mode: m, target: t, selection: sel, onSelectionChange: change } = latest.current;
      if (e.button === 0 && m === "measure") {
        const hit = pickAt(e, true);
        if (!hit) return;
        const p = hit.snap.toArray() as Vec3;
        setPoints((prev) => (prev.length >= 2 ? [p] : [...prev, p]));
        return;
      }
      if (!t) return;
      const hit = pickAt(e, false);
      const ref = hit?.type === "entity" ? hit.ref : null;
      if (e.button === 0) {
        const additive = e.shiftKey || e.metaKey || e.ctrlKey;
        if (!ref) {
          if (!additive) change([]);
        } else if (additive) {
          change(sel.some((r) => same(r, ref)) ? sel.filter((r) => !same(r, ref)) : [...sel, ref]);
        } else change([ref]);
      } else if (e.button === 2) {
        if (ref && !sel.some((r) => same(r, ref))) change([ref]);
        const rect = el.getBoundingClientRect();
        setMenu({ x: e.clientX - rect.left, y: e.clientY - rect.top });
      }
    };
    const onContextMenu = (e: Event) => e.preventDefault();
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("contextmenu", onContextMenu);

    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "l") {
        e.preventDefault();
        void copyRef.current();
      } else if (e.key === "Escape") {
        const { mode: m, points: pts, selection: sel, onSelectionChange: change } = latest.current;
        setMenu(null);
        if (m === "measure" && pts.length) setPoints([]);
        else if (m === "measure") setMode("select");
        else if (sel.length) change([]);
      } else if (!mod && !e.altKey && e.key.toLowerCase() === "m") {
        setMode((m) => (m === "measure" ? "select" : "measure"));
      }
    };
    window.addEventListener("keydown", onKey);

    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(hoverFrame);
      window.removeEventListener("keydown", onKey);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    ctx.current?.scene.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    const boundsChanged = c.scene.setModel(mesh, layout);
    const projectChanged = lastFrameKey.current !== frameKey;
    const layoutKey = JSON.stringify(layout);
    const layoutChanged = lastLayout.current !== null && lastLayout.current !== layoutKey;
    lastLayout.current = layoutKey;
    if (mesh && cameraSpec.current && camera?.key && appliedCamera.current !== camera.key) {
      // The view a link was made from.
      appliedCamera.current = camera.key;
      lastFrameKey.current = frameKey;
      const el = container.current!;
      c.controls.target.copy(c.scene.applyCameraSpec(cameraSpec.current, el.clientWidth / Math.max(1, el.clientHeight)));
      c.controls.update();
    } else if (mesh && (projectChanged || layoutChanged || (boundsChanged && reframe))) {
      frame(c.view);
      lastFrameKey.current = frameKey;
    }
    pushDisplay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mesh, frameKey, camera?.key, layout]);

  // Measured points are positions in one layout; they mean nothing in the other.
  useEffect(() => {
    setPoints([]);
  }, [layout]);

  useEffect(() => {
    pushDisplay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [merged]);

  // Measurements and the section belong to one model; start fresh in another project.
  useEffect(() => {
    setPoints([]);
    setSection(null);
  }, [frameKey]);

  useEffect(() => {
    if (mode === "select") {
      setPoints([]);
      cursor.current = null;
    }
    ctx.current?.scene.setHover(null);
  }, [mode]);

  function frame(view: ViewName) {
    const c = ctx.current;
    const el = container.current;
    if (!c || !el) return;
    c.view = view;
    const t = c.scene.frame(view, el.clientWidth / Math.max(1, el.clientHeight));
    c.controls.target.copy(t);
    c.controls.update();
  }

  function toggleSection() {
    if (section) return setSection(null);
    const z = bbox ? (bbox.min[2] + bbox.max[2]) / 2 : 5;
    setSection({ axis: "z", offset: round(z), flip: false });
  }

  const tool = "flex h-7 cursor-default items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted";
  const idle = "text-muted-foreground hover:text-foreground";
  const active = "bg-accent/12 text-accent";
  const plates = mesh ? (mesh.plates?.length ? mesh.plates : [{ index: 1, material: "" }]) : [];
  const materials = new Set(plates.map((p) => p.material));
  return (
    <div className={cn("relative overflow-clip", className)}>
      <div ref={container} className="absolute inset-0" />

      {mesh && (
        <div className="absolute top-3 left-3 flex flex-col items-start gap-1.5">
          <div className="flex items-center gap-0.5 rounded-lg border bg-card/80 p-0.5 shadow-sm backdrop-blur" role="tablist" aria-label="Layout">
            <button
              role="tab"
              aria-selected={layout.kind === "assembled"}
              onClick={() => onLayoutChange({ kind: "assembled" })}
              title="The parts where they go in the finished object"
              className={cn(tool, layout.kind === "assembled" ? active : idle)}
            >
              <Boxes className="size-3.5" />
              Assembled
            </button>
            <button
              role="tab"
              aria-selected={layout.kind === "plate"}
              onClick={() => layout.kind !== "plate" && onLayoutChange({ kind: "plate", index: 1 })}
              title="Every printed copy in its print orientation, laid out on the build plate"
              className={cn(tool, layout.kind === "plate" ? active : idle)}
            >
              <LayoutGrid className="size-3.5" />
              Plates{plates.length > 1 ? ` (${plates.length})` : ""}
            </button>
          </div>
          {layout.kind === "plate" && plates.length > 1 && (
            <div className="flex items-center gap-0.5 rounded-lg border bg-card/80 p-0.5 shadow-sm backdrop-blur" role="tablist" aria-label="Plate">
              {plates.map((p) => (
                <button
                  key={p.index}
                  role="tab"
                  aria-selected={layout.index === p.index}
                  onClick={() => onLayoutChange({ kind: "plate", index: p.index })}
                  className={cn(tool, layout.index === p.index ? active : idle)}
                >
                  Plate {p.index}
                  {materials.size > 1 && p.material ? <span className="text-muted-foreground">· {p.material}</span> : null}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {section && bbox && <SectionPanel section={section} bbox={bbox} onChange={setSection} className="absolute bottom-14 left-3" />}

      <div className="absolute bottom-3 left-3 flex items-center gap-0.5 rounded-lg border bg-card/80 p-0.5 shadow-sm backdrop-blur">
        {VIEWS.map(({ view, label, icon: Icon }) => (
          <button key={view} onClick={() => frame(view)} title={`${label} view`} className={cn(tool, idle)}>
            <Icon className="size-3.5" />
            {label}
          </button>
        ))}
        <div className="mx-0.5 h-4 w-px bg-border" />
        <button
          onClick={() => setMode((m) => (m === "measure" ? "select" : "measure"))}
          title="Measure point to point (M). Snaps to vertices and hole centers."
          aria-pressed={mode === "measure"}
          className={cn(tool, mode === "measure" ? "bg-accent/12 text-accent" : idle)}
        >
          <Ruler className="size-3.5" />
          Measure
        </button>
        <button
          onClick={toggleSection}
          title="Section plane"
          aria-pressed={Boolean(section)}
          className={cn(tool, section ? "bg-accent/12 text-accent" : idle)}
        >
          <Scissors className="size-3.5" />
          Section
        </button>
        <button
          onClick={onToggleOverhangs}
          title="Show overhangs that need support"
          aria-pressed={overhangs}
          className={cn(tool, overhangs ? "bg-destructive/12 text-destructive" : idle)}
        >
          <TriangleAlert className="size-3.5" />
          Overhangs
        </button>
        <div className="mx-0.5 h-4 w-px bg-border" />
        <button
          onClick={() => frame(ctx.current?.view ?? "iso")}
          title="Fit to model"
          className="flex size-7 cursor-default items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <Maximize className="size-3.5" />
        </button>
      </div>

      <div className="absolute right-3 bottom-14 flex max-w-[calc(100%-1.5rem)] flex-col items-end gap-2">
        {copied && <LinkCopied key={copied.id} {...copied} onClose={() => setCopied(null)} />}
        {mode === "measure" && <MeasureReadout points={points} onClear={() => setPoints([])} onClose={() => setMode("select")} />}
        {mode === "select" && target && selection.length > 0 && (
          <SelectionPanel target={target} selection={selection} onCopyLink={() => void copyLink()} onClear={() => onSelectionChange([])} />
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          canCopy={Boolean(target) && selection.length > 0}
          hasSelection={selection.length > 0}
          onCopyLink={() => void copyLink()}
          onClearSelection={() => onSelectionChange([])}
          onMeasure={() => setMode("measure")}
          onClose={() => setMenu(null)}
        />
      )}
      {toast && <Toast key={toast.id} text={toast.text} onDone={() => setToast(null)} />}
    </div>
  );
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
