import { createContext, use } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import type { EntityRef, Layout, MeshPayload } from "@infill/schemas";
import type { ParamValue } from "@/api/projects";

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

export type WorkbenchState = {
    /** Picked entities. Ids belong to one version, so the selection only shows on that version. */
    selection: { seq: number; refs: EntityRef[] };
    preview: Preview | null;
    /** Assembled or one plate: view-only, never builds or saves a version. */
    layout: Layout;
    setSelection: (seq: number, refs: EntityRef[]) => void;
    setPreview: (update: Preview | null | ((p: Preview | null) => Preview | null)) => void;
    setLayout: (layout: Layout) => void;
};

export const ASSEMBLED: Layout = { kind: "assembled" };

/** UI state of one open project. A new store is made per project, so nothing carries over to the next one. */
export function createWorkbenchStore(): StoreApi<WorkbenchState> {
    return createStore<WorkbenchState>()((set) => ({
        selection: { seq: 0, refs: [] },
        preview: null,
        layout: ASSEMBLED,
        setSelection: (seq, refs) => set({ selection: { seq, refs } }),
        setPreview: (update) => set((s) => ({ preview: typeof update === "function" ? update(s.preview) : update })),
        setLayout: (layout) => set({ layout }),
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
