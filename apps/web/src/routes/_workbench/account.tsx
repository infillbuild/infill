import { createFileRoute, redirect } from "@tanstack/react-router";
import { configQuery } from "@/api/app";
import { sessionQuery, signInMethodsQuery } from "@/api/auth";
import { load } from "@/api/load";
import { AccountPage, type AccountSearch } from "@/features/account/AccountPage";

/** The account settings, with sign-in required (locally a built-in user owns everything and has none). */
export const Route = createFileRoute("/_workbench/account")({
    validateSearch: (search: Record<string, unknown>): AccountSearch => ({
        email: search.email === "approved" || search.email === "changed" ? search.email : undefined,
        error: typeof search.error === "string" ? search.error : undefined,
    }),
    beforeLoad: async ({ context: { queryClient } }) => {
        const config = await load(() => queryClient.query(configQuery));
        if (!config.signIn.required) throw redirect({ to: "/projects", replace: true });
    },
    // Fresh each time: an email change from another tab or device, or a password set from an emailed link.
    loader: ({ context: { queryClient } }) =>
        Promise.all([
            load(() => queryClient.fetchQuery({ ...sessionQuery, staleTime: 0 })),
            load(() => queryClient.fetchQuery({ ...signInMethodsQuery, staleTime: 0 })),
        ]),
    component: AccountRoute,
});

function AccountRoute() {
    return <AccountPage {...Route.useSearch()} />;
}
