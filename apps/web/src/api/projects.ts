import { useInfiniteQuery, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type {
    RequirementAction,
    RequirementReport,
    TimelineEntry,
    VersionSummary,
    BuildReply,
    EstimateReply,
    ExportReply,
    MeshPayload,
    PreviewReply,
    PrintSettings,
    ProfileReply,
    ProjectDetail,
    ProjectListItem,
    MemberRole,
    ProjectMember,
    ProjectRole,
    ProjectSummary,
} from "@infill/schemas";
import { apiUrl, request } from "@/api/client";
import { IS_APPLE } from "@/lib/platform";

export type ParamValue = number | string | boolean;

export const projectKeys = {
    list: ["project-list"] as const,
    detail: (id: string) => ["projects", id] as const,
    mesh: (id: string, seq: number) => ["meshes", id, seq] as const,
};

/** Whether the caller may change the project: its owner may; someone it is shared with to view may not. */
export function canEdit(project: { role: ProjectRole }): boolean {
    return project.role !== "viewer";
}

/** The caller's projects and the ones shared with them, last edited first. */
export const projectListQuery = queryOptions({
    queryKey: projectKeys.list,
    queryFn: () => request<ProjectListItem[]>("GET", "/api/projects"),
});

export const projectQuery = (id: string) =>
    queryOptions({
        queryKey: projectKeys.detail(id),
        queryFn: () => request<ProjectDetail>("GET", `/api/projects/${id}`),
    });

export function useTimeline(id: string) {
    return useInfiniteQuery({
        queryKey: [...projectKeys.detail(id), "versions"],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => request<TimelineEntry[]>("GET", `/api/projects/${id}/versions${pageParam ? "?before=" + pageParam : ""}`),
        getNextPageParam: (page) => (page.length === 50 ? page.at(-1)?.seq : undefined),
    });
}

export const versionQuery = (id: string, seq: number | null) =>
    queryOptions({
        queryKey: ["version", id, seq],
        enabled: seq !== null,
        staleTime: "static",
        queryFn: () => request<VersionSummary>("GET", `/api/projects/${id}/versions/${seq}`),
    });

/** Meshes never change for a version: fetched once, kept a while after they go off screen. */
export const meshQuery = (id: string, seq: number) =>
    queryOptions({
        queryKey: projectKeys.mesh(id, seq),
        queryFn: ({ signal }) => request<MeshPayload>("GET", `/api/projects/${id}/versions/${seq}/mesh`, undefined, signal),
        staleTime: "static",
        gcTime: 10 * 60_000,
    });

/** What a plate takes to print. `start` works it out when there is no estimate yet, which can take a while (pending). */
export const estimateQuery = (id: string, seq: number, plate: number, start: boolean) =>
    queryOptions({
        queryKey: ["estimates", id, seq, plate, start],
        queryFn: () =>
            start
                ? request<EstimateReply>("POST", `/api/projects/${id}/estimates`, { version: seq, plate })
                : request<EstimateReply>("GET", `/api/projects/${id}/estimates?version=${seq}&plate=${plate}`),
        staleTime: "static",
        retry: false,
        refetchInterval: (query) => (query.state.data?.pending ? 2000 : false),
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
        mutationFn: (id: string) => request<void>("DELETE", `/api/projects/${id}`),
        // The project's own queries are left to expire: removing them would refetch (and 404) while it is still on screen.
        onSuccess: () => queryClient.invalidateQueries(projectListQuery),
    });
}

/** Rename a project. Its id, and so every URL and link, stays. */
export function useRenameProject(id: string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (name: string) => request<ProjectSummary>("PATCH", `/api/projects/${id}`, { name }),
        onSuccess: () => Promise.all([queryClient.invalidateQueries(projectListQuery), queryClient.invalidateQueries(projectQuery(id))]),
    });
}

/** Pick the printer, material and print settings the project builds for. It is rebuilt for them; the WebSocket reports the build. */
export function useSetProjectProfile(id: string) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { silent: true },
        mutationFn: (input: { printerId: string; materialId: string; print?: PrintSettings }) =>
            request<ProfileReply>("PUT", `/api/projects/${id}/profile`, input),
        onSuccess: ({ profile }) => queryClient.setQueryData(projectQuery(id).queryKey, (p) => (p ? { ...p, profile } : p)),
    });
}

export function useSetParam(id: string) {
    return useMutation({
        meta: { silent: true },
        mutationFn: ({ name, value }: { name: string; value: ParamValue }) => request<BuildReply>("POST", `/api/projects/${id}/params`, { name, value }),
    });
}

export function useRevert(id: string, revision: number) {
    return useMutation({ mutationFn: (version: number) => request<BuildReply>("POST", `/api/projects/${id}/revert`, { version, revision }) });
}

/** Opens a plate in Bambu Studio: the browser opens Bambu Studio's link to an export, and Bambu Studio downloads it. */
export function useOpenInSlicer(id: string) {
    return useMutation({
        mutationFn: async ({ version, plate }: { version?: number; plate?: number }): Promise<ExportReply> => {
            const out = await request<ExportReply>("POST", `/api/projects/${id}/exports`, { format: "3mf", version, plate });
            // On demand: route loaders use this file, so a static import would put every schema (and zod) on the public site.
            const { bambuStudioLink } = await import("@infill/schemas");
            window.location.href = bambuStudioLink(out.url, IS_APPLE ? "macos" : "other");
            return out;
        },
    });
}

export function useEditRequirements(id: string) {
    const client = useQueryClient();
    return useMutation({
        meta: { silent: true },
        mutationFn: (edit: { revision: number; version: number | null; change: RequirementAction }) =>
            request<RequirementReport>("POST", `/api/projects/${id}/requirements`, edit),
        onSettled: () => client.invalidateQueries(projectQuery(id)),
    });
}

// -- sharing -------------------------------------------------------------------------------------

/** Who the project is shared with. Only its owner may ask. */
export const membersQuery = (id: string) =>
    queryOptions({
        queryKey: [...projectKeys.detail(id), "members"],
        queryFn: () => request<ProjectMember[]>("GET", `/api/projects/${id}/members`),
    });

/** Share the project with an address, to view or to edit. A new one gets an email with the project's link. */
export function useShareProject(id: string) {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { silent: true },
        mutationFn: (invite: { email: string; role: MemberRole }) => request<ProjectMember>("POST", `/api/projects/${id}/members`, invite),
        onSuccess: () => queryClient.invalidateQueries(membersQuery(id)),
    });
}

/** Change what someone the project is shared with may do. */
export function useSetMemberRole(id: string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: ({ email, role }: { email: string; role: MemberRole }) =>
            request<ProjectMember>("PATCH", `/api/projects/${id}/members/${encodeURIComponent(email)}`, { role }),
        onSettled: () => queryClient.invalidateQueries(membersQuery(id)),
    });
}

/** Stop sharing the project with an address. */
export function useUnshareProject(id: string) {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (email: string) => request<void>("DELETE", `/api/projects/${id}/members/${encodeURIComponent(email)}`),
        onSuccess: () => queryClient.invalidateQueries(membersQuery(id)),
    });
}

/** Take a project shared with the caller off their list. */
export function useLeaveProject() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: (id: string) => request<void>("DELETE", `/api/projects/${id}/membership`),
        // As with a delete, the project's own queries are left to expire rather than refetched (they would 404).
        onSuccess: () => queryClient.invalidateQueries(projectListQuery),
    });
}
