import { createContext, use } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import type { EntityRef, Layout, MeshPayload } from "@infill/schemas";
import type { Section } from "@infill/scene";
import type { ParamValue } from "@/api/projects";
import { readFlag, readStored, STORAGE_KEYS, writeFlag, writeStored } from "@/lib/storage";

/** A slider being dragged: the latest preview build, shown instead of the saved version. */
export type Preview = {
    name: string;
    value: ParamValue;
    mesh: MeshPayload | null;
    busy: boolean;
    error: string | null;
    /** After release: the version being built from it. The preview stays on screen until that version's mesh is. */
    awaitSeq: number | null;
};

export type Tool = "select" | "measure";

export type WorkbenchState = {
    /** Picked entities. Ids belong to one version, so the selection only shows on that version. */
    selection: { seq: number; refs: EntityRef[] };
    /** A part picked in the model tree: highlighted on the stage (the others dimmed) and shown in the inspector. */
    selectedPart: string | null;
    preview: Preview | null;
    /** Assembled (Model mode) or one plate (Print mode): view-only, never builds or saves a version. */
    layout: Layout;
    tool: Tool;
    section: Section | null;
    /** Paint overhangs on the model. Remembered in this browser; always on in Print mode. */
    overhangs: boolean;
    /** Both side panels hidden (⌘\), the stage alone. Remembered in this browser. */
    panelsHidden: boolean;
    /** Local to this project and browser. The split is the fraction occupied by code. */
    codeOpen: boolean;
    codeSplit: number;
    setCodeSplit: (split: number) => void;
    jump: { file: string; line: number } | null;
    goTo: (file: string, line: number) => void;
    setSelection: (seq: number, refs: EntityRef[]) => void;
    setSelectedPart: (part: string | null) => void;
    setPreview: (update: Preview | null | ((p: Preview | null) => Preview | null)) => void;
    setLayout: (layout: Layout) => void;
    setTool: (tool: Tool) => void;
    setSection: (section: Section | null) => void;
    setOverhangs: (on: boolean) => void;
    setPanelsHidden: (hidden: boolean) => void;
    setCodeOpen: (open: boolean) => void;
};

export const ASSEMBLED: Layout = { kind: "assembled" };

export const DEFAULT_CODE_SPLIT = 0.38;

/**
 * One project's workbench state. Without `code` (a project shared with the caller to view) there is no code workspace:
 * it never opens, so nothing that offers to open it shows.
 */
export function createWorkbenchStore(projectId: string, code = true): StoreApi<WorkbenchState> {
    const openKey = "infill.code.open." + projectId;
    const splitKey = "infill.code.split." + projectId;
    const split = Number(readStored(splitKey));
    return createStore<WorkbenchState>()((set, get) => ({
        selection: { seq: 0, refs: [] },
        selectedPart: null,
        preview: null,
        layout: ASSEMBLED,
        tool: "select",
        section: null,
        overhangs: readFlag(STORAGE_KEYS.overhangs),
        panelsHidden: readFlag(STORAGE_KEYS.panelsHidden),
        codeOpen: code && readFlag(openKey),
        codeSplit: split > 0 && split < 1 ? split : DEFAULT_CODE_SPLIT,
        setCodeSplit: (codeSplit) => {
            writeStored(splitKey, String(codeSplit));
            set({ codeSplit });
        },
        jump: null,
        goTo: (file, line) => {
            if (!code) return;
            get().setCodeOpen(true);
            set({ jump: { file, line } });
        },
        // Picking on the stage and picking in the tree are one selection: either one replaces the other.
        setSelection: (seq, refs) => set({ selection: { seq, refs }, selectedPart: null }),
        setSelectedPart: (part) => set((s) => ({ selectedPart: part, selection: part ? { seq: s.selection.seq, refs: [] } : s.selection })),
        setPreview: (update) => set((s) => ({ preview: typeof update === "function" ? update(s.preview) : update })),
        setLayout: (layout) => set({ layout }),
        setTool: (tool) => set({ tool }),
        setSection: (section) => set({ section }),
        setOverhangs: (overhangs) => {
            writeFlag(STORAGE_KEYS.overhangs, overhangs);
            set({ overhangs });
        },
        setPanelsHidden: (panelsHidden) => {
            writeFlag(STORAGE_KEYS.panelsHidden, panelsHidden);
            set({ panelsHidden });
        },
        setCodeOpen: (codeOpen) => {
            if (!code) return;
            writeFlag(openKey, codeOpen);
            if (codeOpen && get().panelsHidden) get().setPanelsHidden(false);
            set({ codeOpen });
        },
    }));
}

export const WorkbenchStoreContext = createContext<StoreApi<WorkbenchState> | null>(null);

export function useWorkbenchStoreApi(): StoreApi<WorkbenchState> {
    const store = use(WorkbenchStoreContext);
    if (!store) throw new Error("useWorkbench outside of a WorkbenchStoreContext");
    return store;
}

export function useWorkbench<T>(select: (s: WorkbenchState) => T): T {
    return useStore(useWorkbenchStoreApi(), select);
}
