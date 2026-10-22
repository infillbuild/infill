import { useRef } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import { previewBuild, useSetParam, type ParamValue } from "@/api/projects";
import { useWorkbenchStoreApi } from "@/features/workbench/store";

/**
 * Sliders: live previews while dragging (coalesced, so only the latest position is built), a user version on release.
 * The preview stays on screen after release until the new version's mesh replaces it (see Workbench).
 */
export function usePreview(projectId: string) {
    const store = useWorkbenchStoreApi();
    const setParam = useSetParam(projectId);
    const wanted = useRef<{ name: string; value: ParamValue } | null>(null);
    const busy = useRef(false);

    async function pump(): Promise<void> {
        const want = wanted.current;
        if (busy.current || !want) return;
        busy.current = true;
        const { setPreview } = store.getState();
        setPreview((p) => (p ? { ...p, busy: true } : p));
        try {
            const r = await previewBuild(projectId, { [want.name]: want.value });
            if (wanted.current) {
                setPreview((p) =>
                    p && !p.awaitSeq
                        ? { ...p, mesh: r.ok && r.mesh ? r.mesh : p.mesh, error: r.ok ? null : `${r.error?.type}: ${r.error?.message}`, busy: false }
                        : p,
                );
            }
        } catch (err) {
            setPreview((p) => (p ? { ...p, error: errorMessage(err), busy: false } : p));
        } finally {
            busy.current = false;
            // Coalesce: only the latest slider position matters.
            if (wanted.current && wanted.current !== want) void pump();
        }
    }

    /** Live preview while dragging; null ends it. */
    function preview(name: string, value: ParamValue | null): void {
        const { setPreview } = store.getState();
        if (value === null) {
            wanted.current = null;
            setPreview(null);
            return;
        }
        wanted.current = { name, value };
        setPreview((p) => ({ name, value, mesh: p?.mesh ?? null, busy: true, error: null, awaitSeq: null }));
        void pump();
    }

    /** Release: rewrite the default in the code and build a version. */
    async function commit(name: string, value: ParamValue): Promise<void> {
        const { setPreview } = store.getState();
        wanted.current = null;
        try {
            const r = await setParam.mutateAsync({ name, value });
            if (r.ok && r.version && !r.unchanged) setPreview((p) => (p ? { ...p, awaitSeq: r.version, busy: false } : p));
            else {
                setPreview(null);
                if (!r.ok) toast.error(`${name}: the build failed${r.error ? ` (${r.error.type}: ${r.error.message})` : ""}`);
            }
        } catch (err) {
            setPreview(null);
            toast.error(errorMessage(err));
            throw err;
        }
    }

    return { preview, commit };
}
