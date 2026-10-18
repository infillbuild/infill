import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { MeshPayload } from "@partsmith/schemas";
import { PartScene, type DisplayOptions, type Theme, type ViewName } from "@partsmith/scene";
import { Box, Maximize, PanelTop, Square, SquareDashedBottom, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

type Props = {
  mesh: MeshPayload | null;
  theme: Theme;
  display: DisplayOptions;
  overhangs: boolean;
  onToggleOverhangs: () => void;
  /** Changing this re-frames the camera (e.g. when switching projects). */
  frameKey: string;
  className?: string;
};

type Ctx = { renderer: THREE.WebGLRenderer; scene: PartScene; controls: OrbitControls; view: ViewName };

const VIEWS: { view: ViewName; label: string; icon: typeof Box }[] = [
  { view: "iso", label: "Iso", icon: Box },
  { view: "front", label: "Front", icon: Square },
  { view: "top", label: "Top", icon: PanelTop },
  { view: "right", label: "Right", icon: SquareDashedBottom },
];

export function Viewport({ mesh, theme, display, overhangs, onToggleOverhangs, frameKey, className }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const ctx = useRef<Ctx | null>(null);
  const lastFrameKey = useRef<string | null>(null);

  useEffect(() => {
    const el = container.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    PartScene.configureRenderer(renderer);
    el.appendChild(renderer.domElement);
    renderer.domElement.className = "block size-full outline-none";

    const scene = new PartScene({ theme });
    const controls = new OrbitControls(scene.camera, renderer.domElement);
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
      renderer.render(scene.scene, scene.camera);
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      controls.dispose();
      scene.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      ctx.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    ctx.current?.scene.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    ctx.current?.scene.setDisplay(display);
  }, [display, mesh]);

  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    const boundsChanged = c.scene.setModel(mesh);
    const projectChanged = lastFrameKey.current !== frameKey;
    if (mesh && (projectChanged || boundsChanged)) {
      frame(c.view);
      lastFrameKey.current = frameKey;
    }
  }, [mesh, frameKey]);

  function frame(view: ViewName) {
    const c = ctx.current;
    const el = container.current;
    if (!c || !el) return;
    c.view = view;
    const target = c.scene.frame(view, el.clientWidth / Math.max(1, el.clientHeight));
    c.controls.target.copy(target);
    c.controls.update();
  }

  return (
    <div className={cn("relative overflow-hidden", className)}>
      <div ref={container} className="absolute inset-0" />
      <div className="absolute bottom-3 left-3 flex items-center gap-0.5 rounded-lg border bg-card/80 p-0.5 shadow-sm backdrop-blur">
        {VIEWS.map(({ view, label, icon: Icon }) => (
          <button
            key={view}
            onClick={() => frame(view)}
            title={`${label} view`}
            className="flex h-7 cursor-default items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        ))}
        <div className="mx-0.5 h-4 w-px bg-border" />
        <button
          onClick={onToggleOverhangs}
          title="Show overhangs that need support"
          aria-pressed={overhangs}
          className={cn(
            "flex h-7 cursor-default items-center gap-1 rounded-md px-2 text-xs font-medium hover:bg-muted",
            overhangs ? "bg-destructive/12 text-destructive" : "text-muted-foreground hover:text-foreground",
          )}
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
    </div>
  );
}
