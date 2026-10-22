import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Material, Printer, PrinterProfile } from "@infill/schemas";
import { request } from "@/api/client";

export type ProfileState = { profile: PrinterProfile; printers: Printer[]; materials: Material[] };

export const profileQuery = queryOptions({
    queryKey: ["profile"],
    queryFn: () => request<ProfileState>("GET", "/api/profile"),
});

/** Switch printer and material. The open project is rebuilt for them (its plates and clearances follow). */
export function useSetProfile() {
    const queryClient = useQueryClient();
    return useMutation({
        meta: { silent: true },
        mutationFn: (input: { printerId: string; materialId: string; projectId?: string }) =>
            request<{ profile: PrinterProfile }>("PUT", "/api/profile", input),
        onSuccess: ({ profile }) => queryClient.setQueryData(profileQuery.queryKey, (s) => (s ? { ...s, profile } : s)),
    });
}
