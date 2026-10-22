import { queryOptions, useMutation } from "@tanstack/react-query";
import type { CameraSpec, EntityDescriptor, EntityRef, LinkRecord } from "@infill/schemas";
import { request } from "@/api/client";

export const linkQuery = (linkId: string) =>
    queryOptions({
        queryKey: ["links", linkId],
        queryFn: () => request<LinkRecord>("GET", `/api/links/${linkId}`),
        staleTime: "static",
    });

/** What the picked entities are ("top face of Bracket, 40 × 15 mm"), as the worker describes them. */
export const describeQuery = (projectId: string, seq: number, entities: EntityRef[]) =>
    queryOptions({
        queryKey: ["describe", projectId, seq, entities],
        queryFn: ({ signal }) => request<{ entities: EntityDescriptor[] }>("POST", `/api/projects/${projectId}/describe`, { version: seq, entities }, signal),
        staleTime: "static",
    });

export function useCreateLink() {
    return useMutation({
        meta: { silent: true },
        mutationFn: ({ projectId, seq, entities, camera }: { projectId: string; seq: number; entities: EntityRef[]; camera: CameraSpec | null }) =>
            request<{ link: LinkRecord; text: string }>("POST", `/api/projects/${projectId}/links`, { version: seq, entities, camera }),
    });
}
