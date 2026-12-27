import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { ProfileReply, ProfileState } from "@infill/schemas";
import { request } from "@/api/client";

/** The caller's default printer and material, which new projects start with, and what can be picked. */
export const profileQuery = queryOptions({
    queryKey: ["profile"],
    queryFn: () => request<ProfileState>("GET", "/api/profile"),
});

/** Pick the printer and material new projects start with. Existing projects keep theirs. */
export function useSetDefaultProfile() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { silent: true },
        mutationFn: ({ printerId, materialId }: { printerId: string; materialId: string }) =>
            request<ProfileReply>("PUT", "/api/profile", { printerId, materialId }),
        onSuccess: ({ profile }) => queryClient.setQueryData(profileQuery.queryKey, (s) => (s ? { ...s, profile } : s)),
    });
}
