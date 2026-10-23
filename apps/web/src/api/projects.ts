import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { BuildError, MeshPayload, PartSummary, ProjectDetail, ProjectSummary } from "@infill/schemas";
import { appStateQuery } from "@/api/app";
import { apiUrl, request } from "@/api/client";

export type ParamValue = number | string | boolean;

/** Result of a human change that builds (slider release, code save, revert). */
export type BuildReply = { ok: boolean; version: number | null; unchanged?: boolean; error: BuildError | null };

export type PreviewReply = { ok: boolean; mesh: MeshPayload | null; parts: PartSummary[]; error: BuildError | null; durationMs: number };

export const projectKeys = {
    detail: (id: string) => ["projects", id] as const,
    mesh: (id: string, seq: number) => ["meshes", id, seq] as const,
};

export const projectQuery = (id: string) =>
    queryOptions({
        queryKey: projectKeys.detail(id),
        queryFn: () => request<ProjectDetail>("GET", `/api/projects/${id}`),
    });

/** Meshes never change for a version: fetched once, kept a while after they go off screen. */
export const meshQuery = (id: string, seq: number) =>
    queryOptions({
        queryKey: projectKeys.mesh(id, seq),
        queryFn: ({ signal }) => request<MeshPayload>("GET", `/api/projects/${id}/versions/${seq}/mesh`, undefined, signal),
        staleTime: "static",
        gcTime: 10 * 60_000,
    });

export function downloadUrl(id: string, format: "3mf" | "stl" | "step", version?: number, plate?: number): string {
    const query = new URLSearchParams({ format });
    if (version) query.set("version", String(version));
    if (plate) query.set("plate", String(plate));
    return apiUrl(`/api/projects/${id}/download?${query}`);
}

/** A build of the code with parameter overrides that saves nothing: what a slider shows while it is dragged. */
export function previewBuild(id: string, overrides: Record<string, ParamValue>): Promise<PreviewReply> {
    return request<PreviewReply>("POST", `/api/projects/${id}/preview`, { overrides });
}

// -- mutations ---------------------------------------------------------------------------------
// The WebSocket reports what they change (new versions, the lock, the project list), so they mostly don't touch the cache.

export function useDeleteProject() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { silent: true },
        mutationFn: (id: string) => request<{ ok: true; deleted: string }>("DELETE", `/api/projects/${id}`),
        // The project's own queries are left to expire: removing them would refetch (and 404) while it is still on screen.
        onSuccess: () => queryClient.invalidateQueries(appStateQuery),
    });
}

/** Rename a project. Its id, and so every URL and link, stays. */
export function useRenameProject(id: string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (name: string) => request<{ ok: true; project: ProjectSummary }>("PATCH", `/api/projects/${id}`, { name }),
        onSuccess: () => Promise.all([queryClient.invalidateQueries(appStateQuery), queryClient.invalidateQueries(projectQuery(id))]),
    });
}

export function useSetParam(id: string) {
    return useMutation({
        meta: { silent: true },
        mutationFn: ({ name, value }: { name: string; value: ParamValue }) => request<BuildReply>("POST", `/api/projects/${id}/params`, { name, value }),
    });
}

export type SaveFile = { path: string; content: string; base: string | null };

export function useSaveFiles(id: string) {
    return useMutation({
        meta: { silent: true },
        mutationFn: ({ files, force = false }: { files: SaveFile[]; force?: boolean }) =>
            request<BuildReply>("PUT", `/api/projects/${id}/files`, { files, force }),
    });
}

export function useTakeOver(id: string) {
    return useMutation({ mutationFn: () => request<{ ok: true }>("POST", `/api/projects/${id}/takeover`, {}) });
}

export function useRevert(id: string) {
    return useMutation({ mutationFn: (version: number) => request<BuildReply>("POST", `/api/projects/${id}/revert`, { version }) });
}

export type SlicerReply = { ok: true; path: string; version: number; plate: number | null; plates: number };

export function useOpenInSlicer(id: string) {
    return useMutation({
        mutationFn: ({ version, plate }: { version?: number; plate?: number }) =>
            request<SlicerReply>("POST", `/api/projects/${id}/open-in-slicer`, { version, plate }),
    });
}
